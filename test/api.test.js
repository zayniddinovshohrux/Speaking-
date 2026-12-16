import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Unit + integration tests that run against a real in-memory MongoDB so tenant
// scoping and unique indexes are genuinely exercised, not mocked.
let mongod;
let app;
let supertest;
let connectDb;

const API = '/api/v1';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DISABLE_RATE_LIMIT = '1';
  process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-that-is-long-enough';
  process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-that-is-long-enough';
  process.env.MONGODB_URI = 'mongodb://placeholder';

  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('speaking_plus_test');

  ({ connectDb } = await import('../server/src/config/db.js'));
  await connectDb(process.env.MONGODB_URI);
  const { createApp } = await import('../server/src/app.js');
  app = createApp();
  supertest = (await import('supertest')).default;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

async function resetDb() {
  // Each suite starts from an empty database: the tenants collection has a
  // unique slug index, so shared state would fail the second suite outright.
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

async function seedBasics() {
  await resetDb();
  const { Tenant } = await import('../server/src/models/Tenant.js');
  const { User } = await import('../server/src/models/User.js');
  const { hashPassword } = await import('../server/src/lib/password.js');
  const { TeacherStudentAssignment } = await import('../server/src/models/ClassGroup.js');

  const harvard = await Tenant.create({
    name: 'Harvard Learning Center', slug: 'harvard', status: 'active',
    settings: { studentEnrollmentCode: 'HARVARD2026' }, features: { grammarDetection: true },
  });
  const northside = await Tenant.create({
    name: 'Northside Learning Center', slug: 'northside', status: 'active',
    settings: { studentEnrollmentCode: 'KINGSTON2026' }, features: { grammarDetection: true },
  });

  const mk = async (tenant, role, username, extra = {}) => User.create({
    tenantId: tenant._id, firstName: username, lastName: 'Test', username,
    usernameLower: username.toLowerCase(), passwordHash: await hashPassword('Password123'),
    role, accountStatus: 'active', ...extra,
  });

  const hStudent = await mk(harvard, 'student', 'hstudent');
  const hTeacher = await mk(harvard, 'teacher', 'hteacher');
  const hAdmin = await mk(harvard, 'center_admin', 'hadmin');
  const kStudent = await mk(northside, 'student', 'kstudent');
  const kTeacher = await mk(northside, 'teacher', 'kteacher');

  await TeacherStudentAssignment.create({ tenantId: harvard._id, teacherId: hTeacher._id, studentId: hStudent._id });
  await TeacherStudentAssignment.create({ tenantId: northside._id, teacherId: kTeacher._id, studentId: kStudent._id });

  return { harvard, northside, hStudent, hTeacher, hAdmin, kStudent, kTeacher };
}

async function login(username, password = 'Password123') {
  const res = await supertest(app).post(`${API}/auth/login`).send({ username, password });
  const cookie = (res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
  return { res, cookie };
}

describe('authentication', () => {
  let ctx;
  beforeAll(async () => { ctx = await seedBasics(); });

  it('rejects a wrong password without revealing the account exists', async () => {
    const { res } = await login('hstudent', 'wrong-password');
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/incorrect username or password/i);
  });

  it('gives the same generic error for an unknown username', async () => {
    const { res } = await login('nobody-here', 'wrong-password');
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/incorrect username or password/i);
  });

  it('signs in and sets HttpOnly cookies', async () => {
    const { res, cookie } = await login('hstudent');
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('student');
    expect(res.body.tenant.slug).toBe('harvard');
    const raw = res.headers['set-cookie'].join(';');
    expect(raw).toMatch(/HttpOnly/i);
    expect(cookie).toContain('sp_at=');
  });

  it('blocks unauthenticated API access', async () => {
    const res = await supertest(app).get(`${API}/submissions`);
    expect(res.status).toBe(401);
  });

  it('invalidates the access token after logout', async () => {
    const { cookie } = await login('hstudent');
    await supertest(app).post(`${API}/auth/logout`).set('Cookie', cookie).send({});
    const after = await supertest(app).get(`${API}/submissions`).set('Cookie', cookie);
    expect(after.status).toBe(401);
  });

  it('creates a student account through an enrollment code', async () => {
    const res = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'New', lastName: 'Student', username: 'newstudent',
      password: 'Password123', confirmPassword: 'Password123',
      appearance: 'dark', enrollmentCode: 'HARVARD2026',
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('student');
    expect(res.body.tenant.slug).toBe('harvard');
    expect(res.body.user.appearance).toBe('dark');
  });

  it('refuses signup with an invalid enrollment code', async () => {
    const res = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'Nope', lastName: 'Nope', username: 'nopestudent',
      password: 'Password123', confirmPassword: 'Password123', enrollmentCode: 'WRONG',
    });
    expect(res.status).toBe(400);
  });

  it('never allows public signup to choose a privileged role', async () => {
    const res = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'Sneaky', lastName: 'User', username: 'sneaky',
      password: 'Password123', confirmPassword: 'Password123',
      enrollmentCode: 'HARVARD2026', role: 'center_admin',
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('student');
  });

  it('stores a hash, never the plaintext password', async () => {
    const { User } = await import('../server/src/models/User.js');
    const u = await User.findOne({ usernameLower: 'hstudent' }).select('+passwordHash');
    expect(u.passwordHash).not.toContain('Password123');
    expect(u.passwordHash).toMatch(/\$argon2/);
  });

  it('requires first and last name at signup', async () => {
    const res = await supertest(app).post(`${API}/auth/signup`).send({
      username: 'noname', password: 'Password123', confirmPassword: 'Password123', enrollmentCode: 'HARVARD2026',
    });
    expect(res.status).toBe(400);
  });
});

