// Gemeinsame Anzeige-Bausteine für Turnierleitung, Live, Beamer und Druck.
import type { Match } from '../core/types.ts';
import { compOf, formatTime, hallName, matchLabel, scoreText, teamName, type StateLike } from './lib/format.ts';
import { useEffect, useState } from 'preact/hooks';
import { get } from './lib/api.ts';
import { Odometer } from './ui.tsx';

export type LiveMatch = Match & { version: number; needsPenalties?: boolean };

export interface PublicState extends StateLike {
  tournament: { slug: string; name: string; date: string | null; venue: string | null; status: string; ceremony: number | null };
  time: { start: number; matchMinutes: number; breakMinutes: number; latestEnd: number };
  halls: { id: string; name: string; isFinalHall: boolean }[];
  groups: { id: string; name: string; competitionId: string; mode: string; teamIds: string[] }[];
  competitions: { id: string; name: string; color: string; ko: any }[];
  matches: LiveMatch[];
  standings: { groupId: string; complete: boolean; rows: any[]; openLots: any[] }[];
  rankings: Record<string, { place: number; teamId: string | null; via: string }[]>;
  openLots: { groupId: string; teamIds: string[]; ranks: number[] }[];
  conflicts: { matchId: string; message: string }[];
  version: number;
}

/** Aktuelles und nächstes Spiel je Halle */
export function hallFocus(s: PublicState, hallId: string): { current: LiveMatch | null; next: LiveMatch | null; upcoming: LiveMatch[] } {
  const inHall = s.matches.filter((m) => m.hallId === hallId).sort((a, b) => a.kickoff - b.kickoff || a.slot - b.slot);
  const live = inHall.find((m) => m.status === 'laeuft');
  const open = inHall.filter((m) => m.status === 'geplant');
  const current = live ?? open[0] ?? null;
  const rest = open.filter((m) => m.id !== current?.id);
  return { current, next: rest[0] ?? null, upcoming: rest };
}

export function compStyle(s: StateLike, compId: string) {
  return { '--comp': compOf(s, compId).color } as Record<string, string>;
}

export function MatchMeta({ s, m, showHall = true }: { s: PublicState; m: LiveMatch; showHall?: boolean }) {
  const comp = compOf(s, m.competitionId);
  return (
    <div class="comp-eyebrow" style={compStyle(s, m.competitionId)}>
      <span class="dot" />
      <span>{comp.name} · {matchLabel(s, m)}</span>
      <span class="secondary" style={{ fontWeight: 600 }}>{formatTime(m.kickoff)}{showHall ? ` · ${hallName(s, m.hallId)}` : ''}</span>
    </div>
  );
}

export function StatusPill({ m }: { m: LiveMatch }) {
  if (m.status === 'laeuft') return <span class="status-pill live">läuft</span>;
  if (m.status === 'beendet') return <span class="status-pill">beendet</span>;
  return <span class="status-pill">{formatTime(m.kickoff)}</span>;
}

/** Spiel als Zeile (Spielplan) */
export function MatchRow({ s, m, onClick, showHall = true }: { s: PublicState; m: LiveMatch; onClick?: () => void; showHall?: boolean }) {
  const comp = compOf(s, m.competitionId);
  const Tag = onClick ? 'button' : 'div';
  const won = (side: 'h' | 'a') => {
    if (m.status !== 'beendet') return '';
    const h = m.homeGoals + (m.penHome ?? 0) / 100;
    const a = m.awayGoals + (m.penAway ?? 0) / 100;
    return (side === 'h' ? h > a : a > h) ? 'win' : '';
  };
  return (
    <Tag class={`mrow${m.status === 'beendet' ? ' done' : ''}${onClick ? ' pressable' : ''}`} onClick={onClick} style={compStyle(s, m.competitionId)}>
      <span class="time">{formatTime(m.kickoff)}</span>
      <span class="teams">
        <span class="caption" style={{ color: comp.color, fontWeight: 700, display: 'block' }}>
          {comp.name} · {matchLabel(s, m)}{showHall ? ` · ${hallName(s, m.hallId)}` : ''}
        </span>
        <span style={{ display: 'block', fontWeight: won('h') ? 800 : 600 }} class={m.homeTeamId ? '' : 'src'}>{teamName(s, m.homeTeamId, m.homeSrc)}</span>
        <span style={{ display: 'block', fontWeight: won('a') ? 800 : 600 }} class={m.awayTeamId ? '' : 'src'}>{teamName(s, m.awayTeamId, m.awaySrc)}</span>
      </span>
      <span class="score">
        {m.status === 'laeuft' ? <span class="status-pill live" style={{ marginBottom: '4px' }}>{m.homeGoals}:{m.awayGoals}</span> : scoreText(m)}
      </span>
    </Tag>
  );
}

