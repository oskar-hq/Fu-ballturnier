// Turnierleitung am Turniertag – mobil zuerst: je Halle das aktuelle Spiel groß, Tore per +/–.
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { del, get, post, put } from '../lib/api.ts';
import { compOf, formatTime, hallName, matchLabel, nowMinutes, plural, teamName } from '../lib/format.ts';
import { useQueue, type QueuedOp } from '../lib/queue.ts';
import { navigate } from '../lib/router.ts';
import { Bracket, hallFocus, MatchMeta, MatchRow, StandingsTable, StatusPill, type LiveMatch, type PublicState } from '../components.tsx';
import { BottomBar, Cta, ErrorPage, Field, Icon, ListRow, Loading, Odometer, PageTitle, Sheet, Toggle, haptic, toast, useTitle } from '../ui.tsx';
import { useMe } from './auth.tsx';

/** Ausstehende Eingaben sofort anzeigen (optimistisch), bevor der Server bestätigt. */
export function applyPending<S extends PublicState>(s: S, pending: QueuedOp[]): S {
  if (!pending.length) return s;
  const matches = s.matches.map((m) => ({ ...m }));
  for (const op of pending) {
    const m = matches.find((x) => x.id === op.matchId);
    if (!m) continue;
    if (op.type === 'score') { m.homeGoals = op.home as number; m.awayGoals = op.away as number; if (m.status === 'geplant') m.status = 'laeuft'; }
    if (op.type === 'status') { m.status = op.status as any; if (op.status === 'geplant') { m.homeGoals = 0; m.awayGoals = 0; m.penHome = null; m.penAway = null; } }
    if (op.type === 'penalties') { m.penHome = op.home as number | null; m.penAway = op.away as number | null; }
  }
  return { ...s, matches };
}

export function SyncBadge({ status, count, error }: { status: string; count: number; error: string | null }) {
  const label = status === 'gespeichert' ? 'gespeichert' : status === 'offline' ? `offline – ${count} wartet` : `wird gesendet (${count})`;
  return (
    <span class={`sync${status === 'sendet' ? ' pending' : status === 'offline' ? ' offline' : ''}`} role="status" aria-live="polite" title={error ?? ''} data-testid="sync">
      {label}
    </span>
  );
}

/** Steuerung eines Spiels: Tore +/–, Status, Neunmeterschießen */
export function MatchControl({ s, m, send, big = true }: { s: PublicState; m: LiveMatch; send: (op: any) => void; big?: boolean }) {
  const teamsKnown = !!(m.homeTeamId && m.awayTeamId);
  const canPlay = m.phase === 'gruppe' || teamsKnown || m.status !== 'geplant';
  const setScore = (h: number, a: number) => {
    if (h < 0 || a < 0) { haptic([20, 30, 20]); return; }
    send({ type: 'score', matchId: m.id, home: h, away: a });
    haptic();
  };
  const isKoDraw = m.phase === 'ko' && m.homeGoals === m.awayGoals && m.status !== 'geplant';
  const line = (side: 'home' | 'away') => {
    const goals = side === 'home' ? m.homeGoals : m.awayGoals;
    const name = teamName(s, side === 'home' ? m.homeTeamId : m.awayTeamId, side === 'home' ? m.homeSrc : m.awaySrc);
    const dec = () => (side === 'home' ? setScore(m.homeGoals - 1, m.awayGoals) : setScore(m.homeGoals, m.awayGoals - 1));
    const inc = () => (side === 'home' ? setScore(m.homeGoals + 1, m.awayGoals) : setScore(m.homeGoals, m.awayGoals + 1));
    return (
      <div class="team-line">
        <span class="name" style={big ? undefined : { fontSize: '17px' }}>{name}</span>
        {canPlay && <button class="round-btn" aria-label={`Tor ${name} zurücknehmen`} disabled={goals <= 0} onClick={dec} data-testid={`dec-${side}`}><Icon name="minus" size={24} /></button>}
        <span class="goals"><Odometer value={m.status === 'geplant' ? 0 : goals} /></span>
        {canPlay && <button class="round-btn plus" aria-label={`Tor für ${name}`} onClick={inc} data-testid={`inc-${side}`}><Icon name="plus" size={24} /></button>}
      </div>
    );
  };
  return (
    <div>
      {line('home')}
      {line('away')}
      {!canPlay && <p class="subhead" style={{ marginTop: '8px' }}>Die Teams stehen fest, sobald die Vorrunde bzw. das vorige Spiel beendet ist.</p>}
      {isKoDraw && (
        <div class="tile-sunken" style={{ marginTop: '12px' }}>
          <div class="headline">Neunmeterschießen</div>
          <div class="row" style={{ marginTop: '8px', justifyContent: 'center' }}>
            <PenStepper value={m.penHome} onChange={(v) => send({ type: 'penalties', matchId: m.id, home: v, away: m.penAway ?? 0 })} testId="pen-home" />
            <span class="title-m">:</span>
            <PenStepper value={m.penAway} onChange={(v) => send({ type: 'penalties', matchId: m.id, home: m.penHome ?? 0, away: v })} testId="pen-away" />
          </div>
          {m.penHome != null && m.penHome === m.penAway && <p class="caption" style={{ color: 'var(--accent)', textAlign: 'center' }}>Es muss einen Sieger geben.</p>}
        </div>
      )}
      <div class="row" style={{ marginTop: '16px' }}>
        {m.status === 'geplant' && canPlay && <button class="btn grow" onClick={() => { send({ type: 'status', matchId: m.id, status: 'laeuft' }); haptic(); }} data-testid="start"><span>Anpfiff</span><Icon name="play" size={18} /></button>}
        {m.status === 'laeuft' && (
          <button class="btn accent grow" data-testid="finish" onClick={() => {
            if (isKoDraw && (m.penHome == null || m.penAway == null || m.penHome === m.penAway)) { toast('Erst das Neunmeterschießen eintragen', true); return; }
            send({ type: 'status', matchId: m.id, status: 'beendet' });
            haptic([10, 30, 10]);
            toast(`Beendet: ${m.homeGoals}:${m.awayGoals}${m.penHome != null ? ` (${m.penHome}:${m.penAway} n. N.)` : ''}`);
          }}><span>Beendet</span><Icon name="check" size={18} /></button>
        )}
        {m.status === 'beendet' && <button class="btn light grow" onClick={() => send({ type: 'status', matchId: m.id, status: 'laeuft' })}><span>Wieder öffnen</span><Icon name="unlock" size={18} /></button>}
      </div>
    </div>
  );
}

