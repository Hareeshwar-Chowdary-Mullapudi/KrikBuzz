/**
 * Commentary checks — no server and no database access.
 *
 *   node scripts/verify-commentary.js          composer, grounding, latency
 *   node scripts/verify-commentary.js --live   also sample real Groq output
 */
const live = process.argv.includes('--live');
process.env.LLM_COMMENTARY_DAILY_LIMIT = '0'; // the limit is covered by verify-regressions.js
if (!live) process.env.LLM_PROVIDER = 'groq';
if (!live) process.env.LLM_API_KEY = 'test-key';

const prisma = require('../src/config/prisma');
const ballService = require('../src/services/ball.service');
const { composeCommentary, checkCommentary, createLineMemory } = require('../src/services/commentary');
const { generateBall } = require('../src/services/simulator.service');
const { styleOf } = require('../src/services/delivery-meta');
const ai = require('../src/services/ai.service');

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
  if (!ok) failures += 1;
}

const BOWLERS = ['J. Bumrah', 'M. Siraj', 'R. Jadeja', 'K. Yadav', 'H. Pandya'];
const BATTERS = ['T. Head', 'S. Smith', 'M. Labuschagne', 'J. Fraser-McGurk', 'G. Maxwell'];
function randomBall(seq) {
  const bowler = BOWLERS[Math.floor(seq / 6) % BOWLERS.length];
  const raw = generateBall({ currentInnings: 1, currentOver: 1, currentBall: 1 }, bowler);
  return { ...raw, id: `b${seq}`, seq, bowler, batsman: BATTERS[seq % BATTERS.length] };
}

const base = {
  seq: 1, bowler: 'J. Bumrah', batsman: 'S. Smith', runs: 0, extras: 0,
  extraType: null, isWicket: false, wicketKind: null, meta: null,
};
const four = { ...base, runs: 4, meta: { length: 'full', line: 'outside off', shot: 'drives it through the covers' } };

async function main() {
  // --- Composer ---------------------------------------------------------
  const balls = Array.from({ length: 5000 }, (_, i) => randomBall(i + 1));
  const bad = balls.map((b) => [composeCommentary(b), b]).map(([t, b]) => [checkCommentary(t, b), t]).filter(([p]) => p);
  check('5000 composed lines all pass the grounding check', bad.length === 0, JSON.stringify(bad.slice(0, 4)));

  let repeats = 0;
  for (let m = 0; m < 20; m += 1) {
    const memory = createLineMemory();
    for (let i = 1; i <= 260; i += 1) {
      const line = composeCommentary(randomBall(i), memory.has);
      if (memory.has(line)) repeats += 1;
      memory.add(line);
    }
  }
  check('no repeated line across 20 simulated 260-ball matches', repeats === 0, `${repeats} repeats`);

  const seamFlaws = balls.filter((b) => styleOf(b.bowler) === 'pace' && (b.wicketKind === 'STUMPED' || /turn|drift|flight/.test(JSON.stringify(b.meta))));
  const spinFlaws = balls.filter((b) => styleOf(b.bowler) === 'spin' && /swing|seam|tailing/.test(JSON.stringify(b.meta)));
  check('seamers never spin it, spinners never swing it', seamFlaws.length + spinFlaws.length === 0);

  const plain = composeCommentary({ ...base, runs: 2 });
  check('ball without delivery data stays generic', checkCommentary(plain, { ...base, runs: 2 }) === null, plain);

  // --- Grounding check --------------------------------------------------
  const rejects = [
    ['invented swing', 'Full outside off, swinging away, and Smith drives through the covers for four.', four],
    ['invented fielder', 'Full outside off, driven through the covers past mid-off for four.', four],
    ['score', 'Full outside off, driven through the covers for four. India are 45/2.', four],
    ['score in words', 'Driven through the covers for four, taking the total along.', four],
    ['another player', 'Full outside off, and Smith drives like Kohli through the covers for four.', four],
    ['wrong outcome', 'Full outside off, driven over the covers for six.', four],
    ['invented wicket', 'Bumrah to Smith, and he is gone, caught!', base],
    ['invented drop', 'Bumrah to Smith, dropped! No run taken.', base],
    ['unreported wicket', 'Bumrah to Smith, a fine contest here.', { ...base, isWicket: true, wicketKind: 'BOWLED' }],
  ];
  for (const [label, text, ball] of rejects) check(`rejects ${label}`, checkCommentary(text, ball) !== null, text);
  const good = 'Full outside off from Bumrah, and Smith drives beautifully through the covers for four.';
  check('accepts a grounded line', checkCommentary(good, four) === null, String(checkCommentary(good, four)));

  // --- Pipeline, with network and DB stubbed ------------------------------
  if (!live) {
    const saved = [];
    const sent = [];
    const realFetch = global.fetch;
    const realFindMany = prisma.commentary.findMany;
    const realSave = ballService.saveCommentary;
    prisma.commentary.findMany = async () => [];
    ballService.saveCommentary = async (id, text, model) => { saved.push({ id, text, model }); };
    const hub = { broadcastEvent: (_, e) => sent.push(e) };
    const reply = (content) => async () => {
      await new Promise((r) => setTimeout(r, 300));
      return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
    };
    const settle = () => new Promise((r) => setTimeout(r, 450));

    global.fetch = reply(good);
    const t0 = performance.now();
    ai.commentateAndBroadcast(hub, 'stub', { ...four, id: 'x1' });
    const blocked = performance.now() - t0;
    check('scoring path is not held up by a slow model', blocked < 50 && sent.length === 0, `${blocked.toFixed(1)}ms`);
    await settle();
    check('grounded model line is saved and broadcast', saved[0]?.text === good && saved[0]?.model === 'groq' && sent.length === 1);

    ai.commentateAndBroadcast(hub, 'stub', { ...four, id: 'x2', seq: 2 });
    await settle();
    check('repeated model line is replaced', saved[1]?.model === 'fallback' && saved[1]?.text !== good, saved[1]?.text);

    global.fetch = reply('Swinging away late, and Smith edges to slip. Dropped!');
    ai.commentateAndBroadcast(hub, 'stub', { ...four, id: 'x3', seq: 3 });
    await settle();
    check('invented model line is replaced', saved[2]?.model === 'fallback' && checkCommentary(saved[2].text, four) === null);

    let calls = 0;
    global.fetch = async () => { calls += 1; return { ok: false, status: 429, text: async () => 'rate limit' }; };
    for (let i = 4; i <= 6; i += 1) {
      ai.commentateAndBroadcast(hub, 'stub', { ...four, id: `x${i}`, seq: i });
      await new Promise((r) => setTimeout(r, 20));
    }
    check('rate limit: pauses requests, every ball still gets a line', calls === 1 && saved.length === 6, `${calls} calls, ${saved.length} saved`);

    global.fetch = realFetch;
    prisma.commentary.findMany = realFindMany;
    ballService.saveCommentary = realSave;
  }

  console.log('\nComposed samples:');
  for (let i = 0; i < 12; i += 1) console.log(`  ${composeCommentary(balls[i])}`);

  if (live) {
    console.log('\nLive samples (a "rejected" warning means the composed line was used):');
    for (let i = 20; i < 35; i += 1) {
      const t0 = Date.now();
      const text = await ai.commentateBall(balls[i]);
      console.log(`  [${Date.now() - t0}ms] ${text}`);
      await new Promise((r) => setTimeout(r, 2500));
    }
  }

  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
