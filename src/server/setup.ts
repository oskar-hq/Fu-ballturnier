// Onboarding: Eingaben prüfen, Spielplan erzeugen, tauschen, festschreiben.

import { buildKoStructure } from '../core/knockout.ts';
import { generateSchedule, swapCells, type GenerateResult } from '../core/schedule/generate.ts';
import { insertSlot, moveInsert, removeSlot } from '../core/schedule/edit.ts';
import { hardViolations, validatePlan } from '../core/schedule/validate.ts';
import { seedTournament, SEED_INFO } from '../core/seed.ts';
import { slotStart } from '../core/time.ts';
import type { Match } from '../core/types.ts';
import { tx, type DB } from './db.ts';
import { HttpError } from './http.ts';
import { insertMatches, readConfig, toDef, type TournamentConfig, type TournamentRow } from './tournaments.ts';

const str = (v: unknown, max = 80) => String(v ?? '').trim().slice(0, max);
const int = (v: unknown, min: number, max: number, name: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `Ungültiger Wert: ${name}`);
  return n;
};
const bool = (v: unknown) => v === true;
const color = (v: unknown) => (/^#[0-9a-fA-F]{6}$/.test(String(v)) ? String(v) : '#000000');
const id = (v: unknown) => {
  const s = String(v ?? '');
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(s)) throw new HttpError(400, 'Ungültige ID');
  return s;
};

/** Prüft und bereinigt die Konfiguration aus dem Browser. Unvollständig ist erlaubt (Entwurf). */
export function sanitizeConfig(input: any): TournamentConfig {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'Konfiguration fehlt.');
  const t = input.time ?? {};
  const time = {
    start: int(t.start, 0, 24 * 60 - 1, 'Beginn'),
    matchMinutes: int(t.matchMinutes, 1, 120, 'Spielzeit'),
    breakMinutes: int(t.breakMinutes, 0, 120, 'Pause'),
    latestEnd: int(t.latestEnd, 0, 24 * 60, 'Ende'),
  };
  const halls = (Array.isArray(input.halls) ? input.halls : []).slice(0, 8).map((h: any) => ({ id: id(h.id), name: str(h.name, 40) || 'Halle', isFinalHall: bool(h.isFinalHall) }));
  if (halls.length && !halls.some((h: any) => h.isFinalHall)) halls[0].isFinalHall = true;
  const competitions = (Array.isArray(input.competitions) ? input.competitions : []).slice(0, 6).map((c: any) => ({
    id: id(c.id),
    name: str(c.name, 40) || 'Wettbewerb',
    color: color(c.color),
    ko: {
      advancePerGroup: [1, 2, 4].includes(Number(c.ko?.advancePerGroup)) ? Number(c.ko.advancePerGroup) : 2,
      crossover: c.ko?.crossover !== false,
      thirdPlace: c.ko?.thirdPlace !== false,
      fifthPlace: bool(c.ko?.fifthPlace),
    },
  }));
  const compIds = new Set(competitions.map((c: any) => c.id));
  const teams = (Array.isArray(input.teams) ? input.teams : []).slice(0, 200)
    .filter((x: any) => compIds.has(x.competitionId))
    .map((x: any) => ({ id: id(x.id), competitionId: String(x.competitionId), name: str(x.name, 50) }))
    .filter((x: any) => x.name);
  const teamIds = new Set(teams.map((x: any) => x.id));
  const used = new Set<string>();
  const groups = (Array.isArray(input.groups) ? input.groups : []).slice(0, 24)
    .filter((g: any) => compIds.has(g.competitionId))
    .map((g: any) => ({
      id: id(g.id),
      competitionId: String(g.competitionId),
      name: str(g.name, 4) || 'A',
      mode: g.mode === 'hin_rueck' ? ('hin_rueck' as const) : ('einfach' as const),
      teamIds: (Array.isArray(g.teamIds) ? g.teamIds : []).map(String).filter((tid: string) => {
        const team = teams.find((x: any) => x.id === tid);
        if (!teamIds.has(tid) || used.has(tid) || team?.competitionId !== g.competitionId) return false;
        used.add(tid);
        return true;
      }),
    }));
  const r = input.rules ?? {};
  const rules = { everyHall: r.everyHall !== false, noBackToBack: r.noBackToBack !== false, alternateCompetitions: r.alternateCompetitions !== false, bufferBeforeKo: r.bufferBeforeKo !== false };
  return { time, halls, competitions, teams, groups, rules, ceremony: null };
}

