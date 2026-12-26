const crypto = require('crypto');
const prisma = require('../config/prisma');
const env = require('../config/env');
const ballService = require('./ball.service');
const predictionService = require('./prediction.service');
const aiService = require('./ai.service');
const scoring = require('./scoring.service');
const { metaFor, styleOf } = require('./delivery-meta');

/**
 * Ball simulator — drives the always-live demo match (id: "demo").
 *
 * Guarantees:
 *  - One ball every `intervalMs` (default 3000ms), looping forever
 *  - Full match flow: innings 1 -> innings break (target set) -> chase ->
 *    result (win by runs / win by wickets / tie) -> automatic new cycle
 *  - Every ball is SAVED before it is broadcast
 *  - Sequence numbers never reset across cycles (cycleStartSeq marks the
 *    current cycle's first delivery; old balls stay in the DB)
 *  - No duplicate instances: an in-process timer guard plus a DB lease
 *    (ownerId + heartbeat) claimed conditionally
 *  - Crash/restart safe: all positions live in SimulatorState, so a fresh
 *    process resumes exactly where the last one stopped
 */

const MAX_OVERS = env.maxOvers;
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

// ---------------------------------------------------------------------------
// Match context helpers
// ---------------------------------------------------------------------------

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

const battingXi = (match, n) => (n === 1 ? match.teamA.players : match.teamB.players);
const bowlingXi = (match, n) => (n === 1 ? match.teamB.players : match.teamA.players);

