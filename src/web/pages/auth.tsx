import { useEffect, useState } from 'preact/hooks';
import { get, post } from '../lib/api.ts';
import { navigate } from '../lib/router.ts';
import { BottomBar, Cta, Field, Icon, PageTitle, useTitle } from '../ui.tsx';

export interface Me { id: number; email: string; name: string; isAdmin: boolean }

let cached: Me | null | undefined;
const listeners = new Set<(m: Me | null) => void>();
export function setMe(m: Me | null) { cached = m; listeners.forEach((l) => l(m)); }

export function useMe(): { me: Me | null | undefined } {
  const [me, setState] = useState<Me | null | undefined>(cached);
  useEffect(() => {
    listeners.add(setState);
    if (cached === undefined) get('/api/auth/me').then((r) => setMe(r.user)).catch(() => setMe(null));
    return () => { listeners.delete(setState); };
  }, []);
  return { me };
}

export function Landing() {
  useTitle('');
  const { me } = useMe();
  useEffect(() => { if (me) navigate('/turniere', true); }, [me]);
  return (
    <div class="page narrow step-enter">
      <span class="eyebrow">Turnierplaner</span>
      <h1 class="display" style={{ marginTop: '8px' }}>Dein Turnier. Live auf jedem Handy.</h1>
      <p class="subhead" style={{ marginTop: '20px', fontSize: '17px', lineHeight: '24px' }}>
        Gib einmal Teams, Gruppen und Zeiten ein. Die App baut den Spielplan, rechnet Tabellen und Endrunde selbst und zeigt alles live – auf dem Handy und am Beamer.
      </p>
      <div class="section stack">
        <div class="row"><span class="icon-circle" style={iconStyle}><Icon name="calendar" size={15} stroke={2.5} /></span><span class="headline">Spielplan nach deinen Regeln</span></div>
        <div class="row"><span class="icon-circle" style={iconStyle}><Icon name="ball" size={15} stroke={2.5} /></span><span class="headline">Ergebnisse mit einem Daumen eintragen</span></div>
        <div class="row"><span class="icon-circle" style={iconStyle}><Icon name="trophy" size={15} stroke={2.5} /></span><span class="headline">Halbfinals und Finale setzen sich selbst</span></div>
      </div>
      <BottomBar>
        <a class="btn light" href="/anmelden" style={{ height: '64px' }}>Anmelden</a>
        <Cta label="Account erstellen" onClick={() => navigate('/registrieren')} />
      </BottomBar>
    </div>
  );
}
const iconStyle = { width: '28px', height: '28px', borderRadius: '50%', background: 'var(--ink)', color: '#fff', display: 'grid', placeItems: 'center', marginRight: '20px' };

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  useTitle(mode === 'login' ? 'Anmelden' : 'Registrieren');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [website, setWebsite] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);

  const submit = async (e?: Event) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await post(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { email, password, name, website });
      setMe(r.user);
      const next = new URLSearchParams(location.search).get('weiter');
      navigate(next && next.startsWith('/') ? next : '/turniere', true);
    } catch (err) {
      setError((err as Error).message);
      setShake(true);
      setTimeout(() => setShake(false), 400);
    } finally {
      setBusy(false);
    }
  };

  const valid = /\S+@\S+\.\S+/.test(email) && password.length >= (mode === 'register' ? 8 : 1);
  return (
    <form class="page narrow step-enter" onSubmit={submit}>
      <PageTitle
        eyebrow="Turnierplaner"
        title={mode === 'login' ? 'Willkommen zurück' : 'Erstelle deinen Account'}
        sub={mode === 'login' ? 'Melde dich an, um deine Turniere zu verwalten.' : 'Damit kannst du Turniere vorbereiten und am Turniertag sofort loslegen.'}
      />
      <div class={`stack${shake ? ' shake' : ''}`}>
        {mode === 'register' && (
          <Field label="Dein Name">
            <input class="input" name="name" autocomplete="name" value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="z. B. Oskar" />
          </Field>
        )}
        <Field label="E-Mail">
          <input class="input" name="email" type="email" autocomplete="email" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
        </Field>
        <Field label={mode === 'register' ? 'Passwort (mindestens 8 Zeichen)' : 'Passwort'}>
          <input class="input" name="password" type="password" autocomplete={mode === 'login' ? 'current-password' : 'new-password'} required value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
        </Field>
        <input class="hp" tabIndex={-1} autocomplete="off" name="website" value={website} onInput={(e) => setWebsite(e.currentTarget.value)} aria-hidden="true" />
        {error && <p class="error-text" role="alert">{error}</p>}
      </div>
      <p class="caption" style={{ marginTop: '32px' }}>
        {mode === 'login' ? (
          <>Noch kein Account? <a href="/registrieren">Jetzt erstellen</a>. Passwort vergessen? Die Person, die den Server betreibt, kann es zurücksetzen.</>
        ) : (
          <>Schon registriert? <a href="/anmelden">Anmelden</a></>
        )}
      </p>
      <BottomBar>
        <Cta type="submit" label={mode === 'login' ? 'Anmelden' : 'Account erstellen'} disabled={!valid} busy={busy} testId="auth-submit" />
      </BottomBar>
    </form>
  );
}
