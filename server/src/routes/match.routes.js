const { Router } = require('express');
const matchController = require('../controllers/match.controller');
const predictionController = require('../controllers/prediction.controller');
const chatController = require('../controllers/chat.controller');
const askController = require('../controllers/ask.controller');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = Router();

// Matches & live feed
router.get('/', matchController.listMatches);
router.get('/:id', matchController.getMatch);
router.get('/:id/balls', matchController.getBalls);

// Predictions & leaderboard
router.post('/:id/predictions', requireAuth, predictionController.createPrediction);
router.get('/:id/leaderboard', predictionController.getLeaderboard);

// Fan chat
router.post('/:id/chat', requireAuth, chatController.postMessage);
router.get('/:id/chat', chatController.getMessages);

// Ask the match (AI)
router.post('/:id/ask', askController.ask);

// Admin-only simulation
router.post('/:id/simulate', requireAuth, requireAdmin, matchController.simulateBall);

module.exports = router;
