import { useEffect, useMemo, useState } from 'react'
import { api } from '../services/api'
import { useAuth } from '../context/AuthContext'

const BUCKETS = ['0-5', '6-10', '11+']

function pointsFor(predicted, actual) {
  const diff = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual))
  return diff === 0 ? 10 : diff === 1 ? 3 : 0
}

/**
 * Next-over predictions (M4): fans pick a runs bucket for the upcoming over.
 * One per fan per over; the backend locks an over the moment it starts.
 * The leaderboard refreshes live from `over_settled` socket events.
 */
export default function PredictionsPanel({ matchId, balls, overSettled, maxOvers = 20 }) {
  const { user } = useAuth()
  const [mine, setMine] = useState({}) // "innings:over" -> bucket
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [leaderboard, setLeaderboard] = useState([])

  // The predictable over is always the one after the latest bowled over:
  // once a ball exists in over N, over N has started and is locked.
  const latest = balls[balls.length - 1]
  const target = useMemo(() => {
    if (!latest) return null
    if (latest.overNumber < maxOvers) return { innings: latest.inningsNumber, over: latest.overNumber + 1 }
    // Last over of an innings: next comes the chase, or nothing.
    return latest.inningsNumber === 1 ? { innings: 2, over: 1 } : null
  }, [latest, maxOvers])

  // Back to innings 1 means a new demo cycle: earlier picks no longer apply.
  const [seenInnings, setSeenInnings] = useState(null)
  if (latest && latest.inningsNumber !== seenInnings) {
    if (latest.inningsNumber < seenInnings) setMine({})
    setSeenInnings(latest.inningsNumber)
  }

  const targetKey = target ? `${target.innings}:${target.over}` : null
  const myPick = targetKey ? mine[targetKey] : null

  // Result of the user's most recently settled prediction.
  const settledKey = overSettled ? `${overSettled.innings}:${overSettled.over}` : null
  const settledPick = settledKey ? mine[settledKey] : null

  useEffect(() => {
    api
      .leaderboard(matchId)
      .then((d) => setLeaderboard(d.leaderboard))
      .catch(() => {})
  }, [matchId])

  useEffect(() => {
    if (overSettled?.leaderboard) setLeaderboard(overSettled.leaderboard)
  }, [overSettled])

  async function pick(bucket) {
    if (!target || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await api.predict(matchId, { innings: target.innings, over: target.over, bucket })
      setMine((prev) => ({ ...prev, [targetKey]: bucket }))
    } catch (err) {
      setError(err.message)
      // 409 = already predicted or over locked — reflect that in the UI.
      if (err.status === 409 && /already predicted/i.test(err.message)) {
        setMine((prev) => ({ ...prev, [targetKey]: prev[targetKey] ?? '—' }))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section aria-label="Predictions" className="rounded-xl border border-zinc-800 p-4">
      <h2 className="text-sm font-semibold text-zinc-300">Predict the next over</h2>

      {settledPick && settledPick !== '—' && (
        <p role="status" className="mt-2 rounded-md bg-zinc-900 px-3 py-2 text-xs text-zinc-300">
          Over {overSettled.over}: {overSettled.runs} runs ({overSettled.actual}) — you picked{' '}
          {settledPick} and scored{' '}
          <span className="font-semibold text-emerald-300">
            {pointsFor(settledPick, overSettled.actual)} pts
          </span>
        </p>
      )}

      {user ? (
        target ? (
          <div className="mt-3">
            <p className="text-xs text-zinc-500">
              {target.innings === 2 && latest.inningsNumber === 1 ? 'Chase, over' : 'Over'} {target.over} runs? Locks as soon as the over starts.
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => (
                <button
                  key={b}
                  type="button"
                  disabled={submitting || Boolean(myPick)}
                  onClick={() => pick(b)}
                  aria-pressed={myPick === b}
                  className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${
                    myPick === b
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-emerald-600 disabled:opacity-50'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
            {myPick && (
              <p className="mt-2 text-xs text-zinc-500">
                {myPick === '—'
                  ? 'You already predicted this over.'
                  : `Locked in: ${myPick} runs for over ${target.over}.`}
              </p>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs text-zinc-500">
            {latest ? 'This is the last over of the match.' : 'Predictions open once the innings begins.'}
          </p>
        )
      ) : (
        <p className="mt-2 text-xs text-zinc-500">Log in to predict and earn points.</p>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}

      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Leaderboard
      </h3>
      <ol className="mt-2 space-y-1 text-sm">
        {leaderboard.length === 0 && (
          <li className="text-xs text-zinc-500">No points yet — settled overs appear here.</li>
        )}
        {leaderboard.slice(0, 10).map((entry) => (
          <li key={entry.userId} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-zinc-300">
              <span className="text-zinc-500">{entry.rank}.</span> {entry.name}
              {user?.id === entry.userId && <span className="text-emerald-400"> (you)</span>}
            </span>
            <span className="shrink-0 font-semibold text-emerald-300">{entry.points} pts</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
