// Seed: das konkrete Schulturnier als Testdaten.
// Gruppenzuordnung: erste 4 Teams der Liste = Gruppe A, letzte 3 = Gruppe B
// (die echte Auslosung wird im Onboarding eingetragen).

import { DEFAULT_RULES, type TournamentDef } from './types.ts';

export const SEED_INFO = {
  name: 'Schul-Fußballturnier',
  venue: 'Sporthalle',
};

export const SEED_GIRLS = ['Pink Pony Club', 'Lorax', 'FC Voll daneben', 'SG Schuss mit lustig', '1. FC Pfeifen', 'FC lass mal lassen', 'Lehrerinnen'];
export const SEED_BOYS = ['Lehrer', 'Haramball', 'Die Kraft der Küste', '1. FC Wuselig', 'Vollsuff United', 'Team Olli', 'Team Omar'];

export function seedTournament(): TournamentDef {
  const competitions = [
    { id: 'c-m', name: 'Mädchen', color: '#E5478B', ko: { advancePerGroup: 2, crossover: true, thirdPlace: true, fifthPlace: false } },
    { id: 'c-j', name: 'Jungen', color: '#2F5BF5', ko: { advancePerGroup: 2, crossover: true, thirdPlace: true, fifthPlace: false } },
  ];
  const teams = [
    ...SEED_GIRLS.map((name, i) => ({ id: `m${i + 1}`, competitionId: 'c-m', name })),
    ...SEED_BOYS.map((name, i) => ({ id: `j${i + 1}`, competitionId: 'c-j', name })),
  ];
  const groups = [
    { id: 'g-m-a', competitionId: 'c-m', name: 'A', mode: 'einfach' as const, teamIds: ['m1', 'm2', 'm3', 'm4'] },
    { id: 'g-m-b', competitionId: 'c-m', name: 'B', mode: 'hin_rueck' as const, teamIds: ['m5', 'm6', 'm7'] },
    { id: 'g-j-a', competitionId: 'c-j', name: 'A', mode: 'einfach' as const, teamIds: ['j1', 'j2', 'j3', 'j4'] },
    { id: 'g-j-b', competitionId: 'c-j', name: 'B', mode: 'hin_rueck' as const, teamIds: ['j5', 'j6', 'j7'] },
  ];
  const halls = [
    { id: 'h-gross', name: 'Große Halle', isFinalHall: true },
    { id: 'h-klein', name: 'Kleine Halle', isFinalHall: false },
  ];
  return {
    competitions,
    groups,
    teams,
    halls,
    rules: { ...DEFAULT_RULES },
    time: { start: 8 * 60 + 30, matchMinutes: 10, breakMinutes: 5, latestEnd: 13 * 60 },
  };
}
