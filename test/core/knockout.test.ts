import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKoStructure, deriveState, describeSource, finalRanking, formatScore, matchWinner, needsPenalties } from '../../src/core/knockout.ts';
import { seedTournament } from '../../src/core/seed.ts';
import { generateSchedule } from '../../src/core/schedule/generate.ts';
import type { Match } from '../../src/core/types.ts';

const def = seedTournament();
const girls = def.competitions[0];

test('Endrunden-Struktur: Halbfinals über Kreuz, Platz 3, Finale', () => {
  const s = buildKoStructure(girls, def.groups);
  const byLabel = Object.fromEntries(s.map((d) => [d.koLabel, `${d.homeSrc}-${d.awaySrc}`]));
  assert.deepEqual(byLabel, { HF1: 'A1-B2', HF2: 'B1-A2', P3: 'V:HF1-V:HF2', F: 'S:HF1-S:HF2' });
});

test('Ohne Spiel um Platz 3, mit Spiel um Platz 5', () => {
  const s = buildKoStructure({ ...girls, ko: { ...girls.ko, thirdPlace: false, fifthPlace: true } }, def.groups);
  assert.deepEqual(s.map((d) => d.koLabel).sort(), ['F', 'HF1', 'HF2', 'P5']);
  assert.equal(s.find((d) => d.koLabel === 'P5')!.homeSrc, 'A3');
});

test('Quellen lesbar beschreiben', () => {
  assert.equal(describeSource('A1'), '1. Gruppe A');
  assert.equal(describeSource('S:HF1'), 'Sieger Halbfinale 1');
  assert.equal(describeSource('V:HF2'), 'Verlierer Halbfinale 2');
});

test('Neunmeterschießen entscheidet K.-o.-Spiel; Format „2:2 (4:3 n. N.)“', () => {
  const m = { phase: 'ko', status: 'beendet', homeTeamId: 'a', awayTeamId: 'b', homeGoals: 2, awayGoals: 2, penHome: null, penAway: null } as unknown as Match;
  assert.equal(matchWinner(m), null);
  assert.equal(needsPenalties(m), true);
  const m2 = { ...m, penHome: 4, penAway: 3 };
  assert.equal(matchWinner(m2), 'a');
  assert.equal(needsPenalties(m2), false);
  assert.equal(formatScore(m2), '2:2 (4:3 n. N.)');
  assert.equal(formatScore({ homeGoals: 3, awayGoals: 1, penHome: null, penAway: null }), '3:1');
  const m3 = { ...m, homeGoals: 0, awayGoals: 1 };
  assert.equal(matchWinner(m3), 'b');
});

/** Alle Gruppenspiele mit Ergebnis versehen: Heimteam gewinnt, wenn es weiter vorne in der Gruppe steht. */
function playGroups(matches: Match[], score: (m: Match) => [number, number]): Match[] {
  return matches.map((m) => (m.phase === 'gruppe' ? { ...m, status: 'beendet', homeGoals: score(m)[0], awayGoals: score(m)[1] } : m));
}

