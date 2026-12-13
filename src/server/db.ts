// SQLite über das in Node 24 eingebaute node:sqlite. WAL-Modus, Migrationen nummeriert.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS: string[] = [
  // 1: Grundschema
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    pw_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE tournaments (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    owner_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    date TEXT,
    venue TEXT,
    status TEXT NOT NULL DEFAULT 'entwurf',   -- entwurf | startklar | live | beendet
    wizard_step INTEGER NOT NULL DEFAULT 1,
    config_json TEXT NOT NULL,                -- Wettbewerbe, Teams, Gruppen, Hallen, Regeln, Zeiten
    draft_plan_json TEXT,                     -- Vorschau-Plan vor dem Festschreiben
    featured INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE members (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,                        -- besitzer | helfer
    PRIMARY KEY (tournament_id, user_id)
  );
  CREATE TABLE invites (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (tournament_id, email)
  );

  CREATE TABLE matches (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    competition_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    group_id TEXT,
    ko_label TEXT,
    leg INTEGER,
    home_team_id TEXT,
    away_team_id TEXT,
    home_src TEXT,
    away_src TEXT,
    slot INTEGER NOT NULL,
    hall_id TEXT NOT NULL,
    kickoff INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'geplant',
    home_goals INTEGER NOT NULL DEFAULT 0,
    away_goals INTEGER NOT NULL DEFAULT 0,
    pen_home INTEGER,
    pen_away INTEGER,
    version INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tournament_id, id)
  );

  CREATE TABLE lots (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL,
    order_json TEXT NOT NULL,
    PRIMARY KEY (tournament_id, group_id, order_json)
  );

  CREATE TABLE referee_tokens (
    token TEXT PRIMARY KEY,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    hall_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE changes (
    id INTEGER PRIMARY KEY,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    kind TEXT NOT NULL,
    entity TEXT NOT NULL,
    summary TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT,
    undo_of INTEGER,
    undone_by INTEGER
  );
  CREATE INDEX changes_t ON changes(tournament_id, id);

  CREATE TABLE ops (
    op_id TEXT PRIMARY KEY,
    tournament_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    result_json TEXT NOT NULL
  );
  `,
];

export type DB = DatabaseSync;

export function openDb(file?: string): DB {
  let path = file ?? ':memory:';
  if (file && file !== ':memory:') {
    mkdirSync(join(file, '..'), { recursive: true });
    path = file;
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let i = current; i < MIGRATIONS.length; i++) {
    tx(db, () => {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
}

/** Führt fn in einer Transaktion aus (verschachtelt über Savepoints). */
let depth = 0;
export function tx<T>(db: DB, fn: () => T): T {
  const sp = `sp${depth}`;
  db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
  depth++;
  try {
    const r = fn();
    depth--;
    db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    return r;
  } catch (e) {
    depth--;
    db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  }
}

export function dbFile(dataDir: string) {
  return join(dataDir, 'turnier.sqlite');
}
