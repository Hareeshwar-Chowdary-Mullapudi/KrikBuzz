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

/** GET /api/matches/:id/innings-summary?innings=<1|2> — three highlights from stored data. */
async function inningsSummary(req, res, next) {
  try {
    const innings = parseInt(req.query.innings || '1', 10);
    if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    const summary = await aiService.summarizeInnings(req.params.id, innings);
    res.json({ summary });
  } catch (err) {
    next(err);
  }
}

module.exports = { ask, inningsSummary };