/** Großes Spiel (Live-Ansicht: läuft gerade) */
export function BigMatch({ s, m }: { s: PublicState; m: LiveMatch }) {
  return (
    <div class={`match-card${m.status === 'laeuft' ? ' live' : ''}`}>
      <div class="spread"><MatchMeta s={s} m={m} /><StatusPill m={m} /></div>
      <div class="team-line" style={{ marginTop: '8px' }}>
        <span class="name">{teamName(s, m.homeTeamId, m.homeSrc)}</span>
        <span class="goals"><Odometer value={m.status === 'geplant' ? '–' : m.homeGoals} /></span>
      </div>
      <div class="team-line">
        <span class="name">{teamName(s, m.awayTeamId, m.awaySrc)}</span>
        <span class="goals"><Odometer value={m.status === 'geplant' ? '–' : m.awayGoals} /></span>
      </div>
      {m.penHome != null && <div class="subhead">{m.penHome}:{m.penAway} nach Neunmeterschießen</div>}
    </div>
  );
}

export function StandingsTable({ s, groupId, compact }: { s: PublicState; groupId: string; compact?: boolean }) {
  const st = s.standings.find((x) => x.groupId === groupId);
  const g = s.groups.find((x) => x.id === groupId)!;
  const comp = s.competitions.find((c) => c.id === g.competitionId)!;
  if (!st) return null;
  const adv = comp.ko?.advancePerGroup ?? 2;
  return (
    <div style={compStyle(s, g.competitionId)}>
      <div class="spread" style={{ marginBottom: '4px' }}>
        <span class="headline"><span class="dot" style={{ marginRight: '8px' }} />{comp.name} · Gruppe {g.name}</span>
        <span class="caption">{st.complete ? 'abgeschlossen' : g.mode === 'hin_rueck' ? 'Hin & Rück' : ''}</span>
      </div>
      <table class="table">
        <thead>
          <tr><th>#</th><th>Team</th>{!compact && <th>Sp</th>}{!compact && <th>S-U-N</th>}<th>Tore</th><th>Diff</th><th>Pkt</th></tr>
        </thead>
        <tbody>
          {st.rows.map((r) => (
            <tr key={r.teamId} class={`${r.rank <= adv ? 'qualified' : 'out'}${r.tied && st.complete ? ' tied' : ''}`}>
              <td>{r.rank}{r.byLot ? '*' : ''}</td>
              <td>{teamName(s, r.teamId)}</td>
              {!compact && <td>{r.played}</td>}
              {!compact && <td>{r.won}-{r.drawn}-{r.lost}</td>}
              <td>{r.goalsFor}:{r.goalsAgainst}</td>
              <td>{r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff}</td>
              <td>{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {st.rows.some((r) => r.byLot) && <p class="caption">* per Los entschieden</p>}
      {st.complete && st.openLots.length > 0 && <p class="caption" style={{ color: 'var(--accent)' }}>Gleichstand – Losentscheid steht aus.</p>}
    </div>
  );
}

function BracketMatch({ s, m }: { s: PublicState; m?: LiveMatch }) {
  if (!m) return null;
  const done = m.status === 'beendet';
  const hWin = done && (m.homeGoals > m.awayGoals || (m.homeGoals === m.awayGoals && (m.penHome ?? 0) > (m.penAway ?? 0)));
  const aWin = done && !hWin && !(m.needsPenalties);
  const side = (id: string | null, src: string | null, goals: number, pen: number | null, win: boolean, lose: boolean) => (
    <div class={`bm-team${win ? ' win' : lose ? ' lose' : ''}`}>
      <span class={id ? '' : 'secondary'}>{teamName(s, id, src)}</span>
      <span class="num">{m.status === 'geplant' ? '' : `${goals}${pen != null ? ` (${pen})` : ''}`}</span>
    </div>
  );
  return (
    <div class="bracket-match" style={m.status === 'laeuft' ? { boxShadow: '0 0 0 2px var(--accent)' } : undefined}>
      <div class="bm-label">{matchLabel(s, m)} · {formatTime(m.kickoff)}{m.status === 'laeuft' ? ' · läuft' : ''}</div>
      {side(m.homeTeamId, m.homeSrc, m.homeGoals, m.penHome, hWin, aWin)}
      {side(m.awayTeamId, m.awaySrc, m.awayGoals, m.penAway, aWin, hWin)}
    </div>
  );
}

export function Bracket({ s, compId }: { s: PublicState; compId: string }) {
  const ko = s.matches.filter((m) => m.competitionId === compId && m.phase === 'ko');
  if (!ko.length) return null;
  const by = (l: string) => ko.find((m) => m.koLabel === l);
  const first = ko.filter((m) => /^(VF|HF)/.test(m.koLabel ?? '')).sort((a, b) => (a.koLabel! < b.koLabel! ? -1 : 1));
  return (
    <div style={compStyle(s, compId)}>
      <div class="headline section-title"><span class="dot" style={{ marginRight: '8px' }} />{compOf(s, compId).name} · Endrunde</div>
      <div class="bracket">
        <div class="bracket-col">{first.map((m) => <BracketMatch key={m.id} s={s} m={m} />)}</div>
        <div class="bracket-col">
          <BracketMatch s={s} m={by('F')} />
          <BracketMatch s={s} m={by('P3')} />
          <BracketMatch s={s} m={by('P5')} />
        </div>
      </div>
    </div>
  );
}

export function Ranking({ s, compId, limit }: { s: PublicState; compId: string; limit?: number }) {
  const r = (s.rankings[compId] ?? []).slice(0, limit);
  if (!r.length) return null;
  return (
    <div style={compStyle(s, compId)}>
      <div class="headline section-title"><span class="dot" style={{ marginRight: '8px' }} />{compOf(s, compId).name} · Endstand</div>
      {r.map((p, i) => (
        <div class="kv" key={i}>
          <span class="num" style={{ color: 'var(--text-primary)', fontWeight: 800, width: '40px' }}>{p.place}.</span>
          <span class="grow" style={{ textAlign: 'left', fontWeight: p.place <= 3 ? 800 : 600 }}>{p.teamId ? teamName(s, p.teamId) : <span class="secondary">offen</span>}</span>
          <span class="caption">{p.via}</span>
        </div>
      ))}
    </div>
  );
}

export function rankingComplete(s: PublicState, compId: string) {
  const r = s.rankings[compId] ?? [];
  return r.length > 0 && r.filter((p) => p.place <= 3).every((p) => p.teamId);
}

/** Darf der angemeldete Nutzer dieses Turnier leiten (Besitzer oder Helfer)? Für Zuschauer ohne Login: false. */
export function useCanManage(slug: string): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => { get(`/api/t/${slug}`).then(() => setOk(true)).catch(() => setOk(false)); }, [slug]);
  return ok;
}

/** Zurück zur Turnierleitung – nur sichtbar für Besitzer und Helfer. */
export function BackToAdmin({ slug, show }: { slug: string; show: boolean }) {
  if (!show) return null;
  return <a class="text-btn no-print back-link" href={`/t/${slug}/admin`} data-testid="back-to-admin">← Turnierleitung</a>;
}