function PenStepper({ value, onChange, testId }: { value: number | null; onChange: (v: number) => void; testId: string }) {
  const v = value ?? 0;
  return (
    <div class="row">
      <button class="round-btn" aria-label="weniger" disabled={v <= 0} onClick={() => onChange(v - 1)}><Icon name="minus" /></button>
      <span class="title-m num" style={{ minWidth: '36px', textAlign: 'center' }} data-testid={testId}>{value ?? '–'}</span>
      <button class="round-btn plus" aria-label="mehr" onClick={() => onChange(v + 1)} data-testid={`${testId}-inc`}><Icon name="plus" /></button>
    </div>
  );
}

function HallCard({ s, hallId, send, onEdit }: { s: PublicState; hallId: string; send: (op: any) => void; onEdit: (m: LiveMatch) => void }) {
  const { current, next } = hallFocus(s, hallId);
  const last = s.matches.filter((m) => m.hallId === hallId && m.status === 'beendet').sort((a, b) => b.kickoff - a.kickoff)[0];
  return (
    <section class="section" data-testid={`hall-card-${hallId}`}>
      <div class="spread" style={{ marginBottom: '12px' }}>
        <h2 class="title-m">{hallName(s, hallId)}</h2>
        {current && <StatusPill m={current} />}
      </div>
      {current ? (
        <div class={`match-card${current.status === 'laeuft' ? ' live' : ''}`} key={current.id}>
          <MatchMeta s={s} m={current} showHall={false} />
          <div style={{ marginTop: '8px' }}><MatchControl s={s} m={current} send={send} /></div>
        </div>
      ) : (
        <div class="tile-sunken"><span class="subhead">Keine Spiele mehr in dieser Halle.</span></div>
      )}
      {next && (
        <button class="mrow pressable" onClick={() => onEdit(next)} style={{ marginTop: '8px' }}>
          <span class="time">danach</span>
          <span class="teams"><span class="caption" style={{ display: 'block', color: compOf(s, next.competitionId).color, fontWeight: 700 }}>{compOf(s, next.competitionId).name} · {matchLabel(s, next)} · {formatTime(next.kickoff)}</span>
            <span style={{ fontWeight: 600 }}>{teamName(s, next.homeTeamId, next.homeSrc)} – {teamName(s, next.awayTeamId, next.awaySrc)}</span></span>
        </button>
      )}
      {last && (
        <button class="mrow pressable" onClick={() => onEdit(last)}>
          <span class="time">zuletzt</span>
          <span class="teams" style={{ fontWeight: 600 }}>{teamName(s, last.homeTeamId)} – {teamName(s, last.awayTeamId)}</span>
          <span class="score">{last.homeGoals}:{last.awayGoals}{last.penHome != null ? ` (${last.penHome}:${last.penAway})` : ''}</span>
          <span class="chev"><Icon name="chevronRight" size={14} /></span>
        </button>
      )}
    </section>
  );
}

