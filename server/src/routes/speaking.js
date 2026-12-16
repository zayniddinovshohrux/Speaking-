import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { SpeakingSubmission } from '../models/SpeakingSubmission.js';
import { GrammarFinding, Conversation, ChatMessage } from '../models/Review.js';
import { SpeakingTask } from '../models/ClassGroup.js';
import { User } from '../models/User.js';
import { authenticate, requireRole, requireTenant, tenantFilter } from '../middleware/auth.js';
import { asyncHandler, badRequest, conflict, notFound, forbidden } from '../lib/http.js';
import { transcriptSchema, cleanText } from '../validators/schemas.js';
import { analyzeTranscript } from '../services/grammar.js';
import { speechStatus } from '../services/speech.js';
import { audioKey, storage } from '../services/storage.js';
import { resolvePrimaryTeacher, findOrCreateConversation } from '../services/access.js';
import { notifyUser } from '../services/notify.js';
import { audit } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { IELTS_BAND_MAX, normalizedScoreExpr } from '../lib/grading.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } });

router.use(authenticate, requireTenant);

/** Everything the recorder needs before it starts. */
router.get(
  '/config',
  asyncHandler(async (req, res) => {
    const [tasks, teacher] = await Promise.all([
      SpeakingTask.find(tenantFilter(req, { status: 'open', archivedAt: null, targetStudentIds: req.user._id }))
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      req.user.role === 'student' ? resolvePrimaryTeacher(req.tenantId, req.user._id) : null,
    ]);
    let teacherInfo = null;
    if (teacher) {
      const t = await User.findById(teacher).select('firstName lastName');
      if (t) teacherInfo = { id: t._id, fullName: `${t.firstName} ${t.lastName}` };
    }
    res.json({
      speech: speechStatus(),
      limits: {
        maxRecordingSeconds: req.tenant.settings.maxRecordingSeconds,
        minRecordingSeconds: req.tenant.settings.minRecordingSeconds,
        audioRetentionDays: req.tenant.settings.audioRetentionDays,
        grammarDetection: req.tenant.features.grammarDetection && req.user.preferences.grammarDetection,
        allowTyping: req.tenant.settings.allowStudentTranscriptTyping,
      },
      teacher: teacherInfo,
      tasks: tasks.map((t) => ({ id: t._id, title: t.title, prompt: t.prompt, dueAt: t.dueAt })),
    });
  }),
);

