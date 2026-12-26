# KrikBuzz Live

A real-time cricket match centre with AI — featuring live ball-by-ball updates,
over predictions, moderated fan chat, grounded AI commentary and Q&A, and an
always-live demo match simulator.

## Table of Contents

- [Project Overview](#project-overview)
- [Features & Status](#features--status)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Setup Instructions](#setup-instructions)
- [Environment Variables](#environment-variables)
- [API Documentation](#api-documentation)
- [Testing](#testing)
- [Deployment](#deployment)
- [Known Limitations](#known-limitations)
- [AI Usage Log](#ai-usage-log)

---

## Project Overview

KrikBuzz Live delivers a mobile-first live cricket experience backed by
PostgreSQL and native WebSockets. A built-in simulator drives an always-live
T20 demo match (India vs Australia) at one ball every 3 seconds during play, persisting
every delivery before broadcasting it so reconnecting clients can replay missed
balls in exact order.

AI features (ball-by-ball commentary, "Ask the match", chat moderation, and
innings summaries) are strictly grounded in stored match data and degrade
cleanly to deterministic fallbacks when no LLM API key is configured.

---

## Features & Status

Last tested on 26 December 2026; see [Testing](#testing) for how and with what
results.

| Feature | Category | Status |
| --- | --- | --- |
| Auth: signup, login, JWT, bcrypt, fan and admin roles | Mandatory | Tested |
| Live scoreboard and ball-by-ball feed | Mandatory | Tested, checked in browser |
| Cricket scoring from stored deliveries | Mandatory | Tested |
| Always-live simulator with restart recovery | Mandatory | Tested; pauses between innings and matches ([limitations](#known-limitations)) |
| WebSocket delivery, reconnect and missed-ball replay | Mandatory | Tested with 50 clients |
| Over predictions and leaderboard | Mandatory | Tested, checked in browser |
| Fan chat with rate limit and moderation | Mandatory | Tested; Groq moderation tested with stubbed replies only |
| AI commentary and "Ask the match" | Mandatory | Tested with Groq off and stubbed; one live Ask answer checked |
| Innings summary with three highlights | Bonus | Tested with Groq off and stubbed |
| Simulated match centre (filters, tables, results) | Bonus | Data tested |
| Wicket notifications | Bonus | Built; not retested in this round |
| Offline PWA scorecard | Bonus | Built; not retested in this round |
| Voice questions and spoken answers | Bonus | Built; not retested, needs a real microphone |
| Redis pub/sub for several server instances | Future | Not built |

### Core Modules

- **Live Scoreboard:** Real-time runs, wickets, legal-ball overs, current run
  rate, chase calculations (target, runs required, balls remaining, required
  run rate), and completed-match results.
- **Ball-by-Ball Feed:** Ordered delivery stream grouped by over with extras
  (wides, no-balls, byes, leg-byes) and dismissal details.
- **Real-Time WebSocket Hub:** Sub-second fan-out with per-match rooms,
  heartbeat monitoring, slow-consumer protection, and ordered missed-ball
  replay on reconnect (`?since=<seq>`).
- **Predictions & Leaderboard:** Per-over run-bucket predictions, one entry per
  fan per over in each demo cycle, locked at over start, auto-settled on over
  completion (10 points exact, 3 adjacent), with a live leaderboard that adds up
  all cycles.
- **Moderated Fan Chat:** Authenticated chat with per-fan rate limiting (5
  messages per 10 seconds). A word filter always runs, then Groq when configured;
  blocked messages get a 422 and are neither stored nor broadcast.
- **Match Centre:** Live, Upcoming and Completed tabs with season, format,
  tournament and text filters, recent results and points tables. Apart from
  matches served by the API (such as `demo`), every match is **simulated** in
  the client (`client/src/data/catalogue.js`) and labelled as such. Check with
  `node scripts/verify-catalogue.js` in `client/`.
- **AI Commentary & Ask the Match:** Asynchronous ball commentary that never
  blocks scoring, plus Q&A from stored match data. Model answers containing a
  number that is not in that data are replaced with one built from the database.
- **Always-Live Match Simulator:** Realistic T20 lifecycle (10 wickets / 20
  overs, innings break, chase, result persistence, automatic new cycle) with
  database-lease ownership to prevent duplicate simulators.

### Additional Features

- **AI Innings Summaries:** Generates exactly three highlights (top scorer,
  best bowler, biggest over) from stored match data whenever an innings ends.
- **Wicket Push Notifications:** Opt-in browser notifications and in-app toasts
  triggered on live wickets only (never on replayed history).
- **Offline PWA Scorecard:** Installable web app with a service-worker shell
  and timestamped local cache that clearly displays when offline scores were
  last updated.
- **Voice Ask the Match:** Browser speech-to-text question input with spoken
  answers via the Web Speech API.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite, Tailwind CSS v4, React Router |
| Backend | Node.js, Express 5, native WebSockets (`ws`) |
| Database | PostgreSQL, Prisma ORM |
| Auth & Validation | JWT (Bearer), bcrypt, Zod |
| AI (Optional) | Groq API with deterministic fallbacks |

---

## Architecture

### High-Level Flow

1. **Simulator → Database → WebSocket Hub:** Each ball is written in a
   PostgreSQL transaction with a monotonically increasing per-match `seq`, then
   broadcast to room subscribers. Saving before broadcasting guarantees live
   and replayed streams never disagree.
2. **Reconnection & Replay:** Clients track the highest `seq` received and
   reconnect with `/ws?matchId=<id>&since=<seq>`. Live balls arriving during
   replay are buffered per client and flushed with `seq` deduplication.
3. **AI Grounding:** Facts are computed from PostgreSQL first; the LLM only
   re-words verified data and falls back to deterministic output on any error,
   invalid shape or number that is not in the data.
4. **Scaling Path (not built):** Stateless app replicas, PostgreSQL `LISTEN/NOTIFY` for
   cross-instance fan-out, and read replicas for scorecards/leaderboards. Redis
   pub/sub is documented as a future improvement rather than a current
   dependency.

### Project Structure

```text
KrikBuzz/
├── client/                     # React + Vite + Tailwind PWA
│   ├── public/                 # manifest.webmanifest, sw.js, PWA icons
│   ├── scripts/                # verify-catalogue.js
│   ├── vercel.json             # Serves index.html for every route
│   └── src/
│       ├── components/         # Scoreboard, BallFeed, ChatPanel, AskPanel,
│       │                       #   PredictionsPanel, InningsSummary, WicketAlerts
│       ├── pages/              # HomePage, MatchPage, ScorecardPage, Auth pages
│       ├── hooks/              # useMatchSocket (live feed + reconnect replay)
│       ├── context/            # AuthContext (JWT session)
│       ├── services/           # api.js (fetch + offline cache), socket.js
│       ├── data/               # Simulated match catalogue
│       └── lib/                # Formatting and scorecard derivation helpers
├── server/                     # Express 5 + ws + Prisma API
│   ├── prisma/                 # schema.prisma, migrations, seed.js
│   ├── scripts/                # Automated verification and WS load suites
│   └── src/
│       ├── config/             # Environment validation, Prisma singleton
│       ├── middleware/         # JWT auth, role guards, rate limiter, errors
│       ├── routes/             # /api/health, /api/auth, /api/matches
│       ├── controllers/        # HTTP request handlers
│       ├── validation/         # Zod request schemas
│       ├── services/           # scoring, ball, match, prediction, chat,
│       │                       #   ai, simulator, auth
│       └── ws/hub.js           # WebSocket rooms, replay, heartbeat, backpressure
└── ARCHITECTURE.md             # Diagrams, data model, trade-offs, scaling
```

For detailed diagrams, the full data model, trade-offs, and scaling analysis,
see [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Setup Instructions

### Prerequisites

- Node.js 20+
- PostgreSQL running locally

### 1. Backend Setup

```powershell
cd server
npm install
copy .env.example .env
# Edit server/.env and set DATABASE_URL for your PostgreSQL instance

npx prisma migrate deploy
npm run prisma:seed
npm run dev
```

The API and WebSocket server start on `http://localhost:4000` and automatically
launch the demo match simulator.

**Seeded admin account:** `admin@krikbuzz.local` / `admin123`

### 2. Frontend Setup

In a second terminal:

```powershell
cd client
npm install
npm run dev
```

The frontend runs on `http://localhost:5173` and proxies `/api` and `/ws` to
the backend.

---

## Environment Variables

Configure these in `server/.env` (see `server/.env.example`):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP and WebSocket server port |
| `NODE_ENV` | `development` | Runtime environment (`production` enforces strong `JWT_SECRET`) |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin for the frontend |
| `DATABASE_URL` | *(required)* | PostgreSQL connection string |
| `JWT_SECRET` | *(required in prod)* | Secret used to sign and verify JWTs |
| `JWT_EXPIRES_IN` | `7d` | JWT token lifetime |
| `SIMULATOR_ENABLED` | `true` | Enables the always-live demo match simulator |
| `SIMULATOR_INTERVAL_MS` | `3000` | Milliseconds between simulated deliveries |
| `DEMO_MATCH_ID` | `demo` | Match ID driven by the simulator |
| `WS_HEARTBEAT_MS` | `30000` | WebSocket ping interval in milliseconds |
| `WS_MAX_BUFFERED_BYTES` | `1048576` | Per-socket backpressure limit before dropping slow clients |
| `LLM_PROVIDER` | *(unset)* | Optional LLM provider (`groq`); unset uses deterministic fallbacks |
| `LLM_API_KEY` | *(unset)* | API key for the configured LLM provider |
| `LLM_MODEL` | `qwen/qwen3.8-27b` | Model identifier for Groq requests |
| `LLM_TIMEOUT_MS` | `5000` | Timeout for LLM requests before falling back |
| `LLM_COMMENTARY_DAILY_LIMIT` | `40` | Groq requests per day for commentary, leaving the rest for moderation and Ask; `0` = no limit |

The client reads two variables at build time (see `client/.env.example`). Leave
them unset locally to use the Vite proxy:

| Variable | Example |
| --- | --- |
| `VITE_API_URL` | `https://<your-backend>.onrender.com/api` |
| `VITE_WS_URL` | `wss://<your-backend>.onrender.com/ws` |

---

## API Documentation

### Authentication

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | Public | Register a `FAN` account (`{ email, password, name }`) |
| `POST` | `/api/auth/login` | Public | Authenticate and receive `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | Return the currently authenticated user |

### Matches & Scoring

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check (`{ "status": "ok" }`) |
| `GET` | `/api/matches` | Public | List matches with current-innings scorecards |
| `GET` | `/api/matches/:id` | Public | Match details, current scorecard, and chase target |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Ordered balls after `seq` (polling/replay fallback) |
| `GET` | `/api/matches/:id/scorecard?innings=<1\|2>` | Public | Full batting and bowling cards for an innings |
| `POST` | `/api/matches/:id/simulate` | Admin | Record a delivery manually (admin role required) |

### Predictions, Chat & AI

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/matches/:id/predictions` | Bearer | Submit a run-bucket prediction for an upcoming over |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked prediction points for the match |
| `GET` | `/api/matches/:id/chat` | Public | Recent fan chat messages |
| `POST` | `/api/matches/:id/chat` | Bearer | Post a moderated chat message (rate-limited) |
| `POST` | `/api/matches/:id/ask` | Public | Grounded Q&A against stored match data (`{ question }`) |
| `GET` | `/api/matches/:id/innings-summary?innings=<1\|2>` | Public | AI innings summary with exactly three highlights |

### WebSocket Protocol

- **Endpoint:** `WS /ws?matchId=<id>&since=<seq>`
- **Replay:** Sends all missed balls in the current cycle in ascending `seq`
  order (`replayed: true`), followed by
  `{ "type": "caught_up", "matchId", "seq", "cycleStartSeq" }`.
- **Live Events:** Streams `{ "type": "ball", "seq", "ball" }`, plus `chat`,
  `commentary`, `over_settled`, `innings_break`, `innings_summary`, and
  `match_result` events.

---

## Testing

The suites create and delete data, so use a **local** test database. The suites
that write to the database directly refuse to start when `DATABASE_URL` is not
local.

```powershell
cd server
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/krikbuzz_test?schema=public"
npx prisma migrate deploy
npm run prisma:seed
npm test
```

`npm test` starts the API on port 4000 (which must be free) with Groq turned off
and the simulator at 3 seconds, runs every suite, and prints a summary. It takes
about two minutes. For a longer load test, set `$env:LOAD_MS = "240000"` first.

### Results (26 December 2026)

Run on one Windows machine with Node 24 and a local PostgreSQL 18:

| Suite | Covers | Checks |
| --- | --- | --- |
| `test-api.ps1` | Health, signup, login, roles, validation | 27 passed |
| `verify-db.js` | Schema, constraints, cascades | 23 passed |
| `verify-scoring.js` | Extras, wickets, overs, strike, stored score = calculated score | 27 passed |
| `verify-simulator.js` | Innings, target, result, new cycle, duplicate instances | 22 passed |
| `verify-pred-chat.js` | Predictions, locking, points, chat, rate limit | 21 passed |
| `verify-ai.js` | Commentary, Ask, summaries without Groq | 17 passed |
| `verify-innings.js` | Innings kept separate | 12 passed |
| `verify-commentary.js` | Commentary grounding and repeats, Groq stubbed | 19 passed |
| `verify-resilience.js` | Slow clients, database outage, AI outage | 13 passed |
| `verify-regressions.js` | Prediction cycles, chat over WebSocket, dropped clients, AI number checks, restarts during breaks | 36 passed |
| `load-ws.js` | 50 clients, see below | 14 passed |
| `verify-catalogue.js` | Simulated match catalogue, filters and demo card | 34 passed |
| **Total** | | **261 passed** |

**50-client WebSocket test** (4 minutes, plus one replaying and one stalled
client):

| Measure | Target | Result |
| --- | --- | --- |
| Ball delivery, saved to received | under 1 second | 27 ms average, 84 ms maximum over 3,330 deliveries |
| Interval between balls during play | 3 seconds | 3,008 ms average |
| 10 clients cut off for 7 seconds | recover every missed ball | all 10, in order, no duplicates |
| Received balls compared with PostgreSQL | no gaps | no gaps |

Server and clients ran on the same machine, so these times do not include
internet latency. A separate 4-minute run with 3-over innings, which crossed two
match restarts, also passed (44 ms maximum).

**Checked in a browser:** signup, live scoreboard, prediction and its points,
chat, a blocked message, Ask, and reconnecting after a server restart.

**Not tested:** live Groq moderation, refusals and summaries (the key's daily
quota was used up), the load test against the deployed server, and the three
bonus features marked "not retested" above.

---

## Deployment

The app runs as a static frontend on Vercel, a Node service on Render and a
PostgreSQL database on Supabase. Deploy the backend first.

### 1. Database (Supabase)

Create a project and copy its connection string for `DATABASE_URL`. Migrations
need a direct or session-mode connection, not the transaction pooler.

### 2. Backend (Render web service)

| Setting | Value |
| --- | --- |
| Root directory | `server` |
| Build command | `npm install && npx prisma generate && npx prisma migrate deploy` |
| Start command | `npm start` |
| Health check path | `/api/health` |

Set `NODE_ENV=production`, `DATABASE_URL`, a long random `JWT_SECRET` (the
server refuses to start without one) and `CLIENT_ORIGIN` (the Vercel URL). For
Groq, also set `LLM_PROVIDER=groq`, `LLM_API_KEY` and `LLM_MODEL`.

Run `npm run prisma:seed` once against the new database to create the teams, the
demo match and the admin account.

**Updating an existing deployment:** the `20261226120000_prediction_cycle`
migration must run before the new server starts. With the build command above
this happens on deploy; otherwise run `npx prisma migrate deploy` first.

### 3. Frontend (Vercel)

Set the root directory to `client`, choose the Vite preset, and set
`VITE_API_URL` and `VITE_WS_URL`. They are read at build time, so redeploy after
changing them. `client/vercel.json` makes direct links such as `/matches/demo`
work.

### 4. Check it

- `https://<your-backend>.onrender.com/api/health` returns `{"status":"ok"}`.
- The demo match page shows **Live** and a new ball about every 3 seconds.
- Refreshing `/matches/demo` does not return a 404.

---

## Known Limitations

- **Breaks in play:** no balls are bowled for about 10 seconds between innings and
  30 seconds between matches, so "a ball every 3 seconds" holds only during play.
- **Free hosting sleeps:** on Render's free plan an idle backend stops, and the
  simulator with it. The first visit then takes several seconds, and play
  continues from where it stopped.
- **Groq quota:** the free key used here allows 100 requests a day. When it runs
  out, commentary, Ask and summaries use stored data, but chat is checked only by
  the word filter, so abuse without a listed word gets through.
- **AI checks cover numbers, not meaning:** an Ask answer cannot contain a number
  that is missing from the match data, but it could attach a real number to the
  wrong player.
- **Predictions:** the API accepts any over that has not started, not only the next
  one. An over cut short by the end of an innings is never settled. A prediction
  sent at the exact moment an over starts can slip past the lock.
- **Database failure mid-ball:** if the database fails after a ball is saved but
  before the simulator's position is, that ball is not broadcast live (clients get
  it when they reconnect) and its position in the over is bowled again.
- **Admin balls on `demo`:** a ball added by hand takes a place in the current over
  without moving the simulator on, so that over can have an extra delivery.
- **One server instance:** WebSocket rooms and rate limits are kept in memory.
- **Default admin password:** `admin@krikbuzz.local` / `admin123` is public in this
  README. Change it in any real deployment.
- **Simulated matches:** apart from `demo`, the matches, tables and results in the
  match centre are generated in the browser and labelled as simulated.
- **Notifications** need the page to be open; there is no server push.

---

## AI Usage Log

### AI in the Application

- **Ball Commentary:** Asynchronous generation per delivery (`ai.service.js`),
  strictly grounded in ball metadata (batsman, bowler, runs, extras, line,
  length, movement, shot). Each model line is checked against that metadata and
  recent lines; unsupported or repeated ones are replaced with a line composed
  from the stored facts (`commentary.js`). The same composer is used when
  `LLM_API_KEY` is unset, rate-limited or timing out. Never blocks scoring.
  Check with `node scripts/verify-commentary.js` in `server/` (no DB needed).
- **Ask the Match:** Grounded Q&A (`POST /api/matches/:id/ask`) over live
  PostgreSQL scorecard and player stats. Answers with a number that is not in that
  data are discarded.
- **Innings Summaries:** Computes top scorer, best bowler, and biggest over
  from stored balls; Groq optionally polishes the text and is accepted only if
  it returns *exactly three* highlights with the same numbers and players.
- **Chat Moderation:** Deterministic baseline abuse filter followed by optional
  Groq moderation (`POST /api/matches/:id/chat`).

### AI-Assisted Development

- **Tools used:** Cursor AI coding assistant.
- **How it was used:** Scaffolding Express/React modules, writing Prisma
  migrations, implementing the scoring rules engine and WebSocket hub,
  authoring automated verification and load-test scripts, and drafting
  documentation.
- **Verification:** Automated suites against a local PostgreSQL database, plus
  browser checks. See [Testing](#testing) for results and what was not tested.