describe('tenant isolation', () => {
  let ctx;
  let hStudentCookie, hAdminCookie, hTeacherCookie, kTeacherCookie;
  let harvardSubmissionId;

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: hStudentCookie } = await login('hstudent'));
    ({ cookie: hAdminCookie } = await login('hadmin'));
    ({ cookie: hTeacherCookie } = await login('hteacher'));
    ({ cookie: kTeacherCookie } = await login('kteacher'));

    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', hStudentCookie)
      .send({ clientRef: `testref-${Date.now()}` });
    expect(draft.status).toBe(201);
    const submit = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`)
      .set('Cookie', hStudentCookie).send({ transcript: 'Today I went to the library and read a long book about history.' });
    expect(submit.status).toBe(201);
    harvardSubmissionId = submit.body.id;
  });

  it('lets the assigned Harvard teacher read the submission', async () => {
    const res = await supertest(app).get(`${API}/submissions/${harvardSubmissionId}`).set('Cookie', hTeacherCookie);
    expect(res.status).toBe(200);
  });

  it('hides a Harvard submission from a teacher from another centre', async () => {
    const res = await supertest(app).get(`${API}/submissions/${harvardSubmissionId}`).set('Cookie', kTeacherCookie);
    expect(res.status).toBe(404);
  });

  it('keeps the student list inside the tenant', async () => {
    const res = await supertest(app).get(`${API}/users?role=student`).set('Cookie', hAdminCookie);
    expect(res.status).toBe(200);
    const usernames = res.body.items.map((u) => u.username);
    expect(usernames).toContain('hstudent');
    expect(usernames).not.toContain('kstudent');
  });

  it('never leaks a password hash through the API', async () => {
    const res = await supertest(app).get(`${API}/users?role=student`).set('Cookie', hAdminCookie);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
  });
});

describe('role permissions', () => {
  let ctx, studentCookie, teacherCookie, adminCookie;
  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
    ({ cookie: adminCookie } = await login('hadmin'));
  });

  it('blocks a student from centre settings', async () => {
    expect((await supertest(app).get(`${API}/settings`).set('Cookie', studentCookie)).status).toBe(403);
  });

  it('blocks a student from centre analytics', async () => {
    expect((await supertest(app).get(`${API}/analytics/tenant`).set('Cookie', studentCookie)).status).toBe(403);
  });

  it('blocks a teacher from super-admin routes', async () => {
    expect((await supertest(app).get(`${API}/admin/overview`).set('Cookie', teacherCookie)).status).toBe(403);
  });

  it('blocks a centre admin from super-admin routes', async () => {
    expect((await supertest(app).get(`${API}/admin/overview`).set('Cookie', adminCookie)).status).toBe(403);
  });

  it('does not let a student promote themselves', async () => {
    const me = await supertest(app).get(`${API}/auth/session`).set('Cookie', studentCookie);
    const id = me.body.user.id;
    const res = await supertest(app).patch(`${API}/users/${id}`).set('Cookie', studentCookie).send({ role: 'super_admin' });
    expect([401, 403]).toContain(res.status);
    const after = await supertest(app).get(`${API}/auth/session`).set('Cookie', studentCookie);
    expect(after.body.user.role).toBe('student');
  });

  it('only accepts CEFR levels (A1–C2) when creating a student', async () => {
    const ok = await supertest(app).post(`${API}/users`).set('Cookie', adminCookie).send({
      firstName: 'Level', lastName: 'Test', username: 'leveltest', role: 'student', level: 'C1',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.user.studentProfile.level).toBe('C1');
    const bad = await supertest(app).post(`${API}/users`).set('Cookie', adminCookie).send({
      firstName: 'Free', lastName: 'Text', username: 'freetext', role: 'student', level: 'advanced',
    });
    expect(bad.status).toBe(400);
  });

  it('prevents a centre admin from creating a super admin', async () => {
    const res = await supertest(app).post(`${API}/users`).set('Cookie', adminCookie).send({
      firstName: 'Bad', lastName: 'Actor', username: 'badactor', role: 'super_admin',
    });
    expect(res.status).toBe(400);
  });
});

describe('grading', () => {
  let ctx, studentCookie, teacherCookie, submissionId;

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `grade-${Date.now()}` });
    const submit = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie)
      .send({ transcript: 'Yesterday I go to the market and I buy some fresh fruit for my family.' });
    submissionId = submit.body.id;
  });

  it('rejects a score above the configured scale', async () => {
    const res = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', teacherCookie)
      .send({ score: 99, feedback: 'too high' });
    expect(res.status).toBe(400);
  });

  it('rejects a non-numeric score', async () => {
    const res = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', teacherCookie)
      .send({ score: 'excellent' });
    expect(res.status).toBe(400);
  });

  it('refuses grading by a student', async () => {
    const res = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', studentCookie).send({ score: 10 });
    expect(res.status).toBe(403);
  });

  it('saves a valid grade and reflects it in the student average', async () => {
    const res = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', teacherCookie)
      .send({ score: 8.5, feedback: 'Clear answer, watch the past tense.' });
    expect(res.status).toBe(200);
    expect(res.body.grade.score).toBe(8.5);

    const summary = await supertest(app).get(`${API}/speaking/summary`).set('Cookie', studentCookie);
    expect(summary.status).toBe(200);
    expect(summary.body.averageScore).toBe(8.5);
    expect(summary.body.gradedSpeakings).toBe(1);
  });

  it('excludes ungraded submissions from the average', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `ungraded-${Date.now()}` });
    await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie)
      .send({ transcript: 'This is another submission that has not been graded by a teacher yet.' });
    const summary = await supertest(app).get(`${API}/speaking/summary`).set('Cookie', studentCookie);
    expect(summary.body.totalSpeakings).toBe(2);
    expect(summary.body.gradedSpeakings).toBe(1);
    expect(summary.body.averageScore).toBe(8.5);
  });
});

describe('submissions and transcript integrity', () => {
  let ctx, studentCookie, teacherCookie;

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
  });

  it('refuses to submit twice from the same draft', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `dup-${Date.now()}` });
    const first = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie)
      .send({ transcript: 'The first submission has enough words to be accepted by the server.' });
    expect(first.status).toBe(201);
    const second = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie)
      .send({ transcript: 'The second submission should be rejected as a duplicate attempt.' });
    expect(second.status).toBe(409);
  });

  it('rejects a transcript that is too short', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `short-${Date.now()}` });
    const res = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie).send({ transcript: 'hi' });
    expect(res.status).toBe(400);
  });

  it('autosaves the client-shaped transcript payload and persists it verbatim', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `auto-${Date.now()}` });
    expect(draft.status).toBe(201);
    const text = 'I go to school every day. I I really like English.';
    // Exact shape the recorder's saveDraft() sends: no clientRef on PATCH.
    const patch = await supertest(app).patch(`${API}/speaking/drafts/${draft.body.id}`).set('Cookie', studentCookie)
      .send({ transcript: text, segments: [{ text, isFinal: true }], durationMs: 10000 });
    expect(patch.status).toBe(200);
    expect(patch.body.characters).toBe(text.length);
    const submit = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie).send({ transcript: text });
    expect(submit.status).toBe(201);
    const detail = await supertest(app).get(`${API}/submissions/${submit.body.id}`).set('Cookie', studentCookie);
    expect(detail.body.originalTranscript).toBe(text);
  });

  it('keeps the original transcript unchanged when a teacher adds a correction', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `corr-${Date.now()}` });
    const text = 'I has a apple every morning before school.';
    const submit = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie).send({ transcript: text });
    const id = submit.body.id;

    const start = text.indexOf('has');
    const res = await supertest(app).post(`${API}/submissions/${id}/findings`).set('Cookie', teacherCookie).send({
      start, end: start + 3, original: 'has', suggestion: 'have', explanation: 'Use “have” with “I”.', category: 'verb_form',
    });
    expect(res.status).toBe(201);

    const detail = await supertest(app).get(`${API}/submissions/${id}`).set('Cookie', studentCookie);
    expect(detail.body.originalTranscript).toBe(text);
    expect(detail.body.findings).toHaveLength(1);
    expect(detail.body.findings[0].source).toBe('teacher');
  });

  it('rejects a correction whose offsets do not match the transcript', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `badspan-${Date.now()}` });
    const submit = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie)
      .send({ transcript: 'She go to the school every single day of the week.' });
    const res = await supertest(app).post(`${API}/submissions/${submit.body.id}/findings`).set('Cookie', teacherCookie).send({
      start: 0, end: 6, original: 'ZZZZZZ', suggestion: 'x', explanation: 'y',
    });
    expect([403, 409]).toContain(res.status);
  });
});

describe('chat', () => {
  let ctx, studentCookie, teacherCookie, kTeacherCookie, conversationId;

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
    ({ cookie: kTeacherCookie } = await login('kteacher'));
    const res = await supertest(app).post(`${API}/chats`).set('Cookie', studentCookie).send({ teacherId: String(ctx.hTeacher._id) });
    expect(res.status).toBe(201);
    conversationId = res.body.id;
  });

  it('stores and returns a message', async () => {
    const send = await supertest(app).post(`${API}/chats/${conversationId}/messages`).set('Cookie', studentCookie).send({ content: 'Hello teacher!' });
    expect(send.status).toBe(201);
    const list = await supertest(app).get(`${API}/chats/${conversationId}/messages`).set('Cookie', teacherCookie);
    expect(list.status).toBe(200);
    expect(list.body.items.some((m) => m.content === 'Hello teacher!')).toBe(true);
  });

  it('rejects an empty message', async () => {
    const res = await supertest(app).post(`${API}/chats/${conversationId}/messages`).set('Cookie', studentCookie).send({ content: '   ' });
    expect(res.status).toBe(400);
  });

  it('blocks a teacher from another tenant', async () => {
    const res = await supertest(app).get(`${API}/chats/${conversationId}/messages`).set('Cookie', kTeacherCookie);
    expect(res.status).toBe(404);
  });

  it('only lets a student message an assigned teacher', async () => {
    const res = await supertest(app).post(`${API}/chats`).set('Cookie', studentCookie).send({ teacherId: String(ctx.kTeacher._id) });
    expect(res.status).toBe(403);
  });
});

describe('settings and preferences', () => {
  let ctx, studentCookie;
  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
  });

  it('persists the appearance preference', async () => {
    const res = await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ appearance: 'dark' });
    expect(res.status).toBe(200);
    const session = await supertest(app).get(`${API}/auth/session`).set('Cookie', studentCookie);
    expect(session.body.user.appearance).toBe('dark');
  });

  it('persists the sidebar mode preference and rejects unknown values', async () => {
    const patched = await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ sidebarMode: 'default' });
    expect(patched.status).toBe(200);
    expect(patched.body.sidebarMode).toBe('default');
    const session = await supertest(app).get(`${API}/auth/session`).set('Cookie', studentCookie);
    expect(session.body.user.sidebarMode).toBe('default');
    const bad = await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ sidebarMode: 'wide' });
    expect(bad.status).toBe(400);
    await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ sidebarMode: 'minimal' });
  });

  it('persists the grammar and quote toggles independently', async () => {
    await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ preferences: { grammarDetection: false } });
    const session = await supertest(app).get(`${API}/auth/session`).set('Cookie', studentCookie);
    expect(session.body.user.preferences.grammarDetection).toBe(false);
    expect(session.body.user.preferences.motivationalQuotes).toBe(true);
  });

  it('skips grammar analysis when the student has turned it off', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `off-${Date.now()}` });
    await supertest(app).patch(`${API}/speaking/drafts/${draft.body.id}`).set('Cookie', studentCookie).send({
      transcript: 'I has a apple.', segments: [{ text: 'I has a apple.' }], clientRef: 'x',
    });
    const res = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/analyze`).set('Cookie', studentCookie).send({});
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(false);
  });

  it('rejects a duplicate username change', async () => {
    const res = await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ username: 'hteacher' });
    expect(res.status).toBe(409);
  });
});

