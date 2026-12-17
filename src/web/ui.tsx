// UI-Bausteine nach DESIGN.md
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { navigate } from './lib/router.ts';

// ---------------------------------------------------------------- Icons (Linien, 2px, im Stil von Lucide)
const paths: Record<string, JSX.Element> = {
  chevronLeft: <path d="M15 18l-6-6 6-6" />,
  chevronRight: <path d="M9 18l6-6-6-6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  check: <path d="M20 6L9 17l-5-5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  x: <path d="M18 6L6 18M6 6l12 12" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  table: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16" /></>,
  trophy: <><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0V4z" /><path d="M17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3" /></>,
  share: <><path d="M4 12v7a2 2 0 002 2h12a2 2 0 002-2v-7" /><path d="M16 6l-4-4-4 4M12 2v13" /></>,
  history: <><path d="M3 12a9 9 0 109-9 9.7 9.7 0 00-6.7 2.7L3 8" /><path d="M3 3v5h5M12 7v5l4 2" /></>,
  edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></>,
  users: <><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" /></>,
  whistle: <><circle cx="9" cy="14" r="6" /><path d="M13 9l8-5v5h-8" /></>,
  printer: <><path d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></>,
  screen: <><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></>,
  phone: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M11 18h2" /></>,
  lock: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></>,
  unlock: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 017.7-1.5" /></>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></>,
  logout: <><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" /></>,
  dice: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M8 8h.01M16 16h.01M12 12h.01" /></>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
  repeat: <><path d="M17 1l4 4-4 4" /><path d="M3 11V9a4 4 0 014-4h14M7 23l-4-4 4-4" /><path d="M21 13v2a4 4 0 01-4 4H3" /></>,
  swap: <path d="M7 16V4M3 8l4-4 4 4M17 8v12M21 16l-4 4-4-4" />,
  alert: <><path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" /><path d="M12 9v4M12 17h.01" /></>,
  play: <path d="M6 4l14 8-14 8z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  refresh: <><path d="M23 4v6h-6M1 20v-6h6" /><path d="M3.5 9a9 9 0 0114.8-3.4L23 10M1 14l4.7 4.4A9 9 0 0020.5 15" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z" /></>,
  ball: <><circle cx="12" cy="12" r="9" /><path d="M12 7l4 3-1.5 4.5h-5L8 10z" /></>,
};

