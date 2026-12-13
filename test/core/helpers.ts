import type { Group, Match } from '../../src/core/types.ts';

let n = 0;

/** Beendetes Gruppenspiel „home x:y away“ */
export function g(group: Group, home: string, away: string, hg: number, ag: number, extra: Partial<Match> = {}): Match {
  return {
    id: `t${++n}`,
    competitionId: group.competitionId,
    phase: 'gruppe',
    groupId: group.id,
    koLabel: null,
    leg: null,
    homeTeamId: home,
    awayTeamId: away,
    homeSrc: null,
    awaySrc: null,
    slot: n,
    hallId: 'h1',
    kickoff: 0,
    status: 'beendet',
    homeGoals: hg,
    awayGoals: ag,
    penHome: null,
    penAway: null,
    ...extra,
  };
}

export function group(id: string, teamIds: string[], mode: Group['mode'] = 'einfach', name = 'A', competitionId = 'c'): Group {
  return { id, competitionId, name, mode, teamIds };
}
