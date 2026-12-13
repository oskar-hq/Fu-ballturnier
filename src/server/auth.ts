// Accounts: Registrieren, Anmelden, Sessions, Rate-Limit.
// Passwörter mit scrypt (node:crypto), Session-Token zufällig, in der DB nur als SHA-256-Hash.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
import { tx, type DB } from './db.ts';
import { HttpError, type Ctx } from './http.ts';

export interface User {
  id: number;
  email: string;
  name: string;
  isAdmin: boolean;
}

const SESSION_DAYS = 60;
export const COOKIE = 'turnier_sitzung';

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, n, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const hash = Buffer.from(hashB64, 'base64');
  const calc = scryptSync(pw, Buffer.from(saltB64, 'base64'), hash.length, { N: Number(n), r: 8, p: 1 });
  return timingSafeEqual(hash, calc);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function normalizeEmail(e: unknown): string {
  return String(e ?? '').trim().toLowerCase();
}

export function validateCredentials(email: string, password: string) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'Bitte gib eine gültige E-Mail-Adresse ein.');
  if (password.length < 8) throw new HttpError(400, 'Das Passwort braucht mindestens 8 Zeichen.');
  if (password.length > 200) throw new HttpError(400, 'Das Passwort ist zu lang.');
}

// ---------------------------------------------------------------------------
// Rate-Limit (im Speicher; ein Prozess)

const buckets = new Map<string, number[]>();
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const list = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max * config.rateLimitFactor) {
    const wait = Math.ceil((windowMs - (now - list[0])) / 60000);
    throw new HttpError(429, `Zu viele Versuche. Bitte warte ${wait} Minute${wait === 1 ? '' : 'n'}.`);
  }
  list.push(now);
  buckets.set(key, list);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (v.every((t) => now - t > 3_600_000)) buckets.delete(k);
}, 600_000).unref();

// ---------------------------------------------------------------------------

export function createSession(db: DB, userId: number): string {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(sha(token), userId, now + SESSION_DAYS * 86400_000, now);
  return token;
}

export function sessionCookie(token: string, maxAgeSec = SESSION_DAYS * 86400): string {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${config.cookieSecure ? '; Secure' : ''}`;
}

export function userFromRequest(db: DB, ctx: Pick<Ctx, 'cookies'>): User | null {
  const token = ctx.cookies[COOKIE];
  if (!token) return null;
  const row = db.prepare('SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(sha(token)) as
    | { id: number; email: string; name: string; expires_at: number }
    | undefined;
  if (!row || row.expires_at < Date.now()) return null;
  return { id: row.id, email: row.email, name: row.name, isAdmin: config.adminEmails.includes(row.email) };
}

export function requireUser(db: DB, ctx: Ctx): User {
  const u = userFromRequest(db, ctx);
  if (!u) throw new HttpError(401, 'Bitte melde dich an.');
  return u;
}

export function register(db: DB, ip: string, body: { email?: string; password?: string; name?: string; website?: string }): { user: User; token: string } {
  if (!config.registrationOpen) throw new HttpError(403, 'Registrierung ist geschlossen.');
  // Honeypot: Bots füllen das unsichtbare Feld „website“ aus
  if (body.website) throw new HttpError(400, 'Registrierung fehlgeschlagen.');
  rateLimit(`reg:${ip}`, 10, 3_600_000);
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? '');
  const name = String(body.name ?? '').trim().slice(0, 80) || email.split('@')[0];
  validateCredentials(email, password);
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Zu dieser E-Mail gibt es schon einen Account. Melde dich an.');
    const r = db.prepare('INSERT INTO users (email, name, pw_hash) VALUES (?, ?, ?)').run(email, name, hashPassword(password));
    const id = Number(r.lastInsertRowid);
    // Offene Helfer-Einladungen einlösen
    const invites = db.prepare('SELECT tournament_id FROM invites WHERE email = ?').all(email) as { tournament_id: number }[];
    for (const inv of invites) {
      db.prepare("INSERT OR IGNORE INTO members (tournament_id, user_id, role) VALUES (?, ?, 'helfer')").run(inv.tournament_id, id);
    }
    db.prepare('DELETE FROM invites WHERE email = ?').run(email);
    const token = createSession(db, id);
    return { user: { id, email, name, isAdmin: config.adminEmails.includes(email) }, token };
  });
}

export function login(db: DB, ip: string, body: { email?: string; password?: string }): { user: User; token: string } {
  const email = normalizeEmail(body.email);
  rateLimit(`login-ip:${ip}`, 20, 900_000);
  rateLimit(`login:${email}`, 8, 900_000);
  const row = db.prepare('SELECT id, email, name, pw_hash FROM users WHERE email = ?').get(email) as
    | { id: number; email: string; name: string; pw_hash: string }
    | undefined;
  // Auch bei unbekannter E-Mail hashen, damit die Antwortzeit nichts verrät
  const ok = row ? verifyPassword(String(body.password ?? ''), row.pw_hash) : (verifyPassword('x', hashPassword('y')), false);
  if (!row || !ok) throw new HttpError(401, 'E-Mail oder Passwort stimmt nicht.');
  return { user: { id: row.id, email: row.email, name: row.name, isAdmin: config.adminEmails.includes(row.email) }, token: createSession(db, row.id) };
}

export function logout(db: DB, ctx: Pick<Ctx, 'cookies'>) {
  const token = ctx.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

export function setPassword(db: DB, email: string, password: string): boolean {
  validateCredentials(normalizeEmail(email), password);
  const r = db.prepare('UPDATE users SET pw_hash = ? WHERE email = ?').run(hashPassword(password), normalizeEmail(email));
  if (r.changes) {
    // alle Sitzungen beenden
    db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)').run(normalizeEmail(email));
  }
  return r.changes > 0;
}

export function cleanupSessions(db: DB) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}
