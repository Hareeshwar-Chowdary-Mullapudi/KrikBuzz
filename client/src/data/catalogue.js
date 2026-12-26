import { TEAMS } from './teams.js'

/**
 * SIMULATED match catalogue — none of this is real-world data.
 *
 * Every match is played out ball by ball from a random generator seeded with
 * its id, so scores never change between visits, and results, points tables
 * and series scores are all computed from the same deliveries.
 *
 * Ids start with "sim-", which keeps them apart from matches served by the
 * API (such as "demo"). Only legal deliveries are modelled: no extras.
 */

export const isSimId = (id) => String(id).startsWith('sim-')

const DAY = 86_400_000
/** Simulated live matches advance one ball per interval, by the clock. */
export const SIM_BALL_MS = 20_000

const FORMAT_RULES = {
  // odds: [dot, 1, 2, 3, 4, 6] when no wicket falls
  Test: { balls: Infinity, wicket: 0.0155, odds: [0.7, 0.18, 0.035, 0.01, 0.07, 0.005] },
  ODI: { balls: 300, wicket: 0.03, odds: [0.45, 0.39, 0.06, 0.005, 0.075, 0.02] },
  T20: { balls: 120, wicket: 0.052, odds: [0.33, 0.41, 0.07, 0.005, 0.125, 0.06] },
  T10: { balls: 60, wicket: 0.065, odds: [0.27, 0.36, 0.08, 0, 0.17, 0.12] },
}
const RUN_VALUES = [0, 1, 2, 3, 4, 6]
const WICKET = -1
const TEST_MAX_BALLS = 5 * 90 * 6
const TEST_DAY_BALLS = 90 * 6

// ---------------------------------------------------------------------------
// Series definitions
// ---------------------------------------------------------------------------

/**
 * `start` = fixed first date (finished seasons). Without it the series rolls
 * around today: `done` completed matches, then `live` ones, then upcoming.
 */
