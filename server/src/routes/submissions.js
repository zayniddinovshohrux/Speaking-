import { Router } from 'express';
import { SpeakingSubmission, SUBMISSION_STATUS } from '../models/SpeakingSubmission.js';
import { GrammarFinding, Grade } from '../models/Review.js';
import { authenticate, requireTenant } from '../middleware/auth.js';
import { asyncHandler, badRequest, conflict, notFound, forbidden, parsePagination, paged } from '../lib/http.js';
import { loadSubmissionForUser, submissionDetail, submissionSummary, validateSpan } from '../services/submissions.js';
import { findingSchema } from '../validators/schemas.js';
import { storage } from '../services/storage.js';
import { tenantFilter } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { effectiveGradingScale, isValidBandScore, snapBandScore } from '../lib/grading.js';

const router = Router();
router.use(authenticate, requireTenant);

/** List submissions visible to the caller, with filters and pagination. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = tenantFilter(req);
    if (req.user.role === 'student') {
      filter.studentId = req.user._id;
      filter.status = { $ne: 'draft' };
    } else if (req.user.role === 'teacher') {
      const { teacherStudentIds } = await import('../services/access.js');
      const ids = await teacherStudentIds(req.tenantId, req.user._id);
      filter.$or = [{ assignedTeacherId: req.user._id }, { studentId: { $in: ids } }];
      if (req.query.scope === 'mine') filter.$or = [{ assignedTeacherId: req.user._id }];
    } else if (req.user.role !== 'center_admin') {
      throw forbidden();
    }
    if (req.query.status && req.query.status !== 'all') {
      if (!SUBMISSION_STATUS.includes(req.query.status)) throw badRequest('Unknown status filter.');
      filter.status = req.query.status;
    } else if (req.user.role !== 'student') {
      filter.status = filter.status || { $ne: 'draft' };
    }
    if (req.query.studentId) {
      if (req.user.role === 'teacher') {
        const { canTeacherAccessStudent } = await import('../services/access.js');
        const ok = await canTeacherAccessStudent(req.tenantId, req.user._id, req.query.studentId);
        if (!ok) throw notFound('Student not found.');
      }
      filter.studentId = req.query.studentId;
    }
    if (req.query.q) {
      filter.$and = [...(filter.$and || []), { $or: [{ title: new RegExp(req.query.q.slice(0, 60), 'i') }, { originalTranscript: new RegExp(req.query.q.slice(0, 60), 'i') }] }];
    }
    const [items, total] = await Promise.all([
      SpeakingSubmission.find(filter)
        .sort({ submittedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('studentId', 'firstName lastName username studentProfile level'),
      SpeakingSubmission.countDocuments(filter),
    ]);
    res.json(paged(items.map(submissionSummary), total, { page, limit }));
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const submission = await loadSubmissionForUser(req.user, req.params.id);
    res.json(await submissionDetail(submission));
  }),
);

/** Authenticated audio streaming — never a public URL. */
router.get(
  '/:id/audio',
  asyncHandler(async (req, res) => {
    const submission = await loadSubmissionForUser(req.user, req.params.id, { withStudent: false });
    if (!submission.audio?.key || submission.audio.deletedAt) throw notFound('Audio is no longer available for this speaking.');
    const buffer = await storage.get(submission.audio.key);
    res.setHeader('Content-Type', submission.audio.mimeType || 'audio/webm');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }),
);

// ---- Teacher review -------------------------------------------------------

router.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    const submission = await loadSubmissionForUser(req.user, req.params.id, { withStudent: false });
    const next = String(req.body?.status || '');
    const allowed = { submitted: ['in_review'], in_review: ['graded', 'returned', 'submitted'], returned: ['in_review'], graded: ['in_review'] };
    if (!allowed[submission.status]?.includes(next)) {
      throw conflict(`A ${submission.status.replace('_', ' ')} speaking cannot move to ${next || 'that state'}.`, 'invalid_transition');
    }
    if (next === 'in_review') {
      submission.status = 'in_review';
      submission.reviewedAt = submission.reviewedAt || new Date();
      submission.reviewerId = req.user._id;
    } else if (next === 'submitted') {
      submission.status = 'submitted';
    } else if (next === 'returned') {
      submission.status = 'returned';
      submission.returnedAt = new Date();
      submission.returnReason = String(req.body?.reason || '').slice(0, 500);
      const { notifyUser } = await import('../services/notify.js');
      await notifyUser({
        tenantId: req.tenantId,
        userId: submission.studentId,
        type: 'submission.returned',
        title: 'Your teacher asked for a revision',
        body: submission.returnReason || 'Open the speaking to read the feedback.',
        link: `/history/${submission._id}`,
      });
    }
    await submission.save();
    await audit(req, `submission.status.${next}`, { targetType: 'SpeakingSubmission', targetId: submission._id });
    res.json({ id: submission._id, status: submission.status });
  }),
);

