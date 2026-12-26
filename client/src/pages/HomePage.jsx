import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api } from '../services/api'
import { SERIES, SIM_MATCHES } from '../data/catalogue'
import { FORMATS, TOURNAMENTS, bannerStyle } from '../data/teams'
import { DEFAULT_FILTERS, DEMO_ID, TABS, apiCard, applyFilters, cardsForTab, formatDate, isTestMatch, simCard } from '../lib/matches'
import FeaturedMatch from '../components/FeaturedMatch'
import MatchCard from '../components/MatchCard'
import PointsPanel from '../components/PointsTable'
import TeamLogo from '../components/TeamLogo'
import TournamentBanners from '../components/TournamentBanners'

const REFRESH_MS = 10_000
const PAGE_SIZE = 12
const SEASONS = [...new Set(SERIES.map((s) => String(s.season)))].sort().reverse()

const ALLOWED = {
  tab: TABS.map((t) => t.id),
  season: ['all', ...SEASONS],
  format: ['all', ...FORMATS],
  tournament: ['all', ...Object.keys(TOURNAMENTS)],
}

/** Filters live in the URL, so they survive opening a match and going back. */
function useFilters() {
  const [params, setParams] = useSearchParams()
  const filters = { ...DEFAULT_FILTERS, q: params.get('q') ?? '' }
  for (const [key, values] of Object.entries(ALLOWED)) {
    if (values.includes(params.get(key))) filters[key] = params.get(key)
  }
  const update = (changes) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [key, value] of Object.entries(changes)) {
          if (value === DEFAULT_FILTERS[key]) next.delete(key)
          else next.set(key, value)
        }
        return next
      },
      { replace: true, preventScrollReset: true },
    )
  return [filters, update]
}

function RecentResults({ cards }) {
  return (
    <section aria-label="Recent results" className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <h2 className="mb-2 text-sm font-semibold text-zinc-200">Recent results</h2>
      {cards.length === 0 && <p className="text-sm text-zinc-500">No results for this selection.</p>}
      <ul className="divide-y divide-zinc-800/70">
        {cards.map((c) => (
          <li key={c.id}>
            <Link to={`/matches/${c.id}`} className="block py-2.5 hover:text-emerald-300">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <TeamLogo team={c.a} size="sm" /> {c.a.short}
                <span className="text-xs font-normal text-zinc-500">v</span>
                <TeamLogo team={c.b} size="sm" /> {c.b.short}
                <span className="ml-auto text-xs font-normal text-zinc-500">{c.format} · {formatDate(c.date)}</span>
              </span>
              <span className="mt-1 block text-xs text-zinc-400">{c.note}</span>
            </Link>
          </li>
        ))}
      </ul>
      {cards.length > 0 && <p className="mt-2 text-[11px] text-amber-300/80">Simulated results.</p>}
    </section>
  )
}

const selectClass = 'rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100'

