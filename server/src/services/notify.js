import { UserNotification } from '../models/Review.js';
import { getIo } from '../sockets/io.js';

export async function notifyUser({ tenantId, userId, type, title, body = '', link = '' }) {
  if (!userId) return null;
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
