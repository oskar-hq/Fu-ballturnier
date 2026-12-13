// Live-Eingaben als idempotente Operationen.
// Jede Operation trägt eine vom Gerät erzeugte op_id. Kommt dieselbe op_id zweimal an
// (z. B. nach Verbindungsabbruch erneut gesendet), wird sie nur einmal angewendet.
// Werte sind absolut („2:1“), nicht relativ („+1“) – Wiederholen ist dadurch ungefährlich.
// Jede Änderung landet im Protokoll (changes) mit altem und neuem Wert und lässt sich rückgängig machen.

import { deriveState } from '../core/knockout.ts';
import { formatTime, shiftKickoffs } from '../core/time.ts';
import type { Match, MatchStatus } from '../core/types.ts';
import { tx, type DB } from './db.ts';
import { HttpError } from './http.ts';
import { loadLots, loadMatches, readConfig, updateTournamentStatus, type TournamentRow } from './tournaments.ts';

export type Op =
  | { opId: string; type: 'score'; matchId: string; home: number; away: number }
  | { opId: string; type: 'status'; matchId: string; status: MatchStatus }
  | { opId: string; type: 'penalties'; matchId: string; home: number | null; away: number | null }
  | { opId: string; type: 'lot'; groupId: string; order: string[] }
  | { opId: string; type: 'shift'; from: number; minutes: number }
  | { opId: string; type: 'undo'; changeId: number };

export interface OpResult {
  opId: string;
  ok: boolean;
  error?: string;
  duplicate?: boolean;
}

export interface Actor {
  label: string;
  /** Schiri-Link: nur Spiele dieser Halle */
  hallId?: string;
}

type Snapshot = Pick<Match, 'status' | 'homeGoals' | 'awayGoals' | 'penHome' | 'penAway' | 'homeTeamId' | 'awayTeamId'>;

const snap = (m: Match): Snapshot => ({
  status: m.status, homeGoals: m.homeGoals, awayGoals: m.awayGoals, penHome: m.penHome, penAway: m.penAway, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId,
});

function writeMatch(db: DB, tid: number, id: string, s: Snapshot) {
  db.prepare(`UPDATE matches SET status = ?, home_goals = ?, away_goals = ?, pen_home = ?, pen_away = ?, home_team_id = ?, away_team_id = ?,
    version = version + 1, updated_at = ? WHERE tournament_id = ? AND id = ?`).run(
    s.status, s.homeGoals, s.awayGoals, s.penHome, s.penAway, s.homeTeamId, s.awayTeamId, Date.now(), tid, id,
  );
}

function logChange(db: DB, tid: number, actor: string, kind: string, entity: string, summary: string, before: unknown, after: unknown, undoOf: number | null = null): number {
  const r = db.prepare('INSERT INTO changes (tournament_id, at, actor, kind, entity, summary, before_json, after_json, undo_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    tid, Date.now(), actor, kind, entity, summary, JSON.stringify(before), JSON.stringify(after), undoOf,
  );
  return Number(r.lastInsertRowid);
}

const clampGoals = (n: unknown) => {
  const v = Number(n);
  if (!Number.isInteger(v) || v < 0 || v > 99) throw new HttpError(400, 'Ungültige Toranzahl.');
  return v;
};

function describeMatch(cfg: ReturnType<typeof readConfig>, m: Match) {
  const team = (id: string | null) => cfg.teams.find((t) => t.id === id)?.name ?? '?';
  const comp = cfg.competitions.find((c) => c.id === m.competitionId)?.name ?? '';
  return `${comp} ${formatTime(m.kickoff)} ${team(m.homeTeamId)} – ${team(m.awayTeamId)}`;
}

function scoreText(s: Snapshot) {
  const pen = s.penHome != null && s.penAway != null ? ` (${s.penHome}:${s.penAway} n. N.)` : '';
  const st = s.status === 'beendet' ? 'beendet' : s.status === 'laeuft' ? 'läuft' : 'geplant';
  return `${s.homeGoals}:${s.awayGoals}${pen} ${st}`;
}

