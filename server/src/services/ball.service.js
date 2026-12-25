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
  commentary: { select: { text: true } },
};

/** Flatten player/commentary relations into the wire shape clients expect. */
function flatten(ball) {
  if (!ball) return null;
  const { batsman, bowler, commentary, ...rest } = ball;
  return {
    ...rest,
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
 * data: { inningsNumber, overNumber, ballInOver, ba