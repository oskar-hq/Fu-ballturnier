// Offline-Warteschlange für Live-Eingaben.
// Jede Eingabe wird SOFORT lokal gespeichert (localStorage überlebt auch Neuladen/Akku-leer-Neustart),
// dann gesendet. Bei Verbindungsabbruch bleibt sie liegen und wird automatisch nachgesendet.
// Der Server erkennt doppelt gesendete Operationen an der op_id.

import { useEffect, useState } from 'preact/hooks';

export interface QueuedOp {
  opId: string;
  type: string;
  [k: string]: unknown;
}

export type SyncStatus = 'gespeichert' | 'sendet' | 'offline';

interface Queue {
  key: string;
  endpoint: string;
  ops: QueuedOp[];
  status: SyncStatus;
  lastError: string | null;
  listeners: Set<() => void>;
  onResponse?: (data: any) => void;
  sending: boolean;
  timer: number | null;
}

const queues = new Map<string, Queue>();

export function newOpId(): string {
  const rnd = crypto.getRandomValues(new Uint8Array(9));
  return 'op' + Date.now().toString(36) + Array.from(rnd, (b) => b.toString(16).padStart(2, '0')).join('');
}

function storageKey(key: string) {
  return `turnier-queue:${key}`;
}

function persist(q: Queue) {
  try { localStorage.setItem(storageKey(q.key), JSON.stringify(q.ops)); } catch { /* voll/privat */ }
}

function notify(q: Queue) {
  q.listeners.forEach((l) => l());
}

export function getQueue(key: string, endpoint: string): Queue {
  let q = queues.get(key);
  if (!q) {
    let ops: QueuedOp[] = [];
    try { ops = JSON.parse(localStorage.getItem(storageKey(key)) ?? '[]'); } catch { /* leer */ }
    q = { key, endpoint, ops, status: ops.length ? 'sendet' : 'gespeichert', lastError: null, listeners: new Set(), sending: false, timer: null };
    queues.set(key, q);
    if (ops.length) setTimeout(() => flush(q!), 50);
  }
  q.endpoint = endpoint;
  return q;
}

export function enqueue(q: Queue, op: Omit<QueuedOp, 'opId'>) {
  q.ops.push({ ...op, opId: newOpId() } as QueuedOp);
  persist(q);
  q.status = navigator.onLine ? 'sendet' : 'offline';
  notify(q);
  flush(q);
}

let backoff = 1000;

export async function flush(q: Queue) {
  if (q.sending || !q.ops.length) {
    if (!q.ops.length && q.status !== 'gespeichert') { q.status = 'gespeichert'; notify(q); }
    return;
  }
  q.sending = true;
  const batch = q.ops.slice(0, 50);
  try {
    const res = await fetch(q.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: batch }),
      credentials: 'same-origin',
    });
    if (res.status >= 500 || res.status === 0) throw new Error('Server nicht erreichbar');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Dauerhafte Fehler (z. B. abgemeldet): Warteschlange behalten, Status zeigen
      q.lastError = data.error ?? `Fehler ${res.status}`;
      q.status = 'offline';
      notify(q);
      q.sending = false;
      schedule(q, 5000);
      return;
    }
    const done = new Set(batch.map((o) => o.opId));
    q.ops = q.ops.filter((o) => !done.has(o.opId));
    persist(q);
    const failed = (data.results ?? []).filter((r: any) => !r.ok && !r.duplicate);
    q.lastError = failed.length ? failed.map((f: any) => f.error).join(' · ') : null;
    q.status = q.ops.length ? 'sendet' : 'gespeichert';
    backoff = 1000;
    q.onResponse?.(data);
    notify(q);
    q.sending = false;
    if (q.ops.length) flush(q);
  } catch {
    q.sending = false;
    q.status = 'offline';
    notify(q);
    schedule(q, backoff);
    backoff = Math.min(backoff * 2, 15000);
  }
}

function schedule(q: Queue, ms: number) {
  if (q.timer) clearTimeout(q.timer);
  q.timer = window.setTimeout(() => { q.timer = null; flush(q); }, ms);
}

window.addEventListener('online', () => queues.forEach((q) => flush(q)));
document.addEventListener('visibilitychange', () => { if (!document.hidden) queues.forEach((q) => flush(q)); });

export function useQueue(key: string, endpoint: string, onResponse: (data: any) => void) {
  const q = getQueue(key, endpoint);
  q.onResponse = onResponse;
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    q.listeners.add(l);
    return () => { q.listeners.delete(l); };
  }, [q]);
  return {
    pending: q.ops,
    status: q.status,
    lastError: q.lastError,
    clearError: () => { q.lastError = null; notify(q); },
    send: (op: Omit<QueuedOp, 'opId'>) => enqueue(q, op),
  };
}
