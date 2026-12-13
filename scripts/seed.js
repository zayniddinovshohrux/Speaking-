// `npm run seed` with the zero-setup local database.
//
// The seed script runs in its own process so it can exit cleanly; the embedded
// database (when used) stays alive until seeding finishes, then shuts down.
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { ensureMongo } from './local-db.js';

const db = await ensureMongo();
const child = spawn('node', ['server/src/seed.js'], {
  stdio: 'inherit',
  env: { ...process.env, MONGODB_URI: db.uri },
});

child.on('exit', async (code) => {
  await db.stop();
  process.exit(code ?? 0);
});
