// Gruppentabellen mit Tiebreakern:
// Punkte → Tordifferenz → erzielte Tore → direkter Vergleich → Los.
// Der direkte Vergleich wird als Mini-Tabelle nur der weiterhin gleichen Teams berechnet
// (Punkte, Tordifferenz, Tore aus den Spielen untereinander) und rekursiv angewendet.
// Bleibt danach ein Gleichstand, wird NICHT geraten: Die Tabelle meldet einen offenen Losentscheid.

import type { Group, Id, Lot, Match } from './types.ts';

export interface StandingRow {
  teamId: Id;
  rank: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  /** Platz wurde per Los festgelegt */
  byLot: boolean;
  /** Platz ist (noch) nicht eindeutig – Los nötig */
  tied: boolean;
}

export interface OpenLot {
  groupId: Id;
  teamIds: Id[];
  /** Plätze, um die es geht (1-basiert) */
  ranks: number[];
}

export interface GroupStanding {
  groupId: Id;
  rows: StandingRow[];
  complete: boolean;
  openLots: OpenLot[];
}

interface Acc {
  teamId: Id;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  pts: number;
}

function accumulate(teamIds: Id[], matches: Match[]): Map<Id, Acc> {
  const m = new Map<Id, Acc>();
  for (const id of teamIds) m.set(id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, pts: 0 });
  for (const g of matches) {
    if (g.status !== 'beendet' || !g.homeTeamId || !g.awayTeamId) continue;
    const h = m.get(g.homeTeamId);
    const a = m.get(g.awayTeamId);
    if (!h || !a) continue;
    h.played++; a.played++;
    h.gf += g.homeGoals; h.ga += g.awayGoals;
    a.gf += g.awayGoals; a.ga += g.homeGoals;
    if (g.homeGoals > g.awayGoals) { h.won++; a.lost++; h.pts += 3; }
    else if (g.homeGoals < g.awayGoals) { a.won++; h.lost++; a.pts += 3; }
    else { h.drawn++; a.drawn++; h.pts++; a.pts++; }
  }
  return m;
}

type Key = (a: Acc) => number[];
const primaryKey: Key = (a) => [a.pts, a.gf - a.ga, a.gf];

function sameKey(x: number[], y: number[]): boolean {
  return x.every((v, i) => v === y[i]);
}

function cmpKey(x: number[], y: number[]): number {
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
}

/** Teilt eine nach key sortierte Liste in Blöcke gleicher Schlüssel. */
function blocks(list: Acc[], key: Key): Acc[][] {
  const sorted = [...list].sort((a, b) => cmpKey(key(a), key(b)));
  const out: Acc[][] = [];
  for (const a of sorted) {
    const last = out[out.length - 1];
    if (last && sameKey(key(last[0]), key(a))) last.push(a);
    else out.push([a]);
  }
  return out;
}

/**
 * Ordnet einen Block gleicher Teams per direktem Vergleich.
 * Liefert eine Liste von Unterblöcken; ein Unterblock mit > 1 Team ist nicht auflösbar.
 */
function headToHead(block: Acc[], matches: Match[]): Acc[][] {
  if (block.length === 1) return [block];
  const ids = block.map((b) => b.teamId);
  const idSet = new Set(ids);
  const inner = matches.filter((g) => g.homeTeamId && g.awayTeamId && idSet.has(g.homeTeamId) && idSet.has(g.awayTeamId));
  const mini = accumulate(ids, inner);
  const sub = blocks(block.map((b) => mini.get(b.teamId)!), primaryKey);
  if (sub.length === 1) return [block]; // keine Trennung möglich
  const result: Acc[][] = [];
  for (const s of sub) {
    const orig = s.map((x) => block.find((b) => b.teamId === x.teamId)!);
    // Rekursiv: der direkte Vergleich wird auf die Teams angewendet, die weiterhin gleich sind
    result.push(...headToHead(orig, matches));
  }
  return result;
}

export function computeStanding(group: Group, allMatches: Match[], lots: Lot[] = []): GroupStanding {
  const matches = allMatches.filter((m) => m.groupId === group.id && m.phase === 'gruppe');
  const complete = matches.length > 0 && matches.every((m) => m.status === 'beendet');
  const acc = accumulate(group.teamIds, matches);
  const ordered: { acc: Acc; tied: boolean; byLot: boolean; tieSet: Id[] }[] = [];

  for (const b of blocks([...acc.values()], primaryKey)) {
    for (const sub of headToHead(b, matches)) {
      if (sub.length === 1) {
        ordered.push({ acc: sub[0], tied: false, byLot: false, tieSet: [] });
        continue;
      }
      const ids = sub.map((s) => s.teamId);
      const lot = lots.find((l) => l.groupId === group.id && ids.every((id) => l.order.includes(id)));
      if (lot) {
        const sorted = [...sub].sort((x, y) => lot.order.indexOf(x.teamId) - lot.order.indexOf(y.teamId));
        for (const s of sorted) ordered.push({ acc: s, tied: false, byLot: true, tieSet: [] });
      } else {
        // stabile Reihenfolge nach Gruppenliste, aber als „gleich“ markiert
        const sorted = [...sub].sort((x, y) => group.teamIds.indexOf(x.teamId) - group.teamIds.indexOf(y.teamId));
        for (const s of sorted) ordered.push({ acc: s, tied: true, byLot: false, tieSet: ids });
      }
    }
  }

  const rows: StandingRow[] = ordered.map((o, i) => ({
    teamId: o.acc.teamId,
    rank: i + 1,
    played: o.acc.played,
    won: o.acc.won,
    drawn: o.acc.drawn,
    lost: o.acc.lost,
    goalsFor: o.acc.gf,
    goalsAgainst: o.acc.ga,
    goalDiff: o.acc.gf - o.acc.ga,
    points: o.acc.pts,
    byLot: o.byLot,
    tied: o.tied,
  }));

  // Gleichstände mit gleichem Rang darstellen; offene Lose nur melden, wenn die Gruppe fertig ist.
  const openLots: OpenLot[] = [];
  const seen = new Set<string>();
  ordered.forEach((o, i) => {
    if (!o.tied) return;
    const first = ordered.findIndex((x) => x.tieSet === o.tieSet);
    rows[i].rank = first + 1;
    const key = o.tieSet.join('|');
    if (complete && !seen.has(key)) {
      seen.add(key);
      openLots.push({
        groupId: group.id,
        teamIds: o.tieSet,
        ranks: o.tieSet.map((_, k) => first + 1 + k),
      });
    }
  });

  return { groupId: group.id, rows, complete, openLots };
}

/** Team auf Platz `rank` – nur wenn die Gruppe fertig und der Platz eindeutig ist. */
export function teamAtRank(st: GroupStanding, rank: number): Id | null {
  if (!st.complete) return null;
  const row = st.rows[rank - 1];
  if (!row || row.tied) return null;
  return row.teamId;
}
