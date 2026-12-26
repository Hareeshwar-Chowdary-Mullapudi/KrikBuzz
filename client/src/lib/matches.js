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

/** A match from the API. Its list entry only carries the current innings. */
export function apiCard(match) {
  const isDemo = match.id === DEMO_ID
  const [tab, statusLabel] = API_STATUS[match.status] ?? API_STATUS.UPCOMING
  const card = match.scorecard
  const battingSecond = card?.innings === 2
  const side = (name, short, batting) => ({
    ...(TEAMS[short] ?? { colors: ['#3f3f46', '#a1a1aa', '#ffffff'] }),
    name: name ?? 'TBC',
    short: short ?? '?',
    score: batting && card && tab !== 'upcoming' ? `${card.runs}/${card.wickets}` : null,
    overs: batting && card && tab !== 'upcoming' ? card.overs : null,
    batting: batting && tab === 'live',
    won: false,
  })
  return {
    id: match.id, simulated: false, isDemo, tournament: 'demo', seriesId: null,
    seriesName: match.name ?? 'KrikBuzz match', season: new Date(match.createdAt).getFullYear(), format: 'T20', stage: null,
    // The demo replays for ever: it stays under Live during the short break
    // between a result and the next cycle.
    tab: isDemo ? 'live' : tab,
    statusLabel, venue: match.venue, date: Date.parse(match.createdAt),
    note: match.status === 'COMPLETED' ? match.result : card && tab === 'live' ? `CRR ${card.runRate}` : null,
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
