import { Router } from 'express';
import mongoose from 'mongoose';
import { User, publicUser } from '../models/User.js';
import { Tenant } from '../models/Tenant.js';
import { AuditLog, Conversation, ChatMessage, Grade } from '../models/Review.js';
import { SpeakingSubmission } from '../models/SpeakingSubmission.js';
import { TeacherStudentAssignment } from '../models/ClassGroup.js';
import { authenticate, requireRole, tenantFilter } from '../middleware/auth.js';
import { asyncHandler, badRequest, conflict, notFound, forbidden } from '../lib/http.js';
import { tenantSchema } from '../validators/schemas.js';
import { audit } from '../lib/audit.js';
import { hashPassword } from '../lib/password.js';
import { speechStatus } from '../services/speech.js';
import { storageStatus } from '../services/storage.js';
import { env } from '../config/env.js';
import { Quote } from '../models/Review.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { IELTS_BAND_MAX, IELTS_BAND_MIN, normalizedScoreExpr } from '../lib/grading.js';

const router = Router();

// This router is mounted at /api/v1 so it can own several prefixes. Only run
// authentication for paths it actually serves: otherwise an unknown URL would
// answer "Sign in required" (401) instead of falling through to the JSON 404,
// which would mislead clients and mask typos in route names.
const OWNED_PREFIX = /^\/(settings|analytics|quotes|admin)(\/|$)/;
router.use((req, res, next) => {
  if (!OWNED_PREFIX.test(req.path)) return next('router');
  return authenticate(req, res, next);
});

function randomCode(len = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: len }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
}

// ---- Branding & settings (center admin) ---------------------------------

router.get(
  '/settings',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    if (!req.tenant) throw forbidden();
    res.json({
      tenant: {
        ...req.tenant.publicProfile(),
        contact: req.tenant.contact,
        features: req.tenant.features,
        settings: {
          ...req.tenant.settings.toObject?.() ?? req.tenant.settings,
          studentEnrollmentCode: req.tenant.settings.studentEnrollmentCode,
        },
        status: req.tenant.status,
      },
      integrationStatus: {
        speech: speechStatus(),
        storage: await storageStatus(),
        grammar: {
          provider: 'languagetool',
          configured: Boolean(env.LANGUAGETOOL_ENDPOINT),
          contextualExplanations: env.llmEnabled,
          message: env.llmEnabled
            ? 'Contextual explanations are enhanced by a language model.'
            : 'LanguageTool rules plus curated explanations are used. Add an LLM key for contextual explanations.',
        },
      },
    });
  }),
);

router.patch(
  '/settings',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const input = tenantSchema.partial().parse(req.body);
    const tenant = req.tenant;
    if (input.name) tenant.name = input.name;
    if (input.branding) {
      for (const key of ['logoMark', 'logoUrl', 'primary', 'accent', 'welcomeMessage']) {
        if (input.branding[key] !== undefined) tenant.branding[key] = input.branding[key];
      }
    }
    if (input.footer) {
      if (input.footer.label !== undefined) tenant.footer.label = input.footer.label;
      if (input.footer.url !== undefined) tenant.footer.url = input.footer.url;
    }
    if (input.contact) {
      for (const key of ['email', 'phone', 'website', 'address']) {
        if (input.contact[key] !== undefined) tenant.contact[key] = input.contact[key];
      }
    }
    if (input.features) {
      for (const [k, v] of Object.entries(input.features)) {
        if (v === true || v === false) tenant.features[k] = v;
      }
    }
    if (input.settings) {
      const numeric = ['gradingScaleMin', 'gradingScaleMax', 'audioRetentionDays', 'maxRecordingSeconds', 'minRecordingSeconds'];
      for (const key of numeric) {
        if (input.settings[key] !== undefined) tenant.settings[key] = Number(input.settings[key]);
      }
      for (const key of ['allowDecimalGrades', 'rubricEnabled', 'requireTeacherApprovalForStudentSignup', 'allowStudentTranscriptTyping']) {
        if (typeof input.settings[key] === 'boolean') tenant.settings[key] = input.settings[key];
      }
      if (Array.isArray(input.settings.rubricCriteria)) tenant.settings.rubricCriteria = input.settings.rubricCriteria.slice(0, 8).map(String);
      // The IELTS band scale is fixed at 0–9. Any scale sent by a client is
      // normalised away so no surface can reintroduce a 10-point scale.
      tenant.settings.gradingScaleMin = IELTS_BAND_MIN;
      tenant.settings.gradingScaleMax = IELTS_BAND_MAX;
    }
    tenant.markModified('branding');
    tenant.markModified('features');
    tenant.markModified('settings');
    await tenant.save();
    await audit(req, 'tenant.settings_updated', { targetType: 'Tenant', targetId: tenant._id });
    res.json({ ok: true, tenant: tenant.publicProfile() });
  }),
);

