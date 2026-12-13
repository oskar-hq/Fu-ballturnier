import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedTournament } from '../../src/core/seed.ts';
import { generateSchedule, hallCoveragePossible, precheck, swapCells } from '../../src/core/schedule/generate.ts';
import { groupPairings, roundRobin } from '../../src/core/schedule/pairings.ts';
import { hardViolations, validatePlan } from '../../src/core/schedule/validate.ts';
import { formatTime, slotStart } from '../../src/core/time.ts';
import type { Match, TournamentDef } from '../../src/core/types.ts';

function teamSlots(matches: Match[], team: string) {
  return matches.filter((m) => m.homeTeamId === team || m.awayTeamId === team);
}

function assertHardRules(def: TournamentDef, matches: Match[]) {
  const group = matches.filter((m) => m.phase === 'gruppe');
  for (const t of def.teams) {
    const own = teamSlots(group, t.id).sort((a, b) => a.slot - b.slot);
    assert.ok(own.length > 0, `${t.name} hat Spiele`);
    // jede Halle
    assert.deepEqual(new Set(own.map((m) => m.hallId)).size, def.halls.length, `${t.name} spielt in jeder Halle`);
    // nie direkt hintereinander
    for (let i = 1; i < own.length; i++) assert.ok(own[i].slot - own[i - 1].slot >= 2, `${t.name}: Pause zwischen Spielen`);
  }
  assert.equal(hardViolations(validatePlan(matches, def)).length, 0);
}

test('Kreis-Methode: jeder gegen jeden, jede Paarung genau einmal', () => {
  const rounds = roundRobin(['a', 'b', 'c', 'd']);
  const pairs = rounds.flat().map(([x, y]) => [x, y].sort().join(''));
  assert.equal(pairs.length, 6);
  assert.equal(new Set(pairs).size, 6);
});

test('Hin- und Rückspiel: Heimrecht getauscht, 6 Spiele bei 3 Teams', () => {
  const p = groupPairings({ id: 'g', competitionId: 'c', name: 'B', mode: 'hin_rueck', teamIds: ['x', 'y', 'z'] });
  assert.equal(p.length, 6);
  for (const first of p.filter((q) => q.leg === 1)) {
    assert.ok(p.some((q) => q.leg === 2 && q.home === first.away && q.away === first.home));
  }
});

test('3er-Gruppen mit einfachem Durchgang: kein Abbruch, Hallen-Regel gilt dort nur so gut es geht', () => {
  const def = seedTournament();
  for (const g of def.groups) if (g.teamIds.length === 3) g.mode = 'einfach';
  assert.equal(hallCoveragePossible(def.groups[1], 2), false);
  assert.equal(hallCoveragePossible(def.groups[0], 2), true);
  assert.equal(precheck(def).length, 0);
  const r = generateSchedule(def);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.equal(r.violations.filter((v) => v.severity === 'hart').length, 0);
  // 4er-Gruppen: alle Teams in beiden Hallen; 3er-Gruppen: höchstens ein Team pro Gruppe nur in einer Halle
  const hall = r.violations.filter((v) => v.rule === 'halle');
  for (const v of hall) assert.equal(v.severity, 'weich');
  for (const g of def.groups) {
    const missing = hall.filter((v) => g.teamIds.includes(v.teamId!)).length;
    assert.ok(missing <= (g.teamIds.length === 3 ? 1 : 0), `Gruppe ${g.id}: ${missing} Teams ohne beide Hallen`);
  }
  // Vorrunde ist kürzer: 9 + 9 Spiele auf 2 Hallen
  const groupSlots = new Set(r.matches.filter((m) => m.phase === 'gruppe').map((m) => m.slot)).size;
  assert.ok(groupSlots <= 10, `Vorrunde braucht ${groupSlots} Zeitfenster`);
});

test('Seed-Turnier: Generator findet Plan mit 12 Vorrunden-Zeitfenstern (08:30–11:15), alle harten Regeln erfüllt', () => {
  const def = seedTournament();
  const r = generateSchedule(def);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.equal(r.groupSlots, 12);
  const group = r.matches.filter((m) => m.phase === 'gruppe');
  assert.equal(group.length, 24);
  assert.equal(formatTime(Math.min(...group.map((m) => m.kickoff))), '08:30');
  assert.equal(formatTime(Math.max(...group.map((m) => m.kickoff))), '11:15');
  assertHardRules(def, r.matches);
  // Gruppe A: 3 Spiele pro Team, Gruppe B: 4 Spiele pro Team
  assert.equal(teamSlots(group, 'm1').length, 3);
  assert.equal(teamSlots(group, 'm5').length, 4);
  // Freies Zeitfenster vor dem Halbfinale je Wettbewerb
  for (const c of def.competitions) {
    const last = Math.max(...group.filter((m) => m.competitionId === c.id).map((m) => m.slot));
    const firstKo = Math.min(...r.matches.filter((m) => m.competitionId === c.id && m.phase === 'ko').map((m) => m.slot));
    assert.ok(firstKo - last >= 2, `${c.name}: Puffer vor der Endrunde`);
  }
});

