import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization', 'req.headers.cookie',
      // pino-http serializes response headers too; auth cookies issued in
      // Set-Cookie must never land in logs.
      'res.headers["set-cookie"]',
      'password', 'passwordHash', 'token', 'accessToken', 'refreshToken',
      '*.password', '*.accessToken', '*.refreshToken',
    ],
    censor: '[redacted]',
  },
});
