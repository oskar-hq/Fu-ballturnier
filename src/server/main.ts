// Einstiegspunkt: ein Prozess, eine SQLite-Datei.

import { createServer } from 'node:http';
import { cleanupSessions } from './auth.ts';
import { createApp } from './app.ts';
import { config, version } from './config.ts';
import { dbFile, openDb } from './db.ts';
import { closeAll } from './sse.ts';

const db = openDb(dbFile(config.dataDir));
cleanupSessions(db);
setInterval(() => cleanupSessions(db), 6 * 3600_000).unref();

const server = createServer(createApp(db));
server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;
server.requestTimeout = 0; // SSE-Verbindungen laufen unbegrenzt

server.listen(config.port, config.host, () => {
  console.log(`Turnier-App ${version()} läuft auf http://${config.host}:${config.port} (Daten: ${config.dataDir})`);
});

function shutdown() {
  console.log('Beende …');
  closeAll();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
