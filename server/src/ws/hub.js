import { WebSocketServer } from "ws";
import { getMatchBalls, getMatchOrThrow, getScoreboard } from "../services/matchState.js";
import { serializeBall } from "../lib/serialize.js";
import { computeScoreboard } from "../lib/cricket.js";
import { prisma } from "../db.js";

const rooms = new Map();
let redisPub = null;
let redisSub = null;

function roomSet(matchId) {
  if (!rooms.has(matchId)) rooms.set(matchId, new Set());
  return rooms.get(matchId);
}

export function attachRedis(pub, sub) {
  redisPub = pub;
  redisSub = sub;
  if (!redisSub) return;
  redisSub.psubscribe("krikbuzz:match:*");
  redisSub.on("pmessage", (_pattern, channel, message) => {
    const matchId = channel.split(":").pop();
    fanoutLocal(matchId, message, true);
  });
}

function fanoutLocal(matchId, message, fromRedis = false) {
  const sockets = rooms.get(matchId);
  if (sockets) {
    for (const socket of sockets) {
      if (socket.replaying) {
        socket.pending.push(message);
        continue;
      }
      if (socket.readyState === 1) socket.send(message);
    }
  }
  if (!fromRedis && redisPub) {
    redisPub.publish(`krikbuzz:match:${matchId}`, message);
  }
}

export function broadcast(matchId, payload) {
  fanoutLocal(matchId, JSON.stringify(payload));
}

export function createWsHub(server) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", async (socket, request) => {
    socket.pending = [];
    socket.replaying = true;
    try {
      const url = new URL(request.url, "http://localhost");
      const matchId = url.searchParams.get("matchId");
      const since = Number(url.searchParams.get("since") || 0);
      if (!matchId) {
        socket.close(1008, "matchId required");
        return;
      }

      roomSet(matchId).add(socket);
      socket.on("close", () => roomSet(matchId).delete(socket));
      socket.on("error", () => roomSet(matchId).delete(socket));

      const match = await getMatchOrThrow(matchId);
      const missed = await getMatchBalls(matchId, { since });
      const { scoreboard } = await getScoreboard(matchId);

      socket.send(JSON.stringify({ type: "hello", matchId, since, scoreboard }));

      const cycleBalls = await prisma.ball.findMany({
        where: { matchId, cycle: match.cycle },
        orderBy: { seq: "asc" },
      });

      let lastSeq = since;
      for (const ball of missed) {
        const upTo = cycleBalls.filter((item) => item.seq <= ball.seq);
        const board = computeScoreboard(upTo, { ...match, currentInnings: ball.innings });
        socket.send(JSON.stringify(serializeBall(ball, board)));
        lastSeq = ball.seq;
      }

      socket.replaying = false;
      for (const message of socket.pending) {
        try {
          const parsed = JSON.parse(message);
          if (parsed.type === "ball" && parsed.seq <= lastSeq) continue;
        } catch {
          // Forward non-JSON payloads as-is.
        }
        if (socket.readyState === 1) socket.send(message);
      }
      socket.pending = [];
    } catch (error) {
      socket.close(1011, error.message || "Unable to join match");
    }
  });

  return wss;
}
