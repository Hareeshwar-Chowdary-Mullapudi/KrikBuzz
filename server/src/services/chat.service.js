const prisma = require('../config/prisma');
const aiService = require('./ai.service');

/**
 * Fan chat (M5): realtime per match, rate limited to 5 messages per
 * 10 seconds per fan, with AI moderation (abuse -> HTTP 422).
 */

const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10_000;

/** userId -> timestamps of recent messages (in-memory; Redis for multi-instance later). */
const recentByUser = new Map();

function checkRateLimit(userId) {
  const now = Date.now();
  const stamps = (recentByUser.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (stamps.length >= RATE_LIMIT) {
    recentByUser.set(userId, stamps);
    return false;
  }
  stamps.push(now);
  recentByUser.set(userId, stamps);
  return true;
}

// Housekeeping: drop entries whose window has fully expired, so the map
// stays bounded by recently-active chatters only.
const sweeper = setInterval(() => {
  const cutoff = Date.now() - RATE_WINDOW_MS;
  for (const [userId, stamps] of recentByUser) {
    const fresh = stamps.filter((t) => t > cutoff);
    if (fresh.length === 0) recentByUser.delete(userId);
    else recentByUser.set(userId, fresh);
  }
}, RATE_WINDOW_MS);
sweeper.unref();

async function postMessage(user, matchId, text) {
  const trimmed = (text || '').trim();
  if (!trimmed) {
    throw Object.assign(new Error('Message text is required'), { status: 400 });
  }
  if (trimmed.length > 500) {
    throw Object.assign(new Error('Message too long (max 500 chars)'), { status: 400 });
  }
  if (!checkRateLimit(user.id)) {
    throw Object.assign(new Error('Rate limit: max 5 messages per 10 seconds'), { status: 429 });
  }

  const moderation = await aiService.moderateChat(trimmed);
  if (!moderation.allowed) {
    throw Object.assign(new Error(moderation.reason || 'Message blocked by moderation'), {
      status: 422,
    });
  }

  const message = await prisma.chatMessage.create({
    data: { userId: user.id, matchId, text: trimmed },
    include: { user: { select: { id: true, name: true } } },
  });
  return message;
}

async function getRecentMessages(matchId, limit = 50) {
  const messages = await prisma.chatMessage.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: { user: { select: { id: true, name: true } } },
  });
  return messages.reverse();
}

module.exports = { postMessage, getRecentMessages };
