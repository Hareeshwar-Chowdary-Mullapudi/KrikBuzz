const prisma = require('../config/prisma');
const env = require('../config/env');
const ballService = require('./ball.service');
const scoring = require('./scoring.service');

/**
 * Ball simulator — drives the always-live demo match (id: "demo").
 * Emits one ball every `intervalMs` (default 3s) and loops forever:
 * when the match finishes it resets and starts again.
 *
 * Run state is persisted in the SimulatorState table, so a server restart
 * resumes exactly where it left off instead of double-bowling.
 */

const MAX_OVERS = 20;
const WICKETS_PER_SIDE = 10;

// Weighted outcomes: [runs, weight]
const OUTCOMES = [
  [0, 30], [1, 28], [2, 12], [3, 3], [4, 14], [6, 8],
];
const WICKET_KINDS = ['BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED'];

function pickWeighted(pairs) {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [value, w] of pairs) {
    if ((r -= w) < 0) return value;
  }
  return pairs[0][0];
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

let timer = null;

/** Load the demo match with both squads ordered by batting order. */
async function loadMatchContext(matchId) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      teamA: { include: { players: { orderBy: { battingOrder: 'asc' } } } },
      teamB: { include: { players: { orderBy: { battingOrder: 'asc' } } } },
    },
  });
  if (!match) throw new Error(`Match not found: ${matchId} — did you run the seed?`);
  return match;
}

function battingXi(match, inningsNumber) {
  return inningsNumber === 1 ? match.teamA.players : match.teamB.players;
}

function bowlingXi(match, inningsNumber) {
  return inningsNumber === 1 ? match.teamB.players : match.teamA.players;
}

