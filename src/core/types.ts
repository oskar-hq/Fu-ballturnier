// Gemeinsame Typen der Turnierlogik. Dieses Modul kennt weder Datenbank noch HTTP.

export type Id = string;

export type GroupMode = 'einfach' | 'hin_rueck';
export type MatchStatus = 'geplant' | 'laeuft' | 'beendet';
export type Phase = 'gruppe' | 'ko';

export interface Team {
  id: Id;
  competitionId: Id;
  name: string;
}

export interface Group {
  id: Id;
  competitionId: Id;
  /** Kurzname, z. B. „A“. Wird in Quellen wie „A1“ verwendet. */
  name: string;
  mode: GroupMode;
  teamIds: Id[];
}

export interface KoConfig {
  /** Wie viele Teams pro Gruppe weiterkommen (1, 2 oder 4). */
  advancePerGroup: number;
  /** Halbfinals über Kreuz (A1–B2, B1–A2). */
  crossover: boolean;
  thirdPlace: boolean;
  /** Spiel um Platz 5 (Gruppendritte gegeneinander), optional. */
  fifthPlace: boolean;
}

export interface Competition {
  id: Id;
  name: string;
  color: string;
  ko: KoConfig;
}

export interface Hall {
  id: Id;
  name: string;
  /** Halle für Finals (und Halbfinals, falls nur eine Halle frei). */
  isFinalHall: boolean;
}

export interface Match {
  id: Id;
  competitionId: Id;
  phase: Phase;
  groupId: Id | null;
  /** Nur K.-o.: HF1, HF2, VF1…, P3, P5, F */
  koLabel: string | null;
  /** 1 = Hinspiel, 2 = Rückspiel (nur bei Hin- und Rückspiel) */
  leg: number | null;
  homeTeamId: Id | null;
  awayTeamId: Id | null;
  /** Quelle für K.-o.-Spiele: „A1“, „B2“, „S:HF1“ (Sieger), „V:HF1“ (Verlierer) */
  homeSrc: string | null;
  awaySrc: string | null;
  slot: number;
  hallId: Id;
  /** Anstoß in Minuten seit Mitternacht (inkl. Verschiebungen) */
  kickoff: number;
  status: MatchStatus;
  homeGoals: number;
  awayGoals: number;
  penHome: number | null;
  penAway: number | null;
}

/** Losentscheid: festgelegte Reihenfolge einer Teilmenge von Teams in einer Gruppe. */
export interface Lot {
  groupId: Id;
  order: Id[];
}

export interface Rules {
  /** Hart: jedes Team spielt mindestens einmal in jeder Halle */
  everyHall: boolean;
  /** Hart: kein Team in zwei direkt aufeinanderfolgenden Zeitfenstern */
  noBackToBack: boolean;
  /** Weich: Wettbewerbe wechseln sich in den Hallen ab */
  alternateCompetitions: boolean;
  /** Zwischen letztem Gruppenspiel und erstem K.-o.-Spiel eines Wettbewerbs ein freies Zeitfenster */
  bufferBeforeKo: boolean;
}

export interface TimeSettings {
  /** Minuten seit Mitternacht, z. B. 510 = 08:30 */
  start: number;
  matchMinutes: number;
  breakMinutes: number;
  /** Spätestes Ende in Minuten seit Mitternacht */
  latestEnd: number;
}

export interface TournamentDef {
  competitions: Competition[];
  groups: Group[];
  teams: Team[];
  halls: Hall[];
  rules: Rules;
  time: TimeSettings;
}

export const DEFAULT_RULES: Rules = {
  everyHall: true,
  noBackToBack: true,
  alternateCompetitions: true,
  bufferBeforeKo: true,
};