test('Halbfinals werden erst besetzt, wenn die Gruppe fertig ist – dann über Kreuz', () => {
  const plan = generateSchedule(def, { timeLimitMs: 1500 });
  assert.ok(plan.ok);
  // Stärke = Position in der Teamliste (kleiner = stärker)
  const strength = (id: string) => def.teams.findIndex((t) => t.id === id);
  const decided = playGroups(plan.matches, (m) => (strength(m.homeTeamId!) < strength(m.awayTeamId!) ? [2, 0] : [0, 1]));

  // Vor Ende: Mädchen-Gruppe A unvollständig → HF nicht besetzt
  const partial = decided.map((m) => (m.groupId === 'g-m-a' && m.slot === Math.max(...decided.filter((x) => x.groupId === 'g-m-a').map((x) => x.slot)) ? { ...m, status: 'geplant' as const } : m));
  let st = deriveState(def.competitions, def.groups, partial, []);
  const hf1p = st.matches.find((m) => m.competitionId === 'c-m' && m.koLabel === 'HF1')!;
  assert.equal(hf1p.homeTeamId, null); // A1 offen
  assert.equal(hf1p.awayTeamId, 'm6'); // B2 steht fest (Gruppe B fertig)

  st = deriveState(def.competitions, def.groups, decided, []);
  const ko = (c: string, l: string) => st.matches.find((m) => m.competitionId === c && m.koLabel === l)!;
  // Mädchen A: m1 > m2 > m3 > m4; B: m5 > m6 > m7
  assert.equal(ko('c-m', 'HF1').homeTeamId, 'm1'); // A1
  assert.equal(ko('c-m', 'HF1').awayTeamId, 'm6'); // B2
  assert.equal(ko('c-m', 'HF2').homeTeamId, 'm5'); // B1
  assert.equal(ko('c-m', 'HF2').awayTeamId, 'm2'); // A2
  assert.equal(ko('c-m', 'F').homeTeamId, null);

  // Halbfinals spielen: HF1 regulär, HF2 mit Neunmeterschießen
  const withHf = st.matches.map((m) => {
    if (m.competitionId === 'c-m' && m.koLabel === 'HF1') return { ...m, status: 'beendet' as const, homeGoals: 3, awayGoals: 1 };
    if (m.competitionId === 'c-m' && m.koLabel === 'HF2') return { ...m, status: 'beendet' as const, homeGoals: 2, awayGoals: 2, penHome: 3, penAway: 4 };
    return m;
  });
  st = deriveState(def.competitions, def.groups, withHf, []);
  assert.equal(ko('c-m', 'F').homeTeamId, 'm1');
  assert.equal(ko('c-m', 'F').awayTeamId, 'm2'); // Sieger HF2 nach Neunmetern
  assert.equal(ko('c-m', 'P3').homeTeamId, 'm6');
  assert.equal(ko('c-m', 'P3').awayTeamId, 'm5');

  const done = st.matches.map((m) => {
    if (m.competitionId === 'c-m' && m.koLabel === 'F') return { ...m, status: 'beendet' as const, homeGoals: 0, awayGoals: 1 };
    if (m.competitionId === 'c-m' && m.koLabel === 'P3') return { ...m, status: 'beendet' as const, homeGoals: 1, awayGoals: 1, penHome: 5, penAway: 4 };
    return m;
  });
  st = deriveState(def.competitions, def.groups, done, []);
  const ranking = finalRanking('c-m', st, def.groups);
  assert.deepEqual(ranking.slice(0, 4).map((p) => p.teamId), ['m2', 'm1', 'm6', 'm5']);
  // Rest: Gruppendritte gemeinsam Platz 5, Vierter A Platz 7
  assert.deepEqual(ranking.slice(4).map((p) => [p.place, p.teamId]), [[5, 'm3'], [5, 'm7'], [7, 'm4']]);
});

test('Offener Losentscheid blockiert die Besetzung statt zu raten', () => {
  const plan = generateSchedule(def, { timeLimitMs: 1500 });
  // Mädchen Gruppe B: alles 1:1 → drei Teams völlig gleich
  const all = playGroups(plan.matches, (m) => (m.groupId === 'g-m-b' ? [1, 1] : [2, 0]));
  const st = deriveState(def.competitions, def.groups, all, []);
  const b = st.standings.find((s) => s.groupId === 'g-m-b')!;
  assert.equal(b.openLots.length, 1);
  const hf2 = st.matches.find((m) => m.competitionId === 'c-m' && m.koLabel === 'HF2')!;
  assert.equal(hf2.homeTeamId, null); // B1 offen
  const st2 = deriveState(def.competitions, def.groups, all, [{ groupId: 'g-m-b', order: ['m7', 'm5', 'm6'] }]);
  assert.equal(st2.matches.find((m) => m.competitionId === 'c-m' && m.koLabel === 'HF2')!.homeTeamId, 'm7');
  assert.equal(st2.matches.find((m) => m.competitionId === 'c-m' && m.koLabel === 'HF1')!.awayTeamId, 'm5');
});

test('Korrektur nach Spielbeginn der Endrunde wird als Konflikt gemeldet', () => {
  const plan = generateSchedule(def, { timeLimitMs: 1500 });
  const strength = (id: string) => def.teams.findIndex((t) => t.id === id);
  const decided = playGroups(plan.matches, (m) => (strength(m.homeTeamId!) < strength(m.awayTeamId!) ? [2, 0] : [0, 1]));
  // HF1 läuft bereits mit falschen Teams
  const started = decided.map((m) => (m.competitionId === 'c-m' && m.koLabel === 'HF1' ? { ...m, status: 'laeuft' as const, homeTeamId: 'm2', awayTeamId: 'm6' } : m));
  const st = deriveState(def.competitions, def.groups, started, []);
  assert.equal(st.conflicts.length, 1);
});
