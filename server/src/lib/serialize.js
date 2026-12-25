export function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function serializeBall(ball, scoreboard) {
  return {
    type: "ball",
    seq: ball.seq,
    matchId: ball.matchId,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    legal: ball.legal,
    runs: ball.runs,
    batRuns: ball.batRuns,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType,
    wicket: ball.wicket,
    wicketType: ball.wicketType,
    batter: ball.batter,
    bowler: ball.bowler,
    commentary: ball.commentary,
    createdAt: ball.createdAt,
    scoreboard: scoreboard || undefined,
  };
}

export function serializeChat(message) {
  return {
    type: "chat",
    id: message.id,
    matchId: message.matchId,
    text: message.text,
    createdAt: message.createdAt,
    user: {
      id: message.user.id,
      name: message.user.name,
    },
  };
}
