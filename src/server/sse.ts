// Server-Sent Events: Zuschauer bekommen bei jeder Änderung den neuen Zustand.
// Heartbeat alle 20 s hält die Verbindung durch Cloudflare-Tunnel und Router offen.

import type { ServerResponse } from 'node:http';

const clients = new Map<string, Set<ServerResponse>>();
const pending = new Map<string, NodeJS.Timeout>();

export function subscribe(key: string, res: ServerResponse, initial: unknown) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  res.write(`event: state\ndata: ${JSON.stringify(initial)}\n\n`);
  let set = clients.get(key);
  if (!set) clients.set(key, (set = new Set()));
  set.add(res);
  res.on('close', () => {
    set!.delete(res);
    if (!set!.size) clients.delete(key);
  });
}

/** Zustand an alle Zuhörer eines Turniers senden (gebündelt, max. alle 150 ms). */
export function publish(key: string, build: () => unknown) {
  if (pending.has(key)) return;
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key);
      const set = clients.get(key);
      if (!set?.size) return;
      const data = `event: state\ndata: ${JSON.stringify(build())}\n\n`;
      for (const res of set) res.write(data);
    }, 150),
  );
}

export function listenerCount(key?: string) {
  if (key) return clients.get(key)?.size ?? 0;
  let n = 0;
  for (const s of clients.values()) n += s.size;
  return n;
}

const heartbeat = setInterval(() => {
  for (const set of clients.values()) for (const res of set) res.write(`: ping ${Date.now()}\n\n`);
}, 20_000);
heartbeat.unref();

export function closeAll() {
  for (const set of clients.values()) for (const res of set) res.end();
  clients.clear();
}
