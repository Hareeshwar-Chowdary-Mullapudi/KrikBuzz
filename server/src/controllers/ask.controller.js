const aiService = require('../services/ai.service');

/** POST /api/matches/:id/ask — { question } -> { answer } */
async function ask(req, res, next) {
  try {
    const { question } = req.body || {};
    if (!question || !question.trim()) {
      return res.status(400).json({ error: 'Question is required' });
    }
    const answer = await aiService.askMatch(req.params.id, question.trim());
    res.json({ answer });
  } catch (err) {
    next(err);
  }
}

module.exports = { ask };
