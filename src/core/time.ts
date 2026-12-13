// Zeitfenster-Rechnung. Zeiten sind Minuten seit Mitternacht.

import type { TimeSettings } from './types.ts';

export function cycle(t: TimeSettings): number {
  return t.matchMinutes + t.breakMinutes;
}

export function slotStart(t: TimeSettings, slot: number): number {
  return t.start + slot * cycle(t);
}

/** Wie viele Zeitfenster passen bis zum spätesten Ende (Spiel muss vor latestEnd vorbei sein). */
export function maxSlots(t: TimeSettings): number {
  const c = cycle(t);
  if (c <= 0) return 0;
  return Math.max(0, Math.floor((t.latestEnd - t.start - t.matchMinutes) / c) + 1);
}

export function formatTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTime(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) throw new Error(`Ungültige Uhrzeit: ${s}`);
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) throw new Error(`Ungültige Uhrzeit: ${s}`);
  return h * 60 + mi;
}

/**
 * Verschiebt alle noch nicht begonnenen Spiele mit Anstoß >= from um `minutes`.
 * Liefert die geänderten Spiele (id, alt, neu).
 */
export function shiftKickoffs<T extends { id: string; kickoff: number; status: string }>(
  matches: T[],
  from: number,
  minutes: number,
): { id: string; before: number; after: number }[] {
  const changes: { id: string; before: number; after: number }[] = [];
  for (const m of matches) {
    if (m.status !== 'geplant' || m.kickoff < from) continue;
    changes.push({ id: m.id, before: m.kickoff, after: m.kickoff + minutes });
  }
  return changes;
}