describe('admin account edits and platform self-service', () => {
  let ctx, adminCookie, studentCookie;
  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: adminCookie } = await login('hadmin'));
    ({ cookie: studentCookie } = await login('hstudent'));
  });

  it('rejects a role change on PATCH /users/:id instead of silently ignoring it', async () => {
    const res = await supertest(app).patch(`${API}/users/${ctx.hStudent._id}`).set('Cookie', adminCookie)
      .send({ role: 'teacher' });
    expect(res.status).toBe(400);
    expect(['validation_error', 'bad_request']).toContain(res.body.error.code);
    const after = await supertest(app).get(`${API}/users?role=student`).set('Cookie', adminCookie);
    const target = after.body.items.find((u) => u.username === 'hstudent');
    expect(target.role).toBe('student');
  });

  it('still allows a supported account update', async () => {
    const res = await supertest(app).patch(`${API}/users/${ctx.hStudent._id}`).set('Cookie', adminCookie)
      .send({ firstName: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body.firstName).toBe('Renamed');
  });

  it('rejects an unknown field rather than ignoring it', async () => {
    const res = await supertest(app).patch(`${API}/users/${ctx.hStudent._id}`).set('Cookie', adminCookie)
      .send({ isAdmin: true });
    expect(res.status).toBe(400);
  });

  it('rejects a level change on a teacher', async () => {
    const res = await supertest(app).patch(`${API}/users/${ctx.hTeacher._id}`).set('Cookie', adminCookie)
      .send({ level: 'C1' });
    expect(res.status).toBe(400);
  });

  it('refuses to suspend the centre’s only active admin', async () => {
    const res = await supertest(app).patch(`${API}/users/${ctx.hAdmin._id}`).set('Cookie', adminCookie)
      .send({ accountStatus: 'suspended' });
    expect([400, 403]).toContain(res.status);
  });

  it('lets a super admin read and edit their own profile without a tenant', async () => {
    const { User } = await import('../server/src/models/User.js');
    const { hashPassword } = await import('../server/src/lib/password.js');
    await User.create({
      tenantId: null, firstName: 'Platform', lastName: 'Owner', username: 'rootowner',
      usernameLower: 'rootowner', passwordHash: await hashPassword('Platform123'), role: 'super_admin',
      accountStatus: 'active',
    });
    const { cookie } = await login('rootowner', 'Platform123');
    const me = await supertest(app).get(`${API}/users/me`).set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('super_admin');
    const patched = await supertest(app).patch(`${API}/users/me`).set('Cookie', cookie).send({ appearance: 'dark' });
    expect(patched.status).toBe(200);
    const notes = await supertest(app).get(`${API}/users/notifications`).set('Cookie', cookie);
    expect(notes.status).toBe(200);
  });
});

