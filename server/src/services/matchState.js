import { prisma } from "../db.js";
import { computeScoreboard } from "../lib/cricket.js";
import { serializeBall } from "../lib/serialize.js";

export async function getMatchOrThrow(matchId) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    const error = new Error("Match not found");
    error.status = 404;
    throw error;
  }
  return match;
}

export async function getMatchBalls(matchId, { since = 0, cycle } = {}) {
  return prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: Number(since) || 0 },
      ...(cycle ? { cycle } : {}),
    },
    orderBy: { seq: "asc" },
  });
}

export async function getCurrentCycleBalls(match) {
  return prisma.ball.findMany({
    where: { matchId: match.id, cycle: match.cycle },
    orderBy: { seq: "asc" },
  });
}

export async function getScoreboard(matchId) {
  const match = await getMatchOrThrow(matchId);
  const balls = await getCurrentCycleBalls(match);
  return { match, balls, scoreboard: computeScoreboard(balls, match) };
}

export async function listMatches() {
  const matches = await prisma.match.findMany({ orderBy: { createdAt: "asc" } });
  const payload = [];
  for (const match of matches) {
    const balls = await getCurrentCycleBalls(match);
    payload.push({
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: match.status,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      cycle: match.cycle,
      result: match.result,
      scoreboard: computeScoreboard(balls, match),
    });
  }
  return payload;
}

export function ballsAfterSeq(balls, since, scoreboardFactory) {
  return balls.map((ball) => serializeBall(ball, scoreboardFactory ? scoreboardFactory(ball) : undefined));
}