export function QrCode({ url }: { url: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }, [url]);
  return <div class="qr" dangerouslySetInnerHTML={{ __html: svg }} />;
}

type SheetName = null | 'info' | 'teams' | 'plan' | 'tables' | 'bracket' | 'shift' | 'log' | 'share' | 'referees' | 'helpers' | { edit: string } | { lot: number };

export function AdminPage({ slug }: { slug: string }) {
  const [state, setState] = useState<any>(null);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState<SheetName>(null);
  const { me } = useMe();
  const versionRef = useRef(0);
  const loadedRef = useRef(false);
  const queue = useQueue(`admin:${slug}`, `/api/t/${slug}/ops`, (data) => {
    if (data.state) { setState(data.state); versionRef.current = data.state.version; }
  });
  useTitle(state ? `Leitung · ${state.tournament.name}` : 'Turnierleitung');

  const load = async () => {
    try {
      const s = await get(`/api/t/${slug}`);
      if (s.tournament.status === 'entwurf') { navigate(`/t/${slug}/einrichten/${s.wizardStep}`, true); return; }
      setState(s);
      versionRef.current = s.version;
      loadedRef.current = true;
    } catch (e: any) {
      if (e.status === 401) navigate(`/anmelden?weiter=${encodeURIComponent(location.pathname)}`, true);
      // Ist schon ein Stand da (z. B. Netz kurz weg beim Nachladen), bleibt die Seite benutzbar.
      else if (!loadedRef.current) setError(e.message);
    }
  };
  useEffect(() => { load(); }, [slug]);

  // Änderungen anderer Geräte (Helfer, Schiris) per SSE mitbekommen
  useEffect(() => {
    let es: EventSource | null = null;
    let t: number | null = null;
    const open = () => {
      es = new EventSource(`/api/public/${slug}/events`);
      es.addEventListener('state', (e) => {
        const v = JSON.parse((e as MessageEvent).data).version;
        if (v > versionRef.current) { if (t) clearTimeout(t); t = window.setTimeout(load, 250); }
      });
    };
    open();
    return () => { es?.close(); if (t) clearTimeout(t); };
  }, [slug]);

  if (error) return <ErrorPage message={error} />;
  if (!state) return <Loading />;

  const s: PublicState & any = applyPending(state, queue.pending);
  const send = (op: any) => queue.send(op);
  const editMatch = typeof sheet === 'object' && sheet && 'edit' in sheet ? s.matches.find((m: LiveMatch) => m.id === sheet.edit) : null;
  const penaltyMissing = s.matches.filter((m: LiveMatch) => m.needsPenalties);
  const liveUrl = `${state.publicUrl || location.origin}/t/${slug}/live`;
  const isOwner = state.role === 'besitzer';
  const anyResult = s.matches.some((m: LiveMatch) => m.status !== 'geplant');

  return (
    <div class="page wide">
      <div class="spread">
        <span class="eyebrow">{state.tournament.name}</span>
        <SyncBadge status={queue.status} count={queue.pending.length} error={queue.lastError} />
      </div>
      <h1 class="title-l" style={{ marginTop: '8px' }}>{state.tournament.status === 'beendet' ? 'Turnier beendet' : 'Jetzt'}</h1>
      {queue.lastError && (
        <div class="notice warn" style={{ marginTop: '16px' }} role="alert">
          <div class="headline">Eingabe abgelehnt</div>
          <p style={{ margin: '4px 0 0' }}>{queue.lastError}</p>
          <button class="text-btn" onClick={queue.clearError}>OK</button>
        </div>
      )}

      {/* Hinweise, die eine Entscheidung brauchen */}
      {s.openLots.map((l: any, i: number) => {
        const g = s.groups.find((x: any) => x.id === l.groupId);
        return (
          <button key={i} class="notice warn pressable" style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: '16px' }} onClick={() => setSheet({ lot: i })} data-testid="lot-notice">
            <div class="headline">Losentscheid nötig</div>
            <p style={{ margin: '4px 0 0' }}>{compOf(s, g.competitionId).name} Gruppe {g.name}: {l.teamIds.map((id: string) => teamName(s, id)).join(', ')} sind nach allen Kriterien gleich (Plätze {l.ranks.join(' und ')}). Tippe hier und trag das Losergebnis ein.</p>
          </button>
        );
      })}
      {penaltyMissing.map((m: LiveMatch) => (
        <button key={m.id} class="notice warn pressable" style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: '16px' }} onClick={() => setSheet({ edit: m.id })}>
          <div class="headline">Neunmeterschießen fehlt</div>
          <p style={{ margin: '4px 0 0' }}>{matchLabel(s, m)} {compOf(s, m.competitionId).name}: {teamName(s, m.homeTeamId)} – {teamName(s, m.awayTeamId)} endete {m.homeGoals}:{m.awayGoals}.</p>
        </button>
      ))}
      {s.conflicts.map((c: any) => (
        <div key={c.matchId} class="notice warn" style={{ marginTop: '16px' }}><div class="headline">Bitte prüfen</div><p style={{ margin: '4px 0 0' }}>{c.message}</p></div>
      ))}

      <div class="admin-layout">
      <div class="admin-main">
        <div class="halls-grid">
          {s.halls.map((h: any) => <HallCard key={h.id} s={s} hallId={h.id} send={send} onEdit={(m) => setSheet({ edit: m.id })} />)}
        </div>
        {/* Am PC direkt sichtbar statt im Sheet */}
        <section class="section desktop-only">
          <h2 class="title-m section-title">Tabellen</h2>
          <div class="cols-auto">{s.groups.map((g: any) => <StandingsTable key={g.id} s={s} groupId={g.id} />)}</div>
        </section>
        <section class="section desktop-only">
          <h2 class="title-m section-title">Spielplan</h2>
          <p class="subhead" style={{ marginBottom: '8px' }}>Klick auf ein Spiel, um es einzutragen oder zu korrigieren.</p>
          <div class="grid-rows">
            {s.matches.slice().sort((a: LiveMatch, b: LiveMatch) => a.kickoff - b.kickoff || a.hallId.localeCompare(b.hallId)).map((m: LiveMatch) => (
              <MatchRow key={m.id} s={s} m={m} onClick={() => setSheet({ edit: m.id })} />
            ))}
          </div>
        </section>
      </div>
      <aside class="admin-side section">
        <ListRow icon="list" title="Spielplan" subtitle="Alle Spiele, Ergebnisse korrigieren" onClick={() => setSheet('plan')} testId="open-plan" />
        <ListRow icon="table" title="Tabellen" onClick={() => setSheet('tables')} />
        <ListRow icon="trophy" title="Endrunde" onClick={() => setSheet('bracket')} />
        <ListRow icon="clock" title="Verzögerung" subtitle="Ab jetzt alles um X Minuten verschieben" onClick={() => setSheet('shift')} testId="open-shift" />
        <ListRow icon="history" title="Protokoll" subtitle={`${plural(state.changes.length, 'Änderung', 'Änderungen')} · rückgängig machen`} onClick={() => setSheet('log')} testId="open-log" />
        <ListRow icon="share" title="Teilen, QR-Code, Beamer" onClick={() => setSheet('share')} />
        <ListRow icon="whistle" title="Schiri-Links" subtitle="Eintragen pro Halle ohne Login" onClick={() => setSheet('referees')} />
        {isOwner && <ListRow icon="settings" title="Turnier bearbeiten" subtitle="Name, Datum, Ort" onClick={() => setSheet('info')} testId="open-info" />}
        {isOwner && <ListRow icon="edit" title="Teams umbenennen" subtitle={`${state.teams.length} Teams`} onClick={() => setSheet('teams')} testId="open-teams" />}
        {isOwner && <ListRow icon="users" title="Helfer" subtitle="Weitere Accounts dürfen eintragen" onClick={() => setSheet('helpers')} />}
        <ListRow icon="printer" title="Aushang drucken" subtitle="Gruppenphase oder Endrunde, A4 oder A3, mit QR-Code" href={`/t/${slug}/druck`} />
        {isOwner && !anyResult && <ListRow icon="unlock" title="Plan entsperren" subtitle="Zurück zur Vorschau (nur ohne Ergebnisse)" href={`/t/${slug}/einrichten/9`} />}
        <ListRow icon="list" title="Alle Turniere" href="/turniere" />
      </aside>
      </div>

      {/* ---------------- Sheets ---------------- */}
      <Sheet open={!!editMatch} onClose={() => setSheet(null)} label="Spiel bearbeiten">
        {editMatch && (
          <>
            <MatchMeta s={s} m={editMatch} />
            <h2 class="title-m" style={{ margin: '8px 0 24px' }}>{teamName(s, editMatch.homeTeamId, editMatch.homeSrc)} – {teamName(s, editMatch.awayTeamId, editMatch.awaySrc)}</h2>
            <MatchControl s={s} m={editMatch} send={send} />
            {editMatch.status !== 'geplant' && (
              <button class="btn light" style={{ marginTop: '12px', width: '100%' }} onClick={() => { if (confirm('Spiel zurücksetzen? Das Ergebnis wird gelöscht (bleibt im Protokoll).')) send({ type: 'status', matchId: editMatch.id, status: 'geplant' }); }}>
                <span>Auf „geplant“ zurücksetzen</span><Icon name="refresh" size={18} />
              </button>
            )}
          </>
        )}
      </Sheet>

      <Sheet open={sheet === 'plan'} onClose={() => setSheet(null)} label="Spielplan" wide>
        <PageTitle title="Spielplan" sub="Tippe ein Spiel an, um es einzutragen oder zu korrigieren." />
        {s.matches.slice().sort((a: LiveMatch, b: LiveMatch) => a.kickoff - b.kickoff || a.hallId.localeCompare(b.hallId)).map((m: LiveMatch) => (
          <MatchRow key={m.id} s={s} m={m} onClick={() => setSheet({ edit: m.id })} />
        ))}
      </Sheet>

      <Sheet open={sheet === 'tables'} onClose={() => setSheet(null)} label="Tabellen" wide>
        <PageTitle title="Tabellen" />
        <div class="stack-lg cols-auto">{s.groups.map((g: any) => <StandingsTable key={g.id} s={s} groupId={g.id} />)}</div>
      </Sheet>

      <Sheet open={sheet === 'bracket'} onClose={() => setSheet(null)} label="Endrunde" wide>
        <PageTitle title="Endrunde" />
        <div class="stack-lg">{s.competitions.map((c: any) => <Bracket key={c.id} s={s} compId={c.id} />)}</div>
      </Sheet>

      {sheet === 'shift' && <ShiftSheet s={s} send={send} onClose={() => setSheet(null)} />}
      {sheet === 'log' && <LogSheet changes={state.changes} send={send} onClose={() => setSheet(null)} />}
      {typeof sheet === 'object' && sheet && 'lot' in sheet && s.openLots[sheet.lot] && (
        <LotSheet s={s} lot={s.openLots[sheet.lot]} send={send} onClose={() => setSheet(null)} />
      )}

      <Sheet open={sheet === 'share'} onClose={() => setSheet(null)} label="Teilen">
        <PageTitle title="Für Zuschauer" sub="QR-Code zeigen oder ausdrucken – die Seite aktualisiert sich live." />
        <div style={{ maxWidth: '280px', margin: '0 auto' }}><QrCode url={liveUrl} /></div>
        <p class="headline" style={{ textAlign: 'center', marginTop: '12px', overflowWrap: 'anywhere' }}>{liveUrl.replace(/^https?:\/\//, '')}</p>
        <div class="section">
          <ListRow icon="phone" title="Live-Ansicht" subtitle="Für das Handy" href={`/t/${slug}/live`} />
          <ListRow icon="screen" title="Beamer" subtitle="Vollbild, wechselt automatisch" href={`/t/${slug}/beamer`} />
          <ListRow icon="printer" title="Aushang drucken" subtitle="Gruppenphase oder Endrunde, A4 oder A3" href={`/t/${slug}/druck`} />
          <ListRow icon="copy" title="Link kopieren" onClick={() => { navigator.clipboard?.writeText(liveUrl); toast('Link kopiert'); }} />
          {me?.isAdmin && isOwner ? (
            <div class="spread" style={{ padding: '20px 0' }}>
              <div class="grow">
                <div class="headline">Unter /live und /beamer zeigen</div>
                <div class="subhead" style={{ marginTop: '6px' }}>Die kurzen Adressen ohne Turniernamen führen zu diesem Turnier.</div>
              </div>
              <Toggle on={!!state.featured} label="Hervorheben" onChange={async (v) => {
                try { setState(await post(`/api/t/${slug}/featured`, { featured: v })); toast(v ? 'Hervorgehoben' : 'Nicht mehr hervorgehoben'); }
                catch (e) { toast((e as Error).message, true); }
              }} />
            </div>
          ) : state.featured ? <p class="caption">Dieses Turnier ist unter <b>/live</b> hervorgehoben.</p> : null}
        </div>
      </Sheet>

      <Sheet open={sheet === 'referees'} onClose={() => setSheet(null)} label="Schiri-Links">
        <RefereeLinks state={state} slug={slug} onState={setState} />
      </Sheet>

      {sheet === 'teams' && <TeamsSheet state={state} slug={slug} onState={setState} onClose={() => setSheet(null)} />}
      {sheet === 'info' && <InfoSheet state={state} slug={slug} onState={setState} onClose={() => setSheet(null)} />}

      <Sheet open={sheet === 'helpers'} onClose={() => setSheet(null)} label="Helfer">
        <Helpers state={state} slug={slug} onState={setState} />
      </Sheet>

      <BottomBar class="mobile-only">
        <button class="cta ink full" onClick={() => setSheet('plan')}><span>Spielplan</span><Icon name="list" size={18} /></button>
        <button class="cta ink full" onClick={() => navigate(`/t/${slug}/live`)}><span>Live</span><Icon name="phone" size={18} /></button>
      </BottomBar>
    </div>
  );
}

