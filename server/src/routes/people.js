import { Router } from 'express';
import mongoose from 'mongoose';
import { User, publicUser, ROLES } from '../models/User.js';
import { ClassGroup, TeacherStudentAssignment, SpeakingTask } from '../models/ClassGroup.js';
import { Grade, AuditLog, UserNotification, Conversation } from '../models/Review.js';
import { SpeakingSubmission } from '../models/SpeakingSubmission.js';
import { authenticate, requireRole, requireTenant, tenantFilter } from '../middleware/auth.js';
import { asyncHandler, badRequest, conflict, notFound, forbidden, parsePagination, paged } from '../lib/http.js';
import { createUserSchema, updateUserSchema, password } from '../validators/schemas.js';
import { hashPassword } from '../lib/password.js';
import { teacherStudentIds, canTeacherAccessStudent, resolvePrimaryTeacher } from '../services/access.js';
import { notifyUser } from '../services/notify.js';
import { audit } from '../lib/audit.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { normalizedScoreExpr } from '../lib/grading.js';

const router = Router();
router.use(authenticate);

// ---- Self-service (no tenant required) -----------------------------------
// These act on the caller's own account. A super admin has no tenant, so they
// must live above the tenant guard or that role could never edit its profile,
// change its password or read its notifications.

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    res.json(publicUser(req.user));
  }),
);

router.patch(
  '/me',
  asyncHandler(async (req, res) => {
    const allowed = ['firstName', 'lastName', 'appearance'];
    for (const key of allowed) {
      if (typeof req.body?.[key] === 'string' && req.body[key].trim()) req.user[key] = req.body[key].trim().slice(0, 60);
    }
    if (req.body?.sidebarMode !== undefined) {
      if (!['default', 'minimal'].includes(req.body.sidebarMode)) throw badRequest("Sidebar mode must be 'default' or 'minimal'.", { sidebarMode: 'Choose Default or Minimal.' });
      req.user.sidebarMode = req.body.sidebarMode;
    }
    if (req.body?.username && req.body.username !== req.user.username) {
      const next = String(req.body.username).trim();
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(next)) throw badRequest('Use 3–32 letters, numbers, dots, dashes, or underscores.', { username: 'Invalid username.' });
      // Platform accounts are unique across centres; centre accounts only within theirs.
      const taken = req.tenantId
        ? await User.exists({ tenantId: req.tenantId, usernameLower: next.toLowerCase(), _id: { $ne: req.user._id } })
        : await User.exists({ tenantId: null, usernameLower: next.toLowerCase(), _id: { $ne: req.user._id } });
      if (taken) throw conflict('That username is already taken.', 'username_taken');
      req.user.username = next;
      req.user.usernameLower = next.toLowerCase();
    }
    if (req.body?.preferences && typeof req.body.preferences === 'object') {
      for (const key of ['grammarDetection', 'motivationalQuotes', 'notifyNewMessages', 'notifyGrades', 'notificationsMuted']) {
        if (typeof req.body.preferences[key] === 'boolean') req.user.preferences[key] = req.body.preferences[key];
      }
      req.user.markModified('preferences');
    }
    if (req.user.role === 'teacher' && req.body?.teacherProfile && typeof req.body.teacherProfile === 'object') {
      if (typeof req.body.teacherProfile.headline === 'string') req.user.teacherProfile.headline = req.body.teacherProfile.headline.slice(0, 140);
      if (typeof req.body.teacherProfile.bio === 'string') req.user.teacherProfile.bio = req.body.teacherProfile.bio.slice(0, 1000);
      if (typeof req.body.teacherProfile.availability === 'string') req.user.teacherProfile.availability = req.body.teacherProfile.availability.slice(0, 300);
    }
    await req.user.save();
    res.json(publicUser(req.user));
  }),
);

router.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const filter = { userId: req.user._id };
    if (req.tenantId) filter.tenantId = req.tenantId;
    const [items, unread] = await Promise.all([
      UserNotification.find(filter).sort({ createdAt: -1 }).limit(30).lean(),
      UserNotification.countDocuments({ ...filter, readAt: null }),
    ]);
    res.json({
      unread,
      items: items.map((n) => ({ id: n._id, type: n.type, title: n.title, body: n.body, link: n.link, readAt: n.readAt, createdAt: n.createdAt })),
    });
  }),
);

router.post(
  '/notifications/read',
  asyncHandler(async (req, res) => {
    const filter = { userId: req.user._id, readAt: null };
    if (req.tenantId) filter.tenantId = req.tenantId;
    if (req.body?.id) filter._id = req.body.id;
    await UserNotification.updateMany(filter, { $set: { readAt: new Date() } });
    res.json({ ok: true });
  }),
);

