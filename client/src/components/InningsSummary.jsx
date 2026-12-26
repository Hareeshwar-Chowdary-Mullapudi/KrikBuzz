/**
 * AI innings summary — exactly three highlights, generated server-side
 * from verified match data (top scorer, best bowler, biggest over).
 * Shown when an innings finishes (innings break or match end).
 */
export default function InningsSummary({ summary }) {
  if (!summary?.highlights?.length) return null
  return (
    <section
      aria-label={`Innings ${summary.innings} summary`}
      className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-emerald-200">
          Innings {summary.innings} summary · {summary.score} in {summary.overs} overs
        </h2>
        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
          AI highlights
        </span>
      </div>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-zinc-200">
        {summary.highlights.slice(0, 3).map((h, i) => (
          <li key={i}>{h}</li>
        ))}
      </ol>
    </section>
  )
}
