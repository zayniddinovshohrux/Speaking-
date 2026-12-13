# Security

This document states the threat model, the controls that implement each guarantee, and
where the automated tests assert it. The suite in [`test/api.test.js`](../test/api.test.js)
runs against a real MongoDB, so the isolation claims are behaviour, not intention.

Run it with `npm test`. Latest run: **37 / 37 passing** (report in
`test-results/junit.xml`).

## Threat model

The assets worth protecting are: a student's spoken audio, their transcript, their
grades, their private chat with a teacher, and centre-level account data.

Adversaries considered:

1. A signed-in student of centre A trying to read centre B's data, or another
   student's data inside the same centre.
2. A signed-in teacher trying to grade or read students they are not assigned, or to
   reach platform functions.
3. A centre admin trying to reach the platform console or another centre.
4. An anonymous visitor brute-forcing credentials or enumerating usernames.
5. An attacker with a stolen cookie or access token.
6. A malicious string injected into a query filter (NoSQL injection).

Out of scope: a compromised server host, a malicious XStudio operator with database
access, and browser-extension-level interception on a user's own machine.

## Identity and sessions

| Control | Implementation |
| --- | --- |
| Password hashing | Argon2id, `memoryCost 19456`, `timeCost 2`, 32-byte output (`lib/password.js`) |
| Token transport | `HttpOnly` cookies, so JavaScript (and therefore XSS) cannot read them |
| Access token | JWT, 15 minutes, carries `sub`, `role`, `tenantId`, `epoch` |
| Refresh token | Random 32-byte secret; only its SHA-256 hash is stored |
| Rotation | Every refresh revokes the old token and issues a new one in the same family |
| Reuse detection | Presenting a revoked token revokes the entire family |
| Logout | Revokes the family **and** increments `sessionEpoch` |
| Password change | Increments `sessionEpoch` and revokes every refresh token for the user |
| Token invalidation | `authenticate` compares `claims.epoch` with the user's `sessionEpoch`; a mismatch is 401 |

The `sessionEpoch` mechanism exists because JWTs are stateless: without it a stolen
access token would keep working for its full 15 minutes after the owner signed out.
A test asserts that a token stops working immediately after logout.

### Brute force

| Control | Implementation |
| --- | --- |
| Per-IP rate limit | 20 **failed** sign-ins / 10 minutes |
| Per-account lockout | 8 consecutive failures → 15 minute lock (`lockedUntil`) |
| Uniform errors | Unknown username and wrong password both return `Incorrect username or password.` |
| Timing | A dummy Argon2 verify runs when the user does not exist, so response time does not reveal existence |

Successful sign-ins do not consume the limiter budget, which prevents a shared
office IP from locking out its own staff.

## Tenant isolation

Every tenant-owned query is built through `tenantFilter(req, extra)`, which nests
caller filters under `$and` so they cannot override `tenantId`:

```js
{ $and: [{ tenantId: req.tenantId }, extra] }
```

`req.tenantId` comes from the **database record of the authenticated user**, never
from a header, body field or query parameter. A client cannot request a different
centre.

Rules:

* Every tenant-owned collection stores `tenantId`, and every serving index starts
  with it.
* Cross-tenant reads return **404**, never 403 and never data. Status codes cannot be
  used to probe for existence.
* Row-level predicates live in `services/access.js`, shared by the REST handlers and
  the Socket.IO handlers, so chat and HTTP cannot disagree.

Asserted by tests: a teacher from a second centre reading a Harvard submission gets
404; each centre's student list contains only its own students; a foreign teacher
cannot read a conversation.

## Role authorization

* `requireRole(...)` gates routers and handlers; it is applied **server-side** on
  every non-public route, independent of what the UI shows.
* Students may only be graded by their assigned teacher or a centre admin.
* Centre admins cannot create or promote a `super_admin` (400).
* Nobody can change their own role; a test confirms a student's role is unchanged
  after attempting to promote themselves.
* The platform console exposes aggregates and tenant lifecycle only — never
  transcripts, audio, or chat.

Asserted by tests: student → `/settings` 403, student → `/analytics/tenant` 403,
teacher and centre admin → `/admin/overview` 403, super admin → 200.

## Transcript integrity