describe('pagination hardening', () => {
  let ctx, adminCookie;
  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: adminCookie } = await login('hadmin'));
  });

  it('returns a finite page for absurd values instead of null', async () => {
    const res = await supertest(app).get(`${API}/submissions?page=1e999&limit=1e999`).set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    expect(Number.isFinite(res.body.pagination.page)).toBe(true);
    expect(res.body.pagination.limit).toBeLessThanOrEqual(100);
  });

  it('clamps negative and non-numeric values', async () => {
    const res = await supertest(app).get(`${API}/submissions?page=-3&limit=abc`).set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.pagination.page).toBe(1);
    expect(res.body.pagination.limit).toBe(20);
  });
});

describe('IELTS band scale and notification mute', () => {
  let ctx, studentCookie, teacherCookie, adminCookie, submissionId;

  async function submittedSpeaking() {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `ielts-${Date.now()}-${Math.random()}` });
    expect(draft.status).toBe(201);
    const submitted = await supertest(app).post(`${API}/speaking/drafts/${draft.body.id}/submit`).set('Cookie', studentCookie)
      .send({ transcript: 'I practised speaking today and feel more confident.' });
    expect([200, 201]).toContain(submitted.status);
    return submitted.body.id;
  }

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
    ({ cookie: adminCookie } = await login('hadmin'));
    submissionId = await submittedSpeaking();
  });

  it('advertises the fixed 0–9 IELTS scale in session limits', async () => {
    const session = await supertest(app).get(`${API}/auth/session`).set('Cookie', studentCookie);
    expect(session.body.limits.gradingScaleMin).toBe(0);
    expect(session.body.limits.gradingScaleMax).toBe(9);
  });

  it('rejects scores above band 9 and off-step scores', async () => {
    const tooHigh = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', teacherCookie).send({ score: 9.5 });
    expect(tooHigh.status).toBe(400);
    const offStep = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', teacherCookie).send({ score: 8.2 });
    expect(offStep.status).toBe(400);
  });

  it('accepts a half-band score and stores scaleMax 9', async () => {
    const res = await supertest(app).post(`${API}/submissions/${submissionId}/grade`).set('Cookie', teacherCookie).send({ score: 8.5, feedback: 'Strong.' });
    expect(res.status).toBe(200);
    expect(res.body.grade.score).toBe(8.5);
    expect(res.body.grade.scaleMax).toBe(9);
  });

  it('normalises centre settings back to 0–9 on save', async () => {
    const res = await supertest(app).patch(`${API}/settings`).set('Cookie', adminCookie).send({ settings: { gradingScaleMin: 0, gradingScaleMax: 100 } });
    expect(res.status).toBe(200);
    const { Tenant } = await import('../server/src/models/Tenant.js');
    const tenant = await Tenant.findById(ctx.harvard._id);
    expect(tenant.settings.gradingScaleMax).toBe(9);
  });

  it('persists the master notification mute without deleting existing notifications', async () => {
    const before = await supertest(app).get(`${API}/users/notifications`).set('Cookie', studentCookie);
    expect(before.body.items.length).toBeGreaterThan(0); // the grade notification above
    const patched = await supertest(app).patch(`${API}/users/me`).set('Cookie', studentCookie).send({ preferences: { notificationsMuted: true } });
    expect(patched.status).toBe(200);
    expect(patched.body.preferences.notificationsMuted).toBe(true);

    const second = await submittedSpeaking();
    await supertest(app).post(`${API}/submissions/${second}/grade`).set('Cookie', teacherCookie).send({ score: 7, feedback: 'Good.' });

    const after = await supertest(app).get(`${API}/users/notifications`).set('Cookie', studentCookie);
    expect(after.body.items.length).toBe(before.body.items.length); // muted: nothing new, nothing deleted
  });
});

