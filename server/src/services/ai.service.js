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

/** One line of commentary for a ball. */
async function commentateBall(ball) {
  if (isConfigured()) {
    // TODO(M6a): call provider with ball data only; fall back on failure.
  }
  if (ball.isWicket) return `${ball.bowler} strikes — ${ball.batsman} departs (${(ball.wicketKind || '').toLowerCase()})!`;
  if (ball.runs === 6) return `${ball.batsman} launches ${ball.bowler} for SIX!`;
  if (ball.runs === 4) return `Crunched away by ${ball.batsman} — four runs.`;
  if (ball.extraType === 'WIDE') return `${ball.bowler} strays down the leg side, wide called.`;
  if (ball.runs === 0) return `Dot ball. ${ball.bowler} keeps the pressure on.`;
  return `${ball.batsman} works it away for ${ball.runs}.`;
}

/**
 * "Ask the match" — answers strictly from stored data.
 * Unanswerable questions are refused rather than hallucinated.
 */
async function askMatch(matchId, question) {
  const q = question.toLowerCase();
  const scorecard = await ballService.getScorecard(matchId);
  const balls = await ballService.getBallsSince(matchId, 0);

  if (isConfigured()) {
    // TODO(M6b): RAG-style prompt with scorecard + ball data, guardrailed.
  }

  // Grounded fallbacks for common questions.
  if (/top scorer|most runs|highest scorer/.test(q)) {
    const byBatsman = new Map();
    for (const b of balls) {
      byBatsman.set(b.batsman, (byBatsman.get(b.batsman) || 0) + b.runs);
    }
    if (byBatsman.size === 0) return 'No balls have been bowled yet, so there is no top scorer.';
    const [name, runs] = [...byBatsman.entries()].sort((a, b) => b[1] - a[1])[0];
    return `${name} is the top scorer with ${runs} runs.`;
  }
  if (/score|runs|run rate/.test(q)) {
    return `The score is ${scorecard.runs}/${scorecard.wickets} after ${scorecard.overs} overs (run rate ${scorecard.runRate}).`;
  }
  if (/wicket/.test(q)) {
    return `${scorecard.wickets} wicket${scorecard.wickets === 1 ? '' : 's'} have fallen so far.`;
  }
  return "Sorry, I can only answer questions about this match's stored data — try asking about the score, wickets, or top scorer.";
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

module.exports = { commentateBall, askMatch, moderateChat, isConfigured };
