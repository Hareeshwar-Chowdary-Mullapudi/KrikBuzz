import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { SIM_BALL_MS, findSeries, findSimMatch, matchState } from '../data/catalogue'
import { TEAMS, bannerStyle } from '../data/teams'
import { formatDate, simCard } from '../lib/matches'
import MatchCard, { SimulatedTag, StatusPill } from '../components/MatchCard'
import { PointsTable } from '../components/PointsTable'
import { EmptyState } from '../components/StatusState'
import TeamLogo from '../components/TeamLogo'

const panel = 'rounded-xl border border-zinc-800 bg-zinc-900/60 p-4'

function Side({ team }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
      <TeamLogo team={team} size="lg" />
      <p className="font-semibold">{team.name}</p>
      <p className="text-xl font-bold tabular-nums sm:text-2xl">{team.score ?? (team.overs === null ? '–' : '')}</p>
      <p className="h-5 text-xs text-white/70">
        {team.overs && `${team.overs} overs`}
        {team.batting && `${team.overs ? ' · ' : ''}batting`}
      </p>
    </div>
  )
}

function InningsPanel({ innings, number, isTest }) {
  const peak = Math.max(...innings.perOver.map((o) => o.runs), 1)
  return (
    <section className={panel} aria-label={`Innings ${number}: ${TEAMS[innings.team].name}`}>
      <div className="flex items-center gap-3">
        <TeamLogo team={TEAMS[innings.team]} size="sm" />
        <h2 className="min-w-0 flex-1 truncate font-semibold">{TEAMS[innings.team].name}</h2>
        <p className="font-bold tabular-nums">
          {innings.runs}/{innings.wickets}{innings.declared && 'd'}{' '}
          <span className="text-xs font-normal text-zinc-500">({innings.overs} ov)</span>
        </p>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        Run rate {innings.runRate} · Fours {innings.fours} · Sixes {innings.sixes}
      </p>

      {!isTest && (
        <figure className="mt-4">
          <figcaption className="mb-2 text-xs font-medium text-zinc-400">Runs per over (red dot = wicket)</figcaption>
          <div className="flex h-24 items-end gap-0.5">
            {innings.perOver.map((o, i) => (
              <div
                key={i}
                title={`Over ${i + 1}: ${o.runs} runs, ${o.wickets} wickets`}
                className="flex h-full min-w-0 max-w-5 flex-1 flex-col items-center justify-end gap-1"
              >
                {o.wickets > 0 && <span className="size-1.5 max-w-full shrink-0 rounded-full bg-red-400" />}
                <span className="w-full rounded-t bg-emerald-500/80" style={{ height: `${Math.max((o.runs / peak) * 85, 2)}%` }} />
              </div>
            ))}
          </div>
        </figure>
      )}

      {innings.fallOfWickets.length > 0 && (
        <p className="mt-4 text-xs leading-relaxed text-zinc-400">
          <span className="font-medium text-zinc-300">Fall of wickets: </span>
          {innings.fallOfWickets.map((f) => `${f.wicket}-${f.runs} (${f.overs})`).join(', ')}
        </p>
      )}
    </section>
  )
}

/** Match centre for a simulated catalogue match. */
export default function SimMatchPage() {
  const { id } = useParams()
  const match = findSimMatch(id)
  const [now, setNow] = useState(() => Date.now())
  const isLive = match?.status === 'live'

  useEffect(() => {
    if (!isLive) return undefined
    const timer = setInterval(() => setNow(Date.now()), SIM_BALL_MS / 4)
    return () => clearInterval(timer)
  }, [isLive])

  const back = <Link to="/" className="inline-block text-sm text-emerald-400 hover:underline">← All matches</Link>
  if (!match) {
    return <div className="space-y-4">{back}<EmptyState title="Match not found" hint="It may have been removed from the simulated schedule." /></div>
  }

  const card = simCard(match, now)
  const { innings } = matchState(match, now)
  const series = findSeries(match.seriesId)
  const position = series.matches.indexOf(match)
  const nearby = series.matches
    .filter((m) => m !== match)
    .sort((x, y) => Math.abs(series.matches.indexOf(x) - position) - Math.abs(series.matches.indexOf(y) - position))
    .slice(0, 4)

  return (
    <div className="space-y-6">
      <div>{back}</div>
      <section aria-label="Scoreboard" style={bannerStyle(match.tournament)} className="rounded-2xl p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-bold">{match.seriesName} {match.season}</h1>
            <p className="text-xs text-white/75">{match.format} · {match.stage} · {match.venue} · {formatDate(match.date, match.status === 'upcoming')}</p>
          </div>
          <span className="rounded-full bg-zinc-950/70"><StatusPill card={card} /></span>
        </div>
        <div className="mt-5 flex items-start gap-3">
          <Side team={card.a} />
          <span className="mt-8 text-sm font-bold text-white/50">VS</span>
          <Side team={card.b} />
        </div>
        <p className="mt-3 text-center font-medium" aria-live="polite">
          {card.note ?? `Starts ${formatDate(match.date, true)}`}
        </p>
      </section>

      <p className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-200/90">
        <SimulatedTag />
        <span>
          Generated by KrikBuzz, not a real-world score. For predictions, chat and AI, open the{' '}
          <Link to="/matches/demo" className="font-semibold text-emerald-400 hover:underline">live demo match</Link>.
        </span>
      </p>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-4">
          {innings.map((inn, i) => <InningsPanel key={i} innings={inn} number={i + 1} isTest={match.format === 'Test'} />)}
          {innings.length === 0 && <EmptyState title="This match hasn't started" hint="Scores will appear once play begins." />}
          <section aria-label="More from this series">
            <h2 className="mb-3 text-sm font-semibold text-zinc-300">More from this series</h2>
            <ul className="grid gap-4 sm:grid-cols-2">
              {nearby.map((m) => <li key={m.id} className="min-w-0"><MatchCard card={simCard(m, now)} /></li>)}
            </ul>
          </section>
        </div>
        <aside className="space-y-4">
          <section className={panel} aria-label="Series standings">
            <h2 className="mb-3 text-sm font-semibold text-zinc-200">{series.tables.length ? 'Points table' : 'Series score'}</h2>
            {series.summary && <p className="mb-3 text-sm text-crease">{series.summary}</p>}
            <div className="space-y-4">
              {series.tables.map((t) => <PointsTable key={t.title} table={t} highlight={[match.a, match.b]} />)}
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
