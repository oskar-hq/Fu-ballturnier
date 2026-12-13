// Prüft einen Spielplan gegen die Regeln. Wird nach dem Generieren und nach jedem Tausch aufgerufen.

import { maxSlots } from '../time.ts';
import type { Group, Id, Match, Rules, TournamentDef } from '../types.ts';
import { relaxedHallTeams } from './coverage.ts';

export type Severity = 'hart' | 'weich';

export interface Violation {
  rule: 'zelle' | 'doppelt' | 'pause' | 'halle' | 'puffer' | 'reihenfolge' | 'ende' | 'finalhalle' | 'wechsel';
  severity: Severity;
  message: string;
  matchIds: Id[];
  teamId?: Id;
}

export type PlanMatch = Pick<
  Match,
  'id' | 'competitionId' | 'phase' | 'groupId' | 'koLabel' | 'leg' | 'homeTeamId' | 'awayTeamId' | 'homeSrc' | 'awaySrc' | 'slot' | 'hallId'
>;

/** Runde eines K.-o.-Spiels innerhalb seines Wettbewerbs (nur für Reihenfolge-Prüfungen). */
export function koDepth(label: string | null): number {
  if (!label) return 0;
  if (label.startsWith('VF')) return 1;
  if (label.startsWith('HF')) return 2;
  return 3;
}

