/**
 * Verification for AI commentary + "Ask the match" (M6) against the running
 * dev server (:4000). Works with or without a Groq key — with no key the
 * deterministic fallbacks are asserted; either way the behavior contract holds:
 *
 *  - POST /simulate responds immediately (commentary is async, never blocking)
 *  - a commentary line is persisted for the ball shortly after
 *  - POST /ask answers score/top-scorer/wickets from verified data
 *  - unknown questions get a refusal, empty match gets a "no data" answer
 *  - empty question -> 400
 *
 * Run: node scripts/verify-ai.js
 */
require('./local-db-only');
process.env.SKIP_ENV_VALIDATION = '1';
const prisma = require('../src/config/prisma');

const API = process.env.API_URL || 'http://localhost:4000/api';
const MATCH_ID = 'verify-ai';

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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function cleanupMatch() {
  await prisma.commentary.deleteMany({ where: { ball: { matchId: MATCH_ID } } });
  await prisma.ball.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.over.deleteMany({ where: { innings: { matchId: MATCH_ID } } });
  await prisma.innings.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: MATCH_ID } });
}

async function main() {
  console.log('Verify AI commentary + Ask the match (server on :4000)\n');

  const [india, australia] = await Promise.all([
    prisma.team.findFirst({ where: { name: 'India' }, include: { players: true } }),
    prisma.team.findFirst({ where: { name: 'Australia' }, include: { players: true } }),
  ]);
  await cleanupMatch();
  await prisma.match.create({
    data: { id: MATCH_ID, teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
  });
  const batsman = india.players.find((p) => p.battingOrder === 1);
  const bowler = australia.players.find((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');

  const admin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@krikbuzz.local', password: 'admin123' },
  });
  if (admin.status !== 200) throw new Error('admin login failed');

  try {
    // --- Ask on an empty match ---------------------------------------------
    console.log('-- Ask: missing data --');
    let r = await api(`/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'What is the score?' },
    });
    check('empty match -> honest "no data" answer', r.status === 200 && /no balls/i.test(r.data.answer),
      r.data.answer);

    r = await api(`/matches/${MATCH_ID}/ask`, { method: 'POST', body: { question: '  ' } });
    check('blank question -> 400', r.status === 400, `got ${r.status}`);

    // --- Commentary: async, persisted, non-blocking -------------------------
    console.log('-- Commentary --');
    const started = Date.now();
    r = await api(`/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      token: admin.data.token,
      body: {
        inningsNumber: 1, overNumber: 1, ballInOver: 1,
        batsmanId: batsman.id, bowlerId: bowler.id, runs: 6,
      },
    });
    const elapsed = Date.now() - started;
    check('simulate responds fast (commentary not blocking)', r.status === 201 && elapsed < 2000,
      `${r.status} in ${elapsed}ms`);

    const ballId = r.data.ball.id;
    let commentary = null;
    for (let i = 0; i < 10 && !commentary; i += 1) {
      await wait(400);
      commentary = await prisma.commentary.findUnique({ where: { ballId } });
    }
    check('commentary persisted asynchronously for the ball', Boolean(commentary?.text),
      'no commentary row after 4s');
    check('commentary mentions the six or the players',
      Boolean(commentary && /six|6|Rohit|Sharma|Starc/i.test(commentary.text)),
      commentary?.text);

    // --- Ask with real data --------------------------------------------------
    console.log('-- Ask: grounded answers --');
    r = await api(`/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'What is the score right now?' },
    });
    check('score answer mentions 6 runs', r.status === 200 && /6/.test(r.data.answer), r.data.answer);

    r = await api(`/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    check('top scorer answer names the batsman', r.status === 200 && r.data.answer.includes(batsman.name),
      r.data.answer);

    r = await api(`/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'How many wickets have fallen?' },
    });
    check('wickets answer says none/zero', r.status === 200 && /0|no wicket/i.test(r.data.answer),
      r.data.answer);

    r = await api(`/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'Will it rain tomorrow in Mumbai?' },
    });
    check('unrelated question is refused, not hallucinated',
      r.status === 200 && /sorry|only answer|do not have|cannot|can't/i.test(r.data.answer),
      r.data.answer);

    // --- Innings summary: exactly 3 highlights, grounded in real data -------
    console.log('-- Innings summary --');
    r = await api(`/matches/${MATCH_ID}/innings-summary?innings=1`);
    const s = r.data.summary;
    check('summary endpoint responds 200', r.status === 200, `got ${r.status}`);
    check('summary has EXACTLY three highlights',
      Boolean(s) && Array.isArray(s.highlights) && s.highlights.length === 3
        && s.highlights.every((h) => typeof h === 'string' && h.trim().length > 0),
      JSON.stringify(s?.highlights));
    check('summary score reflects real data (6/0)',
      Boolean(s) && s.score === '6/0' && s.overs === '0.1', `${s?.score} in ${s?.overs}`);
    const joined = (s?.highlights ?? []).join(' ');
    check('highlight names the real top scorer', joined.includes(batsman.name), joined);
    check('highlight names the real bowler', joined.includes(bowler.name), joined);
    check('highlight reports the biggest over (1st, 6 runs)',
      /1st|first|opening/i.test(joined) && /6/.test(joined), joined);

    r = await api(`/matches/${MATCH_ID}/innings-summary?innings=2`);
    check('unplayed innings -> three honest "no data" lines',
      r.status === 200 && r.data.summary.highlights.length === 3
        && /not started|no .* data/i.test(r.data.summary.highlights.join(' ')),
      JSON.stringify(r.data.summary?.highlights));

    r = await api(`/matches/${MATCH_ID}/innings-summary?innings=3`);
    check('invalid innings -> 400', r.status === 400, `got ${r.status}`);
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
