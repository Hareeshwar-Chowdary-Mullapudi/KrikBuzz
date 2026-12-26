/**
 * Regression checks for defects found in the full requirements test:
 *   A. predictions stay separate between demo cycles
 *   B. chat reaches every connected client; blocked messages reach nobody
 *   C. WebSocket clients that drop during replay are cleaned up
 *   D. Ask / innings summary reject numbers that are not in the match data
 *   E. a restart during a break never adds balls to a finished innings
 *   F. commentary leaves Groq quota for chat moderation
 *
 * Runs its own API + WebSocket server on a free port with Groq stubbed, so it
 * needs only a local, migrated and seeded database.
 * Run: node scripts/verify-regressions.js
 */
require('./local-db-only');
process.env.SIM_MAX_OVERS = '1';
process.env.LLM_PROVIDER = 'groq';
process.env.LLM_API_KEY = 'stubbed';
process.env.LLM_COMMENTARY_DAILY_LIMIT = '2';

const http = require('http');
const WebSocket = require('ws');
const prisma = require('../src/config/prisma');
const { createApp } = require('../src/app');
const { createHub } = require('../src/ws/hub');
const ballService = require('../src/services/ball.service');
const predictionService = require('../src/services/prediction.service');
const aiService = require('../src/services/ai.service');
const { createSimulator } = require('../src/services/simulator.service');

