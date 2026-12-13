// Fuzz every :id route and pagination parameter with hostile values.
// Any 5xx is a defect: bad input must yield 400/404, never an unhandled error.
const BASE = process.env.BASE || 'http://127.0.0.1:3000/api/v1';

const BAD_IDS = ['garbage', '0', '-1', 'null', 'undefined', '{}', '$ne', '1e999', "'", 'a'.repeat(400), '../../etc/passwd'];
const problems = [];
const jar = {};

async function login(username, password) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  return (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
}

const TEMPLATES = [
  ['GET', '/submissions/:id'], ['GET', '/submissions/:id/audio'],
  ['POST', '/submissions/:id/grade'], ['POST', '/submissions/:id/findings'],
  ['PATCH', '/submissions/:id/status'],
  ['GET', '/users/students/:id'], ['PATCH', '/users/:id'],
  ['POST', '/users/:id/reset-password'],
  ['DELETE', '/users/assignments/:id'], ['PATCH', '/users/groups/:id'], ['DELETE', '/users/groups/:id'],
  ['PATCH', '/users/tasks/:id'],
  ['GET', '/chats/:id/messages'], ['POST', '/chats/:id/messages'],
  ['PATCH', '/speaking/drafts/:id'], ['POST', '/speaking/drafts/:id/submit'],
  ['POST', '/speaking/drafts/:id/analyze'], ['DELETE', '/speaking/drafts/:id'],
  ['PATCH', '/admin/tenants/:id'], ['POST', '/admin/tenants/:id/admin'],
  ['GET', '/speaking/summary?studentId=:id'],
  ['GET', '/submissions?page=:id&limit=:id'],
  ['GET', '/users?page=:id&limit=:id'],
  ['GET', '/admin/audit?page=:id&limit=:id'],
  ['GET', '/chats?limit=:id'],
];

const BODY = {
  score: 5, content: 'hello there', transcript: 'alpha bravo charlie delta echo foxtrot golf',
  clientRef: 'r', status: 'in_review', start: 0, end: 1, original: 'a', suggestion: 'b',
  explanation: 'c', name: 'Test Centre', firstName: 'A', lastName: 'B', username: 'zzz',
};

(async () => {
  jar.admin = await login('alisher', 'Alisher!2026');
  jar.teacher = await login('alisher', 'Alisher!2026');
  jar.student = await login('oquvchi1', 'Student!2026');
  jar.super = await login('shohrux', 'Shohrux!2026');

  let requests = 0;
  let allowed = 0;
  for (const role of ['admin', 'teacher', 'student', 'super']) {
    for (const bad of BAD_IDS) {
      for (const [method, tmpl] of TEMPLATES) {
        const url = tmpl.replaceAll(':id', encodeURIComponent(bad));
        const headers = { ...(jar[role] ? { cookie: jar[role] } : {}) };
        if (method !== 'GET') headers['content-type'] = 'application/json';
        requests += 1;
        let r;
        try {
          r = await fetch(`${BASE}${url}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(BODY) });
        } catch (e) {
          problems.push(`${method} ${url} as ${role} :: request failed ${e.message}`);
          continue;
        }
        const text = await r.text();
        if (r.status >= 500) problems.push(`${r.status} ${method} ${url} as ${role} :: ${text.slice(0, 160)}`);
        else allowed += 1;
        if (r.status === 200 && /<html/i.test(text.slice(0, 40))) problems.push(`${method} ${url} returned HTML instead of JSON`);
      }
    }
  }

  const uniq = [...new Set(problems.map((p) => p.replace(/ ::.*/, '')))];
  console.log(`${requests} hostile requests, ${allowed} handled cleanly, ${uniq.length} distinct 5xx defects`);
  if (uniq.length) {
    console.log('\nunique failing routes:');
    console.log(uniq.join('\n'));
    console.log('\nfirst occurrence of each:');
    const seen = new Set();
    for (const p of problems) {
      const k = p.replace(/ ::.*/, '');
      if (seen.has(k)) continue;
      seen.add(k);
      console.log(`  ${p}`);
    }
  }
  process.exit(uniq.length ? 1 : 0);
})();