export function validatePlan(matches: PlanMatch[], def: Pick<TournamentDef, 'teams' | 'halls' | 'rules' | 'time' | 'competitions'> & { groups?: Group[] }): Violation[] {
  const v: Violation[] = [];
  const rules: Rules = def.rules;
  const teamName = (id: Id) => def.teams.find((t) => t.id === id)?.name ?? id;
  const hallName = (id: Id) => def.halls.find((h) => h.id === id)?.name ?? id;

  // 1. Zwei Spiele in derselben Halle zur selben Zeit
  const cells = new Map<string, PlanMatch[]>();
  for (const m of matches) {
    const k = `${m.slot}|${m.hallId}`;
    cells.set(k, [...(cells.get(k) ?? []), m]);
  }
  for (const list of cells.values()) {
    if (list.length > 1) {
      v.push({ rule: 'zelle', severity: 'hart', message: `Zwei Spiele gleichzeitig in ${hallName(list[0].hallId)}.`, matchIds: list.map((m) => m.id) });
    }
  }

  // 2. Team gleichzeitig in zwei Spielen / direkt hintereinander
  const group = matches.filter((m) => m.phase === 'gruppe');
  const byTeam = new Map<Id, PlanMatch[]>();
  for (const m of matches) {
    for (const t of [m.homeTeamId, m.awayTeamId]) if (t) byTeam.set(t, [...(byTeam.get(t) ?? []), m]);
  }
  for (const [team, list] of byTeam) {
    const sorted = [...list].sort((a, b) => a.slot - b.slot);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (cur.slot === prev.slot) {
        v.push({ rule: 'doppelt', severity: 'hart', message: `${teamName(team)} spielt gleichzeitig zweimal.`, matchIds: [prev.id, cur.id], teamId: team });
      } else if (rules.noBackToBack && cur.slot === prev.slot + 1) {
        v.push({ rule: 'pause', severity: 'hart', message: `${teamName(team)} spielt zwei Zeitfenster direkt hintereinander.`, matchIds: [prev.id, cur.id], teamId: team });
      }
    }
  }

  // 3. Jedes Team in jeder Halle (Vorrunde)
  if (rules.everyHall && def.halls.length > 1) {
    const relaxed = relaxedHallTeams(def.groups ?? [], def.halls.length);
    for (const t of def.teams) {
      const own = group.filter((m) => m.homeTeamId === t.id || m.awayTeamId === t.id);
      if (own.length === 0) continue;
      const used = new Set(own.map((m) => m.hallId));
      const missing = def.halls.filter((h) => !used.has(h.id));
      if (missing.length) {
        const soft = relaxed.has(t.id);
        v.push({
          rule: 'halle',
          severity: soft ? 'weich' : 'hart',
          message: soft
            ? `${t.name} spielt nicht in: ${missing.map((h) => h.name).join(', ')} (bei 3er-Gruppe mit einfachem Durchgang nicht für alle Teams möglich).`
            : `${t.name} spielt nie in: ${missing.map((h) => h.name).join(', ')}.`,
          matchIds: own.map((m) => m.id),
          teamId: t.id,
        });
      }
    }
  }

  // 4. Endrunde nach der Vorrunde, Puffer, Reihenfolge der K.-o.-Runden
  for (const c of def.competitions) {
    const cg = group.filter((m) => m.competitionId === c.id);
    const ck = matches.filter((m) => m.competitionId === c.id && m.phase === 'ko');
    if (!cg.length || !ck.length) continue;
    const lastGroup = Math.max(...cg.map((m) => m.slot));
    const lastGroupMatches = cg.filter((m) => m.slot === lastGroup).map((m) => m.id);
    for (const k of ck) {
      const fromGroups = [k.homeSrc, k.awaySrc].some((s) => s && !s.includes(':'));
      if (fromGroups && k.slot <= lastGroup) {
        v.push({ rule: 'reihenfolge', severity: 'hart', message: `${c.name}: ${k.koLabel} liegt vor dem Ende der Vorrunde.`, matchIds: [k.id, ...lastGroupMatches] });
      } else if (fromGroups && rules.bufferBeforeKo && k.slot === lastGroup + 1) {
        v.push({ rule: 'puffer', severity: 'hart', message: `${c.name}: kein freies Zeitfenster zwischen letztem Gruppenspiel und ${k.koLabel}.`, matchIds: [k.id, ...lastGroupMatches] });
      }
      for (const src of [k.homeSrc, k.awaySrc]) {
        const mm = src && /^[SV]:(.+)$/.exec(src);
        if (!mm) continue;
        const dep = ck.find((x) => x.koLabel === mm[1]);
        if (!dep) continue;
        const gap = rules.noBackToBack ? 2 : 1;
        if (k.slot < dep.slot + gap) {
          v.push({
            rule: 'reihenfolge',
            severity: 'hart',
            message: `${c.name}: ${k.koLabel} braucht ${gap === 2 ? 'ein Zeitfenster Pause nach' : 'einen Platz nach'} ${dep.koLabel}.`,
            matchIds: [k.id, dep.id],
          });
        }
      }
      if (k.koLabel === 'F') {
        const fh = def.halls.find((h) => h.isFinalHall);
        if (fh && k.hallId !== fh.id) {
          v.push({ rule: 'finalhalle', severity: 'weich', message: `${c.name}: Finale nicht in ${fh.name}.`, matchIds: [k.id] });
        }
      }
    }
  }

  // 5. Spätestes Ende
  const limit = maxSlots(def.time);
  for (const m of matches) {
    if (m.slot >= limit) v.push({ rule: 'ende', severity: 'hart', message: 'Spiel endet nach dem spätesten Ende.', matchIds: [m.id] });
  }

  // 6. Weich: Wettbewerbe wechseln sich in jeder Halle ab
  if (rules.alternateCompetitions && def.competitions.length > 1) {
    for (const h of def.halls) {
      const inHall = group.filter((m) => m.hallId === h.id).sort((a, b) => a.slot - b.slot);
      for (let i = 1; i < inHall.length; i++) {
        if (inHall[i].slot === inHall[i - 1].slot + 1 && inHall[i].competitionId === inHall[i - 1].competitionId) {
          v.push({ rule: 'wechsel', severity: 'weich', message: `${h.name}: zweimal hintereinander derselbe Wettbewerb.`, matchIds: [inHall[i - 1].id, inHall[i].id] });
        }
      }
    }
  }
  return v;
}

export function hardViolations(v: Violation[]): Violation[] {
  return v.filter((x) => x.severity === 'hart');
}