// ---- Everything below is tenant-scoped -----------------------------------
router.use(requireTenant);

// ---- Directory -----------------------------------------------------------

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50 });
    const filter = tenantFilter(req);
    if (req.query.role) {
      if (!ROLES.includes(req.query.role) || req.query.role === 'super_admin') throw badRequest('Unknown role.');
      filter.role = req.query.role;
    }
    if (req.user.role === 'student') {
      filter.role = 'teacher';
    } else if (req.user.role === 'teacher') {
      // Teachers see their own students and fellow teachers, nothing more.
      if (req.query.role === 'student' || !req.query.role) {
        const ids = await teacherStudentIds(req.tenantId, req.user._id);
        filter.role = 'student';
        filter._id = { $in: ids };
      }
    } else if (req.user.role !== 'center_admin') {
      throw forbidden();
    }
    if (req.query.q) {
      const rx = new RegExp(String(req.query.q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ firstName: rx }, { lastName: rx }, { username: rx }];
    }
    if (req.query.status) filter.accountStatus = req.query.status;
    const [items, total] = await Promise.all([
      User.find(filter).sort({ lastName: 1, firstName: 1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    res.json(paged(items.map(publicUser), total, { page, limit }));
  }),
);

router.get(
  '/teachers',
  asyncHandler(async (req, res) => {
    // A centre admin can also teach. The roster must include them or students
    // would have no teacher to message in a single-teacher centre.
    const teachers = await User.find(
      tenantFilter(req, {
        accountStatus: 'active',
        $or: [{ role: 'teacher' }, { role: 'center_admin', teaches: true }],
      }),
    )
      .select('firstName lastName displayName username role teacherProfile')
      .sort({ firstName: 1 })
      .lean();
    res.json({
      items: teachers.map((t) => ({
        id: t._id,
        fullName: t.displayName || `${t.firstName} ${t.lastName}`.trim(),
        username: t.username,
        role: t.role,
        headline: t.teacherProfile?.headline || '',
      })),
    });
  }),
);

// ---- Teacher roster & student detail ------------------------------------

router.get(
  '/students/:id',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    const student = await User.findOne({ _id: req.params.id, tenantId: req.tenantId, role: 'student' }).lean();
    if (!student) throw notFound('Student not found.');
    if (req.user.role === 'teacher' && !(await canTeacherAccessStudent(req.tenantId, req.user._id, student._id))) {
      throw notFound('Student not found.');
    }
    const [submissions, grades, average, teacher] = await Promise.all([
      SpeakingSubmission.find({ tenantId: req.tenantId, studentId: student._id, status: { $ne: 'draft' } })
        .sort({ submittedAt: -1 })
        .limit(20)
        .lean(),
      Grade.find({ tenantId: req.tenantId, studentId: student._id }).sort({ gradedAt: -1 }).limit(20).lean(),
      Grade.aggregate([{ $match: { tenantId: req.tenantId, studentId: student._id } }, { $group: { _id: null, avg: { $avg: normalizedScoreExpr() }, n: { $sum: 1 } } }]),
      student.studentProfile?.primaryTeacherId ? User.findById(student.studentProfile.primaryTeacherId).select('firstName lastName') : null,
    ]);
    res.json({
      student: publicUser(student),
      primaryTeacher: teacher ? { id: teacher._id, fullName: `${teacher.firstName} ${teacher.lastName}` } : null,
      stats: {
        averageScore: average[0]?.avg != null ? Math.round(average[0].avg * 10) / 10 : null,
        gradedCount: average[0]?.n || 0,
        submittedCount: submissions.filter((s) => ['submitted', 'in_review', 'graded', 'returned'].includes(s.status)).length,
      },
      submissions: submissions.map((s) => ({
        id: s._id,
        title: s.title || 'Speaking practice',
        status: s.status,
        submittedAt: s.submittedAt,
        durationMs: s.audio?.durationMs || 0,
        grammarErrorCount: s.automatedFindingCount,
      })),
      grades: grades.map((g) => ({ id: g._id, submissionId: g.submissionId, score: g.score, gradedAt: g.gradedAt })),
    });
  }),
);

// ---- Admin: people management -------------------------------------------

