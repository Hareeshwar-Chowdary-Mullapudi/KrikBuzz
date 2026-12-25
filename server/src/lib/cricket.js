export const BUCKETS = ["0-5", "6-10", "11+"];

export const SQUADS = {
  India: ["Rohit", "Gill", "Kohli", "Iyer", "Hardik", "Jadeja", "Karthik", "Kuldeep", "Bumrah", "Shami", "Siraj"],
  Australia: ["Head", "Warner", "Smith", "Labuschagne", "Maxwell", "Stoinis", "Carey", "Cummins", "Starc", "Zampa", "Hazlewood"],
};

export const BOWLERS = {
  India: ["Bumrah", "Shami", "Siraj", "Kuldeep", "Hardik"],
  Australia: ["Cummins", "Starc", "Hazlewood", "Zampa", "Stoinis"],
};

export function oversFromLegalBalls(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completed}.${balls}`;
}

export function oversDecimal(legalBalls) {
  return legalBalls / 6;
}

export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function adjacentBuckets(bucket) {
  if (bucket === "0-5") return ["6-10"];
  if (bucket === "6-10") return ["0-5", "11+"];
  return ["6-10"];
}

export function scorePrediction(picked, actualRuns) {
  const actual = bucketForRuns(actualRuns);
  if (picked === actual) return 10;
  if (adjacentBuckets(actual).includes(picked)) return 3;
  return 0;
}

export function computeScoreboard(balls, match) {
  const cycleBalls = balls.filter((ball) => ball.cycle === match.cycle);
  const innings = match.currentInnings;
  const inningsBalls = cycleBalls.filter((ball) => ball.innings === innings);
  const runs = inningsBalls.reduce((sum, ball) => sum + ball.runs, 0);
  const wickets = inningsBalls.filter((ball) => ball.wicket).length;
  const legalBalls = inningsBalls.filter((ball) => ball.legal).length;
  const firstInningsRuns = cycleBalls
    .filter((ball) => ball.innings === 1)
    .reduce((sum, ball) => sum + ball.runs, 0);

  return {
    innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    runs,
    wickets,
    overs: oversFromLegalBalls(legalBalls),
    legalBalls,
    runRate: runRate(runs, legalBalls),
    target: match.target,
    firstInningsRuns,
    status: match.status,
    result: match.result,
    cycle: match.cycle,
    lastSeq: cycleBalls.reduce((max, ball) => Math.max(max, ball.seq), 0),
  };
}

export function battingCard(balls) {
  const card = new Map();
  for (const ball of balls) {
    if (!card.has(ball.batter)) {
      card.set(ball.batter, { name: ball.batter, runs: 0, balls: 0, out: false });
    }
    const row = card.get(ball.batter);
    if (ball.legal || ball.extraType === "noball") {
      row.balls += ball.extraType === "wide" ? 0 : 1;
    }
    if (ball.extraType !== "wide" && ball.extraType !== "bye" && ball.extraType !== "legbye") {
      row.runs += ball.batRuns;
    }
    if (ball.wicket) row.out = true;
  }
  return [...card.values()].sort((a, b) => b.runs - a.runs);
}

export function bowlingCard(balls) {
  const card = new Map();
  for (const ball of balls) {
    if (!card.has(ball.bowler)) {
      card.set(ball.bowler, { name: ball.bowler, runs: 0, wickets: 0, legalBalls: 0 });
    }
    const row = card.get(ball.bowler);
    row.runs += ball.runs;
    if (ball.wicket) row.wickets += 1;
    if (ball.legal) row.legalBalls += 1;
  }
  return [...card.values()]
    .map((row) => ({ ...row, overs: oversFromLegalBalls(row.legalBalls) }))
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
}

export function currentPlayers(teamBatting, teamBowling, inningsBalls) {
  const battingOrder = SQUADS[teamBatting] || SQUADS.India;
  const bowlingOrder = BOWLERS[teamBowling] || BOWLERS.Australia;
  const wickets = inningsBalls.filter((ball) => ball.wicket).length;
  const legalBalls = inningsBalls.filter((ball) => ball.legal).length;
  const strikerIndex = Math.min(wickets + (legalBalls % 2), battingOrder.length - 1);
  const nonStrikerIndex = Math.min(wickets === 0 ? 1 : wickets, battingOrder.length - 1);
  const overIndex = Math.floor(legalBalls / 6);
  return {
    batter: battingOrder[strikerIndex] || battingOrder[0],
    nonStriker: battingOrder[nonStrikerIndex] || battingOrder[1],
    bowler: bowlingOrder[overIndex % bowlingOrder.length] || bowlingOrder[0],
  };
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function generateDelivery({ legalBalls, wickets, chaseTarget, currentRuns }) {
  const roll = Math.random();
  if (roll < 0.06) {
    return { legal: false, extraType: "wide", batRuns: 0, extraRuns: 1, runs: 1, wicket: false };
  }
  if (roll < 0.1) {
    const batRuns = Math.random() < 0.35 ? 1 : 0;
    return { legal: false, extraType: "noball", batRuns, extraRuns: 1, runs: 1 + batRuns, wicket: false };
  }
  if (roll < 0.16 && wickets < 9) {
    return {
      legal: true,
      extraType: null,
      batRuns: 0,
      extraRuns: 0,
      runs: 0,
      wicket: true,
      wicketType: pick(["bowled", "caught", "lbw", "run out"]),
    };
  }
  const batRuns = pick([0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 4, 4, 6]);
  const delivery = { legal: true, extraType: null, batRuns, extraRuns: 0, runs: batRuns, wicket: false };
  if (chaseTarget && currentRuns + delivery.runs >= chaseTarget) {
    return delivery;
  }
  if (legalBalls >= 0) return delivery;
  return delivery;
}

export function fallbackCommentary(ball, scoreboard) {
  const score = `${scoreboard.runs}/${scoreboard.wickets}`;
  if (ball.wicket) {
    return `${ball.bowler} strikes! ${ball.batter} is ${ball.wicketType || "out"}. ${scoreboard.battingTeam} ${score}.`;
  }
  if (ball.extraType === "wide") {
    return `Wide from ${ball.bowler}. ${scoreboard.battingTeam} ${score} after ${scoreboard.overs} overs.`;
  }
  if (ball.extraType === "noball") {
    return `No-ball from ${ball.bowler}, ${ball.runs} added. ${scoreboard.battingTeam} ${score}.`;
  }
  if (ball.batRuns === 6) {
    return `${ball.batter} launches ${ball.bowler} for six. ${scoreboard.battingTeam} ${score}.`;
  }
  if (ball.batRuns === 4) {
    return `Four! ${ball.batter} finds the gap off ${ball.bowler}. ${scoreboard.battingTeam} ${score}.`;
  }
  if (ball.batRuns === 0) {
    return `Dot ball. ${ball.bowler} keeps ${ball.batter} quiet. ${scoreboard.battingTeam} ${score}.`;
  }
  return `${ball.batter} takes ${ball.batRuns} off ${ball.bowler}. ${scoreboard.battingTeam} ${score} (${scoreboard.overs}).`;
}
