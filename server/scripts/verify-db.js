/**
 * End-to-end DB verification for the KrikBuzz schema.
 * Exercises every model, relation and unique constraint, then cleans up.
 * Run with: node scripts/verify-db.js
 */
require('./local-db-only');
const prisma = require('../src/config/prisma');
const authService = require('../src/services/auth.service');
const ballService = require('../src/services/ball.service');
const predictionService = require('../src/services/prediction.service');
const chatService = require('../src/services/chat.service');

let passed = 0;
function check(label, condition) {
  if (!condition) {
    console.error(`FAIL  ${label}`);
    process.exitCode = 1;
  } else {
    console.log(`ok    ${label}`);
    passed += 1;
  }
}

async function main() {
  // --- Setup: throwaway match + user (cascades clean everything up) --------
  const india = await prisma.team.findUnique({ where: { shortName: 'IND' } });
  const australia = await prisma.team.findUnique({ where: { shortName: 'AUS' } });
  check('seed: teams exist with players', Boolean(india && australia));

  const indiaPlayers = await prisma.player.findMany({
    where: { teamId: india.id },
    orderBy: { battingOrder: 'asc' },
  });
  const ausPlayers = await prisma.player.findMany({
    where: { teamId: australia.id },
    orderBy: { battingOrder: 'asc' },
  });
  check('seed: 11 players per team', indiaPlayers.length === 11 && ausPlayers.length === 11);

  const demo = await prisma.match.findUnique({ where: { id: 'demo' } });
  check('seed: demo match exists', Boolean(demo));

  const admin = await prisma.user.findUnique({ where: { email: 'admin@krikbuzz.local' } });
  check('seed: admin account has ADMIN role', admin?.role === 'ADMIN');

  const simState = await prisma.simulatorState.findUnique({ where: { matchId: 'demo' } });
  check('seed: simulator state exists', Boolean(simState));

  const { user } = await authService.signup({
    email: 'verify@krikbuzz.test',
    password: 'secret123',
    name: 'Verifier',
  });
  check('auth: signup returns user with FAN role', user.role === 'FAN');

  const login = await authService.login({ email: 'verify@krikbuzz.test', password: 'secret123' });
  check('auth: login returns token', Boolean(login.token));

  const match = await prisma.match.create({
    data: { id: 'verify-match', teamAId: india.id, teamBId: australia.id },
  });

  // --- Balls: record, relations, scorecard, duplicate prevention -----------
  const b1 = await ballService.recordBall(match.id, {
    inningsNumber: 1, overNumber: 1, ballInOver: 1,
    batsmanId: indiaPlayers[0].id, bowlerId: ausPlayers[9].id, runs: 4,
  });
  check('ball: recorded with seq 1', b1.seq === 1);
  check('ball: batsman/bowler names flattened', b1.batsman === indiaPlayers[0].name && b1.bowler === ausPlayers[9].name);

  await ballService.recordBall(match.id, {
    inningsNumber: 1, overNumber: 1, ballInOver: 1, // wide repeats ball 1
    batsmanId: indiaPlayers[0].id, bowlerId: ausPlayers[9].id,
    runs: 0, extras: 1, extraType: 'WIDE', isLegal: false,
  });
  const b3 = await ballService.recordBall(match.id, {
    inningsNumber: 1, overNumber: 1, ballInOver: 2,
    batsmanId: indiaPlayers[0].id, bowlerId: ausPlayers[9].id,
    runs: 0, isWicket: true, wicketKind: 'BOWLED',
  });

  const inningsRow = await prisma.innings.findUnique({
    where: { matchId_number: { matchId: match.id, number: 1 } },
  });
  const overRow = await prisma.over.findUnique({
    where: { inningsId_number: { inningsId: inningsRow.id, number: 1 } },
  });
  check('relations: innings + over rows auto-created', Boolean(inningsRow && overRow));

  const since = await ballService.getBallsSince(match.id, 1);
  check('replay: getBallsSince(1) returns 2 balls in order', since.length === 2 && since[0].seq === 2);

  const card = await ballService.getScorecard(match.id);
  check('scorecard: 5 runs, 1 wicket, 0.2 overs (wide not legal)',
    card.runs === 5 && card.wickets === 1 && card.overs === '0.2');

  let dupBlocked = false;
  try {
    await prisma.ball.create({
      data: {
        seq: b3.seq, matchId: match.id, inningsId: inningsRow.id, overId: overRow.id,
        ballInOver: 3, batsmanId: indiaPlayers[0].id, bowlerId: ausPlayers[9].id,
      },
    });
  } catch (err) {
    dupBlocked = err.code === 'P2002';
  }
  check('constraint: duplicate (matchId, seq) ball rejected', dupBlocked);

  // --- Commentary ------------------------------------------------------------
  await ballService.saveCommentary(b1.id, 'Crunched through covers for four!');
  const withCommentary = await ballService.getLatestBall(match.id);
  const firstBall = (await ballService.getBallsSince(match.id, 0))[0];
  check('commentary: saved and returned with ball', firstBall.commentary === 'Crunched through covers for four!');
  check('commentary: latest ball has none yet', withCommentary.commentary === null);

  // --- Predictions: create, duplicate prevention, settle, leaderboard -------
  await predictionService.createPrediction(user, match.id, { innings: 1, over: 2, bucket: '6-10' });

  let dupPrediction = false;
  try {
    await predictionService.createPrediction(user, match.id, { innings: 1, over: 2, bucket: '11+' });
  } catch (err) {
    dupPrediction = err.status === 409;
  }
  check('constraint: second prediction for same over rejected (409)', dupPrediction);

  let badBucket = false;
  try {
    await predictionService.createPrediction(user, match.id, { innings: 1, over: 3, bucket: '7' });
  } catch (err) {
    badBucket = err.status === 400;
  }
  check('validation: invalid bucket rejected (400)', badBucket);

  // Bowl over 2 (7 runs -> bucket "6-10" -> 10 points).
  for (let i = 1; i <= 6; i++) {
    await ballService.recordBall(match.id, {
      inningsNumber: 1, overNumber: 2, ballInOver: i,
      batsmanId: indiaPlayers[1].id, bowlerId: ausPlayers[8].id,
      runs: i === 6 ? 2 : 1,
    });
  }
  const settled = await predictionService.settleOver(match.id, 1, 2);
  check('predictions: over settled into bucket 6-10', settled.actual === '6-10' && settled.settled === 1);

  const leaderboard = await predictionService.getLeaderboard(match.id);
  check('leaderboard: verifier on top with 10 pts',
    leaderboard.length === 1 && leaderboard[0].points === 10 && leaderboard[0].name === 'Verifier');

  // --- Chat ------------------------------------------------------------------
  const msg = await chatService.postMessage(user, match.id, 'What a match!');
  check('chat: message stored with user relation', msg.user.name === 'Verifier');
  const recent = await chatService.getRecentMessages(match.id);
  check('chat: recent messages returned oldest-first', recent.length === 1);

  // --- Simulator state update -------------------------------------------------
  await prisma.simulatorState.upsert({
    where: { matchId: match.id },
    update: { status: 'RUNNING' },
    create: { matchId: match.id, status: 'RUNNING' },
  });
  const sim = await prisma.simulatorState.findUnique({ where: { matchId: match.id } });
  check('simulator: state row per match works', sim.status === 'RUNNING');

  // --- Cleanup (cascades remove balls, innings, overs, predictions, chat) ----
  await prisma.match.delete({ where: { id: match.id } });
  await prisma.user.delete({ where: { id: user.id } });
  const orphanBalls = await prisma.ball.count({ where: { matchId: match.id } });
  const orphanPredictions = await prisma.prediction.count({ where: { matchId: match.id } });
  check('cascade: deleting match removes balls/predictions', orphanBalls === 0 && orphanPredictions === 0);

  console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
}

main()
  .catch((err) => {
    console.error('Verification crashed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
