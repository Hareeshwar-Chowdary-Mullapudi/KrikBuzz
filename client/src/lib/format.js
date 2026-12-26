/**
 * Derive a scorecard from a list of balls (client-side mirror of the server logic).
 * Only the LATEST innings in the feed is counted — a reconnected client's
 * replay can contain balls from both innings, and they must never be summed.
 */
export function scorecardFromBalls(balls) {
  const currentInnings = balls[balls.length - 1]?.inningsNumber
  const scoped =
    currentInnings == null ? balls : balls.filter((b) => b.inningsNumber === currentInnings)
  const runs = scoped.reduce((sum, b) => sum + b.runs + b.extras, 0)
  const wickets = scoped.filter((b) => b.isWicket).length
  const legalBalls = scoped.filter((b) => b.isLegal).length
  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
  const runRate = legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00'
  return { runs, wickets, overs, runRate, legalBalls, innings: currentInnings ?? 1 }
}

/** Short label for a ball, e.g. "4", "6", "W", "wd", "nb", "lb", "•". */
export function ballLabel(ball) {
  if (ball.isWicket) return 'W'
  if (ball.extraType === 'WIDE') return 'wd'
  if (ball.extraType === 'NO_BALL') return 'nb'
  if (ball.extraType === 'LEG_BYE') return 'lb'
  if (ball.extraType === 'BYE') return 'b'
  if (ball.runs === 0) return '•'
  return String(ball.runs)
}

export function overLabel(ball) {
  return `${ball.overNumber - 1}.${ball.ballInOver}`
}

const surname = (name) => (name ?? '').replace(/^(?:[A-Z]\.\s*)+/, '')

/**
 * One-line account of a completed over, computed from its stored balls:
 * runs, wickets, who hit the boundaries and who was dismissed.
 */
export function overSummary(balls) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  const runs = balls.reduce((sum, b) => sum + b.runs + b.extras, 0)
  const wickets = balls.filter((b) => b.isWicket)
  const boundaries = (value) => {
    const counts = new Map()
    for (const b of balls) {
      if (b.runs === value) counts.set(b.batsman, (counts.get(b.batsman) ?? 0) + 1)
    }
    return [...counts].map(([name, n]) => (n > 1 ? `${surname(name)} (${n})` : surname(name))).join(', ')
  }

  const parts = [
    `${plural(runs, 'run')}${wickets.length ? ` and ${plural(wickets.length, 'wicket')}` : ''} from ${surname(balls[0]?.bowler)}'s over.`,
  ]
  if (boundaries(6)) parts.push(`Sixes: ${boundaries(6)}.`)
  if (boundaries(4)) parts.push(`Fours: ${boundaries(4)}.`)
  if (wickets.length) {
    const out = wickets.map((b) => `${surname(b.batsman)} (${(b.wicketKind ?? 'out').toLowerCase().replace(/_/g, ' ')})`)
    parts.push(`Out: ${out.join(', ')}.`)
  }
  return parts.join(' ')
}
