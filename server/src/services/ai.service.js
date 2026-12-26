const env = require('../config/env');
const prisma = require('../config/prisma');
const ballService = require('./ball.service');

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
async function callGroq(messages, { maxTokens = 64 } = {}) {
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
        temperature: 0,
        max_tokens: maxTokens,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Groq HTTP ${res.status}: ${body.slice(0, 200)}`);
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

/**
 * Match situation at the moment of a delivery — score, overs and chase
 * math from verified DB data, so commentary can be specific, not generic.
 */
async function buildSituation(matchId) {
  const summary = await ballService.getLiveSummary(matchId);
  const sim = await prisma.simulatorState.findUnique({
    where: { matchId },
    select: { target: true },
  });
  const target = summary.innings === 2 ? (sim?.target ?? null) : null;
  const ballsLeft = target != null ? Math.max(env.maxOvers * 6 - summary.legalBalls, 0) : null;
  return {
    innings: summary.innings,
    score: `${summary.runs}/${summary.wickets}`,
    overs: summary.overs,
    target,
    runsRequired: target != null ? Math.max(target - summary.runs, 0) : null,
    ballsLeft,
  };
}

/**
 * Deterministic broadcast-style one-liner. Describes ONLY the attributes in
 * ball.meta (generated with the delivery) — never invents swing, shots or
 * direction. No full-score repetition: the score lives on the scoreboard and
 * in the end-of-over summary. Templates are rotated by seq for variety.
 */
function fallbackCommentary(ball) {
  const m = ball.meta || {};
  const v = ball.seq % 3; // cheap deterministic variety
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  const delivery = [m.line, m.length, m.movement].filter(Boolean).join(', ');
  const where = delivery ? `${delivery} from ${ball.bowler}` : `${ball.bowler}`;

  if (ball.isWicket) {
    const how = m.shot ? ` — ${m.shot}` : '';
    const tail = m.note ? `, ${m.note}` : '';
    return [
      `${ball.bowler} strikes! ${where},${how} and ${ball.batsman} has to go (${(ball.wicketKind || '').toLowerCase()})${tail}.`,
      `Gone! ${where} does for ${ball.batsman}${how} (${(ball.wicketKind || '').toLowerCase()})${tail}.`,
      `Wicket! ${ball.batsman} departs (${(ball.wicketKind || '').toLowerCase()})${how} — ${ball.bowler} is delighted${tail}.`,
    ][v];
  }
  if (ball.extraType === 'WIDE') {
    return m.line
      ? `${ball.bowler} sprays it ${m.line} — wide called, the ball doesn't count.`
      : `${ball.bowler} loses his line — wide called.`;
  }
  if (ball.extraType === 'NO_BALL') {
    const bat = m.shot ? ` ${ball.batsman} gets ${ball.runs} with a ${m.shot}, and` : '';
    return `${ball.bowler} oversteps — no ball!${bat} a free hit is coming.`;
  }
  if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    return `${where} — it beats everyone and they scamper through for ${ball.extras} ${(ball.extraType || '').toLowerCase().replace('_', ' ')}${ball.extras > 1 ? 's' : ''}.`;
  }
  if (ball.runs === 6) {
    return m.shot
      ? [
          `SIX! ${where}, and ${ball.batsman} has ${m.shot} — that's huge!`,
          `Maximum! ${ball.batsman} climbs into ${ball.bowler}, ${m.shot} for six.`,
          `Into the stands! ${where}, ${m.shot} — ${ball.batsman} picked the bones out of that.`,
        ][v]
      : `${ball.batsman} launches ${ball.bowler} for SIX!`;
  }
  if (ball.runs === 4) {
    return m.shot
      ? [
          `FOUR! ${where}, ${m.shot} by ${ball.batsman} — glorious.`,
          `Cracking shot! ${ball.batsman} ${m.shot}, and it races away to the rope.`,
          `Boundary! ${where} and ${ball.batsman} ${m.shot} — no need to run for those.`,
        ][v]
      : `Crunched away by ${ball.batsman} — four runs off ${ball.bowler}.`;
  }
  if (ball.runs > 0) {
    return m.shot
      ? cap(`${where}, ${m.shot} — ${ball.batsman} collects ${ball.runs}.`)
      : `${ball.batsman} works ${ball.bowler} away for ${ball.runs}.`;
  }
  return m.shot
    ? cap(
        [
          `${where}, ${m.shot} — no run.`,
          `dot ball. ${where} — ${ball.batsman} ${m.shot}.`,
          `${ball.bowler} keeps it tight: ${delivery || 'good stuff'}, ${m.shot}, nothing doing.`,
        ][v],
      )
    : `Dot ball. ${ball.bowler} keeps the pressure on.`;
}

/**
 * One line of commentary for a ball, generated from the actual delivery
 * data and the verified match situation only. Groq failure/timeout falls
 * back to the deterministic line so commentary is never missing.
 */
