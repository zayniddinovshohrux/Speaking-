import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { rateLimit } from './middleware/rateLimit.js';
import authRoutes from './routes/auth.js';
import speakingRoutes from './routes/speaking.js';
import submissionRoutes from './routes/submissions.js';
import chatRoutes from './routes/chats.js';
import peopleRoutes from './routes/people.js';
import platformRoutes from './routes/platform.js';
import { openApiDocument } from './docs/openapi.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: env.isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
              mediaSrc: ["'self'", 'blob:'],
              connectSrc: ["'self'", 'ws:', 'wss:', 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co', 'https://*.xethub.hf.co'],
              fontSrc: ["'self'", 'data:'],
              workerSrc: ["'self'", 'blob:'],
              objectSrc: ["'none'"],
            },
          }
        : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(
    cors((req, cb) => {
      const origin = req.headers.origin;
      // Same-origin requests (the published demo) are always allowed: the
      // browser's Origin matches the Host it was served from. Cross-origin
      // requests must appear in TRUSTED_ORIGINS.
      let sameOrigin = false;
      if (origin) {
        try { sameOrigin = new URL(origin).host === req.headers.host; } catch { sameOrigin = false; }
      }
      const allowed = !origin || !env.isProd || env.trustedOrigins.includes(origin) || sameOrigin;
      cb(null, allowed ? { origin: true, credentials: true } : { origin: false });
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.id = req.headers['x-request-id'] || crypto.randomUUID();
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
      customProps: (req) => ({ requestId: req.id }),
    }),
  );

  // Global API limiter.
  app.use('/api', rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'api' }));

  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString(), version: '1.0.0' });
  });

  app.get('/api/v1/openapi.json', (_req, res) => res.json(openApiDocument));

  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/speaking', speakingRoutes);
  app.use('/api/v1/submissions', submissionRoutes);
  app.use('/api/v1/chats', chatRoutes);
  app.use('/api/v1/users', peopleRoutes);
  app.use('/api/v1', platformRoutes);

  app.use('/api', notFoundHandler);

  // Static client in production (single service deployment).
  if (env.isProd) {
    const dist = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(dist)) {
      app.use(express.static(dist, {
        maxAge: '1h',
        index: false,
        // The service worker and manifest must be revalidated every load so
        // updates/installability fixes take effect without a stale cache.
        setHeaders(res, filePath) {
          if (filePath.endsWith('/sw.js') || filePath.endsWith('/manifest.json')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
        res.sendFile(path.join(dist, 'index.html'));
      });
    }
  }

  app.use(errorHandler);
  return app;
}
