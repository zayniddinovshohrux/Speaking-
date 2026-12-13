# Project notes

Speaking+ — multi-tenant EdTech speaking-practice platform by XStudio.

## How to run

* `npm run dev` — `scripts/dev.js` starts the API on **3010** and Vite on `$PORT`
  (3000). The browser must talk to the Vite port; it proxies `/api`, `/socket.io`
  and `/ws` to 3010. Do not point curl at 3010 by habit — use the proxy so cookie
  behaviour matches production.
* `npm run build` — Vite builds `dist/`.
* `npm start` — production: Express serves `dist/` and the API on one origin.
* `npm run seed` — idempotent; flags demo records `isDemo: true`.
* `npm test` — vitest, 45 API + 32 UI render tests, writes `test-results/junit.xml`.
* `node scripts/check-api.mjs` — 39 live HTTP checks; needs the dev server running.

## Environment quirks of this workspace

* MongoDB is **not** in the project (storage budget). The binary lives at
  `~/.cache/freecode-deps/mongodb-linux-x86_64-debian12-7.0.14/bin/mongod`, data in
  `~/.cache/freecode-deps/mongo-data`. Start it with `--fork` if it is not running.
* Tests reuse that binary through `MONGOMS_SYSTEM_BINARY` in `vitest.config.mjs`;
  `mongodb-memory-server` would otherwise try to download its own.
* `bun add` fails: `/home/ubuntu/.bun/install/cache` is root-owned. Use
  `npm install` for new dependencies, then refresh `bun.lock` with
  `BUN_INSTALL_CACHE_DIR=... bun install --lockfile-only`. Keep `bun.lock` as the
  committed lockfile; `package-lock.json` is not kept.
* No Playwright browser binary exists and installing one is not allowed here, so
  browser-based visual checks cannot run. Verify with HTTP checks, the build, and
  page-module fetches instead, and say plainly that visuals are unverified.
* Restart the preview after backend edits: a stale API process on 3010 previously
  served old code and produced misleading test failures.

## Decisions worth remembering

* **Single service, one origin.** Cookies (`SameSite=Lax`) and the absence of CORS
  juggling depend on it. Splitting the SPA onto another host would need a CSRF token.
* **No global `mongoose.set('sanitizeFilter')`.** It neutralises the app's own
  `$in`/`$lte` operators and broke the retention job and student summary. Injection
  safety comes from zod validation plus building every query field by field.
* **`tenantFilter(req, extra)`** nests extras under `$and`, so a caller cannot override
  `tenantId`. `req.tenantId` always comes from the DB user record.
* **Cross-tenant reads return 404, not 403**, so status codes cannot be used to probe
  for the existence of another centre's records.
* **`sessionEpoch`** exists because JWTs are stateless. Logout and password change
  bump it, and `authenticate` compares it, so a signed-out access token dies
  immediately. The field is `select: false` — queries that need it must use
  `.select('+sessionEpoch')`.
* **Rate limiting budgets failures, not successes** (`skipSuccessfulRequests` on
  login/signup). Otherwise a shared office IP — or the test suite — locks itself out.
  There is also a per-account lockout after 8 failures.
* **`originalTranscript` is immutable.** Grammar findings are offsets into it and are
  rejected unless `text.slice(start, end) === original`. Never "fix" the transcript.
* **Averages come from the `grades` collection**, never a cached counter, and only
  graded submissions count.
* **Unconfigured services say so.** `SPEECH_PROVIDER`/`DEEPGRAM_API_KEY` unset means
  the UI reports browser recognition or "not configured" — never a simulated provider.
* **Tenant footer URL is nullable**; the UI omits the link rather than inventing one.
  The XStudio link (`https://thexstudio.web.app`) is a constant in the UI, not tenant
  data, so it cannot be overwritten.
* **Design tokens in `client/src/styles.css`.** Both themes are written out, including
  transcript highlight and correction colours. New components should use the tokens,
  not literal colours.

## Local run (no MongoDB install)

* `scripts/local-db.js` is used by `scripts/dev.js` and `scripts/seed.js`. If nothing is
  listening on the configured Mongo host/port, it starts `mongodb-memory-server` on the
  same port with a persistent dbPath at `~/.speaking-plus/local-db` (override with
  `SPEAKING_DB_DIR`). The data directory lives outside the project on purpose: it is
  hundreds of megabytes and must never enter a ZIP, commit or workspace backup.
* A configured `MONGODB_URI` that is reachable is always used as-is.
* `npm run seed` runs the seed in a child process so the embedded database can shut down
  and the command can exit 0.

## Hosting (Render)

* `render.yaml` is the blueprint: one Node web service, `npm ci --include=dev && npm run build`,
  `npm start`, health check `/api/v1/health`. `--include=dev` is required because
  `NODE_ENV=production` is set during the build and Vite is a devDependency.
* MongoDB is external (Atlas). `scripts/local-db.js` only falls back to the embedded
  database when the URI points at localhost, so a hosted deploy fails loudly instead of
  starting a throwaway database.
* Auth cookies set `secure` from the request (`res.req.secure`, `x-forwarded-proto`,
  `APP_ORIGIN`), not from `NODE_ENV`, so the same build works on http://localhost and
  https:// hosts.
* CORS allows same-origin requests automatically and keeps `TRUSTED_ORIGINS` for the rest.
* Uploaded audio is on the local disk: ephemeral on Render. Use a mounted disk or S3 for
  anything beyond a demo. See `docs/render.md`.

## Gotchas

* `scripts/check-api.mjs` creates drafts, submissions and chat messages. Run
  `npm run seed` afterwards to restore the exact demo counts. `audit-matrix` also
  renames a tenant if its settings assertion regresses — it now only asserts a student
  is refused, so it no longer mutates demo data.
* Seeded submissions have no audio, so `audio.available` is false for demo rows.
  That is expected, not a bug.
