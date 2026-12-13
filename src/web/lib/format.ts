import { describeSource, formatScore, KO_LABEL_NAMES } from '../../core/knockout.ts';
import { formatTime } from '../../core/time.ts';
import type { Match } from '../../core/types.ts';

export { formatTime, formatScore, describeSource, KO_LABEL_NAMES };

export interface StateLike {
  teams: { id: string; name: string; competitionId: string }[];
  competitions: { id: string; name: string; color: string }[];
  groups: { id: string; name: string; competitionId: string }[];
  halls: { id: string; name: string }[];
}

export function teamName(s: StateLike, id: string | null | undefined, fallbackSrc?: string | null): string {
  if (id) return s.teams.find((t) => t.id === id)?.name ?? '?';
  return fallbackSrc ? describeSource(fallbackSrc) : 'offen';
}

export function compOf(s: StateLike, id: string) {
  return s.competitions.find((c) => c.id === id) ?? { id, name: '', color: '#000000' };
}

export function hallName(s: StateLike, id: string) {
  return s.halls.find((h) => h.id === id)?.name ?? '';
}

export function matchLabel(s: StateLike, m: Pick<Match, 'phase' | 'groupId' | 'koLabel' | 'leg'>): string {
  if (m.phase === 'ko') return KO_LABEL_NAMES[m.koLabel ?? ''] ?? m.koLabel ?? '';
  const g = s.groups.find((x) => x.id === m.groupId);
  return `Gruppe ${g?.name ?? ''}${m.leg === 2 ? ' · Rückspiel' : ''}`;
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return '';
  const [y, mo, da] = d.split('-').map(Number);
  const months = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];
  return `${da}. ${months[mo - 1]} ${y}`;
}

export function nowMinutes(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

export function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function scoreText(m: Pick<Match, 'status' | 'homeGoals' | 'awayGoals' | 'penHome' | 'penAway'>): string {
  if (m.status === 'geplant') return '–:–';
  return formatScore(m);
}
