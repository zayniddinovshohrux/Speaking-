# API reference

Base path: **`/api/v1`**. All responses are JSON. The generated OpenAPI 3 document is
served at [`/api/v1/openapi.json`](../server/src/docs/openapi.js) and is the
machine-readable source of truth; this page explains the conventions and the
authorization rules.

## Authentication

Sessions use two cookies, both `HttpOnly`:

| Cookie | Lifetime | Purpose |
| --- | --- | --- |
| `sp_at` | 15 min (`ACCESS_TOKEN_TTL_MIN`) | Access token, sent on every request |
| `sp_rt` | 7 days (`REFRESH_TOKEN_TTL_DAYS`) | Refresh token, rotated on use |

There are no `Authorization: Bearer` tokens in the browser flow by design — cookies
cannot be read by JavaScript, which removes the XSS token-theft path. The front-end
calls `GET /auth/session` at boot; if the access token has expired but a valid refresh
token exists, the server rotates it and issues a new access cookie.

### Cross-site request forgery

`SameSite=Lax` on both cookies stops cross-site form posts from carrying them. State
changing requests are same-origin only, and `TRUSTED_ORIGINS` gates CORS in
production.

## Error shape

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Score must be between 0 and 10.",
    "details": { "score": ["Score must be between 0 and 10."] },
    "requestId": "8f0c2a5e-…"
  }
}
```

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `validation_failed` | Payload failed schema validation |
| 400 | `invalid_id` | Malformed object id |
| 401 | `unauthorized` | No session, expired, or signed out |
| 403 | `forbidden` | Authenticated but not permitted |
| 404 | `not_found` | Missing **or** not visible to you |
| 409 | `conflict` | Duplicate username, double submit, already graded |
| 429 | `rate_limited` | Too many requests or failed sign-ins |

> **404 is used for invisible records.** Reading another centre's submission returns
> 404, exactly as if it did not exist. This prevents ID enumeration across tenants.

## Roles

| Role | Scope |
| --- | --- |
| `student` | Own speakings, own grades, chats with assigned teachers |
| `teacher` | Assigned students and their submissions; grading |
| `center_admin` | Everything inside one centre, except grading other centres |
| `super_admin` | Platform console; aggregates and tenant lifecycle, never centre content |

## Endpoints

### Auth — `/auth`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/tenants` | public | Centre list for the sign-in screen (name + slug only) |
| POST | `/signup` | public | Requires `enrollmentCode`; **always creates a student** |
| POST | `/login` | public | `username` + `password`; equal error for unknown user and wrong password |
| GET | `/session` | cookie | Returns user, tenant, features, limits; refreshes if needed |
| POST | `/refresh` | cookie | Rotates the refresh token; reuse revokes the family |
| POST | `/logout` | cookie | Revokes the family and bumps `sessionEpoch` |
| POST | `/password` | cookie | Changes password, signs out other devices |

Signup body:

```json
{
  "firstName": "Malika", "lastName": "Yusupova",
  "username": "oquvchi8", "password": "…", "confirmPassword": "…",
  "appearance": "dark", "enrollmentCode": "HARVARD-2026"
}
```

Passing `role: "center_admin"` is ignored — the created account is always a student.
That is asserted by a test.

### Speaking — `/speaking` (students)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/config` | Recording limits, whether typing is allowed, speech provider status |
| POST | `/drafts` | Create or reuse a draft by `clientRef` (idempotent) |
| PATCH | `/drafts/:id` | Save transcript/segments while drafting |
| POST | `/drafts/:id/audio` | Upload recorded audio (`multipart/form-data`) |
| POST | `/drafts/:id/analyze` | Run grammar; returns `enabled:false` when off |
| POST | `/drafts/:id/submit` | Freeze transcript, notify the teacher. **409** on double submit |
| DELETE | `/drafts/:id` | Discard an unsubmitted draft |
| GET | `/summary` | Totals, average (graded only), trend, recent issues |

### Submissions — `/submissions`

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| GET | `/` | all | Scoped by role: student → own, teacher → assigned, admin → centre |
| GET | `/:id` | participant | Full detail: transcript, findings, grade, audio availability |
| GET | `/:id/audio` | participant | Streams audio if still inside retention |
| PATCH | `/:id/status` | teacher, admin | `in_review` transition |
| POST | `/:id/findings` | teacher (assigned) | Teacher correction; offsets validated |
| DELETE | `/:id/findings/:findingId` | author | Remove own correction before grading |
| POST | `/:id/grade` | teacher (assigned) | Structured grade; enforces scale and decimals |

Grading body:

```json
{
  "score": 8.5,
  "feedback": "Clear structure. Watch past-tense verbs.",
  "rubric": [{ "criterion": "Fluency", "score": 8, "comment": "Steady pace" }],
  "returnForRevision": false
}
```

Validation rejects out-of-scale scores, decimals when `allowDecimalGrades` is false,
and non-numeric input. Students get 403.

