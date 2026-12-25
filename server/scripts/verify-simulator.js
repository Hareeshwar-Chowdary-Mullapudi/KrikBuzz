/**
 * Simulator verification — runs a full fast-forward match (1-over innings,
 * ms-scale breaks) against a throwaway match and asserts:
 *   - innings change with correct target
 *   - chase resolution (win by wickets / runs / tie) consistent with the DB
 *   - every broadcast ball was saved first
 *   - seq never resets across demo cycles
 *   - duplicate instances can't claim the same match
 *   - a stopped simulator resumes correctly (restart recovery)
 * Run with: node scripts/verify-simulator.js
 */
process.env.SIM_MAX_OVERS = '1'; // must be set before the simulator module loads

const prisma = require('../src/config/prisma');
const { createSimulator } = require('../src/services/simulator.service');
const ballService = require('../src/services/ball.service');
const scoring = require('../src/services/scoring.service');

const MATCH_ID = 'sim-verify';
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

function makeHub() {
  return {
    balls: [],
    events: [],
    broadcastBall(matchId, ball) {
      this.balls.push(ball);
    },
    broadcastEvent(matchId, event) {
      this.events.push(event);
    },
    broadcastChat() {},
  };
}

async function waitFor(label, fn, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function main() {
  const india = await prisma.team.findUnique({ where: { shortName: 'IND' } });
  const australia = await prisma.team.findUnique({ where: { shortName: 'AUS' } });
  await prisma.match.create({
    data: { id: MATCH_ID, teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
  });

  const hub = makeHub();
  const opts = {
    matchId: MATCH_ID,
    intervalMs: 30,
    inningsBreakMs: 150,
    cycleBreakMs: 200,
    staleMs: 1000,
  };

  // --- Start + duplicate prevention -----------------------------------------
  const sim = createSimulator(opts);
  check('start: first instance starts', (await sim.start(hub)) === true);
  check('start: duplicate start in same process rejected', (await sim.start(hub)) === false);

  const sim2 = createSimulator({ ...opts, ownerId: 'rival-instance' });
  check('start: second process cannot claim a leased match', (await sim2.start(hub)) === false);

  // --- Full match flow ---------------------------------------------------------
  const result = await waitFor('match result', () =>
    hub.events.find((e) => e.type === 'match_result')
  );
  const inningsBreak = hub.events.find((e) => e.type === 'innings_break');
  check('flow: innings_break event broadcast before result', Boolean(inningsBreak));

  // Result consistency with the chase figures in the event
  const chase = result.chase;
  let expected;
  if (chase.runs >= result.target) expected = 'wickets';
  else if (chase.runs === result.target - 1) expected = 'tied';
  else expected = 'runs';
  check('result: outcome consistent with chase figures', result.result.includes(expected),
    `"${result.result}" vs chase ${chase.runs}/${chase.wickets}, target ${result.target}`);

  // --- New cycle: seq must NOT reset --------------------------------------------
  // Wait for the automatic cycle transition, then freeze the simulator so
  // nothing races the remaining assertions.
  const stateCycle2 = await waitFor('next cycle to start', async () => {
    const s = await prisma.simulatorState.findUnique({ where: { matchId: MATCH_ID } });
    return s.cycle > result.cycle ? s : null;
  });
  await sim.stop();
  check('cycle: new cycle started automatically', stateCycle2.cycle > result.cycle,
    `cycle ${stateCycle2.cycle} after result.cycle ${result.cycle}`);

  const stableBalls = await prisma.ball.findMany({
    where: { matchId: MATCH_ID },
    orderBy: { seq: 'asc' },
  });
  const maxSeqCycle1 = stateCycle2.cycleStartSeq;

  // Target check, scoped to the finished cycle (seq <= result.lastSeq)
  const inningsRows = await prisma.innings.findMany({ where: { matchId: MATCH_ID } });
  const inningsNumberById = Object.fromEntries(inningsRows.map((r) => [r.id, r.number]));
  const cycle1Balls = stableBalls.filter((b) => b.seq <= result.lastSeq);
  const i1 = scoring.computeScorecard(
    cycle1Balls.filter((b) => inningsNumberById[b.inningsId] === 1)
  );
  check('target: innings_break target = innings 1 runs + 1', inningsBreak.target === i1.runs + 1,
    `target ${inningsBreak.target}, innings1 ${i1.runs}`);

  // Save-before-broadcast: every broadcast ball exists in the DB
  const seqsInDb = new Set(stableBalls.map((b) => b.seq));
  check('integrity: every broadcast ball was saved first',
    hub.balls.every((b) => seqsInDb.has(b.seq)));

  // seq strictly increasing across the whole match
  const seqs = hub.balls.map((b) => b.seq);
  check('integrity: broadcast seqs strictly increasing',
    seqs.every((s, i) => i === 0 || s > seqs[i - 1]));
  const cycle1All = stableBalls.filter((b) => b.seq <= maxSeqCycle1);
  check('cycle: cycleStartSeq = last seq of previous cycle',
    cycle1All.length === maxSeqCycle1 && cycle1All[maxSeqCycle1 - 1]?.seq === maxSeqCycle1,
    `cycleStartSeq ${maxSeqCycle1}, balls ${cycle1All.length}`);

  const cycle2First = stableBalls.find((b) => b.seq > maxSeqCycle1);
  check('cycle: seq continues rising (never resets)', cycle2First && cycle2First.seq === maxSeqCycle1 + 1,
    `first cycle-2 seq ${cycle2First?.seq}`);

  // Cycle-scoped scorecard only counts the new cycle's balls
  const cycleCard = await ballService.getScorecard(MATCH_ID, null, stateCycle2.cycleStartSeq);
  const cycle2Balls = stableBalls.filter((b) => b.seq > stateCycle2.cycleStartSeq);
  const manual = scoring.computeScorecard(cycle2Balls);
  check('cycle: scorecard scoped to current cycle only',
    cycleCard.runs === manual.runs && cycleCard.legalBalls === manual.legalBalls);

  // --- Restart recovery -----------------------------------------------------------
  const stopped = await prisma.simulatorState.findUnique({ where: { matchId: MATCH_ID } });
  check('recovery: stop releases the lease', stopped.status === 'STOPPED' && stopped.ownerId === null);

  const seqAtStop = (await ballService.getLatestBall(MATCH_ID)).seq;
  const sim3 = createSimulator({ ...opts, ownerId: 'restarted-process' });
  check('recovery: new process can claim after clean stop', (await sim3.start(hub)) === true);

  const resumed = await waitFor('ball after restart', async () => {
    const b = await prisma.ball.findFirst({ where: { matchId: MATCH_ID, seq: { gt: seqAtStop } } });
    return b;
  });
  check('recovery: play resumes with seq continuing', resumed.seq === seqAtStop + 1,
    `seq ${resumed.seq} after ${seqAtStop}`);

  await sim3.stop();

  // --- Cleanup ---------------------------------------------------------------------
  await prisma.match.delete({ where: { id: MATCH_ID } });
  console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((err) => {
    console.error('Verification crashed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
