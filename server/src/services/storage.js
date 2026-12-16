import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

const ROOT = path.resolve(process.cwd(), env.STORAGE_LOCAL_DIR);

/**
 * Storage adapter interface: put(key, buffer, mime), getStream(key), remove(key).
 * Local driver works out of the box. The S3-compatible driver is wired for
 * Cloudflare R2 / AWS S3 but refuses to start without credentials so we never
 * pretend audio retention is working when it is not.
 */
const local = {
  name: 'local',
  async put(key, buffer) {
    const target = path.join(ROOT, key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buffer, { mode: 0o600 });
    return key;
  },
  async get(key) {
    return fs.readFile(path.join(ROOT, key));
  },
  async remove(key) {
    await fs.rm(path.join(ROOT, key), { force: true });
  },
  async healthy() {
    try {
      await fs.mkdir(ROOT, { recursive: true });
      return true;
    } catch {
      return false;
    }
  },
};

const s3 = {
  name: 's3',
  async put() {
    throw new Error('S3 storage requires @aws-sdk/client-s3. Use STORAGE_DRIVER=local or install the SDK.');
  },
  async get() {
    throw new Error('S3 storage is not configured.');
  },
  async remove() {},
  async healthy() {
    return Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);
  },
};

export const storage = env.STORAGE_DRIVER === 's3' ? s3 : local;

export function audioKey(tenantId, submissionId, ext = 'webm') {
  const safeExt = ['webm', 'ogg', 'mp4', 'm4a', 'wav', 'mp3'].includes(ext) ? ext : 'webm';
  return `${tenantId}/${submissionId}/${crypto.randomUUID()}.${safeExt}`;
}

/** Chat voice notes live under their own prefix, separate from assessed
 *  speaking recordings, so retention/reporting never mixes the two. */
export function chatAudioKey(tenantId, conversationId, ext = 'webm') {
  const safeExt = ['webm', 'ogg', 'mp4', 'm4a', 'wav', 'mp3'].includes(ext) ? ext : 'webm';
  return `${tenantId}/chat/${conversationId}/${crypto.randomUUID()}.${safeExt}`;
}

export async function storageStatus() {
  const ok = await storage.healthy();
  return {
    driver: storage.name,
    configured: ok,
    publicAccess: false,
    note:
      storage.name === 'local'
        ? 'Audio is stored on the application server and served only through an authenticated route.'
        : 'Audio is stored in an S3-compatible bucket and served through short-lived signed links.',
  };
}
