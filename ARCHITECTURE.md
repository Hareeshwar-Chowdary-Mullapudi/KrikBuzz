# KrikBuzz Live — Architecture

Real-time cricket match centre: a lease-owned simulator writes an always-live
demo match into PostgreSQL, a native WebSocket hub fans every delivery out in
under a second with ordered reconnect replay, and AI features (commentary, Ask
the match, chat moderation, innings summaries) operate strictly on verified
match data.

---

## 1. System Diagram

```mermaid
flowchart LR
    subgraph Client["Browser (React 19 + Vite + Tailwind, PWA)"]
        UI["Match centre UI"]
        SW["Service worker<br/>offline app shell"]
        CACHE["localStorage score cache<br/>+ last-updated badge"]
        MIC["Voice Ask<br/>SpeechRecognition"]
    end

    subgraph Server["Node.js + Express 5 (:4000)"]
        API["REST API<br/>auth, matches, predictions, chat, ask"]
        HUB["WebSocket hub<br/>rooms, replay, heartbeat, backpressure"]
        SIM["Match simulator<br/>1 ball per 3s, DB lease"]
        AI["AI service<br/>commentary, ask, moderation, summaries"]
        RL["Rate limiter<br/>login, signup, ask, chat"]
    end

    DB[("PostgreSQL<br/>Prisma ORM")]
    LLM[["Groq LLM<br/>optional - deterministic fallbacks"]]

    UI <-->|"HTTPS /api (JWT)"| API
    UI <-->|"WSS /ws?matchId&since"| HUB
    MIC --> UI
    SW --> CACHE
    API --> RL
    API --> DB
    SIM -->|"save ball transaction"| DB
    SIM -->|"broadcast after commit"| HUB
    SIM -->|"fire-and-forget"| AI
    AI --> DB
    AI -.->|"re-words verified facts only"| LLM
    HUB -->|"replay missed balls"| DB
```

**Core request paths:**

- **Live ball:** Simulator → `recordBall` transaction (ball + innings/over rows
  + monotonic `seq`) → `hub.broadcastBall` → room subscribers. Broadcasting
  only *after* the DB commit guarantees live and replayed streams never
  disagree.
- **AI commentary & summaries:** Triggered fire-and-forget from the simulator
  so LLM latency or outages never delay the 3-second delivery cadence.
- **Fan actions:** Predictions, chat, and Ask go through REST with JWT auth
  (where required), Zod validation, and per-IP/per-user rate limits.

---

## 2. Data Model

Defined in `server/prisma/schema.prisma` and managed with Prisma migrations:

```mermaid
erDiagram
    User ||--o{ Prediction : submits
    User ||--o{ ChatMessage : posts
    Team ||--o{ Player : has
    Team ||--o{ Match : teamA
    Team ||--o{ Match : teamB
    Match ||--o{ Innings : has
    Match ||--o{ Ball : records
    Match ||--o{ Prediction : receives
    Match ||--o{ ChatMessage : has
    Match ||--o| SimulatorState : tracks
    Innings ||--o{ Over : has
    Innings ||--o{ Ball : contains
    Over ||--o{ Ball : contains
    Ball ||--o| Commentary : has
    Player ||--o{ Ball : bats
    Player ||--o{ Ball : bowls
```

| Model | Key Fields & Constraints | Purpose |
| --- | --- | --- |
| `User` | `id`, `email` (unique), `password` (bcrypt hash), `name`, `role` (`FAN` \| `ADMIN`) | Authentication and server-enforced authorization |
| `Team` & `Player` | `shortName` (unique), `battingOrder`, `role` | Seeded 11-player squads for India and Australia |
| `Match` | `id`, `teamAId`, `teamBId`, `status` (`UPCOMING` \| `LIVE` \| `INNINGS_BREAK` \| `COMPLETED`), `result` | Match lifecycle and persisted final result text |
| `Innings` & `Over` | `number`, `battingTeamId`, `bowlingTeamId` | Strict innings separation and over grouping |
| `Ball` | `matchId`, `seq` (`@@unique([matchId, seq])`), `runs`, `extras`, `extraType`, `isLegal`, `isWicket`, `wicketKind`, `meta` | Ordered source of truth for scorecards, replay, and AI |
| `Commentary` | `ballId` (unique), `text`, `model` | Async AI commentary line attached to a ball |
| `Prediction` | `userId`, `matchId`, `cycle`, `inningsNumber`, `overNumber` (unique per fan/over in each demo cycle), `bucket`, `points` | Per-over run-bucket predictions and auto-settlement |
| `ChatMessage` | `matchId`, `userId`, `text`, `createdAt` | Moderated fan chat history |
| `SimulatorState` | `matchId` (unique), `ownerId`, `heartbeatAt`, `cycle`, `cycleStartSeq`, `target`, `status` | Lease-based single-simulator lock and restart recovery |

---

## 3. WebSocket Reconnection & Replay

Every ball has a strictly increasing `seq` per match (never reset across demo
cycles). The client stores the highest `seq` seen and passes it as `?since=` on
reconnect.

