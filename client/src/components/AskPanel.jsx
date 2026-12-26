import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'

const SUGGESTIONS = ['What is the score?', 'Who is the top scorer?', 'Best bowler so far?']
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
const SPEECH_SYNTHESIS_SUPPORTED = typeof window !== 'undefined' && 'speechSynthesis' in window

const SPEECH_ERRORS = {
  'not-allowed': 'Microphone permission denied. Allow mic access in your browser or type your question below.',
  'service-not-allowed': 'Microphone access is blocked by your browser. Type your question below instead.',
  'audio-capture': 'No microphone found. Check your audio device or type your question below.',
  'no-speech': 'No speech detected. Try again or type your question below.',
  network: 'Voice recognition network error. Try again or type your question below.',
}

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
  const [speakingIdx, setSpeakingIdx] = useState(null)
  const recognitionRef = useRef(null)

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort?.()
      if (SPEECH_SYNTHESIS_SUPPORTED) window.speechSynthesis.cancel()
    }
  }, [])

  function speak(text, idx = null) {
    if (!SPEECH_SYNTHESIS_SUPPORTED) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = 1.05
    utterance.onend = () => setSpeakingIdx(null)
    utterance.onerror = () => setSpeakingIdx(null)
    setSpeakingIdx(idx)
    window.speechSynthesis.speak(utterance)
  }

  function stopSpeaking() {
    if (!SPEECH_SYNTHESIS_SUPPORTED) return
    window.speechSynthesis.cancel()
    setSpeakingIdx(null)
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
    setError(null)
    const recognition = new SpeechRecognition()
    recognition.lang = 'en-IN'
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognitionRef.current = recognition
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript
      if (transcript) {
        setQuestion(transcript)
        ask(transcript, { speakAnswer: true })
      }
    }
    recognition.onend = () => setListening(false)
    recognition.onerror = (event) => {
      setListening(false)
      if (event.error !== 'aborted') {
        setError(SPEECH_ERRORS[event.error] || 'Voice input failed. Please type your question below.')
      }
    }
    setListening(true)
    try {
      recognition.start()
    } catch {
      setListening(false)
      setError('Could not start voice recognition. Please type your question below.')
    }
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
            <div className="flex items-start gap-2">
              <span className="inline-block rounded-lg bg-emerald-500/10 px-3 py-1.5 text-emerald-200">
                {item.a}
              </span>
              {SPEECH_SYNTHESIS_SUPPORTED && (
                <button
                  type="button"
                  onClick={() => (speakingIdx === i ? stopSpeaking() : speak(item.a, i))}
                  aria-label={speakingIdx === i ? 'Stop reading answer' : 'Read answer aloud'}
                  title={speakingIdx === i ? 'Stop reading' : 'Read answer aloud'}
                  className="shrink-0 rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:border-emerald-600 hover:text-zinc-200"
                >
                  {speakingIdx === i ? '■ Stop' : '🔊 Listen'}
                </button>
              )}
            </div>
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
