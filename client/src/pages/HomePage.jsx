import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { EmptyState, ErrorState, Loading } from '../components/StatusState'

const STATUS_BADGE = {
  LIVE: { pill: 'bg-red-500/15 text-red-300', dot: 'animate-pulse bg-red-400', label: 'LIVE' },
  INNINGS_BREAK: { pill: 'bg-amber-500/15 text-amber-300', dot: 'bg-amber-400', label: 'INNINGS BREAK' },
  COMPLETED: { pill: 'bg-emerald-500/15 text-emerald-300', dot: 'bg-emerald-400', label: 'COMPLETED' },
  UPCOMING: { pill: 'bg-zinc-500/15 text-zinc-300', dot: 'bg-zinc-400', label: 'UPCOMING' },
}

export default function HomePage() {
  const [matches, setMatches] = useState(null)
  const [cachedAt, setCachedAt] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    setError(null)
    api
      .listMatches()
      .then((data) => {
        setMatches(data.matches)
        setCachedAt(data.__cachedAt ?? null)
      })
      .catch((err) => setError(err.message))
  }, [])

  useEffect(load, [load])

  if (error) {
    return <ErrorState message={`Couldn't load matches: ${error}`} onRetry={load} />
  }
  if (!matches) return <Loading label="Loading matches…" />
  if (matches.length === 0) {
    return <EmptyState title="No matches right now" hint="The demo match starts automatically once the simulator is running." />
  }

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold">Matches</h1>
      {cachedAt && (
        <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300">
          Offline — scores last updated {new Date(cachedAt).toLocaleTimeString()}
        </p>
      )}
      <ul className="space-y-3">
        {matches.map((m) => {
          const badge = STATUS_BADGE[m.status] ?? STATUS_BADGE.UPCOMING
          return (
            <li key={m.id}>
              <Link
                to={`/matches/${m.id}`}
                className="block rounded-xl border border-zinc-800 p-4 transition hover:border-emerald-600 hover:bg-zinc-900"
              >
                <div className="flex items-center justify-between">
                  <p className="font-semibold">
                    {m.teamA} vs {m.teamB}
                  </p>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${badge.pill}`}
                  >
                    <span aria-hidden className={`size-1.5 rounded-full ${badge.dot}`} />
                    {badge.label}
                  </span>
                </div>
                <p className="mt-2 text-sm text-zinc-400">
                  {m.scorecard.runs}/{m.scorecard.wickets} in {m.scorecard.overs} overs · CRR{' '}
                  {m.scorecard.runRate}
                </p>
                {m.status === 'COMPLETED' && m.result && (
                  <p className="mt-1 text-sm font-medium text-emerald-300">{m.result}</p>
                )}
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
