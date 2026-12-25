import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { EmptyState, ErrorState, Loading } from '../components/StatusState'

export default function HomePage() {
  const [matches, setMatches] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    setError(null)
    api
      .listMatches()
      .then(({ matches }) => setMatches(matches))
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
      <ul className="space-y-3">
        {matches.map((m) => (
          <li key={m.id}>
            <Link
              to={`/matches/${m.id}`}
              className="block rounded-xl border border-zinc-800 p-4 transition hover:border-emerald-600 hover:bg-zinc-900"
            >
              <div className="flex items-center justify-between">
                <p className="font-semibold">
                  {m.teamA} vs {m.teamB}
                </p>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-300">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-red-400" />
                  {m.status.toUpperCase()}
                </span>
              </div>
              <p className="mt-2 text-sm text-zinc-400">
                {m.scorecard.runs}/{m.scorecard.wickets} in {m.scorecard.overs} overs · CRR{' '}
                {m.scorecard.runRate}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
