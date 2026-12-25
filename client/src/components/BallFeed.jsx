import { ballLabel, overLabel } from '../lib/format'

function ballColor(ball) {
  if (ball.isWicket) return 'bg-red-500 text-white'
  if (ball.runs === 6) return 'bg-fuchsia-500 text-white'
  if (ball.runs === 4) return 'bg-emerald-500 text-zinc-950'
  if (ball.extraType) return 'bg-amber-500 text-zinc-950'
  return 'bg-zinc-700 text-zinc-100'
}

/** Ball-by-ball feed, newest first. */
export default function BallFeed({ balls }) {
  if (balls.length === 0) {
    return (
      <section aria-label="Ball by ball feed" className="rounded-xl border border-zinc-800 p-4">
        <h2 className="text-sm font-semibold text-zinc-300">Ball by ball</h2>
        <p className="mt-3 text-sm text-zinc-500">Waiting for the first ball…</p>
      </section>
    )
  }

  const recent = [...balls].reverse().slice(0, 30)

  return (
    <section aria-label="Ball by ball feed" className="rounded-xl border border-zinc-800 p-4">
      <h2 className="text-sm font-semibold text-zinc-300">Ball by ball</h2>
      <ul className="mt-3 space-y-2" aria-live="polite">
        {recent.map((ball) => (
          <li key={ball.seq} className="flex items-center gap-3 text-sm">
            <span
              aria-hidden
              className={`flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ballColor(ball)}`}
            >
              {ballLabel(ball)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-zinc-200">
                <span className="text-zinc-500">{overLabel(ball)}</span> {ball.bowler} to{' '}
                {ball.batsman}
                {ball.isWicket
                  ? ` — OUT (${ball.wicketKind?.toLowerCase()})`
                  : ball.runs > 0
                    ? `, ${ball.runs} run${ball.runs > 1 ? 's' : ''}`
                    : ball.extraType === 'WIDE'
                      ? ', wide'
                      : ball.extraType === 'NO_BALL'
                        ? ', no ball'
                        : ', no run'}
              </p>
              {ball.commentary && <p className="truncate text-xs text-zinc-500">{ball.commentary}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
