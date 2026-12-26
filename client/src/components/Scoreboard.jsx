import { scorecardFromBalls } from '../lib/format'

function FinalScore({ team, card }) {
  return (
    <div className="flex items-baseline justify-between text-sm">
      <span className="text-emerald-200/80">{team}</span>
      <span className="font-semibold tabular-nums text-emerald-100">
        {card.runs}/{card.wickets}{' '}
        <span className="font-normal text-emerald-200/70">({card.overs} ov)</span>
      </span>
    </div>
  )
}

/**
 * Live scoreboard — derived from the ball feed, accurate to the ball.
 *
 * Always shows ONLY the current batting team's score. During the chase
 * (innings 2) it adds target, runs required, balls remaining (legal
 * deliveries only) and required run rate; during innings 1 no chase
 * information is shown. Updates automatically with every delivery.
 *
 * When `result` is set (match_result event or a completed match loaded
 * from the API) it switches to the final view: MATCH COMPLETED badge,
 * the result text and both teams' final scores.
 */
export default function Scoreboard({ match, balls, status, target, maxOvers = 20, result = null, cachedAt = null, snapshot = null }) {
  const fromBalls = scorecardFromBalls(balls)
  // Offline / pre-socket: no ball feed yet — fall back to the last scorecard
  // snapshot from the API so the score is never a misleading 0/0.
  const { runs, wickets, overs, runRate, legalBalls, innings } =
    balls.length === 0 && snapshot ? snapshot : fromBalls

  // Offline PWA mode: data came from the local cache — say exactly how old.
  const offlineNote = cachedAt
    ? `Offline — scores last updated ${new Date(cachedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
    : null

  const battingTeam = innings === 2 ? (match?.teamB ?? 'Team B') : (match?.teamA ?? 'Team A')

  // The chase line only makes sense while the chase is actually alive —
  // never "0 runs needed" or "runs needed from 0 balls".
  const chasing = innings === 2 && target != null
  const runsRequired = chasing ? Math.max(target - runs, 0) : null
  const ballsLeft = chasing ? Math.max(maxOvers * 6 - legalBalls, 0) : null
  const chaseLive = chasing && runsRequired > 0 && ballsLeft > 0 && wickets < 10
  const requiredRate = chaseLive ? ((runsRequired / ballsLeft) * 6).toFixed(2) : null

  if (result) {
    return (
      <section
        aria-label="Match result"
        className="rounded-xl bg-gradient-to-br from-emerald-900 to-emerald-950 p-4 shadow-lg"
      >
        {offlineNote && (
          <p className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300">
            {offlineNote}
          </p>
        )}
        <div className="flex items-center justify-between text-sm text-emerald-200/80">
          <span className="font-medium uppercase tracking-wide">
            {match?.teamA ?? 'Team A'} vs {match?.teamB ?? 'Team B'}
          </span>
          <span
            role="status"
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs font-semibold text-emerald-300"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-emerald-400" />
            MATCH COMPLETED
          </span>
        </div>

        <p className="mt-3 text-2xl font-bold tracking-tight" aria-live="polite">
          {result.result}
        </p>

        <div className="mt-3 space-y-1 border-t border-emerald-800 pt-3">
          <FinalScore team={match?.teamA ?? 'Team A'} card={result.innings1} />
          <FinalScore team={match?.teamB ?? 'Team B'} card={result.chase} />
        </div>
      </section>
    )
  }

  return (
    <section
      aria-label="Live scoreboard"
      className="rounded-xl bg-gradient-to-br from-emerald-900 to-emerald-950 p-4 shadow-lg"
    >
      {offlineNote && (
        <p className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300">
          {offlineNote}
        </p>
      )}
      <div className="flex items-center justify-between text-sm text-emerald-200/80">
        <span className="font-medium uppercase tracking-wide">
          {match?.teamA ?? 'Team A'} vs {match?.teamB ?? 'Team B'}
        </span>
        <span
          role="status"
          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${
            status === 'live' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'
          }`}
        >
          <span
            aria-hidden
            className={`size-1.5 rounded-full ${
              status === 'live' ? 'animate-pulse bg-red-400' : 'bg-amber-400'
            }`}
          />
          {status === 'live' ? 'LIVE' : status === 'reconnecting' ? 'RECONNECTING' : 'CONNECTING'}
          {' · '}INNINGS {innings}
        </span>
      </div>

      <p className="mt-3 text-4xl font-bold tabular-nums tracking-tight" aria-live="polite">
        {runs}/{wickets}
      </p>
      <p className="mt-1 text-sm text-emerald-200/80">
        <span className="font-medium text-emerald-100">{battingTeam}</span> batting · {overs} overs
        {' · '}CRR <span className="font-semibold text-emerald-100">{runRate}</span>
      </p>

      {chaseLive && (
        <div
          className="mt-3 border-t border-emerald-800 pt-3 text-sm text-emerald-100"
          aria-live="polite"
        >
          <p>
            <span className="text-lg font-semibold">{runsRequired} runs needed</span>
          </p>
          <p className="mt-0.5 text-emerald-200/80">
            From {ballsLeft} balls · Target: {target}
          </p>
          {requiredRate && (
            <p className="mt-0.5 text-emerald-200/80">
              Required run rate: <span className="font-semibold text-emerald-100">{requiredRate}</span>
            </p>
          )}
        </div>
      )}
    </section>
  )
}