function bowlersOf(xi) {
  const specialist = xi.filter((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');
  return specialist.length > 0 ? specialist : xi.slice(-5);
}

/** Scorecard for the CURRENT cycle only (seq > cycleStartSeq). */
function cycleScorecard(matchId, inningsNumber, state) {
  return ballService.getScorecard(matchId, inningsNumber, state.cycleStartSeq);
}

// ---------------------------------------------------------------------------
// Delivery generation — every combination valid under scoring.validateDelivery
// ---------------------------------------------------------------------------

function buildOutcome(state) {
  const base = {
    inningsNumber: state.currentInnings,
    overNumber: state.currentOver,
    ballInOver: state.currentBall,
    batsmanId: state.strikerId,
    bowlerId: state.bowlerId,
  };

  const roll = Math.random();

  if (roll < 0.04) {
    // Wide (occasionally 2 wides, or a stumping)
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
  if (roll < 0.07) {
    // No-ball, sometimes with runs off the bat; only run-out is out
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
  if (roll < 0.1) {
    // Byes / leg-byes
    return {
      ...base,
      runs: 0,
      extras: pickWeighted([[1, 60], [2, 25], [4, 15]]),
      extraType: Math.random() < 0.5 ? 'BYE' : 'LEG_BYE',
      isLegal: true,
      isWicket: false,
    };
  }
  if (roll < 0.16) {
    // Wicket off a legal delivery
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
  return {
    ...base,
    runs: pickWeighted(OUTCOMES),
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
  };
}

/** Generate a delivery plus the metadata commentary is allowed to describe. */
function generateBall(state, bowlerName) {
  const ball = buildOutcome(state);
  // Stumpings belong to spinners: off a seamer it becomes a catch (or, on a
  // wide, just the wide).
  if (ball.wicketKind === 'STUMPED' && styleOf(bowlerName) === 'pace') {
    if (ball.extraType === 'WIDE') Object.assign(ball, { isWicket: false, wicketKind: null });
    else ball.wicketKind = 'CAUGHT';
  }
  return { ...ball, meta: metaFor(ball, bowlerName) };
}

// ---------------------------------------------------------------------------
// State transitions
// ---------------------------------------------------------------------------

/** Advance strike/over/bowler after a ball. Returns the state patch. */
function advancePositions(match, state, ball, inningsCard) {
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
    const next = xi[inningsCard.wickets + 1]; // next batter in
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
  return patch;
}

function inningsStartPatch(match, inningsNumber) {
  const xi = battingXi(match, inningsNumber);
  const bowlers = bowlersOf(bowlingXi(match, inningsNumber));
  return {
    currentInnings: inningsNumber,
    currentOver: 1,
    currentBall: 1,
    strikerId: xi[0].id,
    nonStrikerId: xi[1].id,
    bowlerId: bowlers[0].id,
  };
}

const margin = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

const inningsExhausted = (card) =>
  card.wickets >= WICKETS_PER_SIDE || card.legalBalls >= MAX_OVERS * 6;

// ---------------------------------------------------------------------------
// The simulator instance
// ---------------------------------------------------------------------------

function createSimulator(options = {}) {
  const matchId = options.matchId || env.demoMatchId;
  const intervalMs = options.intervalMs || env.simulatorIntervalMs;
  const inningsBreakMs = options.inningsBreakMs ?? 10_000;
  const cycleBreakMs = options.cycleBreakMs ?? 30_000;
  const staleMs = options.staleMs ?? 15_000;
  const ownerId = options.ownerId || crypto.randomUUID();

  let timer = null;
  let hbTimer = null;
  let ticking = false;
  const pendingTimeouts = new Set();

  /** setTimeout that stop() can cancel — used for break transitions. */
  function schedule(fn, ms) {
    const handle = setTimeout(async () => {
      pendingTimeouts.delete(handle);
      try {
        await fn();
      } catch (err) {
        console.error('[simulator] scheduled transition failed:', err.message);
      }
    }, ms);
    pendingTimeouts.add(handle);
    return handle;
  }

  async function saveState(patch) {
    return prisma.simulatorState.update({ where: { matchId }, data: patch });
  }

  /** Match row and simulator state change together, or not at all. */
  function saveTransition(matchData, statePatch) {
    return prisma.$transaction([
      prisma.match.update({ where: { id: matchId }, data: matchData }),
      prisma.simulatorState.update({ where: { matchId }, data: statePatch }),
    ]);
  }

  /** Claim the DB lease so no second instance can drive this match. */
  async function claim() {
    const staleBefore = new Date(Date.now() - staleMs);
    const res = await prisma.simulatorState.updateMany({
      where: {
        matchId,
        OR: [
          { ownerId: null },
          { ownerId },
          { heartbeatAt: null },
          { heartbeatAt: { lt: staleBefore } },
        ],
      },
      data: { ownerId, heartbeatAt: new Date() },
    });
    return res.count === 1;
  }

  async function heartbeat() {
    await prisma.simulatorState
      .updateMany({ where: { matchId, ownerId }, data: { heartbeatAt: new Date() } })
      .catch(() => {});
  }

  async function ensureState() {
    return prisma.simulatorState.upsert({
      where: { matchId },
      update: {},
      create: { matchId, intervalMs },
    });
  }

  /** Begin a fresh demo cycle — balls are kept, seq keeps climbing. */
  async function startNewCycle(hub, match, state) {
    // The newest stored ball, which can be an admin ball after lastSeq.
    const lastSeq = (await ballService.getLatestBall(matchId))?.seq ?? 0;
    const patch = {
      ...inningsStartPatch(match, 1),
      status: 'RUNNING',
      cycle: state.cycle + 1,
      cycleStartSeq: lastSeq, // everything after this belongs to the new cycle
      target: null,
      startedAt: new Date(),
    };
    await saveTransition({ status: 'LIVE', result: null }, patch);
    console.log(`[simulator] match "${matchId}" cycle ${patch.cycle} started (seq continues from ${lastSeq})`);
  }

  async function finishMatch(hub, match, state, chaseCard) {
    const target = state.target;
    let result;
    if (chaseCard.runs >= target) {
      result = `${match.teamB.name} won by ${margin(WICKETS_PER_SIDE - chaseCard.wickets, 'wicket')}`;
    } else if (chaseCard.runs === target - 1) {
      result = 'Match tied';
    } else {
      result = `${match.teamA.name} won by ${margin(target - 1 - chaseCard.runs, 'run')}`;
    }

    // Both innings' final figures, so clients can show the completed
    // scoreboard without a refetch.
    const firstCard = await cycleScorecard(matchId, 1, state);

    await saveTransition({ status: 'COMPLETED', result }, { status: 'PAUSED' }); // PAUSED blocks tick() — no balls after completion
    hub.broadcastEvent(matchId, {
      type: 'match_result',
      result,
      cycle: state.cycle,
      target,
      maxOvers: MAX_OVERS,
      lastSeq: state.lastSeq, // seq of the final ball of this cycle
      innings1: { runs: firstCard.runs, wickets: firstCard.wickets, overs: firstCard.overs },
      chase: { runs: chaseCard.runs, wickets: chaseCard.wickets, overs: chaseCard.overs },
    });
    console.log(`[simulator] match "${matchId}" finished: ${result}`);
    // AI summary of the chase (3 highlights) — fire-and-forget.
    aiService.summarizeAndBroadcast(hub, matchId, 2);

    // Automatic new demo cycle after a short break.
    schedule(async () => {
      const fresh = await ensureState();
      // Another owner may have taken over during the break.
      if (fresh.ownerId && fresh.ownerId !== ownerId) return;
      await startNewCycle(hub, match, fresh);
    }, cycleBreakMs);
  }

  async function endFirstInnings(hub, match, state, card) {
    const target = card.runs + 1;
    await saveTransition({ status: 'INNINGS_BREAK' }, { status: 'PAUSED', target });
    hub.broadcastEvent(matchId, {
      type: 'innings_break',
      target,
      maxOvers: MAX_OVERS,
      innings1: { runs: card.runs, wickets: card.wickets, overs: card.overs },
    });
    console.log(`[simulator] innings break — ${match.teamA.name} ${card.runs}/${card.wickets}, target ${target}`);
    // AI innings summary (3 highlights) — fire-and-forget, never delays the break.
    aiService.summarizeAndBroadcast(hub, matchId, 1);

    schedule(async () => {
      const fresh = await ensureState();
      if (fresh.ownerId && fresh.ownerId !== ownerId) return;
      await saveTransition({ status: 'LIVE' }, { ...inningsStartPatch(match, 2), status: 'RUNNING' });
    }, inningsBreakMs);
  }

  async function tick(hub) {
    if (ticking) return; // a slow tick must never overlap the next one
    ticking = true;
    try {
      const [match, state] = await Promise.all([loadMatchContext(matchId), ensureState()]);
      if (state.status !== 'RUNNING' || state.ownerId !== ownerId) return;

      // 1. Generate -> 2. SAVE -> 3. advance -> 4. broadcast (never before save)
      const bowler = bowlingXi(match, state.currentInnings).find((p) => p.id === state.bowlerId);
      const ballData = generateBall(state, bowler?.name);
      const ball = await ballService.recordBall(matchId, ballData);

      const card = await cycleScorecard(matchId, state.currentInnings, state);
      const patch = advancePositions(match, state, ball, card);
      await saveState(patch);
      heartbeat();

      hub.broadcastBall(matchId, ball);

      // AI commentary: async fire-and-forget — it must never delay the feed.
      aiService.commentateAndBroadcast(hub, matchId, ball);

      // Settle predictions the moment an over completes and push the
      // refreshed leaderboard to every connected fan (M4).
      const settled = await predictionService.settleOverIfComplete(matchId, ball);
      if (settled) {
        hub.broadcastEvent(matchId, { type: 'over_settled', ...settled });
      }

      // Match-flow transitions (after the ball is out)
      if (state.currentInnings === 1 && inningsExhausted(card)) {
        await endFirstInnings(hub, match, { ...state, ...patch }, card);
      } else if (state.currentInnings === 2) {
        const chaseOver = card.runs >= state.target || inningsExhausted(card);
        if (chaseOver) await finishMatch(hub, match, { ...state, ...patch }, card);
      }
    } catch (err) {
      console.error('[simulator] tick failed:', err.message);
    } finally {
      ticking = false;
    }
  }

  async function start(hub) {
    if (timer) {
      console.log('[simulator] already running in this process — ignoring duplicate start');
      return false;
    }
    await ensureState();

    // Claim the lease; a crashed owner's heartbeat goes stale within staleMs.
    let claimed = await claim();
    for (let attempt = 0; !claimed && attempt < 5; attempt++) {
      await new Promise((r) => setTimeout(r, Math.min(staleMs, 3000)));
      claimed = await claim();
    }
    if (!claimed) {
      console.error(`[simulator] another live instance owns match "${matchId}" — not starting`);
      return false;
    }

    // Resume from the match status. The simulator status cannot be used: a
    // clean stop during a break overwrites PAUSED with STOPPED, and playing on
    // from there would add balls to an innings that has already ended.
    const [match, state] = await Promise.all([loadMatchContext(matchId), ensureState()]);
    if (match.status === 'INNINGS_BREAK') {
      const target = (await cycleScorecard(matchId, 1, state)).runs + 1;
      console.log(`[simulator] recovering innings break — starting innings 2 (target ${target})`);
      await saveTransition({ status: 'LIVE' }, { ...inningsStartPatch(match, 2), status: 'RUNNING', target });
    } else if (match.status === 'COMPLETED') {
      console.log('[simulator] recovering completed match — starting new cycle');
      await startNewCycle(hub, match, state);
    } else {
      await saveState({
        status: 'RUNNING',
        startedAt: state.startedAt ?? new Date(),
        ...(state.strikerId ? {} : inningsStartPatch(match, 1)), // first ever start
      });
      console.log(`[simulator] resuming match "${matchId}" from seq ${state.lastSeq} (cycle ${state.cycle}, innings ${state.currentInnings}, over ${state.currentOver}.${state.currentBall})`);
      // Stopped after the last ball of an innings but before the transition.
      const card = await cycleScorecard(matchId, state.currentInnings, state);
      if (state.currentInnings === 1 && inningsExhausted(card)) {
        await endFirstInnings(hub, match, state, card);
      } else if (state.currentInnings === 2 && (card.runs >= state.target || inningsExhausted(card))) {
        await finishMatch(hub, match, state, card);
      }
    }

    console.log(`[simulator] running match "${matchId}", one ball every ${intervalMs}ms (owner ${ownerId.slice(0, 8)})`);
    timer = setInterval(() => tick(hub), intervalMs);
    // Keep the lease fresh through innings/cycle breaks — ticks (and their
    // heartbeats) pause during breaks, so without this a rival instance
    // could claim the match mid-break once the heartbeat went stale.
    hbTimer = setInterval(() => heartbeat(), Math.max(500, Math.floor(staleMs / 3)));
    return true;
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    if (hbTimer) clearInterval(hbTimer);
    hbTimer = null;
    for (const handle of pendingTimeouts) clearTimeout(handle);
    pendingTimeouts.clear();
    // An in-flight tick must finish before we release the lease — otherwise
    // its saveState (e.g. an innings-break PAUSED) lands after our STOPPED
    // and clobbers it.
    while (ticking) await new Promise((r) => setTimeout(r, 20));
    await prisma.simulatorState
      .updateMany({ where: { matchId, ownerId }, data: { status: 'STOPPED', ownerId: null } })
      .catch(() => {});
  }

  return { start, stop, ownerId, get running() { return timer !== null; } };
}

// Default singleton used by the server entry point.
let defaultSimulator = null;

async function start(hub) {
  if (!defaultSimulator) defaultSimulator = createSimulator();
  return defaultSimulator.start(hub);
}

async function stop() {
  if (defaultSimulator) await defaultSimulator.stop();
}

module.exports = { start, stop, createSimulator, generateBall };
