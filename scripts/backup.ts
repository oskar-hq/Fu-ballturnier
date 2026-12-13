// Konsistente Sicherung der SQLite-Datenbank im laufenden Betrieb (VACUUM INTO).
// Behält die letzten 14 Sicherungen in <DATA_DIR>/backups.
//   npm run backup
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/server/config.ts';
import { dbFile, openDb } from '../src/server/db.ts';

const KEEP = Number(process.env.BACKUP_KEEP ?? 14);
const dir = join(config.dataDir, 'backups');
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
let target = join(dir, `turnier-${stamp}.sqlite`);
for (let i = 2; existsSync(target); i++) target = join(dir, `turnier-${stamp}-${i}.sqlite`);
const db = openDb(dbFile(config.dataDir));
db.prepare('VACUUM INTO ?').run(target);
db.close();
const files = readdirSync(dir).filter((f) => /^turnier-.*\.sqlite$/.test(f)).sort();
for (const f of files.slice(0, Math.max(0, files.length - KEEP))) rmSync(join(dir, f));
console.log(`Sicherung: ${target} (${(statSync(target).size / 1024).toFixed(0)} kB), ${Math.min(files.length, KEEP)} vorhanden`);
