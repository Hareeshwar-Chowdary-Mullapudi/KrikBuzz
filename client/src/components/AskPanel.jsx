import { useRef, useState } from 'react'
import { api } from '../services/api'

const SUGGESTIONS = ['What is the score?', 'Who is the top scorer?', 'Best bowler so far?']
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition

/**
 * "Ask the match" (M6) — grounded Q&A against stored match data.
 * The backend refuses questions it can't answer from verified stats.
 * Voice bonus: dictate the question (Web Speech API); voice-asked
 * answers are spoken back.
 */
export default function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('')
  const [history, setHistory] = useState([]) // [{ q, a }]
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState(null)
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef(null)

  function speak(text) {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = 1.05
    window.speechSynthesis.speak(utterance)
  }

  async function ask(q, { speakAnswer = false } = {}) {
    const trimmed = q.trim()
    if (!trimmed || asking) return
    setAsking(true)
    setError(null)
    try {
      const { answer } = await api.ask(matchId, trimmed)
      setHistory((prev) => [...prev.slice(-9), { q: trimmed, a: answer }])
      setQuestion('')
      if (speakAnswer) speak(answer)
    } catch (err) {
      setError(err.message)
    } finally {
      setAsking(false)
    }
  }

  function startListening() {
    if (!SpeechRecognition || listening || asking) return
    const recognition = new SpeechRecognition()
    recognition.lang = 'en-IN'
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognitionRef.current = recognition
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript
      if (transcript) ask(transcript, { speakAnswer: true })
    }
    recognition.onend = () => setListening(false)
    recognition.onerror = () => setListening(false)
    setListening(true)
    recognition.start()
  }

  function stopListening() {
    recognitionRef.current?.stop()
    setListening(false)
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
        {SpeechRecognition && (
          <button
            type="button"
            onClick={listening ? stopListening : startListening}
            disabled={asking}
            aria-pressed={listening}
            title={listening ? 'Stop listening' : 'Ask by voice'}
            className={`rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-50 ${
              listening
                ? 'animate-pulse border-red-600 bg-red-500/15 text-red-300'
                : 'border-zinc-700 text-zinc-300 hover:border-emerald-600'
            }`}
          >
            {listening ? '■ Stop' : '🎙 Voice'}
          </button>
        )}
      </form>
      {listening && (
        <p role="status" className="mt-2 text-xs text-red-300">
          Listening… ask your question now.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}
