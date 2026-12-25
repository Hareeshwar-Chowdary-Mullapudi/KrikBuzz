const chatService = require('../services/chat.service');

/** POST /api/matches/:id/chat — { text } */
async function postMessage(req, res, next) {
  try {
    const hub = req.app.get('hub');
    const message = await chatService.postMessage(req.user, req.params.id, req.body?.text);
    hub.broadcastChat(req.params.id, message);
    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
}

/** GET /api/matches/:id/chat — recent history for new joiners. */
async function getMessages(req, res, next) {
  try {
    const messages = await chatService.getRecentMessages(req.params.id);
    res.json({ messages });
  } catch (err) {
    next(err);
  }
}

module.exports = { postMessage, getMessages };
