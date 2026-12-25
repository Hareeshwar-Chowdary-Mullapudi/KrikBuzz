import { prisma } from "../db.js";
import { BUCKETS, scorePrediction } from "../lib/cricket.js";
import { getCurrentCycleBalls, getMatchOrThrow } from "./matchState.js";
import { broadcast } from "../ws/hub.js";

export function nextOpenOver(match, balls) {
  const inningsBalls = balls.filter((ball) => ball.innings === match.currentInnings);
  const legalBalls = inningsBalls.filter((ball) => ball.legal).length;
  const startedOver = Math.floor(legalBalls / 6) + (legalBalls % 6 === 0 && legalBalls > 0 ? 0 : 0);
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const overStarted = inningsBalls.some((ball) => ball.over === currentOver);
  if (!overStarted) {
    return { innings: match.currentInnings, over: currentOver, locked: false };
  }
  return { innings: match.currentInnings, over: currentOver + 1, locked: false, liveOver: currentOver, startedOver };
}

export async function getPredictionWindow(matchId) {
  const match = await getMatchOrThrow(matchId);
  const balls = await getCurrentCycleBalls(match);
  const inningsBalls = balls.filter((ball) => ball.innings === match.currentInnings);
  const legalBalls = inningsBalls.filter((ball) => ball.legal).length;
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const overHasStarted = inningsBalls.some((ball) => ball.over === currentOver);
  const openOver = overHasStarted ? currentOver + 1 : currentOver;
  const inningsOver = match.status !== "live" || legalBalls >= Number(process.env.OVERS_PER_INNINGS || 6) * 6 || inningsBalls.filter((b) => b.wicket).length >= 10;
  return {
    match,
    balls,
    currentOver,
    openOver,
    locked: overHasStarted,
    accepting: !inningsOver && openOver <= Number(process.env.OVERS_PER_INNINGS || 6),
    innings: match.currentInnings,
  };
}

export async function placePrediction({ userId, matchId, innings, over, bucket }) {
  if (!BUCKETS.includes(bucket)) {
    const error = new Error("bucket must be 0-5, 6-10 or 11+");
    error.status = 400;
    throw error;
  }
  const window = await getPredictionWindow(matchId);
  if (Number(innings) !== window.innings || Number(over) !== window.openOver || !window.accepting) {
    const error = new Error("Predictions for this over are locked");
    error.status = 409;
    throw error;
  }
  try {
    return await prisma.prediction.create({
      data: {
        userId,
        matchId,
        cycle: window.match.cycle,
        innings: Number(innings),
        over: Number(over),
        bucket,
      },
    });
  } catch (error) {
    if (error.code === "P2002") {
      const duplicate = new Error("One prediction per fan per over");
      duplicate.status = 409;
      throw duplicate;
    }
    throw error;
  }
}

export async function scoreCompletedOver(match, innings, over) {
  const balls = await prisma.ball.findMany({
    where: { matchId: match.id, cycle: match.cycle, innings, over },
  });
  const legalBalls = balls.filter((ball) => ball.legal).length;
  if (legalBalls < 6 && balls.filter((ball) => ball.innings === innings).length) {
    const inningsBalls = await prisma.ball.findMany({
      where: { matchId: match.id, cycle: match.cycle, innings },
    });
    const wickets = inningsBalls.filter((ball) => ball.wicket).length;
    const legal = inningsBalls.filter((ball) => ball.legal).length;
    const oversDone = legal >= Number(process.env.OVERS_PER_INNINGS || 6) * 6 || wickets >= 10;
    if (!oversDone && legalBalls < 6) return null;
  }
  const actualRuns = balls.reduce((sum, ball) => sum + ball.runs, 0);
  const pending = await prisma.prediction.findMany({
    where: { matchId: match.id, cycle: match.cycle, innings, over, scored: false },
  });
  for (const prediction of pending) {
    await prisma.prediction.update({
      where: { id: prediction.id },
      data: { scored: true, points: scorePrediction(prediction.bucket, actualRuns) },
    });
  }
  const leaderboard = await getLeaderboard(match.id);
  broadcast(match.id, { type: "leaderboard", leaderboard, over, innings, actualRuns });
  return { actualRuns, leaderboard };
}

export async function getLeaderboard(matchId) {
  const match = await getMatchOrThrow(matchId);
  const rows = await prisma.prediction.groupBy({
    by: ["userId"],
    where: { matchId, cycle: match.cycle, scored: true },
    _sum: { points: true },
  });
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) } },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return rows
    .map((row) => ({
      userId: row.userId,
      name: byId.get(row.userId)?.name || "Fan",
      points: row._sum.points || 0,
    }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
    .map((row, index) => ({ rank: index + 1, ...row }));
}