/** Teacher-added corrections. Offsets are validated against the stored transcript. */
router.post(
  '/:id/findings',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    if (req.user.role === 'teacher' && !req.tenant.features.teacherCorrections) throw forbidden('Teacher corrections are disabled for this learning center.');
    const submission = await loadSubmissionForUser(req.user, req.params.id, { withStudent: false });
    if (!['submitted', 'in_review', 'returned'].includes(submission.status)) {
      throw conflict('Corrections can only be added while a speaking is under review.', 'invalid_status');
    }
    const text = submission.editedTranscript ?? submission.originalTranscript;
    const input = findingSchema.parse(req.body);
    validateSpan(text, input);
    if (!input.suggestion.trim() && !input.explanation.trim()) {
      throw badRequest('Add a suggested correction or an explanation.', { suggestion: 'Add a correction or note.' });
    }
    const existing = await GrammarFinding.findOne({
      tenantId: req.tenantId,
      submissionId: submission._id,
      source: 'teacher',
      start: input.start,
      end: input.end,
    });
    if (existing) throw conflict('You already added a correction for that phrase.', 'duplicate_finding');
    const finding = await GrammarFinding.create({
      tenantId: req.tenantId,
      submissionId: submission._id,
      source: 'teacher',
      authorId: req.user._id,
      category: input.category,
      original: input.original,
      start: input.start,
      end: input.end,
      suggestion: input.suggestion,
      explanation: input.explanation,
      severity: input.severity,
      confidence: 1,
    });
    submission.teacherFindingCount = await GrammarFinding.countDocuments({ submissionId: submission._id, source: 'teacher' });
    if (submission.status === 'submitted') {
      submission.status = 'in_review';
      submission.reviewedAt = new Date();
      submission.reviewerId = req.user._id;
    }
    await submission.save();
    res.status(201).json({
      id: finding._id,
      source: 'teacher',
      category: finding.category,
      original: finding.original,
      start: finding.start,
      end: finding.end,
      suggestion: finding.suggestion,
      explanation: finding.explanation,
      severity: finding.severity,
      confidence: 1,
    });
  }),
);

router.delete(
  '/:id/findings/:findingId',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    const submission = await loadSubmissionForUser(req.user, req.params.id, { withStudent: false });
    if (submission.status === 'graded') throw conflict('Graded speakings are locked. Reopen the review to edit corrections.', 'locked');
    const finding = await GrammarFinding.findOne({ _id: req.params.findingId, submissionId: submission._id, tenantId: req.tenantId });
    if (!finding) throw notFound('Correction not found.');
    if (finding.source !== 'teacher') throw forbidden('Automated findings cannot be deleted, only disregarded in review.');
    if (req.user.role === 'teacher' && String(finding.authorId) !== String(req.user._id)) throw forbidden();
    await finding.deleteOne();
    submission.teacherFindingCount = await GrammarFinding.countDocuments({ submissionId: submission._id, source: 'teacher' });
    await submission.save();
    res.json({ ok: true });
  }),
);

