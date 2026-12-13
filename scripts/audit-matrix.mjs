// Full endpoint matrix: exercise every route with every relevant role and
// report any 5xx (server error) or suspicious status. This is a runtime audit,
// independent of code review.
const BASE = process.env.BASE || 'http://127.0.0.1:3000/api/v1';

// One centre, ten accounts: Alisher is both the centre admin and the only
// teacher, so the teacher and admin sessions intentionally share a login.
const users = {
  student: ['oquvchi1', 'Student!2026'],
  student2: ['oquvchi2', 'Student!2026'],
  teacher: ['alisher', 'Alisher!2026'],
  admin: ['alisher', 'Alisher!2026'],
  super: ['shohrux', 'Shohrux!2026'],
};

const problems = [];
const jar = {};
let calls = 0;

async function login(key) {
  const [username, password] = users[key];
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const cookie = (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
  if (r.status !== 200) problems.push(`login failed for ${key}: ${r.status}`);
  jar[key] = cookie;
  return (await r.json().catch(() => ({})));
}

async function call(key, method, path, body) {
  calls += 1;
  const headers = { ...(jar[key] ? { cookie: jar[key] } : {}) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  if (r.status >= 500) {
    problems.push(`5xx ${method} ${path} as ${key} -> ${r.status} ${text.slice(0, 220)}`);
  }
  return { status: r.status, json, text };
}

function expect(label, res, allowed, { jsonWhenJson = true } = {}) {
  const ok = Array.isArray(allowed) ? allowed.includes(res.status) : res.status === allowed;
  if (!ok) problems.push(`unexpected ${res.status} for ${label} (allowed ${[].concat(allowed).join('/')}) :: ${res.text.slice(0, 200)}`);
  if (jsonWhenJson && res.status < 300 && res.text && res.text.trim().startsWith('{') === false) {
    problems.push(`non-JSON success body for ${label}: ${res.text.slice(0, 80)}`);
  }
  return res;
}

(async () => {
  for (const k of Object.keys(users)) await login(k);

  const sess = {};
  for (const k of ['student', 'teacher', 'admin', 'super']) {
    sess[k] = (await call(k, 'GET', '/auth/session')).json;
  }

  // ---- public / anon ----
  expect('anon health', await call(null, 'GET', '/health'), 200);
  expect('anon openapi', await call(null, 'GET', '/openapi.json'), 200);
  expect('anon tenants', await call(null, 'GET', '/auth/tenants'), 200);
  expect('anon quotes 401', await call(null, 'GET', '/quotes'), 401);
  expect('anon summary 401', await call(null, 'GET', '/speaking/summary'), 401);
  expect('unknown route 404', await call(null, 'GET', '/definitely-not-a-route'), 404);

  // ---- every GET per role: any 5xx is a bug, any 200 must be tenant-scoped ----
  const gets = [
    '/auth/session', '/speaking/config', '/speaking/summary', '/submissions',
    '/chats', '/users', '/users/me', '/users/teachers', '/users/groups/all',
    '/users/assignments', '/users/tasks', '/users/notifications', '/settings',
    '/analytics/tenant', '/analytics/teacher', '/quotes', '/admin/overview',
    '/admin/tenants', '/admin/users', '/admin/audit', '/admin/health',
  ];
  // Routes each role is expected to reach with 200. Everything else must be
  // refused (401/403/404) — a 200 on an unlisted route is the bug.
  const allowedFor = {
    student: ['/auth/session', '/speaking/config', '/speaking/summary', '/submissions', '/chats', '/users', '/users/me', '/users/teachers', '/users/notifications', '/quotes'],
    teacher: ['/auth/session', '/speaking/config', '/submissions', '/chats', '/users', '/users/me', '/users/teachers', '/users/groups/all', '/users/assignments', '/users/tasks', '/users/notifications', '/quotes', '/analytics/tenant', '/analytics/teacher', '/settings'],
    // The demo centre admin also teaches, so admin legitimately reaches both sets.
    admin: ['/auth/session', '/speaking/config', '/submissions', '/chats', '/users', '/users/me', '/users/teachers', '/users/groups/all', '/users/assignments', '/users/tasks', '/users/notifications', '/quotes', '/analytics/tenant', '/analytics/teacher', '/settings'],
    super: ['/auth/session', '/users/me', '/users/notifications', '/quotes', '/admin/overview', '/admin/tenants', '/admin/users', '/admin/audit', '/admin/health'],
  };
  for (const role of ['student', 'teacher', 'admin', 'super']) {
    for (const path of gets) {
      const res = await call(role, 'GET', path);
      let allow = allowedFor[role].includes(path) ? [200] : [401, 403, 404];
      // Staff must pass a studentId (400); a platform account has no centre, so 403 is correct.
      if (path === '/speaking/summary' && role === 'super') allow = [403];
      else if (path === '/speaking/summary' && role !== 'student') allow = [400];
      expect(`${role} GET ${path}`, res, allow);
      if (res.status === 200 && path === '/users' && role === 'student') {
        const bad = (res.json?.items || []).filter((u) => u.role !== 'teacher');
        if (bad.length) problems.push(`student /users leaked non-teachers: ${bad.map((b) => b.role).join(',')}`);
      }
    }
  }

  // ---- same-centre isolation on real ids ----
  const hSubs = (await call('student', 'GET', '/submissions?limit=10')).json;
  const hSubId = hSubs?.items?.[0]?.id;
  if (hSubId) {
    expect('another student reads student1 sub', await call('student2', 'GET', `/submissions/${hSubId}`), 404);
    expect('teacher reads student1 sub', await call('teacher', 'GET', `/submissions/${hSubId}`), 200);
    expect('admin reads student1 sub', await call('admin', 'GET', `/submissions/${hSubId}`), 200);
  }

  // ---- student profile access ----
  const sUsers = (await call('admin', 'GET', '/users?role=student&limit=50')).json;
  const sStudentId = sUsers?.items?.[0]?.id;
  if (sStudentId) {
    expect('teacher reads a student profile', await call('teacher', 'GET', `/users/students/${sStudentId}`), 200);
    expect('admin reads a student profile', await call('admin', 'GET', `/users/students/${sStudentId}`), 200);
    expect('other student reads a profile', await call('student2', 'GET', `/users/students/${sStudentId}`), [403, 404]);
    expect('admin patches a student', await call('admin', 'PATCH', `/users/${sStudentId}`, { firstName: 'Oquvchi' }), [200, 403, 404]);
  }

  // ---- chat isolation ----
  const hChats = (await call('student', 'GET', '/chats')).json;
  const hConv = hChats?.items?.[0]?.id;
  if (hConv) {
    expect('other student reads student1 chat', await call('student2', 'GET', `/chats/${hConv}/messages`), [403, 404]);
    expect('other student posts to student1 chat', await call('student2', 'POST', `/chats/${hConv}/messages`, { content: 'intrusion' }), [403, 404]);
    expect('participant reads own chat', await call('teacher', 'GET', `/chats/${hConv}/messages`), 200);
  }

  // ---- chat input validation ----
  if (hConv) {
    expect('empty message', await call('student', 'POST', `/chats/${hConv}/messages`, { content: '   ' }), 400);
    expect('too long message', await call('student', 'POST', `/chats/${hConv}/messages`, { content: 'x'.repeat(5000) }), 400);
    expect('non-string message', await call('student', 'POST', `/chats/${hConv}/messages`, { content: { $ne: null } }), 400);
  }

  // ---- settings write protection ----
  // The demo centre admin also teaches, so the only account that must be refused
  // here is the student. Write access itself is covered by the integration suite,
  // which uses a throwaway tenant and leaves the demo data untouched.
  expect('student patches settings', await call('student', 'PATCH', '/settings', { name: 'owned' }), [403, 401]);
  expect('student cannot patch a user record', await call('student', 'PATCH', `/users/${sess.student?.user?.id}`, { firstName: 'Renamed' }), 403);
  const st = (await call('admin', 'GET', '/settings')).json;
  expect('admin reads settings', { status: st ? 200 : 500, text: JSON.stringify(st) }, 200);

  // ---- grading validation matrix ----
  if (hSubId) {
    const scale = sess.admin?.limits || {};
    const max = scale.gradingScaleMax ?? 10;
    expect('grade above max', await call('teacher', 'POST', `/submissions/${hSubId}/grade`, { score: max + 1, feedback: 'x' }), 400);
    expect('grade negative', await call('teacher', 'POST', `/submissions/${hSubId}/grade`, { score: -1, feedback: 'x' }), 400);
    expect('grade NaN string', await call('teacher', 'POST', `/submissions/${hSubId}/grade`, { score: 'abc' }), 400);
    expect('grade by student', await call('student', 'POST', `/submissions/${hSubId}/grade`, { score: 5 }), 403);
    expect('grade by another student', await call('student2', 'POST', `/submissions/${hSubId}/grade`, { score: 5 }), 403);
    expect('grade by admin', await call('admin', 'POST', `/submissions/${hSubId}/grade`, { score: Math.min(6, max), feedback: 'audit' }), [200, 201]);
  }

  // ---- findings span validation ----
  if (hSubId) {
    expect('finding bad span', await call('teacher', 'POST', `/submissions/${hSubId}/findings`, { start: 0, end: 3, original: 'ZZZ', suggestion: 'x', explanation: 'y' }), [400, 403, 409]);
    expect('finding negative start', await call('teacher', 'POST', `/submissions/${hSubId}/findings`, { start: -5, end: 3, original: 'abc', suggestion: 'x', explanation: 'y' }), [400, 403, 409]);
    expect('finding out of range', await call('teacher', 'POST', `/submissions/${hSubId}/findings`, { start: 0, end: 999999, original: 'abc', suggestion: 'x', explanation: 'y' }), [400, 403, 409]);
    expect('finding by student', await call('student', 'POST', `/submissions/${hSubId}/findings`, { start: 0, end: 3, original: 'abc', suggestion: 'x', explanation: 'y' }), 403);
  }

  // ---- idempotency / duplicate submit ----
  const ref = `audit-${Date.now()}`;
  const d1 = await call('student', 'POST', '/speaking/drafts', { clientRef: ref });
  expect('draft create', d1, [200, 201]);
  const d2 = await call('student', 'POST', '/speaking/drafts', { clientRef: ref });
  expect('draft reuse', d2, [200, 201]);
  if (d1.json?.id && d2.json?.id && d1.json.id !== d2.json.id) problems.push('clientRef reuse created two drafts');
  if (d1.json?.id) {
    expect('short submit', await call('student', 'POST', `/speaking/drafts/${d1.json.id}/submit`, { transcript: 'hi' }), 400);
    expect('empty submit', await call('student', 'POST', `/speaking/drafts/${d1.json.id}/submit`, { transcript: '   ' }), 400);
    expect('missing transcript', await call('student', 'POST', `/speaking/drafts/${d1.json.id}/submit`, {}), 400);
    const ok = await call('student', 'POST', `/speaking/drafts/${d1.json.id}/submit`, { transcript: 'This audit submission has enough words in it to be accepted by the server.' });
    expect('valid submit', ok, [200, 201]);
    if (ok.json?.id) {
      expect('double submit', await call('student', 'POST', `/speaking/drafts/${d1.json.id}/submit`, { transcript: 'Trying again with plenty of words to pass the length check.' }), [409, 400]);
      expect('teacher sees new sub', await call('teacher', 'GET', `/submissions/${ok.json.id}`), [200, 404]);
      // transcript immutability
      const det = (await call('student', 'GET', `/submissions/${ok.json.id}`)).json;
      if (det && det.originalTranscript !== 'This audit submission has enough words in it to be accepted by the server.') {
        problems.push('originalTranscript changed after submit');
      }
    }
    expect('delete submitted draft', await call('student', 'DELETE', `/speaking/drafts/${d1.json.id}`), [400, 403, 404, 409]);
  }

  // ---- privilege escalation attempts ----
  const sid = sess.student?.user?.id;
  if (sid) {
    expect('student promotes self', await call('student', 'PATCH', `/users/${sid}`, { role: 'super_admin' }), [401, 403]);
    expect('admin promotes to super', await call('admin', 'PATCH', `/users/${sid}`, { role: 'super_admin' }), 400);
    const after = (await call('student', 'GET', '/auth/session')).json;
    if (!after || after.user?.role !== 'student') problems.push(`student role changed to ${after?.user?.role}`);
    expect('admin creates super via POST /users', await call('admin', 'POST', '/users', { firstName: 'X', lastName: 'Y', username: `evil${Date.now()}`, role: 'super_admin' }), 400);
  }

  // ---- platform boundaries ----
  expect('admin reads platform overview', await call('admin', 'GET', '/admin/overview'), 403);
  expect('admin suspends own tenant', await call('admin', 'PATCH', `/admin/tenants/${sess.admin?.tenant?.id || 'x'}`, { status: 'suspended' }), 403);
  expect('super creates tenant missing name', await call('super', 'POST', '/admin/tenants', {}), 400);

  // ---- pagination sanity ----
  const page = (await call('admin', 'GET', '/submissions?page=1&limit=2')).json;
  if (page && page.items && page.items.length > 2) problems.push(`limit=2 returned ${page.items.length} items`);
  const negPage = await call('admin', 'GET', '/submissions?page=-1&limit=99999');
  expect('absurd pagination', negPage, [200, 400]);
  if (negPage.json?.items && negPage.json.items.length > 100) problems.push(`limit clamp failed: ${negPage.json.items.length}`);

  // ---- signup boundaries ----
  expect('signup without code', await call(null, 'POST', '/auth/signup', { firstName: 'A', lastName: 'B', username: `nocode${Date.now()}`, password: 'Password123', confirmPassword: 'Password123' }), 400);
  expect('signup bad code', await call(null, 'POST', '/auth/signup', { firstName: 'A', lastName: 'B', username: `badcode${Date.now()}`, password: 'Password123', confirmPassword: 'Password123', enrollmentCode: 'NOPE' }), [400, 404]);
  expect('signup mismatched password', await call(null, 'POST', '/auth/signup', { firstName: 'A', lastName: 'B', username: `mism${Date.now()}`, password: 'Password123', confirmPassword: 'Password124', enrollmentCode: st?.tenant?.settings?.studentEnrollmentCode || 'X' }), 400);
  expect('signup weak password', await call(null, 'POST', '/auth/signup', { firstName: 'A', lastName: 'B', username: `weak${Date.now()}`, password: 'abc', confirmPassword: 'abc', enrollmentCode: st?.tenant?.settings?.studentEnrollmentCode || 'X' }), 400);

  // ---- logout invalidation ----
  const tmp = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: users.student2[0], password: users.student2[1] }) });
  const tmpCookie = (tmp.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
  const before = await fetch(`${BASE}/speaking/summary`, { headers: { cookie: tmpCookie } });
  await fetch(`${BASE}/auth/logout`, { method: 'POST', headers: { cookie: tmpCookie, 'content-type': 'application/json' }, body: '{}' });
  const after = await fetch(`${BASE}/speaking/summary`, { headers: { cookie: tmpCookie } });
  if (before.status !== 200) problems.push(`pre-logout request was ${before.status}`);
  if (after.status !== 401) problems.push(`logout did not invalidate access token: ${after.status}`);

  console.log(problems.length ? problems.map((p, i) => `${i + 1}. ${p}`).join('\n') : 'NO PROBLEMS');
  console.log(`\n${calls} requests, ${problems.length} problems`);
  process.exit(problems.length ? 1 : 0);
})();
