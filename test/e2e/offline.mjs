// E2E: Eingabe ohne Netz. Tore werden lokal gepuffert, Status „offline – n wartet“,
// nach Wiederverbindung genau ein Stand auf dem Server.
// Aufruf: node test/e2e/offline.mjs [baseUrl] [screenshotDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright');

const BASE = process.argv[2] ?? 'http://localhost:3000';
const SHOTS = process.argv[3] ?? 'test-results';
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const call = (method, path, body) => page.evaluate(async ([m, p, b]) => {
  const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}, [method, path, body]);

await page.goto(`${BASE}/`);
await call('POST', '/api/auth/register', { name: 'Offline', email: `offline-${Date.now()}@example.org`, password: 'offline-123' });
const { slug } = await call('POST', '/api/tournaments', { name: 'Offline-Test' });
await call('POST', `/api/t/${slug}/example`);
await call('POST', `/api/t/${slug}/generate`);
await call('POST', `/api/t/${slug}/finalize`, {});

await page.goto(`${BASE}/t/${slug}/admin`);
await page.getByTestId('start').first().waitFor();
await page.getByTestId('start').first().click();
await page.waitForFunction(() => document.querySelector('[data-testid=sync]')?.textContent === 'gespeichert');

await ctx.setOffline(true);
const inc = page.getByTestId('inc-home').first();
await inc.click(); await inc.click(); await page.getByTestId('inc-away').first().click();
await page.waitForTimeout(600);
const offlineLabel = await page.getByTestId('sync').innerText();
await page.screenshot({ path: `${SHOTS}/offline.png` });
console.log('Ohne Netz:', offlineLabel);
if (!/offline|wird gesendet/.test(offlineLabel)) throw new Error('Status zeigt nicht, dass Eingaben warten');

// Neu laden ohne Netz würde die Seite verlieren; die Warteschlange liegt in localStorage → Netz an
await ctx.setOffline(false);
await page.waitForFunction(() => document.querySelector('[data-testid=sync]')?.textContent === 'gespeichert', null, { timeout: 15000 });
const st = await call('GET', `/api/t/${slug}`);
const m = st.matches.find((x) => x.status === 'laeuft');
console.log(`Server-Stand: ${m.homeGoals}:${m.awayGoals}`);
if (m.homeGoals !== 2 || m.awayGoals !== 1) throw new Error('Server-Stand falsch');
const scoreChanges = st.changes.filter((c) => c.kind === 'match').length;
console.log(`Protokoll-Einträge (Spiel): ${scoreChanges}`);
if (errors.length) throw new Error(errors.join('\n'));
console.log('OK');
await browser.close();
