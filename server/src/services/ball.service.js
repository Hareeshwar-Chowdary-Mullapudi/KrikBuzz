const prisma = require('../config/prisma');
const scoring = require('./scoring.service');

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
 *         extras, extraType, isLegal, isWicket, wicketKind, meta? }
 * `meta` carries delivery/shot attributes (line, length, movement, shot) —
 * the only source commentary may describe. Null for manual balls.
 * Returns the stored ball (flattened).
 */
async function recordBall(matchId, data) {
  // Cricket rules are enforced before anything touches the DB (M2).
  scoring.validateDelivery(data);

  // Two writers (simulator tick + admin simulate) can read the same max seq
  // concurrently; the unique (matchId, seq) constraint rejects the loser with
  // P2002. Retry with a freshly-read seq instead of dropping the delivery.
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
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
            isLegal: data.isLegal ?? scoring.defaultIsLegal(data.extraType ?? null),
            isWicket: data.isWicket ?? false,
            wicketKind: data.wicketKind ?? null,
            meta: data.meta ?? null,
          },
          include: ballInclude,
        });
      });
      return flatten(created);
    } catch (err) {
      if (err.code === 'P2002' && attempt < MAX_ATTEMPTS) continue; // seq race — retry
      throw err;
    }
  }
  throw new Error('unreachable');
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

/** Where the current demo cycle begins (0 for non-simulated matches). */
async function getCycleStartSeq(matchId) {
  const state = await prisma.simulatorState.findUnique({
    where: { matchId },
    select: { cycleStartSeq: true },
  });
  return state?.cycleStartSeq ?? 0;
}

/**
 * Derive the scorecard from stored balls via the scoring engine —
 * always accurate to the ball, overs from legal deliveries only.
 * `sinceSeq` scopes it to the current demo cycle.
 */
async function getScorecard(matchId, inningsNumber = null, sinceSeq = 0) {
  const inningsFilter = inningsNumber
    ? { innings: { number: inningsNumber } }
    : {};
  const balls = await prisma.ball.findMany({
    where: { matchId, seq: { gt: sinceSeq }, ...inningsFilter },
  });

  return {
    ...scoring.computeScorecard(balls),
    innings: inningsNumber ?? undefined,
  };
}

/**
 * Live summary for display: the scorecard of the CURRENT innings only
 * (never both innings aggregated), scoped to the current demo cycle.
 * Returns { innings, ...scorecard } — innings defaults to 1 before play.
 */
async function getLiveSummary(matchId) {
  const cycleStartSeq = await getCycleStartSeq(matchId);
  const latest = await prisma.ball.findFirst({
    where: { matchId, seq: { gt: cycleStartSeq } },
    orderBy: { seq: 'desc' },
    select: { innings: { select: { number: true } } },
  });
  const innings = latest?.innings?.number ?? 1;
  const scorecard = await getScorecard(matchId, innings, cycleStartSeq);
  return { innings, ...scorecard };
}

/**
 * Full player statistics for a match (optionally one innings):
 * batting card + bowling card with player names attached.
 * `sinceSeq` scopes it to the current demo cycle (like getScorecard).
 */
async function getPlayerStats(matchId, inningsNumber = null, sinceSeq = 0) {
  const inningsFilter = inningsNumber
    ? { innings: { number: inningsNumber } }
    : {};
  const balls = await prisma.ball.findMany({
    where: { matchId, seq: { gt: sinceSeq }, ...inningsFilter },
    orderBy: { seq: 'asc' },
  });

  const playerIds = new Set();
  balls.forEach((b) => {
    playerIds.add(b.batsmanId);
    playerIds.add(b.bowlerId);
  });
  const players = await prisma.player.findMany({
    where: { id: { in: [...playerIds] } },
    select: { id: true, name: true },
  });
  const nameById = Object.fromEntries(players.map((p) => [p.id, p.name]));

  const batting = scoring
    .computeBattingStats(balls)
    .map((s) => ({ ...s, name: nameById[s.batsmanId] ?? 'Unknown' }))
    .sort((a, b) => b.runs - a.runs);
  const bowling = scoring
    .computeBowlingStats(balls)
    .map((s) => ({ ...s, name: nameById[s.bowlerId] ?? 'Unknown' }))
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

  return { batting, bowling };
}

module.exports = {
  recordBall,
  getBallsSince,
  getLatestBall,
  getScorecard,
  getLiveSummary,
  getCycleStartSeq,
  getPlayerStats,
  getNextSeq,
  saveCommentary,
};
