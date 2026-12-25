const prisma = require('../config/prisma');

/**
 * Ball + scorecard data access.
 *
 * Every delivery is stored under Match -> Innings -> Over -> Ball with a
 * per-match sequence number (M2). The (matchId, seq) unique constraint plus
 * transaction-based seq assignment prevents duplicate balls even with
 * concurrent writers. `seq` powers both polling (?since=seq) and WS
 * reconnect replay.
 */

const ballInclude = {
  batsman: { select: { id: true, name: true } },
  bowler: { select: { id: true, name: true } },
  innings: { select: { number: true } },
  over: { select: { number: true } },
  commentary: { select: { text: true } },
};

/** Flatten relations into the wire shape clients expect. */
function flatten(ball) {
  if (!ball) return null;
  const { batsman, bowler, innings, over, commentary, ...rest } = ball;
  return {
    ...rest,
    inningsNumber: innings?.number ?? null,
    overNumber: over?.number ?? null,
    batsman: batsman?.name ?? null,
    bowler: bowler?.name ?? null,
    commentary: commentary?.text ?? null,
  };
}

async function getNextSeq(matchId, tx) {
  const last = await tx.ball.findFirst({
    where: { matchId },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });
  return (last?.seq ?? 0) + 1;
}

/** Find or create the innings row for (matchId, number). */
async function ensureInnings(tx, match, number) {
  const battingTeamId = number === 1 ? match.teamAId : match.teamBId;
  const bowlingTeamId = number === 1 ? match.teamBId : match.teamAId;
  return tx.innings.upsert({
    where: { matchId_number: { matchId: match.id, number } },
    update: {},
    create: { matchId: match.id, number, battingTeamId, bowlingTeamId },
  });
}

/** Find or create the over row for (inningsId, number). */
async function ensureOver(tx, inningsId, number, bowlerId) {
  return tx.over.upsert({
    where: { inningsId_number: { inningsId, number } },
    update: {},
    create: { inningsId, number, bowlerId },
  });
}

/**
 * Persist a ball with the next sequence number.
 * data: { inningsNumber, overNumber, ballInOver, batsmanId, bowlerId, runs,
 *         extras, extraType, isLegal, isWicket, wicketKind }
 * Returns the stored ball (flattened).
 */
async function recordBall(matchId, data) {
  const created = await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match) throw Object.assign(new Error(`Match not found: ${matchId}`), { status: 404 });

    const innings = await ensureInnings(tx, match, data.inningsNumber);
    const over = await ensureOver(tx, innings.id, data.overNumber, data.bowlerId);
    const seq = await getNextSeq(matchId, tx);

    return tx.ball.create({
      data: {
        seq,
        matchId,
        inningsId: innings.id,
        overId: over.id,
        ballInOver: data.ballInOver,
        batsmanId: data.batsmanId,
        bowlerId: data.bowlerId,
        runs: data.runs ?? 0,
        extras: data.extras ?? 0,
        extraType: data.extraType ?? null,
        isLegal: data.isLegal ?? true,
        isWicket: data.isWicket ?? false,
        wicketKind: data.wicketKind ?? null,
      },
      include: ballInclude,
    });
  });
  return flatten(created);
}

/** Every ball after `since` (exclusive), in order. Used by polling + replay. */
async function getBallsSince(matchId, since = 0) {
  const balls = await prisma.ball.findMany({
    where: { matchId, seq: { gt: since } },
    orderBy: { seq: 'asc' },
    include: ballInclude,
  });
  return balls.map(flatten);
}

async function getLatestBall(matchId) {
  const ball = await prisma.ball.findFirst({
    where: { matchId },
    orderBy: { seq: 'desc' },
    include: ballInclude,
  });
  return flatten(ball);
}

/** Attach (or replace) the AI commentary line for a ball. */
async function saveCommentary(ballId, text, model = null) {
  return prisma.commentary.upsert({
    where: { ballId },
    update: { text, model },
    create: { ballId, text, model },
  });
}

/**
 * Derive the scorecard from stored balls — always accurate to the ball.
 * Overs count legal deliveries only.
 */
async function getScorecard(matchId, inningsNumber = null) {
  const inningsFilter = inningsNumber
    ? { innings: { number: inningsNumber } }
    : {};
  const balls = await prisma.ball.findMany({ where: { matchId, ...inningsFilter } });

  const runs = balls.reduce((sum, b) => sum + b.runs + b.extras, 0);
  const wickets = balls.filter((b) => b.isWicket).length;
  const legalBalls = balls.filter((b) => b.isLegal).length;
  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
  const runRate = legalBalls > 0 ? Number(((runs / legalBalls) * 6).toFixed(2)) : 0;

  return {
    runs,
    wickets,
    overs,
    legalBalls,
    runRate,
    innings: inningsNumber ?? undefined,
  };
}

module.exports = {
  recordBall,
  getBallsSince,
  getLatestBall,
  getScorecard,
  getNextSeq,
  saveCommentary,
};
