// Passwort zurücksetzen (es gibt keinen Mailversand):
//   npm run passwort-setzen -- name@example.org            → fragt das neue Passwort ab
//   npm run passwort-setzen -- name@example.org --zufall   → erzeugt eins und zeigt es an
// Alle Sitzungen dieses Accounts werden abgemeldet.
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { setPassword } from '../src/server/auth.ts';
import { config } from '../src/server/config.ts';
import { dbFile, openDb } from '../src/server/db.ts';

const email = process.argv[2];
if (!email || email.startsWith('-')) {
  console.error('Aufruf: npm run passwort-setzen -- <email> [--zufall]');
  process.exit(1);
}
let password: string;
if (process.argv.includes('--zufall')) {
  password = randomBytes(9).toString('base64url');
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = (await rl.question('Neues Passwort (mindestens 8 Zeichen): ')).trim();
  rl.close();
}
if (password.length < 8) { console.error('Zu kurz – mindestens 8 Zeichen.'); process.exit(1); }
const db = openDb(dbFile(config.dataDir));
if (!setPassword(db, email, password)) { console.error(`Kein Account mit der E-Mail ${email}.`); process.exit(1); }
console.log(`Passwort für ${email} gesetzt${process.argv.includes('--zufall') ? `: ${password}` : ''}. Alle Sitzungen wurden abgemeldet.`);
db.close();
