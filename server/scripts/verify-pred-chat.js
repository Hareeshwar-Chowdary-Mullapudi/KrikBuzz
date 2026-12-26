/**
 * End-to-end verification for predictions (M4) and chat (M5) against the
 * running dev server (:4000), using a dedicated match so the demo simulator
 * can't race the assertions.
 *
 * Covers:
 *  - POST /predictions: 201, duplicate -> 409, bad bucket -> 400, locked over -> 409
 *  - Auto-settlement on over completion: 10/3/0 points by bucket distance
 *  - GET /leaderboard: points summed and ranked
 *  - POST /chat: 201 + history, abuse -> 422, 6th message in 10s -> 429
 *
 * Run: node scripts/verify-pred-chat.js
 */
require('./local-db-only');
process.env.SKIP_ENV_VALIDATION = '1';
const prisma = require('../src/config/prisma');

const API = process.env.API_URL || 'http://localhost:4000/api';
const MATCH_ID = 'verify-pred';
const RUN = Date.now().toString(36);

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

/** Delete the test match and everything hanging off it (FK-safe order). */
async function cleanupMatch() {
  await prisma.chatMessage.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.prediction.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.ball.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.over.deleteMany({ where: { innings: { matchId: MATCH_ID } } });
  await prisma.innings.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: MATCH_ID } });
}

async function signupFan(tag) {
  const email = `fan-${tag}-${RUN}@test.local`;
  const r = await api('/auth/signup', {
    method: 'POST',
    body: { email, password: 'secret123', name: `Fan ${tag}` },
  });
  if (r.status !== 201) throw new Error(`signup ${tag} failed: ${JSON.stringify(r.data)}`);
  return { token: r.data.token, email };
}

async function main() {
  console.log('Verify predictions + chat (server must be running on :4000)\n');

  // --- Fixture: match with the seeded teams/players -------------------------
  const [india, australia] = await Promise.all([
    prisma.team.findFirst({ where: { name: 'India' }, include: { players: true } }),
    prisma.team.findFirst({ where: { name: 'Australia' }, include: { players: true } }),
  ]);
  await cleanupMatch(); // remove leftovers from any previous failed run
  await prisma.match.create({
    data: { id: MATCH_ID, teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
  });
  const batsman = india.players.find((p) => p.battingOrder === 1);
  const bowler = australia.players.find((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');

  const fanA = await signupFan('a');
  const fanB = await signupFan('b');
  const fanC = await signupFan('c');
  const admin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@krikbuzz.local', password: 'admin123' },
  });
  if (admin.status !== 200) throw new Error('admin login failed');

  try {
    // --- Predictions --------------------------------------------------------
    console.log('-- Prediction submission --');
    let r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanA.token,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    check('fan A predicts over 1 (6-10) -> 201', r.status === 201, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanA.token,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    check('duplicate prediction -> 409', r.status === 409, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanB.token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    check('fan B predicts over 1 (0-5) -> 201', r.status === 201, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanC.token,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    check('fan C predicts over 1 (11+) -> 201', r.status === 201, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanC.token,
      body: { innings: 1, over: 2, bucket: '99' },
    });
    check('invalid bucket -> 400', r.status === 400, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      body: { innings: 1, over: 2, bucket: '0-5' },
    });
    check('unauthenticated prediction -> 401', r.status === 401, `got ${r.status}`);

    // --- Bowl over 1: 1,1,1,1,1,2 = 7 runs -> bucket 6-10 -------------------
    console.log('-- Auto-settlement after over 1 (7 runs) --');
    const runsSeq = [1, 1, 1, 1, 1, 2];
    let settled = null;
    for (let i = 0; i < 6; i += 1) {
      r = await api(`/matches/${MATCH_ID}/simulate`, {
        method: 'POST',
        token: admin.data.token,
        body: {
          inningsNumber: 1,
          overNumber: 1,
          ballInOver: i + 1,
          batsmanId: batsman.id,
          bowlerId: bowler.id,
          runs: runsSeq[i],
        },
      });
      if (r.status !== 201) throw new Error(`simulate ball ${i + 1} failed: ${JSON.stringify(r.data)}`);
      settled = r.data.settled;
    }
    check('6th ball reports the over as settled', Boolean(settled), 'settled payload missing');
    check('settled bucket is 6-10 with 7 runs', settled?.actual === '6-10' && settled?.runs === 7,
      JSON.stringify(settled && { actual: settled.actual, runs: settled.runs }));
    check('3 predictions settled', settled?.settled === 3, `got ${settled?.settled}`);

    const points = await prisma.prediction.findMany({
      where: { matchId: MATCH_ID },
      select: { bucket: true, points: true },
    });
    const byBucket = Object.fromEntries(points.map((p) => [p.bucket, p.points]));
    check('exact bucket earns 10 pts', byBucket['6-10'] === 10, `got ${byBucket['6-10']}`);
    check('adjacent bucket earns 3 pts', byBucket['0-5'] === 3 && byBucket['11+'] === 3,
      JSON.stringify(byBucket));

    console.log('-- Locking + leaderboard --');
    r = await api(`/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanC.token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    check('prediction for a started over -> 409 locked', r.status === 409, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/leaderboard`);
    const lb = r.data.leaderboard || [];
    check('leaderboard returns 3 ranked fans', r.status === 200 && lb.length === 3, `got ${lb.length}`);
    check('leaderboard sorted by points desc', lb[0]?.points === 10 && lb[1]?.points === 3 && lb[2]?.points === 3,
      JSON.stringify(lb.map((e) => e.points)));

    // --- Chat ---------------------------------------------------------------
    console.log('-- Chat: post + history --');
    r = await api(`/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      token: fanA.token,
      body: { text: 'What a cover drive!' },
    });
    check('fan A posts a message -> 201', r.status === 201, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/chat`);
    check('history contains the message with author name',
      r.status === 200 && r.data.messages.some((m) => m.text === 'What a cover drive!' && m.user?.name === 'Fan a'),
      `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      token: fanA.token,
      body: { text: '' },
    });
    check('empty message -> 400', r.status === 400, `got ${r.status}`);

    r = await api(`/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      body: { text: 'no token' },
    });
    check('unauthenticated message -> 401', r.status === 401, `got ${r.status}`);

    console.log('-- Chat: moderation --');
    r = await api(`/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      token: fanA.token,
      body: { text: 'I hate every single one of you' },
    });
    check('abusive message -> 422', r.status === 422, `got ${r.status}: ${JSON.stringify(r.data)}`);
    const stored = await prisma.chatMessage.count({
      where: { matchId: MATCH_ID, text: { contains: 'hate' } },
    });
    check('abusive message was NOT stored', stored === 0, `found ${stored}`);

    console.log('-- Chat: rate limit (5 per 10s) --');
    let lastStatus = 0;
    for (let i = 1; i <= 6; i += 1) {
      r = await api(`/matches/${MATCH_ID}/chat`, {
        method: 'POST',
        token: fanB.token,
        body: { text: `rapid message ${i}` },
      });
      lastStatus = r.status;
      if (i <= 5 && r.status !== 201) break;
    }
    check('first 5 rapid messages accepted, 6th -> 429', lastStatus === 429, `6th got ${lastStatus}`);
  } finally {
    // --- Cleanup ------------------------------------------------------------
    const users = await prisma.user.findMany({
      where: { email: { in: [fanA.email, fanB.email, fanC.email] } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    await cleanupMatch();
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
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
