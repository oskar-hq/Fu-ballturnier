// Öffentliche Ansichten ohne Login: /live (Handy), /beamer (Vollbild), /druck (Papier-Backup).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { get } from '../lib/api.ts';
import { compOf, formatDate, formatTime, hallName, matchLabel, teamName } from '../lib/format.ts';
import { useLiveState, useNow } from '../lib/live.ts';
import { navigate } from '../lib/router.ts';
import { BigMatch, Bracket, hallFocus, MatchRow, Ranking, rankingComplete, StandingsTable, type LiveMatch, type PublicState } from '../components.tsx';
import { ErrorPage, Icon, Loading, useTitle } from '../ui.tsx';

/** /live und /beamer ohne Turnier → hervorgehobenes Turnier */
export function FeaturedRedirect({ view }: { view: 'live' | 'beamer' }) {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    get('/api/featured').then((r) => (r.slug ? navigate(`/t/${r.slug}/${view}`, true) : setMsg('Gerade läuft kein Turnier.')));
  }, []);
  return msg ? <ErrorPage message={msg} /> : <Loading />;
}

// ---------------------------------------------------------------- /live
export function LivePage({ slug }: { slug: string }) {
  const { state, connected, error } = useLiveState<PublicState>(slug);
  const [filter, setFilter] = useState<string>(() => localStorage.getItem(`filter:${slug}`) ?? 'alle');
  const [tab, setTab] = useState<'jetzt' | 'tabellen' | 'endrunde' | 'plan'>('jetzt');
  useTitle(state ? state.tournament.name : 'Live');
  useEffect(() => { localStorage.setItem(`filter:${slug}`, filter); }, [filter]);
  if (error) return <ErrorPage message={error} />;
  if (!state) return <Loading />;

  const comps = state.competitions.filter((c) => filter === 'alle' || c.id === filter);
  const inFilter = (m: LiveMatch) => filter === 'alle' || m.competitionId === filter;
  const live = state.matches.filter((m) => m.status === 'laeuft' && inFilter(m));
  const next = state.matches.filter((m) => m.status === 'geplant' && inFilter(m)).sort((a, b) => a.kickoff - b.kickoff).slice(0, 4);
  const recent = state.matches.filter((m) => m.status === 'beendet' && inFilter(m)).sort((a, b) => b.kickoff - a.kickoff).slice(0, 4);
  const finished = state.tournament.status === 'beendet';

  return (
    <div class="page wide">
      <div class="spread">
        <span class="eyebrow">{[formatDate(state.tournament.date), state.tournament.venue].filter(Boolean).join(' · ') || 'Live'}</span>
        <span class={`sync${connected ? '' : ' offline'}`}>{connected ? 'live' : 'verbinde …'}</span>
      </div>
      <h1 class="title-l" style={{ marginTop: '8px' }}>{state.tournament.name}</h1>

      {state.competitions.length > 1 && (
        <div class="chips" style={{ marginTop: '24px' }} role="tablist" aria-label="Wettbewerb">
          <button class={`chip${filter === 'alle' ? ' active' : ''}`} onClick={() => setFilter('alle')}>Alle</button>
          {state.competitions.map((c) => (
            <button key={c.id} class={`chip${filter === c.id ? ' active' : ''}`} onClick={() => setFilter(c.id)} style={{ '--comp': c.color } as any}><span class="dot" />{c.name}</button>
          ))}
        </div>
      )}
      <div class="top-tabs headline nowrap-tabs" style={{ marginTop: '24px', fontSize: '17px' }} role="tablist">
        {(['jetzt', 'tabellen', 'endrunde', 'plan'] as const).map((t) => (
          <button key={t} class={tab === t ? 'active' : ''} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{{ jetzt: 'Jetzt', tabellen: 'Tabellen', endrunde: 'Endrunde', plan: 'Spielplan' }[t]}</button>
        ))}
      </div>

      <div key={tab + filter} class="step-enter">
        {tab === 'jetzt' && (
          <>
            {finished && <div class="section stack-lg cols-auto">{comps.map((c) => <Ranking key={c.id} s={state} compId={c.id} limit={4} />)}</div>}
            {!finished && (
              <section class="section">
                <h2 class="headline section-title">Läuft gerade</h2>
                {live.length ? <div class="stack cols-auto live-grid">{live.map((m) => <BigMatch key={m.id} s={state} m={m} />)}</div> : <p class="subhead">Gerade läuft kein Spiel.</p>}
              </section>
            )}
            <div class="cols-2">
            {next.length > 0 && (
              <section class="section">
                <h2 class="headline section-title">Als Nächstes</h2>
                {next.map((m) => <MatchRow key={m.id} s={state} m={m} />)}
              </section>
            )}
            {recent.length > 0 && (
              <section class="section">
                <h2 class="headline section-title">Zuletzt</h2>
                {recent.map((m) => <MatchRow key={m.id} s={state} m={m} />)}
              </section>
            )}
            </div>
            {state.tournament.ceremony != null && !finished && <p class="caption" style={{ marginTop: '40px' }}>Siegerehrung um <b>{formatTime(state.tournament.ceremony)}</b></p>}
          </>
        )}
        {tab === 'tabellen' && (
          <div class="section stack-lg cols-auto">{state.groups.filter((g) => comps.some((c) => c.id === g.competitionId)).map((g) => <StandingsTable key={g.id} s={state} groupId={g.id} />)}</div>
        )}
        {tab === 'endrunde' && (
          <div class="section stack-lg cols-auto">
            {comps.map((c) => (
              <div key={c.id} class="stack-lg">
                <Bracket s={state} compId={c.id} />
                {rankingComplete(state, c.id) && <Ranking s={state} compId={c.id} />}
              </div>
            ))}
          </div>
        )}
        {tab === 'plan' && (
          <div class="section grid-rows">{state.matches.filter(inFilter).sort((a, b) => a.kickoff - b.kickoff || a.hallId.localeCompare(b.hallId)).map((m) => <MatchRow key={m.id} s={state} m={m} />)}</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- /beamer
type View = { key: string; title: string; render: () => preact.JSX.Element };

export function BeamerPage({ slug }: { slug: string }) {
  const { state, connected, error } = useLiveState<PublicState>(slug);
  const now = useNow(1000);
  const [i, setI] = useState(0);
  useTitle(state ? `Beamer · ${state.tournament.name}` : 'Beamer');
  const intervalMs = Number(new URLSearchParams(location.search).get('sekunden') ?? 12) * 1000;

  const views: View[] = useMemo(() => {
    if (!state) return [];
    const v: View[] = [];
    const finished = state.tournament.status === 'beendet';
    if (finished) {
      for (const c of state.competitions) v.push({ key: `sieger-${c.id}`, title: `Siegerehrung · ${c.name}`, render: () => <Podium s={state} compId={c.id} /> });
      v.push({ key: 'endstand', title: 'Endstand', render: () => <div class="podium" style={{ gridTemplateColumns: `repeat(${state.competitions.length}, 1fr)`, alignItems: 'start' }}>{state.competitions.map((c) => <BeamerRanking key={c.id} s={state} compId={c.id} />)}</div> });
      return v;
    }
    for (const h of state.halls) {
      const f = hallFocus(state, h.id);
      if (f.current) v.push({ key: `halle-${h.id}`, title: `Jetzt: ${h.name}`, render: () => <BeamerHall s={state} hallId={h.id} /> });
    }
    for (const c of state.competitions) {
      const gs = state.groups.filter((g) => g.competitionId === c.id);
      v.push({ key: `tab-${c.id}`, title: `Tabellen · ${c.name}`, render: () => <div class="podium" style={{ gridTemplateColumns: `repeat(${Math.min(gs.length, 2)}, 1fr)`, alignItems: 'start', gap: '4vw' }}>{gs.map((g) => <StandingsTable key={g.id} s={state} groupId={g.id} compact />)}</div> });
    }
    if (state.matches.some((m) => m.phase === 'ko')) {
      v.push({ key: 'endrunde', title: 'Endrunde', render: () => <div class="podium" style={{ gridTemplateColumns: `repeat(${state.competitions.length}, 1fr)`, alignItems: 'start', gap: '4vw', fontSize: '1.6vw' }}>{state.competitions.map((c) => <Bracket key={c.id} s={state} compId={c.id} />)}</div> });
    }
    return v;
  }, [state]);

  useEffect(() => {
    if (views.length < 2) return;
    const t = setInterval(() => setI((x) => x + 1), intervalMs);
    return () => clearInterval(t);
  }, [views.length, intervalMs]);

  if (error) return <ErrorPage message={error} />;
  if (!state || !views.length) return <Loading />;
  const view = views[i % views.length];
  const clock = new Date(now).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());

  return (
    <div class="beamer" onDblClick={fullscreen}>
      <div class="beamer-head">
        <div>
          <div class="eyebrow" style={{ fontSize: '1.4vw', lineHeight: 1.2 }}>{state.tournament.name}</div>
          <div class="beamer-title">{view.title}</div>
        </div>
        <div class="row">
          {!connected && <span class="sync offline" style={{ fontSize: '1.2vw' }}>Verbindung …</span>}
          <span class="beamer-clock">{clock}</span>
          <button class="no-print secondary" onClick={fullscreen} aria-label="Vollbild" title="Vollbild (oder doppelklicken)"><Icon name="screen" size={22} /></button>
        </div>
      </div>
      <div class="beamer-body" key={view.key}>{view.render()}</div>
      <div class="beamer-dots">{views.map((v, k) => <span key={v.key} class={k === i % views.length ? 'on' : ''} />)}</div>
    </div>
  );
}

function BeamerHall({ s, hallId }: { s: PublicState; hallId: string }) {
  const { current, next } = hallFocus(s, hallId);
  if (!current) return null;
  const comp = compOf(s, current.competitionId);
  const score = current.status === 'geplant' ? `${formatTime(current.kickoff)}` : `${current.homeGoals}:${current.awayGoals}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', '--comp': comp.color } as any}>
      <div class="comp-eyebrow" style={{ fontSize: '1.8vw', lineHeight: 1.2 }}><span class="dot" style={{ width: '1.4vw', height: '1.4vw' }} />{comp.name} · {matchLabel(s, current)}{current.status === 'laeuft' && <span class="status-pill live" style={{ fontSize: '1.2vw', height: 'auto', padding: '0.3vw 0.8vw' }}>läuft</span>}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: '3vw', flex: 1 }}>
        <div class="huge-team" style={{ textAlign: 'right' }}>{teamName(s, current.homeTeamId, current.homeSrc)}</div>
        <div class="huge-score">{score}</div>
        <div class="huge-team">{teamName(s, current.awayTeamId, current.awaySrc)}</div>
      </div>
      {current.penHome != null && <div class="beamer-title" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>{current.penHome}:{current.penAway} n. N.</div>}
      {next && (
        <div style={{ fontSize: '2vw', fontWeight: 600, color: 'var(--text-secondary)' }}>
          Danach um {formatTime(next.kickoff)}: <span style={{ color: 'var(--text-primary)' }}>{teamName(s, next.homeTeamId, next.homeSrc)} – {teamName(s, next.awayTeamId, next.awaySrc)}</span> ({compOf(s, next.competitionId).name})
        </div>
      )}
    </div>
  );
}

function Podium({ s, compId }: { s: PublicState; compId: string }) {
  const r = s.rankings[compId] ?? [];
  const at = (p: number) => r.find((x) => x.place === p)?.teamId;
  const step = (p: number, h: string) => (
    <div class="step" style={{ height: h, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', paddingTop: '3vh', '--comp': compOf(s, compId).color, background: p === 1 ? 'var(--ink)' : undefined, color: p === 1 ? '#fff' : undefined } as any}>
      <div class="place">{p}.</div>
      <div class="who">{at(p) ? teamName(s, at(p)) : '–'}</div>
    </div>
  );
  return <div class="podium" style={{ height: '100%' }}>{step(2, '70%')}{step(1, '90%')}{step(3, '55%')}</div>;
}

function BeamerRanking({ s, compId }: { s: PublicState; compId: string }) {
  return <div style={{ fontSize: '2vw', lineHeight: 1.6 }}><Ranking s={s} compId={compId} /></div>;
}

// ---------------------------------------------------------------- /druck
export function PrintPage({ slug }: { slug: string }) {
  const [state, setState] = useState<PublicState | null>(null);
  const [error, setError] = useState('');
  const [blank, setBlank] = useState(true);
  useTitle(state ? `Druck · ${state.tournament.name}` : 'Druck');
  useEffect(() => { get(`/api/public/${slug}`).then(setState).catch((e) => setError(e.message)); }, [slug]);
  if (error) return <ErrorPage message={error} />;
  if (!state) return <Loading />;
  const byTime = state.matches.slice().sort((a, b) => a.kickoff - b.kickoff || a.hallId.localeCompare(b.hallId));
  const kickoffs = [...new Set(byTime.map((m) => m.kickoff))];
  const result = (m: LiveMatch) => (blank || m.status === 'geplant' ? <span class="score-box" /> : `${m.homeGoals}:${m.awayGoals}${m.penHome != null ? ` (${m.penHome}:${m.penAway} n. N.)` : ''}`);
  return (
    <div class="page wide">
      <div class="no-print spread" style={{ marginBottom: '32px' }}>
        <a class="text-btn" href={`/t/${slug}/live`}>← Live-Ansicht</a>
        <div class="row">
          <label class="row subhead"><input type="checkbox" checked={!blank} onChange={(e) => setBlank(!e.currentTarget.checked)} /> Ergebnisse eintragen</label>
          <button class="btn" onClick={() => window.print()}><span>Drucken / PDF</span><Icon name="printer" size={18} /></button>
        </div>
      </div>
      <h1 class="title-l">{state.tournament.name}</h1>
      <p class="subhead">{[formatDate(state.tournament.date), state.tournament.venue].filter(Boolean).join(' · ')} · Spielzeit {state.time.matchMinutes} Min., Pause {state.time.breakMinutes} Min.</p>

      <h2 class="headline" style={{ marginTop: '24px' }}>Spielplan</h2>
      <table class="print-table">
        <thead><tr><th>Zeit</th>{state.halls.map((h) => <th key={h.id}>{h.name}</th>)}</tr></thead>
        <tbody>
          {kickoffs.map((k) => (
            <tr key={k}>
              <td class="num" style={{ fontWeight: 700 }}>{formatTime(k)}</td>
              {state.halls.map((h) => {
                const m = byTime.find((x) => x.kickoff === k && x.hallId === h.id);
                return (
                  <td key={h.id}>
                    {m && (
                      <>
                        <div class="caption" style={{ color: compOf(state, m.competitionId).color, fontWeight: 700 }}>{compOf(state, m.competitionId).name} · {matchLabel(state, m)}</div>
                        <div style={{ fontWeight: 600 }}>{teamName(state, m.homeTeamId, m.homeSrc)} – {teamName(state, m.awayTeamId, m.awaySrc)}</div>
                        <div style={{ marginTop: '4px' }}>{result(m)}</div>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
          {state.tournament.ceremony != null && <tr><td class="num" style={{ fontWeight: 700 }}>{formatTime(state.tournament.ceremony)}</td><td colSpan={state.halls.length} style={{ fontWeight: 700 }}>Siegerehrung</td></tr>}
        </tbody>
      </table>

      <div class="print-break" />
      <h2 class="headline" style={{ marginTop: '32px' }}>Tabellen</h2>
      <p class="caption">Sieg 3, Unentschieden 1, Niederlage 0. Bei Punktgleichheit: Tordifferenz, mehr Tore, direkter Vergleich, Los.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '24px', marginTop: '12px' }}>
        {state.groups.map((g) => (
          <div key={g.id}>
            <div style={{ fontWeight: 700 }}>{compOf(state, g.competitionId).name} · Gruppe {g.name}{g.mode === 'hin_rueck' ? ' (Hin & Rück)' : ''}</div>
            <table class="print-table">
              <thead><tr><th>Pl.</th><th>Team</th><th>Sp</th><th>Tore</th><th>Diff</th><th>Pkt</th></tr></thead>
              <tbody>
                {(blank ? g.teamIds.map((id) => ({ teamId: id })) : state.standings.find((x) => x.groupId === g.id)!.rows).map((r: any) => (
                  <tr key={r.teamId}>
                    <td>{blank ? '' : r.rank}</td><td style={{ fontWeight: 600 }}>{teamName(state, r.teamId)}</td>
                    <td>{blank ? '' : r.played}</td><td>{blank ? '' : `${r.goalsFor}:${r.goalsAgainst}`}</td><td>{blank ? '' : r.goalDiff}</td><td>{blank ? '' : r.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      <h2 class="headline" style={{ marginTop: '32px' }}>Endrunde</h2>
      <table class="print-table">
        <thead><tr><th>Zeit</th><th>Halle</th><th>Spiel</th><th>Paarung</th><th>Ergebnis</th></tr></thead>
        <tbody>
          {byTime.filter((m) => m.phase === 'ko').map((m) => (
            <tr key={m.id}>
              <td class="num">{formatTime(m.kickoff)}</td><td>{hallName(state, m.hallId)}</td>
              <td>{compOf(state, m.competitionId).name} · {matchLabel(state, m)}</td>
              <td>{blank ? `${teamName(state, null, m.homeSrc)} – ${teamName(state, null, m.awaySrc)}` : `${teamName(state, m.homeTeamId, m.homeSrc)} – ${teamName(state, m.awayTeamId, m.awaySrc)}`}<div class="caption">Team: ________________ – ________________</div></td>
              <td>{result(m)}<div class="caption">n. N. ____ : ____</div></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 class="headline" style={{ marginTop: '32px' }}>Endstand</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '24px' }}>
        {state.competitions.map((c) => (
          <table class="print-table" key={c.id}>
            <thead><tr><th colSpan={2}>{c.name}</th></tr></thead>
            <tbody>
              {[1, 2, 3, 4].map((p) => {
                const t = state.rankings[c.id]?.find((x) => x.place === p)?.teamId;
                return <tr key={p}><td style={{ width: '40px', fontWeight: 700 }}>{p}.</td><td>{!blank && t ? teamName(state, t) : ''}</td></tr>;
              })}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  );
}
