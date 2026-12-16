import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { Conversation, ChatMessage } from '../models/Review.js';
import { User } from '../models/User.js';
import { authenticate, requireTenant } from '../middleware/auth.js';
import { asyncHandler, badRequest, forbidden, notFound, parsePagination, paged } from '../lib/http.js';
import { assertConversationAccess, findOrCreateConversation, studentTeacherIds, canTeacherAccessStudent, canTeach } from '../services/access.js';
import { chatMessageSchema, cleanText } from '../validators/schemas.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { getIo } from '../sockets/io.js';
import { chatAudioKey, storage } from '../services/storage.js';
import { notificationAllowed } from '../services/notify.js';

const router = Router();
router.use(authenticate, requireTenant);

// Voice notes are short by design: 10 MB and (client-reported, sanity-capped
// here) five minutes. Speaking-task recordings use their own larger limits
// and routes; the two are deliberately separate.
const CHAT_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
const CHAT_AUDIO_MAX_MS = 300_000;
const chatUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: CHAT_AUDIO_MAX_BYTES } });

function messageDto(m, user, senderOverride) {
  const sender = senderOverride || (m.senderId && typeof m.senderId === 'object' ? m.senderId : null);
  const senderName = sender
    ? sender.displayName || `${sender.firstName || ''} ${sender.lastName || ''}`.trim()
    : '';
  return {
    id: m._id,
    content: m.content || '',
    type: m.type,
    submissionId: m.submissionId || null,
    createdAt: m.createdAt,
    sender: sender ? { id: sender._id, fullName: senderName, role: sender.role } : null,
    mine: sender ? String(sender._id) === String(user._id) : false,
    audio: m.type === 'audio'
      ? {
          available: Boolean(m.audioKey),
          mimeType: m.audioMimeType || '',
          durationMs: m.audioDurationMs || 0,
          sizeBytes: m.audioSizeBytes || 0,
        }
      : null,
  };
}

/** Push a lightweight "new message" hint to the peer (socket only, as before),
 *  honouring their mute/per-type preferences in both directions. */
async function emitPeerHint(conversation, sender, type, body, link) {
  const io = getIo();
  if (!io) return;
  const peerId = sender.role === 'student' ? conversation.teacherId : conversation.studentId;
  const peer = await User.findById(peerId).select('preferences').lean().catch(() => null);
  if (peer && !notificationAllowed(peer.preferences, type)) return;
  io.to(`user:${peerId}`).emit('notification:new', {
    type,
    title: `${sender.firstName} ${sender.lastName}`,
    body,
    link,
    createdAt: new Date(),
  });
}

function otherParty(conversation, user) {
  return user.role === 'student' ? conversation.teacherId : conversation.studentId;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'student' && !canTeach(req.user)) throw forbidden();
    const filter = { tenantId: req.tenantId };
    if (req.user.role === 'student') filter.studentId = req.user._id;
    else filter.teacherId = req.user._id;
    const conversations = await Conversation.find(filter)
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .limit(50)
      .populate('studentId', 'firstName lastName displayName username')
      .populate('teacherId', 'firstName lastName displayName username')
      .lean();
    res.json({
      items: conversations.map((c) => {
        const peer = req.user.role === 'student' ? c.teacherId : c.studentId;
        return {
          id: c._id,
          peer: peer ? { id: peer._id, fullName: peer.displayName || `${peer.firstName} ${peer.lastName}`.trim(), role: req.user.role === 'student' ? 'teacher' : 'student' } : null,
          lastMessageAt: c.lastMessageAt,
          lastMessagePreview: c.lastMessagePreview,
          unread: req.user.role === 'student' ? c.unreadForStudent : c.unreadForTeacher,
          submissionRefs: c.submissionRefs,
        };
      }),
    });
  }),
);

/** Student starts (or reopens) a conversation with one of their teachers. */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'student') throw forbidden();
    const teacherId = String(req.body?.teacherId || '');
    if (!mongoose.isValidObjectId(teacherId)) throw badRequest('Choose a teacher.');
    const allowed = await studentTeacherIds(req.tenantId, req.user._id);
    if (!allowed.includes(String(teacherId))) throw forbidden('You can only message teachers assigned to you.');
    const conversation = await findOrCreateConversation(req.tenantId, req.user._id, teacherId, req.body?.submissionId);
    res.status(201).json({ id: conversation._id });
  }),
);

router.get(
  '/:id/messages',
  asyncHandler(async (req, res) => {
    const conversation = await Conversation.findById(req.params.id);
    await assertConversationAccess(conversation, req.user);
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 30 });
    const [items, total] = await Promise.all([
      ChatMessage.find({ conversationId: conversation._id, tenantId: req.tenantId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('senderId', 'firstName lastName displayName role')
        .lean(),
      ChatMessage.countDocuments({ conversationId: conversation._id, tenantId: req.tenantId }),
    ]);
    // Mark read for this participant.
    const patch = req.user.role === 'student' ? { unreadForStudent: 0 } : { unreadForTeacher: 0 };
    await Conversation.updateOne({ _id: conversation._id }, { $set: patch });
    res.json({
      ...paged(items.reverse().map((m) => messageDto(m, req.user)), total, { page, limit }),
      conversation: {
        id: conversation._id,
        studentId: conversation.studentId,
        teacherId: conversation.teacherId,
        submissionRefs: conversation.submissionRefs,
      },
    });
  }),
);

