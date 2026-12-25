import { Router } from "express";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import { getMatchBalls, getMatchOrThrow, getScoreboard, listMatches } from "../services/matchState.js";
import { serializeBall } from "../lib/serialize.js";
import { computeScoreboard } from "../lib/cricket.js";
import { recordDelivery } from "../services/engine.js";
import { getLeaderboard, getPredictionWindow, placePrediction } from "../services/predictions.js";
import { listChat, postChat } from "../services/chat.js";
import { askMatch } from "../services/ai.js";
import { buildMatchFacts } from "../services/facts.js";

const router = Router();

router.get("/", async (_req, res) => {
  res.json({ matches: await listMatches() });
});

router.get("/:id", async (req, res, next) => {
  try {
    const { match, scoreboard } = await getScoreboard(req.params.id);
    const summaries = await prisma.inningsSummary.findMany({
      where: { matchId: match.id, cycle: match.cycle },
      orderBy: { innings: "asc" },
    });
    const window = await getPredictionWindow(match.id);
    res.json({
      match: {
        id: match.id,
        title: match.title,
        teamA: match.teamA,
        teamB: match.teamB,
        status: match.status,
        battingTeam: match.battingTeam,
        bowlingTeam: match.bowlingTeam,
        cycle: match.cycle,
        target: match.target,
        result: match.result,
      },
      scoreboard,
      summaries,
      predictionWindow: {
        innings: window.innings,
        openOver: window.openOver,
        currentOver: window.currentOver,
        accepting: window.accepting,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/:id/balls", async (req, res, next) => {
  try {
    const match = await getMatchOrThrow(req.params.id);
    const since = Number(req.query.since || 0);
    const balls = await getMatchBalls(match.id, { since });
    const cycleBalls = await prisma.ball.findMany({
      where: { matchId: match.id, cycle: match.cycle },
      orderBy: { seq: "asc" },
    });
    res.json({
      balls: balls.map((ball) => {
        const upTo = cycleBalls.filter((item) => item.cycle === ball.cycle && item.seq <= ball.seq);
        return serializeBall(ball, computeScoreboard(upTo, { ...match, currentInnings: ball.innings, cycle: ball.cycle }));
      }),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/simulate", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    await getMatchOrThrow(req.params.id);
    const ball = await recordDelivery(req.params.id, req.body || {});
    res.status(201).json({ ball: serializeBall(ball) });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/predictions", requireAuth, async (req, res, next) => {
  try {
    await getMatchOrThrow(req.params.id);
    const prediction = await placePrediction({
      userId: req.user.id,
      matchId: req.params.id,
      innings: req.body?.innings,
      over: req.body?.over,
      bucket: req.body?.bucket,
    });
    res.status(201).json({ prediction });
  } catch (error) {
    next(error);
  }
});

router.get("/:id/predictions/me", requireAuth, async (req, res, next) => {
  try {
    const match = await getMatchOrThrow(req.params.id);
    const predictions = await prisma.prediction.findMany({
      where: { userId: req.user.id, matchId: match.id, cycle: match.cycle },
      orderBy: [{ innings: "asc" }, { over: "asc" }],
    });
    res.json({ predictions });
  } catch (error) {
    next(error);
  }
});

router.get("/:id/leaderboard", async (req, res, next) => {
  try {
    await getMatchOrThrow(req.params.id);
    res.json({ leaderboard: await getLeaderboard(req.params.id) });
  } catch (error) {
    next(error);
  }
});

router.get("/:id/chat", async (req, res, next) => {
  try {
    await getMatchOrThrow(req.params.id);
    res.json({ messages: await listChat(req.params.id) });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/chat", requireAuth, async (req, res, next) => {
  try {
    await getMatchOrThrow(req.params.id);
    const message = await postChat({ user: req.user, matchId: req.params.id, text: req.body?.text });
    res.status(201).json({ message });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/ask", requireAuth, async (req, res, next) => {
  try {
    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ error: "question is required" });
    const facts = await buildMatchFacts(req.params.id);
    const answer = await askMatch(question, facts);
    res.json({ answer });
  } catch (error) {
    next(error);
  }
});

export default router;
