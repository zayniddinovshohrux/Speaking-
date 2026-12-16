import { SpeakingSubmission } from '../models/SpeakingSubmission.js';
import { ChatMessage } from '../models/Review.js';
import { storage } from './storage.js';
import { logger } from '../lib/logger.js';

/** Delete audio past its retention date. Audio is never kept indefinitely by default. */
export async function runRetentionCleanup() {
  const due = await SpeakingSubmission.find({
    'audio.key': { $ne: null },
    'audio.deletedAt': null,
    'audio.retentionUntil': { $lte: new Date() },
  })
    .select('_id audio')
    .limit(200);
  let removed = 0;
  for (const submission of due) {
    try {
      await storage.remove(submission.audio.key);
      submission.audio.deletedAt = new Date();
      submission.audio.key = null;
      await submission.save();
      removed += 1;
    } catch (err) {
      logger.warn({ err, id: submission._id }, 'retention_delete_failed');
    }
  }
  // Chat voice notes follow the same retention window. The message row is
  // kept (clients show it as unavailable) but the audio bytes are removed.
  const dueChat = await ChatMessage.find({
    audioKey: { $ne: null },
    audioRetentionUntil: { $lte: new Date(), $ne: null },
  })
    .select('_id audioKey')
    .limit(200);
  for (const message of dueChat) {
    try {
      await storage.remove(message.audioKey);
      message.audioKey = null;
      await message.save();
      removed += 1;
    } catch (err) {
      logger.warn({ err, id: message._id }, 'chat_retention_delete_failed');
    }
  }
  return removed;
}

export function scheduleRetentionCleanup() {
  const run = () => runRetentionCleanup().then((n) => n && logger.info({ removed: n }, 'retention_cleanup')).catch((err) => logger.warn({ err }, 'retention_cleanup_failed'));
  setTimeout(run, 30_000).unref();
  setInterval(run, 6 * 60 * 60_000).unref();
}

/** Daily aggregates are computed on demand in analytics; no job queue needed at this scale. */
