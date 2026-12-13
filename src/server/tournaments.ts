// Turniere laden/speichern und den Gesamtzustand (Tabellen, Endrunde, Endstand) berechnen.

import { randomBytes } from 'node:crypto';
import { deriveState, finalRanking, needsPenalties } from '../core/knockout.ts';
import { DEFAULT_RULES, type Competition, type Group, type Hall, type Lot, type Match, type Rules, type Team, type TimeSettings, type TournamentDef } from '../core/types.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import type { User } from './auth.ts';

export interface TournamentConfig {
  time: TimeSettings;
  halls: Hall[];
  competitions: Competition[];
  teams: Team[];
  groups: Group[];
  rules: Rules;
  /** Anstoß der Siegerehrung (wird beim Festschreiben gesetzt) */
  ceremony: number | null;
}

export interface TournamentRow {
  id: number;
  slug: string;
  owner_id: number;
  name: string;
  date: string | null;
  venue: string | null;
  status: 'entwurf' | 'startklar' | 'live' | 'beendet';
  wizard_step: number;
  config_json: string;
  draft_plan_json: string | null;
  featured: number;
  updated_at: string;
}

export function defaultConfig(): TournamentConfig {
  return {
    time: { start: 8 * 60 + 30, matchMinutes: 10, breakMinutes: 5, latestEnd: 13 * 60 },
    halls: [],
    competitions: [],
    teams: [],
    groups: [],
    rules: { ...DEFAULT_RULES },
    ceremony: null,
  };
}

export function toDef(c: TournamentConfig): TournamentDef {
  return { competitions: c.competitions, groups: c.groups, teams: c.teams, halls: c.halls, rules: c.rules, time: c.time };
}

