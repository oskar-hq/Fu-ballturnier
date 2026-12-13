import { render } from 'preact';
import { matchPath, onLinkClick, usePath } from './lib/router.ts';
import { AdminPage } from './pages/admin.tsx';
import { AuthPage, Landing } from './pages/auth.tsx';
import { TournamentList } from './pages/list.tsx';
import { BeamerPage, FeaturedRedirect, LivePage } from './pages/public.tsx';
import { PrintPage } from './pages/print.tsx';
import { RefereePage } from './pages/referee.tsx';
import { SystemPage } from './pages/system.tsx';
import { Wizard } from './pages/wizard.tsx';
import { ErrorPage, ToastHost } from './ui.tsx';

function App() {
  const path = usePath();
  let p: Record<string, string> | null;
  let page;
  if (path === '/') page = <Landing />;
  else if (path === '/anmelden') page = <AuthPage mode="login" key="login" />;
  else if (path === '/registrieren') page = <AuthPage mode="register" key="reg" />;
  else if (path === '/turniere') page = <TournamentList />;
  else if (path === '/system') page = <SystemPage />;
  else if (path === '/live') page = <FeaturedRedirect view="live" />;
  else if (path === '/beamer') page = <FeaturedRedirect view="beamer" />;
  else if ((p = matchPath('/t/:slug/einrichten/:step', path))) page = <Wizard slug={p.slug} step={p.step} />;
  else if ((p = matchPath('/t/:slug/einrichten', path))) page = <Wizard slug={p.slug} step="1" />;
  else if ((p = matchPath('/t/:slug/admin', path))) page = <AdminPage slug={p.slug} key={p.slug} />;
  else if ((p = matchPath('/t/:slug/live', path))) page = <LivePage slug={p.slug} key={p.slug} />;
  else if ((p = matchPath('/t/:slug/beamer', path))) page = <BeamerPage slug={p.slug} key={p.slug} />;
  else if ((p = matchPath('/t/:slug/druck', path))) page = <PrintPage slug={p.slug} key={p.slug} />;
  else if ((p = matchPath('/s/:token', path))) page = <RefereePage token={p.token} />;
  else page = <ErrorPage message="Diese Seite gibt es nicht." />;
  return (
    <div onClick={onLinkClick as any}>
      {page}
      <ToastHost />
    </div>
  );
}

render(<App />, document.getElementById('app')!);
