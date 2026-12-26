import { useState } from 'react'
import { TEAMS } from '../data/teams'
import TeamLogo from './TeamLogo'

export function PointsTable({ table, highlight = [] }) {
  return (
    <table className="w-full text-xs tabular-nums">
      <caption className="pb-2 text-left text-xs font-semibold text-zinc-400">{table.title}</caption>
      <thead className="text-zinc-500">
        <tr className="border-b border-zinc-800">
          <th scope="col" className="py-1.5 text-left font-medium">Team</th>
          {[['P', 'Played'], ['W', 'Won'], ['L', 'Lost'], ['T', 'Tied'], ['Pts', 'Points'], ['NRR', 'Net run rate']].map(([short, full]) => (
            <th key={short} scope="col" className="py-1.5 pl-2 text-right font-medium">
              <abbr title={full} className="no-underline">{short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((r) => (
          <tr key={r.team} className={`border-b border-zinc-800/60 last:border-0 ${highlight.includes(r.team) ? 'bg-emerald-500/10' : ''}`}>
            <th scope="row" className="py-1.5 text-left font-semibold text-zinc-200">
              <span className="flex items-center gap-2" title={TEAMS[r.team].name}>
                <TeamLogo team={TEAMS[r.team]} size="sm" />
                {r.team}
              </span>
            </th>
            <td className="pl-2 text-right text-zinc-400">{r.played}</td>
            <td className="pl-2 text-right text-zinc-400">{r.won}</td>
            <td className="pl-2 text-right text-zinc-400">{r.lost}</td>
            <td className="pl-2 text-right text-zinc-400">{r.tied}</td>
            <td className="pl-2 text-right font-bold text-zinc-100">{r.points}</td>
            <td className="pl-2 text-right text-zinc-400">{r.nrr >= 0 ? '+' : ''}{r.nrr.toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Sidebar panel: standings for one series, with a picker when several fit. */
export default function PointsPanel({ series }) {
  const [picked, setPicked] = useState(null)
  const current = series.find((s) => s.id === picked) ?? series[0]
  return (
    <section aria-label="Points table" className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="shrink-0 text-sm font-semibold text-zinc-200">Points table</h2>
        {series.length > 0 && (
          <select
            aria-label="Points table series"
            value={current.id}
            onChange={(e) => setPicked(e.target.value)}
            className="min-w-0 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
          >
            {series.map((s) => (
              <option key={s.id} value={s.id}>{s.name} {s.season}</option>
            ))}
          </select>
        )}
      </div>
      {current ? (
        <div className="space-y-4">
          {current.champion && <p className="text-xs font-semibold text-crease">{current.summary}</p>}
          {current.tables.map((t) => <PointsTable key={t.title} table={t} />)}
          <p className="text-[11px] text-amber-300/80">Simulated standings, calculated from simulated results.</p>
        </div>
      ) : (
        <p className="text-sm text-zinc-500">No points table for this selection. Bilateral series are decided on wins.</p>
      )}
    </section>
  )
}
