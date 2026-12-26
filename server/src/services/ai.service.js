const env = require('../config/env');
const prisma = require('../config/prisma');
const ballService = require('./ball.service');
const { composeCommentary, checkCommentary, createLineMemory } = require('./commentary');
const { inventedNumbers, restates } = require('./grounding');

/**
 * AI service (M6) — single seam for all LLM work:
 *   a) per-ball commentary (async, never blocks the live feed)
 *   b) "Ask the match" Q&A grounded in stored data only
 *   c) chat moderation
 *
 * Milestone 1 ships deterministic fallbacks so every feature works with no
 * API key. When LLM_PROVIDER + LLM_API_KEY are set, the provider call
 * replaces the fallback — prompts must include only stored ball data and
 * instruct the model to refuse questions it can't answer from that data
 * (no invented stats).
 */

function isConfigured() {
  return Boolean(env.llm.provider && env.llm.apiKey);
}

// ---------------------------------------------------------------------------
// Groq (OpenAI-compatible chat completions)
// ---------------------------------------------------------------------------

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_TIMEOUT_MS = parseInt(process.env.LLM_TIMEOUT_MS || '5000', 10);

/**
 * Call Groq's chat completions API. Throws on network/HTTP/parse failure —
 * callers decide whether to fall back (never let AI downtime break live features).
 */
