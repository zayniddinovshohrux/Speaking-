// Zero-setup local database.
//
// Development:
// - Uses an existing local MongoDB when available.
// - Otherwise starts an embedded MongoDB.
//
// Production:
// - Requires MONGODB_URI.
// - Connects only to the configured MongoDB.
// - Never starts an embedded/local fallback.

import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import mongoose from 'mongoose';

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/speaking_plus';
const CONNECTION_TIMEOUT = 15000;

function parse(uri) {
  try {
    const parsed = new URL(uri);

    return {
      host: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port || 27017),
      db: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    };
  } catch {
    return {
      host: '127.0.0.1',
      port: 27017,
      db: 'speaking_plus',
    };
  }
}

function canConnect(host, port, timeout = 1000) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });

    const done = (result) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}
  
async function verifyMongoConnection(uri) {
  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: CONNECTION_TIMEOUT,
      connectTimeoutMS: CONNECTION_TIMEOUT,
    });

    await mongoose.disconnect();

    return true;
  } catch (error) {
    await mongoose.disconnect().catch(() => {});

    throw new Error(
      `MongoDB connection failed: ${error.message}`
    );
  }
}

export async function ensureMongo() {
  const isProduction = process.env.NODE_ENV === 'production';
  const configuredUri = process.env.MONGODB_URI?.trim();

  // Production must always have an explicitly configured database.
  if (isProduction && !configuredUri) {
    throw new Error(
      'MONGODB_URI is missing. Configure it in the production environment.'
    );
  }

  const uri = configuredUri || DEFAULT_URI;

  // Production: connect only to the configured database.
  if (isProduction) {
    await verifyMongoConnection(uri);

    console.log('Production MongoDB connection verified.');

    return {
      uri,
      stop: async () => {},
    };
  }

  // Development: Atlas or another remote MongoDB.
  if (
    uri.startsWith('mongodb+srv://') ||
    !['127.0.0.1', 'localhost'].includes(parse(uri).host)
  ) {
    await verifyMongoConnection(uri);

    console.log('Remote MongoDB connection verified.');

    return {
      uri,
      stop: async () => {},
    };
  }

  // Development: use an existing local MongoDB if available.
  const { host, port, db } = parse(uri);

  if (await canConnect(host, port)) {
    console.log(`Using existing MongoDB at ${host}:${port}.`);

    return {
      uri,
      stop: async () => {},
    };
  }

  // Development only: start embedded MongoDB.
  let MongoMemoryServer;

  try {
    ({ MongoMemoryServer } = await import('mongodb-memory-server'));
  } catch {
    throw new Error(
      'Embedded MongoDB is not installed. Run npm install.'
    );
  }

  const dbPath =
    process.env.SPEAKING_DB_DIR ||
    path.join(os.homedir(), '.speaking-plus', 'local-db');

  await fs.mkdir(dbPath, { recursive: true });

  console.log('Starting embedded development MongoDB...');

  const server = await MongoMemoryServer.create({
    instance: {
      port,
      dbPath,
      storageEngine: 'wiredTiger',
    },
  });

  const baseUri = server.getUri().replace(/\/?$/, '/');
  const localUri = `${baseUri}${db || 'speaking_plus'}`;

  console.log(`Development MongoDB ready at ${localUri}.`);

  return {
    uri: localUri,
    stop: async () => {
      await server.stop().catch(() => {});
    },
  };
}