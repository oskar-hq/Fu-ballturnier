// Endrunde: Struktur erzeugen, Quellen („A1“, „S:HF1“) auflösen, Sieger bestimmen, Endstand.

import { computeStanding, teamAtRank, type GroupStanding } from './standings.ts';
import type { Competition, Group, Id, Lot, Match } from './types.ts';

export interface KoMatchDef {
  koLabel: string;
  homeSrc: string;
  awaySrc: string;
  /** Runde: 0 = erste K.-o.-Runde (z. B. VF), höher = später */
  round: number;
  /** Finale/Platzierungsspiele am Ende */
  isFinal: boolean;
}

/** Erzeugt die K.-o.-Spiele eines Wettbewerbs aus der Konfiguration. */
export function buildKoStructure(comp: Competition, groups: Group[]): KoMatchDef[] {
  const gs = groups.filter((g) => g.competitionId === comp.id).sort((a, b) => a.name.localeCompare(b.name));
  const n = comp.ko.advancePerGroup;
  const defs: KoMatchDef[] = [];
  const names = gs.map((g) => g.name);

  // Startpaare (Teilnehmer der ersten Runde) bestimmen
  let firstRound: [string, string][] = [];
  if (gs.length === 1 && n === 2) {
    defs.push({ koLabel: 'F', homeSrc: `${names[0]}1`, awaySrc: `${names[0]}2`, round: 0, isFinal: true });
    return defs;
  }
  if (gs.length === 1 && n === 4) {
    firstRound = [[`${names[0]}1`, `${names[0]}4`], [`${names[0]}2`, `${names[0]}3`]];
  } else if (gs.length === 2 && n === 1) {
    defs.push({ koLabel: 'F', homeSrc: `${names[0]}1`, awaySrc: `${names[1]}1`, round: 0, isFinal: true });
    addFifth(defs, comp, gs, 0);
    return defs;
  } else if (gs.length === 2 && n === 2) {
    const [a, b] = names;
    firstRound = comp.ko.crossover
      ? [[`${a}1`, `${b}2`], [`${b}1`, `${a}2`]]
      : [[`${a}1`, `${a}2`], [`${b}1`, `${b}2`]];
  } else if (gs.length === 4 && n === 2) {
    const [a, b, c, d] = names;
    firstRound = [[`${a}1`, `${b}2`], [`${b}1`, `${a}2`], [`${c}1`, `${d}2`], [`${d}1`, `${c}2`]];
  } else if (gs.length === 4 && n === 1) {
    const [a, b, c, d] = names;
    firstRound = [[`${a}1`, `${b}1`], [`${c}1`, `${d}1`]];
  } else {
    throw new Error(`Endrunde für ${gs.length} Gruppen mit ${n} Weiterkommenden wird nicht unterstützt.`);
  }

  let round = 0;
  let current: string[] = [];
  if (firstRound.length === 4) {
    firstRound.forEach(([h, a], i) => defs.push({ koLabel: `VF${i + 1}`, homeSrc: h, awaySrc: a, round, isFinal: false }));
    round++;
    for (let i = 0; i < 2; i++) {
      defs.push({ koLabel: `HF${i + 1}`, homeSrc: `S:VF${2 * i + 1}`, awaySrc: `S:VF${2 * i + 2}`, round, isFinal: false });
    }
    current = ['HF1', 'HF2'];
  } else {
    firstRound.forEach(([h, a], i) => defs.push({ koLabel: `HF${i + 1}`, homeSrc: h, awaySrc: a, round, isFinal: false }));
    current = ['HF1', 'HF2'];
  }
  round++;
  if (comp.ko.thirdPlace) {
    defs.push({ koLabel: 'P3', homeSrc: `V:${current[0]}`, awaySrc: `V:${current[1]}`, round, isFinal: true });
  }
  defs.push({ koLabel: 'F', homeSrc: `S:${current[0]}`, awaySrc: `S:${current[1]}`, round, isFinal: true });
  addFifth(defs, comp, gs, round);
  return defs;
}

