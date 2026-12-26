/**
 * Resilience verification — the failure modes that must never corrupt or
 * interrupt live scoring:
 *
 *  A. Slow consumer: a WebSocket client that stops reading is terminated
 *     once its send buffer crosses the guard threshold; the rest of the
 *     room keeps receiving every ball.
 *  B. Database failure: if the DB starts failing mid-match, simulator
 *     ticks log and skip — no crash, no phantom broadcasts, no corrupt
 *     state — and scoring resumes when the DB recovers.
 *  C. AI provider failure: with an invalid Groq key / unreachable
 *     provider, commentary, moderation and Ask all degrade to the
 *     deterministic fallbacks instead of failing.
 *
 * (Duplicate-simulator prevention is covered by verify-simulator.js.)
 * Run with: node scripts/verify-resilience.js
 */
require('./local-db-only');
process.env.WS_MAX_BUFFERED_BYTES = '1024'; // tiny guard threshold for test A
process.env.LLM_PROVIDER = 'groq'; // + invalid key -> every call fails (test C)
process.env.LLM_API_KEY = 'invalid-key-for-resilience-test';
process.env.LLM_TIMEOUT_MS = '3000';

const http = require('http');
const WebSocket = require('ws');
const prisma = require('../src/config/prisma');
const { createHub } = require('../src/ws/hub');
const { createSimulator } = require('../src/services/simulator.service');
const aiService = require('../src/services/ai.service');

const MATCH_ID = 'resilience-test';
let passed = 0;

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`ok    ${label}`);
    passed += 1;
  } else {
    console.error(`FAIL  ${label}  ${detail}`);
    process.exitCode = 1;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- A. Slow-consumer guard -------------------------------------------------
async function testSlowConsumer() {
  console.log('\n-- A. Slow consumer is dropped, room unaffected --');
  const hub = createHub();
  const server = http.createServer();
  hub.attach(server);
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;

  const url = `ws://localhost:${port}/ws?matchId=demo&since=999999999`; // no replay, only the balls sent below;
  const healthy = new WebSocket(url);
  const stalled = new WebSocket(url);
  const healthyBalls = [];
  let stalledClosed = false;
  healthy.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    // Only our synthetic broadcasts count — the room also replays real
    // demo-match history on join.
    if (msg.type === 'ball' && msg.ball?.id?.startsWith('fake-')) healthyBalls.push(msg.seq);
  });
  stalled.on('close', () => { stalledClosed = true; });
  // Listen on both before waiting: the second may open during the first wait.
  await Promise.all([healthy, stalled].map((ws) => new Promise((r) => ws.on('open', r))));
  stalled._socket.pause(); // never reads — buffers grow server-side

  // Wait for both clients to finish replay (join the live fan-out), then
  // blast balls. Payloads are padded (~4KB each): the kernel TCP buffer
  // would otherwise absorb the whole blast and ws.bufferedAmount — the
  // metric the guard watches — would never climb.
  await wait(500);
  const pad = 'x'.repeat(4096);
  const fakeBall = (seq) => ({
    id: `fake-${seq}`, seq, runs: 4, extras: 0, isLegal: true,
    batsman: 'Test Batter', bowler: 'Test Bowler', createdAt: new Date(),
    meta: { note: pad },
  });
  // Keep blasting until the guard trips — the kernel send buffer absorbs a
  // variable amount before ws.bufferedAmount climbs, so the exact ball
  // count at which it fires is OS-dependent (~2MB covers any autotuning).
  let sent = 0;
  for (let s = 1; s <= 500 && !stalledClosed; s += 1) {
    hub.broadcastBall('demo', fakeBall(s));
    sent = s;
    await wait(10);
  }
  // terminate() is server-side: a paused client can't observe the teardown
  // until it reads again (the FIN sits in its kernel buffer). Resume — a
  // real stalled client coming back would do exactly this — then the close
  // must surface immediately.
  stalled._socket.resume();
  for (let i = 0; i < 40 && !stalledClosed; i += 1) await wait(50);

  check('slow consumer terminated by the buffer guard', stalledClosed,
    `still connected after ${sent} padded broadcasts`);
  check('healthy client received every broadcast ball', healthyBalls.length === sent,
    `got ${healthyBalls.length}/${sent}`);

  healthy.close();
  if (stalled.readyState === WebSocket.OPEN) stalled.terminate();
  // Don't await server.close(): it waits on lingering half-dead sockets.
  await Promise.race([new Promise((r) => server.close(r)), wait(1000)]);
}