```mermaid
sequenceDiagram
    participant F as Fan client
    participant H as WS hub
    participant D as PostgreSQL

    F->>H: connect /ws?matchId=demo&since=0
    H->>D: cycleStartSeq + balls since cursor
    H->>F: replayed balls (in order) → caught_up → live balls
    Note over F: lastSeq = highest seq seen

    F--xH: network drops
    Note over H: 30s heartbeat misses 2 pongs → dead socket terminated

    F->>H: reconnect /ws?matchId=demo&since=lastSeq
    H->>D: balls with seq > lastSeq (current cycle)
    H->>F: missed balls in order → caught_up → live balls
    Note over F: replayed balls never trigger wicket toasts or wipe result view
```

- **Replay/live race safety:** A reconnecting client joins the room immediately
  while its DB replay runs; live balls arriving during replay are buffered per
  client and flushed with `seq` deduplication.
- **Slow-consumer guard:** If a stalled client's send buffer exceeds 1 MB
  (`WS_MAX_BUFFERED_BYTES`), the hub terminates only that socket (it can
  reconnect and replay) so one slow tab cannot hurt the room.

---

## 4. AI Hallucination Prevention

The LLM never invents match facts. Every AI response starts from PostgreSQL
queries; the model (when configured) only re-words verified facts and is
validated before being served.

```mermaid
flowchart TD
    Q["Fan question or innings end"] --> G["Query verified facts from PostgreSQL"]
    G -->|"no data yet"| H["Return honest no-data response"]
    G -->|"facts found"| K{"Groq key configured?"}
    K -->|"no"| F["Deterministic composer"]
    K -->|"yes"| P["Strict prompt: re-word ONLY these facts"]
    P --> V{"Output valid?"}
    V -->|"yes"| OUT["Serve and broadcast"]
    V -->|"no"| F
    F --> OUT
```

- **Ask the match:** Answers only from stored scorecard and player stats;
  a model answer containing a number that is not in that data is replaced with one
  built from the database. The check covers numbers, not which player they belong to.
- **Innings summaries:** Computed from real DB stats (top scorer, best bowler,
  biggest over). Groq output is accepted only if it returns *exactly three*
  strings that keep the same numbers and players; otherwise the deterministic lines are used.
- **Chat moderation:** Runs a deterministic baseline abuse filter first, then
  optional Groq classification (failing open only after the baseline filter).

---

## 5. Scaling to 100,000 Fans

This section is a plan: the current app runs as a single instance.

```mermaid
flowchart TD
    CDN["CDN - static PWA shell"] --> LB["Load balancer - sticky WS"]
    LB --> A1["Node replica 1"]
    LB --> A2["Node replica 2"]
    LB --> A3["Node replica N"]
    SIM["Single simulator - DB lease"] -->|"1 write per 3s"| PG[("PostgreSQL primary")]
    PG -->|"LISTEN/NOTIFY"| A1
    PG -->|"LISTEN/NOTIFY"| A2
    PG -->|"LISTEN/NOTIFY"| A3
    A1 -->|"scorecards & leaderboards"| RO[("Read replicas")]
    A2 -->|"scorecards & leaderboards"| RO
    A3 -->|"scorecards & leaderboards"| RO
```

- **Single writer:** The `SimulatorState` lease guarantees only one simulator
  writes balls (1 write / 3 s) even with many app replicas.
- **Fan-out:** ~1 KB JSON every 3 s across 100k clients is ~33 MB/s aggregate,
  spread across stateless Node replicas (~10–20k sockets per replica).
- **Pub/sub path:** PostgreSQL `LISTEN/NOTIFY` coordinates replicas first.
  **Redis pub/sub** is intentionally kept as a documented future improvement
  for when notification throughput outgrows PostgreSQL.

---

## 6. Trade-offs & Design Decisions

| Decision | Chosen Approach | Trade-off / Future Path |
| --- | --- | --- |
| **No Redis in current stack** | In-memory rate limits + single-node WS hub; Postgres `LISTEN/NOTIFY` documented as next step | Keeps setup simple (Node + Postgres only). Rate limits are per-instance until moved to Postgres/Redis. |
| **Save-before-broadcast** | Commit ball to PostgreSQL before `hub.broadcastBall` | Adds ~5–15 ms DB write latency (well within 1 s budget; measured 26 ms avg locally) in exchange for strict replay consistency. |
| **Derived scorecards** | Compute scorecards from `Ball` rows scoped to `cycleStartSeq` | Zero risk of drifted counters; at 100k scale, materialize per-innings summary rows or cache on read replicas. |
| **Deterministic AI fallbacks** | App works fully without an LLM API key; Groq only polishes verified facts | Slightly less varied prose without a key, but every feature keeps working during LLM outages. |
| **Browser Notifications vs Web Push** | Opt-in `Notification` API + in-app toast on live wickets | Works with zero push-server infrastructure, but requires an open tab. True Web Push (`push` events for closed tabs) is a documented future upgrade. |
| **In-app offline cache** | Service-worker app shell + timestamped `localStorage` cache (`__cachedAt`) | Simple, transparent staleness ("last updated …") with no IndexedDB complexity; full offline reload requires the production build (`vite build`). |
