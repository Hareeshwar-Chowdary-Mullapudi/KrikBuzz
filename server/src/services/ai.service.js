const env = require('../config/env');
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
        model: env.llm.model || 'llama-3.1-8b-instant',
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

/** Deterministic one-liner — always available, used when Groq is unset or fails. */
function fallbackCommentary(ball) {
  if (ball.isWicket) return `${ball.bowler} strikes — ${ball.batsman} departs (${(ball.wicketKind || '').toLowerCase()})!`;
  if (ball.runs === 6) return `${ball.batsman} launches ${ball.bowler} for SIX!`;
  if (ball.runs === 4) return `Crunched away by ${ball.batsman} — four runs.`;
  if (ball.extraType === 'WIDE') return `${ball.bowler} strays down the leg side, wide called.`;
  if (ball.extraType === 'NO_BALL') return `No ball called — ${ball.bowler} oversteps, free hit coming.`;
  if (ball.runs === 0) return `Dot ball. ${ball.bowler} keeps the pressure on.`;
  return `${ball.batsman} works it away for ${ball.runs}.`;
}

/**
 * One line of commentary for a ball, generated from the actual delivery
 * data only. Groq failure/timeout falls back to the deterministic line so
 * commentary is never missing.
 */
async function commentateBall(ball) {
  if (isConfigured() && env.llm.provider === 'groq') {
    try {
      const line = await callGroq(
        [
          {
            role: 'system',
            content:
              'You are a cricket commentator. Write ONE short line (max 18 words) of lively ' +
              'commentary for the delivery described as JSON. Use only the given facts — ' +
              'never invent scores, player names, or match context. No hashtags, no emojis.',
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
            }),
          },
        ],
        { maxTokens: 48 },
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
 * Fire-and-forget commentary pipeline: generate -> persist -> broadcast.
 * MUST never be awaited in the ball hot path — AI latency or failure must
 * not delay the scoreboard, the WebSocket fan-out, or the simulator.
 */
function commentateAndBroadcast(hub, matchId, ball) {
  (async () => {
    const text = await commentateBall(ball);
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
        { maxTokens: 120 },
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
      ]);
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

module.exports = { commentateBall, commentateAndBroadcast, askMatch, moderateChat, isConfigured };