export function newId(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString('hex')}`;
}

export function makeSlug(db: DB, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'turnier';
  let slug = base;
  for (let i = 2; db.prepare('SELECT 1 FROM tournaments WHERE slug = ?').get(slug); i++) slug = `${base}-${i}`;
  return slug;
}

export function getTournament(db: DB, slug: string): TournamentRow {
  const t = db.prepare('SELECT * FROM tournaments WHERE slug = ?').get(slug) as TournamentRow | undefined;
  if (!t) throw new HttpError(404, 'Turnier nicht gefunden.');
  return t;
}

export function roleOf(db: DB, t: TournamentRow, user: User): 'besitzer' | 'helfer' | null {
  const r = db.prepare('SELECT role FROM members WHERE tournament_id = ? AND user_id = ?').get(t.id, user.id) as { role: 'besitzer' | 'helfer' } | undefined;
  return r?.role ?? null;
}

export function requireMember(db: DB, slug: string, user: User, ownerOnly = false): TournamentRow {
  const t = getTournament(db, slug);
  const role = roleOf(db, t, user);
  if (!role) throw new HttpError(404, 'Turnier nicht gefunden.');
  if (ownerOnly && role !== 'besitzer') throw new HttpError(403, 'Das darf nur der Besitzer des Turniers.');
  return t;
}

export function readConfig(t: TournamentRow): TournamentConfig {
  return { ...defaultConfig(), ...JSON.parse(t.config_json) };
}

// ---------------------------------------------------------------------------
// Spiele

interface MatchRow {
  id: string; competition_id: string; phase: 'gruppe' | 'ko'; group_id: string | null; ko_label: string | null; leg: number | null;
  home_team_id: string | null; away_team_id: string | null; home_src: string | null; away_src: string | null;
  slot: number; hall_id: string; kickoff: number; status: Match['status'];
  home_goals: number; away_goals: number; pen_home: number | null; pen_away: number | null; version: number; updated_at: number;
}

export function rowToMatch(r: MatchRow): Match & { version: number; updatedAt: number } {
  return {
    id: r.id, competitionId: r.competition_id, phase: r.phase, groupId: r.group_id, koLabel: r.ko_label, leg: r.leg,
    homeTeamId: r.home_team_id, awayTeamId: r.away_team_id, homeSrc: r.home_src, awaySrc: r.away_src,
    slot: r.slot, hallId: r.hall_id, kickoff: r.kickoff, status: r.status,
    homeGoals: r.home_goals, awayGoals: r.away_goals, penHome: r.pen_home, penAway: r.pen_away,
    version: r.version, updatedAt: r.updated_at,
  };
}

export function loadMatches(db: DB, tid: number) {
  return (db.prepare('SELECT * FROM matches WHERE tournament_id = ? ORDER BY slot, hall_id').all(tid) as unknown as MatchRow[]).map(rowToMatch);
}

export function insertMatches(db: DB, tid: number, matches: Match[]) {
  const st = db.prepare(`INSERT INTO matches (tournament_id, id, competition_id, phase, group_id, ko_label, leg, home_team_id, away_team_id, home_src, away_src, slot, hall_id, kickoff, status, home_goals, away_goals, pen_home, pen_away, version, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`);
  for (const m of matches) {
    st.run(tid, m.id, m.competitionId, m.phase, m.groupId, m.koLabel, m.leg, m.homeTeamId, m.awayTeamId, m.homeSrc, m.awaySrc, m.slot, m.hallId, m.kickoff, m.status, m.homeGoals, m.awayGoals, m.penHome, m.penAway);
  }
}

export function loadLots(db: DB, tid: number): Lot[] {
  return (db.prepare('SELECT group_id, order_json FROM lots WHERE tournament_id = ?').all(tid) as { group_id: string; order_json: string }[]).map((r) => ({
    groupId: r.group_id,
    order: JSON.parse(r.order_json),
  }));
}

export function stateVersion(db: DB, tid: number): number {
  const r = db.prepare('SELECT COALESCE(MAX(id), 0) AS v FROM changes WHERE tournament_id = ?').get(tid) as { v: number };
  return r.v;
}

// ---------------------------------------------------------------------------
// Öffentlicher Zustand (wird auch per SSE verschickt)

export function buildPublicState(db: DB, t: TournamentRow) {
  const cfg = readConfig(t);
  const matches = loadMatches(db, t.id);
  const lots = loadLots(db, t.id);
  const derived = deriveState(cfg.competitions, cfg.groups, matches, lots);
  const versionById = new Map(matches.map((m) => [m.id, m.version]));
  return {
    tournament: {
      slug: t.slug, name: t.name, date: t.date, venue: t.venue, status: t.status, ceremony: cfg.ceremony,
    },
    time: cfg.time,
    halls: cfg.halls,
    competitions: cfg.competitions,
    teams: cfg.teams.map((x) => ({ id: x.id, name: x.name, competitionId: x.competitionId })),
    groups: cfg.groups,
    matches: derived.matches.map((m) => ({ ...m, version: versionById.get(m.id) ?? 0, needsPenalties: m.phase === 'ko' && m.status === 'beendet' && needsPenalties(m) })),
    standings: derived.standings,
    rankings: Object.fromEntries(cfg.competitions.map((c) => [c.id, finalRanking(c.id, derived, cfg.groups)])),
    openLots: derived.standings.flatMap((s) => s.openLots),
    conflicts: derived.conflicts,
    version: stateVersion(db, t.id),
    serverTime: Date.now(),
  };
}

export type PublicState = ReturnType<typeof buildPublicState>;

/** Alle Spiele beendet → Turnierstatus „beendet“, sonst „live“ (sobald etwas passiert ist). */
export function updateTournamentStatus(db: DB, t: TournamentRow) {
  if (t.status === 'entwurf') return;
  const counts = db.prepare("SELECT COUNT(*) AS n, SUM(status = 'beendet') AS done, SUM(status != 'geplant') AS started FROM matches WHERE tournament_id = ?").get(t.id) as {
    n: number; done: number; started: number;
  };
  let status: TournamentRow['status'] = 'startklar';
  if (counts.n > 0 && counts.done === counts.n) status = 'beendet';
  else if (counts.started > 0 || db.prepare('SELECT 1 FROM changes WHERE tournament_id = ? LIMIT 1').get(t.id)) status = 'live';
  if (status !== t.status) {
    db.prepare("UPDATE tournaments SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, t.id);
    t.status = status;
  }
}
