// Zero-setup local database.
// Local development can use an embedded MongoDB.
// Production uses the configured MongoDB URI directly.

import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import mongoose from 'mongoose';

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/speaking_plus';

function parse(uri) {
  try {
    const u = new URL(uri);
    const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
    return {
      host: u.hostname || '127.0.0.1',
      port: Number(u.port || 27017),
      db,
    };
  } catch {
    return { host: '127.0.0.1', port: 27017, db: '' };
  }
}

function canConnect(host, port, timeout = 700) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });

    const done = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export async function ensureMongo() {
  const uri = process.env.MONGODB_URI || DEFAULT_URI;

  // Atlas SRV: let the MongoDB driver resolve DNS SRV and connect.
  if (uri.startsWith('mongodb+srv://')) {
    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 10000,
      });

      await mongoose.disconnect();

      return {
        uri,
        stop: async () => {},
      };
    } catch (err) {
      throw new Error(`MongoDB Atlas connection failed: ${err.message}`);
    }
  }

  const { host, port, db: dbName } = parse(uri);
  const local = host === '127.0.0.1' || host === 'localhost';

  if (await canConnect(host, port)) {
    return { uri, stop: async () => {} };
  }

  if (!local) {
    throw new Error(`Cannot reach MongoDB at ${host}:${port}.`);
  }

  let MongoMemoryServer;

  try {
    ({ MongoMemoryServer } = await import('mongodb-memory-server'));
  } catch {
    throw new Error('Embedded MongoDB is not installed.');
  }

  const dbPath =
    process.env.SPEAKING_DB_DIR ||
    path.join(os.homedir(), '.speaking-plus', 'local-db');

  await fs.mkdir(dbPath, { recursive: true });

  console.log(`Starting local development database on ${host}:${port}...`);

  const server = await MongoMemoryServer.create({
    instance: { port, dbPath, storageEngine: 'wiredTiger' },
  });

  const base = server.getUri().replace(/\/?$/, '/');

  return {
    uri: `${base}${dbName || 'speaking_plus'}`,
    stop: async () => {
      await server.stop().catch(() => {});
    },
  };
}