/** Create (or reuse) the draft for a recording session. Idempotent on clientRef. */
router.post(
  '/drafts',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const clientRef = cleanText(req.body?.clientRef, 80);
    if (!clientRef || clientRef.length < 8) throw badRequest('A session reference is required.');
    const teacherId = await resolvePrimaryTeacher(req.tenantId, req.user._id);
    if (!teacherId) throw badRequest('No teacher is assigned to you yet. Ask your learning center to connect you with a teacher.');

    let task = null;
    if (req.body?.taskId) {
      task = await SpeakingTask.findOne(tenantFilter(req, { _id: req.body.taskId, targetStudentIds: req.user._id, status: 'open' })).lean();
      if (!task) throw notFound('That speaking task is not available.');
    }

    try {
      const submission = await SpeakingSubmission.findOneAndUpdate(
        { tenantId: req.tenantId, studentId: req.user._id, clientRef },
        {
          $setOnInsert: {
            tenantId: req.tenantId,
            studentId: req.user._id,
            assignedTeacherId: teacherId,
            clientRef,
            taskId: task?._id || null,
            title: task?.title || cleanText(req.body?.title, 140) || '',
            prompt: task?.prompt || '',
            status: 'draft',
            grammarState: 'skipped',
            language: req.tenant.settings.language || 'en-US',
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      res.status(201).json({ id: submission._id, status: submission.status });
    } catch (err) {
      if (err.code === 11000) throw conflict('This recording session already exists.', 'duplicate_session');
      throw err;
    }
  }),
);

/** Autosave transcript + segments while the student is still recording. */
router.patch(
  '/drafts/:id',
  requireRole('student'),
  rateLimit({ windowMs: 60_000, max: 120, keyPrefix: 'autosave' }),
  asyncHandler(async (req, res) => {
    const input = transcriptSchema.parse(req.body);
    const submission = await SpeakingSubmission.findOne(tenantFilter(req, { _id: req.params.id, studentId: req.user._id }));
    if (!submission) throw notFound('Recording session not found.');
    if (submission.status !== 'draft') throw conflict('This speaking has already been submitted.', 'already_submitted');

    const segments = (input.segments || []).map((s) => ({
      text: cleanText(s.text, 4000),
      isFinal: s.isFinal !== false,
      startMs: s.startMs || 0,
      endMs: s.endMs || 0,
      confidence: s.confidence ?? null,
    }));
    const joined = segments.length ? segments.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim() : '';
    const transcript = cleanText(input.transcript ?? joined, 20000);
    submission.transcriptSegments = segments;
    submission.originalTranscript = transcript;
    if (input.transcriptEdited) {
      submission.editedTranscript = transcript;
      submission.transcriptEditedByStudent = true;
    }
    if (input.durationMs) submission.audio.durationMs = Math.min(input.durationMs, 3_600_000);
    await submission.save();
    res.json({ ok: true, savedAt: new Date(), characters: transcript.length });
  }),
);

/** Store the recording. Audio is optional; a typed transcript is still a valid speaking. */
router.post(
  '/drafts/:id/audio',
  requireRole('student'),
  upload.single('audio'),
  asyncHandler(async (req, res) => {
    const submission = await SpeakingSubmission.findOne(tenantFilter(req, { _id: req.params.id, studentId: req.user._id }));
    if (!submission) throw notFound('Recording session not found.');
    if (submission.status !== 'draft') throw conflict('This speaking has already been submitted.', 'already_submitted');
    if (!req.file) throw badRequest('No audio was received.');
    const allowed = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-m4a', 'audio/m4a'];
    const mime = (req.file.mimetype || '').split(';')[0];
    if (!allowed.includes(mime)) throw badRequest('That audio format is not supported.');
    const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a' }[mime] || 'webm';
    const key = audioKey(req.tenantId, submission._id, ext);
    await storage.put(key, req.file.buffer);
    const retentionDays = req.tenant.settings.audioRetentionDays;
    if (submission.audio?.key) await storage.remove(submission.audio.key).catch(() => {});
    submission.audio = {
      key,
      mimeType: mime,
      sizeBytes: req.file.size,
      durationMs: submission.audio?.durationMs || 0,
      retentionUntil: retentionDays > 0 ? new Date(Date.now() + retentionDays * 864e5) : null,
      deletedAt: null,
    };
    await submission.save();
    res.json({ ok: true, sizeBytes: req.file.size, retentionDays });
  }),
);

/**
 * Play back your own draft before submitting. Authenticated and scoped to the
 * student: a draft is never exposed through a public URL.
 */
router.get(
  '/drafts/:id/audio',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const submission = await SpeakingSubmission.findOne(
      tenantFilter(req, { _id: req.params.id, studentId: req.user._id }),
    ).select('audio');
    if (!submission) throw notFound('Recording session not found.');
    if (!submission.audio?.key || submission.audio.deletedAt) throw notFound('No recording was saved for this session yet.');
    const buffer = await storage.get(submission.audio.key);
    res.setHeader('Content-Type', submission.audio.mimeType || 'audio/webm');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }),
);

/** Run grammar analysis on demand (after stop) and persist annotations. */
router.post(
  '/drafts/:id/analyze',
  requireRole('student'),
  rateLimit({ windowMs: 60_000, max: 10, keyPrefix: 'analyze' }),
  asyncHandler(async (req, res) => {
    const submission = await SpeakingSubmission.findOne(tenantFilter(req, { _id: req.params.id, studentId: req.user._id }));
    if (!submission) throw notFound('Recording session not found.');
    const enabled = req.tenant.features.grammarDetection && req.user.preferences.grammarDetection;
    if (!enabled) {
      submission.grammarState = 'skipped';
      await submission.save();
      return res.json({ enabled: false, findings: [], grammarState: 'skipped', message: 'Automatic grammar detection is off. Your transcript is unchanged and can still be submitted.' });
    }
    if (!submission.originalTranscript.trim()) throw badRequest('Record or type something before checking grammar.');

    submission.grammarState = 'pending';
    await submission.save();
    try {
      const { findings, provider } = await analyzeTranscript(submission.originalTranscript);
      await GrammarFinding.deleteMany({ submissionId: submission._id, source: 'ai' });
      const docs = findings.map((f) => ({
        tenantId: req.tenantId,
        submissionId: submission._id,
        source: 'ai',
        category: f.category,
        ruleId: f.ruleId,
        original: f.original,
        start: f.start,
        end: f.end,
        suggestion: f.suggestion,
        explanation: f.explanation,
        severity: f.severity,
        confidence: f.confidence,
      }));
      if (docs.length) await GrammarFinding.insertMany(docs);
      submission.grammarState = 'done';
      submission.grammarRunAt = new Date();
      submission.grammarProvider = provider;
      submission.grammarError = null;
      submission.automatedFindingCount = docs.length;
      await submission.save();
      const saved = await GrammarFinding.find({ submissionId: submission._id, source: 'ai' }).sort({ start: 1 }).lean();
      res.json({
        enabled: true,
        grammarState: 'done',
        provider,
        count: saved.length,
        findings: saved.map((f) => ({
          id: f._id,
          source: f.source,
          category: f.category,
          original: f.original,
          start: f.start,
          end: f.end,
          suggestion: f.suggestion,
          explanation: f.explanation,
          severity: f.severity,
          confidence: f.confidence,
        })),
      });
    } catch (err) {
      logger.warn({ err }, 'grammar_analysis_failed');
      submission.grammarState = 'failed';
      submission.grammarError = 'The grammar checker could not be reached. Your transcript is safe and can still be submitted.';
      await submission.save();
      res.status(502).json({
        enabled: true,
        grammarState: 'failed',
        error: { code: 'grammar_unavailable', message: submission.grammarError },
        findings: [],
      });
    }
  }),
);

