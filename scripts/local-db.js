// Zero-setup local database.
//
// The demo should run on a laptop without asking the user to install MongoDB.
// If a MongoDB is already listening on the configured host/port we use it. If
// not, we start an embedded MongoDB (mongodb-memory-server) on the same port
// with a persistent dbPath, so `npm run seed` and `npm run dev` see the same
// data and it survives a restart.
//
// The embedded server is a development convenience only. Production always
// uses the real MONGODB_URI.
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/speaking_plus';

function parse(uri) {
  try {
    const u = new URL(uri);
    const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
    return { host: u.hostname || '127.0.0.1', port: Number(u.port || 27017), db };
  } catch {
    return { host: '127.0.0.1', port: 27017, db: '' };
  }
}

function canConnect(host, port, timeout = 700) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok) => { socket.removeAllListeners(); socket.destroy(); resolve(ok); };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/**
 * Make sure a MongoDB is reachable. Returns { uri, stop }.
 * `stop` is a no-op when an external MongoDB was already running.
 */
export async function ensureMongo() {
  const uri = process.env.MONGODB_URI || DEFAULT_URI;
  const { host, port, db: dbName } = parse(uri);
  const local = host === '127.0.0.1' || host === 'localhost';

  if (await canConnect(host, port)) return { uri, stop: async () => {} };
  if (!local) {
    throw new Error(
      `Cannot reach MongoDB at ${host}:${port}. Start it, or point MONGODB_URI at a running server.`,
    );
  }

  let MongoMemoryServer;
  try {
    ({ MongoMemoryServer } = await import('mongodb-memory-server'));
  } catch {
    throw new Error(
      'No MongoDB is running and the embedded fallback is not installed.\n' +
      'Run: npm install\n' +
      'Or start MongoDB yourself, then retry.',
    );
  }

  // Keep the development database outside the project tree: it is a few hundred
  // megabytes and must never end up in a ZIP, a commit, or a workspace backup.
  const dbPath = process.env.SPEAKING_DB_DIR || path.join(os.homedir(), '.speaking-plus', 'local-db');
  await fs.mkdir(dbPath, { recursive: true });
  console.log(`\n  No MongoDB found on ${host}:${port}. Starting a local development database…`);
  console.log('  (First run downloads the MongoDB binary once, then it is cached.)\n');

  const server = await MongoMemoryServer.create({
    instance: { port, dbPath, storageEngine: 'wiredTiger' },
  });

  console.log(`  Development database ready at ${server.getUri()} — data is kept in ${dbPath}\n`);
  // getUri() ends at the port; keep the database name from MONGODB_URI so the
  // server and the seed always talk to the same database.
  const base = server.getUri().replace(/\/?$/, '/');
  return {
    uri: `${base}${dbName || 'speaking_plus'}`,
    stop: async () => { await server.stop().catch(() => {}); },
  };
}
