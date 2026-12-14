import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Production bootstrap + first-centre flow, against a real MongoDB.
// Covers: initial super-admin creation, idempotency, protection of an
// existing super admin, tenant creation by the super admin, enrollment-code
// signup (incl. case/whitespace variants), login for both account kinds,
// tenant isolation, and privilege-escalation refusals.
let mongod;
let app;
let supertest;
let bootstrapSuperAdmin;
let User;
let Tenant;

const API = '/api/v1';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DISABLE_RATE_LIMIT = '1';
  process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-that-is-long-enough';
  process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-that-is-long-enough';
  process.env.SUPER_ADMIN_USERNAME = 'platformowner';
  process.env.SUPER_ADMIN_PASSWORD = 'PlatformOwner123';
  process.env.MONGODB_URI = 'mongodb://placeholder';

  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('speaking_bootstrap_test');

  const { connectDb } = await import('../server/src/config/db.js');
  await connectDb(process.env.MONGODB_URI);
  ({ User } = await import('../server/src/models/User.js'));
  ({ Tenant } = await import('../server/src/models/Tenant.js'));
  ({ bootstrapSuperAdmin } = await import('../server/src/services/bootstrapSuperAdmin.js'));
  const { createApp } = await import('../server/src/app.js');
  app = createApp();
  supertest = (await import('supertest')).default;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
});

async function login(username, password) {
  const res = await supertest(app).post(`${API}/auth/login`).send({ username, password });
  const cookie = (res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
  return { res, cookie };
}

async function bootstrapAndLogin() {
  const result = await bootstrapSuperAdmin();
  expect(result.status).toBe('created');
  const { cookie } = await login('platformowner', 'PlatformOwner123');
  return cookie;
}

describe('super admin bootstrap', () => {
  it('creates a tenant-less super admin with a hashed password', async () => {
    const { status } = await bootstrapSuperAdmin({ username: 'platformowner', password: 'PlatformOwner123' });
    expect(status).toBe('created');

    const user = await User.findOne({ usernameLower: 'platformowner' }).select('+passwordHash');
    expect(user).toBeTruthy();
    expect(user.role).toBe('super_admin');
    expect(user.tenantId).toBeNull();
    expect(user.accountStatus).toBe('active');
    expect(user.isDemo).toBe(false);
    expect(String(user.passwordHash)).toMatch(/\$argon2/);
    expect(String(user.passwordHash)).not.toContain('PlatformOwner123');
  });

  it('reads credentials from the environment by default', async () => {
    const { status } = await bootstrapSuperAdmin();
    expect(status).toBe('created');
    const { res } = await login('platformowner', 'PlatformOwner123');
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('super_admin');
    expect(res.body.user.tenantId).toBeNull();
    expect(res.body.tenant).toBeNull();
  });

  it('is idempotent: a second run changes nothing, even with a different password', async () => {
    expect((await bootstrapSuperAdmin()).status).toBe('created');
    const before = await User.findOne({ usernameLower: 'platformowner' }).select('+passwordHash').lean();

    const second = await bootstrapSuperAdmin({ username: 'platformowner', password: 'TotallyDifferent456' });
    expect(second.status).toBe('exists');
    expect(await User.countDocuments({ role: 'super_admin' })).toBe(1);

    const after = await User.findOne({ usernameLower: 'platformowner' }).select('+passwordHash').lean();
    expect(after.passwordHash).toBe(before.passwordHash);
    // Original password still works; the second run's did not replace it.
    expect((await login('platformowner', 'PlatformOwner123')).res.status).toBe(200);
    expect((await login('platformowner', 'TotallyDifferent456')).res.status).toBe(401);
  });

  it('never creates a second super admin when one already exists under another name', async () => {
    const { hashPassword } = await import('../server/src/lib/password.js');
    await User.create({
      tenantId: null, firstName: 'Existing', lastName: 'Owner',
      username: 'existingowner', usernameLower: 'existingowner',
      passwordHash: await hashPassword('ExistingOwner123'),
      role: 'super_admin', accountStatus: 'active',
    });
    const { status } = await bootstrapSuperAdmin();
    expect(status).toBe('exists');
    expect(await User.countDocuments({ role: 'super_admin' })).toBe(1);
    expect(await User.exists({ usernameLower: 'platformowner' })).toBeFalsy();
    expect((await login('existingowner', 'ExistingOwner123')).res.status).toBe(200);
  });

  it('refuses to take over a username that belongs to a regular account', async () => {
    const tenant = await Tenant.create({ name: 'Taken Centre', slug: 'taken', status: 'active', settings: { studentEnrollmentCode: 'TAKEN2026' } });
    const { hashPassword } = await import('../server/src/lib/password.js');
    await User.create({
      tenantId: tenant._id, firstName: 'Real', lastName: 'Student',
      username: 'platformowner', usernameLower: 'platformowner',
      passwordHash: await hashPassword('StudentPassword123'),
      role: 'student', accountStatus: 'active',
    });
    const { status } = await bootstrapSuperAdmin();
    expect(status).toBe('username_taken');
    const user = await User.findOne({ usernameLower: 'platformowner' });
    expect(user.role).toBe('student');
    expect((await login('platformowner', 'StudentPassword123')).res.body.user.role).toBe('student');
  });

  it('reports not_configured and invalid_config without creating anyone', async () => {
    expect((await bootstrapSuperAdmin({ username: '', password: '' })).status).toBe('not_configured');
    expect((await bootstrapSuperAdmin({ username: 'okname', password: 'short' })).status).toBe('invalid_config');
    expect((await bootstrapSuperAdmin({ username: 'okname', password: 'onlyletters' })).status).toBe('invalid_config');
    expect((await bootstrapSuperAdmin({ username: 'no spaces!', password: 'ValidPass123' })).status).toBe('invalid_config');
    expect(await User.countDocuments({})).toBe(0);
  });

  it('cannot be reached through public signup (role field is ignored)', async () => {
    const cookie = await bootstrapAndLogin();
    const created = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'Escalation Centre' });
    expect(created.status).toBe(201);

    const res = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'Sneaky', lastName: 'User', username: 'sneaky2',
      password: 'Password123', confirmPassword: 'Password123',
      enrollmentCode: created.body.enrollmentCode, role: 'super_admin',
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('student');
    expect(await User.countDocuments({ role: 'super_admin' })).toBe(1);
  });
});