async function callGroq(messages, { maxTokens = 64, temperature = 0 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GROQ_TIMEOUT_MS);
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.llm.apiKey}`,
      },
      body: JSON.stringify({
        model: env.llm.model || 'qwen/qwen3.8-27b',
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw Object.assign(new Error(`Groq HTTP ${res.status}: ${body.slice(0, 200)}`), { status: res.status });
    }
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('Groq returned an empty completion');
    return content;
  } finally {
    clearTimeout(timer);
  }
}

/** Lenient JSON extraction — models sometimes wrap output in prose/fences. */
function parseJsonObject(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('no JSON object in model output');
  return JSON.parse(match[0]);
}

/** matchId -> recent commentary lines, so no line is repeated in a match. */
const lineMemories = new Map();

/** Loads recent lines once per match, so a restart does not cause repeats. */
function getLineMemory(matchId) {
  if (!lineMemories.has(matchId)) {
    const memory = createLineMemory();
    const loaded = prisma.commentary
      .findMany({
        where: { ball: { matchId } },
        orderBy: { ball: { seq: 'desc' } },
        take: 300,
        select: { text: true },
      })
      .then((rows) => rows.reverse().forEach((r) => memory.add(r.text)))
      .catch((err) => console.error('[ai] could not load recent commentary:', err.message))
      .then(() => memory);
    lineMemories.set(matchId, loaded);
  }
  return lineMemories.get(matchId);
}

const COMMENTARY_PROMPT =
  'You are an experienced TV cricket commentator. Describe one delivery, given as JSON, in one ' +
  'or two short sentences (max 30 words in total).\n' +
  'Cover the length and line, then any movement or bounce, then the shot and the result. ' +
  'Sound natural and authoritative, not breathless. Vary sentence structure.\n' +
  'Rules:\n' +
  '- Use only details present in the JSON, keeping its cricket terms. If a field is missing, ' +
  'leave that detail out. Never add swing, seam, spin, pace, bounce, fielders, placement or crowd.\n' +
  '- State the result: the runs, extra or dismissal.\n' +
  '- Never mention the score, target, over number, milestones or earlier deliveries.\n' +
  '- Name only the bowler and batter given.\n' +
  '- Do not reuse the wording of "recentLines".\n' +
  'Reply with the commentary only: no quotes, emojis or hashtags.';

// After a rate-limit reply, use composed lines for a while instead of
// spending every ball on a request that will be refused.
const RATE_LIMIT_PAUSE_MS = 30_000;
let groqPausedUntil = 0;

// A match has far more balls than a free Groq key has daily requests, so
// commentary gets a fixed share, spread out over the match.
const COMMENTARY_SPACING_MS = 15_000;
const commentaryUse = { day: '', count: 0, last: 0 };

/** Reserves one Groq request for commentary; false when its share is used. */
function takeCommentarySlot() {
  const limit = env.llm.commentaryDailyLimit;
  if (limit <= 0) return true;
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  if (commentaryUse.day !== day) Object.assign(commentaryUse, { day, count: 0 });
  if (commentaryUse.count >= limit || now - commentaryUse.last < COMMENTARY_SPACING_MS) return false;
  commentaryUse.count += 1;
  commentaryUse.last = now;
  return true;
}

/**
 * Commentary for one ball -> { text, model }. Model output is used only if it
 * passes checkCommentary and is not a repeat; otherwise the line is composed
 * from the stored attributes, so every ball gets commentary.
 */
async function generateCommentary(ball, memory) {
  if (isConfigured() && env.llm.provider === 'groq' && Date.now() >= groqPausedUntil && takeCommentarySlot()) {
    try {
      const output = await callGroq(
        [
          { role: 'system', content: COMMENTARY_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              bowler: ball.bowler,
              batter: ball.batsman,
              runsOffBat: ball.runs,
              extras: ball.extras || undefined,
              extraType: ball.extraType || undefined,
              dismissal: ball.isWicket ? ball.wicketKind : undefined,
              delivery: ball.meta ?? undefined,
              recentLines: memory.recent(4),
            }),
          },
        ],
        { maxTokens: 256, temperature: 0.7 },
      );
      const text = output.trim().replace(/^"|"$/g, '').replace(/\s+/g, ' ');
      const problem = memory.has(text) ? 'repeated line' : checkCommentary(text, ball);
      if (!problem) {
        memory.add(text);
        return { text, model: env.llm.provider };
      }
      console.warn(`[ai] commentary for ball ${ball.seq} rejected (${problem}) — using composed line`);
    } catch (err) {
      if (err.status === 429) groqPausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
      console.error(`[ai] Groq commentary failed (${err.message}) — using composed line`);
    }
  }
  const text = composeCommentary(ball, memory.has);
  memory.add(text);
  return { text, model: 'fallback' };
}

/** Commentary text for a single ball, without match memory. */
async function commentateBall(ball) {
  return (await generateCommentary(ball, createLineMemory())).text;
}

/**
 * Fire-and-forget commentary pipeline: generate -> persist -> broadcast.
 * MUST never be awaited in the ball hot path — AI latency or failure must
 * not delay the scoreboard, the WebSocket fan-out, or the simulator.
 */
function commentateAndBroadcast(hub, matchId, ball) {
  (async () => {
    const memory = await getLineMemory(matchId);
    const { text, model } = await generateCommentary(ball, memory);
    await ballService.saveCommentary(ball.id, text, model);
    hub.broadcastEvent(matchId, { type: 'commentary', seq: ball.seq, ballId: ball.id, text });
  })().catch((err) => console.error('[ai] commentary pipeline failed:', err.message));
}

/**
 * Grounding data for Q&A: every number comes from PostgreSQL (current demo
 * cycle), never from the model's own knowledge.
 * Returns { started, data, squad } — `data` is what the model sees.
 */
async function buildMatchContext(matchId) {
  const squadSelect = { select: { name: true, players: { select: { name: true } } } };
  const [match, state] = await Promise.all([
    prisma.match.findUnique({ where: { id: matchId }, include: { teamA: squadSelect, teamB: squadSelect } }),
    prisma.simulatorState.findUnique({ where: { matchId }, select: { cycleStartSeq: true, target: true } }),
  ]);
  if (!match) throw Object.assign(new Error(`Match not found: ${matchId}`), { status: 404 });

  const cycleStartSeq = state?.cycleStartSeq ?? 0;
  const [innings1, innings2, stats1, stats2, latestStored] = await Promise.all([
    ballService.getScorecard(matchId, 1, cycleStartSeq),
    ballService.getScorecard(matchId, 2, cycleStartSeq),
    ballService.getPlayerStats(matchId, 1, cycleStartSeq),
    ballService.getPlayerStats(matchId, 2, cycleStartSeq),
    ballService.getLatestBall(matchId),
  ]);
  const latest = latestStored?.seq > cycleStartSeq ? latestStored : null;
  const target = state?.target ?? null;
  const describe = (card, stats, batting, bowling) => ({
    battingTeam: batting.name,
    bowlingTeam: bowling.name,
    ...card,
    batting: stats.batting.map((b) => ({ name: b.name, runs: b.runs, balls: b.ballsFaced, fours: b.fours, sixes: b.sixes, out: Boolean(b.dismissal) })),
    bowling: stats.bowling.map((b) => ({ name: b.name, overs: b.overs, wickets: b.wickets, runsConceded: b.runsConceded, economy: b.economy })),
  });
  const chasing = latest?.inningsNumber === 2;
  return {
    started: Boolean(latest),
    squad: [...match.teamA.players, ...match.teamB.players].map((p) => p.name),
    data: {
      status: match.status,
      result: match.result ?? 'not decided yet',
      oversPerInnings: env.maxOvers,
      innings1: describe(innings1, stats1, match.teamA, match.teamB),
      innings2: chasing ? describe(innings2, stats2, match.teamB, match.teamA) : 'not started',
      chase: target
        ? {
            target,
            runsRequired: Math.max(target - innings2.runs, 0),
            ballsRemaining: Math.max(env.maxOvers * 6 - innings2.legalBalls, 0),
          }
        : 'no target set yet',
      lastBall: latest
        ? { over: `${latest.overNumber}.${latest.ballInOver}`, bowler: latest.bowler, batsman: latest.batsman, runs: latest.runs, extras: latest.extras, wicket: latest.isWicket }
        : 'none yet',
    },
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Batting and bowling figures of one player, or a plain "not yet". */
function describePlayer(name, data) {
  const innings = [data.innings2, data.innings1].filter((i) => i !== 'not started');
  const bat = innings.flatMap((i) => i.batting).find((b) => b.name === name);
  const bowl = innings.flatMap((i) => i.bowling).find((b) => b.name === name);
  const lines = [];
  if (bat) lines.push(`${name} has scored ${plural(bat.runs, 'run')} off ${plural(bat.balls, 'ball')}${bat.out ? ' and is out' : ''}.`);
  if (bowl) lines.push(`${name} has taken ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runsConceded, 'run')} in ${bowl.overs} overs.`);
  return lines.join(' ') || `${name} has not batted or bowled yet in this match.`;
}

/** Deterministic answers for common questions — used when Groq is unset/fails. */
function fallbackAnswer(question, { data, squad }) {
  const q = question.toLowerCase();
  const current = data.innings2 !== 'not started' ? data.innings2 : data.innings1;

  // Only this match is stored, so nothing about careers or other matches.
  if (/\b(?:career|all[- ]time|ever|records?|previous|last (?:match|game|year|season))\b/.test(q)) {
    return 'Sorry, I only have data for this match, not for careers or other matches.';
  }

  const words = new Set(q.replace(/'s\b/g, '').split(/[^a-z-]+/));
  const named = squad.filter((name) => words.has(name.split(' ').pop().toLowerCase()));
  if (named.length > 0) return named.map((name) => describePlayer(name, data)).join(' ');

  if (/target|chas|required|need/.test(q)) {
    return data.chase.target
      ? `The target is ${data.chase.target}: ${plural(data.chase.runsRequired, 'run')} needed from ${plural(data.chase.ballsRemaining, 'ball')}.`
      : 'No target has been set yet — the first innings is still going on.';
  }
  if (/who won|winner|result/.test(q)) {
    return data.status === 'COMPLETED' ? `${data.result}.` : 'The match has not finished yet.';
  }
  if (/top scorer|most runs|highest scorer|best batsman/.test(q)) {
    const top = current.batting[0];
    if (!top) return 'No batting data is available yet.';
    return `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls.`;
  }
  if (/best bowler|most wickets|top bowler/.test(q)) {
    const top = current.bowling[0];
    if (!top || top.wickets === 0) return 'No wickets have fallen to a bowler yet.';
    return `${top.name} has the best figures with ${top.wickets} wicket${top.wickets > 1 ? 's' : ''} for ${top.runsConceded}.`;
  }
  if (/wicket/.test(q)) {
    return `${current.wickets} wicket${current.wickets === 1 ? '' : 's'} have fallen in this innings.`;
  }
  if (/score|runs|run rate|rr\b/.test(q)) {
    return `The score is ${current.runs}/${current.wickets} after ${current.overs} overs (run rate ${current.runRate}).`;
  }
  return "Sorry, I can only answer questions about this match's stored data — try asking about the score, wickets, top scorer, or best bowler.";
}

/**
 * "Ask the match" — answers strictly from stored PostgreSQL data.
 * The model gets the verified stats as JSON and is instructed to refuse
 * anything not present in them; unknown questions, empty data, API
 * failures and timeouts all degrade to the grounded deterministic answers.
 */
async function askMatch(matchId, question) {
  const ctx = await buildMatchContext(matchId);
  if (!ctx.started) {
    return 'No balls have been bowled yet in this match — ask me again once play begins.';
  }

  if (isConfigured() && env.llm.provider === 'groq') {
    const data = JSON.stringify(ctx.data);
    try {
      const answer = await callGroq(
        [
          {
            role: 'system',
            content:
              'You answer fan questions about a live cricket match using ONLY the JSON match ' +
              'data provided below — every number and name must come from it. If the answer ' +
              'cannot be determined from the data, say you do not have that information. ' +
              'Never invent, estimate or calculate statistics. Keep answers friendly and under 40 words.\n\n' +
              `MATCH DATA:\n${data}`,
          },
          { role: 'user', content: question },
        ],
        { maxTokens: 320 },
      );
      const clean = answer.trim();
      const invented = inventedNumbers(clean, data);
      if (clean && invented.length === 0) return clean;
      console.warn(`[ai] Ask answer rejected (not in match data: ${invented.join(', ')}) — using stored data`);
    } catch (err) {
      console.error(`[ai] Groq ask failed (${err.message}) — using grounded fallback`);
    }
  }
  return fallbackAnswer(question, ctx);
}

/**
 * Words and threats blocked without asking the model. Deliberately short and
 * unambiguous: Groq handles anything that depends on context.
 */
const BLOCKED_CHAT = [
  /\b(?:mother)?f+u+c+k\w*/i,
  /\b(?:bull)?shit\w*/i,
  /\b(?:bitch|bastard|cunt|whore|slut|asshole|arsehole|wanker|dickhead|retard)(?:e?s)?\b/i,
  /\b(?:nigg(?:er|a)|faggot|paki|chink)s?\b/i,
  /\b(?:chutiy|madarchod|bhe?nchod|behenchod|bhosdi|gandu|randi)\w*/i,
  /\b(?:kill yourself|kys|go die|i(?:'ll| will) kill you)\b/i,
  /\bhate\s+(?:\w+\s+){0,5}you\b/i,
];

/**
 * Chat moderation. Returns { allowed, reason? }.
 *
 * Two layers:
 *  1. A deterministic baseline filter — always runs, so obvious abuse is
 *     blocked even with no API key or a down provider.
 *  2. Groq classification for everything the baseline passes. If the Groq
 *     call fails (timeout/5xx/bad output) we log and ALLOW the message —
 *     moderation downtime must not take the live chat down, and layer 1
 *     still catches the worst cases.
 */
async function moderateChat(text) {
  if (BLOCKED_CHAT.some((pattern) => pattern.test(text))) {
    return { allowed: false, reason: 'Message blocked by moderation' };
  }

  if (isConfigured() && env.llm.provider === 'groq') {
    try {
      const content = await callGroq([
        {
          role: 'system',
          content:
            'You are a chat moderator for a live cricket fan community. ' +
            'Classify the user message as allowed or not. Reject hate speech, slurs, ' +
            'harassment, threats, sexual content, and severe profanity. Allow passionate ' +
            'but clean cricket talk, banter, and mild frustration. ' +
            'Respond with ONLY a JSON object: {"allowed": boolean, "reason": string}.',
        },
        { role: 'user', content: text },
      ], { maxTokens: 256 });
      const verdict = parseJsonObject(content);
      if (typeof verdict.allowed !== 'boolean') throw new Error('verdict missing "allowed"');
      return verdict.allowed
        ? { allowed: true }
        : { allowed: false, reason: verdict.reason || 'Message blocked by moderation' };
    } catch (err) {
      console.error(`[ai] Groq moderation failed (${err.message}) — allowing after baseline filter`);
    }
  }

  return { allowed: true };
}

// ---------------------------------------------------------------------------
// Innings summary — exactly three highlights, every fact from stored data
// ---------------------------------------------------------------------------

/**
 * Build the three deterministic highlights for an innings from actual
 * PostgreSQL stats: top scorer, best bowler, biggest over. Never invents
 * anything — innings with no balls gets three honest "no data" lines.
 */
async function buildHighlights(matchId, inningsNumber) {
  const cycleStartSeq = await ballService.getCycleStartSeq(matchId);
  const [card, stats, balls] = await Promise.all([
    ballService.getScorecard(matchId, inningsNumber, cycleStartSeq),
    ballService.getPlayerStats(matchId, inningsNumber, cycleStartSeq),
    prisma.ball.findMany({
      where: { matchId, seq: { gt: cycleStartSeq }, innings: { number: inningsNumber } },
      select: { runs: true, extras: true, over: { select: { number: true } } },
    }),
  ]);

  if (card.legalBalls === 0 && balls.length === 0) {
    return {
      score: '0/0',
      overs: '0.0',
      highlights: [
        'Innings has not started yet.',
        'No batting data available.',
        'No bowling data available.',
      ],
    };
  }

  const score = `${card.runs}/${card.wickets}`;

  // 1. Top scorer (falls back to the team total if nobody scored).
  const topBat = stats.batting[0];
  const batting = topBat && topBat.runs > 0
    ? `${topBat.name} led the scoring with ${topBat.runs} off ${topBat.ballsFaced} balls` +
      ` (${topBat.fours} fours, ${topBat.sixes} sixes).`
    : `The innings finished at ${score} in ${card.overs} overs.`;

  // 2. Best bowler (most wickets, then fewest runs; most economical if no wickets).
  const withWickets = stats.bowling.filter((b) => b.wickets > 0);
  let bowling;
  if (withWickets.length > 0) {
    const best = withWickets[0];
    bowling = `${best.name} was the pick of the bowlers with ${best.wickets}/${best.runsConceded} in ${best.overs} overs.`;
  } else if (stats.bowling.length > 0) {
    const econ = [...stats.bowling].sort((a, b) => a.economy - b.economy)[0];
    bowling = `No wickets fell — ${econ.name} was the most economical bowler, conceding ${econ.runsConceded} in ${econ.overs} overs.`;
  } else {
    bowling = 'No bowling data available.';
  }

  // 3. Biggest over of the innings.
  const runsByOver = new Map();
  for (const b of balls) {
    const n = b.over?.number ?? 0;
    runsByOver.set(n, (runsByOver.get(n) ?? 0) + b.runs + b.extras);
  }
  let moment = `Run rate for the innings: ${card.runRate}.`;
  if (runsByOver.size > 0) {
    const [overNo, overRuns] = [...runsByOver.entries()].reduce((a, b) => (b[1] > a[1] ? b : a));
    moment = `The biggest over was the ${overNo}${ordinalSuffix(overNo)}, which went for ${overRuns} runs.`;
  }

  return { score, overs: card.overs, highlights: [batting, bowling, moment] };
}

function ordinalSuffix(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

/**
 * Innings summary with EXACTLY three highlights. Facts come from
 * buildHighlights (stored data only); when Groq is configured it merely
 * re-words those facts, and its output is accepted only if it returns
 * exactly three strings that keep every number and player — otherwise the
 * deterministic lines stand. Re-worded lines are reused until the data
 * changes, so opening the scorecard does not cost a request each time.
 */
const summaryCache = new Map(); // "matchId:innings" -> { facts, summary }

async function summarizeInnings(matchId, inningsNumber) {
  const base = await buildHighlights(matchId, inningsNumber);
  const cacheKey = `${matchId}:${inningsNumber}`;
  const facts = JSON.stringify(base);
  const cached = summaryCache.get(cacheKey);
  if (cached?.facts === facts) return cached.summary;

  if (isConfigured() && env.llm.provider === 'groq') {
    try {
      const content = await callGroq(
        [
          {
            role: 'system',
            content:
              'You are a cricket broadcaster. Rewrite the three innings highlights provided as ' +
              'JSON into vivid one-line broadcast highlights. Keep every name, number and fact ' +
              'EXACTLY as given — invent nothing. Respond with ONLY a JSON array of exactly 3 strings.',
          },
          { role: 'user', content: JSON.stringify(base.highlights) },
        ],
        { maxTokens: 512 },
      );
      const parsed = JSON.parse(content.match(/\[[\s\S]*\]/)?.[0] ?? '');
      if (Array.isArray(parsed) && parsed.length === 3 && parsed.every((h, i) => typeof h === 'string' && restates(h, base.highlights[i]))) {
        const summary = { innings: inningsNumber, score: base.score, overs: base.overs, highlights: parsed.map((h) => h.trim()), provider: 'groq' };
        summaryCache.set(cacheKey, { facts, summary });
        return summary;
      }
      console.warn('[ai] Groq summary rejected (not 3 lines, or facts changed) — using fallback');
    } catch (err) {
      console.error(`[ai] Groq summary failed (${err.message}) — using fallback`);
    }
  }
  return { innings: inningsNumber, score: base.score, overs: base.overs, highlights: base.highlights, provider: 'fallback' };
}

/**
 * Fire-and-forget innings summary: generate from stored data, then broadcast.
 * Never awaited in the match-flow path — AI latency must not delay the break.
 */
function summarizeAndBroadcast(hub, matchId, inningsNumber) {
  (async () => {
    const summary = await summarizeInnings(matchId, inningsNumber);
    hub.broadcastEvent(matchId, { type: 'innings_summary', ...summary });
  })().catch((err) => console.error('[ai] innings summary pipeline failed:', err.message));
}

module.exports = { commentateBall, commentateAndBroadcast, askMatch, moderateChat, summarizeInnings, summarizeAndBroadcast, isConfigured };
