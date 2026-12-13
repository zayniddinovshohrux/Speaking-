import { spawn } from 'node:child_process';
import { ensureMongo } from './local-db.js';

const apiPort = process.env.API_PORT || '3010';
const webPort = process.env.PORT || '3000';

// Make the demo run on a clean laptop: reuse a running MongoDB, or start the
// embedded development one and hand its URI to the API process.
const db = await ensureMongo();

const api = spawn('node', ['server/src/index.js'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: apiPort, NODE_ENV: 'development', MONGODB_URI: db.uri },
});
const web = spawn('npx', ['vite', '--port', webPort, '--host', '0.0.0.0', '--strictPort'], {
  stdio: 'inherit',
  env: { ...process.env },
});

const stop = async () => {
  api.kill('SIGTERM');
  web.kill('SIGTERM');
  await db.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
api.on('exit', (code) => {
  if (code && code !== 0) stop();
});
