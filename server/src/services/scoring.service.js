/**
 * Cricket scoring engine (M2) — pure functions, no DB access.
 *
 * Rules implemented:
 *  - Runs 0-6 off the bat; boundaries (4) and sixes (6) tracked per batsman
 *  - WIDE: +1 (or more) team extra, never a legal ball, no ball faced by the
 *    batsman; only STUMPED / RUN_OUT dismissals are possible
 *  - NO_BALL: +1 team extra (plus any runs off the bat / byes), never legal;
 *    batsman faces it; only RUN_OUT is out
 *  - BYE / LEG_BYE: team extras, legal delivery, count neither for the
 *    batsman's runs nor against the bowler
 *  - Overs and run rate use LEGAL deliveries only
 *  - Bowler is credited with wickets except RUN_OUT; wides/no-balls count
 *    against the bowler's figures, byes/leg-byes don't
 *  - Strike rotates on odd total runs and at the end of every over
 */

const EXTRA_TYPES = ['WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'];
const WICKET_KINDS = ['BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET'];
const WICKETS_CREDITED_TO_BOWLER = ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'HIT_WICKET'];

// ---------------------------------------------------------------------------
// Delivery validation — every ball written to the DB must satisfy these rules
// ---------------------------------------------------------------------------

function validateDelivery(data) {
  const err = (msg) => {
    throw Object.assign(new Error(msg), { status: 400 });
  };
  const { runs = 0, extras = 0, extraType = null, isWicket = false, wicketKind = null } = data;

  if (!Number.isInteger(runs) || runs < 0 || runs > 6) err('runs must be an integer between 0 and 6');
  if (!Number.isInteger(extras) || extras < 0 || extras > 7) err('extras must be an integer between 0 and 7');
  if (extraType !== null && !EXTRA_TYPES.includes(extraType)) err(`extraType must be one of: ${EXTRA_TYPES.join(', ')}`);
  if (isWicket && (!wicketKind || !WICKET_KINDS.includes(wicketKind))) err(`wicketKind must be one of: ${WICKET_KINDS.join(', ')}`);
  if (!isWicket && wicketKind) err('wicketKind must be null when isWicket is false');

  // Legality is derived from the extra type; an explicit mismatch is rejected.
  const expectedLegal = !(extraType === 'WIDE' || extraType === 'NO_BALL');
  if (data.isLegal != null && data.isLegal !== expectedLegal) {
    err(
      expectedLegal
        ? `a ${extraType ? extraType.toLowerCase().replace('_', ' ') : 'normal'} delivery is legal`
        : `a ${extraType.toLowerCase().replace('_', ' ')} is never a legal delivery`
    );
  }

  switch (extraType) {
    case 'WIDE':
      if (runs !== 0) err('no runs off the bat on a wide');
      if (extras < 1) err('a wide must have at least 1 extra');
      if (isWicket && !['STUMPED', 'RUN_OUT'].includes(wicketKind)) {
        err(`a batsman cannot be out ${wicketKind} off a wide`);
      }
      break;
    case 'NO_BALL':
      if (extras < 1) err('a no-ball must have at least 1 extra');
      if (isWicket && wicketKind !== 'RUN_OUT') err(`a batsman cannot be out ${wicketKind} off a no-ball`);
      break;
    case 'BYE':
    case 'LEG_BYE':
      if (runs !== 0) err(`no runs off the bat on a ${extraType.toLowerCase()}`);
      if (extras < 1) err(`a ${extraType.toLowerCase()} must have at least 1 extra`);
      if (isWicket && wicketKind !== 'RUN_OUT') err(`a batsman cannot be out ${wicketKind} off a ${extraType.toLowerCase()}`);
      break;
    default:
      if (extras !== 0) err('extras require an extraType');
  }
}

/** Default legality for a delivery when the caller doesn't specify it. */
const defaultIsLegal = (extraType) => !(extraType === 'WIDE' || extraType === 'NO_BALL');

// ---------------------------------------------------------------------------
// Per-ball derivations
// ---------------------------------------------------------------------------

const isLegalDelivery = (ball) => ball.isLegal === true;
const totalRuns = (ball) => ball.runs + ball.extras;

/** Runs charged to the bowler: bat runs + wides + no-ball penalties. */
function bowlerRunsConceded(ball) {
  if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') return 0;
  return totalRuns(ball);
}

