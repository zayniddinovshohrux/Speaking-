# Speaking+ — final report

Date: 8 December 2026
Scope: full frontend and backend audit, design-system rebalance, trilingual interface,
demo data, and a local run path.

Everything below was executed in this workspace. Anything that cannot be checked without
a real browser or microphone is listed under **Unverified** rather than claimed as
working.

---

## 1. Status at a glance

| Area | Result | Evidence |
| --- | --- | --- |
| Vitest suite | **82 / 82 pass** | `npm test` → `test-results/junit.xml` |
| API integration tests | 45 pass | `test/api.test.js` |
| UI render + i18n tests | 37 pass | `test/ui-smoke.test.jsx`, `test/i18n.test.jsx` |
| Live API checks | **43 / 43 pass** | `node scripts/check-api.mjs` |
| Role × endpoint matrix | **146 requests, 0 problems** | `node scripts/audit-matrix.mjs` |
| Hostile ID / param fuzzing | **1100 requests, 0 server errors** | `node scripts/fuzz-ids.mjs` |
| Production build | **clean** | `npm run build` |
| Preview | **HTTP 200** on the cloud hostname | preview tool |
| Demo accounts | 10 / 10 log in | seeded, then exercised over HTTP |
| Browser UI, microphone, audio playback | **not verified here** | see §6 |

The API side is exercised end to end, including the complete "send to teacher" path.
Visual feel, microphone capture, live transcription and playback need a real browser;
`docs/local-setup.md` explains how to check them on your own machine.

---

## 2. Design system

The client brief asked for a calm, human interface where red means one thing. The
previous theme spent brand red on links, pills, charts, chat bubbles and errors at once.

* **Tokens** — brand `#EB0000`, near-black `#191919`, near-white `#F8F8F8`, Inter
  Variable, Lucide icons. Separate light and dark blocks, `color-scheme` set per theme.
* **70 / 20 / 10** — red is now limited to primary buttons and the active navigation
  item. Links inherit the text colour, pills and badges are neutral, chat bubbles are
  ink, sparklines are neutral grey, and the sidebar sign-out no longer turns red.
* **Errors** — a distinct warm-orange palette (`#c2410c`, soft `#fff1e7`) with a left
  border. Warnings are amber, teacher notes are blue. Red never means "something went
  wrong".
* **Sidebar active item** — solid `#EB0000` with `#F8F8F8` text, in both themes.
* **Student home hero** — the dark gradient block is scoped to dark mode only. Light
  mode is a light surface card, and the decorative red edge stripe was removed on
  request, so the hero no longer reads as a black slab.
* **Top bar** — theme toggle, notifications and the language picker sit on one row;
  the picker is a wide, right-aligned control. The learner's name was removed from the
  top bar and now appears only in the sidebar account block.
* **Chats** — copy trimmed to the page title and a "reconnecting" pill; empty states
  explain the next action in one sentence.
* **Both themes** are designed, including focus rings, correction marks and the
  authentication panel — not inverted.

## 3. Three languages

`client/src/i18n.jsx` holds complete Uzbek, Russian and English tables with a tiny
external store (`useSyncExternalStore`), so switching language re-renders every page
without a provider wrapper.

* Default is **Uzbek**; the choice persists in `localStorage['sp-lang']` and sets
  `document.documentElement.lang`.
* The picker is in the top bar, on the sign-in card, and as a section in Settings.
* Missing keys fall back to English, then to the key itself, so nothing renders blank.
* Every page is wired: navigation, auth, student home/history/detail/settings, the
  speaking page (recorder, live text, errors, discard dialog), chats, teacher, admin and
  platform screens, plus shared components (status pills, transcript popover, loading,
  modal).
* `test/i18n.test.jsx` asserts core keys resolve in all three languages and that
  placeholders are filled.

## 4. Speaking, microphone and sending

* The recorder keeps one source of truth for the recognition instance, restart timer and
  final text, so a browser restarting recognition on silence no longer loses words.
  `stop()` reads the latest interim text rather than stale React state.
* Capability detection covers: no `MediaRecorder`, no `getUserMedia`, permission denied,
  missing device, unsupported speech engine, network failure and blocked speech service.
  Each has its own message in all three languages.
* A non-secure context (opening the dev server on a LAN IP) is detected and explained,
  because browsers block the microphone there.
* An empty transcript opens the editor instead of blocking submission; the audio is
  still saved for the teacher.
* Students can listen back before sending through an authenticated, owner-only
  `GET /speaking/drafts/:id/audio`.