/** Grading: the authoritative score lives here, never in chat. */
router.post(
  '/:id/grade',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    const submission = await loadSubmissionForUser(req.user, req.params.id, { withStudent: false });
    if (submission.status === 'draft') throw conflict('That speaking has not been submitted yet.', 'not_submitted');
    if (req.user.role === 'teacher' && String(submission.assignedTeacherId) !== String(req.user._id)) {
      const { canTeacherAccessStudent } = await import('../services/access.js');
      if (!(await canTeacherAccessStudent(req.tenantId, req.user._id, submission.studentId))) throw forbidden();
    }
    // IELTS band scale 0–9 (half-band steps), whatever a legacy tenant
    // document still stores. Grades written before this change keep the
    // scaleMax snapshot they were created with.
    const { gradingScaleMin: min, gradingScaleMax: max, allowDecimalGrades } = effectiveGradingScale(req.tenant.settings);
    const raw = req.body?.score;
    const score = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof score !== 'number' || Number.isNaN(score)) throw badRequest('Enter a numeric score.', { score: 'Score is required.' });
    if (score < min || score > max) throw badRequest(`Score must be between ${min} and ${max}.`, { score: `Use a score from ${min} to ${max}.` });
    if (!isValidBandScore(score, allowDecimalGrades)) {
      throw badRequest(
        allowDecimalGrades ? 'IELTS band scores go up in half-band steps (for example 7.5).' : 'This learning center uses whole-number scores.',
        { score: allowDecimalGrades ? 'Use a whole or half band, such as 7 or 7.5.' : 'Use a whole number.' },
      );
    }
    const feedback = String(req.body?.feedback || '').slice(0, 4000);
    const rubric = Array.isArray(req.body?.rubric)
      ? req.body.rubric
          .filter((r) => r && typeof r.criterion === 'string')
          .slice(0, 12)
          .map((r) => ({ criterion: r.criterion.slice(0, 60), score: snapBandScore(Number(r.score) || 0, allowDecimalGrades), comment: String(r.comment || '').slice(0, 500) }))
      : [];
    if (req.body?.returnForRevision) {
      submission.status = 'returned';
      submission.returnedAt = new Date();
      submission.returnReason = feedback || 'Please revise and resubmit.';
      await submission.save();
      const { notifyUser } = await import('../services/notify.js');
      await notifyUser({
        tenantId: req.tenantId,
        userId: submission.studentId,
        type: 'submission.returned',
        title: 'Your teacher asked for a revision',
        body: submission.returnReason,
        link: `/history/${submission._id}`,
      });
      return res.json({ returned: true, status: submission.status });
    }

    const rounded = Math.round(score * 100) / 100;
    const grade = await Grade.findOneAndUpdate(
      { submissionId: submission._id },
      {
        $set: {
          tenantId: req.tenantId,
          submissionId: submission._id,
          studentId: submission.studentId,
          teacherId: req.user._id,
          score: rounded,
          scoreScaleMin: min,
          scoreScaleMax: max,
          feedback,
          rubric,
          gradedAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    submission.status = 'graded';
    submission.gradedAt = new Date();
    submission.reviewedAt = submission.reviewedAt || new Date();
    submission.reviewerId = req.user._id;
    submission.teacherFindingCount = await GrammarFinding.countDocuments({ submissionId: submission._id, source: 'teacher' });
    submission.automatedFindingCount = await GrammarFinding.countDocuments({ submissionId: submission._id, source: 'ai' });
    await submission.save();

    const { notifyUser } = await import('../services/notify.js');
    const { Conversation, ChatMessage } = await import('../models/Review.js');
    const { findOrCreateConversation } = await import('../services/access.js');
    await notifyUser({
      tenantId: req.tenantId,
      userId: submission.studentId,
      type: 'grade.received',
      title: `Your speaking was graded: ${rounded}/${max}`,
      body: feedback ? feedback.slice(0, 140) : 'Open your history to read the full feedback.',
      link: `/history/${submission._id}`,
    });
    const conversation = await findOrCreateConversation(req.tenantId, submission.studentId, submission.assignedTeacherId, submission._id);
    const message = await ChatMessage.create({
      tenantId: req.tenantId,
      conversationId: conversation._id,
      senderId: null,
      senderRole: 'system',
      type: 'system_grade',
      content: `Speaking graded ${rounded}/${max}. Open the result to read feedback.`,
      submissionId: submission._id,
    });
    await Conversation.updateOne(
      { _id: conversation._id },
      {
        $set: { lastMessageAt: new Date(), lastMessagePreview: `Graded ${rounded}/${max}` },
        $inc: { unreadForStudent: 1 },
        $addToSet: { submissionRefs: submission._id },
      },
    );
    const io = req.app.get('io');
    if (io) {
      io.to(`conversation:${conversation._id}`).emit('chat:message', { conversationId: conversation._id, messageId: message._id });
      io.to(`user:${submission.studentId}`).emit('grade:new', { submissionId: submission._id, score: rounded });
    }
    await audit(req, 'submission.graded', { targetType: 'SpeakingSubmission', targetId: submission._id, metadata: { score: rounded, scaleMax: max } });
    res.json({ ok: true, grade: { score: grade.score, scaleMin: min, scaleMax: max, feedback: grade.feedback, gradedAt: grade.gradedAt }, status: submission.status });
  }),
);

export default router;
