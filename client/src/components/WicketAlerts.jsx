import { useEffect, useRef, useState } from 'react'

const PREF_KEY = 'krikbuzz.wicketAlerts'

function BellIcon({ off }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      {off && <line x1="2" y1="2" x2="22" y2="22" />}
    </svg>
  )
}

/**
 * Wicket push notifications (opt-in). When enabled, every LIVE wicket
 * (never replayed history) raises a browser Notification — so the alert
 * arrives even in a background tab — plus an in-app toast as fallback.
 * Preference persists in localStorage; browser permission is requested
 * from the toggle's click gesture.
 */
export default function WicketAlerts({ balls, liveSeq }) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem(PREF_KEY) === '1')
  const [toast, setToast] = useState(null)
  const lastSeen = useRef(0)
  const toastTimer = useRef(null)

  async function toggle() {
    if (!enabled && 'Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission()
    }
    setEnabled((prev) => {
      localStorage.setItem(PREF_KEY, prev ? '0' : '1')
      return !prev
    })
  }

  useEffect(() => {
    if (!liveSeq || liveSeq <= lastSeen.current) return
    const ball = balls.find((b) => b.seq === liveSeq)
    lastSeen.current = liveSeq
    if (!enabled || !ball?.isWicket) return

    const kind = (ball.wicketKind || 'out').toLowerCase().replace(/_/g, ' ')
    const text = `${ball.batsman} ${kind} — b ${ball.bowler}`

    setToast(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 5000)

    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('WICKET!', { body: text, tag: `wicket-${ball.seq}`, icon: '/icons/icon-192.png' })
      } catch {
        /* toast already covers it */
      }
    }
  }, [liveSeq, balls, enabled])

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const supported = 'Notification' in window
  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={enabled}
        title={
          supported
            ? enabled
              ? 'Wicket alerts on — click to mute'
              : 'Get a notification on every wicket'
            : 'Browser notifications not supported — in-app alerts only'
        }
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
          enabled
            ? 'border-emerald-600 bg-emerald-500/15 text-emerald-300'
            : 'border-zinc-700 text-zinc-400 hover:border-emerald-700 hover:text-zinc-200'
        }`}
      >
        <BellIcon off={!enabled} />
        {enabled ? 'Wicket alerts on' : 'Wicket alerts'}
      </button>

      {toast && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-sm rounded-xl border border-red-900 bg-red-950/95 px-4 py-3 text-center shadow-xl"
        >
          <p className="text-sm font-bold text-red-200">WICKET!</p>
          <p className="mt-0.5 text-sm text-red-100/90">{toast}</p>
        </div>
      )}
    </>
  )
}