/** Prüft, ob die Konfiguration vollständig genug für einen Spielplan ist. */
export function readinessProblems(c: TournamentConfig): string[] {
  const p: string[] = [];
  if (!c.halls.length) p.push('Lege mindestens eine Halle an.');
  if (!c.competitions.length) p.push('Lege mindestens einen Wettbewerb an.');
  if (c.time.latestEnd <= c.time.start) p.push('Das späteste Ende liegt vor dem Beginn.');
  for (const comp of c.competitions) {
    const teams = c.teams.filter((t) => t.competitionId === comp.id);
    const groups = c.groups.filter((g) => g.competitionId === comp.id);
    if (teams.length < 2) p.push(`${comp.name}: mindestens zwei Teams eintragen.`);
    if (!groups.length) p.push(`${comp.name}: Gruppen anlegen.`);
    const unassigned = teams.filter((t) => !groups.some((g) => g.teamIds.includes(t.id)));
    if (unassigned.length) p.push(`${comp.name}: ${unassigned.length} Team${unassigned.length === 1 ? ' ist' : 's sind'} keiner Gruppe zugeordnet (${unassigned.map((t) => t.name).join(', ')}).`);
    for (const g of groups) if (g.teamIds.length < 2) p.push(`${comp.name} Gruppe ${g.name}: mindestens zwei Teams.`);
    try {
      buildKoStructure(comp, groups);
    } catch (e) {
      p.push(`${comp.name}: ${(e as Error).message}`);
    }
  }
  return p;
}

export interface DraftPlan {
  matches: Match[];
  groupSlots: number;
  ceremony: number | null;
  violations: GenerateResult['violations'];
  problems: GenerateResult['problems'];
  ok: boolean;
  cost: number;
  generatedAt: number;
}