router.post(
  '/',
  requireRole('center_admin'),
  rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'create-user' }),
  asyncHandler(async (req, res) => {
    const input = createUserSchema.parse(req.body);
    if (input.role === 'center_admin' && req.tenant.settings.adminsCanCreateAdmins === false) throw forbidden();
    const usernameLower = input.username.toLowerCase();
    if (await User.exists({ usernameLower })) throw conflict('That username is already taken.', 'username_taken');
    const tempPassword = input.password || `${Math.random().toString(36).slice(2, 8)}${Math.floor(Math.random() * 90 + 10)}Aa1`;
    const user = await User.create({
      tenantId: req.tenantId,
      firstName: input.firstName,
      lastName: input.lastName,
      username: input.username,
      usernameLower,
      passwordHash: await hashPassword(tempPassword),
      role: input.role,
      mustChangePassword: !input.password,
      accountStatus: 'active',
      studentProfile: { level: input.level || 'A2' },
      createdBy: req.user._id,
    });
    if (input.role === 'student' && input.teacherId) {
      if (!mongoose.isValidObjectId(input.teacherId)) throw badRequest('Invalid teacher.');
      const teacher = await User.exists({ _id: input.teacherId, tenantId: req.tenantId, role: 'teacher' });
      if (!teacher) throw badRequest('Teacher not found in this learning center.');
      await TeacherStudentAssignment.create({ tenantId: req.tenantId, teacherId: input.teacherId, studentId: user._id, createdBy: req.user._id });
      await User.updateOne({ _id: user._id }, { $set: { 'studentProfile.primaryTeacherId': input.teacherId } });
    }
    await audit(req, 'user.created', { targetType: 'User', targetId: user._id, metadata: { role: input.role } });
    res.status(201).json({
      user: publicUser(user),
      temporaryPassword: input.password ? undefined : tempPassword,
      note: input.password ? 'Password set by administrator.' : 'Share this temporary password securely. The user must change it after signing in.',
    });
  }),
);

router.patch(
  '/:id',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const target = await User.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!target) throw notFound('User not found.');
    if (target.role === 'super_admin') throw forbidden();

    // A requested role change is refused explicitly rather than ignored: the
    // old code returned 200 and left the role untouched, which looks like
    // success to an admin and is a silent security surprise.
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'role')) {
      throw badRequest(
        'Changing a user’s role is not supported here. Create a new account with the correct role instead.',
        { role: 'Role cannot be changed.' },
      );
    }
    const input = updateUserSchema.parse(req.body || {});
    if (Object.keys(input).length === 0) throw badRequest('Nothing to update.');

    if (String(target._id) === String(req.user._id) && input.accountStatus && input.accountStatus !== 'active') {
      throw badRequest('You cannot deactivate your own admin account.');
    }
    if (input.accountStatus === 'suspended' || input.accountStatus === 'pending') {
      // Never let a centre lose its last administrator by accident.
      if (target.role === 'center_admin') {
        const otherAdmins = await User.countDocuments({
          tenantId: req.tenantId,
          role: 'center_admin',
          accountStatus: 'active',
          _id: { $ne: target._id },
        });
        if (otherAdmins === 0) throw badRequest('This is the centre’s only active admin. Promote another admin first.');
      }
    }

    if (input.firstName !== undefined) target.firstName = input.firstName;
    if (input.lastName !== undefined) target.lastName = input.lastName;
    if (input.accountStatus !== undefined) target.accountStatus = input.accountStatus;
    if (input.level !== undefined) {
      if (target.role !== 'student') throw badRequest('Only students have a level.');
      target.studentProfile.level = input.level;
    }
    await target.save();
    await audit(req, 'user.updated', { targetType: 'User', targetId: target._id, metadata: { fields: Object.keys(input) } });
    res.json(publicUser(target));
  }),
);

/** Admin-initiated password reset: generates a one-time password, never reveals the old one. */
router.post(
  '/:id/reset-password',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const target = await User.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!target || target.role === 'super_admin') throw notFound('User not found.');
    const temp = `${Math.random().toString(36).slice(2, 8)}${Math.floor(Math.random() * 90 + 10)}Aa1`;
    target.passwordHash = await hashPassword(temp);
    target.mustChangePassword = true;
    target.failedLoginCount = 0;
    target.lockedUntil = null;
    await target.save();
    await audit(req, 'user.password_reset', { targetType: 'User', targetId: target._id });
    res.json({ temporaryPassword: temp, note: 'Deliver this to the user in person or through your verified channel. It is shown once.' });
  }),
);

// ---- Groups --------------------------------------------------------------