export function Icon({ name, size = 20, stroke = 2 }: { name: keyof typeof paths | string; size?: number; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

// ---------------------------------------------------------------- Bottom-Bar, Zurück, CTA
export function BottomBar({ children, class: cls }: { children: ComponentChildren; class?: string }) {
  return (
    <div class={`bottom-bar${cls ? ` ${cls}` : ''}`}>
      <div class="bottom-bar-inner">{children}</div>
    </div>
  );
}

export function BackButton({ to, onClick, label = 'Zurück' }: { to?: string; onClick?: () => void; label?: string }) {
  return (
    <button class="back-btn" aria-label={label} onClick={() => (onClick ? onClick() : to ? navigate(to) : history.back())}>
      <Icon name="chevronLeft" size={18} stroke={2.5} />
    </button>
  );
}

export function Cta({ label, onClick, disabled, icon = 'chevronRight', ink, full, type = 'button', busy, testId }: {
  label: string; onClick?: () => void; disabled?: boolean; icon?: string; ink?: boolean; full?: boolean; type?: 'button' | 'submit'; busy?: boolean; testId?: string;
}) {
  const [pulse, setPulse] = useState(false);
  const prev = useRef(disabled);
  useEffect(() => {
    if (prev.current && !disabled) { setPulse(true); setTimeout(() => setPulse(false), 400); }
    prev.current = disabled;
  }, [disabled]);
  return (
    <button type={type} data-testid={testId} class={`cta${ink ? ' ink' : ''}${full ? ' full' : ''}${pulse ? ' pulse' : ''}`} disabled={disabled || busy} onClick={onClick}>
      <span>{busy ? 'Moment …' : label}</span>
      <Icon name={icon} size={18} stroke={2.5} />
    </button>
  );
}

// ---------------------------------------------------------------- Sheet (von unten, ziehbar)
export function Sheet({ open, onClose, children, label, wide }: { open: boolean; onClose: () => void; children: ComponentChildren; label?: string; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const drag = useRef<{ y0: number; t0: number; dy: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setClosing(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);

  const close = () => {
    setClosing(true);
    setTimeout(() => { setClosing(false); onClose(); }, reduced() ? 150 : 280);
  };

  const onDown = (e: PointerEvent) => {
    drag.current = { y0: e.clientY, t0: performance.now(), dy: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (ref.current) ref.current.style.transition = 'none';
  };
  const onMove = (e: PointerEvent) => {
    if (!drag.current || !ref.current) return;
    let dy = e.clientY - drag.current.y0;
    if (dy < 0) dy = -Math.sqrt(-dy) * 2; // Gummiband nach oben
    drag.current.dy = dy;
    ref.current.style.transform = `translateY(${dy}px)`;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !ref.current) return;
    const h = ref.current.offsetHeight;
    const v = d.dy / Math.max(1, performance.now() - d.t0) * 1000;
    ref.current.style.transition = 'transform 450ms var(--ease-sheet)';
    if (d.dy > h * 0.3 || v > 500) close();
    else ref.current.style.transform = '';
  };

  if (!open) return null;
  return (
    <>
      <div class={`sheet-backdrop${closing ? ' closing' : ''}`} onClick={close} />
      <div ref={ref} class={`sheet${wide ? ' wide-sheet' : ''}${closing ? ' closing' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        <button class="sheet-close" onClick={close} aria-label="Schließen"><Icon name="x" size={18} /></button>
        <div class="grabber-zone" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div class="grabber" />
        </div>
        {children}
      </div>
    </>
  );
}

export function reduced() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// ---------------------------------------------------------------- Toggle
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      class={`toggle${on ? ' on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => { onChange(!on); haptic(); }}
    />
  );
}

export function haptic(pattern: number | number[] = 8) {
  try { navigator.vibrate?.(pattern); } catch { /* nicht unterstützt */ }
}

// ---------------------------------------------------------------- Toast
let toastSet: ((t: { text: string; error?: boolean; id: number } | null) => void) | null = null;
let toastTimer: number | null = null;
export function toast(text: string, error = false) {
  if (!toastSet) return;
  toastSet({ text, error, id: Date.now() });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastSet?.(null), 2500);
  if (error) haptic([30, 40, 30]);
}

export function ToastHost() {
  const [t, setT] = useState<{ text: string; error?: boolean; id: number } | null>(null);
  useEffect(() => { toastSet = setT; return () => { toastSet = null; }; }, []);
  if (!t) return null;
  return (
    <div key={t.id} class={`toast${t.error ? ' error' : ''}`} role="status">
      <span class="toast-icon"><Icon name={t.error ? 'alert' : 'check'} size={16} stroke={3} /></span>
      {t.text}
    </div>
  );
}

// ---------------------------------------------------------------- Listenzeile
export function ListRow({ icon, title, subtitle, onClick, href, variant, right, testId }: {
  icon?: string; title: ComponentChildren; subtitle?: ComponentChildren; onClick?: () => void; href?: string; variant?: 'danger' | 'support'; right?: ComponentChildren; testId?: string;
}) {
  const inner = (
    <>
      {icon && <span class={`icon-circle${variant === 'danger' ? ' red' : variant === 'support' ? ' blue' : ''}`}><Icon name={icon} size={15} stroke={2.5} /></span>}
      <span class="grow">
        <span class="headline" style={{ display: 'block' }}>{title}</span>
        {subtitle && <span class="subhead" style={{ display: 'block', marginTop: '6px' }}>{subtitle}</span>}
      </span>
      {right}
      {variant !== 'danger' && (onClick || href) && <span class="chev"><Icon name="chevronRight" size={14} stroke={2.5} /></span>}
    </>
  );
  const cls = `list-row pressable${variant ? ' ' + variant : ''}`;
  if (href) return <a class={cls} href={href} data-testid={testId}>{inner}</a>;
  return <button class={cls} onClick={onClick} data-testid={testId}>{inner}</button>;
}

// ---------------------------------------------------------------- Odometer (Ziffern rollen einzeln)
export function Odometer({ value }: { value: number | string }) {
  const s = String(value);
  return (
    <span class="odo" aria-label={s}>
      {s.split('').map((ch, i) => {
        if (!/\d/.test(ch)) return <span key={`c${i}`}>{ch}</span>;
        const d = Number(ch);
        return (
          <span class="odo-digit" key={`${s.length - i}`} aria-hidden="true">
            <span class="odo-col" style={{ transform: `translateY(-${d}em)`, transitionDelay: `${i * 20}ms` }}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <span key={n}>{n}</span>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

// ---------------------------------------------------------------- Kleinkram
export function PageTitle({ eyebrow, title, sub }: { eyebrow?: ComponentChildren; title: ComponentChildren; sub?: ComponentChildren }) {
  return (
    <header class="page-title">
      {eyebrow && <span class="eyebrow">{eyebrow}</span>}
      <h1 class="title-l">{title}</h1>
      {sub && <p class="subhead" style={{ marginTop: '12px' }}>{sub}</p>}
    </header>
  );
}

export function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label subhead">{label}</span>
      {children}
    </label>
  );
}

export function Loading() {
  return <div class="page"><p class="subhead">Lädt …</p></div>;
}

export function ErrorPage({ message }: { message: string }) {
  return (
    <div class="page">
      <PageTitle title="Das hat nicht geklappt" sub={message} />
      <a class="btn light" href="/">Zur Startseite</a>
    </div>
  );
}

export function useTitle(t: string) {
  useEffect(() => { document.title = t ? `${t} · Turnier` : 'Turnier'; }, [t]);
}