router.post(
  '/settings/rotate-enrollment-code',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    req.tenant.settings.studentEnrollmentCode = randomCode();
    await req.tenant.save();
    await audit(req, 'tenant.enrollment_code_rotated', { targetType: 'Tenant', targetId: req.tenant._id });
    res.json({ studentEnrollmentCode: req.tenant.settings.studentEnrollmentCode });
  }),
);

// ---- Analytics -----------------------------------------------------------

router.get(
  '/analytics/tenant',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const tenantId = req.tenantId;
    const [students, teachers, submissions, byStatus, gradeAgg, weekly, topTeachers] = await Promise.all([
      User.countDocuments({ tenantId, role: 'student', accountStatus: 'active' }),
      User.countDocuments({ tenantId, role: 'teacher', accountStatus: 'active' }),
      SpeakingSubmission.countDocuments({ tenantId, status: { $ne: 'draft' } }),
      SpeakingSubmission.aggregate([{ $match: { tenantId, status: { $ne: 'draft' } } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Grade.aggregate([{ $match: { tenantId } }, { $group: { _id: null, avg: { $avg: normalizedScoreExpr() }, count: { $sum: 1 }, max: { $max: '$scoreScaleMax' } } }]),
      SpeakingSubmission.aggregate([
        { $match: { tenantId, submittedAt: { $gte: new Date(Date.now() - 42 * 864e5) }, status: { $ne: 'draft' } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$submittedAt' } }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      Grade.aggregate([
        { $match: { tenantId } },
        { $group: { _id: '$teacherId', avg: { $avg: normalizedScoreExpr() }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'teacher' } },
      ]),
    ]);
    const statusMap = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
    res.json({
      totals: {
        students,
        teachers,
        submissions,
        pendingReview: (statusMap.submitted || 0) + (statusMap.in_review || 0),
        graded: statusMap.graded || 0,
        averageScore: gradeAgg[0]?.avg != null ? Math.round(gradeAgg[0].avg * 10) / 10 : null,
        // Report on the IELTS scale even if legacy grades were stored wider.
        averageScaleMax: IELTS_BAND_MAX,
      },
      byStatus: statusMap,
      weeklyVolume: weekly.map((w) => ({ date: w._id, count: w.count })),
      teacherWorkload: topTeachers.map((t) => ({
        teacherId: t._id,
        name: t.teacher[0] ? `${t.teacher[0].firstName} ${t.teacher[0].lastName}` : 'Unknown',
        graded: t.count,
        average: Math.round(t.avg * 10) / 10,
      })),
    });
  }),
);

router.get(
  '/analytics/teacher',
  requireRole('teacher', 'center_admin'),
  asyncHandler(async (req, res) => {
    const tenantId = req.tenantId;
    const { teacherStudentIds, canTeach } = await import('../services/access.js');
    if (!canTeach(req.user)) throw forbidden();
    const studentIds = await teacherStudentIds(tenantId, req.user._id);
    const [pending, graded, students, avg, distribution, recent] = await Promise.all([
      SpeakingSubmission.countDocuments({ tenantId, status: { $in: ['submitted', 'in_review'] }, studentId: { $in: studentIds } }),
      SpeakingSubmission.countDocuments({ tenantId, status: 'graded', studentId: { $in: studentIds } }),
      User.countDocuments({ tenantId, role: 'student', _id: { $in: studentIds }, accountStatus: 'active' }),
      Grade.aggregate([{ $match: { tenantId, teacherId: req.user._id } }, { $group: { _id: null, avg: { $avg: normalizedScoreExpr() }, n: { $sum: 1 } } }]),
      Grade.aggregate([
        { $match: { tenantId, teacherId: req.user._id } },
        { $group: { _id: { $floor: '$score' }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      SpeakingSubmission.find({ tenantId, status: { $in: ['submitted', 'in_review'] }, studentId: { $in: studentIds } })
        .sort({ submittedAt: 1 })
        .limit(15)
        .populate('studentId', 'firstName lastName displayName')
        .lean(),
    ]);
    res.json({
      totals: {
        students,
        pending,
        graded,
        average: avg[0]?.avg != null ? Math.round(avg[0].avg * 10) / 10 : null,
      },
      distribution: distribution.map((d) => ({ bucket: d._id, count: d.count })),
      queue: recent.map((s) => ({
        id: s._id,
        title: s.title || 'Speaking practice',
        submittedAt: s.submittedAt,
        student: s.studentId ? s.studentId.displayName || `${s.studentId.firstName} ${s.studentId.lastName}`.trim() : 'Student',
      })),
    });
  }),
);

// ---- Quotes --------------------------------------------------------------

router.get(
  '/quotes',
  asyncHandler(async (req, res) => {
    const quotes = await Quote.find({ active: true, verified: true }).select('text author source').limit(40).lean();
    res.json({ items: quotes.map((q) => ({ text: q.text, author: q.author, source: q.source })) });
  }),
);

// ---- Super admin ---------------------------------------------------------

router.get(
  '/admin/overview',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const [tenants, users, submissions, pending, recentAudit] = await Promise.all([
      Tenant.countDocuments(),
      User.countDocuments(),
      SpeakingSubmission.countDocuments(),
      SpeakingSubmission.countDocuments({ status: { $in: ['submitted', 'in_review'] } }),
      AuditLog.find().sort({ createdAt: -1 }).limit(10).lean(),
    ]);
    const tenantRows = await Tenant.find().sort({ name: 1 }).lean();
    const perTenant = await User.aggregate([{ $match: { tenantId: { $ne: null } } }, { $group: { _id: { tenantId: '$tenantId', role: '$role' }, count: { $sum: 1 } } }]);
    res.json({
      totals: { tenants, users, submissions, pending },
      tenants: tenantRows.map((t) => {
        const counts = perTenant.filter((p) => String(p._id.tenantId) === String(t._id));
        return {
          id: t._id,
          name: t.name,
          slug: t.slug,
          status: t.status,
          createdAt: t.createdAt,
          students: counts.find((c) => c._id.role === 'student')?.count || 0,
          teachers: counts.find((c) => c._id.role === 'teacher')?.count || 0,
          admins: counts.find((c) => c._id.role === 'center_admin')?.count || 0,
          features: t.features,
          branding: t.branding,
          enrollmentCode: t.settings.studentEnrollmentCode,
        };
      }),
      recentAudit: recentAudit.map((a) => ({ id: a._id, action: a.action, actorRole: a.actorRole, createdAt: a.createdAt, targetType: a.targetType })),
    });
  }),
);

router.get(
  '/admin/tenants',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const tenants = await Tenant.find().sort({ name: 1 }).lean();
    res.json({
      items: tenants.map((t) => ({
        ...t,
        id: t._id,
        enrollmentCode: t.settings.studentEnrollmentCode,
      })),
    });
  }),
);

router.post(
  '/admin/tenants',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const input = tenantSchema.parse(req.body);
    const slug = input.slug || input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 40);
    if (await Tenant.exists({ slug })) throw conflict('A learning center with that address already exists.');
    const tenant = await Tenant.create({
      name: input.name,
      slug,
      branding: input.branding,
      footer: input.footer,
      contact: input.contact,
      features: input.features,
      settings: { ...(input.settings || {}), studentEnrollmentCode: randomCode() },
      createdBy: req.user._id,
    });
    await audit(req, 'tenant.created', { targetType: 'Tenant', targetId: tenant._id, metadata: { slug } });
    res.status(201).json({ id: tenant._id, slug: tenant.slug, enrollmentCode: tenant.settings.studentEnrollmentCode });
  }),
);