export default function HomePage() {
  const [apiMatches, setApiMatches] = useState(null)
  const [firstInnings, setFirstInnings] = useState(null) // the demo's, during a chase
  const [cachedAt, setCachedAt] = useState(null)
  const [error, setError] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const [shown, setShown] = useState({ key: '', count: PAGE_SIZE })
  const [filters, update] = useFilters()

  const load = useCallback(() => {
    api
      .listMatches()
      .then(async (data) => {
        const chasing = data.matches.find((m) => m.id === DEMO_ID)?.scorecard?.innings === 2
        const first = chasing ? await api.getScorecard(DEMO_ID, 1).catch(() => null) : null
        // A cached first innings may belong to an earlier demo cycle.
        setFirstInnings(first && !first.__cachedAt ? first.scorecard : null)
        setApiMatches(data.matches.filter((m) => !isTestMatch(m)))
        setCachedAt(data.__cachedAt ?? null)
        setError(null)
      })
      .catch((err) => setError(err.message))
  }, [])

  // Keep scores moving without reloading; pause while the tab is hidden.
  useEffect(() => {
    load()
    const timer = setInterval(() => {
      if (document.hidden) return
      setNow(Date.now())
      load()
    }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])

  const cards = useMemo(
    () => [
      ...(apiMatches ?? []).map((m) =>
        apiCard(m, { firstInnings: m.id === DEMO_ID ? firstInnings : null, stale: Boolean(cachedAt) }),
      ),
      ...SIM_MATCHES.map((m) => simCard(m, now)),
    ],
    [apiMatches, firstInnings, cachedAt, now],
  )
  const filtered = applyFilters(cards, filters)
  const visible = cardsForTab(filtered, filters.tab)
  const demo = cards.find((c) => c.id === DEMO_ID)

  // Changing any filter goes back to the first page of cards.
  const filterKey = JSON.stringify(filters)
  const count = shown.key === filterKey ? shown.count : PAGE_SIZE

  // Sidebar follows season, format and tournament, but not the search text.
  const scope = { ...filters, q: '' }
  const inScope = (s) =>
    (scope.season === 'all' || String(s.season) === scope.season) &&
    (scope.format === 'all' || s.format === scope.format) &&
    (scope.tournament === 'all' || s.tournament === scope.tournament)
  const scopedSeries = SERIES.filter(inScope)
  const recent = cardsForTab(applyFilters(cards, scope).filter((c) => c.simulated), 'completed').slice(0, 5)

  const filtersActive = ['season', 'format', 'tournament', 'q'].some((k) => filters[k] !== DEFAULT_FILTERS[k])
  const reset = () => update({ ...DEFAULT_FILTERS, tab: filters.tab })

  return (
    <div className="space-y-6">
      <h1 className="sr-only">Cricket matches</h1>
      {cachedAt && (
        <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300">
          Offline — demo score last updated {formatDate(cachedAt, true)}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-6">
          <FeaturedMatch
            card={demo}
            loading={!apiMatches && !error}
            error={error && `Couldn't reach the live demo match: ${error}`}
            onRetry={load}
          />
          <TournamentBanners
            cards={applyFilters(cards, { ...filters, tournament: 'all' })}
            value={filters.tournament}
            onChange={(tournament) => update({ tournament })}
          />

          <section aria-label="Matches" className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <label className="relative min-w-52 flex-1">
                <span className="sr-only">Search matches</span>
                <Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
                <input
                  type="search"
                  value={filters.q}
                  onChange={(e) => update({ q: e.target.value })}
                  placeholder="Search team, series or venue"
                  className={`${selectClass} w-full pl-9 placeholder:text-zinc-500`}
                />
              </label>
              <select aria-label="Season" value={filters.season} onChange={(e) => update({ season: e.target.value })} className={selectClass}>
                <option value="all">All seasons</option>
                {SEASONS.map((s) => <option key={s} value={s}>Season {s}</option>)}
              </select>
              <select aria-label="Format" value={filters.format} onChange={(e) => update({ format: e.target.value })} className={selectClass}>
                <option value="all">All formats</option>
                {FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              <select aria-label="Tournament" value={filters.tournament} onChange={(e) => update({ tournament: e.target.value })} className={selectClass}>
                <option value="all">All tournaments</option>
                {Object.entries(TOURNAMENTS).map(([id, t]) => <option key={id} value={id}>{t.label}</option>)}
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 border-b border-zinc-800">
              <div role="group" aria-label="Match status" className="flex">
                {TABS.map((t) => {
                  const active = filters.tab === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ tab: t.id })}
                      className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold sm:px-4 ${
                        active ? 'border-emerald-400 text-emerald-300' : 'border-transparent text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {t.label}
                      <span className="ml-1.5 text-xs font-normal text-zinc-500">{filtered.filter((c) => c.tab === t.id).length}</span>
                    </button>
                  )
                })}
              </div>
              {filtersActive && (
                <button type="button" onClick={reset} className="shrink-0 text-xs text-emerald-400 hover:underline">
                  Clear filters
                </button>
              )}
            </div>

            {filters.tournament !== 'all' && scopedSeries.length > 0 && (
              <div style={bannerStyle(filters.tournament)} className="rounded-xl p-4">
                <p className="text-lg font-extrabold">{TOURNAMENTS[filters.tournament].name}</p>
                <ul className="mt-1 space-y-0.5 text-sm text-white/85">
                  {scopedSeries.map((s) => (
                    <li key={s.id}>
                      {filters.tournament === 'bilateral' ? `${s.name} ` : ''}{s.season} · {s.format} ·{' '}
                      {s.summary ?? `${s.matches.filter((m) => m.status === 'completed').length} of ${s.matches.length} matches played`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {visible.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 p-10 text-center">
                <p className="text-zinc-300">No {filters.tab} matches for this selection</p>
                <div className="mt-3 flex flex-wrap justify-center gap-4 text-sm">
                  {TABS.filter((t) => t.id !== filters.tab && filtered.some((c) => c.tab === t.id)).map((t) => (
                    <button key={t.id} type="button" onClick={() => update({ tab: t.id })} className="text-emerald-400 hover:underline">
                      Show {t.label.toLowerCase()}
                    </button>
                  ))}
                  {filtersActive && (
                    <button type="button" onClick={reset} className="text-emerald-400 hover:underline">Clear filters</button>
                  )}
                </div>
              </div>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {visible.slice(0, count).map((c) => (
                  <li key={c.id} className="min-w-0"><MatchCard card={c} /></li>
                ))}
              </ul>
            )}
            {visible.length > count && (
              <button
                type="button"
                onClick={() => setShown({ key: filterKey, count: count + PAGE_SIZE })}
                className="w-full rounded-lg border border-zinc-700 py-2.5 text-sm font-medium text-zinc-200 hover:bg-zinc-900"
              >
                Show more ({visible.length - count} left)
              </button>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <PointsPanel series={scopedSeries.filter((s) => s.tables.length > 0)} />
          <RecentResults cards={recent} />
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-200/90">
            Matches tagged <strong>Simulated</strong> are generated by KrikBuzz. Their fixtures, scores, results and standings are
            not real-world data.
          </p>
        </aside>
      </div>
    </div>
  )
}
