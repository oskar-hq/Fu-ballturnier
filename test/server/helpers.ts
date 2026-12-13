import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/server/app.ts';
import { openDb, type DB } from '../../src/server/db.ts';

export interface TestServer {
  url: string;
  db: DB;
  server: Server;
  close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  const db = openDb(':memory:');
  const server = createServer(createApp(db));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    db,
    server,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

/** Kleiner Client mit Cookie-Speicher */
export class Client {
  cookie = '';
  base: string;
  /** Jeder Client bekommt eine eigene (simulierte) IP, damit Rate-Limits Tests nicht stören */
  ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  constructor(base: string) { this.base = base; }
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': this.ip, ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  }
  get(p: string) { return this.req('GET', p); }
  post(p: string, b: unknown = {}) { return this.req('POST', p, b); }
  put(p: string, b: unknown) { return this.req('PUT', p, b); }
  del(p: string) { return this.req('DELETE', p); }
}

let opCounter = 0;
export const opId = () => `op-test-${Date.now().toString(36)}-${(++opCounter).toString(36)}`;
