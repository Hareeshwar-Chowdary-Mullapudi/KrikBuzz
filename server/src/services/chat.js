import { prisma } from "../db.js";
import { moderateChat } from "./ai.js";
import { serializeChat } from "../lib/serialize.js";
import { broadcast } from "../ws/hub.js";

const hits = new Map();

export function checkRateLimit(userId) {
  const now = Date.now();
  const windowStart = now - 10_000;
  const stamps = (hits.get(userId) || []).filter((stamp) => stamp > windowStart);
  if (stamps.length >= 5) {
    hits.set(userId, stamps);
    return false;
  }
  stamps.push(now);
  hits.set(userId, stamps);
  return true;
}

export async function listChat(matchId) {
  const messages = await prisma.chatMessage.findMany({
    where: { matchId },
    include: { user: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return messages.reverse().map(serializeChat);
}

export async function postChat({ user, matchId, text }) {
  const cleaned = String(text || "").trim();
  if (!cleaned) {
    const error = new Error("text is required");
    error.status = 400;
    throw error;
  }
  if (cleaned.length > 280) {
    const error = new Error("Message is too long");
    error.status = 400;
    throw error;
  }
  if (!checkRateLimit(user.id)) {
    const error = new Error("Rate limit: 5 messages per 10 seconds");
    error.status = 429;
    throw error;
  }
  const verdict = await moderateChat(cleaned);
  if (!verdict.allowed) {
    const error = new Error(verdict.reason || "Message blocked by moderation");
    error.status = 422;
    throw error;
  }
  const message = await prisma.chatMessage.create({
    data: { userId: user.id, matchId, text: cleaned },
    include: { user: true },
  });
  const payload = serializeChat(message);
  broadcast(matchId, payload);
  return payload;
}
