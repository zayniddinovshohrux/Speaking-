import { Server } from 'socket.io';
import { User } from '../models/User.js';
import { Tenant } from '../models/Tenant.js';
import { Conversation, RefreshToken } from '../models/Review.js';
import { verifyAccessToken, ACCESS_COOKIE, REFRESH_COOKIE, hashToken, signAccessToken } from '../lib/tokens.js';
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';

let ioRef = null;
export function getIo() {
  return ioRef;
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((p) => p.trim().split('='))
      .filter(([k, v]) => k && v !== undefined)
      .map(([k, v]) => [k, decodeURIComponent(v)]),
  );
}

export function initSockets(httpServer, { corsOrigins }) {
  const io = new Server(httpServer, {
    cors: { origin: corsOrigins, credentials: true },
    path: '/socket.io',
    serveClient: false,
    pingTimeout: 25_000,
  });
  ioRef = io;

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie || '');
      let token = cookies[ACCESS_COOKIE] || socket.handshake.auth?.token;
      let claims;
      try {
        claims = verifyAccessToken(token);
      } catch {
        // Socket can outlive a 15-minute access token; try the refresh cookie.
        const rt = cookies[REFRESH_COOKIE];
        if (!rt) return next(new Error('unauthorized'));
        const stored = await RefreshToken.findOne({ tokenHash: hashToken(rt), revokedAt: null, expiresAt: { $gt: new Date() } });
        if (!stored) return next(new Error('unauthorized'));
        const user = await User.findById(stored.userId);
        if (!user) return next(new Error('unauthorized'));
        claims = { sub: String(user._id) };
      }
      const user = await User.findById(claims.sub);
      if (!user || user.accountStatus !== 'active') return next(new Error('unauthorized'));
      if (user.tenantId) {
        const tenant = await Tenant.findById(user.tenantId);
        if (!tenant || tenant.status !== 'active') return next(new Error('tenant_inactive'));
      }
      socket.data.user = { id: String(user._id), role: user.role, tenantId: user.tenantId ? String(user.tenantId) : null, name: `${user.firstName} ${user.lastName}` };
      next();
    } catch (err) {
      logger.warn({ err }, 'socket_auth_failed');
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { user } = socket.data;
    if (!user.tenantId) {
      socket.disconnect(true);
      return;
    }
    // Personal room for notifications. Tenant rooms are joined per-conversation only.
    socket.join(`user:${user.id}`);
    socket.join(`tenant:${user.tenantId}`);

    socket.on('conversation:join', async (conversationId, ack) => {
      try {
        if (!/^[a-f\d]{24}$/i.test(String(conversationId))) throw new Error('bad_id');
        const conversation = await Conversation.findOne({ _id: conversationId, tenantId: user.tenantId });
        if (!conversation) throw new Error('not_found');
        const isMember =
          (user.role === 'student' && String(conversation.studentId) === user.id) ||
          (user.role === 'teacher' && String(conversation.teacherId) === user.id);
        if (!isMember) throw new Error('forbidden');
        socket.join(`conversation:${conversationId}`);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err.message });
      }
    });

    socket.on('conversation:leave', (conversationId) => {
      socket.leave(`conversation:${conversationId}`);
    });

    socket.on('typing', async ({ conversationId, typing } = {}) => {
      if (!conversationId) return;
      // Only relay to rooms this socket has actually joined and is authorized for.
      if (!socket.rooms.has(`conversation:${conversationId}`)) return;
      socket.to(`conversation:${conversationId}`).emit('typing', { conversationId, userId: user.id, name: user.name, typing: Boolean(typing) });
    });

    socket.on('disconnect', () => {});
  });

  logger.info({ env: env.NODE_ENV }, 'socket.io ready');
  return io;
}
