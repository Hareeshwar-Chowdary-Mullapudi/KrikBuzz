import { scorecardFromBalls } from '../lib/format'

/** Live scoreboard — derived from the ball feed, accurate to the ball. */
export default function Scoreboard({ match, balls, status }) {
  const { runs, wickets, overs, runRate } = scorecardFromBalls(balls)
  const innings = balls[balls.length - 1]?.inningsNumber ?? 1

  return (
    <section
      aria-label="Live scoreboard"
      className="rounded-xl bg-gradient-to-br from-emerald-900 to-emerald-950 p-4 shadow-lg"
    >
      <div className="flex items-center justify-between text-sm text-emerald-200/80">
        <span className="font-medium">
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
        </span>
      </div>

      <div className="mt-3 flex items-end justify-between">
        <div>
          <p className="text-4xl font-bold tabular-nums tracking-tight" aria-live="polite">
            {runs}/{wickets}
          </p>
          <p className="mt-1 text-sm text-emerald-200/80">Overs: {overs}</p>
        </div>
        <div className="text-right text-sm text-emerald-200/80">
          <p>
            CRR <span className="font-semibold text-emerald-100">{runRate}</span>
          </p>
          <p className="mt-1">Innings {innings}</p>
        </div>
      </div>
    </section>
  )
}
