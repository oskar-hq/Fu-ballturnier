import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTime, maxSlots, parseTime, shiftKickoffs, slotStart } from '../../src/core/time.ts';

const t = { start: 510, matchMinutes: 10, breakMinutes: 5, latestEnd: 780 };

test('Zeitfenster im 15-Minuten-Takt', () => {
  assert.equal(formatTime(slotStart(t, 0)), '08:30');
  assert.equal(formatTime(slotStart(t, 11)), '11:15');
  assert.equal(formatTime(slotStart(t, 16)), '12:30');
  // letztes Spiel muss bis 13:00 vorbei sein: 12:45–12:55 passt noch
  assert.equal(maxSlots(t), 18);
});

test('Uhrzeiten parsen', () => {
  assert.equal(parseTime('08:30'), 510);
  assert.equal(parseTime('8:05'), 485);
  assert.throws(() => parseTime('25:00'));
});

test('Verschieben betrifft nur geplante Spiele ab dem Zeitpunkt', () => {
  const ms = [
    { id: 'a', kickoff: 600, status: 'beendet' },
    { id: 'b', kickoff: 615, status: 'laeuft' },
    { id: 'c', kickoff: 630, status: 'geplant' },
    { id: 'd', kickoff: 645, status: 'geplant' },
  ];
  assert.deepEqual(shiftKickoffs(ms, 620, 10), [
    { id: 'c', before: 630, after: 640 },
    { id: 'd', before: 645, after: 655 },
  ]);
});
