import { useState } from 'react'
import { api } from '../services/api'

const SUGGESTIONS = ['What is the score?', 'Who is the top scorer?', 'Best bowler so far?']

/**
 * "Ask the match" (M6) — grounded Q&A against stored match data.
 * The backend refuses questions it can't answer from verified stats.
 */
export default function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('')
  const [history, setHistory] = useState([]) // [{ q, a }]
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState(null)

  async function ask(q) {
    const trimmed = q.trim()
    if (!trimmed || asking) return
    setAsking(true)
    setError(null)
    try {
      const { answer } = await api.ask(matchId, trimmed)
      setHistory((prev) => [...prev.slice(-9), { q: trimmed, a: answer }])
      setQuestion('')
    } catch (err) {
      setError(err.message)
    } finally {
      setAsking(false)
    }
  }

  return (
    <section aria-label="Ask the match" className="rounded-xl border border-zinc-800 p-4">
      <h2 className="text-sm font-semibold text-zinc-300">Ask the match</h2>

      <div className="mt-3 space-y-3 text-sm" aria-live="polite">
        {history.length === 0 && (
          <p className="text-zinc-500">
            Ask about the score, wickets, top scorer or best bowler — answers come only from
            verified match data.
          </p>
        )}
        {history.map((item, i) => (
          <div key={i} className="space-y-1">
            <p className="text-right">
              <span className="inline-block rounded-lg bg-zinc-800 px-3 py-1.5 text-zinc-200">
                {item.q}
              </span>
            </p>
            <p>
              <span className="inline-block rounded-lg bg-emerald-500/10 px-3 py-1.5 text-emerald-200">
                {item.a}
              </span>
            </p>
          </div>
        ))}
        {asking && <p className="text-xs text-zinc-500">Checking the scorebook…</p>}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={asking}
            onClick={() => ask(s)}
            className="rounded-full border border-zinc-700 px-3 py-1 text-xs text-zinc-400 hover:border-emerald-600 hover:text-zinc-200 disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          ask(question)
        }}
        className="mt-3 flex gap-2"
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scores, players, wickets…"
          maxLength={300}
          className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={asking || !question.trim()}
          className="rounded-md bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          Ask
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}
