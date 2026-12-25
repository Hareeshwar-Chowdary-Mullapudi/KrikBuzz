# Krikbuzz Live

A live cricket match centre: sequenced ball-by-ball feed, reconnect-safe WebSockets, predictions, fan chat, and grounded AI.

## Stack

- Client: React, Vite, Tailwind CSS, React Router
- Server: Node.js, Express, native WebSocket (`ws`)
- Database: PostgreSQL + Prisma
- AI: Groq, with a deterministic fallback that never blocks the live feed

## Setup

PostgreSQL for this workspace runs as a project-local cluster on port `55432` because the machine already had other Postgres services on `5432`.

```bash
cd server
copy .env.example .env   # Windows
# set GROQ_API_KEY if you have one
npm install
npx prisma db push
npm run db:seed
npm run dev
```

```bash
cd client
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

Demo accounts:

- Fan: `fan@krikbuzz.live` / `fan123`
- Admin: `admin@krikbuzz.live` / `admin123`

The demo match id is `demo`. The simulator bowls at least one ball every 3 seconds and loops forever.

## Required contract

- `GET /api/health`
- `POST /api/auth/signup`, `POST /api/auth/login`
- `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`
- WebSocket `/ws?matchId=<id>&since=<seq>`
- `POST /api/matches/:id/predictions`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat`
- `POST /api/matches/:id/ask`
- `POST /api/matches/:id/simulate` (admin)

## Tests

```bash
cd server
npm test
```

## Walkthrough answers

### How a reconnecting fan gets missed balls

Every delivery is stored with a monotonically increasing `seq`. The client keeps the last `seq` it applied. On reconnect it opens `/ws?matchId=demo&since=<lastSeq>`. The hub joins the room immediately, buffers live events, loads every stored ball with `seq > since` in order, sends those missed balls first, then flushes the buffer while dropping duplicates. REST `GET /balls?since=` is the same replay path if the socket is down.

### How the AI is stopped from inventing stats

Commentary is generated from that ball’s stored fields and the computed scoreboard only, and it runs after the ball is already persisted and broadcast. Ask the match builds a facts object from Postgres (score, cards, last balls). The model is instructed to use only those facts. Answers whose numbers do not appear in the facts are discarded and replaced with a template or a refusal. If Groq is down, the same facts drive the fallback.

### What breaks first at 100,000 fans

A single Node process can fan out a ball to thousands of sockets, but 100,000 concurrent fans will first exhaust one machine’s connection and memory budget, then the thundering-herd reconnect/replay reads against Postgres. Chat writes and leaderboard reads come next. The live ball path is already persist-then-broadcast; scale-out needs a WebSocket tier, Redis pub/sub (wired when `REDIS_URL` is set), cached scoreboard snapshots, and replay from the sequenced ball log rather than from process memory.

## Extras in this build

- Innings summary with 3 highlights when an innings ends
- Redis pub/sub hook for a second API instance
- PWA cache for the scoreboard shell
- Browser wicket notifications
- Voice input for Ask the match
