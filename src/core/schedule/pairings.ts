// Spielpaarungen einer Gruppe: jeder gegen jeden (Kreis-Methode), optional mit Rückspiel (Heimrecht getauscht).

import type { Group, Id } from '../types.ts';

export interface Pairing {
  groupId: Id;
  competitionId: Id;
  home: Id;
  away: Id;
  /** 1 = Hinspiel, 2 = Rückspiel, null bei einfachem Modus */
  leg: number | null;
  /** Spieltag innerhalb der Gruppe (nur zur Sortierung) */
  round: number;
}

export function roundRobin(teamIds: Id[]): [Id, Id][][] {
  const ids: (Id | null)[] = [...teamIds];
  if (ids.length % 2 === 1) ids.push(null);
  const n = ids.length;
  const rounds: [Id, Id][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const round: [Id, Id][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i];
      const b = ids[n - 1 - i];
      if (a && b) round.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(round);
    // Rotation: erstes Element bleibt fest
    ids.splice(1, 0, ids.pop()!);
  }
  return rounds;
}

export function groupPairings(group: Group): Pairing[] {
  const rounds = roundRobin(group.teamIds);
  const out: Pairing[] = [];
  rounds.forEach((round, r) => {
    for (const [home, away] of round) {
      out.push({ groupId: group.id, competitionId: group.competitionId, home, away, leg: group.mode === 'hin_rueck' ? 1 : null, round: r });
    }
  });
  if (group.mode === 'hin_rueck') {
    rounds.forEach((round, r) => {
      for (const [home, away] of round) {
        out.push({ groupId: group.id, competitionId: group.competitionId, home: away, away: home, leg: 2, round: rounds.length + r });
      }
    });
  }
  return out;
}

export function gamesPerTeam(group: Group): number {
  const n = group.teamIds.length;
  return (n - 1) * (group.mode === 'hin_rueck' ? 2 : 1);
}
