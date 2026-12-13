// Simulierter Turniertag über die echte HTTP-API.
//
//   npm run simulation                          → startet einen eigenen Server im Speicher
//   npm run simulation -- --url http://localhost:3000 --pause 800
//                                               → spielt gegen einen laufenden Server (dann /live und /beamer daneben öffnen)
//
// Ablauf: Account anlegen → Beispiel-Turnier einrichten → Spielplan erzeugen → festschreiben →
// alle Spiele mit Anpfiff, Toren und Abpfiff eintragen. Eingebaut sind ein Los-Fall (Mädchen Gruppe B:
// alles 1:1) und ein Neunmeterschießen (Mädchen-Halbfinale 1: 2:2, 4:3 n. N.). Ein SSE-Zuhörer prüft,
// dass jede Änderung live ankommt. Am Ende wird der Endstand ausgegeben und geprüft.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app.ts';
import { openDb } from '../src/server/db.ts';
import { formatScore } from '../src/core/knockout.ts';
import { formatTime } from '../src/core/time.ts';

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const pause = Number(arg('pause') ?? 0);
let base = arg('url');
let stopServer: (() => void) | null = null;

if (!base) {
  const db = openDb(':memory:');
  const server = createServer(createApp(db));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stopServer = () => { server.closeAllConnections(); server.close(); };
}
base = base.replace(/\/$/, '');