describe('chat voice messages', () => {
  let ctx, studentCookie, teacherCookie, kTeacherCookie, conversationId;

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
    ({ cookie: kTeacherCookie } = await login('kteacher'));
    const res = await supertest(app).post(`${API}/chats`).set('Cookie', studentCookie).send({ teacherId: String(ctx.hTeacher._id) });
    conversationId = res.body.id;
  });

  it('stores a voice note, lists it with audio metadata, and plays it back to both participants', async () => {
    const bytes = Buffer.from('fake-webm-audio-bytes');
    const send = await supertest(app)
      .post(`${API}/chats/${conversationId}/messages/audio`)
      .set('Cookie', studentCookie)
      .field('durationMs', '4200')
      .attach('audio', bytes, { filename: 'voice.webm', contentType: 'audio/webm' });
    expect(send.status).toBe(201);
    expect(send.body.type).toBe('audio');
    expect(send.body.audio.available).toBe(true);
    expect(send.body.audio.durationMs).toBe(4200);
    expect(send.body.audioKey).toBeUndefined();

    const list = await supertest(app).get(`${API}/chats/${conversationId}/messages`).set('Cookie', teacherCookie);
    const found = list.body.items.find((m) => m.id === send.body.id);
    expect(found?.type).toBe('audio');
    expect(found?.audio.available).toBe(true);

    const play = await supertest(app).get(`${API}/chats/${conversationId}/messages/${send.body.id}/audio`).set('Cookie', teacherCookie);
    expect(play.status).toBe(200);
    expect(play.headers['content-type']).toContain('audio/webm');
    expect(Buffer.isBuffer(play.body) ? play.body.equals(bytes) : Buffer.from(play.text).equals(bytes)).toBe(true);
  });

  it('rejects unsupported audio formats and over-long voice notes', async () => {
    const bad = await supertest(app)
      .post(`${API}/chats/${conversationId}/messages/audio`)
      .set('Cookie', studentCookie)
      .field('durationMs', '1000')
      .attach('audio', Buffer.from('not audio'), { filename: 'voice.txt', contentType: 'text/plain' });
    expect(bad.status).toBe(400);

    const long = await supertest(app)
      .post(`${API}/chats/${conversationId}/messages/audio`)
      .set('Cookie', studentCookie)
      .field('durationMs', String(6 * 60 * 1000))
      .attach('audio', Buffer.from('fake'), { filename: 'voice.webm', contentType: 'audio/webm' });
    expect(long.status).toBe(400);
  });

  it('does not let a teacher from another tenant play the voice note', async () => {
    const list = await supertest(app).get(`${API}/chats/${conversationId}/messages`).set('Cookie', studentCookie);
    const target = list.body.items.find((m) => m.type === 'audio');
    const res = await supertest(app).get(`${API}/chats/${conversationId}/messages/${target.id}/audio`).set('Cookie', kTeacherCookie);
    expect([403, 404]).toContain(res.status);
  });
});

