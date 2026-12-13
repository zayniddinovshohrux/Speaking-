# Architecture

Speaking+ is a multi-tenant English speaking-practice and assessment platform built by
[XStudio](https://thexstudio.web.app). One deployment serves many learning centres
("tenants"). Every centre sees only its own people, transcripts, grades and chats.

```
Browser (React SPA)
   │  HTTPS, same origin, HttpOnly cookies
   ▼
Express API  ──►  MongoDB (all tenant-scoped collections carry tenantId)
   │  ├── Socket.IO  /socket.io      chat + live notifications
   │  ├── WebSocket  /ws/speech      streaming speech-to-text bridge
   │  ├── LanguageTool               grammar analysis
   │  ├── Deepgram (optional)        live transcription
   │  └── local disk or S3           audio storage
```

## Deployment shape

There is **one service**. In production Express serves the built Vite bundle from
`dist/` and handles `/api/v1`, `/socket.io` and `/ws/*` on the same origin. That is
why the auth cookies can be `SameSite=Lax` with no CORS juggling, and why the
front-end never needs an API base URL.

In development `scripts/dev.js` starts two processes:

| Process | Port | Purpose |
| --- | --- | --- |
| Express API | 3010 | `/api/v1`, Socket.IO, speech bridge |
| Vite dev server | 3000 (or `$PORT`) | SPA with hot reload, proxies `/api` and `/ws` to 3010 |

The browser always talks to the Vite port; the proxy forwards to the API. This keeps
cookie behaviour identical between development and production.

## Backend layout

```
server/src/
  index.js            HTTP + Socket.IO bootstrap, graceful shutdown
  app.js              Express app factory (used by tests too)
  config/env.js       zod-validated environment, feature flags
  config/db.js        Mongoose connection
  middleware/
    auth.js           authenticate, requireRole, requireTenant, tenantFilter
    rateLimit.js      failure-budgeted limiter
    error.js          ApiError shape, 404 + error handler
  models/             Tenant, User, ClassGroup, SpeakingSubmission, Review
  routes/             auth, speaking, submissions, chats, people, platform
  services/           access, grammar, speech, storage, submissions, retention, notify
  lib/                tokens, password, audit, http, logger
  docs/openapi.js     generated OpenAPI 3 document
```

`createApp()` returns the Express app without listening, so the vitest suite drives
it through `supertest` against a real in-memory MongoDB.

## Request lifecycle

1. **Identity.** `authenticate` reads the `sp_at` access cookie, verifies the JWT,
   loads the user, and rejects the token if `sessionEpoch` no longer matches
   (logout and password change both bump the epoch).
2. **Tenant binding.** `req.user.tenantId` and `req.tenant` come from the database,
   never from the request body or query string. A client cannot ask to act in
   another centre.
3. **Authorization.** `requireRole(...)` gates whole routers. Row-level rules live in
   `services/access.js` (`canViewSubmission`, `canGradeSubmission`,
   `canChatWith`, …) so the same predicate is used by every endpoint and by chat.
4. **Validation.** Every payload is parsed by a zod schema. Query filters are built
   field by field — raw request objects are never passed to Mongoose.
5. **Response.** Success returns plain JSON. Failures go through `ApiError` with a
   stable `code` (`unauthorized`, `forbidden`, `not_found`, `invalid_id`,
   `validation_failed`, `rate_limited`, …) plus a `requestId` for log correlation.

### Deliberately returning 404 instead of 403

Cross-tenant reads return **404**, not 403. The rule is: if you are not allowed to
know a record exists, the answer is identical to the record not existing. This is
what stops an attacker from using status codes to enumerate another centre's
submission IDs.

## Front-end layout

```
client/src/
  main.jsx            React root, router
  App.jsx             session bootstrap, role-aware shell and nav
  api.jsx             fetch wrapper, Session context, formatters
  components.jsx      Transcript, StatusPill, Modal, Toast, Empty, …
  styles.css          design tokens, light + dark themes
  pages/
    Auth.jsx          sign in / sign up
    Student.jsx       home, history, history detail, settings
    Speaking.jsx      recorder, transcript, grammar, submit
    Chats.jsx         conversation list + thread
    Teacher.jsx       overview, students, submissions, review, tasks, analytics
    Admin.jsx         centre overview, people, accounts, groups, branding
    Platform.jsx      XStudio console: tenants, users, audit, health
```

The session is fetched once at boot from `/auth/session`; that response carries the
user, their tenant (name, branding, footer, features, grading scale) and their
limits. Theme choice (`light` / `dark` / `system`) is a user preference stored in
the database and applied to `<html data-theme>`.

## Recording and transcription

```
MediaRecorder ──► webm/opus chunks ──► local disk or S3
                                         (retention window applied)
SpeechRecognition (browser)  ─┐
or Deepgram streaming via /ws/speech ─┴─► transcript segments (final + interim)
```

* **Deepgram** is used when `SPEECH_PROVIDER=deepgram` **and** `DEEPGRAM_API_KEY` is
  set. The key never reaches the browser: audio is relayed through the server-side
  WebSocket bridge at `/ws/speech`.
* **Browser recognition** is the fallback. It runs on the visitor's device, needs no
  key, and is explicitly labelled in the UI as browser recognition so nobody
  mistakes it for the hosted service.

The transcript is stored as an immutable `originalTranscript` plus optional
`segments` (timings, interim/final). Editing by the student is allowed only when the
centre enables it, and keeps the original. Grammar findings are **annotations with
offsets into the original text** — they never rewrite it.

## Grammar analysis

1. Text goes to LanguageTool (`LANGUAGETOOL_ENDPOINT`, public API by default).
2. Matches are mapped to character offsets in the original transcript.
3. A curated explanation map supplies student-friendly wording. If an LLM endpoint
   is configured it may refine explanations only — never the corrected text.
4. Findings are stored with `source: 'ai'`. Teacher corrections use
   `source: 'teacher'` and are displayed in a visually different style.
5. Every finding is validated: `text.slice(start, end) === original`, otherwise the
   write is refused.

If grammar detection is off for the centre or the student, analysis is skipped with
`grammarState: 'skipped'` and the API says so.

## Chat

Socket.IO rooms are named `tenant:<id>:conversation:<id>`. The server resolves the
conversation, checks both tenancy and participation, and only then joins the socket
to the room. Messages are text only — no attachments, no emoji picker. Sending is
rate limited and empty/whitespace messages are rejected.

## Background work

`services/retention.js` runs periodically inside the app process to delete audio
whose `audio.retentionUntil` has passed, per the centre's retention setting. Because
the workspace sleeps when idle, treat this as best-effort: in a long-lived
deployment it runs continuously; on a free sleeping host it resumes on wake.

## Where to go next

* [Database](database.md) — collections, indexes, invariants.
* [API](api.md) — every endpoint, its auth, and its failure modes.
* [Security](security.md) — threat model and the guarantees tests assert.
* [Deployment](deployment.md) — environment, build, operations.