let cookie = '';
async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: base!, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${data?.error ?? ''}`);
  return data;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const opId = () => `sim-${Date.now().toString(36)}-${(++n).toString(36)}`;
const fail = (msg: string) => { console.error(`\n✗ ${msg}`); stopServer?.(); process.exit(1); };
const log = (s: string) => console.log(s);

// ---------------------------------------------------------------- Vorbereitung
const email = `simulation-${Date.now()}@example.org`;
await api('POST', '/api/auth/register', { name: 'Simulation', email, password: 'simulation-123' });
const { slug } = await api('POST', '/api/tournaments', { name: 'Simulation Schulturnier' });
await api('POST', `/api/t/${slug}/example`);
const gen = await api('POST', `/api/t/${slug}/generate`);
if (!gen.draft.ok) fail('Spielplan verletzt harte Regeln');
await api('POST', `/api/t/${slug}/finalize`, {});
log(`Turnier: ${base}/t/${slug}/live   Beamer: ${base}/t/${slug}/beamer`);

// ---------------------------------------------------------------- SSE-Zuhörer
let sseVersion = 0;
let sseEvents = 0;
const sse = new AbortController();
(async () => {
  const res = await fetch(`${base}/api/public/${slug}/events`, { signal: sse.signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (chunk.includes('event: state') && data) { sseEvents++; sseVersion = Math.max(sseVersion, JSON.parse(data.slice(6)).version); }
    }
  }
})().catch(() => {});

async function waitForSse(version: number) {
  const until = Date.now() + 3000;
  while (sseVersion < version) {
    if (Date.now() > until) fail(`Live-Update ${version} kam nicht per SSE an (zuletzt ${sseVersion})`);
    await sleep(20);
  }
}

let state: any;
async function ops(list: any[]) {
  const r = await api('POST', `/api/t/${slug}/ops`, { ops: list.map((o) => ({ opId: opId(), ...o })) });
  const bad = r.results.find((x: any) => !x.ok);
  if (bad) fail(`Eingabe abgelehnt: ${bad.error}`);
  state = r.state;
  await waitForSse(state.version);
  if (pause) await sleep(pause);
}

// ---------------------------------------------------------------- Ergebnisse
const team = (id: string | null) => state.teams.find((t: any) => t.id === id)?.name ?? '?';
const groupOf = (id: string) => state.groups.find((g: any) => g.id === id);
const compOf = (id: string) => state.competitions.find((c: any) => c.id === id);

/** Deterministische „Zufalls“-Ergebnisse, damit jeder Lauf gleich ausgeht */
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
function result(m: any): [number, number, number | null, number | null] {
  const g = m.groupId ? groupOf(m.groupId) : null;
  const comp = compOf(m.competitionId);
  if (g && comp.name === 'Mädchen' && g.name === 'B') return [1, 1, null, null]; // Los-Fall
  if (m.koLabel === 'HF1' && comp.name === 'Mädchen') return [2, 2, 4, 3]; // Neunmeterschießen
  const h = Math.floor(rnd() * 4);
  let a = Math.floor(rnd() * 3);
  if (m.phase === 'ko' && a === h) a = h === 0 ? 1 : h - 1;
  return [h, a, null, null];
}

state = await api('GET', `/api/t/${slug}`);
const kickoffs = [...new Set<number>(state.matches.map((m: any) => m.kickoff))].sort((a, b) => a - b);
for (const k of kickoffs) {
  const slot = state.matches.filter((m: any) => m.kickoff === k);
  for (const m0 of slot) {
    await ops([{ type: 'status', matchId: m0.id, status: 'laeuft' }]);
    const m = state.matches.find((x: any) => x.id === m0.id);
    const [h, a, ph, pa] = result(m);
    // Tore einzeln wie am Spielfeldrand
    for (let i = 1; i <= Math.max(h, a); i++) await ops([{ type: 'score', matchId: m.id, home: Math.min(i, h), away: Math.min(i, a) }]);
    if (ph != null) await ops([{ type: 'penalties', matchId: m.id, home: ph, away: pa }]);
    await ops([{ type: 'status', matchId: m.id, status: 'beendet' }]);
    const done = state.matches.find((x: any) => x.id === m.id);
    const label = done.phase === 'ko' ? done.koLabel : `Gr. ${groupOf(done.groupId).name}`;
    log(`${formatTime(k)}  ${compOf(done.competitionId).name.padEnd(8)} ${label.padEnd(6)} ${team(done.homeTeamId)} – ${team(done.awayTeamId)}  ${formatScore(done)}`);
  }
  // Los-Fall erkennen und entscheiden, sobald er auftaucht
  for (const lot of state.openLots ?? []) {
    const order = [...lot.teamIds].sort();
    log(`  ⚑ Losentscheid nötig in ${compOf(groupOf(lot.groupId).competitionId).name} Gruppe ${groupOf(lot.groupId).name}: ${lot.teamIds.map(team).join(', ')} → gelost: ${order.map(team).join(', ')}`);
    await ops([{ type: 'lot', groupId: lot.groupId, order }]);
  }
}

// ---------------------------------------------------------------- Prüfung
const pub = await api('GET', `/api/public/${slug}`);
if (pub.tournament.status !== 'beendet') fail(`Status ist „${pub.tournament.status}“, erwartet „beendet“`);
if (pub.matches.some((m: any) => m.status !== 'beendet')) fail('Nicht alle Spiele beendet');
const sawLot = pub.standings.some((s: any) => s.rows.some((r: any) => r.byLot));
if (!sawLot) fail('Kein Los-Fall aufgetreten');
const pen = pub.matches.find((m: any) => m.penHome != null);
if (!pen) fail('Kein Neunmeterschießen aufgetreten');

log('\nEndstand');
for (const c of pub.competitions) {
  const r = pub.rankings[c.id];
  log(`  ${c.name}: ${r.slice(0, 4).map((p: any) => `${p.place}. ${team(p.teamId)}`).join('  ')}`);
  if (!r.slice(0, 4).every((p: any) => p.teamId)) fail(`Endstand ${c.name} unvollständig`);
}
log(`\n✓ ${pub.matches.length} Spiele, Neunmeterschießen ${formatScore(pen)}, Los-Fall entschieden, ${sseEvents} Live-Updates per SSE empfangen.`);
sse.abort();
stopServer?.();
process.exit(0);