* **"Send to teacher" was verified over HTTP, not just rendered:** draft → PATCH →
  analyse → submit returns `201`, the student reads their own submission (`200`,
  `status: submitted`), the teacher's queue contains it, the teacher reads it (`200`),
  and another student gets `404`.

## 5. Demo data and permissions

`server/src/seed.js` is authoritative and idempotent: it wipes demo tenant data (and the
legacy second centre and its accounts) and recreates exactly one centre and ten accounts.

| Role | Name | Username | Password |
| --- | --- | --- | --- |
| Platform admin | Shohrux Zayniddinov | `shohrux` | `Shohrux!2026` |
| Centre admin **and** teacher | Alisher Oblokulov | `alisher` | `Alisher!2026` |
| Students | Oquvchi1 … Oquvchi7 | `oquvchi1` … `oquvchi7` | `Student!2026` |

Centre: **Harvard Learning Center**, enrollment code `HARVARD2026`.

Teaching is a capability, not a second role: `canTeach(user)` is true for a `teacher`
role or for a centre admin with `teaches: true`. Alisher therefore keeps every admin
right and also gets the review queue, grading, tasks, chats and teacher analytics.

| Capability | Student | Teacher | Centre admin | Platform admin |
| --- | --- | --- | --- | --- |
| Record, submit, read own work | Yes | — | — | — |
| Read own conversations | Yes | Yes | Yes (teaching pages) | — |
| Review queue, corrections, grades | — | Yes | Yes, as teacher | — |
| People, groups, accounts, branding | — | — | Yes | — |
| Centre analytics | — | Own students | Whole centre | — |
| Centres, platform users, audit, health | — | — | — | Yes |
| Read another centre's content | No | No | No | No (aggregate only) |

Seeded submissions carry transcripts, findings and grades but no audio, so the UI shows
`audio.available: false` for them. New recordings are real.

## 6. Unverified in this environment

* **Visual layout** — no browser binary is available, so spacing and colour were checked
  through the CSS, the build and DOM-level render tests, not by eye.
* **Microphone, live transcription, playback** — require a device and permission prompt.
  Test these locally in Chrome or Edge; Firefox records audio but has no live text, and
  Safari depends on system dictation. `docs/local-setup.md` has the full matrix.
* **Deepgram streaming** — not configured (no key). The app labels this honestly and
  falls back to browser recognition.
* **Email / SMS** — not configured; notifications are in-app only.

## 7. Changed files

| Area | Files |
| --- | --- |
| Design system | `client/src/styles.css` |
| Language layer | `client/src/i18n.jsx`, `client/src/LanguageSwitcher.jsx` |
| Shell and navigation | `client/src/App.jsx` |
| Pages | `client/src/pages/Auth.jsx`, `Chats.jsx`, `Student.jsx`, `Speaking.jsx`, `Teacher.jsx`, `Admin.jsx`, `Platform.jsx` |
| Shared components | `client/src/components.jsx` |
| Backend | `server/src/seed.js`, `server/src/services/access.js`, `server/src/routes/speaking.js`, `server/src/models/User.js` |
| Local run | `scripts/dev.js`, `scripts/seed.js`, `scripts/local-db.js` |
| Audits | `scripts/check-api.mjs`, `scripts/audit-matrix.mjs`, `scripts/fuzz-ids.mjs` |
| Tests | `test/api.test.js`, `test/ui-smoke.test.jsx`, `test/i18n.test.jsx` |
| Docs | `README.md`, `docs/local-setup.md`, `docs/security.md`, this report |

## 8. Suggested demo path

1. Sign in as `oquvchi1` — show the home page, switch UZ → RU → EN, then dark mode.
2. Open **Speaking+**, record 15 seconds, show the live text and the listen-back player.
3. Press **Check grammar**, tap a marked phrase, then **Send to teacher**.
4. Sign in as `alisher` — the submission is the first item in **My teaching**.
   Open it, play the audio, add a correction, grade it.
5. Back as `oquvchi1` — the grade, feedback and corrections are on the history detail.
6. Open **Chats** to show the message thread; as `alisher`, show **Students**,
   **Groups** and **Centre analytics**.
7. Sign in as `shohrux` — platform totals, the audit log and health. Point out that the
   platform view cannot open a transcript.

Reset the demo with `npm run seed`; it is safe to run before every demo.

## 9. Getting it onto your laptop

See [Local setup](local-setup.md). Short version: download the project ZIP, unzip,
`npm install`, `npm run seed`, `npm run dev`, open `http://localhost:3000`. MongoDB is
not required for a demo — the dev commands start an embedded database when none is
running — and the microphone works on `localhost` without HTTPS.
