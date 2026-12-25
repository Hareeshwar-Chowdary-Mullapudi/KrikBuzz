/**
 * WebSocket load test (M3): 50 concurrent clients on /ws?matchId=demo.
 *
 * Asserts:
 *  1. Every client receives every ball exactly once, in increasing seq order.
 *  2. Live balls arrive within 1s of being recorded (recv - createdAt < 1000ms).
 *  3. A reconnecting client (since = latest - 20) gets an ordered, dupe-free
 *     replay followed by live balls continuing the same sequence.
 *
 * Requires the dev server (with the simulator) on :4000.
 * Run: node scripts/load-ws.js   (LOAD_MS=45000 to soak longer)
 */
process.env.SKIP_ENV_VALIDATION = '1';
const WebSocket = require('ws');
const prisma = require('../src/config/prisma');

const MATCH_ID = process.env.LOAD_MATCH_ID || 'demo';
const CLIENTS = parseInt(process.env.LOAD_CLIENTS || '50', 10);
const DURATION_MS = parseInt(process.env.LOAD_MS || '35000', 10);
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
    if (!msg.replayed && msg.ball?.createdAt) {
      state.liveLatencies.push(Date.now() - new Date(msg.ball.createdAt).getTime());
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

  // 50 live clients + 1 reconnecting client replaying the last 20 balls.
  const clients = [];
  for (let i = 0; i < CLIENTS; i += 1) clients.push(makeClient(`live-${i}`, latestSeq));
  const reconnector = makeClient('reconnect', Math.max(0, latestSeq - 20));
  clients.push(reconnector);

  // Give everyone a moment to connect + finish replay before the soak.
  await wait(2000);
  const connected = clients.filter((c) => c.ws.readyState === WebSocket.OPEN).length;
  check(`all ${CLIENTS + 1} clients connected`, connected === CLIENTS + 1, `${connected}/${CLIENTS + 1}`);

  console.log(`Soaking for ${DURATION_MS / 1000}s (simulator keeps bowling)…`);
  await wait(DURATION_MS);

  clients.forEach((c) => c.ws.close());
  await wait(500);

  // --- Assertions -----------------------------------------------------------
  const liveClients = clients.slice(0, CLIENTS);
  const reference = liveClients.reduce((a, b) => (a.seqs.length >= b.seqs.length ? a : b));

  console.log('\n-- Delivery --');
  check('clients received live balls', reference.seqs.length > 0, `max received: ${reference.seqs.length}`);
  const expected = new Set(reference.seqs);
  let allMatch = true;
  for (const c of liveClients) {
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
  check('every client received every ball exactly once (ordered, no dupes)', allMatch);

  console.log('\n-- Latency (live balls, recv - createdAt) --');
  const flat = liveClients.flatMap((c) => c.liveLatencies);
  const maxLat = Math.max(...flat);
  const avgLat = Math.round(flat.reduce((a, b) => a + b, 0) / flat.length);
  console.log(`  samples: ${flat.length}, avg: ${avgLat}ms, max: ${maxLat}ms`);
  check(`all live latencies < ${LATENCY_BUDGET_MS}ms`, maxLat < LATENCY_BUDGET_MS, `max ${maxLat}ms`);

  console.log('\n-- Reconnect replay --');
  const replayExpected = [];
  for (let s = Math.max(1, latestSeq - 19); s <= latestSeq; s += 1) replayExpected.push(s);
  const replayedGot = reconnector.seqs.filter((s) => s <= latestSeq);
  check(
    'reconnect client replayed the missed 20 balls in order',
    JSON.stringify(replayedGot) === JSON.stringify(replayExpected),
    `got ${replayedGot.length}/${replayExpected.length}`,
  );
  check(
    'reconnect client continued into live balls without gaps/dupes',
    reconnector.errors.length === 0 && reconnector.seqs[reconnector.seqs.length - 1] >= reference.seqs[reference.seqs.length - 1],
    reconnector.errors.join('; '),
  );
  check('reconnect client received caught_up marker', reconnector.caughtUp);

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
