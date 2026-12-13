// Konfiguration aus Umgebungsvariablen bzw. .env (eigener Mini-Parser, keine Abhängigkeit).

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadDotEnv(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

loadDotEnv(resolve(process.env.ENV_FILE ?? '.env'));

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  dataDir: resolve(env.DATA_DIR ?? './daten'),
  /** Wer Systemseite und Update-Knopf sieht (Komma-getrennt) */
  adminEmails: (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  /** Secure-Flag für Cookies (hinter Cloudflare immer an) */
  cookieSecure: (env.COOKIE_SECURE ?? 'true') !== 'false',
  /** Öffentliche Adresse, z. B. https://turnier.oskarjacobsen.de (für QR-Code und Links) */
  publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''),
  /** Hinter einem Proxy (Cloudflare-Tunnel): echte IP aus CF-Connecting-IP */
  trustProxy: (env.TRUST_PROXY ?? 'true') !== 'false',
  registrationOpen: (env.REGISTRATION_OPEN ?? 'true') !== 'false',
  staticDir: resolve(env.STATIC_DIR ?? './dist'),
  /** Für Tests: Rate-Limits lockern */
  rateLimitFactor: Number(env.RATE_LIMIT_FACTOR ?? 1),
};

export function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'));
    let commit = '';
    try {
      const head = readFileSync(resolve(import.meta.dirname, '../../.git/HEAD'), 'utf8').trim();
      let ref = head;
      if (head.startsWith('ref:')) {
        const name = head.slice(5).trim();
        const loose = resolve(import.meta.dirname, '../../.git', name);
        ref = existsSync(loose)
          ? readFileSync(loose, 'utf8').trim()
          : (readFileSync(resolve(import.meta.dirname, '../../.git/packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${name}`)) ?? '').split(' ')[0];
      }
      commit = ref.slice(0, 7);
    } catch { /* kein Git */ }
    return commit ? `${pkg.version}+${commit}` : pkg.version;
  } catch {
    return 'unbekannt';
  }
}
