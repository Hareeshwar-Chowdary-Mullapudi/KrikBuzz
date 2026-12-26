/**
 * Verification for innings separation (scoreboard aggregation bug):
 * during innings 2, every surface must show ONLY the chasing team's score.
 *
 *  - GET /matches/:id returns the CURRENT innings scorecard + chase target
 *  - GET /matches (list) summaries are current-innings only
 *  - GET /scorecard?innings=1|2 keeps the two innings strictly separate,
 *    and innings 1 numbers do not change once innings 2 begins
 *  - the frontend scorecardFromBalls() scopes a mixed replay feed
 *    (innings 1 + 2 balls) to the latest innings only
 *
 * Run: node scripts/verify-innings.js
 */
require('./local-db-only');
process.env.SKIP_ENV_VALIDATION = '1';
const path = require('path');
const prisma = require('../src/config/prisma');

const API = process.env.API_URL || 'http://localhost:4000/api';
const MATCH_ID = 'verify-chase';

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) console.log(`  PASS  ${label}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function cleanupMatch() {
  await prisma.commentary.deleteMany({ where: { ball: { matchId: MATCH_ID } } });
  await prisma.simulatorState.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.ball.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.over.deleteMany({ where: { innings: { matchId: MATCH_ID } } });
  await prisma.innings.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: MATCH_ID } });
}

async function main() {
  console.log('Verify innings separation (server on :4000)\n');

  const [india, australia] = await Promise.all([
    prisma.team.findFirst({ where: { name: 'India' }, include: { players: true } }),
    prisma.team.findFirst({ where: { name: 'Australia' }, include: { players: true } }),
  ]);
  await cleanupMatch();
  await prisma.match.create({
    data: { id: MATCH_ID, teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
  });
  const batA = india.players.find((p) => p.battingOrder === 1);
  const bowlA = australia.players.find((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');
  const batB = australia.players.find((p) => p.battingOrder === 1);
  const bowlB = india.players.find((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');

  const admin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@krikbuzz.local', password: 'admin123' },
  });
  if (admin.status !== 200) throw new Error('admin login failed');
  const token = admin.data.token;

  async function bowl(inningsNumber, overNumber, ballInOver, batsmanId, bowlerId, runs, isWicket = false) {
    const r = await api(`/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      token,
      body: { inningsNumber, overNumber, ballInOver, batsmanId, bowlerId, runs, isWicket, wicketKind: isWicket ? 'BOWLED' : null },
    });
    if (r.status !== 201) throw new Error(`simulate failed: ${JSON.stringify(r.data)}`);
    return r.data.ball;
  }

  try {
    // Innings 1: two overs — 1,1,1,1,1,1 (over 1 = 6), 4,0,1,2,1,W (over 2 = 8) = 14 runs, 1 wicket
    const inns1 = [
      [1, 1, 1], [1, 2, 1], [1, 3, 1], [1, 4, 1], [1, 5, 1], [1, 6, 1],
      [2, 1, 4], [2, 2, 0], [2, 3, 1], [2, 4, 2], [2, 5, 1], [2, 6, 0, true],
    ];
    for (const [over, ballInOver, runs, w] of inns1) {
      await bowl(1, over, ballInOver, batA.id, bowlA.id, runs, Boolean(w));
    }

    console.log('-- After innings 1 (14/1 off 2) --');
    let r = await api(`/matches/${MATCH_ID}`);
    check('getMatch shows innings 1 scorecard', r.data.scorecard.innings === 1 && r.data.scorecard.runs === 14 && r.data.scorecard.wickets === 1,
      JSON.stringify(r.data.scorecard));
    check('no target during innings 1', r.data.target === null, `got ${r.data.target}`);

    // Innings break: simulator state carries the target (14 + 1).
    await prisma.simulatorState.create({
      data: { matchId: MATCH_ID, status: 'RUNNING', currentInnings: 2, target: 15 },
    });

    // Innings 2: one over — 4,1,0,2,1,6 = 14 runs, 0 wickets
    const inns2 = [[1, 4], [2, 1], [3, 0], [4, 2], [5, 1], [6, 6]];
    for (const [ballInOver, runs] of inns2) {
      await bowl(2, 1, ballInOver, batB.id, bowlB.id, runs);
    }

    console.log('-- During innings 2 (14/0 off 1, chasing 16) --');
    r = await api(`/matches/${MATCH_ID}`);
    const sc = r.data.scorecard;
    check('getMatch shows ONLY innings 2 score (14/0), not 29/1',
      sc.innings === 2 && sc.runs === 14 && sc.wickets === 0,
      JSON.stringify(sc));
    check('getMatch exposes the chase target', r.data.target === 15, `got ${r.data.target}`);
    check('getMatch exposes maxOvers', Number.isInteger(r.data.maxOvers), `got ${r.data.maxOvers}`);

    r = await api('/matches');
    const listed = r.data.matches.find((m) => m.id === MATCH_ID);
    check('match list summary is current-innings only',
      listed?.scorecard?.innings === 2 && listed.scorecard.runs === 14,
      JSON.stringify(listed?.scorecard));

    console.log('-- Scorecard endpoint keeps innings separate --');
    const [one, two] = await Promise.all([
      api(`/matches/${MATCH_ID}/scorecard?innings=1`),
      api(`/matches/${MATCH_ID}/scorecard?innings=2`),
    ]);
    check('innings 1 unchanged after innings 2 began (14/1 off 2.0)',
      one.data.scorecard.runs === 14 && one.data.scorecard.wickets === 1 && one.data.scorecard.overs === '2.0',
      JSON.stringify(one.data.scorecard));
    check('innings 2 stands alone (14/0 off 1.0)',
      two.data.scorecard.runs === 14 && two.data.scorecard.wickets === 0 && two.data.scorecard.overs === '1.0',
      JSON.stringify(two.data.scorecard));
    check('innings 1 batting card has only team A batters',
      one.data.batting.every((b) => india.players.some((p) => p.name === b.name)),
      JSON.stringify(one.data.batting.map((b) => b.name)));
    check('innings 2 batting card has only team B batters',
      two.data.batting.every((b) => australia.players.some((p) => p.name === b.name)),
      JSON.stringify(two.data.batting.map((b) => b.name)));

    console.log('-- Frontend scorecardFromBalls scopes a mixed feed --');
    const { pathToFileURL } = require('url');
    const { scorecardFromBalls } = await import(
      pathToFileURL(path.resolve(__dirname, '../../client/src/lib/format.js')).href
    );
    const mixedFeed = [
      { inningsNumber: 1, runs: 10, extras: 5, isLegal: true, isWicket: true },
      { inningsNumber: 1, runs: 0, extras: 0, isLegal: true, isWicket: false },
      { inningsNumber: 2, runs: 4, extras: 0, isLegal: true, isWicket: false },
      { inningsNumber: 2, runs: 1, extras: 1, isLegal: false, isWicket: false },
    ];
    const scoped = scorecardFromBalls(mixedFeed);
    check('mixed replay feed yields innings-2-only score (6/0, 0.1 overs)',
      scoped.runs === 6 && scoped.wickets === 0 && scoped.overs === '0.1' && scoped.innings === 2,
      JSON.stringify(scoped));
    const firstInningsOnly = scorecardFromBalls(mixedFeed.slice(0, 2));
    check('feed without innings 2 yields innings 1 score (15/1)',
      firstInningsOnly.runs === 15 && firstInningsOnly.wickets === 1 && firstInningsOnly.innings === 1,
      JSON.stringify(firstInningsOnly));
  } finally {
    await cleanupMatch();
  }

  await prisma.$disconnect();
  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