### Chats — `/chats`

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/` | My conversations |
| POST | `/` | Start a thread (`teacherId`); students may only message an assigned teacher |
| GET | `/:id/messages` | Paged history; participants only |
| POST | `/:id/messages` | `{ "content": "…" }`; text only, max length enforced |
| POST | `/:id/messages/audio` | Multipart `audio` file + optional `durationMs`; voice notes (≤10 MB, ≤5 min, browser audio formats). Stored under the chat prefix, separate from assessed speaking recordings |
| GET | `/:id/messages/:messageId/audio` | Authenticated playback of a voice note; participants only |

Socket.IO events mirror this: `chat:join`, `chat:message`, `chat:typing`. The server
re-checks tenancy and participation on every join, so a forged conversation id fails.

### Grading scale

Grades use the fixed IELTS band scale **0–9** in half-band steps (whole bands only
when a centre disables decimal grades). The scale cannot be changed in centre
settings; records written before this standard keep the `scoreScaleMax` snapshot they
were created with, and cross-grade averages are normalised onto the 9-point scale.

### Notification preferences

`PATCH /users/me` accepts `preferences.notificationsMuted` (master mute — no new
notifications are created or pushed; existing ones are kept),
`preferences.notifyNewMessages` and `preferences.notifyGrades`. Muting never deletes
stored notifications.

### People — `/users`

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| GET | `/me` | all | Own profile and preferences. Works for every signed-in role, including a platform account with no centre |
| PATCH | `/me` | all | Update name, appearance, preferences, username, password |
| GET | `/` | all | Directory — students see teachers only |
| POST | `/` | admin | Create teacher/student; returns a **one-time password** |
| GET | `/teachers` | admin, teacher | Teacher list |
| GET | `/students/:id` | assigned teacher, admin | Student profile + stats |
| PATCH | `/:id` | admin | Edit name, status or student level. Sending `role` returns 400 (not silently ignored); unknown fields are rejected |
| POST | `/:id/reset-password` | admin | New one-time password |
| GET | `/assignments` | admin | Teacher ↔ student links |
| POST | `/assignments` | admin | Connect teacher and student |
| DELETE | `/assignments/:id` | admin | Disconnect |
| GET | `/groups/all` | all (scoped) | Rosters |
| POST | `/groups` | admin | Create group |
| PATCH | `/groups/:id` | admin | Update roster/teachers |
| DELETE | `/groups/:id` | admin | Archive group |
| GET | `/tasks` | teacher, admin | Speaking tasks |
| POST | `/tasks` | teacher, admin | Create task for a group or students |
| GET | `/notifications` | all | Unread first; works without a tenant for platform accounts |

Centre admins can never create a `super_admin`; such a request is rejected with 400.

### Settings & analytics

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| GET | `/settings` | admin | Tenant config, feature flags, integration status |
| PATCH | `/settings` | admin | Update branding, footer, grading, retention |
| POST | `/settings/rotate-enrollment-code` | admin | Issue a new student code |
| GET | `/analytics/tenant` | admin | Centre aggregates |
| GET | `/analytics/teacher` | teacher | Queue, workload, distribution |
| GET | `/quotes` | any signed-in | Verified quotes with attribution |

### Platform — `/admin` (super_admin)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/overview` | Tenant and user counts, pending reviews, recent audit |
| GET | `/tenants` | All centres with enrolment codes |
| POST | `/tenants` | Onboard a centre; returns its enrolment code |
| PATCH | `/tenants/:id` | Suspend / reactivate / rename |
| POST | `/tenants/:id/admin` | Create the first centre admin; one-time password |
| GET | `/users` | Account metadata only — never transcripts |
| GET | `/audit` | Filterable action log |
| GET | `/health` | Uptime, DB latency, memory, counts, integration status |

The platform console is aggregate by design: it can suspend a centre but cannot open
a student's transcript or audio.

### Health — `/health`

Unauthenticated liveness probe:

```json
{ "status": "ok", "time": "2026-12-07T16:46:25.662Z", "version": "1.0.0" }
```

## Rate limits

| Scope | Budget |
| --- | --- |
| All `/api` traffic | 600 requests / minute / IP |
| Sign-in | 20 **failed** attempts / 10 min / IP |
| Sign-up | 20 **failed** attempts / hour / IP |
| Chat send | per-user send limit |

Successful sign-ins are not counted, so a shared office IP never locks itself out
while brute-force attempts still exhaust the budget. Set `DISABLE_RATE_LIMIT=1` for
automated test runs only.

## Pagination

List endpoints accept `?page=1&limit=20` and return:

```json
{ "items": [ … ], "pagination": { "page": 1, "limit": 20, "total": 42, "pages": 3 } }
```

`limit` is clamped server-side to protect the database. `page`, `limit` and their product are
coerced to finite, bounded integers, so `?page=1e999` returns page 1 rather than a null page.
