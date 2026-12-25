import { battingCard, bowlingCard, computeScoreboard } from "../lib/cricket.js";
import { getCurrentCycleBalls, getMatchOrThrow } from "./matchState.js";

export async function buildMatchFacts(matchId) {
  const match = await getMatchOrThrow(matchId);
  const balls = await getCurrentCycleBalls(match);
  const scoreboard = computeScoreboard(balls, match);
  const inningsBalls = balls.filter((ball) => ball.innings === match.currentInnings);
  const batting = battingCard(inningsBalls);
  const bowling = bowlingCard(inningsBalls);
  const lastBall = inningsBalls.at(-1) || balls.at(-1) || null;
  return {
    matchId: match.id,
    title: match.title,
    cycle: match.cycle,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    innings: match.currentInnings,
    runs: scoreboard.runs,
    wickets: scoreboard.wickets,
    overs: scoreboard.overs,
    runRate: scoreboard.runRate,
    target: match.target,
    result: match.result,
    topScorer: batting[0] || null,
    topBowler: bowling[0] || null,
    batting,
    bowling,
    lastBall: lastBall
      ? {
          seq: lastBall.seq,
          batter: lastBall.batter,
          bowler: lastBall.bowler,
          runs: lastBall.runs,
          wicket: lastBall.wicket,
        }
      : null,
    recentBalls: inningsBalls.slice(-12).map((ball) => ({
      seq: ball.seq,
      over: ball.over,
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      wicket: ball.wicket,
    })),
  };
}