function ShiftSheet({ s, send, onClose }: { s: PublicState; send: (op: any) => void; onClose: () => void }) {
  const [minutes, setMinutes] = useState(5);
  const upcoming = s.matches.filter((m) => m.status === 'geplant').sort((a, b) => a.kickoff - b.kickoff);
  const now = nowMinutes();
  const defaultFrom = (upcoming.find((m) => m.kickoff >= now) ?? upcoming[0])?.kickoff ?? 0;
  const [from, setFrom] = useState(defaultFrom);
  const affected = upcoming.filter((m) => m.kickoff >= from);
  const times = [...new Set(upcoming.map((m) => m.kickoff))];
  return (
    <Sheet open onClose={onClose} label="Verschieben">
      <PageTitle title="Verzögerung" sub="Alle noch nicht begonnenen Spiele ab dem gewählten Anstoß rutschen nach hinten." />
      <div class="spread"><span class="headline">Um</span>
        <div class="chips">{[5, 10, 15, 20].map((n) => <button key={n} class={`chip${minutes === n ? ' active' : ''}`} onClick={() => setMinutes(n)}>+{n} Min.</button>)}</div>
      </div>
      <div class="spread" style={{ marginTop: '20px' }}><span class="headline">Ab Anstoß</span>
        <select class="select" style={{ width: 'auto' }} value={from} onChange={(e) => setFrom(Number(e.currentTarget.value))}>
          {times.map((t) => <option key={t} value={t}>{formatTime(t)}</option>)}
        </select>
      </div>
      <p class="subhead" style={{ marginTop: '20px' }}>{plural(affected.length, 'Spiel', 'Spiele')} betroffen{affected[0] ? `, nächster Anstoß dann ${formatTime(affected[0].kickoff + minutes)}` : ''}.</p>
      <BottomBar>
        <Cta label={`+${minutes} Min. verschieben`} icon="check" disabled={!affected.length} onClick={() => { send({ type: 'shift', from, minutes }); toast(`${plural(affected.length, 'Spiel', 'Spiele')} verschoben`); onClose(); }} testId="do-shift" />
      </BottomBar>
    </Sheet>
  );
}