function addFifth(defs: KoMatchDef[], comp: Competition, gs: Group[], round: number) {
  if (!comp.ko.fifthPlace || gs.length !== 2) return;
  const r = comp.ko.advancePerGroup + 1;
  if (gs.every((g) => g.teamIds.length >= r)) {
    defs.push({ koLabel: 'P5', homeSrc: `${gs[0].name}${r}`, awaySrc: `${gs[1].name}${r}`, round, isFinal: true });
  }
}

export const KO_LABEL_NAMES: Record<string, string> = {
  F: 'Finale',
  P3: 'Spiel um Platz 3',
  P5: 'Spiel um Platz 5',
  HF1: 'Halbfinale 1',
  HF2: 'Halbfinale 2',
  VF1: 'Viertelfinale 1',
  VF2: 'Viertelfinale 2',
  VF3: 'Viertelfinale 3',
  VF4: 'Viertelfinale 4',
};

/** Lesbare Beschreibung einer Quelle, z. B. „1. Gruppe A“, „Sieger Halbfinale 1“. */
export function describeSource(src: string): string {
  const m = /^([SV]):(.+)$/.exec(src);
  if (m) return `${m[1] === 'S' ? 'Sieger' : 'Verlierer'} ${KO_LABEL_NAMES[m[2]] ?? m[2]}`;
  const g = /^(.+?)(\d+)$/.exec(src);
  if (g) return `${g[2]}. Gruppe ${g[1]}`;
  return src;
}

/** Sieger eines beendeten Spiels; bei Unentschieden zählt das Neunmeterschießen. null = offen. */
export function matchWinner(m: Match): Id | null {
  if (m.status !== 'beendet' || !m.homeTeamId || !m.awayTeamId) return null;
  if (m.homeGoals > m.awayGoals) return m.homeTeamId;
  if (m.awayGoals > m.homeGoals) return m.awayTeamId;
  if (m.phase !== 'ko') return null;
  if (m.penHome == null || m.penAway == null || m.penHome === m.penAway) return null;
  return m.penHome > m.penAway ? m.homeTeamId : m.awayTeamId;
}

export function matchLoser(m: Match): Id | null {
  const w = matchWinner(m);
  if (!w) return null;
  return w === m.homeTeamId ? m.awayTeamId : m.homeTeamId;
}

/** K.-o.-Spiel ist beendet, endete unentschieden und das Neunmeterschießen fehlt noch. */
export function needsPenalties(m: Match): boolean {
  return m.phase === 'ko' && m.homeGoals === m.awayGoals && (m.penHome == null || m.penAway == null || m.penHome === m.penAway);
}

/** „2:2 (4:3 n. N.)“ */
export function formatScore(m: Pick<Match, 'homeGoals' | 'awayGoals' | 'penHome' | 'penAway'>): string {
  const base = `${m.homeGoals}:${m.awayGoals}`;
  if (m.penHome != null && m.penAway != null) return `${base} (${m.penHome}:${m.penAway} n. N.)`;
  return base;
}

export interface ResolveContext {
  standings: Map<string, GroupStanding>; // Schlüssel: `${competitionId}:${groupName}`
  koByLabel: Map<string, Match>; // Schlüssel: `${competitionId}:${label}`
}

export function resolveSource(compId: Id, src: string | null, ctx: ResolveContext): Id | null {
  if (!src) return null;
  const ko = /^([SV]):(.+)$/.exec(src);
  if (ko) {
    const m = ctx.koByLabel.get(`${compId}:${ko[2]}`);
    if (!m) return null;
    return ko[1] === 'S' ? matchWinner(m) : matchLoser(m);
  }
  const g = /^(.+?)(\d+)$/.exec(src);
  if (!g) return null;
  const st = ctx.standings.get(`${compId}:${g[1]}`);
  if (!st) return null;
  return teamAtRank(st, Number(g[2]));
}

export interface DerivedState {
  standings: GroupStanding[];
  /** Spiele mit aufgelösten K.-o.-Teams */
  matches: Match[];
  /** K.-o.-Spiele, deren gespeicherte Teams nicht mehr zur Berechnung passen (z. B. nach Korrektur) */
  conflicts: { matchId: Id; message: string }[];
}

/**
 * Berechnet Tabellen und besetzt alle K.-o.-Spiele, deren Quellen feststehen.
 * Die Spiele werden in Runden-Reihenfolge aufgelöst, damit „Sieger HF1“ sofort nach dem Halbfinale steht.
 */
