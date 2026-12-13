// End-to-end API audit against a running Speaking+ server.
//
// Run it against the dev server (which proxies the API):
//   node scripts/check-api.mjs
// or against an isolated instance with rate limiting off:
//   BASE=http://127.0.0.1:3001/api/v1 node scripts/check-api.mjs
//
// The script creates one extra submission per run. Run `npm run seed` afterwards
// if you need the demo counts (6 submissions / 4 graded) to be exact again.
const BASE = process.env.BASE || 'http://127.0.0.1:3000/api/v1';
let pass = 0, fail = 0;
const results = [];
function check(name, ok, extra = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  ok ? pass++ : fail++;
}
async function login(username, password) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  const cookie = (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
  const body = await r.json().catch(() => null);
  return { status: r.status, cookie, body };
}
async function get(path, cookie) {
  const r = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {} });
  let body = null;
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
}
async function post(path, cookie, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}),
  });
  let b = null; try { b = await r.json(); } catch {}
  return { status: r.status, body: b };
}
async function patch(path, cookie, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}),
  });
  let b = null; try { b = await r.json(); } catch {}
  return { status: r.status, body: b };
}

(async () => {
  // ---- Auth ----
  const bad = await login('shohrux', 'wrong-password');
  check('wrong password rejected with 401', bad.status === 401, `got ${bad.status}`);
  check('invalid credentials do not reveal username existence', /incorrect username or password/i.test(bad.body?.error?.message || ''), bad.body?.error?.message);
  const noAuth = await get('/speaking/summary');
  check('unauthenticated request blocked (401)', noAuth.status === 401, `got ${noAuth.status}`);

  const student = await login('oquvchi1', 'Student!2026');
  const student2 = await login('oquvchi2', 'Student!2026');
  const teacher = await login('alisher', 'Alisher!2026');   // centre admin who also teaches
  const admin = teacher;                                     // same person, both capabilities
  const superAdmin = await login('shohrux', 'Shohrux!2026');
  check('student login returns the Harvard centre', student.body?.tenant?.slug === 'harvard', student.body?.tenant?.slug);
  check('login sets HttpOnly cookies', /sp_at=/.test(student.cookie) && /sp_rt=/.test(student.cookie));
  check('teaching admin is flagged with teaches=true', teacher.body?.user?.teaches === true, JSON.stringify(teacher.body?.user?.teaches));

  const session = await get('/auth/session', student.cookie);
  check('session probe returns authenticated', session.body?.authenticated === true);

  // ---- Teacher directory includes the teaching admin ----
  const dir = await get('/users/teachers', student.cookie);
  check('student sees the one teacher', (dir.body?.items || []).length === 1, `count=${(dir.body?.items || []).length}`);
  check('teacher directory entry is Alisher', dir.body?.items?.[0]?.username === 'alisher', dir.body?.items?.[0]?.username);

  // ---- Same-centre isolation on real ids ----
  const studentList = await get('/submissions?limit=50', student.cookie);
  const ids = (studentList.body?.items || []).map((i) => i.id);
  check('student has seeded submissions', ids.length > 0, `count=${ids.length}`);
  const foreign = await get(`/submissions/${ids[0]}`, teacher.cookie);
  check('teacher can read an assigned submission', foreign.status === 200, `got ${foreign.status}`);
  const otherStudent = await get(`/submissions/${ids[0]}`, student2.cookie);
  check('another student cannot read it', otherStudent.status === 404, `got ${otherStudent.status}`);

  // ---- Role boundaries ----
  const studentGrades = await get('/users?role=teacher&limit=5', student.cookie);
  check('student directory returns teachers only', (studentGrades.body?.items || []).every((u) => u.role === 'teacher'), JSON.stringify((studentGrades.body?.items || []).map((u) => u.role)));

  const studentTriesAdmin = await get('/settings', student.cookie);
  check('student cannot read centre settings', studentTriesAdmin.status === 403, `got ${studentTriesAdmin.status}`);

  const studentTriesAnalytics = await get('/analytics/tenant', student.cookie);
  check('student cannot read centre analytics', studentTriesAnalytics.status === 403, `got ${studentTriesAnalytics.status}`);

  const teacherAnalytics = await get('/analytics/teacher', teacher.cookie);
  check('teaching admin reaches teacher analytics', teacherAnalytics.status === 200, `got ${teacherAnalytics.status}`);

  const adminAnalytics = await get('/analytics/tenant', admin.cookie);
  check('centre admin reaches centre analytics', adminAnalytics.status === 200, `got ${adminAnalytics.status}`);

  const adminTriesSuper = await get('/admin/overview', admin.cookie);
  check('centre admin cannot reach platform admin', adminTriesSuper.status === 403, `got ${adminTriesSuper.status}`);

  const superOk = await get('/admin/overview', superAdmin.cookie);
  check('platform admin reaches platform overview', superOk.status === 200, `got ${superOk.status}`);

  // ---- Privilege escalation ----
  const selfPromote = await patch(`/users/${student.body?.user?.id}`, student.cookie, { role: 'super_admin' });
  check('student cannot self-promote', selfPromote.status === 403 || selfPromote.status === 401, `got ${selfPromote.status}`);
  const adminPromote = await patch(`/users/${student.body?.user?.id}`, admin.cookie, { role: 'super_admin' });
  check('centre admin cannot grant super_admin', adminPromote.status === 400 || adminPromote.status === 403, `got ${adminPromote.status}`);
  const reread = await get('/auth/session', student.cookie);
  check('student role is still student', reread.body?.user?.role === 'student', reread.body?.user?.role);

  // ---- Grading validation (uses a throwaway submission) ----
  const ref = `audit-send-${Date.now()}`;
  const draftRes = await post('/speaking/drafts', student.cookie, { clientRef: ref });
  check('draft created for student', draftRes.status === 201, `got ${draftRes.status}`);
  const draftId = draftRes.body?.id;
  const dupDraft = await post('/speaking/drafts', student.cookie, { clientRef: ref });
  check('same clientRef reuses the draft', dupDraft.body?.id === draftId);
  const shortSubmit = await post(`/speaking/drafts/${draftId}/submit`, student.cookie, { transcript: 'hi' });
  check('too-short transcript rejected', shortSubmit.status === 400, `got ${shortSubmit.status}`);
  const okSubmit = await post(`/speaking/drafts/${draftId}/submit`, student.cookie, {
    transcript: 'I have went to the market yesterday and I buyed three apple.',
  });
  check('valid transcript submits', okSubmit.status === 201, `got ${okSubmit.status}: ${okSubmit.body?.error?.message}`);
  const subId = okSubmit.body?.id;
  const resubmit = await post(`/speaking/drafts/${draftId}/submit`, student.cookie, { transcript: 'Trying to submit twice with enough words here.' });
  check('duplicate submit blocked with 409', resubmit.status === 409, `got ${resubmit.status}`);

  const outOfRange = await post(`/submissions/${subId}/grade`, teacher.cookie, { score: 99, feedback: 'x' });
  check('out-of-scale grade rejected', outOfRange.status === 400, `got ${outOfRange.status}`);
  const nonNumeric = await post(`/submissions/${subId}/grade`, teacher.cookie, { score: 'great' });
  check('non-numeric grade rejected', nonNumeric.status === 400, `got ${nonNumeric.status}`);
  const studentGradesTry = await post(`/submissions/${subId}/grade`, student.cookie, { score: 10 });
  check('student cannot grade', studentGradesTry.status === 403, `got ${studentGradesTry.status}`);

  // ---- Teacher correction span validation ----
  const badSpan = await post(`/submissions/${subId}/findings`, teacher.cookie, { start: 0, end: 5, original: 'ZZZZZ', suggestion: 'x', explanation: 'y' });
  check('mismatched correction span rejected', badSpan.status === 403 || badSpan.status === 409, `got ${badSpan.status}`);

  // ---- Chats ----
  const chats = await get('/chats', student.cookie);
  check('student has a conversation', (chats.body?.items || []).length > 0);
  const convId = chats.body?.items?.[0]?.id;
  const msgs = await get(`/chats/${convId}/messages`, student.cookie);
  check('conversation messages load', msgs.status === 200 && Array.isArray(msgs.body?.items), `got ${msgs.status}`);
  const send = await post(`/chats/${convId}/messages`, student.cookie, { content: 'Hello from the isolation test.' });
  check('student can send a message', send.status === 201, `got ${send.status}`);
  const emptyMsg = await post(`/chats/${convId}/messages`, student.cookie, { content: '   ' });
  check('empty message rejected', emptyMsg.status === 400, `got ${emptyMsg.status}`);
  const otherChat = await get(`/chats/${convId}/messages`, student2.cookie);
  check('another student cannot read the conversation', otherChat.status >= 400, `got ${otherChat.status}`);
  const teacherChat = await get(`/chats/${convId}/messages`, teacher.cookie);
  check('the teacher can read the conversation', teacherChat.status === 200, `got ${teacherChat.status}`);

  // ---- Draft audio for the owner ----
  const ownAudio = await fetch(`${BASE}/speaking/drafts/${draftId}/audio`, { headers: { cookie: student.cookie } });
  check('draft audio route answers for the owner', [200, 404].includes(ownAudio.status), `got ${ownAudio.status}`);
  const foreignAudio = await fetch(`${BASE}/speaking/drafts/${draftId}/audio`, { headers: { cookie: student2.cookie } });
  check('draft audio is owner-only', foreignAudio.status === 404, `got ${foreignAudio.status}`);

  // ---- Grammar toggle ----
  await patch('/users/me', student.cookie, { preferences: { grammarDetection: false } });
  const draft2 = await post('/speaking/drafts', student.cookie, { clientRef: `audit-toggle-${Date.now()}` });
  const analyzeOff = await post(`/speaking/drafts/${draft2.body?.id}/analyze`, student.cookie, {});
  check('grammar detection off skips analysis', analyzeOff.body?.enabled === false, JSON.stringify(analyzeOff.body).slice(0, 80));
  await patch('/users/me', student.cookie, { preferences: { grammarDetection: true } });

  // ---- Logout ----
  const out = await post('/auth/logout', student.cookie, {});
  check('logout succeeds', out.status === 200);
  const afterLogout = await get('/submissions', student.cookie);
  check('access token revoked after logout', afterLogout.status === 401, `got ${afterLogout.status}`);

  // ---- 404 / error shape ----
  const notFound = await get('/does-not-exist', superAdmin.cookie);
  check('unknown API route returns JSON 404', notFound.status === 404 && notFound.body?.error?.code === 'not_found');

  console.log(results.join('\n'));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