function LogSheet({ changes, send, onClose }: { changes: any[]; send: (op: any) => void; onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} label="Protokoll">
      <PageTitle title="Protokoll" sub="Jede Änderung mit Person, Zeit, alt → neu." />
      {!changes.length && <p class="subhead">Noch keine Änderungen.</p>}
      {changes.map((c) => (
        <div class="spread" key={c.id} style={{ padding: '14px 0' }} data-testid="log-entry">
          <div class="grow">
            <div style={{ fontWeight: 600, textDecoration: c.undoneBy ? 'line-through' : 'none', color: c.undoneBy ? 'var(--text-secondary)' : undefined }}>{c.summary}</div>
            <div class="caption">{c.actor} · {new Date(c.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
          </div>
          {!c.undoneBy && !c.undoOf && <button class="btn small light" onClick={() => { send({ type: 'undo', changeId: c.id }); toast('Rückgängig gemacht'); }} data-testid="undo"><span>Rückgängig</span></button>}
        </div>
      ))}
    </Sheet>
  );
}

function LotSheet({ s, lot, send, onClose }: { s: PublicState; lot: { groupId: string; teamIds: string[]; ranks: number[] }; send: (op: any) => void; onClose: () => void }) {
  const [order, setOrder] = useState<string[]>([]);
  const g = s.groups.find((x) => x.id === lot.groupId)!;
  const rest = lot.teamIds.filter((id) => !order.includes(id));
  const done = rest.length <= 1;
  const final = done ? [...order, ...rest] : order;
  return (
    <Sheet open onClose={onClose} label="Losentscheid">
      <span class="eyebrow">{compOf(s, g.competitionId).name} · Gruppe {g.name}</span>
      <PageTitle title="Wer hat das Los gewonnen?" sub={`Tippe die Teams in der gelosten Reihenfolge an – zuerst Platz ${lot.ranks[0]}.`} />
      {final.map((id, i) => (
        <div class="kv" key={id}><span>Platz {lot.ranks[i]}</span><span>{teamName(s, id)}</span></div>
      ))}
      {!done && (
        <div class="stack" style={{ marginTop: '16px' }}>
          {rest.map((id) => <button key={id} class="btn light" style={{ width: '100%' }} onClick={() => setOrder([...order, id])} data-testid={`lot-${teamName(s, id)}`}><span>{teamName(s, id)}</span><Icon name="dice" size={18} /></button>)}
        </div>
      )}
      {order.length > 0 && <button class="text-btn" style={{ marginTop: '16px' }} onClick={() => setOrder([])}>Neu beginnen</button>}
      <BottomBar>
        <Cta label="Los eintragen" icon="check" disabled={!done} onClick={() => { send({ type: 'lot', groupId: lot.groupId, order: final }); toast('Losentscheid eingetragen'); onClose(); }} testId="lot-save" />
      </BottomBar>
    </Sheet>
  );
}

function RefereeLinks({ state, slug, onState }: { state: any; slug: string; onState: (s: any) => void }) {
  const origin = state.publicUrl || location.origin;
  return (
    <>
      <PageTitle title="Schiri-Links" sub="Wer den Link hat, kann ohne Login die Spiele dieser einen Halle eintragen – sonst nichts. Jederzeit widerrufbar." />
      {state.halls.map((h: any) => {
        const links = state.referees.filter((r: any) => r.hallId === h.id);
        return (
          <div key={h.id} class="section" style={{ marginTop: '32px' }}>
            <div class="spread"><span class="headline">{h.name}</span>
              <button class="btn small" onClick={async () => onState(await post(`/api/t/${slug}/referees`, { hallId: h.id }))}><span>Link erzeugen</span><Icon name="plus" size={16} /></button>
            </div>
            {links.map((r: any) => {
              const url = `${origin}/s/${r.token}`;
              return (
                <div key={r.token} class="tile" style={{ marginTop: '12px' }}>
                  <div style={{ maxWidth: '180px' }}><QrCode url={url} /></div>
                  <p class="caption" style={{ overflowWrap: 'anywhere' }}>{url}</p>
                  <div class="row">
                    <button class="btn small light" onClick={() => { navigator.clipboard?.writeText(url); toast('Link kopiert'); }}><span>Kopieren</span></button>
                    <button class="btn small light danger" onClick={async () => { if (confirm('Link widerrufen?')) onState(await del(`/api/t/${slug}/referees/${r.token}`)); }}><span>Widerrufen</span></button>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

function Helpers({ state, slug, onState }: { state: any; slug: string; onState: (s: any) => void }) {
  const [email, setEmail] = useState('');
  const invite = async () => {
    try {
      const r = await post(`/api/t/${slug}/members`, { email });
      onState(r);
      toast(r.invited ? 'Eingeladen – wird aktiv, sobald der Account erstellt ist' : 'Helfer hinzugefügt');
      setEmail('');
    } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <>
      <PageTitle title="Helfer" sub="Helfer melden sich mit eigenem Account an und können Ergebnisse eintragen, aber den Plan nicht ändern." />
      {state.members.map((m: any) => (
        <div class="spread" key={m.id} style={{ padding: '12px 0' }}>
          <div><div class="headline">{m.name}</div><div class="subhead">{m.email} · {m.role === 'besitzer' ? 'Besitzer' : 'Helfer'}</div></div>
          {m.role === 'helfer' && <button class="text-btn danger" onClick={async () => onState(await del(`/api/t/${slug}/members/${m.id}`))}>Entfernen</button>}
        </div>
      ))}
      {state.invites.map((i: any) => (
        <div class="spread" key={i.email} style={{ padding: '12px 0' }}>
          <div><div class="headline">{i.email}</div><div class="subhead">eingeladen, noch kein Account</div></div>
          <button class="text-btn danger" onClick={async () => onState(await del(`/api/t/${slug}/members/${encodeURIComponent(i.email)}`))}>Entfernen</button>
        </div>
      ))}
      <div class="row" style={{ marginTop: '24px' }}>
        <input class="input grow" type="email" placeholder="E-Mail des Helfers" value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
        <button class="btn" disabled={!/\S+@\S+\.\S+/.test(email)} onClick={invite}><span>Einladen</span></button>
      </div>
    </>
  );
}

function TeamsSheet({ state, slug, onState, onClose }: { state: any; slug: string; onState: (s: any) => void; onClose: () => void }) {
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(state.teams.map((t: any) => [t.id, t.name])));
  const [busy, setBusy] = useState(false);
  const clean = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();
  const dupIds = new Set<string>();
  for (const a of state.teams) for (const b of state.teams)
    if (a.id !== b.id && a.competitionId === b.competitionId && clean(names[a.id] ?? '') && clean(names[a.id]) === clean(names[b.id] ?? '')) dupIds.add(a.id);
  const empty = state.teams.some((t: any) => !clean(names[t.id] ?? ''));
  const changed = state.teams.some((t: any) => (names[t.id] ?? '').trim() !== t.name);
  const save = async () => {
    setBusy(true);
    try {
      onState(await put(`/api/t/${slug}/teams`, { teams: state.teams.map((t: any) => ({ id: t.id, name: names[t.id] })) }));
      toast('Teamnamen gespeichert'); onClose();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  const inGroup = new Set(state.groups.flatMap((g: any) => g.teamIds));
  return (
    <Sheet open onClose={onClose} label="Teams umbenennen" wide>
      <PageTitle title="Teams umbenennen" sub="Spiele, Ergebnisse und Tabellen bleiben erhalten. Die Live-Ansicht zeigt die neuen Namen sofort – ein schon gedruckter Aushang muss neu gedruckt werden." />
      <div class="cols-auto">
        {state.competitions.map((c: any) => {
          const groups = state.groups.filter((g: any) => g.competitionId === c.id);
          const rest = state.teams.filter((t: any) => t.competitionId === c.id && !inGroup.has(t.id));
          const blocks: { key: string; title: string; ids: string[] }[] = [...groups.map((g: any) => ({ key: g.id, title: `Gruppe ${g.name}`, ids: g.teamIds as string[] })), ...(rest.length ? [{ key: 'rest', title: 'Ohne Gruppe', ids: rest.map((t: any) => t.id) }] : [])];
          return (
            <div class="stack" key={c.id}>
              <div class="headline" style={{ color: c.color }}>{c.name}</div>
              {blocks.map((b) => (
                <div class="stack" key={b.key}>
                  <div class="caption">{b.title}</div>
                  {b.ids.map((id: string) => (
                    <input key={id} class={`input${dupIds.has(id) || !clean(names[id] ?? '') ? ' invalid' : ''}`} value={names[id] ?? ''} maxLength={50}
                      onInput={(e) => setNames({ ...names, [id]: e.currentTarget.value })} data-testid={`team-name-${id}`} />
                  ))}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {(dupIds.size > 0 || empty) && <p class="subhead" style={{ color: 'var(--accent)', marginTop: '16px' }}>{empty ? 'Jedes Team braucht einen Namen.' : 'Zwei Teams im selben Wettbewerb haben denselben Namen.'}</p>}
      <BottomBar><Cta label="Speichern" icon="check" disabled={!changed || empty || dupIds.size > 0} busy={busy} onClick={save} testId="teams-save" /></BottomBar>
    </Sheet>
  );
}

function InfoSheet({ state, slug, onState, onClose }: { state: any; slug: string; onState: (s: any) => void; onClose: () => void }) {
  const [name, setName] = useState(state.tournament.name);
  const [date, setDate] = useState(state.tournament.date ?? '');
  const [venue, setVenue] = useState(state.tournament.venue ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { onState(await put(`/api/t/${slug}/info`, { name, date: date || null, venue })); toast('Gespeichert'); onClose(); }
    catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} label="Turnier bearbeiten">
      <PageTitle title="Turnier bearbeiten" sub="Die Adresse der Live-Ansicht und der QR-Code bleiben gleich." />
      <div class="stack">
        <Field label="Name"><input class="input input-big" value={name} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()} data-testid="info-name" /></Field>
        <Field label="Datum"><input class="input" type="date" value={date} onInput={(e) => setDate(e.currentTarget.value)} /></Field>
        <Field label="Ort"><input class="input" value={venue} onInput={(e) => setVenue(e.currentTarget.value)} placeholder="z. B. Sporthalle" /></Field>
      </div>
      <BottomBar><Cta label="Speichern" icon="check" disabled={!name.trim()} busy={busy} onClick={save} testId="info-save" /></BottomBar>
    </Sheet>
  );
}
