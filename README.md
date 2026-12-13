# Speaking+

An English speaking-practice and assessment platform for learning centres. Students
record themselves, see an honest transcript of what they said, tap grammar marks to
understand their mistakes, and receive a teacher's evaluation. Teachers review, correct
and grade. Each centre manages its own people, branding and grading scale.

Built with React + Vite, Express, Socket.IO and MongoDB. The interface ships in
Uzbek, Russian and English; Uzbek is the default and the choice is remembered per
browser.

> **Tenant isolation.** Every record is scoped to its learning centre: no cross-centre
> reads, chats or ID lookups. Isolation is enforced on the server and asserted by
> automated tests, not merely hidden in the UI.

## Quick start

```bash
npm install
cp .env.example .env          # optional for a demo: the defaults work as-is

npm run seed                  # demo centre, 10 accounts, chats, tasks, quotes
npm run dev                   # Vite on :3000, API on :3010, proxied
```

Open `http://localhost:3000`.

**No MongoDB installed?** That is fine. `npm run seed` and `npm run dev` check for a
MongoDB on `127.0.0.1:27017`; if none is running they start an embedded development
database automatically and keep its data in `~/.speaking-plus/local-db`. The first run
downloads the MongoDB binary once. To use your own MongoDB instead, set `MONGODB_URI`
in `.env` — it is used exactly as given.

`.env` is optional for a local demo: the checked-in defaults provide development-only
token secrets. Set real secrets before anything is exposed to other people.

In production:

```bash
npm run build
npm start                     # Express serves dist/ and the API on one origin
```

For a hosted demo, [docs/render.md](docs/render.md) walks through Render + MongoDB Atlas.
The repo contains a `render.yaml` blueprint, so the service can be created from the
repository without hand-configuring the build.

While developing, `npm start` also boots the embedded database when no MongoDB is
reachable on localhost, so a self-contained demo needs no external services.

## Demo accounts

Created by `npm run seed`. Every seeded record is flagged `isDemo: true`.

| Role | Name | Username | Password |
| --- | --- | --- | --- |
| Platform admin | Shohrux Zayniddinov | `shohrux` | `Shohrux!2026` |
| Centre admin **and** teacher | Alisher Oblokulov | `alisher` | `Alisher!2026` |
| Student | Oquvchi1 | `oquvchi1` | `Student!2026` |
| Student | Oquvchi2 | `oquvchi2` | `Student!2026` |
| Student | Oquvchi3 | `oquvchi3` | `Student!2026` |
| Student | Oquvchi4 | `oquvchi4` | `Student!2026` |
| Student | Oquvchi5 | `oquvchi5` | `Student!2026` |
| Student | Oquvchi6 | `oquvchi6` | `Student!2026` |
| Student | Oquvchi7 | `oquvchi7` | `Student!2026` |

Ten accounts total, one learning centre. `npm run seed` wipes and recreates all demo
records, so the counts above are exact after every run. Alisher holds `center_admin`
with `teaches: true`: he keeps full admin rights and also gets the review queue,
grading, tasks and chat as the centre's only teacher.

Change every password before exposing the app to real users.

Seeded audio is not included, so seeded submissions show `audio.available: false` — the
transcript, findings and grade are real, the recording is not.

## What it does

**Students** — record with a live waveform and timer, get a transcript, see grammar
marks with tap-to-explain, submit for review, follow history and progress, chat with
their teacher, and switch between light and dark themes.

**Teachers** — review queue, transcript with audio playback, add corrections on
selected words, grade against the centre's scale with optional rubric, return for
revision, manage students and tasks, see their own analytics.

**Centre admins** — people and accounts with one-time passwords, teacher–student
connections, groups, enrollment code rotation, centre-wide submissions, branding,
footer, grading scale, retention, feature switches, and aggregate analytics.

**Platform admins** — onboard and suspend centres, create the first centre admin, read
the audit log, and monitor health. The console is deliberately aggregate: it can manage
a centre but cannot open a student's transcript or audio.

## Design

