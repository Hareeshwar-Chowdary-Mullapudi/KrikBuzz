const prisma = require('../config/prisma');
const env = require('../config/env');
const ballService = require('./ball.service');

/**
 * Predictions (M4): fans pick a runs bucket for the next over before it
 * begins. One per fan per over (enforced by a unique constraint), locked
 * once the over starts. Scoring: 10 pts exact bucket, 3 pts adjacent.
 *
 * The demo match replays the same overs in every cycle, so locks, uniqueness
 * and settlement apply to the current cycle. The leaderboard adds up all cycles.
 */

const BUCKETS = ['0-5', '6-10', '11+'];

function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function pointsFor(predicted, actual) {
  const diff = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return diff === 0 ? 10 : diff === 1 ? 3 : 0;
}

/** Current demo cycle; non-simulated matches have a single cycle. */
async function currentCycle(matchId) {
  const state = await prisma.simulatorState.findUnique({
    where: { matchId },
    select: { cycle: true, cycleStartSeq: true },
  });
  return state ?? { cycle: 1, cycleStartSeq: 0 };
}

async function createPrediction(user, matchId, { innings, over, bucket }) {
  if (!BUCKETS.includes(bucket)) {
    throw Object.assign(new Error(`bucket must be one of: ${BUCKETS.join(', ')}`), { status: 400 });
  }
  if (!Number.isInteger(innings) || !Number.isInteger(over) || innings < 1 || innings > 2 || over < 1) {
    throw Object.assign(new Error('innings (1-2) and over must be positive integers'), { status: 400 });
  }

  if (over > env.maxOvers) {
    throw Object.assign(new Error(`An innings has only ${env.maxOvers} overs`), { status: 400 });
  }

  // Lock check: the over must not have started yet.
  const { cycle, cycleStartSeq } = await currentCycle(matchId);
  const latest = await ballService.getLatestBall(matchId);
  if (latest && latest.seq > cycleStartSeq) {
    const latestInnings = latest.inningsNumber ?? latest.innings?.number;
    const latestOver = latest.overNumber ?? latest.over?.number;
    if (latestInnings > innings || (latestInnings === innings && latestOver >= over)) {
      throw Object.assign(new Error('Predictions are locked — that over has already started'), {
        status: 409,
      });
    }
  }

  try {
    return await prisma.prediction.create({
      data: { userId: user.id, matchId, cycle, inningsNumber: innings, overNumber: over, bucket },
    });
  } catch (err) {
    if (err.code === 'P2002') {
      throw Object.assign(new Error('You already predicted this over'), { status: 409 });
    }
    throw err;
  }
}

/** Called when an over completes to settle its predictions. */
async function settleOver(matchId, inningsNumber, overNumber) {
  const { cycle, cycleStartSeq } = await currentCycle(matchId);
  const balls = await prisma.ball.findMany({
    where: { matchId, seq: { gt: cycleStartSeq }, innings: { number: inningsNumber }, over: { number: overNumber } },
  });
  const runs = balls.reduce((sum, b) => sum + b.runs + b.extras, 0);
  const actual = bucketForRuns(runs);

  const predictions = await prisma.prediction.findMany({
    where: { matchId, cycle, inningsNumber, overNumber },
  });
  await Promise.all(
    predictions.map((p) =>
      prisma.prediction.update({
        where: { id: p.id },
        data: { points: pointsFor(p.bucket, actual) },
      })
    )
  );
  return { actual, runs, settled: predictions.length };
}

/**
 * If `ball` completed an over (6th legal delivery), settle that over's
 * predictions and return { innings, over, runs, actual, settled, leaderboard }.
 * Returns null for any other ball. Called after every recorded ball so the
 * leaderboard updates the moment an over finishes.
 */
async function settleOverIfComplete(matchId, ball) {
  if (!ball?.isLegal || ball.ballInOver !== 6) return null;
  const result = await settleOver(matchId, ball.inningsNumber, ball.overNumber);
  const leaderboard = await getLeaderboard(matchId);
  return {
    innings: ball.inningsNumber,
    over: ball.overNumber,
    ...result,
    leaderboard,
  };
}

async function getLeaderboard(matchId) {
  const grouped = await prisma.prediction.groupBy({
    by: ['userId'],
    where: { matchId, points: { not: null } },
    _sum: { points: true },
    _count: { id: true },
    orderBy: { _sum: { points: 'desc' } },
    take: 50,
  });

  const users = await prisma.user.findMany({
    where: { id: { in: grouped.map((g) => g.userId) } },
    select: { id: true, name: true },
  });
  const nameById = Object.fromEntries(users.map((u) => [u.id, u.name]));

  return grouped.map((g, i) => ({
    rank: i + 1,
    userId: g.userId,
    name: nameById[g.userId] ?? 'Unknown fan',
    points: g._sum.points ?? 0,
    predictions: g._count.id,
  }));
}

module.exports = { createPrediction, settleOver, settleOverIfComplete, getLeaderboard, bucketForRuns, pointsFor };
