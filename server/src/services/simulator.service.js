const env = require('../config/env');
const matchService = require('./match.service');
const ballService = require('./ball.service');

/**
 * Ball simulator — drives the always-live demo match (id: "demo").
 * Emits at least one ball every `simulatorIntervalMs` (default 3s), forever.
 *
 * This is the milestone-1 version: realistic-enough random outcomes and
 * correct over/wicket bookkeeping. Innings transitions, AI commentary
 * hooks and richer match narrative plug in later.
 */

const BATTERS = [
  'R. Sharma', 'V. Kohli', 'S. Gill', 'S. Iyer', 'K. Rahul',
  'H. Pandya', 'R. Jadeja', 'A. Patel', 'K. Yadav', 'J. Bumrah', 'M. Siraj',
];
const BOWLERS = ['P. Cummins', 'M. Starc', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'];

// Weighted outcomes: [runs, weight]
const OUTCOMES = [
  [0, 30], [1, 28], [2, 12], [3, 3], [4, 14], [6, 8],
];

function pickWeighted(pairs) {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [value, w] of pairs) {
    if ((r -= w) < 0) return value;
  }
  return pairs[0][0];
}

function generateBall(state) {
  const isWicket = Math.random() < 0.06;
  const isWide = !isWicket && Math.random() < 0.04;

  if (isWide) {
    return {
      innings: state.innings,
      over: state.over,
      ballInOver: state.ballInOver, // wide doesn't advance the count
      batsman: state.striker,
      bowler: state.bowler,
      runs: 0,
      extras: 1,
      extraType: 'wide',
      isLegal: false,
      isWicket: false,
    };
  }

  return {
    innings: state.innings,
    over: state.over,
    ballInOver: state.ballInOver,
    batsman: state.striker,
    bowler: state.bowler,
    runs: isWicket ? 0 : pickWeighted(OUTCOMES),
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket,
    wicketKind: isWicket ? ['bowled', 'caught', 'lbw'][Math.floor(Math.random() * 3)] : null,
  };
}

/** Advance striker/over/bowler bookkeeping after a ball. */
function advanceState(state, ball) {
  if (ball.isLegal || ball.extraType === 'wide') {
    // Odd runs (incl. wide) swap strike.
    if ((ball.runs + ball.extras) % 2 === 1) {
      state.nonStriker = [state.striker, (state.striker = state.nonStriker)][0];
    }
  }
  if (ball.isWicket) {
    state.wickets += 1;
    state.striker = BATTERS[Math.min(state.wickets + 1, BATTERS.length - 1)];
  }
  if (ball.isLegal) {
    state.ballInOver += 1;
    if (state.ballInOver > 6) {
      state.over += 1;
      state.ballInOver = 1;
      state.bowler = BOWLERS[state.over % BOWLERS.length];
      // Swap strike at end of over.
      state.nonStriker = [state.striker, (state.striker = state.nonStriker)][0];
      if (state.over > 20) {
        // Innings over — reset for innings 2 (full chase logic comes later).
        state.innings = 2;
        state.over = 1;
        state.ballInOver = 1;
        state.wickets = 0;
        state.striker = BATTERS[0];
        state.nonStriker = BATTERS[1];
      }
    }
  }
  return state;
}

function createInitialState() {
  return {
    innings: 1,
    over: 1,
    ballInOver: 1,
    wickets: 0,
    striker: BATTERS[0],
    nonStriker: BATTERS[1],
    bowler: BOWLERS[0],
  };
}

let timer = null;

async function start(hub) {
  const matchId = env.demoMatchId;
  await matchService.ensureMatch(matchId, { teamA: 'India', teamB: 'Australia' });

  // Resume from wherever the DB left off so restarts don't duplicate overs.
  const latest = await ballService.getLatestBall(matchId);
  const state = createInitialState();
  if (latest) {
    state.innings = latest.innings;
    state.over = latest.over;
    state.ballInOver = latest.isLegal ? latest.ballInOver + 1 : latest.ballInOver;
    state.striker = latest.batsman;
    state.bowler = BOWLERS[latest.over % BOWLERS.length];
    const scorecard = await ballService.getScorecard(matchId, latest.innings);
    state.wickets = scorecard.wickets;
    if (state.ballInOver > 6) {
      state.over += 1;
      state.ballInOver = 1;
    }
  }

  console.log(`[simulator] starting demo match "${matchId}" every ${env.simulatorIntervalMs}ms`);

  timer = setInterval(async () => {
    try {
      const ball = generateBall(state);
      const stored = await ballService.recordBall(matchId, ball);
      advanceState(state, stored);
      hub.broadcastBall(matchId, stored);
      // AI commentary hook (M6a) will enrich `stored.commentary` async here.
    } catch (err) {
      console.error('[simulator] failed to record ball:', err.message);
    }
  }, env.simulatorIntervalMs);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop };
