const matchService = require('../services/match.service');
const ballService = require('../services/ball.service');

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
    const scorecard = await ballService.getScorecard(match.id);
    res.json({ match, scorecard });
  } catch (err) {
    next(err);
  }
}

/** GET /api/matches/:id/balls?since=<seq> — polling fallback for the live feed. */
async function getBalls(req, res, next) {
  try {
    const since = parseInt(req.query.since || '0', 10) || 0;
    const balls = await ballService.getBallsSince(req.params.id, since);
    res.json({ balls });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/matches/:id/simulate — admin only.
 * Body: ball fields to inject (used by tests/ops; the auto simulator
 * runs separately via simulator.service).
 */
async function simulateBall(req, res, next) {
  try {
    const hub = req.app.get('hub');
    const match = await matchService.getMatch(req.params.id);
    const stored = await ballService.recordBall(match.id, {
      innings: req.body.innings ?? 1,
      over: req.body.over ?? 1,
      ballInOver: req.body.ballInOver ?? 1,
      batsman: req.body.batsman ?? 'Test Batter',
      bowler: req.body.bowler ?? 'Test Bowler',
      runs: req.body.runs ?? 0,
      extras: req.body.extras ?? 0,
      extraType: req.body.extraType ?? null,
      isLegal: req.body.isLegal ?? true,
      isWicket: req.body.isWicket ?? false,
      wicketKind: req.body.wicketKind ?? null,
    });
    hub.broadcastBall(match.id, stored);
    res.status(201).json({ ball: stored });
  } catch (err) {
    next(err);
  }
}

module.exports = { listMatches, getMatch, getBalls, simulateBall };
