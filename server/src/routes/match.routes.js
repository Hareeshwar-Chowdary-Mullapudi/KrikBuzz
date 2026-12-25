const { Router } = require('express');
const matchController = require('../controllers/match.controller');
const predictionController = require('../controllers/prediction.controller');
const chatController = require('../controllers/chat.controller');
const askController = require('../controllers/ask.controller');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const {
  predictionSchema,
  chatSchema,
  askSchema,
  simulateSchema,
} = require('../validation/schemas');

const router = Router();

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
router.post('/:id/ask', validate(askSchema), askController.ask);

// Admin-only simulation
router.post(
  '/:id/simulate',
  requireAuth,
  requireAdmin,
  validate(simulateSchema),
  matchController.simulateBall
);

module.exports = router;
