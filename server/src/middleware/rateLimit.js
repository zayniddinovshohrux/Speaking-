import { rateLimit as expressRateLimit } from 'express-rate-limit';
import { ApiError } from '../lib/http.js';

/**
 * Thin wrapper so tests can disable limiting via DISABLE_RATE_LIMIT=1 while
 * production keeps a Redis-shaped extension point (swap the store when Redis is configured).
 */
export function rateLimit({
  windowMs = 60_000,
  max = 100,
  keyPrefix = 'rl',
  message = 'Too many requests. Please slow down.',
  // Auth endpoints should budget failures, not successful sign-ins: an office on
  // one IP signing in normally must never be throttled, while a brute-force
  // attempt still burns through the window.
  skipSuccessfulRequests = false,
} = {}) {
  if (process.env.DISABLE_RATE_LIMIT === '1') {
    return (_req, _res, next) => next();
  }
  return expressRateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator: (req) => `${keyPrefix}:${req.user ? req.user._id : req.ip}`,
    handler: (_req, _res, next) => next(new ApiError(429, message, 'rate_limited')),
    validate: false,
  });
}
