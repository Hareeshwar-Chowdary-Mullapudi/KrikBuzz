import { Link } from 'react-router-dom'
import { formatDate } from '../lib/matches'
import TeamLogo from './TeamLogo'

const STATUS = {
  live: { pill: 'bg-red-500/15 text-red-300', dot: 'animate-pulse bg-red-400' },
  upcoming: { pill: 'bg-sky-500/15 text-sky-300', dot: 'bg-sky-400' },
  completed: { pill: 'bg-zinc-700/50 text-zinc-300', dot: 'bg-zinc-400' },
  stale: { pill: 'bg-amber-500/15 text-amber-300', dot: 'bg-amber-400' },
}

export function StatusPill({ card }) {
  const style = card.stale ? STATUS.stale : STATUS[card.tab]
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${style.pill}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${style.dot}`} />
      {card.statusLabel}
    </span>
  )
}

export function SimulatedTag() {
  return (
    <span className="shrink-0 rounded border border-amber-500/40 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-300">
      Simulated
    </span>
  )
}

export function TeamRow({ team, dim = false }) {
  return (
    <div className="flex items-center gap-3">
      <TeamLogo team={team} size="sm" />
      <span className={`min-w-0 flex-1 truncate text-sm ${dim ? 'text-zinc-400' : 'font-semibold text-zinc-100'}`}>
        {team.name}
        {team.batting && (
          <span className="ml-1.5 text-xs font-normal text-emerald-400">batting</span>
        )}
      </span>
      {team.score && (
        <span className={`shrink-0 text-sm tabular-nums ${dim ? 'text-zinc-400' : 'font-bold text-zinc-50'}`}>
          {team.score}
          {team.overs && <span className="ml-1 text-xs font-normal text-zinc-500">({team.overs})</span>}
        </span>
      )}
    </div>
  )
}

export default function MatchCard({ card }) {
  const decided = card.a.won || card.b.won
  return (
    <Link
      to={`/matches/${card.id}`}
      className="flex h-full flex-col rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-emerald-600/70 hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-emerald-400"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs text-zinc-400">
          <span className="mr-1.5 rounded bg-zinc-800 px-1.5 py-0.5 font-semibold text-zinc-200">{card.format}</span>
          {card.seriesName}
          {!card.isDemo && ` ${card.season}`}
        </p>
        <StatusPill card={card} />
      </div>

      <div className="my-3.5 space-y-2.5">
        <TeamRow team={card.a} dim={decided && !card.a.won} />
        <TeamRow team={card.b} dim={decided && !card.b.won} />
      </div>

      <p className={`mb-3 min-h-5 text-sm ${card.tab === 'completed' ? 'text-emerald-300' : card.tab === 'live' ? 'text-amber-200' : 'text-sky-300'}`}>
        {card.note ?? (card.tab === 'upcoming' ? `Starts ${formatDate(card.date, true)}` : '')}
      </p>

      <div className="mt-auto flex items-end justify-between gap-2 border-t border-zinc-800 pt-2.5 text-xs text-zinc-500">
        <p className="min-w-0 truncate">
          {[card.stage, card.tab === 'completed' && !card.isDemo && formatDate(card.date), card.venue].filter(Boolean).join(' · ')}
        </p>
        {card.simulated ? <SimulatedTag /> : card.isDemo && (
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-400">Live demo</span>
        )}
      </div>
    </Link>
  )
}
