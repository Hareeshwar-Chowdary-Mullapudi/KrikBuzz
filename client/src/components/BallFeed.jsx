import { useEffect, useRef } from 'react'
import { ballLabel, overLabel, overSummary } from '../lib/format'

const OVERS_SHOWN = 8

function ballColor(ball) {
  if (ball.isWicket) return 'bg-red-500 text-white'
  if (ball.runs === 6) return 'bg-fuchsia-500 text-white'
  if (ball.runs === 4) return 'bg-emerald-500 text-zinc-950'
  if (ball.extraType) return 'bg-amber-500 text-zinc-950'
  return 'bg-zinc-700 text-zinc-100'
}

function BallRow({ ball }) {
  return (
    <li className="flex items-center gap-3 text-sm">
      <span
        aria-hidden
        className={`flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ballColor(ball)}`}
      >
        {ballLabel(ball)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-zinc-200">
          <span className="text-zinc-500">{overLabel(ball)}</span> {ball.bowler} to {ball.batsman}
          {ball.isWicket
            ? ` — OUT (${ball.wicketKind?.toLowerCase().replace(/_/g, ' ')})`
            : ball.runs > 0
              ? `, ${ball.runs} run${ball.runs > 1 ? 's' : ''}`
              : ball.extraType === 'WIDE'
                ? ', wide'
                : ball.extraType === 'NO_BALL'
                  ? ', no ball'
                  : ball.extraType === 'LEG_BYE'
                    ? `, ${ball.extras} leg bye${ball.extras > 1 ? 's' : ''}`
                    : ball.extraType === 'BYE'
                      ? `, ${ball.extras} bye${ball.extras > 1 ? 's' : ''}`
                      : ', no run'}
        </p>
        {ball.commentary && <p className="text-xs leading-relaxed text-zinc-400">{ball.commentary}</p>}
      </div>
    </li>
  )
}

/**
 * Ball-by-ball feed grouped by over — NEWEST over first, deliveries within
 * each over newest first. An over in progress shows its ball sequence; once
 * complete (or the innings ends mid-over) it gets a summary and the score. Only the current innings is shown.
 * Auto-scrolls back to the top (newest over) unless the user scrolled down.
 */
export default function BallFeed({ balls, matchEnded = false }) {
  const scrollRef = useRef(null)
  const stickToTop = useRef(true)

  // A reconnected client's replay can contain both innings — show only the
  // current one, mirroring the scoreboard.
  const currentInnings = balls[balls.length - 1]?.inningsNumber
  const scoped =
    currentInnings == null ? balls : balls.filter((b) => b.inningsNumber === currentInnings)

  // Group consecutive balls into overs, then reverse: newest over on top.
  // Cumulative innings totals let each over summary carry the score at its
  // end — the only place the full score appears in the feed.
  const overs = []
  let cumRuns = 0
  let cumWickets = 0
  let cumLegal = 0
  for (const ball of scoped) {
    cumRuns += ball.runs + ball.extras
    if (ball.isWicket) cumWickets += 1
    if (ball.isLegal) cumLegal += 1
    let group = overs[overs.length - 1]
    if (!group || group.over !== ball.overNumber) {
      group = { over: ball.overNumber, balls: [] }
      overs.push(group)
    }
    group.balls.push({ ...ball, cum: { runs: cumRuns, wickets: cumWickets, legal: cumLegal } })
  }
  const visibleOvers = overs.slice(-OVERS_SHOWN).reverse()

  // Keep the newest over in view, but don't yank the user back up if
  // they've scrolled down to read earlier overs.
  function handleScroll() {
    const el = scrollRef.current
    if (!el) return
    stickToTop.current = el.scrollTop < 60
  }
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToTop.current) el.scrollTop = 0
  }, [scoped.length])

  if (scoped.length === 0) {
    return (
      <section aria-label="Ball by ball feed" className="rounded-xl border border-zinc-800 p-4">
        <h2 className="text-sm font-semibold text-zinc-300">Ball by ball</h2>
        <p className="mt-3 text-sm text-zinc-500">Waiting for the first ball…</p>
      </section>
    )
  }

  return (
    <section aria-label="Ball by ball feed" className="rounded-xl border border-zinc-800 p-4">
      <h2 className="text-sm font-semibold text-zinc-300">Ball by ball</h2>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="mt-3 max-h-96 overflow-y-auto pr-1"
        aria-live="polite"
      >
        {visibleOvers.map((group, gi) => {
          const sequence = group.balls.map((b) => ballLabel(b)).join(' · ')
          const legal = group.balls.filter((b) => b.isLegal).length
          const end = group.balls[group.balls.length - 1].cum
          const endOvers = `${Math.floor(end.legal / 6)}.${end.legal % 6}`
          return (
            <div key={group.over} className={gi > 0 ? 'mt-4 border-t border-zinc-800 pt-3' : ''}>
              <div className="mb-1.5 flex items-baseline justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-100">
                  Over {group.over}
                </h3>
                <span className="text-xs text-zinc-500">
                  {group.over - 1}.1 – {group.over - 1}.{Math.max(legal, 1)} deliveries
                </span>
              </div>
              {/* Score and summary appear only once the over has ended */}
              <p className="mb-2 rounded-md bg-zinc-900/70 px-2 py-1.5 text-xs">
                <span className="font-medium tracking-wide text-zinc-300">{sequence}</span>
                {legal >= 6 || (gi === 0 && (matchEnded || end.wickets >= 10)) ? (
                  <>
                    <span className="text-zinc-500">
                      {' · '}
                      <span className="font-semibold text-emerald-300">
                        {end.runs}/{end.wickets}
                      </span>{' '}
                      after {endOvers} ov
                    </span>
                    <span className="mt-1 block text-zinc-400">{overSummary(group.balls)}</span>
                  </>
                ) : (
                  <span className="text-zinc-500"> · in progress</span>
                )}
              </p>
              {/* Deliveries newest-first within the over */}
              <ul className="space-y-2">
                {[...group.balls].reverse().map((ball) => (
                  <BallRow key={ball.seq} ball={ball} />
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </section>
  )
}