router.patch(
  '/admin/tenants/:id',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw notFound('Learning center not found.');
    if (req.body?.status && ['active', 'suspended', 'onboarding'].includes(req.body.status)) {
      tenant.status = req.body.status;
      await audit(req, 'tenant.status_changed', { targetType: 'Tenant', targetId: tenant._id, metadata: { status: tenant.status } });
      await tenant.save();
      return res.json({ id: tenant._id, status: tenant.status });
    }
    const input = tenantSchema.partial().parse(req.body);
    if (input.name) tenant.name = input.name;
    if (input.branding) Object.assign(tenant.branding, input.branding);
    if (input.footer) Object.assign(tenant.footer, input.footer);
    if (input.contact) Object.assign(tenant.contact, input.contact);
    if (input.features) tenant.features = { ...tenant.features.toObject?.() ?? tenant.features, ...input.features };
    if (input.settings) {
      for (const [k, v] of Object.entries(input.settings)) {
        // Enrollment codes are canonical uppercase so signup matching is stable.
        tenant.settings[k] = k === 'studentEnrollmentCode' && typeof v === 'string' ? v.trim().toUpperCase() : v;
      }
      tenant.markModified('settings');
    }
    tenant.markModified('branding');
    tenant.markModified('features');
    await tenant.save();
    await audit(req, 'tenant.updated', { targetType: 'Tenant', targetId: tenant._id });
    res.json({ ok: true });
  }),
);