// --- B. Simulator survives a transient DB outage -----------------------------
async function testDbFailure() {
  console.log('\n-- B. Simulator ticks survive a transient DB outage --');
  const india = await prisma.team.findUnique({ where: { shortName: 'IND' } });
  const australia = await prisma.team.findUnique({ where: { shortName: 'AUS' } });
  await prisma.match.create({
    data: { id: MATCH_ID, teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
  });

  const hub = {
    balls: 0,
    broadcastBall() { this.balls += 1; },
    broadcastEvent() {},
    broadcastChat() {},
  };
  const sim = createSimulator({
    matchId: MATCH_ID, intervalMs: 30, inningsBreakMs: 100, cycleBreakMs: 100, staleMs: 1000,
  });
  await sim.start(hub);
  await wait(400); // a few balls recorded
  check('simulator recording balls before the outage', hub.balls >= 1, `${hub.balls}`);

  // Inject a transient DB outage: every write transaction fails for a
  // window, exactly like a dropped database connection. Ticks must log
  // and skip — never crash, never broadcast an unsaved ball.
  const realTransaction = prisma.$transaction.bind(prisma);
  prisma.$transaction = () => Promise.reject(new Error('injected DB outage'));
  await wait(100); // let any in-flight (legitimately saved) tick finish
  const baseline = hub.balls;
  await wait(400); // many ticks against the failing DB
  const ballsDuringOutage = hub.balls;
  prisma.$transaction = realTransaction;

  check('simulator loop still alive after the outage (no crash)', sim.running === true);
  check('zero phantom broadcasts while the DB was down', ballsDuringOutage === baseline,
    `${ballsDuringOutage - baseline} broadcasts`);

  // Recovery: the very next ticks must record (and broadcast) again.
  const resumeStart = Date.now();
  let resumed = false;
  while (Date.now() - resumeStart < 5000) {
    if (hub.balls >= baseline + 2) { resumed = true; break; }
    await wait(100);
  }
  check('scoring resumes automatically once the DB recovers', resumed);

  const allBalls = await prisma.ball.findMany({
    where: { matchId: MATCH_ID }, orderBy: { seq: 'asc' }, select: { seq: true },
  });
  const contiguous = allBalls.every((b, i) => b.seq === i + 1);
  check('no gaps or duplicates in stored seqs across the outage', contiguous,
    `${allBalls.length} balls, max seq ${allBalls[allBalls.length - 1]?.seq}`);
  check('every stored ball was broadcast exactly once', hub.balls === allBalls.length,
    `${hub.balls} broadcasts vs ${allBalls.length} stored`);

  await sim.stop();
  await prisma.simulatorState.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: MATCH_ID } });
}

// --- C. AI provider failure → deterministic fallbacks ------------------------
async function testAiFailure() {
  console.log('\n-- C. AI provider down -> fallbacks keep features alive --');
  const moderation = await aiService.moderateChat('What a cover drive!');
  check('moderation fails open after baseline filter', moderation.allowed === true);
  const abuse = await aiService.moderateChat('I hate you, kill yourself');
  check('baseline moderation still blocks abuse with provider down', abuse.allowed === false);

  const ball = {
    seq: 7, bowler: 'J. Bumrah', batsman: 'T. Head', runs: 6, extras: 0,
    extraType: null, isWicket: false, wicketKind: null,
    meta: { line: 'on leg stump', length: 'full', shot: 'swept over square leg' },
  };
  const line = await aiService.commentateBall(ball, { innings: 1, score: '40/1', overs: '5.7' });
  check('commentary falls back to a deterministic line', typeof line === 'string' && line.length > 10,
    `"${line}"`);
  check('fallback commentary uses only meta attributes', /swept over square leg|on leg stump/.test(line));

  const answer = await aiService.askMatch('demo', 'What is the score?');
  check('Ask still answers from stored data with provider down', typeof answer === 'string' && answer.length > 5,
    `"${answer}"`);
}

async function main() {
  await testSlowConsumer();
  await testDbFailure();
  await testAiFailure();
  console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((err) => {
    console.error('Resilience verification crashed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
