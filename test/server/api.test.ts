import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, opId, startTestServer, type TestServer } from './helpers.ts';

process.env.COOKIE_SECURE = 'false';

let s: TestServer;
before(async () => { s = await startTestServer(); });
after(async () => { await s.close(); });

async function newUser(email: string) {
  const c = new Client(s.url);
  const r = await c.post('/api/auth/register', { email, password: 'geheim1234', name: email.split('@')[0] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}

async function readyTournament(c: Client, name = 'Testturnier') {
  const created = await c.post('/api/tournaments', { name });
  const slug = created.data.slug as string;
  await c.post(`/api/t/${slug}/example`);
  const gen = await c.post(`/api/t/${slug}/generate`);
  assert.equal(gen.status, 200, JSON.stringify(gen.data));
  assert.equal(gen.data.draft.ok, true);
  const fin = await c.post(`/api/t/${slug}/finalize`);
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  return { slug, state: fin.data };
}

test('Registrieren, Anmelden, Abmelden', async () => {
  const c = await newUser('anna@example.org');
  let me = await c.get('/api/auth/me');
  assert.equal(me.data.user.email, 'anna@example.org');
  // doppelte E-Mail
  const dup = await new Client(s.url).post('/api/auth/register', { email: 'ANNA@example.org', password: 'geheim1234' });
  assert.equal(dup.status, 409);
  // Honeypot
  const bot = await new Client(s.url).post('/api/auth/register', { email: 'bot@example.org', password: 'geheim1234', website: 'http://spam' });
  assert.equal(bot.status, 400);
  // kurzes Passwort
  const short = await new Client(s.url).post('/api/auth/register', { email: 'kurz@example.org', password: '123' });
  assert.equal(short.status, 400);
  await c.post('/api/auth/logout');
  me = await c.get('/api/auth/me');
  assert.equal(me.data.user, null);
  const bad = await c.post('/api/auth/login', { email: 'anna@example.org', password: 'falsch12345' });
  assert.equal(bad.status, 401);
  const ok = await c.post('/api/auth/login', { email: 'anna@example.org', password: 'geheim1234' });
  assert.equal(ok.status, 200);
  assert.match(c.cookie, /^turnier_sitzung=/);
});

test('Login-Rate-Limit greift', async () => {
  await newUser('rate@example.org');
  const c = new Client(s.url);
  let last = 0;
  for (let i = 0; i < 9; i++) last = (await c.post('/api/auth/login', { email: 'rate@example.org', password: 'falsch12345' })).status;
  assert.equal(last, 429);
});

test('Fremde Herkunft wird abgewiesen (CSRF)', async () => {
  const c = await newUser('csrf@example.org');
  const r = await c.req('POST', '/api/tournaments', { name: 'x' }, { Origin: 'https://boese.example' });
  assert.equal(r.status, 403);
});

test('Onboarding bis Festschreiben; Entwurf ist nicht öffentlich', async () => {
  const c = await newUser('orga@example.org');
  const created = await c.post('/api/tournaments', { name: 'Schulturnier 2027' });
  assert.equal(created.data.slug, 'schulturnier-2027');
  const slug = created.data.slug;
  assert.equal((await new Client(s.url).get(`/api/public/${slug}`)).status, 404);
  // Unvollständig → Generieren verweigert mit Erklärung
  const early = await c.post(`/api/t/${slug}/generate`);
  assert.equal(early.status, 400);
  assert.match(early.data.error, /Halle/);
  // Schrittweise speichern
  const put = await c.put(`/api/t/${slug}/setup`, { name: 'Schulturnier 2027', date: '2027-02-12', venue: 'Sporthalle', step: 2 });
  assert.equal(put.data.wizardStep, 2);
  await c.post(`/api/t/${slug}/example`);
  // 3er-Gruppe einfach → trotzdem ein Plan; Hallen-Regel dort nur als Hinweis
  const st = (await c.get(`/api/t/${slug}`)).data;
  const cfg = structuredClone(st.config);
  cfg.groups[1].mode = 'einfach';
  await c.put(`/api/t/${slug}/setup`, { config: cfg, step: 9 });
  const single = await c.post(`/api/t/${slug}/generate`);
  assert.equal(single.data.draft.ok, true);
  assert.equal(single.data.draft.problems.length, 0);
  assert.ok(single.data.draft.matches.length > 0);
  assert.ok(single.data.draft.violations.filter((v: any) => v.rule === 'halle').every((v: any) => v.severity === 'weich'));
  // Zurück auf Hin & Rück (wie im Beispiel)
  cfg.groups[1].mode = 'hin_rueck';
  await c.put(`/api/t/${slug}/setup`, { config: cfg, step: 9 });
  const gen = await c.post(`/api/t/${slug}/generate`);
  assert.equal(gen.data.draft.ok, true);
  assert.equal(gen.data.draft.groupSlots, 12);
  // Tausch erzeugt Verstoß, Festschreiben dann nur mit force
  const g = gen.data.draft.matches;
  const ko = g.find((m: any) => m.koLabel === 'HF1');
  const sw = await c.post(`/api/t/${slug}/plan/swap`, { a: { slot: ko.slot, hallId: ko.hallId }, b: { slot: g[0].slot, hallId: g[0].hallId } });
  assert.equal(sw.data.draft.ok, false);
  assert.ok(sw.data.draft.violations.some((v: any) => v.severity === 'hart'));
  assert.equal((await c.post(`/api/t/${slug}/finalize`)).status, 409);
  await c.post(`/api/t/${slug}/plan/swap`, { a: { slot: ko.slot, hallId: ko.hallId }, b: { slot: g[0].slot, hallId: g[0].hallId } });
  const fin = await c.post(`/api/t/${slug}/finalize`);
  assert.equal(fin.status, 200);
  assert.equal(fin.data.tournament.status, 'startklar');
  assert.equal(fin.data.matches.length, 32);
  const pub = await new Client(s.url).get(`/api/public/${slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.members, undefined); // keine internen Daten
  // Fremde sehen das Admin-Turnier nicht
  const other = await newUser('fremd@example.org');
  assert.equal((await other.get(`/api/t/${slug}`)).status, 404);
});

test('Live-Eingabe: idempotent, Protokoll, Rückgängig, Verschieben', async () => {
  const c = await newUser('live@example.org');
  const { slug, state } = await readyTournament(c);
  const first = state.matches.find((m: any) => m.slot === 0);
  const op = { opId: opId(), type: 'score', matchId: first.id, home: 1, away: 0 };
  const r1 = await c.post(`/api/t/${slug}/ops`, { ops: [op] });
  assert.equal(r1.data.results[0].ok, true);
  // Dieselbe Operation nochmal (z. B. nach Verbindungsabbruch) → keine zweite Änderung
  const r2 = await c.post(`/api/t/${slug}/ops`, { ops: [op] });
  assert.equal(r2.data.results[0].duplicate, true);
  assert.equal(r2.data.state.changes.length, 1);
  const m1 = r2.data.state.matches.find((m: any) => m.id === first.id);
  assert.equal(m1.status, 'laeuft');
  assert.equal(r2.data.state.tournament.status, 'live');
  // Beenden + Korrektur
  await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'status', matchId: first.id, status: 'beendet' }] });
  const corr = await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'score', matchId: first.id, home: 2, away: 0 }] });
  const m2 = corr.data.state.matches.find((m: any) => m.id === first.id);
  assert.equal(m2.homeGoals, 2);
  assert.equal(m2.status, 'beendet');
  const changes = corr.data.state.changes;
  assert.equal(changes.length, 3);
  assert.match(changes[0].summary, /1:0 beendet → 2:0 beendet/);
  assert.equal(changes[0].actor, 'live');
  // Rückgängig
  const undo = await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'undo', changeId: changes[0].id }] });
  assert.equal(undo.data.state.matches.find((m: any) => m.id === first.id).homeGoals, 1);
  // Verschieben ab Zeitfenster 2 um 10 Minuten
  const later = state.matches.filter((m: any) => m.slot >= 2);
  const shift = await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'shift', from: later[0].kickoff, minutes: 10 }] });
  assert.equal(shift.data.results[0].ok, true);
  for (const m of later) assert.equal(shift.data.state.matches.find((x: any) => x.id === m.id).kickoff, m.kickoff + 10);
  assert.equal(shift.data.state.tournament.ceremony, state.tournament.ceremony + 10);
  // K.-o.-Spiel ohne feststehende Teams kann nicht gestartet werden
  const hf = state.matches.find((m: any) => m.koLabel === 'HF1');
  const early = await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'score', matchId: hf.id, home: 1, away: 0 }] });
  assert.equal(early.data.results[0].ok, false);
  assert.match(early.data.results[0].error, /stehen noch nicht fest/);
});

test('Helfer einladen (auch vor der Registrierung) und Schiri-Link nur für eine Halle', async () => {
  const owner = await newUser('chef@example.org');
  const { slug, state } = await readyTournament(owner, 'Helfertest');
  const inv = await owner.post(`/api/t/${slug}/members`, { email: 'lehrer@example.org' });
  assert.equal(inv.data.invited, true);
  const helper = await newUser('lehrer@example.org');
  const hs = await helper.get(`/api/t/${slug}`);
  assert.equal(hs.status, 200);
  assert.equal(hs.data.role, 'helfer');
  // Helfer darf eintragen, aber nicht den Plan ändern
  const m = state.matches[0];
  assert.equal((await helper.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'score', matchId: m.id, home: 0, away: 1 }] })).data.results[0].ok, true);
  assert.equal((await helper.post(`/api/t/${slug}/reopen`)).status, 403);

  const hallId = state.halls[1].id;
  const ref = await owner.post(`/api/t/${slug}/referees`, { hallId });
  const token = ref.data.referees[0].token;
  const anon = new Client(s.url);
  const rs = await anon.get(`/api/s/${token}`);
  assert.equal(rs.data.hallName, 'Kleine Halle');
  const own = state.matches.find((x: any) => x.hallId === hallId && x.phase === 'gruppe');
  const foreign = state.matches.find((x: any) => x.hallId !== hallId && x.phase === 'gruppe' && x.id !== m.id);
  const r = await anon.post(`/api/s/${token}/ops`, { ops: [
    { opId: opId(), type: 'score', matchId: own.id, home: 3, away: 3 },
    { opId: opId(), type: 'score', matchId: foreign.id, home: 1, away: 0 },
    { opId: opId(), type: 'shift', from: 0, minutes: 5 },
  ] });
  assert.deepEqual(r.data.results.map((x: any) => x.ok), [true, false, false]);
  const log = (await owner.get(`/api/t/${slug}`)).data.changes;
  assert.equal(log[0].actor, 'Schiri Kleine Halle');
  // Widerrufen
  await owner.del(`/api/t/${slug}/referees/${token}`);
  assert.equal((await anon.get(`/api/s/${token}`)).status, 404);
});

test('Turnier duplizieren übernimmt Einstellungen, aber keine Ergebnisse', async () => {
  const c = await newUser('dup@example.org');
  const { slug } = await readyTournament(c, 'Turnier 2026');
  const d = await c.post(`/api/tournaments/${slug}/duplicate`, { name: 'Turnier 2027' });
  const st = (await c.get(`/api/t/${d.data.slug}`)).data;
  assert.equal(st.tournament.status, 'entwurf');
  assert.equal(st.config.teams.length, 14);
  assert.equal(st.matches.length, 0);
  const list = (await c.get('/api/tournaments')).data.tournaments;
  assert.equal(list.length, 2);
});

test('Live-Updates per Server-Sent Events', async () => {
  const c = await newUser('sse@example.org');
  const { slug, state } = await readyTournament(c, 'SSE-Test');
  const ac = new AbortController();
  const res = await fetch(`${s.url}/api/public/${slug}/events`, { signal: ac.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.match(res.headers.get('cache-control') ?? '', /no-transform/);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const nextState = async () => {
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (chunk.includes('event: state') && data) return JSON.parse(data.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('Stream zu');
      buf += dec.decode(value, { stream: true });
    }
  };
  const initial = await nextState();
  assert.equal(initial.tournament.slug, slug);
  const m = state.matches[0];
  await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'score', matchId: m.id, home: 4, away: 2 }] });
  const update = await nextState();
  assert.equal(update.matches.find((x: any) => x.id === m.id).homeGoals, 4);
  ac.abort();
});

test('Name, Datum und Ort auch nach dem Festschreiben änderbar; Adresse bleibt', async () => {
  const c = await newUser('umbenennen@example.org');
  const { slug } = await readyTournament(c, 'Schulturnier 2025');
  const r = await c.put(`/api/t/${slug}/info`, { name: 'Schulturnier 2026', date: '2026-12-18', venue: 'Schule' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const pub = await new Client(s.url).get(`/api/public/${slug}`);
  assert.equal(pub.data.tournament.name, 'Schulturnier 2026');
  assert.equal(pub.data.tournament.date, '2026-12-18');
  assert.equal((await c.put(`/api/t/${slug}/info`, { name: '  ' })).status, 400);
  const other = await newUser('fremd-umbenennen@example.org');
  assert.notEqual((await other.put(`/api/t/${slug}/info`, { name: 'Gekapert' })).status, 200);
});

test('Teamnamen auch nach dem Festschreiben änderbar; Ergebnisse bleiben', async () => {
  const c = await newUser('teams-umbenennen@example.org');
  const { slug } = await readyTournament(c, 'Teamnamen');
  const before = (await c.get(`/api/t/${slug}`)).data;
  const m = before.matches.find((x: any) => x.phase === 'gruppe');
  await c.post(`/api/t/${slug}/ops`, { ops: [{ opId: opId(), type: 'score', matchId: m.id, home: 2, away: 1 }] });
  const team = before.teams.find((t: any) => t.id === m.homeTeamId);
  const r = await c.put(`/api/t/${slug}/teams`, { teams: [{ id: team.id, name: '  Neue   Löwen ' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const pub = (await new Client(s.url).get(`/api/public/${slug}`)).data;
  assert.equal(pub.teams.find((t: any) => t.id === team.id).name, 'Neue Löwen');
  assert.equal(pub.matches.find((x: any) => x.id === m.id).homeGoals, 2);
  assert.equal(pub.teams.length, before.teams.length);
  // leer, doppelt im selben Wettbewerb, unbekannt → 400
  assert.equal((await c.put(`/api/t/${slug}/teams`, { teams: [{ id: team.id, name: ' ' }] })).status, 400);
  const sibling = before.teams.find((t: any) => t.id !== team.id && t.competitionId === team.competitionId);
  assert.equal((await c.put(`/api/t/${slug}/teams`, { teams: [{ id: sibling.id, name: 'neue löwen' }] })).status, 400);
  assert.equal((await c.put(`/api/t/${slug}/teams`, { teams: [{ id: 'gibtsnicht', name: 'X' }] })).status, 400);
  const other = await newUser('fremd-teams@example.org');
  assert.notEqual((await other.put(`/api/t/${slug}/teams`, { teams: [{ id: team.id, name: 'Gekapert' }] })).status, 200);
});
