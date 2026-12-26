const matchService = require('../services/match.service');
const ballService = require('../services/ball.service');
const predictionService = require('../services/prediction.service');
const aiService = require('../services/ai.service');
const env = require('../config/env');
const prisma = require('../config/prisma');

async function listMatches(req, res, next) {
  try {
    const matches = await matchService.listMatches();
    res.json({ matches });
  } catch (err) {
    next(err);
  }
}

async function getMatch(req, res, next) {
  try {
    const match = await matchService.getMatch(req.params.id);
    // Current innings only — never an aggregate of both innings.
    const scorecard = await ballService.getLiveSummary(match.id);
    // Chase context for the scoreboard (null outside a simulated chase).
    const simState = await prisma.simulatorState.findUnique({
      where: { matchId: match.id },
      select: { target: true },
    });
    res.json({
      match,
      scorecard,
      target: scorecard.innings === 2 ? (simState?.target ?? null) : null,
      maxOvers: env.maxOvers,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/matches/:id/balls?since=<seq> — polling fallback for the live feed. */
async function getBalls(req, res, next) {
  try {
    const since = parseInt(req.query.since || '0', 10) || 0;
    const balls = await ballService.getBallsSince(req.params.id, since);
    if (balls.length === 0) await matchService.getMatchRaw(req.params.id); // 404 for unknown matches
    res.json({ balls });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/matches/:id/scorecard?innings=<n>
 * Match totals (legal-ball overs, run rate) plus full batting/bowling cards.
 */
async function getScorecard(req, res, next) {
  try {
    const innings = req.query.innings ? parseInt(req.query.innings, 10) : null;
    const cycleStartSeq = await ballService.getCycleStartSeq(req.params.id);
    const scorecard = await ballService.getScorecard(req.params.id, innings, cycleStartSeq);
    const stats = await ballService.getPlayerStats(req.params.id, innings, cycleStartSeq);
    res.json({ scorecard, ...stats });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/matches/:id/simulate — admin only.
 * Body may specify inningsNumber/overNumber/ballInOver/runs/extras/etc.
 * Batsman/bowler default to the current simulator state so ad-hoc balls
 * slot into the live match sensibly.
 */
async function simulateBall(req, res, next) {
  try {
    const hub = req.app.get('hub');
    const match = await matchService.getMatchRaw(req.params.id);
    const state = await prisma.simulatorState.findUnique({ where: { matchId: match.id } });
    let { batsmanId, bowlerId } = req.body;
    if (!batsmanId || !bowlerId) {
      const battingTeamId = (req.body.inningsNumber ?? state?.currentInnings ?? 1) === 1
        ? match.teamAId
        : match.teamBId;
      const bowlingTeamId = battingTeamId === match.teamAId ? match.teamBId : match.teamAId;
      const [batsman, bowler] = await Promise.all([
        prisma.player.findFirst({ where: { teamId: battingTeamId }, orderBy: { battingOrder: 'asc' } }),
        prisma.player.findFirst({ where: { teamId: bowlingTeamId, role: { in: ['BOWLER', 'ALL_ROUNDER'] } } }),
      ]);
      batsmanId = batsmanId ?? state?.strikerId ?? batsman.id;
      bowlerId = bowlerId ?? state?.bowlerId ?? bowler.id;
    }

    const stored = await ballService.recordBall(match.id, {
      inningsNumber: req.body.inningsNumber ?? state?.currentInnings ?? 1,
      overNumber: req.body.overNumber ?? state?.currentOver ?? 1,
      ballInOver: req.body.ballInOver ?? state?.currentBall ?? 1,
      batsmanId,
      bowlerId,
      runs: req.body.runs ?? 0,
      extras: req.body.extras ?? 0,
      extraType: req.body.extraType ?? null,
      isLegal: req.body.isLegal ?? true,
      isWicket: req.body.isWicket ?? false,
      wicketKind: req.body.wicketKind ?? null,
      meta: req.body.meta ?? null,
    });
    hub.broadcastBall(match.id, stored);
    // AI commentary runs async — the HTTP response must not wait for it.
    aiService.commentateAndBroadcast(hub, match.id, stored);
    // Over complete? Settle its predictions and push the leaderboard (M4).
    const settled = await predictionService.settleOverIfComplete(match.id, stored);
    if (settled) {
      hub.broadcastEvent(match.id, { type: 'over_settled', ...settled });
    }
    res.status(201).json({ ball: stored, settled });
  } catch (err) {
    next(err);
  }
}

module.exports = { listMatches, getMatch, getBalls, getScorecard, simulateBall };
