import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertSlot, moveInsert, removeSlot } from '../../src/core/schedule/edit.ts';

const k = (s: number) => 510 + s * 15;
const m = (id: string, slot: number, hallId: string) => ({ id, slot, hallId, kickoff: k(slot) });
const pos = (ms: any[]) => Object.fromEntries(ms.map((x) => [x.id, `${x.slot}${x.hallId}`]));

test('Einschieben: belegtes Ziel und direkt folgende Spiele derselben Halle rutschen nach hinten', () => {
  // Große Halle (G): HF1@0, F@2, X@3 · Kleine Halle (K): HF2@0, P3@2
  const ms = [m('HF1', 0, 'G'), m('F', 2, 'G'), m('X', 3, 'G'), m('HF2', 0, 'K'), m('P3', 2, 'K')];
  const out = moveInsert(ms, { slot: 2, hallId: 'K' }, { slot: 2, hallId: 'G' }, k);
  assert.deepEqual(pos(out), { HF1: '0G', F: '3G', X: '4G', HF2: '0K', P3: '2G' });
  assert.equal(out.find((x) => x.id === 'F')!.kickoff, k(3));
});

test('Einschieben stoppt an der ersten Lücke; freies Ziel = einfaches Verschieben', () => {
  const ms = [m('A', 1, 'G'), m('B', 3, 'G'), m('C', 0, 'K')];
  assert.deepEqual(pos(moveInsert(ms, { slot: 0, hallId: 'K' }, { slot: 1, hallId: 'G' }, k)), { A: '2G', B: '3G', C: '1G' });
  assert.deepEqual(pos(moveInsert(ms, { slot: 0, hallId: 'K' }, { slot: 5, hallId: 'K' }, k)), { A: '1G', B: '3G', C: '5K' });
});

test('Einschieben innerhalb derselben Halle nach hinten', () => {
  const ms = [m('A', 0, 'G'), m('B', 1, 'G'), m('C', 2, 'G')];
  // A hinter B legen: A nimmt Slot 1, B rutscht auf 2, C auf 3
  assert.deepEqual(pos(moveInsert(ms, { slot: 0, hallId: 'G' }, { slot: 1, hallId: 'G' }, k)), { A: '1G', B: '2G', C: '3G' });
});

test('Pause einfügen und wieder entfernen', () => {
  const ms = [m('A', 0, 'G'), m('B', 1, 'K'), m('C', 2, 'G')];
  const plus = insertSlot(ms, 1, k);
  assert.deepEqual(pos(plus), { A: '0G', B: '2K', C: '3G' });
  assert.deepEqual(pos(removeSlot(plus, 1, k)), pos(ms));
  assert.throws(() => removeSlot(plus, 2, k), /noch Spiele/);
});
