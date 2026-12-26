import { Link } from 'react-router-dom'
import { StatusPill } from './MatchCard'
import TeamLogo from './TeamLogo'

function Side({ team }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
      <TeamLogo team={team} size="lg" />
      <p className="w-full truncate font-semibold">{team.name}</p>
      <p className="text-2xl font-bold tabular-nums sm:text-3xl">
        {team.score ?? <span className="text-base font-normal text-emerald-200/50">–</span>}
      </p>
      <p className="h-5 text-xs text-emerald-200/70">
        {team.overs && `${team.overs} overs`}
        {team.batting && ' · batting'}
      </p>
    </div>
  )
}

/** Hero for the always-live demo match. */
export default function FeaturedMatch({ card, loading, error, onRetry }) {
  return (
    <section
      aria-label="Featured live match"
      className="relative overflow-hidden rounded-2xl border border-emerald-800/60 bg-gradient-to-br from-pitch-light via-pitch to-zinc-950 p-5 sm:p-6"
    >
      <span aria-hidden className="absolute left-1/2 top-1/2 h-72 w-[34rem] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border border-emerald-300/10" />
      <span aria-hidden className="absolute left-1/2 top-1/2 h-40 w-14 -translate-x-1/2 -translate-y-1/2 rounded bg-emerald-300/5" />

      <div className="relative">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">Featured match · {card?.format ?? 'T20'}</p>
            <h2 className="mt-0.5 truncate text-lg font-bold">{card?.seriesName ?? 'KrikBuzz Demo T20'}</h2>
          </div>
          {card && <StatusPill card={card} />}
        </div>

        {card ? (
          <>
            <div className="mt-5 flex items-center gap-3">
              <Side team={card.a} />
              <span className="text-sm font-bold text-emerald-200/50">VS</span>
              <Side team={card.b} />
            </div>
            <p className="mt-3 text-center text-sm font-medium text-amber-200">
              {card.note}
              {!card.stale && card.statusLabel === 'COMPLETED' && ' · next match starts shortly'}
            </p>
          </>
        ) : (
          <div role="status" className="flex min-h-44 flex-col items-center justify-center gap-3 text-center text-sm text-emerald-100/80">
            {loading ? 'Connecting to the live demo match…' : (error ?? 'The live demo match is not available right now.')}
            {!loading && (
              <button type="button" onClick={onRetry} className="rounded-md border border-emerald-600 px-4 py-1.5 hover:bg-emerald-800/50">
                Try again
              </button>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-emerald-700/40 pt-4">
          <p className="text-xs text-emerald-200/70">
            {card?.venue && `${card.venue} · `}Always-live demo: ball by ball, predictions, chat and AI
          </p>
          <Link
            to="/matches/demo"
            className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            Watch live
          </Link>
        </div>
      </div>
    </section>
  )
}
