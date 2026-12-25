import { prisma } from "../db.js";
import { config } from "../config.js";
import {
  computeScoreboard,
  currentPlayers,
  generateDelivery,
} from "../lib/cricket.js";
import { serializeBall } from "../lib/serialize.js";
import { broadcast } from "../ws/hub.js";
import { getCurrentCycleBalls, getMatchOrThrow } from "./matchState.js";
import { scoreCompletedOver } from "./predictions.js";
import { generateCommentary, summarizeInnings } from "./ai.js";
import { buildMatchFacts } from "./facts.js";

let ticking = false;

function inningsComplete(inningsBalls) {
  const wickets = inningsBalls.filter((ball) => ball.wicket).length;
  const legal = inningsBalls.filter((ball) => ball.legal).length;
  return wickets >= 10 || legal >= config.oversPerInnings * 6;
}

async function persistCommentary(ball, scoreboard) {
  const commentary = await generateCommentary(ball, scoreboard);
  const updated = await prisma.ball.update({
    where: { id: ball.id },
    data: { commentary },
  });
  broadcast(ball.matchId, { type: "commentary", seq: ball.seq, commentary });
  return updated;
}

async function maybeSummarize(match, innings) {
  const facts = await buildMatchFacts(match.id);
  const summary = await summarizeInnings({ ...facts, innings });
  const stored = await prisma.inningsSummary.upsert({
    where: { matchId_cycle_innings: { matchId: match.id, cycle: match.cycle, innings } },
    update: summary,
    create: { matchId: match.id, cycle: match.cycle, innings, ...summary },
  });
  broadcast(match.id, { type: "innings_summary", ...stored });
  return stored;
}

async function advanceMatch(match, balls) {
  const inningsBalls = balls.filter((ball) => ball.innings === match.currentInnings);
  if (!inningsComplete(inningsBalls)) return match;

  await maybeSummarize(match, match.currentInnings).catch(() => {});

  if (match.currentInnings === 1) {
    const firstInningsRuns = inningsBalls.reduce((sum, ball) => sum + ball.runs, 0);
    return prisma.match.update({
      where: { id: match.id },
      data: {
        currentInnings: 2,
        battingTeam: match.bowlingTeam,
        bowlingTeam: match.battingTeam,
        target: firstInningsRuns + 1,
        status: "live",
        result: null,
      },
    });
  }

  const second = inningsBalls.reduce((sum, ball) => sum + ball.runs, 0);
  const target = match.target || 0;
  let result = "Match tied";
  if (second >= target) result = `${match.battingTeam} won by ${10 - inningsBalls.filter((b) => b.wicket).length} wickets`;
  else result = `${match.bowlingTeam} won by ${target - 1 - second} runs`;

  broadcast(match.id, { type: "match_complete", result });

  return prisma.match.update({
    where: { id: match.id },
    data: {
      cycle: match.cycle + 1,
      currentInnings: 1,
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
      target: null,
      status: "live",
      result: null,
    },
  });
}

export async function recordDelivery(matchId, override = {}) {
  const match = await getMatchOrThrow(matchId);
  const balls = await getCurrentCycleBalls(match);
  const lastSeq = await prisma.ball.aggregate({
    where: { matchId },
    _max: { seq: true },
  });
  const seq = (lastSeq._max.seq || 0) + 1;
  const inningsBalls = balls.filter((ball) => ball.innings === match.currentInnings);
  const legalBalls = inningsBalls.filter((ball) => ball.legal).length;
  const wickets = inningsBalls.filter((ball) => ball.wicket).length;
  const currentRuns = inningsBalls.reduce((sum, ball) => sum + ball.runs, 0);
  const players = currentPlayers(match.battingTeam, match.bowlingTeam, inningsBalls);
  const generated = generateDelivery({
    legalBalls,
    wickets,
    chaseTarget: match.currentInnings === 2 ? match.target : null,
    currentRuns,
  });
  const delivery = { ...generated, ...override };
  const over = Math.floor(legalBalls / 6) + 1;
  const legalInOver = inningsBalls.filter((ball) => ball.over === over && ball.legal).length;
  const ballInOver = delivery.legal === false ? legalInOver : legalInOver + 1;

  const ball = await prisma.ball.create({
    data: {
      matchId,
      seq,
      cycle: match.cycle,
      innings: match.currentInnings,
      over,
      ballInOver,
      legal: delivery.legal !== false,
      runs: Number(delivery.runs || 0),
      batRuns: Number(delivery.batRuns || 0),
      extraRuns: Number(delivery.extraRuns || 0),
      extraType: delivery.extraType || null,
      wicket: Boolean(delivery.wicket),
      wicketType: delivery.wicket ? delivery.wicketType || "out" : null,
      batter: delivery.batter || players.batter,
      bowler: delivery.bowler || players.bowler,
      commentary: null,
    },
  });

  const updatedBalls = [...balls, ball];
  const scoreboard = computeScoreboard(updatedBalls, match);
  broadcast(matchId, serializeBall(ball, scoreboard));
  broadcast(matchId, { type: "score", scoreboard });

  persistCommentary(ball, scoreboard).catch(() => {});

  const legalAfter = updatedBalls.filter((item) => item.innings === match.currentInnings && item.legal).length;
  const overJustEnded =
    ball.legal && (legalAfter % 6 === 0 || inningsComplete(updatedBalls.filter((item) => item.innings === match.currentInnings)));
  if (overJustEnded) {
    await scoreCompletedOver(match, match.currentInnings, over);
  }

  const chaseWon = match.currentInnings === 2 && match.target && scoreboard.runs >= match.target;
  if (chaseWon || inningsComplete(updatedBalls.filter((item) => item.innings === match.currentInnings))) {
    const nextMatch = await advanceMatch(match, updatedBalls);
    const nextBalls = await getCurrentCycleBalls(nextMatch);
    broadcast(matchId, { type: "score", scoreboard: computeScoreboard(nextBalls, nextMatch) });
  }

  return ball;
}

export function startSimulator() {
  if (!config.simulatorEnabled || config.nodeEnv === "test") return;
  const loop = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await recordDelivery("demo");
    } catch (error) {
      console.error("Simulator tick failed", error.message);
    } finally {
      ticking = false;
    }
  };
  setTimeout(loop, 800);
  setInterval(loop, config.ballIntervalMs);
}
