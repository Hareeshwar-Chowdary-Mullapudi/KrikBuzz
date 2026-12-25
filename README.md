# KrikBuzz Live 🏏

A real-time cricket match centre with AI — live scores, ball-by-ball feed,
predictions, fan chat and an "Ask the match" assistant, driven by an
always-live demo match simulator.

## Tech stack

| Layer     | Tech |
| --------- | ---- |
| Frontend  | React 19, Vite, Tailwind CSS v4, react-router-dom |
| Backend   | Node.js, Express 5, native WebSockets (`ws`) |
| Database  | PostgreSQL + Prisma ORM |
| Auth      | JWT (Bearer) + bcrypt, server-enforced FAN/ADMIN roles |

## Project structure

```
KrikBuzz/
├── client/                      # React + Vite + Tailwind
│   └── src/
│       ├── components/          # Scoreboard, BallFeed, ChatPanel, Layout, StatusState
│       ├── pages/               # HomePage, MatchPage, LoginPage, SignupPage, NotFoundPage
│       ├── context/             # AuthContext (JWT session)
│       ├── hooks/               # useMatchSocket (live feed w/ reconnect replay)
│       ├── services/            # api.js (fetch wrapper), socket.js (WS client)
│       └── lib/                 # formatting / scorecard helpers
└── server/
    ├── prisma/
    │   ├── schema.prisma        # full relational data model
    │   ├── migrations/          # Prisma migrations
    │   └── seed.js              # teams, players, demo match, admin
    ├── scripts/
    │   └── verify-db.js         # end-to-end DB verification (23 checks)
    └── src/
        ├── index.js             # entry: HTTP server + WS hub + simulator
        ├── app.js               # Express app
        ├── config/              # env, Prisma singleton
        ├── middleware/          # auth (JWT, roles), error handler
        ├── routes/              # /api/health, /api/auth, /api/matches
        ├── controllers/         # request handlers
        ├── services/            # business logic (auth, match, ball, prediction,
        │                        #   chat, ai, simulator)
        └── ws/hub.js            # per-match rooms, seq replay, fan-out
```

## Data model

`User` (FAN/ADMIN) · `Team` → `Player` · `Match` → `Innings` → `Over` → `Ball`
(per-match `seq`, unique `[matchId, seq]`) · `Prediction` (unique per fan per
over) · `ChatMessage` · `Commentary` (one AI line per ball) ·
`SimulatorState` (persists simulator position across restarts).

## API contract

| Endpoint | Description |
| -------- | ----------- |
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` · `POST /api/auth/login` | `{ email, password, name? }` → `{ token, user }` |
| `GET /api/matches` | list with live scorecards |
| `GET /api/matches/:id` | match + scorecard |
| `GET /api/matches/:id/balls?since=<seq>` | every ball after `seq` (polling/replay) |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }` (auth) |
| `GET /api/matches/:id/leaderboard` | prediction points ranking |
| `POST /api/matches/:id/chat` · `GET /api/matches/:id/chat` | fan chat (auth to post) |
| `POST /api/matches/:id/ask` | `{ question }` → `{ answer }` |
| `POST /api/matches/:id/simulate` | inject a ball (admin only) |
| `WS /ws?matchId=<id>&since=<seq>` | replays missed balls in order, then live `{ type: "ball", seq, ball }` |

## Getting started

Prerequisites: Node.js 20+, PostgreSQL running locally.

```powershell
# 1. Backend
cd server
npm install
# edit .env — set DATABASE_URL credentials for your PostgreSQL
npx prisma migrate dev      # create schema
npm run prisma:seed         # teams, players, demo match, admin
npm run dev                 # http://localhost:4000 (+ simulator)

# 2. Frontend (new terminal)
cd client
npm install
npm run dev                 # http://localhost:5173 (proxies /api and /ws)
```

Seeded admin: `admin@krikbuzz.local` / `admin123`.

## Verify

```powershell
cd server
node scripts/verify-db.js   # 23 checks: relations, constraints, scorecard,
                            # predictions, leaderboard, chat, cascades
```

## Roadmap

- [x] M1 auth + roles (JWT, bcrypt, Zod validation, server-enforced roles)
- [x] M2 scoring engine: all extras, legal-ball overs, player stats, sequenced storage
- [x] M3 WS fan-out with ordered replay on reconnect (foundations)
- [ ] M4 predictions UI + auto-settlement, M5 AI chat moderation, M6 LLM commentary & Ask
- [ ] G1 Redis pub/sub multi-instance WS, G2 AI innings summary
- [ ] Bonus: wicket push notifications, offline PWA scorecard, voice Ask
