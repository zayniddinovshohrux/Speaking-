import { Router } from 'express';
import mongoose from 'mongoose';
import { Conversation, ChatMessage } from '../models/Review.js';
import { User } from '../models/User.js';
import { authenticate, requireTenant } from '../middleware/auth.js';
import { asyncHandler, badRequest, forbidden, notFound, parsePagination, paged } from '../lib/http.js';
import { assertConversationAccess, findOrCreateConversation, studentTeacherIds, canTeacherAccessStudent, canTeach } from '../services/access.js';
import { chatMessageSchema, cleanText } from '../validators/schemas.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { getIo } from '../sockets/io.js';

const router = Router();
router.use(authenticate, requireTenant);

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
      ...paged(
        items.reverse().map((m) => ({
          id: m._id,
          content: m.content,
          type: m.type,
          submissionId: m.submissionId,
          createdAt: m.createdAt,
          sender: m.senderId ? { id: m.senderId._id, fullName: m.senderId.displayName || `${m.senderId.firstName} ${m.senderId.lastName}`.trim(), role: m.senderId.role } : null,
          mine: m.senderId ? String(m.senderId._id) === String(req.user._id) : false,
        })),
        total,
        { page, limit },
      ),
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
    const io = getIo();
    const dto = {
      id: message._id,
      content: message.content,
      type: 'text',
      createdAt: message.createdAt,
      sender: { id: req.user._id, fullName: req.user.displayName || `${req.user.firstName} ${req.user.lastName}`.trim(), role: req.user.role === 'student' ? 'student' : 'teacher' },
      mine: false,
    };
    if (io) {
      io.to(`conversation:${conversation._id}`).emit('chat:message', { conversationId: conversation._id, message: dto });
      const peerId = req.user.role === 'student' ? conversation.teacherId : conversation.studentId;
      const peer = await User.findById(peerId).select('preferences');
      const wants = req.user.role === 'student' ? peer?.preferences?.notifyNewMessages !== false : true;
      if (wants) {
        io.to(`user:${peerId}`).emit('notification:new', {
          type: 'chat.message',
          title: `${req.user.firstName} ${req.user.lastName}`,
          body: content.slice(0, 120),
          link: req.user.role === 'student' ? `/teacher/chats/${conversation._id}` : `/chats/${conversation._id}`,
          createdAt: new Date(),
        });
      }
    }
    res.status(201).json(dto);
  }),
);

export default router;