This is a product-integrity requirement as much as a security one.

* `originalTranscript` is written once, at submit, and never updated afterwards.
* Grammar findings carry `start` / `end` offsets into that text. On every write the
  server checks `text.slice(start, end) === original` and refuses the write otherwise.
* AI findings (`source: 'ai'`) and teacher findings (`source: 'teacher'`) are stored
  separately and rendered with different visual treatments. Neither rewrites the
  transcript.
* The UI highlights only the error span, never the whole sentence.

Asserted by tests: a teacher correction leaves `originalTranscript` byte-identical; a
finding whose offsets do not match is rejected.

## Input validation and injection

* Every payload is parsed by a **zod** schema before use; unknown fields are dropped.
* Query filters are constructed field by field. A raw `req.body` or `req.query` object
  is never passed to Mongoose as a filter.
* `mongoose.set('sanitizeFilter')` is deliberately **not** enabled: it also neutralises
  the application's own `$in` / `$lte` operators (it broke the retention job and the
  student summary). Safety comes from the two rules above instead.
* Object ids are validated; malformed ids return `invalid_id`, not a 500.
* Object-level access is checked before any write, so an IDOR attempt fails at the
  authorization step rather than relying on the database.

## Uploads

* Audio upload is limited by mime type, size, and the centre's
  `maxRecordingSeconds`.
* Uploads are scoped to a draft owned by the requesting student.
* Stored files are never served by static path; audio is streamed through
  `GET /submissions/:id/audio` after the same authorization check as the submission.
* Files expire after `settings.audioRetentionDays`; `audio.available` becomes false
  when they are gone.

## Chat

* Text only. No attachments, no emoji picker — both by design and by schema.
* The server resolves the conversation, checks tenancy **and** participation, then
  joins the socket room. Forging a conversation id fails the check.
* Message length and rate are bounded; whitespace-only messages are rejected (400).
* A student may only open a thread with a teacher they are assigned to.

## Transport and headers

* `helmet` sets CSP (`self` only, plus `blob:` for audio), `nosniff`,
  `frame-ancestors 'none'` via `objectSrc`, and a same-site resource policy.
* Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `NODE_ENV=production`.
* CORS allows only `APP_ORIGIN` and `TRUSTED_ORIGINS` in production.
* `app.set('trust proxy', 1)` so the rate limiter sees real client IPs behind a proxy.

## Secrets

* Secrets live only in environment variables (see `.env.example`). `.env` is
  git-ignored and never sent to the browser.
* Only variables prefixed `VITE_` reach the client bundle; none of the secrets are.
* `DEEPGRAM_API_KEY`, `LANGUAGETOOL_API_KEY`, `S3_*` and `LLM_*` are server-side only.
  The speech bridge relays audio so the key never reaches a browser.
* The app refuses to boot in production without `ACCESS_TOKEN_SECRET` and
  `REFRESH_TOKEN_SECRET`.
* One-time passwords (created/reset by an admin) are returned once and never stored
  in readable form — only the Argon2 hash is kept.

## Auditing

`AuditLog` records sign-ins, password changes, grading, account creation and platform
changes, with actor, role, IP and request id. It contains no transcript content.
Super admins can filter it at `GET /admin/audit`.

## Known gaps

Stated plainly, because a security document that claims completeness is not credible:

1. **No MFA.** Correct for the brief (username + password only) but it means a stolen
   password plus a stolen session cookie is sufficient. Mitigations: account lockout,
   short access-token lifetime, session-wide revocation on password change.
2. **CSRF relies on `SameSite=Lax` plus same-origin deployment.** If the app is ever
   split across two origins, add an explicit CSRF token.
3. **No per-user device list.** Sessions can be revoked en masse but not individually
   inspected by the user.
4. **Audit log is append-only at the application layer**, not cryptographically
   chained; an operator with database access could edit it.
5. **Rate limiting is in-process.** With multiple server instances, budgets are per
   instance; back it with `REDIS_URL` before scaling horizontally.
6. **No penetration test.** The controls above are tested by the automated suite and
   reasoned through, but no independent security review has been performed.

## Reporting a vulnerability

Contact XStudio through <https://thexstudio.web.app>. Please do not open a public
issue for a security report.
