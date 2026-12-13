// Gemeinsame Anzeige-Bausteine für Turnierleitung, Live, Beamer und Druck.
import type { Match } from '../core/types.ts';
import { compOf, formatTime, hallName, matchLabel, scoreText, teamName, type StateLike } from './lib/format.ts';
import { useEffect, useState } from 'preact/hooks';
import { get } from './lib/api.ts';
import { Icon, Odometer } from './ui.tsx';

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

function koWinnerSide(m: LiveMatch): 'home' | 'away' | null {
  if (m.status !== 'beendet' || m.needsPenalties) return null;
  if (m.homeGoals !== m.awayGoals) return m.homeGoals > m.awayGoals ? 'home' : 'away';
  if (m.penHome == null || m.penAway == null || m.penHome === m.penAway) return null;
  return m.penHome > m.penAway ? 'home' : 'away';
}

function TreeMatch({ s, m, final }: { s: PublicState; m?: LiveMatch; final?: boolean }) {
  if (!m) return <div class="tree-match empty" />;
  const w = koWinnerSide(m);
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.homeTeamId : m.awayTeamId;
    const src = side === 'home' ? m.homeSrc : m.awaySrc;
    const goals = side === 'home' ? m.homeGoals : m.awayGoals;
    const pen = side === 'home' ? m.penHome : m.penAway;
    const cls = w == null ? '' : w === side ? ' win' : ' lose';
    return (
      <div class={`tm-team${cls}${id ? '' : ' open'}`}>
        <span class="tm-name">{teamName(s, id, src)}</span>
        {m.status !== 'geplant' && <span class="tm-score num">{goals}{pen != null && <small> ({pen})</small>}</span>}
      </div>
    );
  };
  return (
    <div class={`tree-match${m.status === 'laeuft' ? ' live' : ''}${final ? ' final' : ''}`} data-testid={`tree-${m.koLabel}`}>
      <div class="tm-label">
        <span>{final ? 'Finale' : matchLabel(s, m)}</span>
        <span>{m.status === 'laeuft' ? <b class="tm-live">läuft</b> : m.status === 'beendet' ? (m.penHome != null ? 'n. N.' : 'Ende') : `${formatTime(m.kickoff)} · ${hallName(s, m.hallId)}`}</span>
      </div>
      {row('home')}
      {row('away')}
    </div>
  );
}

/** Turnierbaum: erste Runde außen, Finale in der Mitte, Platzierungsspiele darunter. */
export function Bracket({ s, compId, title = true }: { s: PublicState; compId: string; title?: boolean }) {
  const ko = s.matches.filter((m) => m.competitionId === compId && m.phase === 'ko');
  if (!ko.length) return null;
  const by = (l: string) => ko.find((m) => m.koLabel === l);
  const hasVF = ko.some((m) => m.koLabel?.startsWith('VF'));
  const final = by('F');
  const champ = final && koWinnerSide(final);
  const champId = champ ? (champ === 'home' ? final!.homeTeamId : final!.awayTeamId) : null;
  // Spalten von außen nach innen, je Seite
  const left: (LiveMatch | undefined)[][] = hasVF ? [[by('VF1'), by('VF2')], [by('HF1')]] : [[by('HF1')]];
  const right: (LiveMatch | undefined)[][] = hasVF ? [[by('VF3'), by('VF4')], [by('HF2')]] : [[by('HF2')]];
  // d = Abstand zum Finale (für die Handy-Ansicht: äußere Runde zuerst)
  const col = (ms: (LiveMatch | undefined)[], key: string, d: number) => <div class={`tree-col d${d}`} key={key}>{ms.map((m, i) => <TreeMatch key={i} s={s} m={m} />)}</div>;
  const conn = (pair: boolean, side: 'l' | 'r', key: string) => <div class={`tree-conn ${side}${pair ? ' pair' : ''}`} key={key}><span /></div>;
  const leftCols = left.flatMap((ms, i) => [col(ms, `l${i}`, left.length - i), conn(ms.length === 2, 'l', `lc${i}`)]);
  const rightCols = right.slice().reverse().flatMap((ms, i, arr) => [conn(arr[i].length === 2, 'r', `rc${i}`), col(ms, `r${i}`, i + 1)]);
  const places = ['P3', 'P5'].map(by).filter(Boolean) as LiveMatch[];
  return (
    <div style={compStyle(s, compId)} class="tree-wrap">
      {title && <div class="headline section-title"><span class="dot" style={{ marginRight: '8px' }} />{compOf(s, compId).name} · Endrunde</div>}
      <div class="tree-scroll">
        <div class={`tree${hasVF ? ' vf' : ''}`}>
          {leftCols}
          <div class="tree-col center">
            <div class="tree-final">
              <div class={`tree-trophy${champId ? ' champ' : ''}`}><Icon name="trophy" size={20} />{champId ? <b>{teamName(s, champId)}</b> : <span>Finale</span>}</div>
              <TreeMatch s={s} m={final} final />
            </div>
          </div>
          {rightCols}
        </div>
      </div>
      {places.length > 0 && (
        <div class="tree-places">
          {places.map((m) => <TreeMatch key={m.id} s={s} m={m} />)}
        </div>
      )}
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