const SERIES_DEFS = [
  {
    tournament: 'ipl', season: 2026, name: 'Indian Premier League', format: 'T20',
    groups: [['CSK', 'MI', 'RCB', 'KKR', 'RR', 'DC', 'SRH', 'PBKS', 'GT', 'LSG']], limit: 20, done: 15, live: 1, gap: 1,
    venues: ['Wankhede Stadium, Mumbai', 'M. A. Chidambaram Stadium, Chennai', 'Eden Gardens, Kolkata', 'Narendra Modi Stadium, Ahmedabad'],
  },
  {
    tournament: 'worldcup', season: 2026, name: 'T20 World Cup', format: 'T20',
    groups: [['IND', 'PAK', 'AUS', 'ENG'], ['SA', 'NZ', 'WI', 'SL']], done: 7, live: 1, gap: 1,
    venues: ['Eden Gardens, Kolkata', 'R. Premadasa Stadium, Colombo', 'Arun Jaitley Stadium, Delhi'],
  },
  {
    tournament: 'asiacup', season: 2026, name: 'Asia Cup', format: 'ODI',
    groups: [['IND', 'PAK', 'UAE'], ['SL', 'BAN', 'AFG']], done: 3, live: 1, gap: 2,
    venues: ['Sher-e-Bangla Stadium, Dhaka', 'Pallekele Stadium, Kandy'],
  },
  {
    tournament: 't10', season: 2026, name: 'T10 Super League', format: 'T10',
    groups: [['DFC', 'GST', 'PRL', 'HRC', 'OAS', 'DUN']], limit: 9, done: 6, live: 1, gap: 1,
    venues: ['Sheikh Zayed Stadium, Abu Dhabi', 'Sharjah Cricket Stadium'],
  },
  {
    tournament: 'bilateral', slug: 'eng-aus-tests', season: 2026, name: 'England tour of Australia', format: 'Test',
    pair: ['AUS', 'ENG'], limit: 5, done: 2, live: 1, gap: 8,
    venues: ['The Gabba, Brisbane', 'Adelaide Oval', 'Melbourne Cricket Ground', 'Sydney Cricket Ground', 'Perth Stadium'],
  },
  {
    tournament: 'bilateral', slug: 'nz-ind-odis', season: 2026, name: 'New Zealand tour of India', format: 'ODI',
    pair: ['IND', 'NZ'], limit: 3, done: 1, live: 0, gap: 3,
    venues: ['Holkar Stadium, Indore', 'JSCA Stadium, Ranchi', 'M. Chinnaswamy Stadium, Bengaluru'],
  },
  {
    tournament: 'bilateral', slug: 'wi-sa-t20s', season: 2026, name: 'West Indies tour of South Africa', format: 'T20',
    pair: ['SA', 'WI'], limit: 3, done: 2, live: 0, gap: 3,
    venues: ['The Wanderers, Johannesburg', 'SuperSport Park, Centurion', 'Newlands, Cape Town'],
  },
  {
    tournament: 'ipl', season: 2025, name: 'Indian Premier League', format: 'T20',
    groups: [['CSK', 'MI', 'RCB', 'KKR', 'RR', 'DC', 'SRH', 'PBKS', 'GT', 'LSG']], limit: 15, final: true, start: '2025-04-01', gap: 1,
    venues: ['Eden Gardens, Kolkata', 'Wankhede Stadium, Mumbai', 'Rajiv Gandhi Stadium, Hyderabad'],
  },
  {
    tournament: 'asiacup', season: 2025, name: 'Asia Cup', format: 'T20',
    groups: [['IND', 'PAK', 'UAE'], ['SL', 'BAN', 'AFG']], final: true, start: '2025-09-09', gap: 1,
    venues: ['Dubai International Stadium', 'Sheikh Zayed Stadium, Abu Dhabi'],
  },
  {
    tournament: 't10', season: 2025, name: 'T10 Super League', format: 'T10',
    groups: [['DFC', 'GST', 'PRL', 'HRC', 'OAS', 'DUN']], limit: 9, final: true, start: '2025-11-18', gap: 1,
    venues: ['Sheikh Zayed Stadium, Abu Dhabi', 'Sharjah Cricket Stadium'],
  },
  {
    tournament: 'bilateral', slug: 'ind-eng-tests', season: 2025, name: 'India tour of England', format: 'Test',
    pair: ['ENG', 'IND'], limit: 5, start: '2025-06-20', gap: 9,
    venues: ['Headingley, Leeds', 'Edgbaston, Birmingham', "Lord's, London", 'Old Trafford, Manchester', 'The Oval, London'],
  },
  {
    tournament: 'worldcup', season: 2024, name: 'T20 World Cup', format: 'T20',
    groups: [['IND', 'PAK', 'AUS', 'ENG'], ['SA', 'NZ', 'WI', 'SL']], final: true, start: '2024-06-02', gap: 1,
    venues: ['Kensington Oval, Bridgetown', 'Daren Sammy Stadium, Gros Islet', 'Providence Stadium, Guyana'],
  },
  {
    tournament: 'bilateral', slug: 'pak-aus-odis', season: 2024, name: 'Pakistan tour of Australia', format: 'ODI',
    pair: ['AUS', 'PAK'], limit: 3, start: '2024-11-04', gap: 4,
    venues: ['Melbourne Cricket Ground', 'Adelaide Oval', 'Perth Stadium'],
  },
  {
    tournament: 'bilateral', slug: 'ban-ind-t20s', season: 2024, name: 'Bangladesh tour of India', format: 'T20',
    pair: ['IND', 'BAN'], limit: 3, start: '2024-10-06', gap: 3,
    venues: ['Gwalior Stadium', 'Arun Jaitley Stadium, Delhi', 'Rajiv Gandhi Stadium, Hyderabad'],
  },
]

// ---------------------------------------------------------------------------
// Match engine
// ---------------------------------------------------------------------------