router.get(
  '/groups/all',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    const filter = tenantFilter(req, { archivedAt: null });
    if (req.user.role === 'teacher') filter.teacherIds = req.user._id;
    const groups = await ClassGroup.find(filter)
      .populate('teacherIds', 'firstName lastName')
      .populate('studentIds', 'firstName lastName username')
      .sort({ name: 1 })
      .lean();
    res.json({
      items: groups.map((g) => ({
        id: g._id,
        name: g.name,
        description: g.description,
        teachers: g.teacherIds.map((t) => ({ id: t._id, fullName: `${t.firstName} ${t.lastName}` })),
        students: g.studentIds.map((s) => ({ id: s._id, fullName: `${s.firstName} ${s.lastName}`, username: s.username })),
        studentCount: g.studentIds.length,
      })),
    });
  }),
);

router.post(
  '/groups',
  requireRole('center_admin', 'teacher'),
  asyncHandler(async (req, res) => {
    if (!req.tenant.features.groups) throw forbidden('Groups are disabled for this learning center.');
    const name = String(req.body?.name || '').trim();
    if (name.length < 2) throw badRequest('Give the group a name.', { name: 'Required.' });
    const teacherIds = Array.isArray(req.body?.teacherIds) ? req.body.teacherIds : req.user.role === 'teacher' ? [String(req.user._id)] : [];
    const validTeachers = await User.find({ _id: { $in: teacherIds }, tenantId: req.tenantId, role: 'teacher' }).distinct('_id');
    if (req.user.role === 'teacher' && validTeachers.length === 0) throw forbidden();
    const group = await ClassGroup.create({
      tenantId: req.tenantId,
      name: name.slice(0, 80),
      description: String(req.body?.description || '').slice(0, 500),
      teacherIds: [...new Set(validTeachers.map(String))],
      createdBy: req.user._id,
    });
    await audit(req, 'group.created', { targetType: 'ClassGroup', targetId: group._id });
    res.status(201).json({ id: group._id, name: group.name });
  }),
);

router.patch(
  '/groups/:id',
  requireRole('center_admin', 'teacher'),
  asyncHandler(async (req, res) => {
    const group = await ClassGroup.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!group) throw notFound('Group not found.');
    if (req.user.role === 'teacher' && !group.teacherIds.map(String).includes(String(req.user._id))) throw notFound('Group not found.');
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) group.name = req.body.name.trim().slice(0, 80);
    if (typeof req.body?.description === 'string') group.description = req.body.description.slice(0, 500);
    if (Array.isArray(req.body?.studentIds)) {
      const valid = await User.find({ _id: { $in: req.body.studentIds }, tenantId: req.tenantId, role: 'student' }).distinct('_id');
      group.studentIds = valid;
    }
    if (Array.isArray(req.body?.teacherIds) && req.user.role === 'center_admin') {
      const valid = await User.find({ _id: { $in: req.body.teacherIds }, tenantId: req.tenantId, role: 'teacher' }).distinct('_id');
      group.teacherIds = valid;
    }
    await group.save();
    res.json({ id: group._id, name: group.name, studentCount: group.studentIds.length });
  }),
);

router.delete(
  '/groups/:id',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const group = await ClassGroup.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!group) throw notFound('Group not found.');
    group.archivedAt = new Date();
    await group.save();
    res.json({ ok: true });
  }),
);

// ---- Teacher-student assignment -----------------------------------------

router.get(
  '/assignments',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const assignments = await TeacherStudentAssignment.find(tenantFilter(req))
      .populate('teacherId', 'firstName lastName')
      .populate('studentId', 'firstName lastName username')
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json({
      items: assignments.map((a) => ({
        id: a._id,
        teacher: a.teacherId ? { id: a.teacherId._id, fullName: `${a.teacherId.firstName} ${a.teacherId.lastName}` } : null,
        student: a.studentId ? { id: a.studentId._id, fullName: `${a.studentId.firstName} ${a.studentId.lastName}`, username: a.studentId.username } : null,
        createdAt: a.createdAt,
      })),
    });
  }),
);

