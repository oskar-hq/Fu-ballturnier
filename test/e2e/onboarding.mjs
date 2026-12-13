// E2E: Registrieren → Seed-Turnier durch alle 10 Onboarding-Schritte klicken → festschreiben.
// Aufruf: node test/e2e/onboarding.mjs [baseUrl] [screenshotDir]
// Erwartet einen laufenden Server (npm start) mit gebautem Frontend.
import { createRequire } from 'node:module';
// Playwright ist keine Projekt-Abhängigkeit: lokal installiertes oder per PLAYWRIGHT_PATH angegebenes Paket.
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright');
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:3000';
const SHOTS = process.argv[3] ?? 'test-results';
mkdirSync(SHOTS, { recursive: true });

const GIRLS = ['Pink Pony Club', 'Lorax', 'FC Voll daneben', 'SG Schuss mit lustig', '1. FC Pfeifen', 'FC lass mal lassen', 'Lehrerinnen'];
const BOYS = ['Lehrer', 'Haramball', 'Die Kraft der Küste', '1. FC Wuselig', 'Vollsuff United', 'Team Olli', 'Team Omar'];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const tid = (id) => page.getByTestId(id);
const next = async () => { await tid('wizard-next').click(); await page.waitForTimeout(250); };
const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

const email = `e2e-${Date.now()}@example.org`;
await page.goto(`${BASE}/registrieren`);
await page.fill('input[name=name]', 'Oskar');
await page.fill('input[name=email]', email);
await page.fill('input[name=password]', 'geheim-123');
await tid('auth-submit').click();
await page.waitForURL('**/turniere');

await tid('new-tournament').click();
await page.getByPlaceholder('Schulturnier 2027').fill('Schul-Fußballturnier');
await tid('create-tournament').click();
await page.waitForURL('**/einrichten/1');

// 1 Turnier
await tid('info-date').fill('2027-02-12');
await tid('info-venue').fill('Sporthalle');
await shot('01-turnier');
await next();
// 2 Zeiten (Standard 08:30, 10+5, Ende 13:00)
await page.waitForURL('**/einrichten/2');
await tid('time-start').fill('08:30');
await tid('time-end').fill('13:00');
await shot('02-zeiten');
await next();
// 3 Hallen
await tid('hall-0').fill('Große Halle');
await tid('add-hall').click();
await tid('hall-1').fill('Kleine Halle');
await next();
// 4 Wettbewerbe
await tid('comp-0').fill('Mädchen');
await tid('add-comp').click();
await tid('comp-1').fill('Jungen');
await next();
// 5 Teams
await tid('teams-0').fill(GIRLS.join('\n'));
await page.getByRole('tab', { name: 'Jungen' }).click();
await tid('teams-1').fill(BOYS.join('\n'));
await shot('05-teams');
await next();
// 6 Gruppen: A = erste 4, B = letzte 3 (B mit Hin & Rück)
for (const [comp, teams] of [['Mädchen', GIRLS], ['Jungen', BOYS]]) {
  await page.getByRole('tab', { name: comp }).click();
  await page.waitForTimeout(150);
  await tid('groups-2').click();
  for (const [i, t] of teams.entries()) {
    const sel = tid(`assign-${t}`);
    const opts = await sel.locator('option').allTextContents();
    await sel.selectOption({ label: i < 4 ? 'Gr. A' : 'Gr. B' });
    if (!opts.length) throw new Error('keine Gruppen');
  }
  if (comp === 'Mädchen') await shot('06-gruppen-tipp');
  await tid('mode-hr-B').click();
}
await shot('06-gruppen');
await next();
// 7 Endrunde (Standard: 2 weiter, über Kreuz, Platz 3)
await shot('07-endrunde');
await next();
// 8 Regeln (Standard: alle an)
await next();
// 9 Vorschau
await page.waitForURL('**/einrichten/9');
await tid('plan-status').waitFor({ timeout: 20000 });
const status = await tid('plan-status').innerText();
await page.setViewportSize({ width: 1280, height: 900 });
await shot('09-vorschau');
console.log('Vorschau:', status.replace(/\n+/g, ' | '));
if ((await tid('plan-problem').count()) > 0) throw new Error('Vorschau meldet Problem');
await next();
// 10 Festschreiben
await tid('finalize').waitFor();
const label = await tid('finalize').innerText();
if (!/^Festschreiben/.test(label.trim())) throw new Error(`Plan hat harte Verstöße: ${label}`);
await page.setViewportSize({ width: 390, height: 844 });
await shot('10-festschreiben');
await tid('finalize').click();
await page.waitForURL('**/admin', { timeout: 10000 });
await page.waitForTimeout(500);
await shot('11-turnierleitung');

const slug = new URL(page.url()).pathname.split('/')[2];
const state = await page.evaluate(async (s) => (await fetch(`/api/t/${s}`)).json(), slug);
const groupMatches = state.matches.filter((m) => m.phase === 'gruppe');
const slots = new Set(groupMatches.map((m) => m.kickoff));
const fmt = (k) => `${String(Math.floor(k / 60)).padStart(2, '0')}:${String(k % 60).padStart(2, '0')}`;
console.log(`Slug: ${slug}, Status: ${state.tournament.status}, Spiele: ${state.matches.length}, Gruppen-Zeitfenster: ${slots.size} (${fmt(Math.min(...slots))}–${fmt(Math.max(...slots))})`);
console.log('Endrunde:', state.matches.filter((m) => m.phase === 'ko').sort((a, b) => a.kickoff - b.kickoff).map((m) => `${fmt(m.kickoff)} ${m.koLabel}`).join(', '));
if (slots.size !== 12) throw new Error(`Erwartet 12 Gruppen-Zeitfenster, bekommen ${slots.size}`);
if (errors.length) throw new Error(`Browser-Fehler:\n${errors.join('\n')}`);
console.log(`OK – ${email}`);
await browser.close();
process.stdout.write(`SLUG=${slug}\n`);
