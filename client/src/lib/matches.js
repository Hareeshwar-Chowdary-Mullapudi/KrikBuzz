import { matchState } from '../data/catalogue.js'
import { TEAMS } from '../data/teams.js'

/** One card shape for both sources, plus the filters used on the home page. */

export const DEMO_ID = 'demo'
export const TABS = [
  { id: 'live', label: 'Live' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Completed' },
]

const inningsText = (i) =>
  `${i.runs}${i.wickets === 10 ? '' : `/${i.wickets}`}${i.declared ? 'd' : ''}`

export function simCard(match, now) {
  const { innings, note, winner } = matchState(match, now)
  const side = (short) => {
    const own = innings.filter((i) => i.team === short)
    return {
      ...TEAMS[short],
      score: own.map(inningsText).join(' & ') || null,
      overs: match.format !== 'Test' && own[0] ? own[0].overs : null,
      batting: match.status === 'live' && innings[innings.length - 1]?.team === short,
      won: winner === short,
    }
  }
  return {
    ...match, simulated: true, tab: match.status, statusLabel: match.status.toUpperCase(), note,
    a: side(match.a), b: side(match.b),
  }
}

const API_STATUS = {
  LIVE: ['live', 'LIVE'],
  INNINGS_BREAK: ['live', 'INNINGS BREAK'],
  COMPLETED: ['completed', 'COMPLETED'],
  UPCOMING: ['upcoming', 'UPCOMING'],
}

/** Matches left behind by the server's test scripts (see server/scripts). */
const TEST_IDS = /^(?:verify-|resilience-test$|sim-verify$|ui-completed$)/
export const isTestMatch = (match) => TEST_IDS.test(match.id)

/**
 * A match from the API. Its list entry only carries the current innings, so
 * the first innings of a chase is passed separately. `stale` marks a score
 * from the offline cache, which must not be presented as live.
 */
export function apiCard(match, { firstInnings = null, stale = false } = {}) {
  const isDemo = match.id === DEMO_ID
  const [tab, statusLabel] = API_STATUS[match.status] ?? API_STATUS.UPCOMING
  const card = match.scorecard
  const battingSecond = card?.innings === 2
  const started = card && tab !== 'upcoming'
  const side = (name, short, batting) => {
    const own = !started ? null : batting ? card : battingSecond ? firstInnings : null
    return {
      ...(TEAMS[short] ?? { colors: ['#3f3f46', '#a1a1aa', '#ffffff'] }),
      name: name ?? 'TBC',
      short: short ?? '?',
      score: own ? inningsText(own) : null,
      overs: own ? own.overs : null,
      batting: batting && match.status === 'LIVE',
      won: match.status === 'COMPLETED' && Boolean(name) && (match.result ?? '').startsWith(`${name} won`),
    }
  }
  const need = battingSecond && firstInnings ? firstInnings.runs + 1 - card.runs : 0
  const liveNote = card && (need > 0 ? `${match.teamB} need ${need} run${need === 1 ? '' : 's'} · CRR ${card.runRate}` : `CRR ${card.runRate}`)
  return {
    id: match.id, simulated: false, isDemo, tournament: 'demo', seriesId: null,
    seriesName: match.name ?? 'KrikBuzz match', season: new Date(match.createdAt).getFullYear(), format: 'T20', stage: null,
    // The demo replays for ever: it stays under Live during the short break
    // between a result and the next cycle.
    tab: isDemo ? 'live' : tab,
    statusLabel: stale ? 'LAST KNOWN' : statusLabel, stale, venue: match.venue, date: Date.parse(match.createdAt),
    note: match.status === 'COMPLETED' ? match.result : tab === 'live' ? liveNote : null,
    a: side(match.teamA, match.teamAShort, !battingSecond),
    b: side(match.teamB, match.teamBShort, battingSecond),
  }
}

export const DEFAULT_FILTERS = { tab: 'live', season: 'all', format: 'all', tournament: 'all', q: '' }

/** Every filter except the tab, so tab counts reflect the other filters. */
export function applyFilters(cards, { season, format, tournament, q }) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return cards.filter((c) => {
    if (season !== 'all' && String(c.season) !== season) return false
    if (format !== 'all' && c.format !== format) return false
    if (tournament !== 'all' && c.tournament !== tournament) return false
    if (words.length === 0) return true
    const text = [c.a.name, c.a.short, c.b.name, c.b.short, c.seriesName, c.stage, c.season, c.format, c.venue, c.tournament]
      .join(' ')
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

export function cardsForTab(cards, tab) {
  const list = cards.filter((c) => c.tab === tab)
  if (tab === 'upcoming') return list.sort((x, y) => x.date - y.date)
  if (tab === 'completed') return list.sort((x, y) => y.date - x.date)
  return list.sort((x, y) => Number(Boolean(y.isDemo)) - Number(Boolean(x.isDemo)))
}

export function formatDate(at, withTime = false) {
  return new Date(at).toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  })
}
