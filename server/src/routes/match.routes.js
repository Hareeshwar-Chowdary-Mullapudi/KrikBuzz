const { Router } = require('express');
const matchController = require('../controllers/match.controller');
const predictionController = require('../controllers/prediction.controller');
const chatController = require('../controllers/chat.controller');
const askController = require('../controllers/ask.controller');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { createRateLimiter } = require('../middleware/rateLimit');
const {
  predictionSchema,
  chatSchema,
  askSchema,
  simulateSchema,
} = require('../validation/schemas');

const router = Router();

// Ask hits an external LLM — cap per IP so one fan can't run up provider cost.
const askLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: 'Too many questions — try again in a minute',
});

// Matches & live feed
router.get('/', matchController.listMatches);
router.get('/:id', matchController.getMatch);
router.get('/:id/balls', matchController.getBalls);
router.get('/:id/scorecard', matchController.getScorecard);

// Predictions & leaderboard
router.post(
  '/:id/predictions',
  requireAuth,
  validate(predictionSchema),
  predictionController.createPrediction
);
router.get('/:id/leaderboard', predictionController.getLeaderboard);

// Fan chat
router.post('/:id/chat', requireAuth, validate(chatSchema), chatController.postMessage);
router.get('/:id/chat', chatController.getMessages);

// Ask the match (AI)
router.post('/:id/ask', askLimiter, validate(askSchema), askController.ask);

// AI innings summary (three highlights from stored data)
router.get('/:id/innings-summary', askLimiter, askController.inningsSummary);

// Admin-only simulation
router.post(
  '/:id/simulate',
  requireAuth,
  requireAdmin,
  validate(simulateSchema),
  matchController.simulateBall
);

module.exports = router;
