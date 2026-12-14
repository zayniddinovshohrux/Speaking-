import 'dotenv/config';
import http from 'node:http';
import { env } from './config/env.js';
import { connectDb } from './config/db.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { initSockets } from './sockets/io.js';
import { attachSpeechSocket } from './sockets/speech.js';
import { bootstrapSuperAdmin } from './services/bootstrapSuperAdmin.js';

async function main() {
  await connectDb();
  // One-time, opt-in super-admin bootstrap (BOOTSTRAP_SUPER_ADMIN=true).
  // Creates the account only when no super admin exists; a failure here
  // must not stop the server from starting and reporting health/login.
  if (env.bootstrapSuperAdmin) {
    try {
      const { status } = await bootstrapSuperAdmin();
      logger.info({ status }, 'super_admin_bootstrap_checked');
    } catch (err) {
      logger.error({ err }, 'super_admin_bootstrap_failed');
    }
  }
  const app = createApp();
  const server = http.createServer(app);
  const io = initSockets(server, { corsOrigins: env.trustedOrigins });
  app.set('io', io);
  attachSpeechSocket(server);
  await import('./services/retention.js').then((m) => m.scheduleRetentionCleanup());

  server.listen(env.PORT, '0.0.0.0', () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Speaking+ server listening');
    // Make STT misconfiguration obvious in logs (never logs the key itself).
    logger.info(
      { provider: env.SPEECH_PROVIDER, deepgramEnabled: env.deepgramEnabled, model: env.DEEPGRAM_MODEL, language: env.DEEPGRAM_LANGUAGE },
      env.deepgramEnabled ? 'speech_provider_ready' : 'speech_provider_not_configured_live_transcription_unavailable',
    );
    if (!env.isProd) logger.info(`Open http://localhost:${env.PORT}`);
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled_rejection'));
}

main().catch((err) => {
  logger.error({ err }, 'fatal_startup_error');
  process.exit(1);
});