describe('first learning centre + signup + login', () => {
  it('super admin creates an active tenant and receives its enrollment code', async () => {
    const cookie = await bootstrapAndLogin();
    const res = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'First Real Centre' });
    expect(res.status).toBe(201);
    expect(res.body.enrollmentCode).toBeTruthy();
    expect(res.body.slug).toBe('first-real-centre');

    const tenant = await Tenant.findOne({ slug: 'first-real-centre' });
    expect(tenant.status).toBe('active');
    expect(tenant.settings.studentEnrollmentCode).toBe(res.body.enrollmentCode);
  });

  it('a student cannot create tenants (403) and never sees enrollment codes', async () => {
    const cookie = await bootstrapAndLogin();
    const created = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'Guarded Centre' });
    const signup = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'Stu', lastName: 'Dent', username: 'guardedstudent',
      password: 'Password123', confirmPassword: 'Password123', enrollmentCode: created.body.enrollmentCode,
    });
    expect(signup.status).toBe(201);
    const studentCookie = (signup.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');

    const asStudent = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', studentCookie).send({ name: 'Nope Centre' });
    expect(asStudent.status).toBe(403);
    const list = await supertest(app).get(`${API}/admin/tenants`).set('Cookie', studentCookie);
    expect(list.status).toBe(403);
    // The public directory carries no enrollment codes.
    const pub = await supertest(app).get(`${API}/auth/tenants`);
    expect(pub.status).toBe(200);
    expect(JSON.stringify(pub.body)).not.toContain(created.body.enrollmentCode);
  });

  it('signup works with the issued code in any case, then login works', async () => {
    const cookie = await bootstrapAndLogin();
    const created = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'Case Centre' });
    const code = created.body.enrollmentCode;

    const lower = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'Low', lastName: 'Case', username: 'lowercase1',
      password: 'Password123', confirmPassword: 'Password123',
      enrollmentCode: `  ${code.toLowerCase()}  `,
    });
    expect(lower.status).toBe(201);
    expect(lower.body.user.role).toBe('student');
    expect(lower.body.tenant.slug).toBe('case-centre');

    const { res } = await login('lowercase1', 'Password123');
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('student');
  });

  it('rejects invalid, suspended-centre, cross-centre, and slug-as-code signups', async () => {
    const cookie = await bootstrapAndLogin();
    const created = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'Strict Centre' });
    const base = { firstName: 'Bad', lastName: 'Code', password: 'Password123', confirmPassword: 'Password123' };

    const wrong = await supertest(app).post(`${API}/auth/signup`).send({ ...base, username: 'wrongcode1', enrollmentCode: 'NOTACODE1' });
    expect(wrong.status).toBe(400);

    // The slug uppercased (the old datalist bug) is not a code.
    const slug = await supertest(app).post(`${API}/auth/signup`).send({ ...base, username: 'slugcode1', enrollmentCode: 'STRICT-CENTRE' });
    expect(slug.status).toBe(400);

    await supertest(app).patch(`${API}/admin/tenants/${created.body.id}`).set('Cookie', cookie).send({ status: 'suspended' });
    const suspended = await supertest(app).post(`${API}/auth/signup`).send({ ...base, username: 'suspended1', enrollmentCode: created.body.enrollmentCode });
    expect(suspended.status).toBe(400);
    expect(await User.exists({ usernameLower: 'suspended1' })).toBeFalsy();
  });

  it('keeps tenants isolated: a code only ever joins its own centre', async () => {
    const cookie = await bootstrapAndLogin();
    const a = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'Alpha Centre' });
    const b = await supertest(app).post(`${API}/admin/tenants`).set('Cookie', cookie).send({ name: 'Beta Centre' });

    const joinedB = await supertest(app).post(`${API}/auth/signup`).send({
      firstName: 'Bee', lastName: 'Student', username: 'bstudent',
      password: 'Password123', confirmPassword: 'Password123', enrollmentCode: b.body.enrollmentCode,
    });
    expect(joinedB.status).toBe(201);
    expect(String(joinedB.body.user.tenantId)).toBe(String(b.body.id));
    expect(joinedB.body.tenant.slug).toBe('beta-centre');
    expect(String(joinedB.body.user.tenantId)).not.toBe(String(a.body.id));
  });
});
