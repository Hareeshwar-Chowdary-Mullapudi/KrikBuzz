const predictionService = require('../services/prediction.service');

/** POST /api/matches/:id/predictions — { innings, over, bucket } */
async function createPrediction(req, res, next) {
  try {
    const prediction = await predictionService.createPrediction(
      req.user,
      req.params.id,
      req.body || {}
    );
    res.status(201).json({ prediction });
  } catch (err) {
    next(err);
  }
}

/** GET /api/matches/:id/leaderboard */
async function getLeaderboard(req, res, next) {
  try {
    const leaderboard = await predictionService.getLeaderboard(req.params.id);
    res.json({ leaderboard });
  } catch (err) {
    next(err);
  }
}

module.exports = { createPrediction, getLeaderboard };
