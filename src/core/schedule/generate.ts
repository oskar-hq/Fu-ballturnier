// Spielplan-Generator: Backtracking-Suche über Zellen (Zeitfenster × Halle) mit
// Constraint-Propagation (harte Regeln schneiden Äste ab) und Branch-and-Bound
// auf weiche Kosten (Wettbewerbswechsel, ausgeglichene Hallennutzung).
// Deterministisch: gleiche Eingabe → gleicher Plan.

import { buildKoStructure, type KoMatchDef } from '../knockout.ts';
import { maxSlots, slotStart } from '../time.ts';
import type { Group, Id, Match, Rules, TournamentDef } from '../types.ts';
import { gamesPerTeam, groupPairings, type Pairing } from './pairings.ts';
import { hardViolations, validatePlan, type Violation } from './validate.ts';

export interface Problem {
  /** Klare Erklärung, warum es nicht geht */
  message: string;
  /** Lösungsvorschlag */
  suggestion?: string;
  /** Maschinenlesbare Lösung, die die Oberfläche per Knopf anwenden kann */
  fix?: { type: 'hin_rueck'; groupId: Id } | { type: 'regel_aus'; rule: keyof Rules } | { type: 'ende_spaeter'; minutes: number };
}

export interface GenerateResult {
  ok: boolean;
  matches: Match[];
  groupSlots: number;
  violations: Violation[];
  problems: Problem[];
  cost: number;
  /** Anstoß der Siegerehrung (erstes freies Zeitfenster nach dem letzten Spiel) */
  ceremony: number | null;
  stats: { nodes: number; ms: number };
}

export interface GenerateOptions {
  nodeLimit?: number;
  timeLimitMs?: number;
}

// ---------------------------------------------------------------------------
// Vorab-Prüfungen mit Erklärung

/** Gibt es eine Hallenverteilung der Gruppenspiele, bei der jedes Team jede Halle nutzt? (Zeit ignoriert) */
export function hallCoveragePossible(group: Group, hallCount: number): boolean {
  if (hallCount <= 1) return true;
  if (gamesPerTeam(group) < hallCount) return false;
  const games = groupPairings(group);
  if (games.length > 20) return true; // große Gruppen: praktisch immer möglich
  const used = new Map<Id, number>();
  for (const t of group.teamIds) used.set(t, 0);
  const remaining = new Map<Id, number>();
  for (const t of group.teamIds) remaining.set(t, gamesPerTeam(group));
  const full = (1 << hallCount) - 1;
  const rec = (i: number): boolean => {
    if (i === games.length) return group.teamIds.every((t) => used.get(t) === full);
    const g = games[i];
    for (let h = 0; h < hallCount; h++) {
      const uh = used.get(g.home)!;
      const ua = used.get(g.away)!;
      used.set(g.home, uh | (1 << h));
      used.set(g.away, ua | (1 << h));
      remaining.set(g.home, remaining.get(g.home)! - 1);
      remaining.set(g.away, remaining.get(g.away)! - 1);
      const ok = [g.home, g.away].every((t) => popcount(full & ~used.get(t)!) <= remaining.get(t)!);
      if (ok && rec(i + 1)) return true;
      used.set(g.home, uh);
      used.set(g.away, ua);
      remaining.set(g.home, remaining.get(g.home)! + 1);
      remaining.set(g.away, remaining.get(g.away)! + 1);
    }
    return false;
  };
  return rec(0);
}

function popcount(x: number): number {
  let c = 0;
  while (x) { c += x & 1; x >>= 1; }
  return c;
}

