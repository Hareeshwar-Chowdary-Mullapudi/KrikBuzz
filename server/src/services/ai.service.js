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

/** Chat moderation. Returns { allowed, reason? }. */
async function moderateChat(text) {
  if (isConfigured()) {
    // TODO(M5): provider-based moderation with fallback to the filter below.
  }
  // Baseline filter so moderation works before the LLM is wired in.
  const banned = /\b(abuse|hate|kill yourself|slur)\b/i;
  if (banned.test(text)) {
    return { allowed: false, reason: 'Message blocked by moderation' };
  }
  return { allowed: true };
}

module.exports = { commentateBall, askMatch, moderateChat, isConfigured };
