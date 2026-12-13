// Schiri-Ansicht: geheimer Link pro Halle, kein Login, nur Spiele dieser Halle.
import { useEffect, useRef, useState } from 'preact/hooks';
import { get } from '../lib/api.ts';
import { useQueue } from '../lib/queue.ts';
import { hallFocus, MatchMeta, MatchRow, type LiveMatch, type PublicState } from '../components.tsx';
import { ErrorPage, Loading, PageTitle, Sheet, useTitle } from '../ui.tsx';
import { applyPending, MatchControl, SyncBadge } from './admin.tsx';
import { teamName } from '../lib/format.ts';

export function RefereePage({ token }: { token: string }) {
  const [state, setState] = useState<(PublicState & { hallId: string; hallName: string }) | null>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<string | null>(null);
  const versionRef = useRef(0);
  const queue = useQueue(`schiri:${token}`, `/api/s/${token}/ops`, (d) => { if (d.state) { setState(d.state); versionRef.current = d.state.version; } });
  useTitle(state ? `Schiri · ${state.hallName}` : 'Schiri');

  const load = () => get(`/api/s/${token}`).then((s) => { setState(s); versionRef.current = s.version; }).catch((e) => { if (!versionRef.current) setError(e.message); });
  useEffect(() => { load(); }, [token]);
  useEffect(() => {
    if (!state) return;
    const es = new EventSource(`/api/public/${state.tournament.slug}/events`);
    es.addEventListener('state', (e) => { const v = JSON.parse((e as MessageEvent).data).version; if (v > versionRef.current) load(); });
    return () => es.close();
  }, [state?.tournament.slug]);

  if (error) return <ErrorPage message={error} />;
  if (!state) return <Loading />;
  const s = applyPending(state, queue.pending);
  const { current } = hallFocus(s, s.hallId);
  const hallMatches = s.matches.filter((m) => m.hallId === s.hallId).sort((a, b) => a.kickoff - b.kickoff);
  const editing = hallMatches.find((m) => m.id === edit);
  const send = (op: any) => queue.send(op);

  return (
    <div class="page">
      <div class="spread"><span class="eyebrow">{s.tournament.name} · Schiri</span><SyncBadge status={queue.status} count={queue.pending.length} error={queue.lastError} /></div>
      <h1 class="title-l" style={{ marginTop: '8px' }}>{s.hallName}</h1>
      {queue.lastError && <div class="notice warn" style={{ marginTop: '16px' }}><div class="headline">Eingabe abgelehnt</div><p style={{ margin: '4px 0 0' }}>{queue.lastError}</p><button class="text-btn" onClick={queue.clearError}>OK</button></div>}
      {current ? (
        <div class={`match-card${current.status === 'laeuft' ? ' live' : ''}`} style={{ marginTop: '32px' }} key={current.id}>
          <MatchMeta s={s} m={current} showHall={false} />
          <div style={{ marginTop: '8px' }}><MatchControl s={s} m={current} send={send} /></div>
        </div>
      ) : <p class="subhead" style={{ marginTop: '32px' }}>Alle Spiele dieser Halle sind beendet. Danke!</p>}
      <section class="section">
        <h2 class="headline section-title">Alle Spiele in dieser Halle</h2>
        {hallMatches.map((m: LiveMatch) => <MatchRow key={m.id} s={s} m={m} showHall={false} onClick={() => setEdit(m.id)} />)}
      </section>
      <Sheet open={!!editing} onClose={() => setEdit(null)} label="Spiel">
        {editing && (
          <>
            <MatchMeta s={s} m={editing} showHall={false} />
            <PageTitle title={`${teamName(s, editing.homeTeamId, editing.homeSrc)} – ${teamName(s, editing.awayTeamId, editing.awaySrc)}`} />
            <MatchControl s={s} m={editing} send={send} />
          </>
        )}
      </Sheet>
    </div>
  );
}