export function precheck(def: TournamentDef): Problem[] {
  const problems: Problem[] = [];
  const H = def.halls.length;
  if (H === 0) problems.push({ message: 'Es ist keine Halle angelegt.' });
  for (const g of def.groups) {
    const comp = def.competitions.find((c) => c.id === g.competitionId);
    const label = `${comp?.name ?? ''} Gruppe ${g.name}`.trim();
    if (g.teamIds.length < 2) {
      problems.push({ message: `${label} hat weniger als zwei Teams.` });
      continue;
    }
    if (def.rules.everyHall && H > 1 && !hallCoveragePossible(g, H)) {
      const n = g.teamIds.length;
      const k = gamesPerTeam(g);
      let message = `${label}: Nicht jedes Team kann in jeder Halle spielen. Jedes Team hat nur ${k} Spiel${k === 1 ? '' : 'e'}.`;
      if (n === 3 && g.mode === 'einfach' && H === 2) {
        message =
          `${label}: In einer 3er-Gruppe mit einfachem Durchgang gibt es nur 3 Spiele, jedes Team hat 2 davon. ` +
          `Damit jedes Team je einmal in beiden Hallen spielt, müssten die zwei Spiele jedes Teams in verschiedenen Hallen liegen – ` +
          `bei 3 Spielen, die sich im Dreieck gegenseitig berühren, geht das mit 2 Hallen mathematisch nicht.`;
      }
      problems.push({
        message,
        suggestion: g.mode === 'einfach' ? 'Spiele diese Gruppe mit Hin- und Rückspiel – dann hat jedes Team 4 Spiele und kann beide Hallen nutzen.' : 'Schalte die Regel „jedes Team in jeder Halle“ aus.',
        fix: g.mode === 'einfach' ? { type: 'hin_rueck', groupId: g.id } : { type: 'regel_aus', rule: 'everyHall' },
      });
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// K.-o.-Layout: hängt die Endrunde hinter die Vorrunde (G Zeitfenster)

interface KoPlaced extends KoMatchDef {
  competitionId: Id;
  slot: number;
  hallIndex: number;
}

function layoutKo(def: TournamentDef, G: number): { placed: KoPlaced[]; firstKoSlot: Map<Id, number> } {
  const H = def.halls.length;
  const finalHall = Math.max(0, def.halls.findIndex((h) => h.isFinalHall));
  const occupied = new Set<string>();
  const placed: KoPlaced[] = [];
  const firstKoSlot = new Map<Id, number>();
  const lastRoundSlot = new Map<string, number>();
  const structures = def.competitions.map((c) => ({ comp: c, defs: buildKoStructure(c, def.groups) }));
  const maxRound = Math.max(0, ...structures.flatMap((s) => s.defs.map((d) => d.round)));
  const gap = def.rules.noBackToBack ? 2 : 1;

  for (let r = 0; r <= maxRound; r++) {
    for (const { comp, defs } of structures) {
      const round = defs.filter((d) => d.round === r).sort((a, b) => (a.koLabel === 'F' ? -1 : b.koLabel === 'F' ? 1 : 0));
      if (!round.length) continue;
      const prev = lastRoundSlot.get(`${comp.id}:${r - 1}`);
      const minSlot = prev == null ? G : prev + gap;
      let maxUsed = -1;
      for (const d of round) {
        for (let s = minSlot; ; s++) {
          const hallOrder = d.koLabel === 'F' ? [finalHall] : [...Array(H).keys()].sort((a, b) => (a === finalHall ? 1 : 0) - (b === finalHall ? 1 : 0));
          // Halbfinals: Finalhalle zuerst
          if (d.koLabel.startsWith('HF') || d.koLabel.startsWith('VF')) hallOrder.sort((a, b) => (a === finalHall ? -1 : b === finalHall ? 1 : a - b));
          const h = hallOrder.find((x) => !occupied.has(`${s}|${x}`));
          if (h != null) {
            occupied.add(`${s}|${h}`);
            placed.push({ ...d, competitionId: comp.id, slot: s, hallIndex: h });
            maxUsed = Math.max(maxUsed, s);
            if (r === 0) firstKoSlot.set(comp.id, Math.min(firstKoSlot.get(comp.id) ?? Infinity, s));
            break;
          }
          if (s > G + 200) throw new Error('K.-o.-Layout fehlgeschlagen');
        }
      }
      lastRoundSlot.set(`${comp.id}:${r}`, maxUsed);
    }
  }
  return { placed, firstKoSlot };
}

// ---------------------------------------------------------------------------
// Suche für die Vorrunde

interface SearchGame extends Pairing {
  idx: number;
  compIdx: number;
  /** Index des Hinspiels (für Rückspiele), sonst -1 */
  firstLeg: number;
}

interface SearchInput {
  games: SearchGame[];
  teams: Id[];
  H: number;
  G: number;
  deadline: number[]; // je Wettbewerb: letztes erlaubtes Zeitfenster
  rules: Rules;
  compCount: number;
}

interface SearchResult {
  cells: number[]; // Zellindex -> Spielindex oder -1
  cost: number;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function search(inp: SearchInput, nodeBudget: number, deadlineAt: number, seed: number, bestCostLimit: number): { result: SearchResult | null; nodes: number; exhausted: boolean } {
  const { games, H, G, rules } = inp;
  const T = inp.teams.length;
  const teamIdx = new Map(inp.teams.map((t, i) => [t, i]));
  const gh = games.map((g) => teamIdx.get(g.home)!);
  const ga = games.map((g) => teamIdx.get(g.away)!);
  const cellsN = G * H;
  const cells = new Array<number>(cellsN).fill(-1);
  const placedSlot = new Array<number>(games.length).fill(-1);
  const teamLast = new Array<number>(T).fill(-10);
  const teamHalls = new Array<number>(T).fill(0);
  const teamHallCount = Array.from({ length: T }, () => new Array<number>(H).fill(0));
  const teamRemaining = new Array<number>(T).fill(0);
  for (let i = 0; i < games.length; i++) { teamRemaining[gh[i]]++; teamRemaining[ga[i]]++; }
  const teamComp = new Array<number>(T).fill(0);
  for (let i = 0; i < games.length; i++) { teamComp[gh[i]] = games[i].compIdx; teamComp[ga[i]] = games[i].compIdx; }
  const compRemaining = new Array<number>(inp.compCount).fill(0);
  for (const g of games) compRemaining[g.compIdx]++;
  // Gruppen: Größe, offene Spiele, letztes Zeitfenster (für Gruppen ≤ 3 Teams teilen sich je zwei Spiele ein Team)
  const groupIds = [...new Set(games.map((g) => g.groupId))];
  const gIdx = games.map((g) => groupIds.indexOf(g.groupId));
  const groupSize = groupIds.map((id) => new Set(games.filter((g) => g.groupId === id).flatMap((g) => [g.home, g.away])).size);
  const groupComp = groupIds.map((id) => games.find((g) => g.groupId === id)!.compIdx);
  const groupRemaining = groupIds.map((id) => games.filter((g) => g.groupId === id).length);
  const groupLast = groupIds.map(() => -10);
  const fullHalls = (1 << H) - 1;
  const rnd = mulberry32(seed);
  const jitter = games.map(() => rnd());
  let empties = cellsN - games.length;
  let nodes = 0;
  let best: SearchResult | null = null;
  let bestCost = bestCostLimit;
  let aborted = false;

  // Wie viele Spiele kann ein Team in den Zeitfenstern [from, to] noch spielen?
  const capacity = (from: number, to: number) => {
    const L = to - from + 1;
    if (L <= 0) return 0;
    return rules.noBackToBack ? Math.ceil(L / 2) : L;
  };

  const feasible = (cell: number): boolean => {
    const s = Math.floor(cell / H);
    // Wettbewerb: genug Zellen bis zur Deadline?
    for (let c = 0; c < inp.compCount; c++) {
      if (!compRemaining[c]) continue;
      const dl = inp.deadline[c];
      const cellsLeft = Math.max(0, (dl + 1) * H - cell);
      if (compRemaining[c] > cellsLeft) return false;
    }
    for (let t = 0; t < T; t++) {
      const r = teamRemaining[t];
      if (rules.everyHall && H > 1 && popcount(fullHalls & ~teamHalls[t]) > r) return false;
      if (!r) continue;
      const dl = inp.deadline[teamComp[t]];
      // frühestes mögliches nächstes Zeitfenster für das Team
      // teamLast[t] === s heißt: Team spielt schon in diesem Zeitfenster
      let from = teamLast[t] >= s ? s + 1 : s;
      if (rules.noBackToBack && teamLast[t] >= s - 1) from = Math.max(from, teamLast[t] + 2);
      if (capacity(from, dl) < r) return false;
    }
    for (let k = 0; k < groupIds.length; k++) {
      const r = groupRemaining[k];
      if (!r) continue;
      const dl = inp.deadline[groupComp[k]];
      const perSlot = Math.floor(groupSize[k] / 2);
      let from = s;
      if (groupSize[k] <= 3) {
        // in einer 3er-Gruppe teilen sich je zwei Spiele ein Team → höchstens ein Spiel pro Zeitfenster
        from = groupLast[k] >= s ? s + 1 : s;
        if (rules.noBackToBack && groupLast[k] >= s - 1) from = Math.max(from, groupLast[k] + 2);
      }
      if (perSlot * capacity(from, dl) < r) return false;
    }
    return true;
  };

  const teamSlack = (t: number, s: number): number => {
    const dl = inp.deadline[teamComp[t]];
    let from = s + 1;
    if (rules.noBackToBack) from = s + 2;
    return capacity(from, dl) - (teamRemaining[t] - 1);
  };

  const rec = (cell: number, cost: number): void => {
    if (aborted) return;
    if (++nodes > nodeBudget || (nodes % 2048 === 0 && Date.now() > deadlineAt)) { aborted = true; return; }
    if (cost >= bestCost) return;
    if (cell === cellsN) {
      // Hallenbalance als kleine Zusatzkosten
      let extra = 0;
      for (let t = 0; t < T; t++) {
        const counts = teamHallCount[t];
        extra += Math.max(...counts) - Math.min(...counts) > 1 ? 1 : 0;
      }
      if (cost + extra < bestCost) {
        bestCost = cost + extra;
        best = { cells: [...cells], cost: bestCost };
      }
      return;
    }
    const s = Math.floor(cell / H);
    const h = cell % H;
    const prevCellGame = s > 0 ? cells[cell - H] : -1;

    // Kandidaten sammeln
    const cand: { i: number; score: number; c: number }[] = [];
    for (let i = 0; i < games.length; i++) {
      if (placedSlot[i] !== -1) continue;
      const g = games[i];
      if (s > inp.deadline[g.compIdx]) continue;
      const a = gh[i], b = ga[i];
      if (teamLast[a] === s || teamLast[b] === s) continue;
      if (rules.noBackToBack && (teamLast[a] === s - 1 || teamLast[b] === s - 1)) continue;
      if (g.firstLeg >= 0 && (placedSlot[g.firstLeg] === -1 || placedSlot[g.firstLeg] >= s)) continue;
      let c = 0;
      if (rules.alternateCompetitions && inp.compCount > 1 && prevCellGame >= 0 && games[prevCellGame].compIdx === g.compIdx) c += 10;
      // Heuristik: Teams mit vielen offenen Spielen und fehlenden Hallen zuerst, Wettbewerb mit knapper Deadline zuerst
      let score = -6 * Math.min(teamSlack(a, s), teamSlack(b, s)) + teamRemaining[a] + teamRemaining[b];
      if (groupSize[gIdx[i]] <= 3) score += 3;
      if (!(teamHalls[a] & (1 << h))) score += 2;
      if (!(teamHalls[b] & (1 << h))) score += 2;
      score -= inp.deadline[g.compIdx] * 0.05;
      score -= c;
      score += jitter[i] * 0.5;
      cand.push({ i, score, c });
    }
    cand.sort((x, y) => y.score - x.score);

    for (const { i, c } of cand) {
      const a = gh[i], b = ga[i];
      const la = teamLast[a], lb = teamLast[b];
      const ha = teamHalls[a], hb = teamHalls[b];
      cells[cell] = i; placedSlot[i] = s;
      teamLast[a] = s; teamLast[b] = s;
      teamHalls[a] |= 1 << h; teamHalls[b] |= 1 << h;
      teamHallCount[a][h]++; teamHallCount[b][h]++;
      teamRemaining[a]--; teamRemaining[b]--;
      compRemaining[games[i].compIdx]--;
      const gk = gIdx[i]; const gl = groupLast[gk];
      groupRemaining[gk]--; groupLast[gk] = s;
      if (feasible(cell + 1)) rec(cell + 1, cost + c);
      compRemaining[games[i].compIdx]++;
      groupRemaining[gk]++; groupLast[gk] = gl;
      teamRemaining[a]++; teamRemaining[b]++;
      teamHallCount[a][h]--; teamHallCount[b][h]--;
      teamHalls[a] = ha; teamHalls[b] = hb;
      teamLast[a] = la; teamLast[b] = lb;
      cells[cell] = -1; placedSlot[i] = -1;
      if (aborted) return;
    }
    // Zelle leer lassen
    if (empties > 0) {
      empties--;
      // Abwechslung: eine leere Zelle bricht keine Folge
      if (feasible(cell + 1)) rec(cell + 1, cost);
      empties++;
    }
  };
  rec(0, 0);
  return { result: best, nodes, exhausted: !aborted };
}

// ---------------------------------------------------------------------------

export function generateSchedule(def: TournamentDef, opts: GenerateOptions = {}): GenerateResult {
  const t0 = Date.now();
  const nodeLimit = opts.nodeLimit ?? 3_000_000;
  const timeLimit = opts.timeLimitMs ?? 4000;
  const problems = precheck(def);
  const empty = (extra: Problem[] = []): GenerateResult => ({
    ok: false, matches: [], groupSlots: 0, violations: [], problems: [...problems, ...extra], cost: 0, ceremony: null, stats: { nodes: 0, ms: Date.now() - t0 },
  });
  if (problems.length) return empty();

  const H = def.halls.length;
  const compIndex = new Map(def.competitions.map((c, i) => [c.id, i]));
  const pairings = def.groups.flatMap((g) => groupPairings(g));
  const games: SearchGame[] = [];
  for (const p of pairings) {
    const idx = games.length;
    let firstLeg = -1;
    if (p.leg === 2) firstLeg = games.findIndex((x) => x.groupId === p.groupId && x.leg === 1 && x.home === p.away && x.away === p.home);
    games.push({ ...p, idx, compIdx: compIndex.get(p.competitionId)!, firstLeg });
  }
  const teams = def.teams.filter((t) => games.some((g) => g.home === t.id || g.away === t.id)).map((t) => t.id);
  const limit = maxSlots(def.time);
  const minG = Math.ceil(games.length / Math.max(1, H));
  let nodesTotal = 0;
  let lastReason: Problem | null = null;

  for (let G = minG; G <= limit; G++) {
    let ko: ReturnType<typeof layoutKo>;
    try {
      ko = layoutKo(def, G);
    } catch (e) {
      return empty([{ message: (e as Error).message }]);
    }
    const lastKo = Math.max(-1, ...ko.placed.map((p) => p.slot));
    if (lastKo >= limit) {
      lastReason = {
        message: `Mit ${G} Vorrunden-Zeitfenstern endet die Endrunde erst nach dem spätesten Ende.`,
        suggestion: 'Setze das späteste Ende später oder verkürze Spielzeit/Pause.',
        fix: { type: 'ende_spaeter', minutes: (lastKo - limit + 1) * (def.time.matchMinutes + def.time.breakMinutes) },
      };
      break;
    }
    const deadline = def.competitions.map((c) => {
      const first = ko.firstKoSlot.get(c.id);
      if (first == null) return G - 1;
      return Math.min(G - 1, first - 1 - (def.rules.bufferBeforeKo ? 1 : 0));
    });
    const input: SearchInput = { games, teams, H, G, deadline, rules: def.rules, compCount: def.competitions.length };

    // Neustarts mit wachsendem Budget und unterschiedlicher (deterministischer) Reihenfolge
    let best: SearchResult | null = null;
    let budget = 20_000;
    for (let attempt = 0; attempt < 30; attempt++) {
      const remainingNodes = nodeLimit - nodesTotal;
      if (remainingNodes <= 0 || Date.now() - t0 > timeLimit) break;
      const r = search(input, Math.min(budget, remainingNodes), t0 + timeLimit, attempt + 1, best ? best.cost : Infinity);
      nodesTotal += r.nodes;
      if (r.result && (!best || r.result.cost < best.cost)) best = r.result;
      if (best && best.cost === 0) break;
      if (r.exhausted && best) break; // vollständig durchsucht: optimal
      if (r.exhausted && !best) break; // vollständig durchsucht: unmöglich mit diesem G
      budget = Math.floor(budget * 1.6);
    }
    if (!best) continue;

    const matches: Match[] = [];
    let n = 1;
    for (let cell = 0; cell < best.cells.length; cell++) {
      const gi = best.cells[cell];
      if (gi < 0) continue;
      const g = games[gi];
      const slot = Math.floor(cell / H);
      matches.push(baseMatch(`m${n++}`, g.competitionId, 'gruppe', slot, def.halls[cell % H].id, slotStart(def.time, slot), {
        groupId: g.groupId, leg: g.leg, homeTeamId: g.home, awayTeamId: g.away,
      }));
    }
    for (const k of ko.placed.sort((a, b) => a.slot - b.slot || a.hallIndex - b.hallIndex)) {
      matches.push(baseMatch(`m${n++}`, k.competitionId, 'ko', k.slot, def.halls[k.hallIndex].id, slotStart(def.time, k.slot), {
        koLabel: k.koLabel, homeSrc: k.homeSrc, awaySrc: k.awaySrc,
      }));
    }
    const violations = validatePlan(matches, def);
    const lastSlot = Math.max(...matches.map((m) => m.slot));
    return {
      ok: hardViolations(violations).length === 0,
      matches,
      groupSlots: G,
      violations,
      problems: [],
      cost: best.cost,
      ceremony: slotStart(def.time, lastSlot + 1),
      stats: { nodes: nodesTotal, ms: Date.now() - t0 },
    };
  }

  // Kein Plan gefunden: herausfinden, welche harte Regel schuld ist
  const extra: Problem[] = [];
  if (lastReason) extra.push(lastReason);
  if (!opts.timeLimitMs || opts.timeLimitMs > 500) {
    const ruleNames: Record<string, string> = {
      everyHall: 'Jedes Team in jeder Halle',
      noBackToBack: 'Keine zwei Spiele direkt hintereinander',
      bufferBeforeKo: 'Freies Zeitfenster vor der Endrunde',
    };
    for (const rule of ['bufferBeforeKo', 'noBackToBack', 'everyHall'] as const) {
      if (!def.rules[rule]) continue;
      const relaxed = generateSchedule({ ...def, rules: { ...def.rules, [rule]: false } }, { nodeLimit: 300_000, timeLimitMs: 500 });
      if (relaxed.ok) {
        extra.push({
          message: `Mit allen Regeln passt der Plan nicht bis ${fmt(def.time.latestEnd)}. Ohne die Regel „${ruleNames[rule]}“ ginge es.`,
          suggestion: `Regel „${ruleNames[rule]}“ ausschalten oder das späteste Ende nach hinten schieben.`,
          fix: { type: 'regel_aus', rule },
        });
        break;
      }
    }
  }
  if (!extra.length) extra.push({ message: 'Es wurde kein Spielplan gefunden, der alle harten Regeln erfüllt.', suggestion: 'Späteres Ende, kürzere Spielzeit oder eine Regel lockern.' });
  return { ...empty(extra), stats: { nodes: nodesTotal, ms: Date.now() - t0 } };
}

function fmt(min: number) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function baseMatch(id: string, competitionId: Id, phase: 'gruppe' | 'ko', slot: number, hallId: Id, kickoff: number, extra: Partial<Match>): Match {
  return {
    id, competitionId, phase, slot, hallId, kickoff,
    groupId: null, koLabel: null, leg: null, homeTeamId: null, awayTeamId: null, homeSrc: null, awaySrc: null,
    status: 'geplant', homeGoals: 0, awayGoals: 0, penHome: null, penAway: null,
    ...extra,
  };
}

/** Tauscht zwei Zellen (Zeitfenster + Halle) und passt den Anstoß an. Leere Zelle: nur Verschieben. */
export function swapCells<M extends Pick<Match, 'id' | 'slot' | 'hallId' | 'kickoff'>>(
  matches: M[],
  a: { slot: number; hallId: Id },
  b: { slot: number; hallId: Id },
  slotToKickoff: (slot: number) => number,
): M[] {
  return matches.map((m) => {
    if (m.slot === a.slot && m.hallId === a.hallId) return { ...m, slot: b.slot, hallId: b.hallId, kickoff: slotToKickoff(b.slot) };
    if (m.slot === b.slot && m.hallId === b.hallId) return { ...m, slot: a.slot, hallId: a.hallId, kickoff: slotToKickoff(a.slot) };
    return m;
  });
}