describe('speaking submission carries audio together with the transcript', () => {
  let ctx, studentCookie, teacherCookie;

  beforeAll(async () => {
    ctx = await seedBasics();
    ({ cookie: studentCookie } = await login('hstudent'));
    ({ cookie: teacherCookie } = await login('hteacher'));
  });

  it('stores the audio sent with the submit request and serves it to the teacher', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `atomic-${Date.now()}` });
    expect(draft.status).toBe(201);
    const bytes = Buffer.from('atomic-audio-bytes-for-summer-holiday');
    const submitted = await supertest(app)
      .post(`${API}/speaking/drafts/${draft.body.id}/submit`)
      .set('Cookie', studentCookie)
      .field('transcript', 'My summer holiday was wonderful and I travelled with my family.')
      .attach('audio', bytes, { filename: 'speaking.webm', contentType: 'audio/webm' });
    expect([200, 201]).toContain(submitted.status);

    const detail = await supertest(app).get(`${API}/submissions/${submitted.body.id}`).set('Cookie', teacherCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.originalTranscript).toContain('summer holiday');
    expect(detail.body.audio.available).toBe(true);

    const play = await supertest(app).get(`${API}/submissions/${submitted.body.id}/audio`).set('Cookie', teacherCookie);
    expect(play.status).toBe(200);
    expect(Buffer.isBuffer(play.body) ? play.body.equals(bytes) : Buffer.from(play.text).equals(bytes)).toBe(true);
  });

  it('still accepts a plain JSON submit for typed answers', async () => {
    const draft = await supertest(app).post(`${API}/speaking/drafts`).set('Cookie', studentCookie).send({ clientRef: `typed-${Date.now()}` });
    const submitted = await supertest(app)
      .post(`${API}/speaking/drafts/${draft.body.id}/submit`)
      .set('Cookie', studentCookie)
      .send({ transcript: 'This answer was typed without a microphone at all.' });
    expect([200, 201]).toContain(submitted.status);
    const detail = await supertest(app).get(`${API}/submissions/${submitted.body.id}`).set('Cookie', studentCookie);
    expect(detail.body.audio.available).toBe(false);
  });
});