const bowlerCreditedWicket = (ball) =>
  ball.isWicket && WICKET_KINDS.includes(ball.wicketKind);

/** A ball faced counts for the batsman except on wides. */
const countsAsBallFaced = (ball) => ball.extraType !== 'WIDE';

/**
 * Strike rotates on odd runs ACTUALLY RUN — the penalty run on a
 * wide/no-ball never rotates strike by itself.
 */
function shouldSwapStrike(ball) {
  switch (ball.extraType) {
    case 'WIDE':
      return (ball.extras - 1) % 2 === 1; // extra wide runs beyond the penalty
    case 'NO_BALL':
      return ball.runs % 2 === 1; // runs off the bat only
    case 'BYE':
    case 'LEG_BYE':
      return ball.extras % 2 === 1;
    default:
      return ball.runs % 2 === 1;
  }
}

// ---------------------------------------------------------------------------
// Aggregations
// ---------------------------------------------------------------------------

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

/** Match/innings totals from a list of deliveries. */
function computeScorecard(balls) {
  const runs = balls.reduce((sum, b) => sum + totalRuns(b), 0);
  const wickets = balls.filter((b) => b.isWicket).length;
  const legalBalls = balls.filter(isLegalDelivery).length;
  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls > 0 ? Number(((runs / legalBalls) * 6).toFixed(2)) : 0,
  };
}

/** Per-batsman figures: runs, balls faced, 4s, 6s, strike rate, dismissal. */
function computeBattingStats(balls) {
  const stats = new Map();
  for (const ball of balls) {
    if (!stats.has(ball.batsmanId)) {
      stats.set(ball.batsmanId, {
        batsmanId: ball.batsmanId,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        dismissal: null,
      });
    }
    const s = stats.get(ball.batsmanId);
    s.runs += ball.runs;
    if (countsAsBallFaced(ball)) s.ballsFaced += 1;
    if (ball.runs === 4) s.fours += 1;
    if (ball.runs === 6) s.sixes += 1;
    if (ball.isWicket) s.dismissal = ball.wicketKind;
  }
  return [...stats.values()].map((s) => ({
    ...s,
    strikeRate: s.ballsFaced > 0 ? Number(((s.runs / s.ballsFaced) * 100).toFixed(1)) : 0,
  }));
}

/** Per-bowler figures: overs (legal only), runs conceded, wickets, economy, maidens. */
function computeBowlingStats(balls) {
  const stats = new Map();
  const overRuns = new Map(); // `${bowlerId}:${overId}` -> conceded (maiden check)

  for (const ball of balls) {
    if (!stats.has(ball.bowlerId)) {
      stats.set(ball.bowlerId, {
        bowlerId: ball.bowlerId,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
      });
    }
    const s = stats.get(ball.bowlerId);
    if (isLegalDelivery(ball)) s.legalBalls += 1;
    s.runsConceded += bowlerRunsConceded(ball);
    if (bowlerCreditedWicket(ball)) s.wickets += 1;

    const key = `${ball.bowlerId}:${ball.overId}`;
    overRuns.set(key, (overRuns.get(key) || 0) + bowlerRunsConceded(ball));
  }

  // Maidens: completed overs (6 legal balls) with zero bowler-conceded runs.
  const overLegal = new Map();
  for (const ball of balls) {
    if (!isLegalDelivery(ball)) continue;
    const key = `${ball.bowlerId}:${ball.overId}`;
    overLegal.set(key, (overLegal.get(key) || 0) + 1);
  }

  return [...stats.values()].map((s) => {
    const maidens = [...overRuns.keys()].filter(
      (key) =>
        key.startsWith(`${s.bowlerId}:`) &&
        overRuns.get(key) === 0 &&
        (overLegal.get(key) || 0) === 6
    ).length;
    return {
      ...s,
      overs: formatOvers(s.legalBalls),
      maidens,
      economy: s.legalBalls > 0 ? Number(((s.runsConceded / s.legalBalls) * 6).toFixed(2)) : 0,
    };
  });
}

module.exports = {
  EXTRA_TYPES,
  WICKET_KINDS,
  validateDelivery,
  defaultIsLegal,
  isLegalDelivery,
  totalRuns,
  bowlerRunsConceded,
  bowlerCreditedWicket,
  countsAsBallFaced,
  shouldSwapStrike,
  formatOvers,
  computeScorecard,
  computeBattingStats,
  computeBowlingStats,
};
