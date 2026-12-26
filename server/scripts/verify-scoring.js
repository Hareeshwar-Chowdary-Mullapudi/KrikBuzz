/**
 * Cricket scoring engine verification.
 * Scripts two overs covering every delivery type, then asserts that the
 * DB-derived score and player statistics match hand-computed expectations,
 * and that illegal delivery combinations are rejected.
 * Run with: node scripts/verify-scoring.js
 */
require('./local-db-only');
const prisma = require('../src/config/prisma');
const ballService = require('../src/services/ball.service');
const scoring = require('../src/services/scoring.service');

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

async function main() {
  const india = await prisma.team.findUnique({ where: { shortName: 'IND' } });
  const australia = await prisma.team.findUnique({ where: { shortName: 'AUS' } });
  const bat = await prisma.player.findMany({ where: { teamId: india.id }, orderBy: { battingOrder: 'asc' } });
  const bowl = await prisma.player.findMany({ where: { teamId: australia.id }, orderBy: { battingOrder: 'asc' } });

  const S = bat[0].id; // striker (R. Sharma)
  const N = bat[1].id; // non-striker (S. Gill)
  const S2 = bat[2].id; // next man in (V. Kohli)
  const B1 = bowl[7].id; // bowler over 1 (P. Cummins)
  const B2 = bowl[8].id; // bowler over 2 (M. Starc)

  const match = await prisma.match.create({
    data: { id: 'verify-scoring', teamAId: india.id, teamBId: australia.id },
  });
  const mid = match.id;
  const ball = (overNumber, ballInOver, batsmanId, bowlerId, extra) =>
    ballService.recordBall(mid, { inningsNumber: 1, overNumber, ballInOver, batsmanId, bowlerId, ...extra });

  // --- Over 1: every delivery type -----------------------------------------
  await ball(1, 1, S, B1, { runs: 4, isLegal: true });                                    // boundary
  await ball(1, 2, S, B1, { runs: 6, isLegal: true });                                    // six
  await ball(1, 3, S, B1, { runs: 0, extras: 1, extraType: 'WIDE', isLegal: false });     // wide
  await ball(1, 3, S, B1, { runs: 1, isLegal: true });                                    // 1 run, swap
  await ball(1, 4, N, B1, { runs: 2, extras: 1, extraType: 'NO_BALL', isLegal: false });  // no-ball + 2
  await ball(1, 4, N, B1, { runs: 0, extras: 2, extraType: 'BYE', isLegal: true });       // 2 byes
  await ball(1, 5, N, B1, { runs: 0, extras: 1, extraType: 'LEG_BYE', isLegal: true });   // 1 leg bye, swap
  await ball(1, 6, S, B1, { runs: 0, isLegal: true, isWicket: true, wicketKind: 'BOWLED' }); // bowled

  // --- Over 2: maiden --------------------------------------------------------
  for (let i = 1; i <= 6; i++) {
    await ball(2, i, S2, B2, { runs: 0, isLegal: true });
  }

  // --- Team totals: DB score must equal the deliveries -----------------------
  const rawBalls = await prisma.ball.findMany({ where: { matchId: mid }, orderBy: { seq: 'asc' } });
  check('store: 14 deliveries stored with seq 1..14',
    rawBalls.length === 14 && rawBalls.every((b, i) => b.seq === i + 1),
    `got ${rawBalls.length} balls, seqs: ${rawBalls.map((b) => b.seq).join(',')}`);

  const engineCard = scoring.computeScorecard(rawBalls);
  const dbCard = await ballService.getScorecard(mid);
  check('invariant: DB scorecard === engine scorecard from raw deliveries',
    JSON.stringify(engineCard) === JSON.stringify({ ...dbCard, innings: undefined }));

  // Hand-computed: runs 4+6+1w+1+3nb+2b+1lb+0 = 18, 1 wicket, 12 legal balls
  check('scorecard: 18 runs', dbCard.runs === 18, `got ${dbCard.runs}`);
  check('scorecard: 1 wicket', dbCard.wickets === 1);
  check('scorecard: overs 2.0 (wide + no-ball not counted)', dbCard.overs === '2.0', `got ${dbCard.overs}`);
  check('scorecard: run rate 9.00', dbCard.runRate === 9);

  // --- Batting stats -----------------------------------------------------------
  const stats = await ballService.getPlayerStats(mid);
  const striker = stats.batting.find((b) => b.batsmanId === S);
  const nonStriker = stats.batting.find((b) => b.batsmanId === N);
  const newMan = stats.batting.find((b) => b.batsmanId === S2);

  check('batting: striker 11 runs off 4 balls (wide not faced)',
    striker.runs === 11 && striker.ballsFaced === 4, JSON.stringify(striker));
  check('batting: striker 1 four, 1 six, SR 275.0, out bowled',
    striker.fours === 1 && striker.sixes === 1 && striker.strikeRate === 275 && striker.dismissal === 'BOWLED');
  check('batting: non-striker 2 runs off 3 balls (no-ball faced, byes not his runs)',
    nonStriker.runs === 2 && nonStriker.ballsFaced === 3, JSON.stringify(nonStriker));
  check('batting: new man 0 off 6', newMan.runs === 0 && newMan.ballsFaced === 6);

  // --- Bowling stats -----------------------------------------------------------
  const b1 = stats.bowling.find((b) => b.bowlerId === B1);
  const b2 = stats.bowling.find((b) => b.bowlerId === B2);
  check('bowling: B1 1.0 over, 15 conceded (byes/leg-byes excluded), 1 wicket, econ 15.00',
    b1.overs === '1.0' && b1.runsConceded === 15 && b1.wickets === 1 && b1.economy === 15,
    JSON.stringify(b1));
  check('bowling: B2 1.0 over, 0 conceded, 1 maiden, econ 0.00',
    b2.overs === '1.0' && b2.runsConceded === 0 && b2.maidens === 1 && b2.economy === 0,
    JSON.stringify(b2));

  // --- Strike rotation rules ---------------------------------------------------
  check('rule: odd run swaps', scoring.shouldSwapStrike({ runs: 1, extras: 0, extraType: null }) === true);
  check('rule: wide penalty alone does not swap', scoring.shouldSwapStrike({ runs: 0, extras: 1, extraType: 'WIDE' }) === false);
  check('rule: wide + 1 run swaps', scoring.shouldSwapStrike({ runs: 0, extras: 2, extraType: 'WIDE' }) === true);
  check('rule: no-ball + 1 off the bat swaps', scoring.shouldSwapStrike({ runs: 1, extras: 1, extraType: 'NO_BALL' }) === true);
  check('rule: no-ball penalty alone does not swap', scoring.shouldSwapStrike({ runs: 0, extras: 1, extraType: 'NO_BALL' }) === false);
  check('rule: odd bye swaps', scoring.shouldSwapStrike({ runs: 0, extras: 1, extraType: 'BYE' }) === true);

  // --- Illegal combinations rejected ---------------------------------------------
  const rejects = [
    ['wide with runs off the bat', { runs: 2, extras: 1, extraType: 'WIDE', isLegal: false }],
    ['bowled off a wide', { runs: 0, extras: 1, extraType: 'WIDE', isLegal: false, isWicket: true, wicketKind: 'BOWLED' }],
    ['caught off a no-ball', { runs: 0, extras: 1, extraType: 'NO_BALL', isLegal: false, isWicket: true, wicketKind: 'CAUGHT' }],
    ['bye with runs off the bat', { runs: 1, extras: 1, extraType: 'BYE', isLegal: true }],
    ['extras without extraType', { runs: 0, extras: 1, extraType: null, isLegal: true }],
    ['wicketKind without wicket', { runs: 0, isLegal: true, isWicket: false, wicketKind: 'BOWLED' }],
    ['wide marked legal', { runs: 0, extras: 1, extraType: 'WIDE', isLegal: true }],
  ];
  for (const [label, data] of rejects) {
    let rejected = false;
    try {
      await ballService.recordBall(mid, {
        inningsNumber: 1, overNumber: 3, ballInOver: 1, batsmanId: S, bowlerId: B1, ...data,
      });
    } catch (err) {
      rejected = err.status === 400;
    }
    check(`validation: ${label} rejected (400)`, rejected);
  }

  // --- Replay endpoint ordering --------------------------------------------------
  const since5 = await ballService.getBallsSince(mid, 5);
  check('replay: balls after seq 5 arrive in order',
    since5.length === 9 && since5.every((b, i) => b.seq === 6 + i));

  // --- Cleanup ---------------------------------------------------------------------
  await prisma.match.delete({ where: { id: mid } });
  const orphans = await prisma.ball.count({ where: { matchId: mid } });
  check('cleanup: match + deliveries cascaded away', orphans === 0);

  console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
}

main()
  .catch((err) => {
    console.error('Verification crashed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
