/** Derive a scorecard from a list of balls (client-side mirror of the server logic). */
export function scorecardFromBalls(balls) {
  const runs = balls.reduce((sum, b) => sum + b.runs + b.extras, 0)
  const wickets = balls.filter((b) => b.isWicket).length
  const legalBalls = balls.filter((b) => b.isLegal).length
  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
  const runRate = legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00'
  return { runs, wickets, overs, runRate }
}

/** Short label for a ball, e.g. "4", "6", "W", "wd", "•". */
export function ballLabel(ball) {
  if (ball.isWicket) return 'W'
  if (ball.extraType === 'WIDE') return 'wd'
  if (ball.extraType === 'NO_BALL') return 'nb'
  if (ball.runs === 0) return '•'
  return String(ball.runs)
}

export function overLabel(ball) {
  return `${ball.overNumber - 1}.${ball.ballInOver}`
}
