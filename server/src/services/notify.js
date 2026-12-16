import { UserNotification } from '../models/Review.js';
import { User } from '../models/User.js';
import { getIo } from '../sockets/io.js';

/**
 * Whether a notification of this type should be delivered to a user with
 * these preferences. The master mute wins over every per-type switch.
 * Types not listed (task assignments, returns…) follow the per-type
 * switches where one clearly applies and the master mute otherwise.
 */
export function notificationAllowed(preferences, type) {
  if (preferences?.notificationsMuted === true) return false;
  if ((type === 'grade.received' || type === 'submission.returned') && preferences?.notifyGrades === false) return false;
  if ((type === 'chat.message' || type === 'chat.audio') && preferences?.notifyNewMessages === false) return false;
  return true;
}

export async function notifyUser({ tenantId, userId, type, title, body = '', link = '' }) {
  if (!userId) return null;
  const recipient = await User.findById(userId).select('preferences').lean().catch(() => null);
  if (recipient && !notificationAllowed(recipient.preferences, type)) return null;
  const notification = await UserNotification.create({ tenantId, userId, type, title, body, link });
  const io = getIo();
  if (io) {
    io.to(`user:${userId}`).emit('notification:new', {
      id: notification._id,
      type,
      title,
      body,
      link,
      createdAt: notification.createdAt,
    });
  }
  return notification;
}
