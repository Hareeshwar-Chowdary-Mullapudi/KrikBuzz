import test from "node:test";
import assert from "node:assert/strict";
import {
  bucketForRuns,
  computeScoreboard,
  oversFromLegalBalls,
  runRate,
  scorePrediction,
} from "../src/lib/cricket.js";
import { checkRateLimit } from "../src/services/chat.js";
import { answerFromFacts, groundedGuard, localModeration } from "../src/services/ai.js";

test("overs count legal balls only", () => {
  assert.equal(oversFromLegalBalls(0), "0.0");
  assert.equal(oversFromLegalBalls(6), "1.0");
  assert.equal(oversFromLegalBalls(8), "1.2");
});

test("run rate uses legal balls", () => {
  assert.equal(runRate(12, 6), 12);
  assert.equal(runRate(0, 0), 0);
});

test("scoreboard ignores previous cycles and counts wickets", () => {
  const match = {
    cycle: 2,
    currentInnings: 1,
    battingTeam: "India",
    bowlingTeam: "Australia",
    status: "live",
    target: null,
    result: null,
  };
  const balls = [
    { cycle: 1, innings: 1, runs: 6, legal: true, wicket: false, seq: 1 },
    { cycle: 2, innings: 1, runs: 4, legal: true, wicket: false, seq: 2 },
    { cycle: 2, innings: 1, runs: 1, legal: false, wicket: false, seq: 3 },
    { cycle: 2, innings: 1, runs: 0, legal: true, wicket: true, seq: 4 },
  ];
  const board = computeScoreboard(balls, match);
  assert.equal(board.runs, 5);
  assert.equal(board.wickets, 1);
  assert.equal(board.overs, "0.2");
});

test("prediction scoring awards 10, 3 or 0", () => {
  assert.equal(scorePrediction("6-10", 8), 10);
  assert.equal(scorePrediction("0-5", 8), 3);
  assert.equal(scorePrediction("0-5", 14), 0);
  assert.equal(bucketForRuns(11), "11+");
});

test("chat rate limit allows 5 messages per 10 seconds", () => {
  const userId = `rate-${Date.now()}`;
  for (let i = 0; i < 5; i += 1) assert.equal(checkRateLimit(userId), true);
  assert.equal(checkRateLimit(userId), false);
});

test("ask fallback stays grounded and moderation catches abuse", () => {
  const facts = {
    battingTeam: "India",
    runs: 42,
    wickets: 1,
    overs: "5.2",
    runRate: 7.87,
    topScorer: { name: "Kohli", runs: 28 },
  };
  assert.match(answerFromFacts("Who is the top scorer?", facts), /Kohli/);
  assert.equal(groundedGuard("Kohli has 28", facts), true);
  assert.equal(groundedGuard("Kohli has 99", facts), false);
  assert.equal(localModeration("you are an idiot"), true);
  assert.equal(localModeration("What a shot!"), false);
});