/** Wendet eine Operation an (innerhalb einer Transaktion). */
function applyOne(db: DB, t: TournamentRow, actor: Actor, op: Op) {
  const cfg = readConfig(t);
  if (t.status === 'entwurf') throw new HttpError(409, 'Der Spielplan ist noch nicht festgeschrieben.');

  const getMatch = (id: string) => {
    const m = loadMatches(db, t.id).find((x) => x.id === id);
    if (!m) throw new HttpError(404, 'Spiel nicht gefunden.');
    if (actor.hallId && m.hallId !== actor.hallId) throw new HttpError(403, 'Dieses Spiel gehört zu einer anderen Halle.');
    return m;
  };

  /** Für K.-o.-Spiele beim Start die berechneten Teams übernehmen. */
  const withTeams = (m: Match, next: Snapshot): Snapshot => {
    if (m.phase !== 'ko') return next;
    if (next.status === 'geplant') return { ...next, homeTeamId: null, awayTeamId: null };
    if (m.status !== 'geplant' && m.homeTeamId && m.awayTeamId) return next;
    const derived = deriveState(cfg.competitions, cfg.groups, loadMatches(db, t.id), loadLots(db, t.id));
    const d = derived.matches.find((x) => x.id === m.id)!;
    if (!d.homeTeamId || !d.awayTeamId) throw new HttpError(409, 'Die Teams dieses Spiels stehen noch nicht fest.');
    return { ...next, homeTeamId: d.homeTeamId, awayTeamId: d.awayTeamId };
  };

  switch (op.type) {
    case 'score': {
      const m = getMatch(op.matchId);
      const before = snap(m);
      const next: Snapshot = withTeams(m, { ...before, homeGoals: clampGoals(op.home), awayGoals: clampGoals(op.away), status: m.status === 'geplant' ? 'laeuft' : m.status });
      if (next.status === 'beendet' && m.phase === 'ko' && next.homeGoals !== next.awayGoals) { next.penHome = null; next.penAway = null; }
      if (JSON.stringify(before) === JSON.stringify(next)) return;
      writeMatch(db, t.id, m.id, next);
      logChange(db, t.id, actor.label, 'match', m.id, `${describeMatch(cfg, { ...m, ...next })}: ${scoreText(before)} → ${scoreText(next)}`, before, next);
      return;
    }
    case 'status': {
      if (!['geplant', 'laeuft', 'beendet'].includes(op.status)) throw new HttpError(400, 'Ungültiger Status.');
      const m = getMatch(op.matchId);
      const before = snap(m);
      let next: Snapshot = { ...before, status: op.status };
      if (op.status === 'geplant') next = { ...next, homeGoals: 0, awayGoals: 0, penHome: null, penAway: null };
      next = withTeams(m, next);
      if (JSON.stringify(before) === JSON.stringify(next)) return;
      writeMatch(db, t.id, m.id, next);
      logChange(db, t.id, actor.label, 'match', m.id, `${describeMatch(cfg, { ...m, ...next })}: ${scoreText(before)} → ${scoreText(next)}`, before, next);
      return;
    }
    case 'penalties': {
      const m = getMatch(op.matchId);
      if (m.phase !== 'ko') throw new HttpError(400, 'Neunmeterschießen gibt es nur in der Endrunde.');
      const before = snap(m);
      const clear = op.home == null || op.away == null;
      if (!clear && m.homeGoals !== m.awayGoals) throw new HttpError(400, 'Neunmeterschießen nur bei Unentschieden.');
      const ph = clear ? null : clampGoals(op.home);
      const pa = clear ? null : clampGoals(op.away);
      // Gleichstand ist während der Eingabe erlaubt; beendet ist das Spiel erst mit Sieger (siehe needsPenalties)
      const next = withTeams(m, { ...before, penHome: ph, penAway: pa, status: m.status === 'geplant' ? 'laeuft' : m.status });
      if (JSON.stringify(before) === JSON.stringify(next)) return;
      writeMatch(db, t.id, m.id, next);
      logChange(db, t.id, actor.label, 'match', m.id, `${describeMatch(cfg, { ...m, ...next })}: ${scoreText(before)} → ${scoreText(next)}`, before, next);
      return;
    }
    case 'lot': {
      if (actor.hallId) throw new HttpError(403, 'Losentscheide trägt die Turnierleitung ein.');
      const g = cfg.groups.find((x) => x.id === op.groupId);
      if (!g) throw new HttpError(404, 'Gruppe nicht gefunden.');
      if (!Array.isArray(op.order) || op.order.length < 2 || !op.order.every((id) => g.teamIds.includes(id))) throw new HttpError(400, 'Ungültige Los-Reihenfolge.');
      const existing = loadLots(db, t.id).filter((l) => l.groupId === g.id && op.order.every((id) => l.order.includes(id)));
      for (const l of existing) db.prepare('DELETE FROM lots WHERE tournament_id = ? AND group_id = ? AND order_json = ?').run(t.id, g.id, JSON.stringify(l.order));
      db.prepare('INSERT INTO lots (tournament_id, group_id, order_json) VALUES (?, ?, ?)').run(t.id, g.id, JSON.stringify(op.order));
      const names = op.order.map((id) => cfg.teams.find((x) => x.id === id)?.name ?? id).join(' vor ');
      const comp = cfg.competitions.find((c) => c.id === g.competitionId)?.name ?? '';
      logChange(db, t.id, actor.label, 'lot', g.id, `Losentscheid ${comp} Gruppe ${g.name}: ${names}`, existing[0]?.order ?? null, op.order);
      return;
    }
    case 'shift': {
      if (actor.hallId) throw new HttpError(403, 'Verschieben darf nur die Turnierleitung.');
      const minutes = Number(op.minutes);
      if (!Number.isInteger(minutes) || minutes === 0 || Math.abs(minutes) > 180) throw new HttpError(400, 'Ungültige Minutenzahl.');
      const matches = loadMatches(db, t.id);
      const changes = shiftKickoffs(matches, Number(op.from), minutes);
      if (!changes.length) throw new HttpError(409, 'Es gibt keine späteren Spiele zum Verschieben.');
      for (const c of changes) db.prepare('UPDATE matches SET kickoff = ?, version = version + 1, updated_at = ? WHERE tournament_id = ? AND id = ?').run(c.after, Date.now(), t.id, c.id);
      const before = { kickoffs: changes.map((c) => [c.id, c.before]), ceremony: cfg.ceremony };
      const ceremony = cfg.ceremony != null ? cfg.ceremony + minutes : null;
      if (ceremony != null) {
        cfg.ceremony = ceremony;
        db.prepare('UPDATE tournaments SET config_json = ? WHERE id = ?').run(JSON.stringify(cfg), t.id);
        t.config_json = JSON.stringify(cfg);
      }
      logChange(db, t.id, actor.label, 'shift', 'zeitplan', `${changes.length} Spiele ab ${formatTime(Number(op.from))} um ${minutes > 0 ? '+' : ''}${minutes} Min. verschoben`, before, {
        kickoffs: changes.map((c) => [c.id, c.after]), ceremony,
      });
      return;
    }
    case 'undo': {
      if (actor.hallId) throw new HttpError(403, 'Rückgängig machen darf nur die Turnierleitung.');
      const c = db.prepare('SELECT * FROM changes WHERE id = ? AND tournament_id = ?').get(op.changeId, t.id) as
        | { id: number; kind: string; entity: string; summary: string; before_json: string; after_json: string; undone_by: number | null }
        | undefined;
      if (!c) throw new HttpError(404, 'Änderung nicht gefunden.');
      if (c.undone_by) throw new HttpError(409, 'Diese Änderung wurde schon rückgängig gemacht.');
      const before = JSON.parse(c.before_json);
      const after = JSON.parse(c.after_json);
      let undoId: number;
      if (c.kind === 'match') {
        const m = loadMatches(db, t.id).find((x) => x.id === c.entity)!;
        const cur = snap(m);
        writeMatch(db, t.id, m.id, before);
        undoId = logChange(db, t.id, actor.label, 'match', m.id, `Rückgängig: ${c.summary}`, cur, before, c.id);
      } else if (c.kind === 'lot') {
        db.prepare('DELETE FROM lots WHERE tournament_id = ? AND group_id = ? AND order_json = ?').run(t.id, c.entity, JSON.stringify(after));
        if (before) db.prepare('INSERT OR IGNORE INTO lots (tournament_id, group_id, order_json) VALUES (?, ?, ?)').run(t.id, c.entity, JSON.stringify(before));
        undoId = logChange(db, t.id, actor.label, 'lot', c.entity, `Rückgängig: ${c.summary}`, after, before, c.id);
      } else if (c.kind === 'shift') {
        for (const [id, k] of before.kickoffs as [string, number][]) db.prepare('UPDATE matches SET kickoff = ?, version = version + 1 WHERE tournament_id = ? AND id = ?').run(k, t.id, id);
        cfg.ceremony = before.ceremony;
        db.prepare('UPDATE tournaments SET config_json = ? WHERE id = ?').run(JSON.stringify(cfg), t.id);
        t.config_json = JSON.stringify(cfg);
        undoId = logChange(db, t.id, actor.label, 'shift', 'zeitplan', `Rückgängig: ${c.summary}`, after, before, c.id);
      } else {
        throw new HttpError(400, 'Diese Änderung lässt sich nicht rückgängig machen.');
      }
      db.prepare('UPDATE changes SET undone_by = ? WHERE id = ?').run(undoId, c.id);
      return;
    }
    default:
      throw new HttpError(400, 'Unbekannte Operation.');
  }
}