A quiet, human practice room rather than a dashboard. Inter throughout, Lucide icons,
near-white `#F8F8F8` and near-black `#191919` surfaces, and one brand red `#EB0000`
reserved for the few decisions that matter: primary buttons and the active navigation
item. Links, pills, chart bars and chat bubbles stay neutral, and errors use their own
warm orange so red never means two different things. Both light and dark themes are
designed separately, not inverted.

## Transcript integrity

The original recognised speech is preserved and never silently rewritten.

* `originalTranscript` is frozen at submit.
* Grammar findings are **annotations with character offsets**; the server refuses any
  finding whose span does not exactly match the text.
* Automated findings (`source: 'ai'`) and teacher corrections (`source: 'teacher'`) are
  stored separately and rendered with different styles.
* Only the error span is highlighted, never the whole sentence.

## Grades

Grades are structured database records (`score`, `scaleMin`, `scaleMax`, `feedback`,
`rubric`, `gradedAt`), not free text. Only graded submissions count toward a student's
average; work waiting for review never lowers a score.

## Integrations — real state, never simulated

| Capability | Status here | How to enable |
| --- | --- | --- |
| Live streaming speech-to-text | **Not configured** — no Deepgram key | Set `SPEECH_PROVIDER=deepgram` and `DEEPGRAM_API_KEY` |
| Browser speech recognition | Working (on-device, labelled as browser recognition) | No key needed |
| Grammar checking | Working via LanguageTool | Optional `LANGUAGETOOL_API_KEY` for a paid plan |
| Grammar explanations | Curated rule map | Optional `LLM_*` to refine wording |
| Audio storage | Working locally | `STORAGE_DRIVER=s3` + `S3_*` for object storage |
| Email / SMS | **Not configured** | No provider wired; notifications are in-app only |

Unconfigured integrations are labelled as such in the admin settings and system health
screens. Nothing fakes a working feature.

## Testing

```bash
npm test        # 45 API integration tests + 37 UI/i18n render tests
```

The suite writes `test-results/junit.xml`. It covers authentication, centre isolation,
role boundaries, privilege escalation, grading rules, transcript integrity, chat
authorization, duplicate-submit protection, settings, every role's shell rendering and
the three language tables.

Live checks against a running server (the dev server must be up):

```bash
node scripts/check-api.mjs       # 43 security, role and flow checks
node scripts/audit-matrix.mjs    # every endpoint x every role
node scripts/fuzz-ids.mjs        # 1100 hostile ids/params: no 5xx allowed
```

`audit-matrix` and `fuzz-ids` send a lot of traffic, so point them at an instance with
`DISABLE_RATE_LIMIT=1` (for example `PORT=3001 DISABLE_RATE_LIMIT=1 node server/src/index.js`).

Latest results: **81/81 vitest**, **43/43 HTTP checks**, **1100/1100 fuzz requests**, production build clean.

## Documentation

| Document | Contents |
| --- | --- |
| [Architecture](docs/architecture.md) | Process shape, request lifecycle, recording and grammar pipelines |
| [Database](docs/database.md) | Collections, fields, indexes, invariants, data lifecycle |
| [API](docs/api.md) | Every endpoint, roles, error codes, rate limits |
| [Security](docs/security.md) | Threat model, controls, what tests assert, known gaps |
| [Deployment](docs/deployment.md) | Environment, build, TLS, backups, troubleshooting |
| [Local setup](docs/local-setup.md) | Run it on your own laptop, and test the microphone in each browser |
| [Render deployment](docs/render.md) | One-service deploy with MongoDB Atlas, seeding, disks and S3 |
| [User guide](docs/user-guide.md) | Task-oriented guide for all four roles |
| [Final audit report](docs/final-report.md) | Fixes, tests and evidence, unverified items, limitations, launch steps |

The OpenAPI document is served at `/api/v1/openapi.json`.

## Feature checklist

