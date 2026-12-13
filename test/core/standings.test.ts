import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStanding, teamAtRank } from '../../src/core/standings.ts';
import { g, group } from './helpers.ts';

const order = (st: ReturnType<typeof computeStanding>) => st.rows.map((r) => r.teamId);

test('Punkte 3/1/0 und Sortierung nach Punkten', () => {
  const A = group('A', ['a', 'b', 'c']);
  const st = computeStanding(A, [g(A, 'a', 'b', 2, 0), g(A, 'b', 'c', 1, 1), g(A, 'c', 'a', 0, 1)]);
  // b: 1 P, 1:3; c: 1 P, 1:2 → c vor b (Tordifferenz)
  assert.deepEqual(order(st), ['a', 'c', 'b']);
  assert.equal(st.rows[0].points, 6);
  assert.equal(st.rows[1].points, 1);
  assert.equal(st.rows[2].points, 1);
  assert.equal(st.complete, true);
});

test('Gleiche Punkte: Tordifferenz vor erzielten Toren', () => {
  const A = group('A', ['a', 'b', 'c', 'd']);
  const st = computeStanding(A, [
    g(A, 'a', 'd', 1, 0), // a: +1, 1 Tor
    g(A, 'b', 'd', 5, 3), // b: +2, 5 Tore
    g(A, 'c', 'd', 4, 1), // c: +3, 4 Tore
  ]);
  assert.deepEqual(order(st).slice(0, 3), ['c', 'b', 'a']);
});

test('Gleiche Punkte und Tordifferenz: mehr erzielte Tore gewinnen', () => {
  const A = group('A', ['a', 'b', 'x']);
  const st = computeStanding(A, [g(A, 'a', 'x', 3, 1), g(A, 'b', 'x', 2, 0)]);
  assert.deepEqual(order(st).slice(0, 2), ['a', 'b']);
});

test('Direkter Vergleich entscheidet bei Gleichheit von Punkten, Differenz und Toren', () => {
  // a und b: je 3 Punkte, TD 0, 2 Tore; b hat a geschlagen
  const A = group('A', ['a', 'b', 'c']);
  const st = computeStanding(A, [
    g(A, 'a', 'b', 0, 1),
    g(A, 'a', 'c', 2, 1),
    g(A, 'b', 'c', 1, 2),
  ]);
  // a: 3 P, 2:2; b: 3 P, 2:2; c: 3 P, 3:3 → c vorn (mehr Tore). a/b gleich → direkter Vergleich b
  assert.deepEqual(order(st), ['c', 'b', 'a']);
  assert.ok(st.rows.every((r) => !r.tied));
});

test('Direkter Vergleich als Mini-Tabelle bei Dreier-Gleichstand, rekursiv', () => {
  // a, b, c punkt- und torgleich gegenüber allen; untereinander: a schlägt b, b schlägt c, c spielt 1:1 gegen a … konstruiert:
  const A = group('A', ['a', 'b', 'c', 'd']);
  const matches = [
    g(A, 'a', 'b', 2, 1),
    g(A, 'b', 'c', 2, 1),
    g(A, 'c', 'a', 2, 1),
    // gegen d gleich, damit Gesamtpunkte gleich bleiben
    g(A, 'a', 'd', 1, 1),
    g(A, 'b', 'd', 1, 1),
    g(A, 'c', 'd', 1, 1),
  ];
  const st = computeStanding(A, matches);
  // a,b,c: je 4 P, TD 0, Tore 4 → direkter Vergleich: alle 3 P, TD 0, 3 Tore → nicht trennbar → Los
  assert.equal(st.openLots.length, 1);
  assert.deepEqual([...st.openLots[0].teamIds].sort(), ['a', 'b', 'c']);
  assert.deepEqual(st.openLots[0].ranks, [1, 2, 3]);
  assert.equal(teamAtRank(st, 1), null);
  assert.equal(teamAtRank(st, 4), 'd');
  // Mit Los aufgelöst
  const st2 = computeStanding(A, matches, [{ groupId: 'A', order: ['b', 'c', 'a'] }]);
  assert.deepEqual(order(st2), ['b', 'c', 'a', 'd']);
  assert.equal(st2.openLots.length, 0);
  assert.ok(st2.rows[0].byLot);
});