export function applyOps(db: DB, t: TournamentRow, actor: Actor, ops: Op[]): OpResult[] {
  if (!Array.isArray(ops) || ops.length > 200) throw new HttpError(400, 'Ungültige Operationen.');
  const results: OpResult[] = [];
  for (const op of ops) {
    const opId = String(op?.opId ?? '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(opId)) { results.push({ opId, ok: false, error: 'Ungültige op_id' }); continue; }
    const prev = db.prepare('SELECT result_json FROM ops WHERE op_id = ?').get(opId) as { result_json: string } | undefined;
    if (prev) { results.push({ ...JSON.parse(prev.result_json), duplicate: true }); continue; }
    let res: OpResult;
    try {
      tx(db, () => applyOne(db, t, actor, op));
      res = { opId, ok: true };
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      res = { opId, ok: false, error: e.message };
    }
    // Auch Fehler merken: ein erneutes Senden soll nicht plötzlich etwas anderes bewirken
    db.prepare('INSERT INTO ops (op_id, tournament_id, at, result_json) VALUES (?, ?, ?, ?)').run(opId, t.id, Date.now(), JSON.stringify(res));
    results.push(res);
  }
  updateTournamentStatus(db, t);
  return results;
}

export function recentChanges(db: DB, tid: number, limit = 200) {
  return (db.prepare('SELECT id, at, actor, kind, entity, summary, undo_of, undone_by FROM changes WHERE tournament_id = ? ORDER BY id DESC LIMIT ?').all(tid, limit) as {
    id: number; at: number; actor: string; kind: string; entity: string; summary: string; undo_of: number | null; undone_by: number | null;
  }[]).map((c) => ({ id: c.id, at: c.at, actor: c.actor, kind: c.kind, entity: c.entity, summary: c.summary, undoOf: c.undo_of, undoneBy: c.undone_by }));
}