export function generateDraft(db: DB, t: TournamentRow): DraftPlan {
  const cfg = readConfig(t);
  const ready = readinessProblems(cfg);
  if (ready.length) throw new HttpError(400, ready.join(' '));
  const r = generateSchedule(toDef(cfg));
  const draft: DraftPlan = { matches: r.matches, groupSlots: r.groupSlots, ceremony: r.ceremony, violations: r.violations, problems: r.problems, ok: r.ok, cost: r.cost, generatedAt: Date.now() };
  db.prepare("UPDATE tournaments SET draft_plan_json = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(draft), t.id);
  return draft;
}

export function readDraft(t: TournamentRow): DraftPlan | null {
  return t.draft_plan_json ? JSON.parse(t.draft_plan_json) : null;
}

export type DraftEdit =
  | { type: 'swap'; a: { slot: number; hallId: string }; b: { slot: number; hallId: string } }
  | { type: 'move'; from: { slot: number; hallId: string }; to: { slot: number; hallId: string } }
  | { type: 'insertSlot'; slot: number }
  | { type: 'removeSlot'; slot: number }
  | { type: 'fitEnd' };

/** Handbearbeitung des Entwurfs. Danach wird der ganze Plan neu gegen die Regeln geprüft. */
export function editDraft(db: DB, t: TournamentRow, op: DraftEdit): DraftPlan {
  const cfg = readConfig(t);
  const draft = readDraft(t);
  if (!draft || !draft.matches.length) throw new HttpError(409, 'Es gibt noch keinen Spielplan.');
  const cellOk = (x: any) => Number.isInteger(x?.slot) && x.slot >= 0 && x.slot < 200 && cfg.halls.some((h) => h.id === x.hallId);
  const slotOk = (x: any) => Number.isInteger(x) && x >= 0 && x < 200;
  const ko = (s: number) => slotStart(cfg.time, s);
  let matches = draft.matches;
  let cfgChanged = false;
  switch (op?.type) {
    case 'swap':
      if (!cellOk(op.a) || !cellOk(op.b)) throw new HttpError(400, 'Ungültiges Feld.');
      matches = swapCells(matches, op.a, op.b, ko);
      break;
    case 'move':
      if (!cellOk(op.from) || !cellOk(op.to)) throw new HttpError(400, 'Ungültiges Feld.');
      matches = moveInsert(matches, op.from, op.to, ko);
      break;
    case 'insertSlot':
      if (!slotOk(op.slot)) throw new HttpError(400, 'Ungültige Zeile.');
      matches = insertSlot(matches, op.slot, ko);
      break;
    case 'removeSlot':
      if (!slotOk(op.slot)) throw new HttpError(400, 'Ungültige Zeile.');
      try { matches = removeSlot(matches, op.slot, ko); } catch (e) { throw new HttpError(409, (e as Error).message); }
      break;
    case 'fitEnd': {
      // Spätestes Ende so weit nach hinten, dass das letzte Spiel hineinpasst
      const last = Math.max(...matches.map((m) => m.slot));
      cfg.time.latestEnd = Math.min(24 * 60, Math.max(cfg.time.latestEnd, slotStart(cfg.time, last) + cfg.time.matchMinutes));
      cfgChanged = true;
      break;
    }
    default:
      throw new HttpError(400, 'Unbekannte Änderung.');
  }
  if (Math.max(...matches.map((m) => m.slot)) >= 200) throw new HttpError(400, 'Der Plan wird zu lang.');
  const violations = validatePlan(matches, toDef(cfg));
  const lastSlot = Math.max(...matches.map((m) => m.slot));
  const groupSlots = Math.max(...matches.filter((m) => m.phase === 'gruppe').map((m) => m.slot)) + 1;
  const next: DraftPlan = { ...draft, matches, violations, ok: hardViolations(violations).length === 0, ceremony: slotStart(cfg.time, lastSlot + 1), groupSlots };
  if (cfgChanged) db.prepare('UPDATE tournaments SET draft_plan_json = ?, config_json = ? WHERE id = ?').run(JSON.stringify(next), JSON.stringify(cfg), t.id);
  else db.prepare('UPDATE tournaments SET draft_plan_json = ? WHERE id = ?').run(JSON.stringify(next), t.id);
  return next;
}

export function swapInDraft(db: DB, t: TournamentRow, a: { slot: number; hallId: string }, b: { slot: number; hallId: string }): DraftPlan {
  return editDraft(db, t, { type: 'swap', a, b });
}

export function finalize(db: DB, t: TournamentRow, force: boolean) {
  const draft = readDraft(t);
  if (!draft || !draft.matches.length) throw new HttpError(409, 'Erzeuge zuerst einen Spielplan.');
  if (!draft.ok && !force) throw new HttpError(409, 'Der Plan verletzt noch harte Regeln.');
  const cfg = readConfig(t);
  cfg.ceremony = draft.ceremony;
  tx(db, () => {
    db.prepare('DELETE FROM matches WHERE tournament_id = ?').run(t.id);
    db.prepare('DELETE FROM lots WHERE tournament_id = ?').run(t.id);
    insertMatches(db, t.id, draft.matches);
    db.prepare("UPDATE tournaments SET status = 'startklar', config_json = ?, wizard_step = 10, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(cfg), t.id);
  });
}

export function reopen(db: DB, t: TournamentRow) {
  const started = db.prepare("SELECT COUNT(*) AS n FROM matches WHERE tournament_id = ? AND status != 'geplant'").get(t.id) as { n: number };
  if (started.n > 0) throw new HttpError(409, 'Es gibt schon Ergebnisse – der Plan kann nicht mehr geändert werden.');
  tx(db, () => {
    db.prepare('DELETE FROM matches WHERE tournament_id = ?').run(t.id);
    db.prepare("UPDATE tournaments SET status = 'entwurf', wizard_step = 9, updated_at = datetime('now') WHERE id = ?").run(t.id);
  });
}

/** Beispiel: das Seed-Turnier als Konfiguration */
export function exampleConfig(): { name: string; venue: string; config: TournamentConfig } {
  const d = seedTournament();
  return { name: SEED_INFO.name, venue: SEED_INFO.venue, config: { ...d, ceremony: null } };
}
