// /t/:slug/druck – Aushang zum Ausdrucken: Gruppenphase oder Endrunde, A4 oder A3, immer genau eine Seite.
// Der Inhalt wird so skaliert, dass er die Seite möglichst gut füllt, aber nie auf eine zweite Seite rutscht.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { get } from '../lib/api.ts';
import { compOf, formatDate, formatTime, matchLabel, teamName } from '../lib/format.ts';
import { useCanManage, type LiveMatch, type PublicState } from '../components.tsx';
import { ErrorPage, Icon, Loading, useTitle } from '../ui.tsx';
import { QrCode } from './admin.tsx';

type Paper = 'A4' | 'A3';
type Orient = 'hoch' | 'quer';
type Phase = 'gruppe' | 'ko';

const SIZES: Record<Paper, [number, number]> = { A4: [210, 297], A3: [297, 420] }; // mm, hochkant
const MARGIN = 10; // mm Rand (Drucker drucken nicht bis an die Kante)
const PX_PER_MM = 96 / 25.4;

export function PrintPage({ slug }: { slug: string }) {
  const [state, setState] = useState<PublicState | null>(null);
  const [error, setError] = useState('');
  const saved = (() => { try { return JSON.parse(localStorage.getItem('druck') ?? '{}'); } catch { return {}; } })();
  const [paper, setPaper] = useState<Paper>(saved.paper ?? 'A3');
  const [orient, setOrient] = useState<Orient>(saved.orient ?? 'hoch');
  const [fill, setFill] = useState<boolean>(saved.fill ?? false); // false = nur Spielplan zum Aushängen
  const [phase, setPhase] = useState<Phase | null>(null);
  const [withResults, setWithResults] = useState(false);
  const canManage = useCanManage(slug);
  useTitle(state ? `Aushang · ${state.tournament.name}` : 'Aushang');

  useEffect(() => {
    get(`/api/public/${slug}`).then((s: PublicState) => {
      setState(s);
      // Ist die Gruppenphase durch, ist die Endrunde der naheliegende Aushang
      const groupsDone = s.matches.filter((m) => m.phase === 'gruppe').every((m) => m.status === 'beendet');
      setPhase(groupsDone ? 'ko' : 'gruppe');
      setWithResults(groupsDone);
    }).catch((e) => setError(e.message));
  }, [slug]);
  useEffect(() => { localStorage.setItem('druck', JSON.stringify({ paper, orient, fill })); }, [paper, orient, fill]);

  if (error) return <ErrorPage message={error} />;
  if (!state || !phase) return <Loading />;

  const [w0, h0] = SIZES[paper];
  const [pw, ph] = orient === 'hoch' ? [w0, h0] : [h0, w0];

  const choose = <T,>(value: T, set: (v: T) => void, options: [T, string][], testId: string) => (
    <div class="chips" data-testid={testId}>
      {options.map(([v, label]) => <button key={String(v)} class={`chip${value === v ? ' active' : ''}`} onClick={() => set(v)}>{label}</button>)}
    </div>
  );

  return (
    <div class="print-root">
      <style>{`@page { size: ${pw}mm ${ph}mm; margin: 0; }`}</style>
      <div class="print-controls no-print">
        <div class="row" style={{ gap: '24px' }}>
          {canManage && <a class="text-btn" href={`/t/${slug}/admin`} data-testid="back-to-admin">← Turnierleitung</a>}
          <a class="text-btn" href={`/t/${slug}/live`}>{canManage ? 'Live-Ansicht' : '← Live-Ansicht'}</a>
        </div>
        <div class="print-options">
          {choose<Phase>(phase, (v) => { setPhase(v); setWithResults(v === 'ko'); }, [['gruppe', 'Gruppenphase'], ['ko', 'Endrunde']], 'print-phase')}
          {choose<Paper>(paper, setPaper, [['A4', 'A4'], ['A3', 'A3']], 'print-paper')}
          {choose<boolean>(fill, setFill, [[false, 'Nur Spielplan'], [true, 'Zum Eintragen']], 'print-fill')}
          {choose<Orient>(orient, setOrient, [['hoch', 'Hochformat'], ['quer', 'Querformat']], 'print-orient')}
          <label class="row subhead" style={{ gap: '8px' }}><input type="checkbox" checked={withResults} onChange={(e) => setWithResults(e.currentTarget.checked)} /> Ergebnisse mitdrucken</label>
          <button class="btn" onClick={() => window.print()} data-testid="print"><span>Drucken / PDF</span><Icon name="printer" size={18} /></button>
        </div>
        <p class="caption" style={{ marginTop: '8px' }}>Im Druckdialog Papierformat <b>{paper}</b> {orient === 'quer' ? 'quer' : 'hoch'} wählen (falls nicht schon eingestellt) und Skalierung 100 % lassen. Der Aushang passt immer auf genau eine Seite.</p>
      </div>
      <PaperPreview pw={pw} ph={ph}>
        <Poster s={state} slug={slug} phase={phase} withResults={withResults} fill={fill} quer={orient === 'quer'} />
      </PaperPreview>
    </div>
  );
}