test('Direkter Vergleich trennt einen Teil, der Rest geht ins Los', () => {
  // a, b, c: je 7 P, 2:1 Tore. Untereinander: a schlägt b und c, b–c 0:0.
  const A = group('A', ['a', 'b', 'c', 'd', 'e']);
  const matches = [
    g(A, 'a', 'b', 1, 0), g(A, 'a', 'c', 1, 0), g(A, 'b', 'c', 0, 0),
    g(A, 'a', 'd', 0, 0), g(A, 'e', 'a', 1, 0),
    g(A, 'b', 'd', 1, 0), g(A, 'b', 'e', 1, 0),
    g(A, 'c', 'd', 1, 0), g(A, 'c', 'e', 1, 0),
    g(A, 'd', 'e', 0, 0),
  ];
  const st = computeStanding(A, matches);
  assert.deepEqual(st.rows.slice(0, 3).map((r) => r.points), [7, 7, 7]);
  assert.equal(st.rows[0].teamId, 'a');
  assert.equal(st.rows[0].tied, false);
  assert.equal(st.openLots.length, 1);
  assert.deepEqual([...st.openLots[0].teamIds].sort(), ['b', 'c']);
  assert.deepEqual(st.openLots[0].ranks, [2, 3]);
  assert.equal(teamAtRank(st, 1), 'a');
  assert.equal(teamAtRank(st, 2), null);
});

test('Dreier-Gleichstand wird komplett per direktem Vergleich getrennt', () => {
  const A = group('A', ['a', 'b', 'c', 'd']);
  const st = computeStanding(A, [
    g(A, 'a', 'b', 1, 0), g(A, 'b', 'c', 1, 0), g(A, 'c', 'a', 0, 0),
    g(A, 'd', 'a', 2, 1), g(A, 'b', 'd', 1, 1), g(A, 'c', 'd', 2, 1),
  ]);
  // d: 4 P, 4:4 (mehr Tore) vorn; a, b, c: je 4 P, 2:2 → Mini-Tabelle: a 4, b 3, c 1
  assert.deepEqual(order(st), ['d', 'a', 'b', 'c']);
  assert.equal(st.openLots.length, 0);
});

test('Hin- und Rückspiel: jedes Spiel zählt einzeln', () => {
  const B = group('B', ['x', 'y', 'z'], 'hin_rueck', 'B');
  const st = computeStanding(B, [
    g(B, 'x', 'y', 1, 0), g(B, 'y', 'x', 2, 2),
    g(B, 'x', 'z', 0, 0), g(B, 'z', 'x', 1, 0),
    g(B, 'y', 'z', 3, 0), g(B, 'z', 'y', 0, 1),
  ]);
  const x = st.rows.find((r) => r.teamId === 'x')!;
  assert.equal(x.played, 4);
  assert.equal(x.points, 3 + 1 + 1 + 0);
  assert.equal(x.goalsFor, 3);
  assert.equal(x.goalsAgainst, 3);
  // y: 0:1, 2:2, 3:0, 1:0 → 7 P
  assert.equal(st.rows[0].teamId, 'y');
  assert.equal(st.rows[0].points, 7);
});

test('Direkter Vergleich bei Hin- und Rückspiel nutzt beide Spiele', () => {
  const B = group('B', ['x', 'y', 'z'], 'hin_rueck', 'B');
  const st = computeStanding(B, [
    g(B, 'x', 'y', 1, 0), g(B, 'y', 'x', 1, 0), // direkt: 3:3 P, 1:1
    g(B, 'x', 'z', 2, 0), g(B, 'z', 'x', 0, 0),
    g(B, 'y', 'z', 2, 0), g(B, 'z', 'y', 0, 0),
  ]);
  // x und y völlig gleich → Los
  assert.equal(st.openLots.length, 1);
  assert.deepEqual(st.openLots[0].ranks, [1, 2]);
});

test('Offene Lose werden erst gemeldet, wenn die Gruppe fertig ist', () => {
  const A = group('A', ['a', 'b', 'c']);
  const running = g(A, 'b', 'c', 0, 0, { status: 'geplant' });
  const st = computeStanding(A, [g(A, 'a', 'b', 1, 1), running]);
  assert.equal(st.complete, false);
  assert.equal(st.openLots.length, 0);
});

test('Laufende Spiele zählen nicht in die Tabelle', () => {
  const A = group('A', ['a', 'b']);
  const st = computeStanding(A, [g(A, 'a', 'b', 3, 0, { status: 'laeuft' })]);
  assert.equal(st.rows[0].points, 0);
  assert.equal(st.rows[0].played, 0);
});