const MATCH_ID = 'verify-regressions';
const SIM_ID = 'verify-regressions-sim';
const RUN = Date.now().toString(36);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
function check(label, ok, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${label}${ok || detail === '' ? '' : ` — ${detail}`}`);
}
const statusOf = (promise) => promise.then(() => 201, (err) => err.status ?? err.message);

// --- Groq stub: every other request goes to the real fetch -------------------
const realFetch = global.fetch;
let groqCalls = 0;
let groqReply = () => '{"allowed": true}';
global.fetch = async (url, options) => {
  if (!String(url).includes('api.groq.com')) return realFetch(url, options);
  groqCalls += 1;
  const content = groqReply(JSON.parse(options.body));
  if (content instanceof Error) throw content;
  return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
};

async function cleanup() {
  await prisma.simulatorState.deleteMany({ where: { matchId: { in: [MATCH_ID, SIM_ID] } } });
  await prisma.match.deleteMany({ where: { id: { in: [MATCH_ID, SIM_ID] } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@regressions.local' } } });
}

async function main() {
  await cleanup();
  const team = (shortName) =>
    prisma.team.findUnique({ where: { shortName }, include: { players: { orderBy: { battingOrder: 'asc' } } } });
  const [india, australia] = [await team('IND'), await team('AUS')];
  const batter = india.players[0];
  const bowler = australia.players.find((p) => p.role === 'BOWLER');
  for (const id of [MATCH_ID, SIM_ID]) {
    await prisma.match.create({ data: { id, teamAId: india.id, teamBId: australia.id, status: 'LIVE' } });
  }
  await prisma.simulatorState.create({ data: { matchId: MATCH_ID, status: 'RUNNING' } });

  const app = createApp();
  const hub = createHub();
  app.set('hub', hub);
  const server = http.createServer(app);
  hub.attach(server);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();

  const api = async (path, { token, body } = {}) => {
    const res = await fetch(`http://localhost:${port}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const signup = async (name) =>
    (await api('/auth/signup', { body: { email: `${name}-${RUN}@regressions.local`, password: 'secret123', name } })).data;
  const connect = (matchId = MATCH_ID, since = 0) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${matchId}&since=${since}`);
    ws.messages = [];
    ws.on('message', (raw) => ws.messages.push(JSON.parse(raw.toString())));
    ws.on('error', () => {});
    ws.opened = new Promise((r) => ws.on('open', r));
    return ws;
  };
  const bowl = (over, ballInOver, runs) =>
    ballService.recordBall(MATCH_ID, {
      inningsNumber: 1, overNumber: over, ballInOver, batsmanId: batter.id, bowlerId: bowler.id, runs,
    });
  const bowlOver = async (runs) => {
    let settled = null;
    for (let i = 1; i <= 6; i += 1) {
      settled = await predictionService.settleOverIfComplete(MATCH_ID, await bowl(1, i, runs[i - 1]));
    }
    return settled;
  };

  const fan = await signup('fan');
  const other = await signup('other');

  // --- A ---------------------------------------------------------------------
  console.log('\n-- A. Predictions across demo cycles --');
  const predict = (user, bucket) =>
    statusOf(predictionService.createPrediction(user.user, MATCH_ID, { innings: 1, over: 1, bucket }));
  check('cycle 1: prediction accepted', (await predict(fan, '11+')) === 201);
  let settled = await bowlOver([6, 6, 0, 0, 0, 0]);
  check('cycle 1: over settles as 11+', settled.actual === '11+' && settled.runs === 12, JSON.stringify(settled));
  const lastSeq = (await ballService.getLatestBall(MATCH_ID)).seq;
  await prisma.simulatorState.update({ where: { matchId: MATCH_ID }, data: { cycle: 2, cycleStartSeq: lastSeq } });
  let status = await predict(fan, '0-5');
  check('cycle 2: same fan can predict the same over again', status === 201, status);
  status = await predict(fan, '6-10');
  check('cycle 2: second prediction for that over is refused', status === 409, status);
  settled = await bowlOver([1, 0, 0, 0, 0, 0]);
  check('cycle 2: only this cycle counts (1 run, 0-5)', settled.runs === 1 && settled.actual === '0-5', `${settled.runs} runs, ${settled.actual}`);
  check('cycle 2: points from both cycles add up (10 + 10)', settled.leaderboard[0]?.points === 20, JSON.stringify(settled.leaderboard));
  status = await predict(other, '0-5');
  check('cycle 2: over is locked once started', status === 409, status);
  status = await statusOf(predictionService.createPrediction(other.user, MATCH_ID, { innings: 1, over: 2, bucket: '0-5' }));
  check('an over past the end of the innings is refused', status === 400, status);

  // --- B ---------------------------------------------------------------------
  console.log('\n-- B. Chat over WebSocket --');
  const [a, b] = [connect(), connect()];
  const elsewhere = connect(SIM_ID);
  await Promise.all([a.opened, b.opened, elsewhere.opened]);
  await wait(300);
  const chatOf = (ws) => ws.messages.filter((m) => m.type === 'chat').map((m) => m.message.text);
  const say = (user, text, matchId = MATCH_ID) => api(`/matches/${matchId}/chat`, { token: user.token, body: { text } });

  let r = await say(fan, 'What a cover drive!');
  await wait(100);
  check('message reaches both clients', r.status === 201 && chatOf(a).length === 1 && chatOf(b).length === 1, r.status);
  check('message does not reach other matches', chatOf(elsewhere).length === 0);

  groqReply = () => '{"allowed": false, "reason": "harassment"}';
  r = await say(fan, 'subtle insult only the model catches');
  await wait(100);
  let stored = await prisma.chatMessage.count({ where: { matchId: MATCH_ID } });
  check('Groq rejection: 422, not stored, not broadcast', r.status === 422 && stored === 1 && chatOf(a).length === 1, `${r.status}, ${stored} stored`);

  groqReply = () => new Error('provider down');
  r = await say(fan, 'you are all fucking idiots');
  check('provider down: abuse still blocked', r.status === 422, r.status);
  r = await say(fan, 'I hate that we lost the toss');
  await wait(100);
  check('provider down: ordinary message still delivered', r.status === 201 && chatOf(b).length === 2, r.status);
  r = await say(other, 'hello', 'no-such-match');
  check('chat on an unknown match -> 404', r.status === 404, r.status);

  // --- C ---------------------------------------------------------------------
  console.log('\n-- C. WebSocket lifecycle --');
  a.close();
  b.close();
  elsewhere.close();
  await wait(200);
  check('closed clients leave the room', hub.stats().connections === 0, JSON.stringify(hub.stats()));
  const realGetBalls = ballService.getBallsSince;
  ballService.getBallsSince = async (...args) => {
    await wait(300);
    return realGetBalls(...args);
  };
  const dropper = connect();
  await dropper.opened;
  await wait(100);
  dropper.terminate();
  await wait(600);
  check('client dropped during replay is removed', hub.stats().connections === 0, JSON.stringify(hub.stats()));

  ballService.getBallsSince = async () => {
    throw new Error('injected replay failure');
  };
  const replayFail = connect();
  const closed = new Promise((res) => replayFail.on('close', () => res(true)));
  check('failed replay closes the socket so the client retries', (await Promise.race([closed, wait(1000)])) === true);
  replayFail.terminate();
  ballService.getBallsSince = realGetBalls;

  const caught = connect();
  await caught.opened;
  await wait(300);
  const marker = caught.messages.find((m) => m.type === 'caught_up');
  check('caught_up tells the client where the cycle starts', marker?.cycleStartSeq === lastSeq, JSON.stringify(marker));
  const oversized = new Promise((res) => caught.on('close', () => res(true)));
  caught.send('x'.repeat(100_000));
  check('oversized client message closes the socket', (await Promise.race([oversized, wait(1000)])) === true);
  caught.terminate();
  r = await api('/matches/no-such-match/balls');
  check('balls of an unknown match -> 404', r.status === 404, r.status);

  // --- D ---------------------------------------------------------------------
  console.log('\n-- D. Grounded AI answers --');
  // Stored data, cycle 2: 1 run, 0 wickets, 1.0 over; batter 1 off 6.
  const ask = async (question) => (await api(`/matches/${MATCH_ID}/ask`, { body: { question } })).data.answer;
  groqReply = () => `${batter.name} has 87 runs off 41 balls.`;
  let answer = await ask('Who is the top scorer?');
  check('invented digits are replaced by stored data', !/87|41/.test(answer) && answer.includes(batter.name), answer);
  groqReply = () => 'Twelve wickets have fallen so far.';
  answer = await ask('How many wickets have fallen?');
  check('invented number words are replaced', !/twelve/i.test(answer), answer);
  groqReply = () => 'India are 1/0 after 1 over.';
  answer = await ask('What is the score?');
  check('grounded answer is kept', answer === 'India are 1/0 after 1 over.', answer);
  groqReply = () => new Error('timeout');
  answer = await ask(`How many runs has ${batter.name} scored?`);
  check('provider down: named player answered from data', answer.includes(batter.name) && /\b1 run\b/.test(answer), answer);
  const waiting = india.players[10];
  answer = await ask(`How many runs has ${waiting.name} scored?`);
  check('player who has not batted: says so', answer.includes(waiting.name) && /not batted|no .*recorded/i.test(answer), answer);
  answer = await ask(`How many centuries has ${batter.name} made in his career?`);
  check('career question is refused', /only have data for this match/.test(answer), answer);
  r = await api('/matches/no-such-match/ask', { body: { question: 'score?' } });
  check('Ask on an unknown match -> 404', r.status === 404, r.status);
  groqCalls = 0;
  groqReply = () => 'India are 50/2.';
  r = await api(`/matches/${SIM_ID}/ask`, { body: { question: 'What is the score?' } });
  check('no balls yet: answered without the model', groqCalls === 0 && /no balls/i.test(r.data.answer), r.data.answer);

  groqReply = () => '["A stunning 99 from nowhere", "Five wickets for the quick", "The crowd went wild"]';
  let { summary } = (await api(`/matches/${MATCH_ID}/innings-summary?innings=1`)).data;
  check('invented summary is replaced by stored highlights', summary?.provider === 'fallback' && !/99/.test(summary.highlights.join(' ')), JSON.stringify(summary));
  groqReply = (body) => JSON.stringify(JSON.parse(body.messages[1].content).map((h) => `Highlight: ${h}`));
  await bowl(2, 1, 0); // new data, so the summary is generated again
  ({ summary } = (await api(`/matches/${MATCH_ID}/innings-summary?innings=1`)).data);
  check('faithful summary is kept', summary?.provider === 'groq' && summary.highlights.length === 3, JSON.stringify(summary));
  groqCalls = 0;
  await api(`/matches/${MATCH_ID}/innings-summary?innings=1`);
  check('unchanged summary is not requested twice', groqCalls === 0, `${groqCalls} calls`);

  // --- E ---------------------------------------------------------------------
  console.log('\n-- E. Restart during breaks --');
  groqReply = () => new Error('off');
  const events = [];
  const simHub = { broadcastBall() {}, broadcastEvent: (_, e) => events.push(e), broadcastChat() {} };
  const newSim = () =>
    createSimulator({ matchId: SIM_ID, intervalMs: 30, inningsBreakMs: 60_000, cycleBreakMs: 60_000, staleMs: 1000 });
  const waitForEvent = async (type) => {
    for (let i = 0; i < 300 && !events.some((e) => e.type === type); i += 1) await wait(50);
    return events.find((e) => e.type === type);
  };
  const ballsIn = (number, sinceSeq = 0) =>
    prisma.ball.count({ where: { matchId: SIM_ID, seq: { gt: sinceSeq }, innings: { number } } });

  let sim = newSim();
  await sim.start(simHub);
  const inningsBreak = await waitForEvent('innings_break');
  await sim.stop();
  const firstInnings = await ballsIn(1);
  sim = newSim();
  await sim.start(simHub);
  const result = await waitForEvent('match_result');
  await sim.stop();
  check('restart in the innings break: innings 1 gains no balls', (await ballsIn(1)) === firstInnings, `${firstInnings} -> ${await ballsIn(1)}`);
  check('restart in the innings break: target unchanged', result?.target === inningsBreak.target, `${inningsBreak.target} -> ${result?.target}`);
  const total = await prisma.ball.count({ where: { matchId: SIM_ID } });
  sim = newSim();
  await sim.start(simHub);
  await wait(400);
  await sim.stop();
  const state = await prisma.simulatorState.findUnique({ where: { matchId: SIM_ID } });
  check('restart after the result: a new cycle starts at the last ball', state.cycle === 2 && state.cycleStartSeq === total, `cycle ${state.cycle}, start ${state.cycleStartSeq}, ${total} balls`);

  // --- F ---------------------------------------------------------------------
  console.log('\n-- F. Groq quota --');
  const quotaBall = await bowl(2, 2, 0);
  groqReply = () => new Error('off');
  await wait(300); // let earlier commentary finish
  groqCalls = 0;
  for (let i = 0; i < 10; i += 1) await aiService.commentateBall(quotaBall);
  check('commentary stays within its own daily limit', groqCalls <= 2, `${groqCalls} calls for 10 balls`);
  groqReply = () => '{"allowed": true}';
  groqCalls = 0;
  await aiService.moderateChat('Lovely shot');
  check('moderation still reaches Groq', groqCalls === 1, `${groqCalls} calls`);

  server.closeAllConnections();
  server.close();
}

main()
  .catch((err) => {
    failed += 1;
    console.error('Suite crashed:', err);
  })
  .then(async () => {
    await wait(300);
    await cleanup().catch((err) => console.error('cleanup failed:', err.message));
    await prisma.$disconnect();
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