async function commentateBall(ball, situation = null) {
  if (isConfigured() && env.llm.provider === 'groq') {
    try {
      const line = await callGroq(
        [
          {
            role: 'system',
            content:
              'You are a TV cricket commentator. Write ONE vivid line (max 22 words) for the ' +
              'delivery described as JSON. Describe the bowling line/length/movement and the ' +
              'shot using ONLY the provided meta attributes — if a detail is not in the data, ' +
              'do not mention it. Do NOT quote the full match score; reference the situation ' +
              '(chase pressure, milestone) only when it truly adds meaning. Vary your phrasing. ' +
              'No hashtags, no emojis.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              over: `${ball.overNumber}.${ball.ballInOver}`,
              bowler: ball.bowler,
              batsman: ball.batsman,
              runs: ball.runs,
              extras: ball.extras,
              extraType: ball.extraType,
              wicket: ball.isWicket ? ball.wicketKind : null,
              delivery: ball.meta ?? null,
              situation,
            }),
          },
        ],
        { maxTokens: 256 },
      );
      const oneLine = line.split('\n').find((l) => l.trim())?.trim();
      if (oneLine) return oneLine;
    } catch (err) {
      console.error(`[ai] Groq commentary failed (${err.message}) — using fallback`);
    }
  }
  return fallbackCommentary(ball);
}

/**
 * Fire-and-forget commentary pipeline: situation -> generate -> persist ->
 * broadcast. MUST never be awaited in the ball hot path — AI latency or
 * failure must not delay the scoreboard, the WebSocket fan-out, or the simulator.
 */
function commentateAndBroadcast(hub, matchId, ball) {
  (async () => {
    const situation = await buildSituation(matchId).catch(() => null);
    const text = await commentateBall(ball, situation);
    await ballService.saveCommentary(ball.id, text, isConfigured() ? env.llm.provider : 'fallback');
    hub.broadcastEvent(matchId, { type: 'commentary', seq: ball.seq, ballId: ball.id, text });
  })().catch((err) => console.error('[ai] commentary pipeline failed:', err.message));
}

/**
 * Build the grounding context for Q&A — every number comes from PostgreSQL
 * (current demo cycle), never from the model's own knowledge.
 */
async function buildMatchContext(matchId) {
  const cycleStartSeq = await ballService.getCycleStartSeq(matchId);
  const [innings1, innings2, stats1, stats2, latest] = await Promise.all([
    ballService.getScorecard(matchId, 1, cycleStartSeq),
    ballService.getScorecard(matchId, 2, cycleStartSeq),
    ballService.getPlayerStats(matchId, 1, cycleStartSeq),
    ballService.getPlayerStats(matchId, 2, cycleStartSeq),
    ballService.getLatestBall(matchId),
  ]);
  const trim = (stats) => ({
    batting: stats.batting.slice(0, 6).map((b) => ({ name: b.name, runs: b.runs, balls: b.ballsFaced, fours: b.fours, sixes: b.sixes, out: Boolean(b.dismissal) })),
    bowling: stats.bowling.slice(0, 4).map((b) => ({ name: b.name, overs: b.overs, wickets: b.wickets, runsConceded: b.runsConceded, economy: b.economy })),
  });
  return {
    innings1: { ...innings1, ...trim(stats1) },
    innings2: innings2.legalBalls > 0 ? { ...innings2, ...trim(stats2) } : 'not started',
    lastBall: latest
      ? { over: `${latest.overNumber}.${latest.ballInOver}`, bowler: latest.bowler, batsman: latest.batsman, runs: latest.runs, wicket: latest.isWicket }
      : 'none yet',
  };
}

/** Deterministic answers for common questions — used when Groq is unset/fails. */
function fallbackAnswer(question, ctx) {
  const q = question.toLowerCase();
  const current = ctx.innings2 !== 'not started' ? ctx.innings2 : ctx.innings1;
  if (current.legalBalls === 0) {
    return 'No balls have been bowled yet in this match — ask me again once play begins.';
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

  if (isConfigured() && env.llm.provider === 'groq') {
    try {
      const answer = await callGroq(
        [
          {
            role: 'system',
            content:
              'You answer fan questions about a live cricket match using ONLY the JSON match ' +
              'data provided below — every number and name must come from it. If the answer ' +
              'cannot be determined from the data, say you do not have that information. ' +
              'Never invent statistics. Keep answers friendly and under 40 words.\n\n' +
              `MATCH DATA:\n${JSON.stringify(ctx)}`,
          },
          { role: 'user', content: question },
        ],
        { maxTokens: 320 },
      );
      const clean = answer.trim();
      if (clean) return clean;
    } catch (err) {
      console.error(`[ai] Groq ask failed (${err.message}) — using grounded fallback`);
    }
  }
  return fallbackAnswer(question, ctx);
}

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
  const banned = /\b(abuse|hate|kill yourself|slur)\b/i;
  if (banned.test(text)) {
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
 * exactly three non-empty strings — otherwise the deterministic lines stand.
 */
async function summarizeInnings(matchId, inningsNumber) {
  const base = await buildHighlights(matchId, inningsNumber);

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
      if (Array.isArray(parsed) && parsed.length === 3 && parsed.every((h) => typeof h === 'string' && h.trim())) {
        return { innings: inningsNumber, score: base.score, overs: base.overs, highlights: parsed.map((h) => h.trim()), provider: 'groq' };
      }
      console.error('[ai] Groq summary did not return exactly 3 highlights — using fallback');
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
