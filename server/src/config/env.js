import 'dotenv/config';
import crypto from 'node:crypto';
import { z } from 'zod';

const bool = (v) => String(v ?? '').toLowerCase() === 'true';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  APP_ORIGIN: z.string().default('http://localhost:3000'),
  TRUSTED_ORIGINS: z.string().default(''),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/speaking_plus'),
  ACCESS_TOKEN_SECRET: z.string().min(16).optional(),
  REFRESH_TOKEN_SECRET: z.string().min(16).optional(),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),
  SUPER_ADMIN_USERNAME: z.string().optional(),
  SUPER_ADMIN_PASSWORD: z.string().optional(),
  SUPER_ADMIN_FIRST_NAME: z.string().optional(),
  SUPER_ADMIN_LAST_NAME: z.string().optional(),
  // Explicit opt-in for the startup bootstrap. Default off: a restart must
  // never create (or touch) a privileged account unless the operator asked.
  BOOTSTRAP_SUPER_ADMIN: z.string().optional(),
  SPEECH_PROVIDER: z.enum(['deepgram', 'browser']).default('browser'),
  DEEPGRAM_API_KEY: z.string().optional(),
  DEEPGRAM_MODEL: z.string().default('nova-3'),
  DEEPGRAM_LANGUAGE: z.string().default('en-US'),
  LANGUAGETOOL_ENDPOINT: z.string().default('https://api.languagetool.org/v2/check'),
  LANGUAGETOOL_LANGUAGE: z.string().default('en-US'),
  LANGUAGETOOL_API_KEY: z.string().optional(),
  LLM_PROVIDER: z.string().optional(),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_BASE_URL: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.data/audio'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  REDIS_URL: z.string().optional(),
  SENTRY_DSN: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

function loadEnv() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  const env = parsed.data;
  // Dev/test convenience: derive ephemeral secrets so the app boots without setup.
  // In production both must be provided explicitly.
  if (!env.ACCESS_TOKEN_SECRET || !env.REFRESH_TOKEN_SECRET) {
    if (env.NODE_ENV === 'production') {
      console.error('ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET are required in production.');
      process.exit(1);
    }
    env.ACCESS_TOKEN_SECRET ||= crypto.randomBytes(48).toString('base64');
    env.REFRESH_TOKEN_SECRET ||= crypto.randomBytes(48).toString('base64');
  }
  env.isProd = env.NODE_ENV === 'production';
  env.isTest = env.NODE_ENV === 'test';
  env.trustedOrigins = [env.APP_ORIGIN, ...env.TRUSTED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)];
  env.deepgramEnabled = env.SPEECH_PROVIDER === 'deepgram' && Boolean(env.DEEPGRAM_API_KEY);
  env.llmEnabled = Boolean(env.LLM_API_KEY && env.LLM_BASE_URL);
  env.audioRetentionEnabled = true;
  env.debug = bool(process.env.DEBUG);
  env.bootstrapSuperAdmin = bool(env.BOOTSTRAP_SUPER_ADMIN);
  return env;
}

export const env = loadEnv();
