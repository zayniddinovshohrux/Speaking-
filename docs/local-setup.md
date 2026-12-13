# Run Speaking+ on your own laptop

This guide takes the project from the cloud workspace to a local demo, then explains
how the microphone behaves in each browser.

## 1. Get the files

Download the project as a ZIP from the workspace (the download button in the chat's
toolbar, or **Download source** in the workspace panel). Unzip it wherever you keep
projects, for example `~/Projects/speaking-plus`.

The ZIP contains the source, `.env.example`, the demo seed and these docs. It does
**not** contain `node_modules` or the database — both are recreated below.

## 2. Install

Requirements:

* **Node.js 20 or newer** — <https://nodejs.org> (LTS installer is fine)
* npm, which ships with Node

```bash
cd speaking-plus
npm install
```

You do **not** need to install MongoDB for a demo. If no database is listening on
`127.0.0.1:27017`, the seed and dev commands start an embedded development database
and keep its data in `~/.speaking-plus/local-db`. The first run downloads a MongoDB
binary once (a couple of minutes); later runs start instantly.

To use a MongoDB you already run, copy `.env.example` to `.env` and set `MONGODB_URI`.
A configured URI is always used exactly as given.

## 3. Create the demo data and start

```bash
npm run seed     # one centre, 10 accounts, chats, tasks, quotes
npm run dev      # web on http://localhost:3000, API on :3010
```

Open **<http://localhost:3000>**.

| Role | Username | Password |
| --- | --- | --- |
| Platform admin | `shohrux` | `Shohrux!2026` |
| Centre admin **and** teacher | `alisher` | `Alisher!2026` |
| Student 1–7 | `oquvchi1` … `oquvchi7` | `Student!2026` |

`npm run seed` wipes and recreates all demo records. Never run it against a database
that holds real centre data.

## 4. Test the microphone in each browser

Recording uses the browser's own `MediaRecorder` and `getUserMedia`. Live transcription
uses the browser speech engine, which is separate: some browsers record audio but cannot
produce live text, and the app deliberately keeps working when that happens (the audio
is saved and the learner can type or correct the words).

| Browser | Audio recording | Live text while speaking | Notes |
| --- | --- | --- | --- |
| Chrome (desktop) | Yes | Yes | Needs an internet connection: Chrome sends audio to Google's speech service. Best with a headset. |
| Edge (desktop) | Yes | Yes | Same engine as Chrome, also needs internet. |
| Safari (macOS 15+, iOS) | Yes | Usually | Uses Apple's dictation; enable **Dictation** in System Settings → Keyboard. iOS asks for microphone permission per site. |
| Firefox | Yes | No | No Web Speech API. The page shows "Recording audio only"; type the words after stopping. |
| Any browser on a phone over LAN | Blocked by the browser | Blocked | Microphone needs a secure context, see below. |

### The secure-context rule

Browsers only allow the microphone on:

* `http://localhost` (and `127.0.0.1`), or
* an `https://` address.

Opening the dev server from a phone at `http://192.168.x.x:3000` gives a page that loads
but cannot record — the microphone is blocked before speaking+ ever runs. To test on a
phone, publish the app (or use an HTTPS tunnel) and open the published URL. The Speaking
page shows a warning when it detects this case.

### What to try

1. Sign in as `oquvchi1`, open **Speaking+**, press the microphone and read a sentence.
2. Stop, play the recording back, then press **Check grammar**.
3. Press **Send to teacher**, sign in as `alisher` in another browser profile, and open
   **My teaching** — the submission is in the review queue with audio and transcript.
4. If live text is empty, the audio still recorded: type what you said and send. This is
   the same path a Firefox or Safari user takes.

## 5. Everyday commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Web + API with hot reload, development database if needed |
| `npm run seed` | Reset the demo centre and its 10 accounts |
| `npm test` | API integration + UI render tests, writes `test-results/junit.xml` |
| `npm run build` | Production build into `dist/` |
| `npm start` | Serve `dist/` and the API on one port (set `NODE_ENV=production`) |

Recorded audio is written to `.data/audio`. Deleting that folder removes recordings but
leaves the transcripts and grades intact.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `EADDRINUSE` on start | Port 3000 or 3010 is taken. Stop the other app, or run `PORT=3005 npm run dev`. |
| "The microphone only works on a secure address" | You opened a LAN IP. Use `localhost` or an HTTPS URL. |
| Recording works, no live text | Firefox, or an unsupported browser. Type the words; the audio is kept. |
| Chrome shows "network" or "not-allowed" | Live text needs internet; also check the microphone icon in the address bar. |
| Seed fails to reach the database | Another MongoDB is on port 27017 but unhealthy. Stop it, or set `MONGODB_URI` in `.env`. |
| Login says incorrect password | Run `npm run seed` again to restore the demo accounts. |
