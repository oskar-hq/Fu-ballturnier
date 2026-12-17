// Alle Routen. createApp() liefert einen Request-Handler (für main.ts und Tests).

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { config, version } from './config.ts';
import { COOKIE, login, logout, normalizeEmail, register, requireUser, sessionCookie, userFromRequest, type User } from './auth.ts';
import { tx, type DB } from './db.ts';
import { clientIp, HttpError, parseCookies, readBody, Router, sendJson, serveStatic, type Ctx } from './http.ts';
import { applyOps, recentChanges, type Actor } from './ops.ts';
import { editDraft, exampleConfig, finalize, generateDraft, readDraft, readinessProblems, reopen, sanitizeConfig, swapInDraft } from './setup.ts';
import { listenerCount, publish, subscribe } from './sse.ts';
import {
  buildPublicState, defaultConfig, getTournament, makeSlug, readConfig, requireMember, roleOf, type TournamentRow,
} from './tournaments.ts';

export function createApp(db: DB) {
  const r = new Router();
  const startedAt = Date.now();

  const json = (ctx: Ctx, data: unknown, status = 200) => sendJson(ctx.res, status, data);
  const broadcast = (slug: string) => publish(slug, () => buildPublicState(db, getTournament(db, slug)));

  const adminState = (t: TournamentRow, user: User) => {
    const cfg = readConfig(t);
    const members = db.prepare('SELECT u.id, u.email, u.name, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.tournament_id = ? ORDER BY m.role DESC, u.name').all(t.id);
    const invites = db.prepare('SELECT email FROM invites WHERE tournament_id = ?').all(t.id);
    const referees = db.prepare('SELECT token, hall_id AS hallId FROM referee_tokens WHERE tournament_id = ?').all(t.id);
    return {
      ...buildPublicState(db, t),
      role: roleOf(db, t, user),
      config: cfg,
      wizardStep: t.wizard_step,
      featured: !!t.featured,
      draft: readDraft(t),
      readiness: readinessProblems(cfg),
      members,
      invites,
      referees,
      changes: recentChanges(db, t.id),
      publicUrl: config.publicUrl,
      listeners: listenerCount(t.slug),
    };
  };

  // ---------------------------------------------------------------- System
  r.get('/api/health', (ctx) => json(ctx, { ok: true, version: version(), uptime: Math.round((Date.now() - startedAt) / 1000) }));

  // ---------------------------------------------------------------- Accounts
  r.post('/api/auth/register', async (ctx) => {
    const { user, token } = register(db, ctx.ip, await ctx.body());
    ctx.res.setHeader('Set-Cookie', sessionCookie(token));
    json(ctx, { user }, 201);
  });
  r.post('/api/auth/login', async (ctx) => {
    const { user, token } = login(db, ctx.ip, await ctx.body());
    ctx.res.setHeader('Set-Cookie', sessionCookie(token));
    json(ctx, { user });
  });
  r.post('/api/auth/logout', (ctx) => {
    logout(db, ctx);
    ctx.res.setHeader('Set-Cookie', sessionCookie('', 0));
    json(ctx, { ok: true });
  });
  r.get('/api/auth/me', (ctx) => json(ctx, { user: userFromRequest(db, ctx), registrationOpen: config.registrationOpen }));

  // ---------------------------------------------------------------- Turniere
  r.get('/api/tournaments', (ctx) => {
    const u = requireUser(db, ctx);
    const list = db.prepare(`SELECT t.slug, t.name, t.date, t.venue, t.status, t.wizard_step AS wizardStep, t.featured, m.role, t.updated_at AS updatedAt
      FROM tournaments t JOIN members m ON m.tournament_id = t.id WHERE m.user_id = ? ORDER BY COALESCE(t.date, '9999') DESC, t.id DESC`).all(u.id);
    json(ctx, { tournaments: list });
  });

  r.post('/api/tournaments', async (ctx) => {
    const u = requireUser(db, ctx);
    const b = await ctx.body();
    const name = String(b.name ?? '').trim().slice(0, 80) || 'Neues Turnier';
    const slug = tx(db, () => {
      const slug = makeSlug(db, name);
      const res = db.prepare('INSERT INTO tournaments (slug, owner_id, name, config_json) VALUES (?, ?, ?, ?)').run(slug, u.id, name, JSON.stringify(defaultConfig()));
      db.prepare("INSERT INTO members (tournament_id, user_id, role) VALUES (?, ?, 'besitzer')").run(Number(res.lastInsertRowid), u.id);
      return slug;
    });
    json(ctx, { slug }, 201);
  });

  r.post('/api/tournaments/:slug/duplicate', async (ctx) => {
    const u = requireUser(db, ctx);
    const src = requireMember(db, ctx.params.slug, u);
    const b = await ctx.body();
    const name = String(b.name ?? '').trim().slice(0, 80) || `${src.name} (Kopie)`;
    const cfg = readConfig(src);
    cfg.ceremony = null;
    const slug = tx(db, () => {
      const slug = makeSlug(db, name);
      const res = db.prepare('INSERT INTO tournaments (slug, owner_id, name, venue, config_json, wizard_step) VALUES (?, ?, ?, ?, ?, 1)').run(slug, u.id, name, src.venue, JSON.stringify(cfg));
      db.prepare("INSERT INTO members (tournament_id, user_id, role) VALUES (?, ?, 'besitzer')").run(Number(res.lastInsertRowid), u.id);
      return slug;
    });
    json(ctx, { slug }, 201);
  });

  r.delete('/api/tournaments/:slug', (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    db.prepare('DELETE FROM tournaments WHERE id = ?').run(t.id);
    json(ctx, { ok: true });
  });

  r.get('/api/t/:slug', (ctx) => {
    const u = requireUser(db, ctx);
    json(ctx, adminState(requireMember(db, ctx.params.slug, u), u));
  });

  // ---------------------------------------------------------------- Onboarding
  r.put('/api/t/:slug/setup', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    if (t.status !== 'entwurf') throw new HttpError(409, 'Der Plan ist festgeschrieben. Entsperre ihn zuerst.');
    const b = await ctx.body();
    const name = String(b.name ?? t.name).trim().slice(0, 80) || t.name;
    const date = b.date === null || b.date === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? t.date ?? '')) ? String(b.date ?? t.date) : t.date;
    const venue = String(b.venue ?? t.venue ?? '').trim().slice(0, 80) || null;
    const step = Math.max(1, Math.min(10, Number(b.step) || t.wizard_step));
    const cfg = b.config ? sanitizeConfig(b.config) : readConfig(t);
    const changed = b.config && JSON.stringify(cfg) !== JSON.stringify({ ...readConfig(t), ceremony: null });
    db.prepare(`UPDATE tournaments SET name = ?, date = ?, venue = ?, wizard_step = ?, config_json = ?, updated_at = datetime('now')
      ${changed ? ', draft_plan_json = NULL' : ''} WHERE id = ?`).run(name, date, venue, step, JSON.stringify(cfg), t.id);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/example', (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    if (t.status !== 'entwurf') throw new HttpError(409, 'Der Plan ist festgeschrieben.');
    const ex = exampleConfig();
    db.prepare("UPDATE tournaments SET config_json = ?, venue = COALESCE(venue, ?), draft_plan_json = NULL, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(ex.config), ex.venue, t.id);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/generate', (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    if (t.status !== 'entwurf') throw new HttpError(409, 'Der Plan ist festgeschrieben.');
    generateDraft(db, t);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/plan/swap', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    if (t.status !== 'entwurf') throw new HttpError(409, 'Der Plan ist festgeschrieben.');
    const b = await ctx.body();
    swapInDraft(db, t, b.a, b.b);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/plan/edit', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    if (t.status !== 'entwurf') throw new HttpError(409, 'Der Plan ist festgeschrieben. Entsperre ihn zuerst.');
    editDraft(db, t, await ctx.body());
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/finalize', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    if (t.status !== 'entwurf') throw new HttpError(409, 'Der Plan ist schon festgeschrieben.');
    const b = await ctx.body();
    finalize(db, t, b.force === true);
    broadcast(t.slug);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/reopen', (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    reopen(db, t);
    broadcast(t.slug);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  // Name, Datum, Ort – auch nach dem Festschreiben änderbar. Die Adresse (slug) bleibt, damit Links und QR-Codes gültig bleiben.
  r.put('/api/t/:slug/info', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    const b = await ctx.body();
    const name = String(b.name ?? t.name).trim().slice(0, 80);
    if (!name) throw new HttpError(400, 'Der Name darf nicht leer sein.');
    const date = b.date === null || b.date === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? t.date ?? '')) ? String(b.date ?? t.date) : t.date;
    const venue = String(b.venue ?? t.venue ?? '').trim().slice(0, 80) || null;
    db.prepare("UPDATE tournaments SET name = ?, date = ?, venue = ?, updated_at = datetime('now') WHERE id = ?").run(name, date, venue, t.id);
    if (t.status !== 'entwurf') broadcast(t.slug);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  // Teamnamen – auch nach dem Festschreiben änderbar. Spiele und Ergebnisse hängen an der Team-ID, daher bleibt alles erhalten.
  r.put('/api/t/:slug/teams', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    const b = await ctx.body();
    if (!Array.isArray(b.teams)) throw new HttpError(400, 'Ungültige Anfrage.');
    const cfg = readConfig(t);
    const names = new Map<string, string>();
    for (const x of b.teams) {
      const id = String(x?.id ?? '');
      if (!cfg.teams.some((tm) => tm.id === id)) throw new HttpError(400, 'Unbekanntes Team.');
      const name = String(x?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
      if (!name) throw new HttpError(400, 'Ein Teamname darf nicht leer sein.');
      names.set(id, name);
    }
    const teams = cfg.teams.map((tm) => ({ ...tm, name: names.get(tm.id) ?? tm.name }));
    for (const tm of teams) {
      const dup = teams.find((o) => o !== tm && o.competitionId === tm.competitionId && o.name.toLowerCase() === tm.name.toLowerCase());
      if (dup) throw new HttpError(400, `„${tm.name}“ gibt es in diesem Wettbewerb zweimal.`);
    }
    db.prepare("UPDATE tournaments SET config_json = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify({ ...cfg, teams }), t.id);
    if (t.status !== 'entwurf') broadcast(t.slug);
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  r.post('/api/t/:slug/featured', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    const b = await ctx.body();
    if (!u.isAdmin && b.featured) throw new HttpError(403, 'Nur Administratoren können ein Turnier unter /live hervorheben.');
    tx(db, () => {
      if (b.featured) db.prepare('UPDATE tournaments SET featured = 0').run();
      db.prepare('UPDATE tournaments SET featured = ? WHERE id = ?').run(b.featured ? 1 : 0, t.id);
    });
    json(ctx, adminState(getTournament(db, t.slug), u));
  });

  // ---------------------------------------------------------------- Helfer
  r.post('/api/t/:slug/members', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    const email = normalizeEmail((await ctx.body()).email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Bitte gib eine gültige E-Mail-Adresse ein.');
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
    if (existing) db.prepare("INSERT OR IGNORE INTO members (tournament_id, user_id, role) VALUES (?, ?, 'helfer')").run(t.id, existing.id);
    else db.prepare('INSERT OR IGNORE INTO invites (tournament_id, email) VALUES (?, ?)').run(t.id, email);
    json(ctx, { ...adminState(t, u), invited: !existing });
  });

  r.delete('/api/t/:slug/members/:key', (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u, true);
    const key = ctx.params.key;
    if (key.includes('@')) db.prepare('DELETE FROM invites WHERE tournament_id = ? AND email = ?').run(t.id, normalizeEmail(key));
    else {
      if (Number(key) === u.id) throw new HttpError(400, 'Du kannst dich nicht selbst entfernen.');
      db.prepare("DELETE FROM members WHERE tournament_id = ? AND user_id = ? AND role = 'helfer'").run(t.id, Number(key));
    }
    json(ctx, adminState(t, u));
  });

  // ---------------------------------------------------------------- Schiri-Links
  r.post('/api/t/:slug/referees', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u);
    const hallId = String((await ctx.body()).hallId ?? '');
    if (!readConfig(t).halls.some((h) => h.id === hallId)) throw new HttpError(400, 'Halle nicht gefunden.');
    db.prepare('INSERT INTO referee_tokens (token, tournament_id, hall_id) VALUES (?, ?, ?)').run(randomBytes(18).toString('base64url'), t.id, hallId);
    json(ctx, adminState(t, u));
  });
  r.delete('/api/t/:slug/referees/:token', (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u);
    db.prepare('DELETE FROM referee_tokens WHERE tournament_id = ? AND token = ?').run(t.id, ctx.params.token);
    json(ctx, adminState(t, u));
  });

  // ---------------------------------------------------------------- Live-Eingabe
  r.post('/api/t/:slug/ops', async (ctx) => {
    const u = requireUser(db, ctx);
    const t = requireMember(db, ctx.params.slug, u);
    const b = await ctx.body();
    const results = applyOps(db, t, { label: u.name }, b.ops);
    broadcast(t.slug);
    json(ctx, { results, state: adminState(getTournament(db, t.slug), u) });
  });

  const referee = (token: string) => {
    const row = db.prepare('SELECT r.hall_id, t.slug FROM referee_tokens r JOIN tournaments t ON t.id = r.tournament_id WHERE r.token = ?').get(token) as { hall_id: string; slug: string } | undefined;
    if (!row) throw new HttpError(404, 'Dieser Schiri-Link ist ungültig oder wurde widerrufen.');
    const t = getTournament(db, row.slug);
    const hall = readConfig(t).halls.find((h) => h.id === row.hall_id);
    return { t, hallId: row.hall_id, hallName: hall?.name ?? 'Halle' };
  };
  r.get('/api/s/:token', (ctx) => {
    const { t, hallId, hallName } = referee(ctx.params.token);
    json(ctx, { ...buildPublicState(db, t), hallId, hallName });
  });
  r.post('/api/s/:token/ops', async (ctx) => {
    const { t, hallId, hallName } = referee(ctx.params.token);
    const actor: Actor = { label: `Schiri ${hallName}`, hallId };
    const results = applyOps(db, t, actor, (await ctx.body()).ops);
    broadcast(t.slug);
    json(ctx, { results, state: { ...buildPublicState(db, getTournament(db, t.slug)), hallId, hallName } });
  });

  // ---------------------------------------------------------------- Öffentlich
  const publicTournament = (slug: string) => {
    const t = getTournament(db, slug);
    if (t.status === 'entwurf') throw new HttpError(404, 'Dieses Turnier ist noch nicht veröffentlicht.');
    return t;
  };
  r.get('/api/public/:slug', (ctx) => json(ctx, buildPublicState(db, publicTournament(ctx.params.slug))));
  r.get('/api/public/:slug/events', (ctx) => {
    const t = publicTournament(ctx.params.slug);
    subscribe(t.slug, ctx.res, buildPublicState(db, t));
  });
  r.get('/api/featured', (ctx) => {
    const t = db.prepare("SELECT slug FROM tournaments WHERE featured = 1 AND status != 'entwurf' LIMIT 1").get() as { slug: string } | undefined;
    const fallback = db.prepare("SELECT slug FROM tournaments WHERE status IN ('live', 'startklar') ORDER BY updated_at DESC LIMIT 1").get() as { slug: string } | undefined;
    json(ctx, { slug: t?.slug ?? fallback?.slug ?? null });
  });

  // ---------------------------------------------------------------- Systemverwaltung (Update-Knopf)
  const updateDir = join(config.dataDir, 'update-requests');
  const statusFile = process.env.UPDATE_STATUS_FILE ?? '/var/lib/turnier-update/status.json';
  r.get('/api/system', (ctx) => {
    const u = requireUser(db, ctx);
    if (!u.isAdmin) throw new HttpError(403, 'Nur für Administratoren.');
    let update: unknown = null;
    try { if (existsSync(statusFile)) update = JSON.parse(readFileSync(statusFile, 'utf8')); } catch { /* ignorieren */ }
    const counts = db.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM tournaments) AS tournaments').get();
    json(ctx, { version: version(), uptime: Math.round((Date.now() - startedAt) / 1000), listeners: listenerCount(), counts, update });
  });
  r.post('/api/system/update', (ctx) => {
    const u = requireUser(db, ctx);
    if (!u.isAdmin) throw new HttpError(403, 'Nur für Administratoren.');
    mkdirSync(updateDir, { recursive: true });
    writeFileSync(join(updateDir, `${Date.now()}.request`), '');
    json(ctx, { ok: true, message: 'Update angefordert. Die App startet gleich neu.' });
  });

  // ---------------------------------------------------------------- Handler
  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    try {
      if (url.pathname.startsWith('/api/')) {
        // CSRF-Schutz: zustandsändernde Anfragen nur von der eigenen Seite
        if (method !== 'GET' && method !== 'HEAD') {
          const origin = req.headers.origin;
          const host = req.headers['x-forwarded-host'] ?? req.headers.host;
          if (origin && host && new URL(origin).host !== host) throw new HttpError(403, 'Fremde Herkunft.');
        }
        const m = r.match(method, url.pathname);
        if (!m) throw new HttpError(404, 'Nicht gefunden.');
        const ctx: Ctx = {
          req, res, url, params: m.params, ip: clientIp(req), cookies: parseCookies(req.headers.cookie),
          body: () => readBody(req),
        };
        await m.route.handler(ctx);
        return;
      }
      if (serveStatic(req, res, url.pathname)) return;
      throw new HttpError(404, 'Nicht gefunden.');
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof HttpError) {
        if (e.status === 401) res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
        sendJson(res, e.status, { error: e.message });
      } else {
        console.error(e);
        sendJson(res, 500, { error: 'Interner Fehler. Bitte noch einmal versuchen.' });
      }
    }
  };
}
