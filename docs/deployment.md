# Deployment

Speaking+ ships as **one service**: Express serves the built React bundle and the API
from the same origin. That single-origin shape is what the cookie and CSRF design
assumes, so keep the API and the SPA on one host.

## Requirements

| Component | Version |
| --- | --- |
| Node.js | 20 LTS or newer (developed on 24) |
| MongoDB | 7.x recommended; 6.0+ works |
| Disk | Audio storage, sized by `audioRetentionDays` |
| Network | One HTTPS origin for the app |

Optional: Deepgram for hosted streaming transcription, an S3-compatible bucket for
audio, Redis for shared rate-limit state across instances.

## Environment

Copy `.env.example` to `.env` and fill it in. Nothing in the example file is a real
secret.

```bash
cp .env.example .env
# Generate the two token secrets:
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

### Required in production

| Variable | Why |
| --- | --- |
| `NODE_ENV=production` | Enables secure cookies, CSP, strict CORS |
| `MONGODB_URI` | Database connection |
| `ACCESS_TOKEN_SECRET` | Signs access tokens; the app **exits** without it |
| `REFRESH_TOKEN_SECRET` | Hashes refresh tokens; the app **exits** without it |
| `APP_ORIGIN` | Public origin, used in CORS and cookies |

### Optional integrations — reported honestly when missing

| Variable | If unset |
| --- | --- |
| `SPEECH_PROVIDER` / `DEEPGRAM_API_KEY` | Streaming transcription is reported **not configured**; the UI offers browser recognition and labels it as such |
| `LANGUAGETOOL_ENDPOINT` | Defaults to the public LanguageTool API (no key required) |
| `LANGUAGETOOL_API_KEY` | Only needed for a paid LanguageTool plan |
| `LLM_API_KEY` + `LLM_BASE_URL` | Explanations come from the curated rule map instead of being refined by a model |
| `STORAGE_DRIVER=local` | Audio is written to `STORAGE_LOCAL_DIR` on the server disk |
| `STORAGE_DRIVER=s3` | Requires `S3_*`; without them the server refuses to pretend it works |
| `REDIS_URL` | Rate limits are per-process instead of shared |

Nothing here is simulated. `GET /admin/health` and the centre's settings page both
report integration state from the real configuration.

## Build and run

```bash
npm install
npm run build        # emits dist/ (the SPA)
npm run seed         # first run only: creates tenants, demo users, quotes
npm start            # NODE_ENV=production node server/src/index.js
```

`npm start` serves `dist/index.html` for every non-API route, so client-side routing
works on refresh. `/api`, `/socket.io` and `/ws` are handled before the SPA fallback.

### Health checks

```bash
curl -fsS https://your-host/api/v1/health
```

Point your platform's health check at that path. `GET /admin/health` (super admin)
adds database latency, memory, record counts and integration status.

### Graceful shutdown

`server/src/index.js` handles `SIGTERM`/`SIGINT`: it stops accepting connections,
closes Socket.IO and the Mongo client, then exits. Give the platform a 10-second
termination grace period.

## MongoDB

Local:

```bash
mongod --dbpath ./.data/mongo --bind_ip 127.0.0.1 --port 27017
```

Managed is recommended for production: MongoDB Atlas free tier is sufficient for
small centres. Use a connection string with TLS and a dedicated user whose role is
limited to the app database.

Create indexes once after the first deploy:

```bash
node -e "import('mongoose').then(async m => { await m.default.connect(process.env.MONGODB_URI); await Promise.all(Object.values(m.default.models).map(x => x.syncIndexes())); await m.default.disconnect(); })"
```

## Reverse proxy and TLS

Terminate TLS at the proxy (nginx, Caddy, or the platform's load balancer) and forward
to Node. Because `app.set('trust proxy', 1)` is set, the rate limiter reads the real
client IP from `X-Forwarded-For`.

Nginx sketch:

```nginx
server {
  listen 443 ssl http2;
  server_name speaking.example.org;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  # WebSockets: chat and the speech bridge
  location /socket.io/ { proxy_pass http://127.0.0.1:3000; proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
  location /ws/        { proxy_pass http://127.0.0.1:3000; proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
}
```

Set `APP_ORIGIN=https://speaking.example.org`. If you host the SPA and API on
different hosts, add the SPA origin to `TRUSTED_ORIGINS` — but note the cookie design
expects one origin, so same-origin is strongly preferred.

## Audio storage

* **Local** (default): files under `STORAGE_LOCAL_DIR` (`.data/audio`), written
  `0600`. Back this directory up with the database, or the transcript and grade survive
  but playback does not.
* **S3 / R2**: set `STORAGE_DRIVER=s3` plus `S3_ENDPOINT`, `S3_BUCKET`,
  `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Buckets stay private; audio is streamed
  through the API so authorization is always checked.

Retention (`settings.audioRetentionDays`) is enforced by a job that runs at boot and
every six hours. Deleted audio leaves `audio.available = false`; transcripts and grades
are unaffected. Set the value to `0` to avoid storing audio at all.

## Operations

| Task | How |
| --- | --- |
| Backup | `mongodump --uri="$MONGODB_URI" --out=backup-$(date +%F)` plus the audio directory |
| Restore | `mongorestore --uri="$MONGODB_URI" backup-YYYY-MM-DD` then restart |
| Re-seed demo data | `npm run seed` (idempotent; flags records `isDemo: true`) |
| Rotate token secrets | Change both secrets and restart — everyone is signed out |
| Suspend a centre | Platform console → Learning centres → Suspend |
| Check integrations | `/admin/health`, or the centre's Branding & settings page |

### Scaling notes

* The app is stateless apart from the database, so you can run several instances
  behind a load balancer — but set `REDIS_URL` first so rate limits are shared, and
  enable sticky sessions for Socket.IO (or use its Redis adapter).
* Audio retention and the interval timer run in-process; with several instances they
  are simply idempotent and harmless.

## Publishing from Freecode

If this project is in a Freecode workspace, open the workspace panel (top right),
choose **+ → Publish**, then **Publish site** for a first release or **Update site**
for an existing link. The returned URL is the only public address; the preview panel
link is private to the workspace owner and stops working when the workspace sleeps.

Worker-compatible hosting needs a durable database (this app expects MongoDB) and
persistent audio storage. If you publish to a Worker, point `MONGODB_URI` at Atlas and
`STORAGE_DRIVER` at S3/R2 rather than local disk, because Worker filesystems are
ephemeral.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `ECONNREFUSED 127.0.0.1:3010` in dev | The API process is not up yet; Vite starts first. Reload after a second, or check the API log |
| Everything 401 right after a deploy | Token secrets changed, or `APP_ORIGIN` mismatches the real host so cookies are rejected |
| 429 on sign-in | 20 failed attempts in 10 minutes from that IP, or 8 failures on that account (15-minute lock) |
| Audio playback 404 | Retention expired, or the audio directory was not restored from backup |
| Live transcription says "not configured" | `SPEECH_PROVIDER` is not `deepgram` or `DEEPGRAM_API_KEY` is missing — expected, not a bug |
