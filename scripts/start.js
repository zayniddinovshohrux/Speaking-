// Production-style start: one process, one port, serving dist/ + the API.
//
// Used by `npm start` and by hosting that runs a single Node service. If no
// MongoDB is reachable and MONGODB_URI points at localhost, start the embedded
// development database so a self-contained demo boots without extra setup.
// With a real MONGODB_URI (any non-local host) this only verifies reachability.
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { ensureMongo } from './local-db.js';

let db;
try {
  db = await ensureMongo();
} catch (err) {
  console.error(`\n  Cannot start: ${err.message}\n`);
  process.exit(1);
}

const child = spawn('node', ['server/src/index.js'], {
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'production', MONGODB_URI: db.uri },
});

const stop = async (code) => {
  await db.stop();
  process.exit(code ?? 0);
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
child.on('exit', (code) => stop(code));