function hash(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

/** mulberry32: small seeded generator returning [0, 1). */
function seededRandom(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function playInnings(team, rules, random, { target = Infinity, maxBalls = rules.balls, declareAt = Infinity } = {}) {
  const log = []
  let runs = 0
  let wickets = 0
  while (log.length < maxBalls && wickets < 10 && runs < target && runs < declareAt) {
    if (random() < rules.wicket) {
      wickets += 1
      log.push(WICKET)
      continue
    }
    let roll = random()
    let i = 0
    while (i < rules.odds.length - 1 && roll >= rules.odds[i]) {
      roll -= rules.odds[i]
      i += 1
    }
    runs += RUN_VALUES[i]
    log.push(RUN_VALUES[i])
  }
  return { team, log, runs, wickets, declared: wickets < 10 && runs >= declareAt }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const nameOf = (short) => TEAMS[short].name

function playLimited(match, rules, random, [first, second]) {
  const one = playInnings(first, rules, random)
  const two = playInnings(second, rules, random, { target: one.runs + 1 })
  const innings = [one, two]
  if (two.runs > one.runs) {
    return { innings, winner: second, text: `${nameOf(second)} won by ${plural(10 - two.wickets, 'wicket')}` }
  }
  if (two.runs < one.runs) {
    return { innings, winner: first, text: `${nameOf(first)} won by ${plural(one.runs - two.runs, 'run')}` }
  }
  if (match.stage === 'Final') {
    const winner = random() < 0.5 ? first : second
    return { innings, winner, text: `Match tied — ${nameOf(winner)} won the Super Over` }
  }
  return { innings, winner: null, text: 'Match tied' }
}

function playTest(rules, random, [first, second]) {
  const innings = []
  let left = TEST_MAX_BALLS
  const bat = (team, options) => {
    const inn = playInnings(team, rules, random, { ...options, maxBalls: left })
    left -= inn.log.length
    innings.push(inn)
    return inn
  }
  const one = bat(first, { declareAt: 500 })
  const two = bat(second, { declareAt: 550 })
  const lead = two.runs - one.runs // second side's first-innings lead
  const three = left > 0 ? bat(first, { declareAt: Math.max(lead + 400, 1) }) : null
  if (three?.wickets === 10 && three.runs < lead) {
    return { innings, winner: second, text: `${nameOf(second)} won by an innings and ${plural(lead - three.runs, 'run')}` }
  }
  if (three && left > 0) {
    const target = three.runs - lead + 1
    const four = bat(second, { target })
    if (four.runs >= target) {
      return { innings, winner: second, text: `${nameOf(second)} won by ${plural(10 - four.wickets, 'wicket')}` }
    }
    if (four.wickets === 10) {
      const margin = target - 1 - four.runs
      if (margin === 0) return { innings, winner: null, text: 'Match tied' }
      return { innings, winner: first, text: `${nameOf(first)} won by ${plural(margin, 'run')}` }
    }
  }
  return { innings, winner: null, text: 'Match drawn' }
}

const played = new Map()
/** The full simulated match: innings logs, winner and result text. */
function play(match) {
  if (!played.has(match.id)) {
    const random = seededRandom(hash(match.id))
    const rules = FORMAT_RULES[match.format]
    const order = random() < 0.5 ? [match.a, match.b] : [match.b, match.a]
    played.set(
      match.id,
      match.format === 'Test' ? playTest(rules, random, order) : playLimited(match, rules, random, order),
    )
  }
  return played.get(match.id)
}

// ---------------------------------------------------------------------------
// Match state at a point in time
// ---------------------------------------------------------------------------

export const formatOvers = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`

function viewInnings(inn, count = inn.log.length) {
  const log = inn.log.slice(0, count)
  const perOver = []
  const fallOfWickets = []
  let runs = 0
  let fours = 0
  let sixes = 0
  log.forEach((value, i) => {
    const over = Math.floor(i / 6)
    perOver[over] ??= { runs: 0, wickets: 0 }
    if (value === WICKET) {
      perOver[over].wickets += 1
      fallOfWickets.push({ wicket: fallOfWickets.length + 1, runs, overs: formatOvers(i + 1) })
      return
    }
    runs += value
    perOver[over].runs += value
    if (value === 4) fours += 1
    if (value === 6) sixes += 1
  })
  const wickets = fallOfWickets.length
  return {
    team: inn.team, runs, wickets, balls: log.length, overs: formatOvers(log.length), fours, sixes, perOver, fallOfWickets,
    declared: inn.declared && count >= inn.log.length,
    ended: count >= inn.log.length,
    runRate: log.length ? ((runs / log.length) * 6).toFixed(2) : '0.00',
  }
}

function liveNote(match, innings) {
  const current = innings[innings.length - 1]
  if (current.ended) return 'Innings break'
  if (match.format !== 'Test') {
    if (innings.length === 1) return `${nameOf(current.team)} batting first · CRR ${current.runRate}`
    const need = innings[0].runs + 1 - current.runs
    return `${nameOf(current.team)} need ${plural(need, 'run')} from ${plural(FORMAT_RULES[match.format].balls - current.balls, 'ball')}`
  }
  const day = Math.floor(innings.reduce((sum, i) => sum + i.balls, 0) / TEST_DAY_BALLS) + 1
  const total = (own) =>
    innings.filter((i) => (i.team === current.team) === own).reduce((sum, i) => sum + i.runs, 0)
  const diff = total(true) - total(false)
  let text = `${nameOf(current.team)} batting first`
  if (innings.length === 4) text = `${nameOf(current.team)} need ${plural(1 - diff, 'run')} to win`
  else if (innings.length > 1) {
    text = diff === 0 ? 'Scores level' : `${nameOf(current.team)} ${diff > 0 ? 'lead' : 'trail'} by ${plural(Math.abs(diff), 'run')}`
  }
  return `Day ${day} · ${text}`
}

/**
 * Innings and status text at `now`. A live match moves through its final 80%
 * by the clock and then loops, so it is always in progress.
 */
export function matchState(match, now = Date.now()) {
  if (match.status === 'upcoming') return { innings: [], note: null, winner: null }
  const full = play(match)
  if (match.status === 'completed') {
    return { innings: full.innings.map((i) => viewInnings(i)), note: full.text, winner: full.winner }
  }
  const total = full.innings.reduce((sum, i) => sum + i.log.length, 0)
  const start = Math.floor(total * 0.2)
  let left = start + ((Math.floor(now / SIM_BALL_MS) + (hash(match.id) % total)) % (total - start))
  const innings = []
  for (const inn of full.innings) {
    if (left <= 0) break
    innings.push(viewInnings(inn, Math.min(left, inn.log.length)))
    left -= inn.log.length
  }
  return { innings, note: liveNote(match, innings), winner: null }
}

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

/** Points table from completed group matches: win 2, tie 1. */
export function standings(teams, matches) {
  const rows = new Map(
    teams.map((t) => [t, { team: t, played: 0, won: 0, lost: 0, tied: 0, points: 0, nrr: 0, for: [0, 0], against: [0, 0] }]),
  )
  for (const m of matches) {
    if (m.status !== 'completed' || m.stage === 'Final' || !rows.has(m.a) || !rows.has(m.b)) continue
    const { innings, winner } = play(m)
    const quota = FORMAT_RULES[m.format].balls
    innings.forEach((inn, i) => {
      // A side bowled out is charged its full quota of overs for NRR.
      const balls = inn.wickets === 10 ? quota : inn.log.length
      const batting = rows.get(inn.team)
      const bowling = rows.get(innings[1 - i].team)
      batting.for[0] += inn.runs
      batting.for[1] += balls
      bowling.against[0] += inn.runs
      bowling.against[1] += balls
    })
    for (const t of [m.a, m.b]) {
      const row = rows.get(t)
      row.played += 1
      if (!winner) row.tied += 1
      else if (winner === t) row.won += 1
      else row.lost += 1
      row.points = row.won * 2 + row.tied
    }
  }
  const rate = ([runs, balls]) => (balls ? (runs / balls) * 6 : 0)
  return [...rows.values()]
    .map(({ for: scored, against, ...row }) => ({ ...row, nrr: rate(scored) - rate(against) }))
    .sort((x, y) => y.points - x.points || y.nrr - x.nrr)
}

/** e.g. "India lead the series 2–1", for a two-team series. */
function seriesScore(series, matches) {
  const [a, b] = series.pair
  const results = matches.filter((m) => m.status === 'completed').map((m) => play(m).winner)
  if (results.length === 0) return 'Series yet to start'
  const wins = [a, b].map((t) => results.filter((w) => w === t).length)
  const over = results.length === matches.length
  if (wins[0] === wins[1]) return over ? `Series drawn ${wins[0]}–${wins[1]}` : `Series level at ${wins[0]}–${wins[1]}`
  const leader = wins[0] > wins[1] ? a : b
  const remaining = matches.length - results.length
  const won = over || Math.abs(wins[0] - wins[1]) > remaining
  return `${nameOf(leader)} ${won ? 'won' : 'lead'} the series ${Math.max(...wins)}–${Math.min(...wins)}`
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

/** Every pairing once, ordered in rounds (circle method). */
function roundRobin(teams) {
  let ring = teams.length % 2 ? [...teams, null] : [...teams]
  const n = ring.length
  const pairs = []
  for (let round = 0; round < n - 1; round += 1) {
    for (let i = 0; i < n / 2; i += 1) {
      const pair = [ring[i], ring[n - 1 - i]]
      if (pair[0] && pair[1]) pairs.push((round + i) % 2 ? pair.reverse() : pair)
    }
    ring = [ring[0], ring[n - 1], ...ring.slice(1, n - 1)]
  }
  return pairs
}

function fixtures(def) {
  if (def.pair) {
    return Array.from({ length: def.limit }, (_, i) => ({ pair: def.pair, stage: `${def.format} ${i + 1} of ${def.limit}` }))
  }
  const byGroup = def.groups.map(roundRobin)
  const out = []
  for (let i = 0; i < Math.max(...byGroup.map((g) => g.length)); i += 1) {
    byGroup.forEach((g, gi) => {
      if (g[i]) out.push({ pair: g[i], group: def.groups.length > 1 ? `Group ${'AB'[gi]}` : null })
    })
  }
  return out.slice(0, def.limit).map((f, i) => ({ ...f, stage: `${f.group ? `${f.group} · ` : ''}Match ${i + 1}` }))
}

function buildSeries(def, today) {
  const seriesId = `${def.slug ?? def.tournament}-${def.season}`
  const list = fixtures(def)
  const make = (i, pair, stage, status, date) => ({
    id: `sim-${seriesId}-${i + 1}`, seriesId, tournament: def.tournament, seriesName: def.name, season: def.season,
    format: def.format, stage, status, date, venue: def.venues[i % def.venues.length], a: pair[0], b: pair[1],
  })
  const matches = list.map(({ pair, stage }, i) => {
    if (def.start) return make(i, pair, stage, 'completed', Date.parse(`${def.start}T09:30:00Z`) + i * def.gap * DAY)
    // Live matches sit on today; everything else is spaced around them.
    let status = 'live'
    let offset = 0
    if (i < def.done) {
      status = 'completed'
      offset = (i - def.done) * def.gap
    } else if (i >= def.done + def.live) {
      status = 'upcoming'
      offset = (i - def.done - def.live + 1) * def.gap
    }
    return make(i, pair, stage, status, today + offset * DAY)
  })

  const tables = def.groups
    ? def.groups.map((teams, i) => ({
        title: def.groups.length > 1 ? `Group ${'AB'[i]}` : 'League table',
        rows: standings(teams, matches),
      }))
    : []

  let champion = null
  if (def.final) {
    const finalists = tables.length > 1 ? tables.map((t) => t.rows[0].team) : tables[0].rows.slice(0, 2).map((r) => r.team)
    const final = make(list.length, finalists, 'Final', 'completed', matches[matches.length - 1].date + 2 * DAY)
    matches.push(final)
    champion = play(final).winner
  }

  return {
    id: seriesId, tournament: def.tournament, name: def.name, season: def.season, format: def.format, matches, tables, champion,
    summary: def.pair ? seriesScore(def, matches) : champion ? `Champions: ${nameOf(champion)}` : null,
  }
}

function startOfDay(at) {
  const d = new Date(at)
  d.setHours(14, 0, 0, 0)
  return d.getTime()
}

export function buildCatalogue(now = Date.now()) {
  const series = SERIES_DEFS.map((def) => buildSeries(def, startOfDay(now)))
  return { series, matches: series.flatMap((s) => s.matches) }
}

const catalogue = buildCatalogue()
export const SERIES = catalogue.series
export const SIM_MATCHES = catalogue.matches
export const findSimMatch = (id) => SIM_MATCHES.find((m) => m.id === id) ?? null
export const findSeries = (id) => SERIES.find((s) => s.id === id) ?? null