/** Ein Blatt in echter Größe; am Bildschirm verkleinert angezeigt, beim Drucken 1:1. Inhalt wird auf das Blatt eingepasst. */
function PaperPreview({ pw, ph, children }: { pw: number; ph: number; children: preact.ComponentChildren }) {
  const content = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(0.5);
  const innerW = (pw - 2 * MARGIN) * PX_PER_MM;
  const innerH = (ph - 2 * MARGIN) * PX_PER_MM - 2; // kleiner Puffer gegen eine leere zweite Seite

  // Inhalt einpassen: größter Faktor z, bei dem der Inhalt (Breite innerW/z) skaliert noch auf die Seite passt
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return;
    const fits = (z: number) => { el.style.width = `${innerW / z}px`; return el.offsetHeight * z <= innerH && el.scrollWidth <= el.offsetWidth + 1; };
    let lo = 0.2, hi = 2.6;
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
    fits(lo);
    el.style.transform = `scale(${lo})`;
  });

  // Vorschau-Größe an das Fenster anpassen
  useLayoutEffect(() => {
    const fit = () => {
      const avail = Math.min(window.innerWidth - 64, 1400);
      const availH = window.innerHeight - 200;
      setView(Math.min(1, avail / (pw * PX_PER_MM), Math.max(0.35, availH / (ph * PX_PER_MM))));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [pw, ph]);

  return (
    <div class="paper-stage" style={{ width: `${pw * PX_PER_MM * view}px`, height: `${ph * PX_PER_MM * view}px` }}>
      <div class="paper" style={{ width: `${pw}mm`, height: `${ph - 0.4}mm`, padding: `${MARGIN}mm`, '--view': view } as any}>
        <div ref={content} class="poster-content">{children}</div>
      </div>
    </div>
  );
}

function Poster({ s, slug, phase, withResults, fill, quer }: { s: PublicState; slug: string; phase: Phase; withResults: boolean; fill: boolean; quer: boolean }) {
  const liveUrl = `${location.origin}/t/${slug}/live`;
  const matches = s.matches.filter((m) => m.phase === phase).sort((a, b) => a.kickoff - b.kickoff || a.hallId.localeCompare(b.hallId));
  const kickoffs = [...new Set(matches.map((m) => m.kickoff))];
  const groupEnd = Math.max(...s.matches.filter((m) => m.phase === 'gruppe').map((m) => m.kickoff)) + s.time.matchMinutes;
  const ko = phase === 'ko';

  const score = (m: LiveMatch) => {
    if (withResults && m.status === 'beendet') {
      return <b class="num">{m.homeGoals} : {m.awayGoals}{m.penHome != null ? ` (${m.penHome}:${m.penAway} n. N.)` : ''}</b>;
    }
    if (!fill) return null;
    return (
      <span class="score-fill"><span class="score-box" /> : <span class="score-box" />
        {ko && <span class="pen-fill">n. N. <span class="score-box small" /> : <span class="score-box small" /></span>}
      </span>
    );
  };

  const schedule = (
    <table class="poster-table">
      <thead><tr><th style={{ width: '9%' }}>Zeit</th>{s.halls.map((h) => <th key={h.id}>{h.name}</th>)}</tr></thead>
      <tbody>
        {kickoffs.map((k) => (
          <tr key={k}>
            <td class="num poster-time">{formatTime(k)}</td>
            {s.halls.map((h) => {
              const m = matches.find((x) => x.kickoff === k && x.hallId === h.id);
              if (!m) return <td key={h.id} />;
              const comp = compOf(s, m.competitionId);
              return (
                <td key={h.id} style={{ borderLeft: `4px solid ${comp.color}` }}>
                  <div class="poster-cell">
                    <div class="grow">
                      <div class="poster-label" style={{ color: comp.color }}>{comp.name} · {matchLabel(s, m)}</div>
                      <div class="poster-teams">{teamName(s, m.homeTeamId, m.homeSrc)} – {teamName(s, m.awayTeamId, m.awaySrc)}</div>
                    </div>
                    {score(m)}
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );

  const tables = (
    <div class="poster-groups">
      {s.groups.map((g) => {
        const comp = compOf(s, g.competitionId);
        const st = s.standings.find((x) => x.groupId === g.id);
        const rows = withResults && st ? st.rows : g.teamIds.map((id) => ({ teamId: id } as any));
        return (
          <div key={g.id}>
            <div class="poster-group-title" style={{ color: comp.color }}>{comp.name} · Gruppe {g.name}{g.mode === 'hin_rueck' ? ' (Hin & Rück)' : ''}</div>
            <table class="poster-table standings">
              <thead><tr><th>Pl.</th><th>Team</th><th>Sp</th><th>S-U-N</th><th>Tore</th><th>Pkt</th></tr></thead>
              <tbody>
                {rows.map((r: any) => (
                  <tr key={r.teamId}>
                    <td>{withResults && st ? `${r.rank}${r.byLot ? '*' : ''}` : ''}</td>
                    <td class="poster-team">{teamName(s, r.teamId)}</td>
                    <td>{withResults && st ? r.played : ''}</td>
                    <td>{withResults && st ? `${r.won}-${r.drawn}-${r.lost}` : ''}</td>
                    <td>{withResults && st ? `${r.goalsFor}:${r.goalsAgainst}` : ''}</td>
                    <td><b>{withResults && st ? r.points : ''}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );

  const finalStanding = (
    <div class="poster-groups">
      {s.competitions.map((c) => (
        <div key={c.id}>
          <div class="poster-group-title" style={{ color: c.color }}>Endstand {c.name}</div>
          <table class="poster-table standings">
            <tbody>
              {[1, 2, 3, 4].map((p) => {
                const t = s.rankings[c.id]?.find((x) => x.place === p)?.teamId;
                return <tr key={p}><td style={{ width: '12%' }}><b>{p}.</b></td><td class="poster-team">{withResults && t ? teamName(s, t) : ''}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );

  const qr = (
    <div class="poster-qr">
      <div style={{ width: '110px' }}><QrCode url={liveUrl} /></div>
      <div>
        <div class="poster-qr-title">{fill ? 'Alle Ergebnisse live' : 'Spielstände und Tabellen live'}</div>
        <div class="poster-qr-url">{liveUrl.replace(/^https?:\/\//, '')}</div>
        <div class="poster-note">QR-Code mit der Handykamera scannen. Tabellen und Endrunde aktualisieren sich von selbst.</div>
      </div>
    </div>
  );

  const rules = ko
    ? `Bei Unentschieden direkt Neunmeterschießen. Siegerehrung ${s.tournament.ceremony != null ? `um ${formatTime(s.tournament.ceremony)}` : 'im Anschluss'}.`
    : `Spielzeit ${s.time.matchMinutes} Min. · Sieg 3, Unentschieden 1, Niederlage 0 · Bei Punktgleichheit: Tordifferenz, mehr Tore, direkter Vergleich, Los · Gruppenphase bis ${formatTime(groupEnd)}`;

  return (
    <div class={`poster${quer ? ' quer' : ''}`}>
      <header class="poster-head">
        <div>
          <div class="poster-eyebrow">{[formatDate(s.tournament.date), s.tournament.venue].filter(Boolean).join(' · ')}</div>
          <h1 class="poster-title">{s.tournament.name}</h1>
          <div class="poster-phase">{ko ? 'Endrunde' : 'Gruppenphase'}</div>
        </div>
        {qr}
      </header>
      <div class={`poster-body${fill ? '' : ' plain'}`}>
        <section class="poster-main">{schedule}</section>
        {fill && <section class="poster-side">
          <h2 class="poster-h2">{ko ? (withResults ? 'Abschlusstabellen' : 'Tabellen') : 'Tabellen'}</h2>
          {tables}
          {ko && <><h2 class="poster-h2">Endstand</h2>{finalStanding}</>}
        </section>}
      </div>
      <footer class="poster-note poster-foot">{rules}</footer>
    </div>
  );
}
