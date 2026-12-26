import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../services/api'
import { ErrorState, Loading } from '../components/StatusState'
import InningsSummary from '../components/InningsSummary'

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

function inningsTotal(data) {
  if (!data?.scorecard || data.scorecard.legalBalls === 0) return null
  return `${data.scorecard.runs}/${data.scorecard.wickets} (${data.scorecard.overs} ov)`
}

/**
 * Full scorecard — both innings kept strictly separate (tabs + summary),
 * with target / runs required shown while the chase is on.
 */
export default function ScorecardPage() {
  const { id } = useParams()
  const [matchInfo, setMatchInfo] = useState(null)
  const [innings, setInnings] = useState(1)
  const [cards, setCards] = useState({ 1: null, 2: null })
  const [summaries, setSummaries] = useState({ 1: null, 2: null })
  const [cachedAt, setCachedAt] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    api
      .getMatch(id)
      .then((data) => {
        setMatchInfo(data)
        if (data.__cachedAt) setCachedAt(data.__cachedAt)
      })
      .catch((err) => setError(err.message))
  }, [id])

  const load = useCallback(() => {
    // Fetch both innings together so switching tabs never flashes empty data.
    Promise.all([api.getScorecard(id, 1), api.getScorecard(id, 2)])
      .then(([one, two]) => {
        setCards({ 1: one, 2: two })
        const at = one.__cachedAt ?? two.__cachedAt
        if (at) setCachedAt(at)
      })
      .catch((err) => setError(err.message))
  }, [id])

  // AI innings summary (three highlights) — fetched once per innings, only
  // after that innings has actually produced balls (404/empty otherwise is
  // fine: the summary card just stays hidden).
  useEffect(() => {
    const card = cards[innings]
    if (!card?.scorecard || card.scorecard.legalBalls === 0 || summaries[innings]) return
    api
      .getInningsSummary(id, innings)
      .then((data) => setSummaries((s) => ({ ...s, [innings]: data.summary })))
      .catch(() => {})
  }, [id, innings, cards, summaries])

  useEffect(() => {
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])

  if (error) return <ErrorState message={error} />

  const data = cards[innings]
  const target = matchInfo?.target
  const maxOvers = matchInfo?.maxOvers ?? 20
  const chase = cards[2]?.scorecard
  const completed = matchInfo?.match?.status === 'COMPLETED' && matchInfo.match.result
  // Only while the chase is genuinely alive — never on a completed match,
  // never "needed off 0 balls".
  const chaseOn =
    !completed &&
    target != null &&
    chase &&
    chase.legalBalls > 0 &&
    chase.legalBalls < maxOvers * 6 &&
    chase.runs < target &&
    chase.wickets < 10
  const runsRequired = chaseOn ? target - chase.runs : null
  const ballsLeft = chaseOn ? maxOvers * 6 - chase.legalBalls : null

  return (
    <div className="space-y-4">
      <Link to={`/matches/${id}`} className="text-sm text-emerald-400 hover:underline">
        ← Back to live match
      </Link>

      {cachedAt && (
        <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300">
          Offline — scorecard last updated {new Date(cachedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
      )}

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

      {/* Both innings, always separate. */}
      <div className="grid grid-cols-2 gap-2 text-sm">
        {[1, 2].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setInnings(n)}
            className={`rounded-xl border p-3 text-left ${
              innings === n ? 'border-emerald-700 bg-emerald-950/30' : 'border-zinc-800'
            }`}
          >
            <span className="block text-xs text-zinc-500">
              Innings {n}
              {matchInfo ? ` — ${n === 1 ? matchInfo.match.teamA : matchInfo.match.teamB}` : ''}
            </span>
            <span className="mt-0.5 block font-semibold text-zinc-100">
              {inningsTotal(cards[n]) ?? 'Yet to bat'}
            </span>
          </button>
        ))}
      </div>

      {chaseOn && (
        <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/30 px-4 py-2 text-sm text-emerald-200">
          Target {target} — need {runsRequired} runs off {ballsLeft} balls
          {ballsLeft > 0 && ` (req. rate ${((runsRequired / ballsLeft) * 6).toFixed(2)})`}
        </p>
      )}

      {completed && (
        <p
          role="status"
          className="rounded-xl border border-emerald-700 bg-emerald-950/50 px-4 py-2 text-sm font-semibold text-emerald-200"
        >
          MATCH COMPLETED — {matchInfo.match.result}
        </p>
      )}

      {!data ? (
        <Loading label="Loading scorecard…" />
      ) : (
        <>
          <InningsSummary summary={summaries[innings]} />

          <section aria-label="Batting" className="rounded-xl border border-zinc-800 p-4">
            <h2 className="mb-2 text-sm font-semibold text-zinc-300">
              Batting — Innings {innings}
            </h2>
            <BattingCard rows={data.batting} />
          </section>

          <section aria-label="Bowling" className="rounded-xl border border-zinc-800 p-4">
            <h2 className="mb-2 text-sm font-semibold text-zinc-300">
              Bowling — Innings {innings}
            </h2>
            <BowlingCard rows={data.bowling} />
          </section>
        </>
      )}
    </div>
  )
}
