// Handbearbeitung eines Spielplans in der Vorschau: Spiel einschieben, Pause (leere Zeile) einfügen/entfernen.
// Reine Funktionen auf Slots; ob das Ergebnis die Regeln einhält, prüft danach validatePlan.

import type { Id } from '../types.ts';

type Cell = { slot: number; hallId: Id };
type M = { id: Id; slot: number; hallId: Id; kickoff: number };

const at = <T extends M>(ms: T[], c: Cell) => ms.find((m) => m.slot === c.slot && m.hallId === c.hallId);

/**
 * Spiel aus Feld `from` nach `to` legen. Ist `to` belegt, rutschen das dortige Spiel und alle direkt
 * dahinter folgenden Spiele derselben Halle (bis zur ersten Lücke) je einen Slot nach hinten.
 */
export function moveInsert<T extends M>(matches: T[], from: Cell, to: Cell, kickoffOf: (slot: number) => number): T[] {
  const moving = at(matches, from);
  if (!moving || (from.slot === to.slot && from.hallId === to.hallId)) return matches;
  // Feld freimachen, bevor geschoben wird (sonst würde das Spiel sich selbst verdrängen)
  const rest = matches.filter((m) => m !== moving);
  const push = new Set<T>();
  for (let s = to.slot; ; s++) {
    const m = at(rest, { slot: s, hallId: to.hallId });
    if (!m) break;
    push.add(m);
  }
  return matches.map((m) => {
    if (m === moving) return { ...m, slot: to.slot, hallId: to.hallId, kickoff: kickoffOf(to.slot) };
    if (push.has(m)) return { ...m, slot: m.slot + 1, kickoff: kickoffOf(m.slot + 1) };
    return m;
  });
}

/** Leere Zeile vor `slot` einfügen: alle Spiele ab diesem Slot rutschen in allen Hallen einen Slot nach hinten. */
export function insertSlot<T extends M>(matches: T[], slot: number, kickoffOf: (slot: number) => number): T[] {
  return matches.map((m) => (m.slot >= slot ? { ...m, slot: m.slot + 1, kickoff: kickoffOf(m.slot + 1) } : m));
}

/** Leere Zeile entfernen: alle späteren Spiele rücken einen Slot vor. Geht nur, wenn die Zeile wirklich leer ist. */
export function removeSlot<T extends M>(matches: T[], slot: number, kickoffOf: (slot: number) => number): T[] {
  if (matches.some((m) => m.slot === slot)) throw new Error('In dieser Zeile liegen noch Spiele.');
  return matches.map((m) => (m.slot > slot ? { ...m, slot: m.slot - 1, kickoff: kickoffOf(m.slot - 1) } : m));
}
