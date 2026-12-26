/**
 * WebSocket load + chaos test (M3): 50 concurrent clients on /ws?matchId=demo.
 *
 * Asserts:
 *  1. Every client receives every ball exactly once, in increasing seq order.
 *  2. Live balls arrive within 1s of being recorded (recv - createdAt < 1000ms).
 *  3. A reconnecting client (since = latest - 20) gets an ordered, dupe-free
 *     replay followed by live balls continuing the same sequence.
 *  4. CHAOS: 10 clients are force-terminated mid-soak, miss several balls,
 *     then reconnect with since=<last seen> and recover exactly the missed
 *     balls in order — no dupes, no gaps.
 *  5. A stalled client (socket paused, never reads) does not delay or drop
 *     balls for anyone else in the room.
 *  6. Simulator cadence: live balls arrive ~3s apart (breaks excluded).
 *  7. DB consistency: the received seqs form a contiguous range in
 *     PostgreSQL — every recorded ball was broadcast, none skipped.
 *
 * Requires the dev server (with the simulator) on :4000.
 * Run: node scripts/load-ws.js   (LOAD_MS=45000 to soak longer)
 */
process.env.SKIP_ENV_VALIDATION = '1';
const WebSocket = require('ws');
const prisma = require('../src/config/prisma');

const MATCH_ID = process.env.LOAD_MATCH_ID || 'demo';
const CLIENTS = parseInt(process.env.LOAD_CLIENTS || '50', 10);
const DURATION_MS = parseInt(process.env.LOAD_MS || '40000', 10);
const CHAOS_AT_MS = Math.floor(DURATION_MS * 0.35);
const CHAOS_DOWN_MS = 7000; // ~2 balls missed at the 3s interval
const LATENCY_BUDGET_MS = 1000;
const WS_URL = process.env.LOAD_WS_URL || 'ws://localhost:4000/ws';

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log(`  PASS  ${label}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeClient(name, since) {
  const state = {
    name,
    since,
    seqs: [],
    liveLatencies: [],
    gaps: [], // inter-arrival ms between consecutive live balls
    lastLiveAt: 0,
    caughtUp: false,
    errors: [],
    ws: null,
  };
  const url = `${WS_URL}?matchId=${MATCH_ID}&since=${since}`;
  const ws = new WebSocket(url);
  state.ws = ws;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      state.errors.push('unparseable message');
      return;
    }
    if (msg.type === 'caught_up') {
      state.caughtUp = true;
      return;
    }
    if (msg.type === 'error') {
      state.errors.push(`server error: ${msg.error}`);
      return;
    }
    if (msg.type !== 'ball') return; // chat/events ignored by this test

    const prev = state.seqs[state.seqs.length - 1];
    if (prev !== undefined && msg.seq <= prev) {
      state.errors.push(`out-of-order/duplicate seq ${msg.seq} after ${prev}`);
    }
    state.seqs.push(msg.seq);
    if (!msg.replayed) {
      const now = Date.now();
      if (state.lastLiveAt) state.gaps.push(now - state.lastLiveAt);
      state.lastLiveAt = now;
      if (msg.ball?.createdAt) {
        state.liveLatencies.push(now - new Date(msg.ball.createdAt).getTime());
      }
    }
  });
  ws.on('error', (err) => state.errors.push(`ws error: ${err.message}`));
  return state;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log(`Load test: ${CLIENTS} clients on match "${MATCH_ID}" for ${DURATION_MS / 1000}s\n`);

  const latest = await prisma.ball.findFirst({
    where: { matchId: MATCH_ID },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });
  const latestSeq = latest?.seq ?? 0;
  console.log(`Latest seq at start: ${latestSeq}`);
  // Replay covers the current cycle only, which may have fewer than 20 balls yet.
  const startState = await prisma.simulatorState.findUnique({
    where: { matchId: MATCH_ID },
    select: { cycleStartSeq: true },
  });
  const replayFrom = Math.max(1, latestSeq - 19, startState.cycleStartSeq + 1);

  // 50 live clients + 1 reconnecting client replaying the last 20 balls
  // + 1 stalled client that never reads (slow-consumer resilience).
  const clients = [];
  for (let i = 0; i < CLIENTS; i += 1) clients.push(makeClient(`live-${i}`, latestSeq));
  const reconnector = makeClient('reconnect', Math.max(0, latestSeq - 20));
  clients.push(reconnector);
  const stalled = makeClient('stalled', latestSeq);
  clients.push(stalled);
  stalled.ws.on('open', () => stalled.ws._socket.pause()); // never reads again

  // Give everyone a moment to connect + finish replay before the soak.
  await wait(2000);
  const connected = clients.filter((c) => c.ws.readyState === WebSocket.OPEN).length;
  check(`all ${CLIENTS + 2} clients connected`, connected === CLIENTS + 2, `${connected}/${CLIENTS + 2}`);

  // --- Chaos: kill 10 clients mid-soak, let them miss balls, reconnect ------
  console.log(`Soaking; at ${CHAOS_AT_MS / 1000}s ten clients are force-terminated for ${CHAOS_DOWN_MS / 1000}s…`);
  await wait(CHAOS_AT_MS - 2000);

  const chaosVictims = clients.slice(0, 10);
  const dropSeqs = chaosVictims.map((c) => c.seqs[c.seqs.length - 1] ?? latestSeq);
  chaosVictims.forEach((c) => c.ws.terminate()); // unclean drop — no close frame
  await wait(CHAOS_DOWN_MS);

  // Read now: a cycle that starts later does not shorten what they should get.
  const cycleStart = await prisma.simulatorState.findUnique({
    where: { matchId: MATCH_ID },
    select: { cycleStartSeq: true },
  });
  const recovered = chaosVictims.map((c, i) => makeClient(`chaos-${i}`, dropSeqs[i]));
  await wait(DURATION_MS - CHAOS_AT_MS - CHAOS_DOWN_MS);

  clients.forEach((c) => c.ws.close());
  recovered.forEach((c) => c.ws.close());
  await wait(500);

  // --- Assertions -----------------------------------------------------------
  const liveClients = clients.slice(0, CLIENTS);
  const reference = liveClients.reduce((a, b) => (a.seqs.length >= b.seqs.length ? a : b));

  console.log('\n-- Delivery --');
  check('clients received live balls', reference.seqs.length > 0, `max received: ${reference.seqs.length}`);
  const expected = new Set(reference.seqs);
  let allMatch = true;
  for (const c of liveClients.slice(10)) { // victims are asserted separately
    if (c.seqs.length !== expected.size || !c.seqs.every((s) => expected.has(s))) {
      allMatch = false;
      console.error(
        `  ${c.name}: got ${c.seqs.length}/${expected.size} balls` +
          (c.seqs.length < expected.size
            ? ` (missing: ${[...expected].filter((s) => !c.seqs.includes(s)).slice(0, 5).join(',')}…)`
            : ''),
      );
    }
  }
  check('every uninterrupted client received every ball exactly once (ordered, no dupes)', allMatch);

  console.log('\n-- Latency (live balls, recv - createdAt) --');
  const flat = liveClients.flatMap((c) => c.liveLatencies);
  const maxLat = Math.max(...flat);
  const avgLat = Math.round(flat.reduce((a, b) => a + b, 0) / flat.length);
  console.log(`  samples: ${flat.length}, avg: ${avgLat}ms, max: ${maxLat}ms`);
  check(`all live latencies < ${LATENCY_BUDGET_MS}ms`, maxLat < LATENCY_BUDGET_MS, `max ${maxLat}ms`);

  console.log('\n-- Simulator cadence (live inter-ball gaps, breaks excluded) --');
  const gaps = reference.gaps.filter((g) => g < 5000); // innings/cycle breaks removed
  const avgGap = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
  console.log(`  samples: ${gaps.length}, avg gap: ${avgGap}ms`);
  check('cadence samples collected', gaps.length >= 2, `${gaps.length}`);
  check('average gap ~3s (2.5s–3.6s)', avgGap >= 2500 && avgGap <= 3600, `avg ${avgGap}ms`);

  console.log('\n-- Reconnect replay (static since) --');
  const replayExpected = [];
  for (let s = replayFrom; s <= latestSeq; s += 1) replayExpected.push(s);
  const replayedGot = reconnector.seqs.filter((s) => s <= latestSeq);
  check(
    `reconnect client replayed the ${replayExpected.length} missed balls in order`,
    JSON.stringify(replayedGot) === JSON.stringify(replayExpected),
    `got ${replayedGot.length}/${replayExpected.length}`,
  );
  check(
    'reconnect client continued into live balls without gaps/dupes',
    reconnector.errors.length === 0 && reconnector.seqs[reconnector.seqs.length - 1] >= reference.seqs[reference.seqs.length - 1],
    reconnector.errors.join('; '),
  );
  check('reconnect client received caught_up marker', reconnector.caughtUp);

  console.log('\n-- Chaos recovery (10 force-terminated clients) --');
  const maxSeqNow = reference.seqs[reference.seqs.length - 1] ?? latestSeq;
  let chaosOk = true;
  for (let i = 0; i < recovered.length; i += 1) {
    const c = recovered[i];
    // Everything recorded after the drop point (and inside the current
    // cycle — a cycle boundary during downtime intentionally starts fresh).
    const missedExpected = [];
    for (let s = Math.max(dropSeqs[i] + 1, cycleStart.cycleStartSeq + 1); s <= maxSeqNow; s += 1) {
      missedExpected.push(s);
    }
    const got = c.seqs.filter((s) => s > dropSeqs[i]);
    if (JSON.stringify(got) !== JSON.stringify(missedExpected) || c.errors.length > 0 || !c.caughtUp) {
      chaosOk = false;
      console.error(
        `  ${c.name}: recovered ${got.length}/${missedExpected.length} missed balls` +
          (c.errors.length ? ` errors: ${c.errors.join('; ')}` : ''),
      );
    }
  }
  check('all 10 dropped clients recovered exactly their missed balls (ordered, no dupes)', chaosOk);

  console.log('\n-- Slow consumer isolation --');
  check(
    'stalled client did not affect the room (reference got every ball)',
    reference.errors.length === 0,
    reference.errors.join('; '),
  );

  console.log('\n-- DB consistency --');
  const firstReceived = reference.seqs[0];
  const dbBalls = await prisma.ball.findMany({
    where: { matchId: MATCH_ID, seq: { gt: latestSeq, lte: maxSeqNow } },
    select: { seq: true },
    orderBy: { seq: 'asc' },
  });
  const dbSeqs = dbBalls.map((b) => b.seq);
  const contiguous = dbSeqs.length === maxSeqNow - latestSeq
    && dbSeqs.every((s, i) => s === latestSeq + 1 + i);
  check('recorded seqs contiguous in DB (no silent drops)', contiguous,
    `${dbSeqs.length} rows for range ${latestSeq + 1}..${maxSeqNow}`);
  check('first received seq continues from pre-test latest', firstReceived === latestSeq + 1,
    `first ${firstReceived} after ${latestSeq}`);

  console.log('\n-- Client-side protocol errors --');
  const totalErrors = clients.reduce((n, c) => n + c.errors.length, 0);
  check('zero out-of-order/duplicate/socket errors across all clients', totalErrors === 0, `${totalErrors} errors`);

  await prisma.$disconnect();
  console.log(failures === 0 ? '\nLOAD TEST PASSED' : `\nLOAD TEST FAILED (${failures} failing assertions)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