test('Seed-Turnier ohne Puffer-Regel: je ein Mädchen- und ein Jungenspiel parallel, Endrunde wie Referenz', () => {
  const def = seedTournament();
  def.rules.bufferBeforeKo = false;
  const r = generateSchedule(def);
  assert.equal(r.ok, true);
  assert.equal(r.groupSlots, 12);
  assertHardRules(def, r.matches);
  for (let s = 0; s < 12; s++) {
    const comps = r.matches.filter((m) => m.slot === s).map((m) => m.competitionId).sort();
    assert.deepEqual(comps, ['c-j', 'c-m'], `Zeitfenster ${s}`);
  }
  // Wettbewerbe wechseln sich in jeder Halle ab → keine weichen Verstöße
  assert.equal(validatePlan(r.matches, def).filter((v) => v.rule === 'wechsel').length, 0);
  const ko = (c: string, l: string) => r.matches.find((m) => m.competitionId === c && m.koLabel === l)!;
  const at = (m: Match) => `${formatTime(m.kickoff)} ${def.halls.find((h) => h.id === m.hallId)!.name}`;
  assert.equal(formatTime(ko('c-m', 'HF1').kickoff), '11:30');
  assert.equal(formatTime(ko('c-m', 'HF2').kickoff), '11:30');
  assert.equal(formatTime(ko('c-j', 'HF1').kickoff), '11:45');
  assert.equal(at(ko('c-m', 'F')), '12:00 Große Halle');
  assert.equal(at(ko('c-m', 'P3')), '12:00 Kleine Halle');
  assert.equal(at(ko('c-j', 'F')), '12:15 Große Halle');
  assert.equal(at(ko('c-j', 'P3')), '12:15 Kleine Halle');
  assert.equal(formatTime(r.ceremony!), '12:30');
});

test('Generator ist deterministisch', () => {
  const a = generateSchedule(seedTournament(), { nodeLimit: 200_000 });
  const b = generateSchedule(seedTournament(), { nodeLimit: 200_000 });
  assert.deepEqual(a.matches, b.matches);
});

test('Zu frühes spätestes Ende: klare Meldung mit Vorschlag', () => {
  const def = seedTournament();
  def.time.latestEnd = 11 * 60;
  const r = generateSchedule(def, { timeLimitMs: 800 });
  assert.equal(r.ok, false);
  assert.ok(r.problems.length > 0);
  assert.ok(r.problems.some((p) => /Ende/.test(p.message + (p.suggestion ?? ''))));
});

test('Tausch per Drag & Drop wird geprüft und Verstöße markiert', () => {
  const def = seedTournament();
  const r = generateSchedule(def, { timeLimitMs: 1500 });
  const k = (s: number) => slotStart(def.time, s);
  // Erstes Spiel von Team m1 und das Spiel im direkt folgenden Zeitfenster in der anderen Halle tauschen,
  // so dass m1 in zwei Zeitfenstern hintereinander landen kann: wir suchen gezielt einen Verstoß.
  let found = false;
  const group = r.matches.filter((m) => m.phase === 'gruppe');
  outer: for (const a of group) {
    for (const b of group) {
      if (a.id === b.id) continue;
      const swapped = swapCells(r.matches, a, b, k);
      const v = hardViolations(validatePlan(swapped, def));
      if (v.some((x) => x.rule === 'pause')) {
        const flagged = new Set(v.flatMap((x) => x.matchIds));
        assert.ok(flagged.size > 0);
        found = true;
        break outer;
      }
    }
  }
  assert.ok(found, 'ein Tausch erzeugt einen markierten Verstoß');
  // Endrunde vor die Vorrunde ziehen → Reihenfolge-Verstoß
  const hf = r.matches.find((m) => m.koLabel === 'HF1')!;
  const swapped = swapCells(r.matches, hf, group[0], k);
  assert.ok(hardViolations(validatePlan(swapped, def)).some((x) => x.rule === 'reihenfolge'));
});
