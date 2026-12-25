import { useState } from 'react'
import { api } from '../services/api'
import { useAuth } from '../context/AuthContext'

/** Fan chat — realtime via the WS hub, posting via the API (rate limited + moderated). */
export default function ChatPanel({ matchId, messages }) {
  const { user } = useAuth()
  const [text, setText] = useState('')
  const [error, setError] = useState(null)
  const [sending, setSending] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    setError(null)
    try {
      await api.postChat(matchId, text.trim())
      setText('')
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <section aria-label="Fan chat" className="flex flex-col rounded-xl border border-zinc-800 p-4">
      <h2 className="text-sm font-semibold text-zinc-300">Fan chat</h2>

      <ul className="mt-3 max-h-56 flex-1 space-y-2 overflow-y-auto text-sm" aria-live="polite">
        {messages.length === 0 && (
          <li className="text-zinc-500">No messages yet — be the first to cheer!</li>
        )}
        {messages.map((m) => (
          <li key={m.id}>
            <span className="font-medium text-emerald-300">{m.user?.name ?? 'Fan'}: </span>
            <span className="text-zinc-200">{m.text}</span>
          </li>
        ))}
      </ul>

      {user ? (
        <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cheer your team…"
            maxLength={500}
            className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="rounded-md bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            Send
          </button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-zinc-500">Log in to join the chat.</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}