/** Creates the first center admin for a tenant. Never returns an existing password. */
router.post(
  '/admin/tenants/:id/admin',
  requireRole('super_admin'),
  rateLimit({ windowMs: 60_000, max: 10, keyPrefix: 'tenant-admin' }),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw notFound('Learning center not found.');
    const firstName = String(req.body?.firstName || '').trim();
    const lastName = String(req.body?.lastName || '').trim();
    const username = String(req.body?.username || '').trim();
    if (!firstName || !lastName || !/^[a-zA-Z0-9._-]{3,32}$/.test(username)) throw badRequest('Provide a first name, last name, and a valid username.');
    if (await User.exists({ usernameLower: username.toLowerCase() })) throw conflict('That username is already taken.');
    const temp = `${randomCode(6).toLowerCase()}${Math.floor(Math.random() * 90 + 10)}Aa1`;
    const user = await User.create({
      tenantId: tenant._id,
      firstName: firstName.slice(0, 60),
      lastName: lastName.slice(0, 60),
      username,
      usernameLower: username.toLowerCase(),
      passwordHash: await hashPassword(temp),
      role: 'center_admin',
      mustChangePassword: true,
      createdBy: req.user._id,
    });
    await audit(req, 'tenant.admin_created', { targetType: 'User', targetId: user._id, metadata: { tenantId: tenant._id } });
    res.status(201).json({ user: publicUser(user), temporaryPassword: temp });
  }),
);

router.get(
  '/admin/users',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.tenantId) filter.tenantId = req.query.tenantId;
    const users = await User.find(filter).sort({ createdAt: -1 }).limit(200).populate('tenantId', 'name slug').lean();
    res.json({
      items: users.map((u) => ({ ...publicUser(u), tenant: u.tenantId ? { name: u.tenantId.name, slug: u.tenantId.slug } : null })),
    });
  }),
);

router.get(
  '/admin/audit',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const filter = {};
    // Only accept a real ObjectId: ?tenantId[$ne]=x parses to an object and
    // would otherwise become a query operator.
    if (typeof req.query.tenantId === 'string' && mongoose.isValidObjectId(req.query.tenantId)) {
      filter.tenantId = req.query.tenantId;
    }
    if (typeof req.query.action === 'string' && req.query.action.trim()) {
      const escaped = req.query.action.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.action = new RegExp(escaped, 'i');
    }
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
    const [items, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).limit(limit).populate('actorId', 'firstName lastName username role').lean(),
      AuditLog.countDocuments(filter),
    ]);
    res.json({
      total,
      items: items.map((a) => ({
        id: a._id,
        action: a.action,
        actor: a.actorId ? `${a.actorId.firstName} ${a.actorId.lastName}` : 'system',
        actorRole: a.actorRole,
        targetType: a.targetType,
        targetId: a.targetId,
        metadata: a.metadata,
        ip: a.ip,
        createdAt: a.createdAt,
      })),
    });
  }),
);

router.get(
  '/admin/health',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const mongoose = (await import('mongoose')).default;
    const startedAt = Date.now();
    const [users, tenants, submissions, messages, grades] = await Promise.all([
      User.estimatedDocumentCount(),
      Tenant.estimatedDocumentCount(),
      SpeakingSubmission.estimatedDocumentCount(),
      ChatMessage.estimatedDocumentCount(),
      Grade.estimatedDocumentCount(),
    ]);
    res.json({
      status: mongoose.connection.readyState === 1 ? 'ok' : 'degraded',
      database: { state: ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState], latencyMs: Date.now() - startedAt },
      counts: { users, tenants, submissions, messages, grades },
      integrations: { speech: speechStatus(), storage: await storageStatus() },
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    });
  }),
);

/** Audited support view: super admins see tenant aggregates, not private transcripts. */
router.get(
  '/admin/tenants/:id/insight',
  requireRole('super_admin'),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw notFound('Learning center not found.');
    const tenantId = tenant._id;
    const [users, submissions, graded, conversations, recentAudit] = await Promise.all([
      User.countDocuments({ tenantId }),
      SpeakingSubmission.countDocuments({ tenantId, status: { $ne: 'draft' } }),
      Grade.countDocuments({ tenantId }),
      Conversation.countDocuments({ tenantId }),
      AuditLog.find({ tenantId }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);
    await audit(req, 'admin.tenant_insight_viewed', { targetType: 'Tenant', targetId: tenantId });
    res.json({
      tenant: tenant.publicProfile(),
      status: tenant.status,
      counts: { users, submissions, graded, conversations },
      settings: { ...tenant.settings.toObject?.() ?? tenant.settings },
      recentAudit: recentAudit.map((a) => ({ action: a.action, createdAt: a.createdAt, actorRole: a.actorRole })),
      note: 'Aggregate insight only. Transcripts and audio are not exposed through platform administration.',
    });
  }),
);

export default router;