export function deriveState(
  competitions: Competition[],
  groups: Group[],
  matches: Match[],
  lots: Lot[],
): DerivedState {
  const standings = groups.map((g) => computeStanding(g, matches, lots));
  const ctx: ResolveContext = { standings: new Map(), koByLabel: new Map() };
  for (const g of groups) ctx.standings.set(`${g.competitionId}:${g.name}`, standings.find((s) => s.groupId === g.id)!);

  const out = matches.map((m) => ({ ...m }));
  const conflicts: DerivedState['conflicts'] = [];
  const ko = out.filter((m) => m.phase === 'ko').sort((a, b) => a.slot - b.slot);
  for (const m of ko) ctx.koByLabel.set(`${m.competitionId}:${m.koLabel}`, m);

  // Mehrfach auflösen, bis sich nichts mehr ändert (Tiefe der Endrunde ist klein)
  for (let pass = 0; pass < 4; pass++) {
    for (const m of ko) {
      const h = resolveSource(m.competitionId, m.homeSrc, ctx);
      const a = resolveSource(m.competitionId, m.awaySrc, ctx);
      const started = m.status !== 'geplant';
      if (started) {
        // Ein laufendes/beendetes Spiel behält seine Teams; Abweichungen werden gemeldet
        if (pass === 3) {
          if ((h && h !== m.homeTeamId) || (a && a !== m.awayTeamId)) {
            conflicts.push({ matchId: m.id, message: 'Nach einer Korrektur stimmen die Teams dieses Spiels nicht mehr mit der Tabelle überein.' });
          }
        }
        continue;
      }
      m.homeTeamId = h;
      m.awayTeamId = a;
    }
  }
  void competitions;
  return { standings, matches: out, conflicts };
}

export interface FinalPlace {
  place: number;
  teamId: Id | null;
  /** z. B. „Finale“, „Spiel um Platz 3“, „Vorrunde“ */
  via: string;
}

/** Endstand eines Wettbewerbs, soweit er feststeht. */
export function finalRanking(compId: Id, derived: DerivedState, groups: Group[]): FinalPlace[] {
  const ko = derived.matches.filter((m) => m.competitionId === compId && m.phase === 'ko');
  const by = (l: string) => ko.find((m) => m.koLabel === l);
  const places: FinalPlace[] = [];
  const f = by('F');
  if (f) {
    places.push({ place: 1, teamId: matchWinner(f), via: 'Finale' });
    places.push({ place: 2, teamId: matchLoser(f), via: 'Finale' });
  }
  const p3 = by('P3');
  if (p3) {
    places.push({ place: 3, teamId: matchWinner(p3), via: 'Spiel um Platz 3' });
    places.push({ place: 4, teamId: matchLoser(p3), via: 'Spiel um Platz 3' });
  }
  const p5 = by('P5');
  if (p5) {
    places.push({ place: 5, teamId: matchWinner(p5), via: 'Spiel um Platz 5' });
    places.push({ place: 6, teamId: matchLoser(p5), via: 'Spiel um Platz 5' });
  }
  // Rest: Teams ohne Platzierungsspiel nach Gruppenplatz (gleiche Gruppenplätze = gleicher Rang)
  const placed = new Set(places.map((p) => p.teamId).filter(Boolean));
  const koTeams = new Set(ko.flatMap((m) => [m.homeTeamId, m.awayTeamId]).filter(Boolean));
  const compGroups = groups.filter((g) => g.competitionId === compId);
  const sts = derived.standings.filter((s) => compGroups.some((g) => g.id === s.groupId));
  if (sts.every((s) => s.complete) && places.every((p) => p.teamId)) {
    let next = places.length + 1;
    const maxRank = Math.max(0, ...compGroups.map((g) => g.teamIds.length));
    for (let r = 1; r <= maxRank; r++) {
      const ids = sts
        .map((s) => s.rows[r - 1])
        .filter((row) => row && !placed.has(row.teamId) && !koTeams.has(row.teamId))
        .map((row) => row!.teamId);
      for (const id of ids) places.push({ place: next, teamId: id, via: `Vorrunde (${r}. der Gruppe)` });
      next += ids.length;
    }
  }
  return places;
}

export { computeStanding };
