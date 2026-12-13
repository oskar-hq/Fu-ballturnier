import { useEffect, useState } from 'preact/hooks';
import { get, post } from '../lib/api.ts';
import { BottomBar, BackButton, Cta, ErrorPage, Loading, PageTitle, toast, useTitle } from '../ui.tsx';

export function SystemPage() {
  useTitle('System');
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => get('/api/system').then(setInfo).catch((e) => setError(e.message));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);
  if (error) return <ErrorPage message={error} />;
  if (!info) return <Loading />;
  const up = info.uptime > 3600 ? `${Math.floor(info.uptime / 3600)} Std.` : `${Math.floor(info.uptime / 60)} Min.`;
  return (
    <div class="page step-enter">
      <PageTitle eyebrow="Verwaltung" title="System" />
      <div class="kv"><span>Version</span><span class="num">{info.version}</span></div>
      <div class="kv"><span>Läuft seit</span><span>{up}</span></div>
      <div class="kv"><span>Zuschauer verbunden</span><span class="num">{info.listeners}</span></div>
      <div class="kv"><span>Accounts</span><span class="num">{info.counts.users}</span></div>
      <div class="kv"><span>Turniere</span><span class="num">{info.counts.tournaments}</span></div>
      {info.update && (
        <div class="section">
          <div class="headline section-title">Letztes Update</div>
          <div class="kv"><span>Status</span><span>{info.update.status}</span></div>
          {info.update.message && <p class="subhead">{info.update.message}</p>}
          {info.update.at && <p class="caption">{new Date(info.update.at).toLocaleString('de-DE')}</p>}
        </div>
      )}
      <p class="caption" style={{ marginTop: '32px' }}>Das Update holt die neueste Version aus dem Repository, baut sie und startet die App neu. Klappt etwas nicht, läuft die alte Version weiter. Nicht während eines laufenden Turniers drücken.</p>
      <BottomBar>
        <BackButton to="/turniere" />
        <Cta label="Update holen" icon="refresh" busy={busy} onClick={async () => {
          if (!confirm('Jetzt aktualisieren? Die App ist dabei kurz nicht erreichbar.')) return;
          setBusy(true);
          try { const r = await post('/api/system/update'); toast(r.message); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
        }} />
      </BottomBar>
    </div>
  );
}