/** Finalize: submit to the assigned teacher. Guarded against repeat submissions. */
router.post(
  '/drafts/:id/submit',
  requireRole('student'),
  upload.single('audio'),
  asyncHandler(async (req, res) => {
    const submission = await SpeakingSubmission.findOne(tenantFilter(req, { _id: req.params.id, studentId: req.user._id }));
    if (!submission) throw notFound('Recording session not found.');
    if (submission.status !== 'draft') throw conflict('This speaking has already been submitted.', 'already_submitted');
    const transcript = cleanText(req.body?.transcript ?? submission.originalTranscript, 20000).trim();
    if (transcript.length < 10) throw badRequest('Record or type at least a sentence before sending.');
    // Audio may ride along with the submit itself (multipart), so a client
    // that sends transcript+file atomically can never lose the recording.
    if (req.file) {
      const allowed = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/x-m4a', 'audio/m4a'];
      const mime = (req.file.mimetype || '').split(';')[0].trim().toLowerCase();
      if (!allowed.includes(mime)) throw badRequest('That audio format is not supported.');
      const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a' }[mime] || 'webm';
      const key = audioKey(req.tenantId, submission._id, ext);
      await storage.put(key, req.file.buffer);
      if (submission.audio?.key) await storage.remove(submission.audio.key).catch(() => {});
      const retentionDays = req.tenant.settings.audioRetentionDays;
      submission.audio = {
        key,
        mimeType: mime,
        sizeBytes: req.file.size,
        durationMs: submission.audio?.durationMs || 0,
        retentionUntil: retentionDays > 0 ? new Date(Date.now() + retentionDays * 864e5) : null,
        deletedAt: null,
      };
    }
    if (transcript !== submission.originalTranscript) {
      submission.originalTranscript = transcript;
      submission.editedTranscript = transcript;
      submission.transcriptEditedByStudent = true;
    }
    const minSeconds = req.tenant.settings.minRecordingSeconds;
    if (submission.audio.durationMs > 0 && submission.audio.durationMs < minSeconds * 1000) {
      throw badRequest(`That recording is shorter than ${minSeconds} seconds. Try again with a little more speech.`);
    }

    submission.status = 'submitted';
    submission.submittedAt = new Date();
    submission.automatedFindingCount = await GrammarFinding.countDocuments({ submissionId: submission._id, source: 'ai' });
    await submission.save();

    // Real conversation context + system message, so review and chat are connected.
    const conversation = await findOrCreateConversation(req.tenantId, req.user._id, submission.assignedTeacherId, submission._id);
    await ChatMessage.create({
      tenantId: req.tenantId,
      conversationId: conversation._id,
      senderId: null,
      senderRole: 'system',
      type: 'system_submission',
      content: `New speaking submitted: ${submission.title || 'Speaking practice'}`,
      submissionId: submission._id,
    });
    await Conversation.updateOne(
      { _id: conversation._id },
      {
        $set: { lastMessageAt: new Date(), lastMessagePreview: 'New speaking submitted for review' },
        $inc: { unreadForTeacher: 1 },
        $addToSet: { submissionRefs: submission._id },
      },
    );
    await notifyUser({
      tenantId: req.tenantId,
      userId: submission.assignedTeacherId,
      type: 'submission.new',
      title: `${req.user.firstName} ${req.user.lastName} sent a speaking`,
      body: submission.title || 'A new submission is waiting for review.',
      link: `/teacher/submissions/${submission._id}`,
    });
    await audit(req, 'submission.submitted', { targetType: 'SpeakingSubmission', targetId: submission._id, metadata: { findings: submission.automatedFindingCount } });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${submission.assignedTeacherId}`).emit('submission:new', { id: submission._id });
      io.to(`conversation:${conversation._id}`).emit('chat:message', { conversationId: conversation._id });
    }
    res.status(201).json({ id: submission._id, status: submission.status, submittedAt: submission.submittedAt, conversationId: conversation._id });
  }),
);

/** Discard an unsent draft (explicit user action only). */
router.delete(
  '/drafts/:id',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const submission = await SpeakingSubmission.findOne(tenantFilter(req, { _id: req.params.id, studentId: req.user._id }));
    if (!submission) throw notFound('Recording session not found.');
    if (submission.status !== 'draft') throw conflict('Submitted speakings cannot be deleted.');
    if (submission.audio?.key) await storage.remove(submission.audio.key).catch(() => {});
    await GrammarFinding.deleteMany({ submissionId: submission._id });
    await submission.deleteOne();
    res.json({ ok: true });
  }),
);

// ---- Student dashboard summary (real aggregates only) ---------------------

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const studentId = req.user.role === 'student' ? req.user._id : req.query.studentId;
    if (!studentId) throw badRequest('studentId is required.');
    if (req.user.role === 'teacher') {
      const allowed = await import('../services/access.js').then((m) => m.canTeacherAccessStudent(req.tenantId, req.user._id, studentId));
      if (!allowed) throw forbidden();
    }
    if (req.user.role === 'center_admin' || req.user.role === 'teacher') {
      const exists = await User.exists({ _id: studentId, tenantId: req.tenantId, role: 'student' });
      if (!exists) throw notFound('Student not found.');
    }
    const { Grade } = await import('../models/Review.js');
    const [total, graded, gradedAvg, recent, grades, drafts] = await Promise.all([
      SpeakingSubmission.countDocuments({ tenantId: req.tenantId, studentId, status: { $in: ['submitted', 'in_review', 'graded', 'returned'] } }),
      SpeakingSubmission.countDocuments({ tenantId: req.tenantId, studentId, status: 'graded' }),
      Grade.aggregate([
        { $match: { tenantId: req.tenantId, studentId } },
        { $group: { _id: null, avg: { $avg: normalizedScoreExpr() }, max: { $max: '$scoreScaleMax' } } },
      ]),
      SpeakingSubmission.find({ tenantId: req.tenantId, studentId, status: { $ne: 'draft' } })
        .sort({ submittedAt: -1 })
        .limit(5)
        .lean(),
      Grade.find({ tenantId: req.tenantId, studentId }).sort({ gradedAt: 1 }).limit(30).lean(),
      SpeakingSubmission.countDocuments({ tenantId: req.tenantId, studentId, status: 'draft' }),
    ]);
    const average = gradedAvg[0]?.avg ?? null;
    const scaleMax = IELTS_BAND_MAX;
    const trend = grades.map((g) => ({ date: g.gradedAt, score: g.score }));
    let trendDirection = null;
    if (trend.length >= 3) {
      const first = trend.slice(0, Math.ceil(trend.length / 2));
      const second = trend.slice(Math.ceil(trend.length / 2));
      const mean = (arr) => arr.reduce((a, b) => a + b.score, 0) / arr.length;
      const delta = mean(second) - mean(first);
      trendDirection = delta > 0.3 ? 'up' : delta < -0.3 ? 'down' : 'steady';
    }
    const totalIssues = await GrammarFinding.countDocuments({ tenantId: req.tenantId, submissionId: { $in: recent.map((r) => r._id) }, source: 'ai' });
    res.json({
      totalSpeakings: total,
      gradedSpeakings: graded,
      drafts,
      averageScore: average == null ? null : Math.round(average * 10) / 10,
      averageScaleMax: scaleMax,
      gradedCountForAverage: gradedAvg[0]?.avg != null ? graded : 0,
      trend,
      trendDirection,
      recentIssues: totalIssues,
      recent: recent.map((s) => ({
        id: s._id,
        title: s.title || `Speaking practice ${new Date(s.createdAt).toLocaleDateString('en-GB')}`,
        status: s.status,
        submittedAt: s.submittedAt,
        durationMs: s.audio?.durationMs || 0,
      })),
    });
  }),
);

export default router;
