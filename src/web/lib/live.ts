// Live-Zustand per Server-Sent Events (verbindet sich selbst neu).
import { useEffect, useState } from 'preact/hooks';

export function useLiveState<T>(slug: string): { state: T | null; connected: boolean; error: string | null } {
  const [state, setState] = useState<T | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let es: EventSource | null = null;
    let stopped = false;
    let retry: number | null = null;
    const open = () => {
      es = new EventSource(`/api/public/${encodeURIComponent(slug)}/events`);
      es.addEventListener('state', (e) => {
        setState(JSON.parse((e as MessageEvent).data));
        setConnected(true);
        setError(null);
      });
      es.onerror = async () => {
        setConnected(false);
        // Turnier gibt es nicht (mehr)? Dann nicht endlos versuchen.
        const r = await fetch(`/api/public/${encodeURIComponent(slug)}`).catch(() => null);
        if (r && r.status === 404) {
          es?.close();
          setError((await r.json().catch(() => ({}))).error ?? 'Turnier nicht gefunden.');
        } else if (es?.readyState === EventSource.CLOSED && !stopped) {
          retry = window.setTimeout(open, 3000);
        }
      };
    };
    open();
    return () => { stopped = true; es?.close(); if (retry) clearTimeout(retry); };
  }, [slug]);
  return { state, connected, error };
}

/** Sekündlicher Takt (z. B. für Uhr und „läuft seit“) */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
