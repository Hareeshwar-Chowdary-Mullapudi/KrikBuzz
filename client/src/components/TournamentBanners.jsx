import { TOURNAMENTS, bannerStyle } from '../data/teams'

/** Banner tiles that double as the tournament filter. */
export default function TournamentBanners({ cards, value, onChange }) {
  return (
    <section aria-label="Tournaments">
      <h2 className="mb-3 text-sm font-semibold text-zinc-300">Tournaments and series</h2>
      <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 xl:grid-cols-5">
        {Object.entries(TOURNAMENTS).map(([id, t]) => {
          const mine = cards.filter((c) => c.tournament === id)
          const live = mine.filter((c) => c.tab === 'live').length
          const active = value === id
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? 'all' : id)}
              style={bannerStyle(id)}
              className={`relative w-44 shrink-0 snap-start overflow-hidden rounded-xl p-4 text-left transition hover:brightness-115 focus-visible:outline-2 focus-visible:outline-emerald-400 sm:w-auto ${
                active ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-zinc-950' : ''
              }`}
            >
              <span aria-hidden className="absolute -right-6 -top-8 size-24 rounded-full border-[10px] border-white/10" />
              <span className="relative block text-base font-extrabold">{t.label}</span>
              <span className="relative mt-3 flex items-center justify-between text-xs text-white/80">
                {mine.length} matches
                {live > 0 && (
                  <span className="inline-flex items-center gap-1 font-semibold text-white">
                    <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-red-400" />
                    {live} live
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
