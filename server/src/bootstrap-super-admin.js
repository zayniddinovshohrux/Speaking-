import 'dotenv/config';
import { connectDb, disconnectDb } from './config/db.js';
import { bootstrapSuperAdmin } from './services/bootstrapSuperAdmin.js';
import { logger } from './lib/logger.js';

/**
 * One-time production bootstrap: creates the first super admin from
 * SUPER_ADMIN_USERNAME / SUPER_ADMIN_PASSWORD when (and only when) no
 * super admin exists yet. Idempotent — safe to run repeatedly.
 *
 *   npm run bootstrap:admin
 *
 * Uses the MONGODB_URI from the environment as-is (Atlas on Render).
 * Unlike `npm run seed` this is non-destructive and dev-data-free.
 */
try {
  await connectDb();
  const { status } = await bootstrapSuperAdmin();
  if (status === 'created') {
    logger.info('bootstrap_admin_done: super admin created — you can now sign in and remove BOOTSTRAP_SUPER_ADMIN');
  } else if (status === 'exists') {
    logger.info('bootstrap_admin_done: super admin already exists, nothing changed');
  }
  await disconnectDb();
  process.exit(status === 'created' || status === 'exists' ? 0 : 1);
} catch (err) {
  logger.error({ err }, 'bootstrap_admin_failed');
  await disconnectDb().catch(() => {});
  process.exit(1);
}