router.post(
  '/assignments',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const { teacherId, studentId } = req.body || {};
    if (!mongoose.isValidObjectId(teacherId) || !mongoose.isValidObjectId(studentId)) throw badRequest('Choose a teacher and a student.');
    const [teacher, student] = await Promise.all([
      User.exists({ _id: teacherId, tenantId: req.tenantId, role: 'teacher', accountStatus: 'active' }),
      User.exists({ _id: studentId, tenantId: req.tenantId, role: 'student' }),
    ]);
    if (!teacher || !student) throw notFound('Teacher or student not found in this learning center.');
    await TeacherStudentAssignment.findOneAndUpdate(
      { tenantId: req.tenantId, teacherId, studentId },
      { $setOnInsert: { tenantId: req.tenantId, teacherId, studentId, createdBy: req.user._id } },
      { upsert: true, new: true },
    );
    await User.updateOne({ _id: studentId, 'studentProfile.primaryTeacherId': null }, { $set: { 'studentProfile.primaryTeacherId': teacherId } });
    await audit(req, 'assignment.created', { targetType: 'TeacherStudentAssignment', metadata: { teacherId, studentId } });
    res.status(201).json({ ok: true });
  }),
);

router.delete(
  '/assignments/:id',
  requireRole('center_admin'),
  asyncHandler(async (req, res) => {
    const assignment = await TeacherStudentAssignment.findOneAndDelete(tenantFilter(req, { _id: req.params.id }));
    if (!assignment) throw notFound('Assignment not found.');
    if (String(assignment.teacherId) === String((await User.findById(assignment.studentId).select('studentProfile')).studentProfile?.primaryTeacherId)) {
      const next = await resolvePrimaryTeacher(req.tenantId, assignment.studentId);
      await User.updateOne({ _id: assignment.studentId }, { $set: { 'studentProfile.primaryTeacherId': next } });
    }
    res.json({ ok: true });
  }),
);

// ---- Speaking tasks ------------------------------------------------------

router.get(
  '/tasks',
  asyncHandler(async (req, res) => {
    if (!['teacher', 'center_admin'].includes(req.user.role)) throw forbidden();
    const filter = tenantFilter(req, { archivedAt: null });
    if (req.user.role === 'teacher') filter.teacherId = req.user._id;
    const tasks = await SpeakingTask.find(filter).sort({ createdAt: -1 }).limit(50).lean();
    res.json({
      items: tasks.map((t) => ({
        id: t._id,
        title: t.title,
        prompt: t.prompt,
        dueAt: t.dueAt,
        status: t.status,
        assignedCount: t.targetStudentIds.length,
      })),
    });
  }),
);

router.post(
  '/tasks',
  requireRole('teacher', 'center_admin'),
  asyncHandler(async (req, res) => {
    const title = String(req.body?.title || '').trim();
    const prompt = String(req.body?.prompt || '').trim();
    if (title.length < 3) throw badRequest('Give the task a title.', { title: 'Required.' });
    if (prompt.length < 10) throw badRequest('Write a prompt students can respond to.', { prompt: 'Too short.' });
    let targets = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
    if (req.body?.groupId) {
      const group = await ClassGroup.findOne(tenantFilter(req, { _id: req.body.groupId })).lean();
      if (!group) throw notFound('Group not found.');
      targets = [...targets, ...group.studentIds.map(String)];
    }
    if (req.user.role === 'teacher') {
      // A teacher may only set tasks for students they are authorized for.
      const allowed = await teacherStudentIds(req.tenantId, req.user._id);
      targets = targets.filter((id) => allowed.includes(String(id)));
    }
    const valid = await User.find({ _id: { $in: targets }, tenantId: req.tenantId, role: 'student' }).distinct('_id');
    if (!valid.length) throw badRequest('Choose at least one student for this task.');
    const task = await SpeakingTask.create({
      tenantId: req.tenantId,
      teacherId: req.user._id,
      title: title.slice(0, 120),
      prompt: prompt.slice(0, 2000),
      targetStudentIds: valid,
      groupId: req.body?.groupId || null,
      dueAt: req.body?.dueAt ? new Date(req.body.dueAt) : null,
    });
    await Promise.all(
      valid.map((sid) =>
        notifyUser({
          tenantId: req.tenantId,
          userId: sid,
          type: 'task.new',
          title: 'New speaking task',
          body: task.title,
          link: '/speaking',
        }),
      ),
    );
    res.status(201).json({ id: task._id, title: task.title, assignedCount: valid.length });
  }),
);

router.patch(
  '/tasks/:id',
  requireRole('teacher', 'center_admin'),
  asyncHandler(async (req, res) => {
    const task = await SpeakingTask.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!task) throw notFound('Task not found.');
    if (req.user.role === 'teacher' && String(task.teacherId) !== String(req.user._id)) throw notFound('Task not found.');
    if (req.body?.status && ['open', 'closed'].includes(req.body.status)) task.status = req.body.status;
    if (req.body?.archived === true) task.archivedAt = new Date();
    await task.save();
    res.json({ id: task._id, status: task.status });
  }),
);

export default router;
