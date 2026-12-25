import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../services/api'
import { ErrorState, Loading } from '../components/StatusState'

const REFRESH_MS = 5000

function BattingCard({ rows }) {
  if (!rows?.length) return <p className="text-sm text-zinc-500">No batting yet.</p>
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
          <th className="py-1 font-medium">Batter</th>
          <th className="py-1 text-right font-medium">R</th>
          <th className="py-1 text-right font-medium">B</th>
          <th className="py-1 text-right font-medium">4s</th>
          <th className="py-1 text-right font-medium">6s</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.batsmanId} className="border-t border-zinc-800/60">
            <td className="py-1.5 pr-2">
              <span className="text-zinc-200">{r.name}</span>
              <span className="block text-xs text-zinc-500">
                {r.dismissal ? `out (${r.dismissal.toLowerCase()})` : 'not out'}
              </span>
            </td>
            <td className="py-1.5 text-right font-semibold text-zinc-100">{r.runs}</td>
            <td className="py-1.5 text-right text-zinc-400">{r.ballsFaced}</td>
            <td className="py-1.5 text-right text-zinc-400">{r.fours}</td>
            <td className="py-1.5 text-right text-zinc-400">{r.sixes}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function BowlingCard({ rows }) {
  if (!rows?.length) return <p className="text-sm text-zinc-500">No bowling yet.</p>
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
          <th className="py-1 font-medium">Bowler</th>
          <th className="py-1 text-right font-medium">O</th>
          <th className="py-1 text-right font-medium">R</th>
          <th className="py-1 text-right font-medium">W</th>
          <th className="py-1 text-right font-medium">Econ</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.bowlerId} className="border-t border-zinc-800/60">
            <td className="py-1.5 pr-2 text-zinc-200">{r.name}</td>
            <td className="py-1.5 text-right text-zinc-400">{r.overs}</td>
            <td className="py-1.5 text-right text-zinc-400">{r.runsConceded}</td>
            <td className="py-1.5 text-right font-semibold text-zinc-100">{r.wickets}</td>
            <td className="py-1.5 text-right text-zinc-400">{r.economy}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Full scorecard — batting + bowling cards per innings, refreshed live. */
export default function ScorecardPage() {
  const { id } = useParams()
  const [innings, setInnings] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    api
      .getScorecard(id, innings)
      .then(setData)
      .catch((err) => setError(err.message))
  }, [id, innings])

  useEffect(() => {
    setData(null)
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])

  if (error) return <ErrorState message={error} />

  const card = data?.scorecard

  return (
    <div className="space-y-4">
      <Link to={`/matches/${id}`} className="text-sm text-emerald-400 hover:underline">
        ← Back to live match
      </Link>

      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">Scorecard</h1>
        <div className="flex gap-1 rounded-md border border-zinc-800 p-0.5" role="tablist">
          {[1, 2].map((n) => (
            <button
              key={n}
              role="tab"
              aria-selected={innings === n}
              onClick={() => setInnings(n)}
              className={`rounded px-3 py-1 text-sm ${
                innings === n ? 'bg-emerald-500 font-medium text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Innings {n}
            </button>
          ))}
        </div>
      </div>

      {!data ? (
        <Loading label="Loading scorecard…" />
      ) : (
        <>
          <p className="rounded-xl border border-zinc-800 p-4 text-sm">
            <span className="text-xl font-bold text-zinc-100">
              {card.runs}/{card.wickets}
            </span>
            <span className="ml-3 text-zinc-400">
              Overs {card.overs} · CRR {card.runRate}
            </span>
          </p>

          <section aria-label="Batting" className="rounded-xl border border-zinc-800 p-4">
            <h2 className="mb-2 text-sm font-semibold text-zinc-300">Batting</h2>
            <BattingCard rows={data.batting} />
          </section>

          <section aria-label="Bowling" className="rounded-xl border border-zinc-800 p-4">
            <h2 className="mb-2 text-sm font-semibold text-zinc-300">Bowling</h2>
            <BowlingCard rows={data.bowling} />
          </section>
        </>
      )}
    </div>
  )
}
