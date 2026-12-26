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
- [AI Usage Log](#ai-usage-log)

---

## Project Overview

KrikBuzz Live delivers a mobile-first live cricket experience backed by
PostgreSQL and native WebSockets. A built-in simulator drives an always-live
T20 demo match (India vs Australia) at one ball every 3 seconds, persisting
every delivery before broadcasting it so reconnecting clients can replay missed
balls in exact order.

AI features (ball-by-ball commentary, "Ask the match", chat moderation, and
innings summaries) are strictly grounded in stored match data and degrade
cleanly to deterministic fallbacks when no LLM API key is configured.

---

## Features & Status

| Feature | Category | Status |
| --- | --- | --- |
| Live scoreboard (runs, wickets, overs, CRR, chase math, match result) | Mandatory | Complete & tested |
| Ball-by-ball feed (grouped by over, extras, dismissals) | Mandatory | Complete & tested |
| WebSocket fan-out (<1s) with reconnect & missed-ball replay | Mandatory | Complete & tested (52 clients) |
| Over predictions, over locking, auto-settlement & leaderboard | Mandatory | Complete & tested |
| Moderated fan chat with rate limiting | Mandatory | Complete & tested |
| AI commentary & grounded "Ask the match" | Mandatory | Complete & tested |
| Always-live T20 simulator with DB lease & cycle recovery | Mandatory | Complete & tested |
| AI innings summary (exactly 3 highlights from real data) | Bonus | Complete & tested |
| Wicket push notifications (opt-in Notification API + toast) | Bonus | Complete & browser-verified |
| Offline PWA scorecard with "last updated" timestamp | Bonus | Complete & browser-verified |
| Voice-based "Ask the match" (Web Speech API) | Bonus | Complete & browser-verified |
| Redis pub/sub multi-instance fan-out | Future | Documented in `docs/scaling.md` |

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
  fan per over, locked at over start, auto-settled on over completion, with a
  live leaderboard.
- **Moderated Fan Chat:** Authenticated chat with per-fan rate limiting (5
  messages per 10 seconds) and two-layer AI + baseline abuse moderation.
- **AI Commentary & Ask the Match:** Asynchronous ball commentary that never
  blocks scoring, plus grounded Q&A that refuses questions outside stored match
  data.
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
   re-words verified data and falls back to deterministic output on any error
   or invalid shape.
4. **Scaling Path:** Stateless app replicas, PostgreSQL `LISTEN/NOTIFY` for
   cross-instance fan-out, and read replicas for scorecards/leaderboards. Redis
   pub/sub is documented as a future improvement rather than a current
   dependency.

### Project Structure

```text
KrikBuzz/
├── client/                     # React + Vite + Tailwind PWA
│   ├── public/                 # manifest.webmanifest, sw.js, PWA icons
│   └── src/
│       ├── components/         # Scoreboard, BallFeed, ChatPanel, AskPanel,
│       │                       #   PredictionsPanel, InningsSummary, WicketAlerts
│       ├── pages/              # HomePage, MatchPage, ScorecardPage, Auth pages
│       ├── hooks/              # useMatchSocket (live feed + reconnect replay)
│       ├── context/            # AuthContext (JWT session)
│       ├── services/           # api.js (fetch + offline cache), socket.js
│       └── lib/                # Formatting and scorecard derivation helpers
├── server/                     # Express 5 + ws + Prisma API
│   ├── prisma/                 # schema.prisma, migrations, seed.js
│   ├── scripts/                # Automated verification and WS load suites
│   └── src/
│       ├── config/             # Environment validation, Prisma singleton
│       ├── middleware/         # JWT auth, role guards, rate limiter, errors
│       ├── routes/             # /api/health, /api/auth, /api/matches
│       ├── controllers/        # HTTP request handlers
│       ├── validators/         # Zod request schemas
│       ├── services/           # scoring, ball, match, prediction, chat,
│       │                       #   ai, simulator, auth
│       └── ws/hub.js           # WebSocket rooms, replay, heartbeat, backpressure
└── docs/
    ├── architecture.md         # Mermaid diagrams and design deep-dives
    ├── scaling.md              # Scaling path to 100,000 concurrent fans
    └── test-report.md          # Full verification report and test results
```

For detailed diagrams, the full data model, trade-offs, and scaling analysis,
see [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/scaling.md](docs/scaling.md).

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

npx prisma migrate dev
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
| `LLM_MODEL` | `llama-3.1-8b-instant` | Model identifier for Groq requests |
| `LLM_TIMEOUT_MS` | `5000` | Timeout for LLM requests before falling back |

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
  order (`replayed: true`), followed by `{ "type": "caught_up", "matchId", "seq" }`.
- **Live Events:** Streams `{ "type": "ball", "seq", "ball" }`, plus `chat`,
  `innings_break`, `innings_summary`, and `match_result` events.

---

## Deployment

### Production Build

1. **Frontend:** Build the static PWA bundle from `client/`:
   ```powershell
   cd client
   npm run build
   ```
   Serve `client/dist/` behind a CDN or static host (HTTPS is required for full
   PWA installability, service workers, and browser notifications).

2. **Backend:** Run from `server/` with production environment variables:
   ```powershell
   cd server
   npx prisma migrate deploy
   npm run prisma:seed
   node src/index.js
   ```

### Production Checklist

- Set `NODE_ENV=production` and a strong, random `JWT_SECRET` (the server
  refuses to boot in production with the development secret).
- Point `CLIENT_ORIGIN` to the deployed frontend URL.
- Configure `DATABASE_URL` with a managed PostgreSQL instance.
- Terminate TLS at your reverse proxy / load balancer and enable WebSocket
  upgrade forwarding for `/ws`.
- Optional: set `LLM_PROVIDER=groq` and `LLM_API_KEY` to enable live Groq
  generation (otherwise deterministic fallbacks are used automatically).

---

## AI Usage Log

### AI in the Application

- **Ball Commentary:** Asynchronous generation per delivery (`ai.service.js`),
  strictly grounded in ball metadata (batsman, bowler, runs, extras, line,
  length, shot). Never blocks scoring; falls back to deterministic templates
  when `LLM_API_KEY` is unset or the provider times out.
- **Ask the Match:** Grounded Q&A (`POST /api/matches/:id/ask`) over live
  PostgreSQL scorecard and player stats. Refuses out-of-scope questions rather
  than guessing.
- **Innings Summaries:** Computes top scorer, best bowler, and biggest over
  from stored balls; Groq optionally polishes the text and is accepted only if
  it returns *exactly three* non-empty highlights.
- **Chat Moderation:** Deterministic baseline abuse filter followed by optional
  Groq moderation (`POST /api/matches/:id/chat`).

### AI-Assisted Development

- **Tools used:** Cursor AI coding assistant.
- **How it was used:** Scaffolding Express/React modules, writing Prisma
  migrations, implementing the scoring rules engine and WebSocket hub,
  authoring automated verification and load-test scripts (179 checks), and
  drafting architecture/scaling documentation.
- **Verification:** All generated code was verified against live PostgreSQL,
  end-to-end API/WS/resilience test suites, and browser testing (including
  offline emulation and live wicket alerts).