router.post(
  '/:id/messages',
  rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'chat' }),
  asyncHandler(async (req, res) => {
    const conversation = await Conversation.findById(req.params.id);
    await assertConversationAccess(conversation, req.user);
    const input = chatMessageSchema.parse(req.body);
    const content = cleanText(input.content, 2000).trim();
    if (!content) throw badRequest('Write a message.');

    const message = await ChatMessage.create({
      tenantId: req.tenantId,
      conversationId: conversation._id,
      senderId: req.user._id,
      senderRole: req.user.role === 'student' ? 'student' : 'teacher',
      type: 'text',
      content,
    });
    const unreadField = req.user.role === 'student' ? 'unreadForTeacher' : 'unreadForStudent';
    await Conversation.updateOne(
      { _id: conversation._id },
      { $set: { lastMessageAt: new Date(), lastMessagePreview: content.slice(0, 160) }, $inc: { [unreadField]: 1 } },
    );
    const senderInfo = { _id: req.user._id, displayName: req.user.displayName, firstName: req.user.firstName, lastName: req.user.lastName, role: req.user.role === 'student' ? 'student' : 'teacher' };
    const dto = { ...messageDto(message, req.user, senderInfo), mine: false };
    const io = getIo();
    if (io) io.to(`conversation:${conversation._id}`).emit('chat:message', { conversationId: conversation._id, message: dto });
    await emitPeerHint(conversation, req.user, 'chat.message', content.slice(0, 120), `/chats/${conversation._id}`);
    res.status(201).json(dto);
  }),
);

/**
 * Send a voice note. Multipart field `audio`, optional `durationMs`.
 * Stored through the same storage adapter as speaking recordings but under
 * the chat prefix, and delivered as an ordinary chat message — no separate
 * messaging system.
 */
router.post(
  '/:id/messages/audio',
  rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'chat-audio' }),
  chatUpload.single('audio'),
  asyncHandler(async (req, res) => {
    const conversation = await Conversation.findById(req.params.id);
    await assertConversationAccess(conversation, req.user);
    if (!req.file) throw badRequest('No audio was received.');
    const allowed = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/x-m4a', 'audio/m4a', 'audio/aac'];
    const mime = (req.file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (!allowed.includes(mime)) throw badRequest('That audio format is not supported.');
    const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'm4a' }[mime] || 'webm';
    let durationMs = Math.round(Number(req.body?.durationMs) || 0);
    if (!Number.isFinite(durationMs) || durationMs < 0) durationMs = 0;
    if (durationMs > CHAT_AUDIO_MAX_MS) throw badRequest('That voice message is too long. Keep it under five minutes.');

    const key = chatAudioKey(req.tenantId, conversation._id, ext);
    await storage.put(key, req.file.buffer).catch(() => { throw badRequest('Audio storage is not available right now.'); });
    const retentionDays = req.tenant.settings.audioRetentionDays;
    const message = await ChatMessage.create({
      tenantId: req.tenantId,
      conversationId: conversation._id,
      senderId: req.user._id,
      senderRole: req.user.role === 'student' ? 'student' : 'teacher',
      type: 'audio',
      content: '',
      audioKey: key,
      audioMimeType: mime,
      audioDurationMs: durationMs,
      audioSizeBytes: req.file.size,
      audioRetentionUntil: retentionDays > 0 ? new Date(Date.now() + retentionDays * 864e5) : null,
    });

    const unreadField = req.user.role === 'student' ? 'unreadForTeacher' : 'unreadForStudent';
    await Conversation.updateOne(
      { _id: conversation._id },
      { $set: { lastMessageAt: new Date(), lastMessagePreview: 'Voice message' }, $inc: { [unreadField]: 1 } },
    );
    const senderInfo = { _id: req.user._id, displayName: req.user.displayName, firstName: req.user.firstName, lastName: req.user.lastName, role: req.user.role === 'student' ? 'student' : 'teacher' };
    const dto = { ...messageDto(message, req.user, senderInfo), mine: false };
    const io = getIo();
    if (io) io.to(`conversation:${conversation._id}`).emit('chat:message', { conversationId: conversation._id, message: dto });
    await emitPeerHint(conversation, req.user, 'chat.audio', 'Voice message', `/chats/${conversation._id}`);
    res.status(201).json(dto);
  }),
);

/** Play back a voice note. Authenticated and scoped to the conversation's
 *  two participants — never a public URL. */
router.get(
  '/:id/messages/:messageId/audio',
  asyncHandler(async (req, res) => {
    const conversation = await Conversation.findById(req.params.id);
    await assertConversationAccess(conversation, req.user);
    const message = await ChatMessage.findOne({ _id: req.params.messageId, conversationId: conversation._id, tenantId: req.tenantId, type: 'audio' });
    if (!message?.audioKey) throw notFound('That voice message is no longer available.');
    let buffer;
    try {
      buffer = await storage.get(message.audioKey);
    } catch {
      throw notFound('That voice message is no longer available.');
    }
    res.setHeader('Content-Type', message.audioMimeType || 'audio/webm');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Accept-Ranges', 'bytes');
    res.send(buffer);
  }),
);

export default router;
