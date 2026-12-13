import { useEffect, useState } from 'preact/hooks';
import { del, get, post } from '../lib/api.ts';
import { formatDate } from '../lib/format.ts';
import { navigate } from '../lib/router.ts';
import { BottomBar, Cta, Field, ListRow, PageTitle, Sheet, toast, useTitle } from '../ui.tsx';
import { setMe, useMe } from './auth.tsx';

interface Item { slug: string; name: string; date: string | null; venue: string | null; status: string; wizardStep: number; role: string }

const STATUS: Record<string, string> = { entwurf: 'Entwurf', startklar: 'Startklar', live: 'Läuft', beendet: 'Beendet' };

export function TournamentList() {
  useTitle('Turniere');
  const { me } = useMe();
  const [items, setItems] = useState<Item[] | null>(null);
  const [sheet, setSheet] = useState<null | 'neu' | { dup: Item } | { menu: Item }>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => get('/api/tournaments').then((r) => setItems(r.tournaments)).catch((e) => {
    if (e.status === 401) navigate('/anmelden?weiter=/turniere', true);
  });
  useEffect(() => { load(); }, []);

  const create = async () => {
    setBusy(true);
    try {
      const r = await post('/api/tournaments', { name });
      navigate(`/t/${r.slug}/einrichten/1`);
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  const duplicate = async (it: Item) => {
    setBusy(true);
    try {
      const r = await post(`/api/tournaments/${it.slug}/duplicate`, { name });
      toast('Turnier kopiert');
      navigate(`/t/${r.slug}/einrichten/1`);
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  const remove = async (it: Item) => {
    if (!confirm(`„${it.name}“ endgültig löschen? Alle Ergebnisse gehen verloren.`)) return;
    await del(`/api/tournaments/${it.slug}`);
    setSheet(null);
    toast('Turnier gelöscht');
    load();
  };
  const logout = async () => {
    await post('/api/auth/logout');
    setMe(null);
    navigate('/', true);
  };

  const target = (it: Item) => (it.status === 'entwurf' ? `/t/${it.slug}/einrichten/${it.wizardStep}` : `/t/${it.slug}/admin`);

  return (
    <div class="page step-enter">
      <PageTitle eyebrow={me ? `Hallo ${me.name}` : ' '} title="Deine Turniere" />
      {items && !items.length && <p class="subhead">Noch keine Turniere. Leg dein erstes an – das dauert etwa 5 Minuten.</p>}
      <div class="stagger">
        {items?.map((it) => (
          <ListRow
            key={it.slug}
            icon={it.status === 'entwurf' ? 'settings' : it.status === 'beendet' ? 'trophy' : 'ball'}
            title={it.name}
            subtitle={[STATUS[it.status], formatDate(it.date), it.venue, it.role === 'helfer' ? 'Helfer' : ''].filter(Boolean).join(' · ')}
            href={target(it)}
            right={<button class="text-btn" aria-label="Mehr" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setName(`${it.name} (Kopie)`); setSheet({ menu: it }); }}>…</button>}
          />
        ))}
      </div>
      <div class="section">
        {me?.isAdmin && <ListRow icon="settings" title="System" subtitle="Version, Update" href="/system" />}
        <ListRow icon="logout" title="Abmelden" variant="danger" onClick={logout} />
      </div>

      <Sheet open={sheet === 'neu'} onClose={() => setSheet(null)} label="Neues Turnier">
        <PageTitle title="Neues Turnier" sub="Den Rest richtest du Schritt für Schritt ein." />
        <Field label="Name">
          <input class="input input-big" autoFocus placeholder="Schulturnier 2027" value={name} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()} />
        </Field>
        <BottomBar><Cta label="Erstellen" disabled={!name.trim()} busy={busy} onClick={create} testId="create-tournament" /></BottomBar>
      </Sheet>

      {sheet && typeof sheet === 'object' && 'menu' in sheet && (
        <Sheet open onClose={() => setSheet(null)} label="Turnier">
          <PageTitle eyebrow={STATUS[sheet.menu.status]} title={sheet.menu.name} />
          <ListRow icon="copy" title="Duplizieren" subtitle="Teams, Gruppen und Regeln übernehmen – ohne Ergebnisse. Ideal fürs nächste Jahr." onClick={() => setSheet({ dup: sheet.menu })} />
          {sheet.menu.status !== 'entwurf' && <ListRow icon="phone" title="Live-Ansicht öffnen" href={`/t/${sheet.menu.slug}/live`} />}
          {sheet.menu.role === 'besitzer' && <ListRow icon="x" title="Löschen" variant="danger" onClick={() => remove(sheet.menu)} />}
        </Sheet>
      )}
      {sheet && typeof sheet === 'object' && 'dup' in sheet && (
        <Sheet open onClose={() => setSheet(null)} label="Duplizieren">
          <PageTitle title="Turnier duplizieren" sub="Wie soll die Kopie heißen?" />
          <input class="input input-big" value={name} onInput={(e) => setName(e.currentTarget.value)} />
          <BottomBar><Cta label="Kopie anlegen" disabled={!name.trim()} busy={busy} onClick={() => duplicate(sheet.dup)} /></BottomBar>
        </Sheet>
      )}

      <BottomBar>
        <Cta label="Neues Turnier" icon="plus" onClick={() => { setName(''); setSheet('neu'); }} testId="new-tournament" />
      </BottomBar>
    </div>
  );
}