### Accounts and access
- [x] Username + password sign-in, no social providers
- [x] Sign-up requires first name, last name, username, password, confirmation, appearance
- [x] Sign-up is tenant-scoped by enrollment code and only ever creates students
- [x] Four roles: student, teacher, centre admin, super admin
- [x] Server-side authorization on every protected route
- [x] Argon2id hashing, HttpOnly cookies, rotating refresh tokens
- [x] Logout and password change invalidate live sessions
- [x] Account suspension, admin password reset with one-time password

### Speaking and transcripts
- [x] In-browser recording with waveform, timer and length limits
- [x] Draft autosave and idempotent submit (`clientRef`)
- [x] Duplicate submission blocked (409)
- [x] Streaming transcription bridge (server-side; key never in the browser)
- [x] Browser recognition fallback, explicitly labelled
- [x] Original transcript preserved and never rewritten
- [x] Grammar findings as offset annotations with validated spans
- [x] Tap-to-explain explanations
- [x] Teacher corrections visually distinct from automated findings
- [x] Optional student transcript typing when a centre allows it

### Review and grading
- [x] Review queue with status filters
- [x] Audio playback for the teacher while reviewing
- [x] Select-to-correct on the transcript
- [x] Structured grade records with scale, feedback and optional rubric
- [x] Averages computed from graded speakings only
- [x] Return for revision
- [x] Student notified when graded

### Chat
- [x] Real-time text chat over Socket.IO
- [x] Tenant- and participant-authorized rooms
- [x] Text only — no attachments, no emoji feature
- [x] Empty and oversized messages rejected

### Centres
- [x] Full tenant isolation with 404 for invisible records
- [x] Groups, rosters, teacher–student assignments
- [x] Speaking tasks with due dates
- [x] Branding, footer URL (nullable, never invented), grading scale, retention
- [x] Feature switches per centre and per student
- [x] Aggregate analytics for teachers and admins
- [x] Verified motivational quotes with attribution

### Platform
- [x] Tenant onboarding with generated enrollment code
- [x] Suspend / reactivate centre
- [x] Create the first centre admin
- [x] Audit log
- [x] System health with true integration status

### Quality
- [x] Light and dark themes fully designed
- [x] Accessible labels, focus rings, keyboard-reachable controls
- [x] 77 automated tests (45 API + 32 UI render), JUnit report
- [x] 39-check live HTTP suite
- [x] OpenAPI document
- [x] Architecture, database, API, security, deployment and user docs
- [x] `.env.example` documenting every variable
- [x] Seed script with demo data across both tenants and all roles

## Known limitations

1. **Deepgram streaming is not configured here.** Without `DEEPGRAM_API_KEY`, live
   transcription falls back to browser recognition; the UI says so. The server-side
   bridge is implemented and ready.
2. **No email or SMS provider.** Notifications are in-app only; password and account
   emails are not sent.
3. **Visual layout is unverified by me.** No browser binary exists in this environment,
   so screenshots and true visual review could not be performed. The app serves, the
   build compiles, and every page module loads — but please look at it yourself.
4. **Recording, upload and playback are untested end-to-end** for the same reason.
   The API paths behind them are covered by tests with text submissions.
5. **Rate limiting is in-process**, so multiple server instances each get their own
   budget until `REDIS_URL` is set.
6. **No MFA or per-device session list** (username + password is a brief requirement).
7. **Retention and cleanup run inside the app process.** On a host that sleeps when
   idle, cleanup resumes on wake rather than running continuously.
8. **No migration framework.** Schema changes that need backfill use one-off scripts.
9. **No independent security review or penetration test.**
10. **Seeded submissions have no audio**, so playback shows unavailable for demo rows.

## Project layout

```
client/src/        React SPA — pages, components, design tokens
server/src/        Express app, models, routes, services
test/              vitest integration suite
scripts/           dev launcher, live HTTP check, utilities
docs/              architecture, database, API, security, deployment, user guide
```

## Licence and credit

Built by [XStudio](https://thexstudio.web.app). Centre-specific branding is
configurable; the XStudio credit link is fixed and must not be replaced with an
invented URL.