function bowlersOf(xi) {
  const specialist = xi.filter((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');
  return specialist.length > 0 ? specialist : xi.slice(-5);
}

async function getState(matchId) {
  return prisma.simulatorState.upsert({
    where: { matchId },
    update: {},
    create: { matchId },
  });
}

async function saveState(matchId, patch) {
  return prisma.simulatorState.update({ where: { matchId }, data: patch });
}

/** Wipe all match data and restart — keeps the demo looping forever. */
async function resetMatch(matchId) {
  await prisma.$transaction(async (tx) => {
    await tx.ball.deleteMany({ where: { matchId } });
    await tx.over.deleteMany({ where: { innings: { matchId } } });
    await tx.innings.deleteMany({ where: { matchId } });
    await tx.match.update({ where: { id: matchId }, data: { status: 'LIVE' } });
  });
  const match = await loadMatchContext(matchId);
  const xi = battingXi(match, 1);
  const bowlers = bowlersOf(bowlingXi(match, 1));
  return saveState(matchId, {
    status: 'RUNNING',
    currentInnings: 1,
    currentOver: 1,
    currentBall: 1,
    strikerId: xi[0].id,
    nonStrikerId: xi[1].id,
    bowlerId: bowlers[0].id,
    lastSeq: 0,
    startedAt: new Date(),
  });
}

/**
 * Generate a realistic delivery covering every scoring scenario:
 * dot/runs/boundaries/sixes, wickets, wides, no-balls (with optional
 * runs off the bat), byes and leg-byes. Every combination is valid
 * under scoring.validateDelivery.
 */
function generateBall(state) {
  const base = {
    inningsNumber: state.currentInnings,
    overNumber: state.currentOver,
    ballInOver: state.currentBall,
    batsmanId: state.strikerId,
    bowlerId: state.bowlerId,
  };

  const roll = Math.random();

  // ~4% wide (occasionally an extra wide run, or a stumping)
  if (roll < 0.04) {
    const stumped = Math.random() < 0.05;
    return {
      ...base,
      runs: 0,
      extras: Math.random() < 0.15 ? 2 : 1,
      extraType: 'WIDE',
      isLegal: false,
      isWicket: stumped,
      wicketKind: stumped ? 'STUMPED' : null,
    };
  }

  // ~3% no-ball — sometimes with runs off the bat; only run-out is out
  if (roll < 0.07) {
    const runOut = Math.random() < 0.03;
    return {
      ...base,
      runs: runOut ? 0 : pickWeighted([[0, 40], [1, 30], [4, 20], [6, 10]]),
      extras: 1,
      extraType: 'NO_BALL',
      isLegal: false,
      isWicket: runOut,
      wicketKind: runOut ? 'RUN_OUT' : null,
    };
  }

  // ~3% byes / leg-byes (legal, team extras only)
  if (roll < 0.10) {
    return {
      ...base,
      runs: 0,
      extras: pickWeighted([[1, 60], [2, 25], [4, 15]]),
      extraType: Math.random() < 0.5 ? 'BYE' : 'LEG_BYE',
      isLegal: true,
      isWicket: false,
    };
  }

  // ~6% wicket off a legal delivery
  if (roll < 0.16) {
    return {
      ...base,
      runs: 0,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketKind: pick(WICKET_KINDS),
    };
  }

  // Normal legal delivery
  return {
    ...base,
    runs: pickWeighted(OUTCOMES),
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
  };
}

/** Advance striker/bowler/over bookkeeping and persist it. Returns patch. */
async function advanceState(match, state, ball, scorecard) {
  const xi = battingXi(match, state.currentInnings);
  const bowlers = bowlersOf(bowlingXi(match, state.currentInnings));
  const patch = { lastSeq: ball.seq };

  let strikerId = state.strikerId;
  let nonStrikerId = state.nonStrikerId;
  const swap = () => {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  };

  if (scoring.shouldSwapStrike(ball)) swap();

  if (ball.isWicket) {
    const next = xi[scorecard.wickets + 1]; // next batter in
    if (next) strikerId = next.id;
  }

  if (ball.isLegal) {
    let over = state.currentOver;
    let ballInOver = state.currentBall + 1;
    let bowlerId = state.bowlerId;

    if (ballInOver > 6) {
      over += 1;
      ballInOver = 1;
      bowlerId = bowlers[(over - 1) % bowlers.length].id;
      swap(); // batters cross at the end of the over
    }
    Object.assign(patch, { currentOver: over, currentBall: ballInOver, bowlerId });
  }

  Object.assign(patch, { strikerId, nonStrikerId });

  // End of innings: 10 wickets or 20 overs.
  const inningsOver =
    scorecard.wickets >= WICKETS_PER_SIDE || scorecard.legalBalls >= MAX_OVERS * 6;
  if (inningsOver) {
    if (state.currentInnings === 1) {
      const xi2 = battingXi(match, 2);
      const bowlers2 = bowlersOf(bowlingXi(match, 2));
      Object.assign(patch, {
        currentInnings: 2,
        currentOver: 1,
        currentBall: 1,
        strikerId: xi2[0].id,
        nonStrikerId: xi2[1].id,
        bowlerId: bowlers2[0].id,
      });
      await prisma.match.update({ where: { id: match.id }, data: { status: 'INNINGS_BREAK' } });
      // TODO(G2): AI innings summary with 3 highlights goes here.
      setTimeout(
        () => prisma.match.update({ where: { id: match.id }, data: { status: 'LIVE' } }).catch(() => {}),
        10_000
      );
    } else {
      await prisma.match.update({ where: { id: match.id }, data: { status: 'FINISHED' } });
      Object.assign(patch, { status: 'PAUSED' });
      // Loop forever: reset and restart after a short break.
      setTimeout(() => resetMatch(match.id).catch((e) => console.error('[simulator] reset failed:', e)), 30_000);
    }
  }

  return patch;
}

async function tick(hub, matchId) {
  const [match, state] = await Promise.all([loadMatchContext(matchId), getState(matchId)]);
  if (state.status !== 'RUNNING') return;

  const ballData = generateBall(state, match);
  const ball = await ballService.recordBall(matchId, ballData);

  const scorecard = await ballService.getScorecard(matchId, state.currentInnings);
  const patch = await advanceState(match, state, ball, scorecard);
  await saveState(matchId, patch);

  hub.broadcastBall(matchId, ball);
  // TODO(M6a): generate AI commentary async and push a follow-up message.
}

async function start(hub) {
  const matchId = env.demoMatchId;
  const state = await getState(matchId);

  if (state.status === 'STOPPED') {
    // First boot (or after a stop): resume from wherever the DB left off.
    const latest = await ballService.getLatestBall(matchId);
    if (!latest) {
      await resetMatch(matchId);
    } else {
      await saveState(matchId, { status: 'RUNNING', startedAt: state.startedAt ?? new Date() });
    }
  } else if (state.status === 'PAUSED') {
    await saveState(matchId, { status: 'RUNNING' });
  }

  const interval = state.intervalMs || env.simulatorIntervalMs;
  console.log(`[simulator] running demo match "${matchId}", one ball every ${interval}ms`);

  timer = setInterval(() => {
    tick(hub, matchId).catch((err) => console.error('[simulator] tick failed:', err.message));
  }, interval);
}

async function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  const matchId = env.demoMatchId;
  await prisma.simulatorState
    .update({ where: { matchId }, data: { status: 'STOPPED' } })
    .catch(() => {});
}

module.exports = { start, stop, resetMatch };
