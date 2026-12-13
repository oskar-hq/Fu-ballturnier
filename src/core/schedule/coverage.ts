// Hallen-Abdeckung: Kann jedes Team einer Gruppe jede Halle nutzen?
import { gamesPerTeam, groupPairings } from './pairings.ts';
import type { Group, Id } from '../types.ts';

/** Gibt es eine Hallenverteilung der Gruppenspiele, bei der jedes Team jede Halle nutzt? (Zeit ignoriert) */
export function hallCoveragePossible(group: Group, hallCount: number): boolean {
  if (hallCount <= 1) return true;
  if (gamesPerTeam(group) < hallCount) return false;
  const games = groupPairings(group);
  if (games.length > 20) return true; // große Gruppen: praktisch immer möglich
  const used = new Map<Id, number>();
  for (const t of group.teamIds) used.set(t, 0);
  const remaining = new Map<Id, number>();
  for (const t of group.teamIds) remaining.set(t, gamesPerTeam(group));
  const full = (1 << hallCount) - 1;
  const rec = (i: number): boolean => {
    if (i === games.length) return group.teamIds.every((t) => used.get(t) === full);
    const g = games[i];
    for (let h = 0; h < hallCount; h++) {
      const uh = used.get(g.home)!;
      const ua = used.get(g.away)!;
      used.set(g.home, uh | (1 << h));
      used.set(g.away, ua | (1 << h));
      remaining.set(g.home, remaining.get(g.home)! - 1);
      remaining.set(g.away, remaining.get(g.away)! - 1);
      const ok = [g.home, g.away].every((t) => popcount(full & ~used.get(t)!) <= remaining.get(t)!);
      if (ok && rec(i + 1)) return true;
      used.set(g.home, uh);
      used.set(g.away, ua);
      remaining.set(g.home, remaining.get(g.home)! + 1);
      remaining.set(g.away, remaining.get(g.away)! + 1);
    }
    return false;
  };
  return rec(0);
}

export function popcount(x: number): number {
  let c = 0;
  while (x) { c += x & 1; x >>= 1; }
  return c;
}


/** Teams, für die „jedes Team in jeder Halle“ rechnerisch nicht erfüllbar ist (z. B. 3er-Gruppe, einfacher Durchgang).
 *  Für sie gilt die Regel nur „so gut es geht“ statt hart. */
export function relaxedHallTeams(groups: Group[], hallCount: number): Set<Id> {
  const out = new Set<Id>();
  for (const g of groups) if (g.teamIds.length > 1 && !hallCoveragePossible(g, hallCount)) for (const t of g.teamIds) out.add(t);
  return out;
}
