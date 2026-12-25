import { useEffect, useState } from 'react'
import { api } from '../services/api'
import { useAuth } from '../context/AuthContext'
import { ErrorState, Loading } from '../components/StatusState'

const EXTRA_TYPES = ['', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE']
const WICKET_KINDS = ['BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET']

const inputCls =
  'w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-emerald-500'

/**
 * Admin console — record deliveries into a match by hand (e.g. to drive a
 * real game while the simulator covers the demo). Admin role only; the
 * backend enforces it again on every request.
 */
export default function AdminPage() {
  const { user } = useAuth()
  const [matches, setMatches] = useState(null)
  const [matchId, setMatchId] = useState('')
  const [form, setForm] = useState({ runs: 0, extras: 0, extraType: '', isWicket: false, wicketKind: 'BOWLED' })
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (user?.role !== 'ADMIN') return
    api
      .listMatches()
      .then((d) => {
        setMatches(d.matches)
        setMatchId(d.matches[0]?.id ?? '')
      })
      .catch((err) => setError(err.message))
  }, [user])

  if (!user) return <ErrorState message="Log in as an admin to use this page." />
  if (user.role !== 'ADMIN') return <ErrorState message="Admins only — this area is restricted." />
  if (!matches && !error) return <Loading label="Loading matches…" />

  function set(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  async function submit(e) {
    e.preventDefault()
    if (!matchId || sending) return
    setSending(true)
    setError(null)
    setResult(null)
    try {
      const payload = {
        runs: Number(form.runs),
        extras: Number(form.extras),
        extraType: form.extraType || null,
        isWicket: form.isWicket,
        wicketKind: form.isWicket ? form.wicketKind : null,
      }
      const data = await api.simulateBall(matchId, payload)
      setResult(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">Admin console</h1>

      <form onSubmit={submit} className="space-y-3 rounded-xl border border-zinc-800 p-4">
        <div>
          <label htmlFor="admin-match" className="mb-1 block text-xs text-zinc-500">
            Match
          </label>
          <select id="admin-match" value={matchId} onChange={(e) => setMatchId(e.target.value)} className={inputCls}>
            {matches?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.teamA?.name} vs {m.teamB?.name} ({m.id})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="admin-runs" className="mb-1 block text-xs text-zinc-500">
              Runs off the bat
            </label>
            <select id="admin-runs" value={form.runs} onChange={(e) => set('runs', e.target.value)} className={inputCls}>
              {[0, 1, 2, 3, 4, 5, 6].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="admin-extras" className="mb-1 block text-xs text-zinc-500">
              Extra runs
            </label>
            <select id="admin-extras" value={form.extras} onChange={(e) => set('extras', e.target.value)} className={inputCls}>
              {[0, 1, 2, 3, 4, 5, 6, 7].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="admin-extra-type" className="mb-1 block text-xs text-zinc-500">
            Extra type
          </label>
          <select id="admin-extra-type" value={form.extraType} onChange={(e) => set('extraType', e.target.value)} className={inputCls}>
            {EXTRA_TYPES.map((t) => (
              <option key={t} value={t}>
                {t || 'None'}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={form.isWicket}
            onChange={(e) => set('isWicket', e.target.checked)}
            className="size-4 accent-emerald-500"
          />
          Wicket on this ball
        </label>

        {form.isWicket && (
          <div>
            <label htmlFor="admin-wicket-kind" className="mb-1 block text-xs text-zinc-500">
              Dismissal
            </label>
            <select id="admin-wicket-kind" value={form.wicketKind} onChange={(e) => set('wicketKind', e.target.value)} className={inputCls}>
              {WICKET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="submit"
          disabled={sending || !matchId}
          className="w-full rounded-md bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {sending ? 'Recording…' : 'Record ball'}
        </button>
      </form>

      {error && (
        <p role="alert" className="rounded-md border border-red-900 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}

      {result && (
        <section aria-label="Recorded ball" className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-4 text-sm">
          <p className="font-medium text-emerald-300">
            Ball recorded — seq {result.ball.seq} ({result.ball.bowler} to {result.ball.batsman})
          </p>
          {result.settled && (
            <p className="mt-1 text-zinc-300">
              Over {result.settled.over} settled: {result.settled.runs} runs ({result.settled.actual}) —{' '}
              {result.settled.settled} prediction{result.settled.settled === 1 ? '' : 's'} scored.
            </p>
          )}
        </section>
      )}
    </div>
  )
}
