/**
 * Checks the simulated catalogue and the home page filters.
 * Run from client/: node scripts/verify-catalogue.js   (no server needed)
 */
import { SERIES, SIM_MATCHES, SIM_BALL_MS, buildCatalogue, isSimId, matchState } from '../src/data/catalogue.js'
import { FORMATS, TEAMS, TOURNAMENTS } from '../src/data/teams.js'
import { DEFAULT_FILTERS, TABS, apiCard, applyFilters, cardsForTab, isTestMatch, simCard } from '../src/lib/matches.js'

let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${name}${ok ? '' : ` — ${detail}`}`)
}

const now = Date.now()
const cards = SIM_MATCHES.map((m) => simCard(m, now))
const by = (key, value) => cards.filter((c) => c[key] === value)

check('ids are unique, prefixed and never "demo"', new Set(SIM_MATCHES.map((m) => m.id)).size === SIM_MATCHES.length && SIM_MATCHES.every((m) => isSimId(m.id)) && !isSimId('demo'))
check('every team is defined', SIM_MATCHES.every((m) => TEAMS[m.a] && TEAMS[m.b] && m.a !== m.b))
check('all formats covered', FORMATS.every((f) => by('format', f).length > 0))
check('all tournaments covered', Object.keys(TOURNAMENTS).every((t) => by('tournament', t).length > 0))
check('all tabs populated', TABS.every((t) => by('tab', t.id).length >= 4))
check('upcoming matches are in the future and have no score', by('tab', 'upcoming').every((c) => c.date > now && !c.a.score && !c.b.score && !c.note))
check('completed matches are in the past with a result', by('tab', 'completed').every((c) => c.date < now && /won|tied|drawn/i.test(c.note)))

const bad = []
for (const m of SIM_MATCHES.filter((x) => x.status === 'completed')) {
  const { innings, winner, note } = matchState(m)
  const max = { ODI: 300, T20: 120, T10: 60, Test: 2700 }[m.format]
  if (innings.some((i) => i.wickets > 10 || i.balls > max)) bad.push([m.id, 'limits'])
  if (innings.some((i) => i.perOver.reduce((s, o) => s + o.runs, 0) !== i.runs)) bad.push([m.id, 'overs'])
  const total = (t) => innings.filter((i) => i.team === t).reduce((s, i) => s + i.runs, 0)
  if (winner && !note.includes('Super Over')) {
    const loser = winner === m.a ? m.b : m.a
    if (total(winner) <= total(loser)) bad.push([m.id, 'winner scored fewer'])
    if (!note.startsWith(TEAMS[winner].name)) bad.push([m.id, 'text'])
  }
}
check('results agree with the scores', bad.length === 0, JSON.stringify(bad))

const tableErrors = SERIES.flatMap((s) => s.tables.flatMap(({ rows }) => {
  const sum = (k) => rows.reduce((t, r) => t + r[k], 0)
  return sum('won') === sum('lost') && rows.every((r) => r.played === r.won + r.lost + r.tied && r.points === r.won * 2 + r.tied) ? [] : [s.id]
}))
check('points tables balance', tableErrors.length === 0, tableErrors.join())
check('table totals equal group matches played', SERIES.filter((s) => s.tables.length).every((s) =>
  s.tables.flatMap((t) => t.rows).reduce((t, r) => t + r.played, 0) === 2 * s.matches.filter((m) => m.status === 'completed' && m.stage !== 'Final').length))

const again = buildCatalogue(now)
check('same scores on every visit', again.matches.every((m, i) => m.id === SIM_MATCHES[i].id))

const live = SIM_MATCHES.filter((m) => m.status === 'live')
let steps = 0
const brokenLive = []
for (const m of live) {
  let prev = -1
  for (let t = 0; t < 3000; t += 1) {
    const { innings, note } = matchState(m, now + t * SIM_BALL_MS)
    const balls = innings.reduce((s, i) => s + i.balls, 0)
    if (balls === prev + 1) steps += 1
    if (!note || /undefined|NaN|need (?:0|-)/.test(note) || balls < 1) brokenLive.push([m.id, t, note])
    prev = balls
  }
}
check('live matches stay in progress and advance ball by ball', brokenLive.length === 0 && steps > live.length * 2900, JSON.stringify(brokenLive.slice(0, 3)))

// Filters, with the API's demo match mixed in
const demo = apiCard({ id: 'demo', name: 'KrikBuzz Demo T20', status: 'COMPLETED', result: 'India won by 3 runs', teamA: 'India', teamB: 'Australia', teamAShort: 'IND', teamBShort: 'AUS', createdAt: '2026-12-20T00:00:00Z', scorecard: { runs: 150, wickets: 4, overs: '20.0', runRate: 7.5, innings: 2 } })
const all = [demo, ...cards]
const run = (f) => applyFilters(all, { ...DEFAULT_FILTERS, ...f })
check('demo leads the Live tab even between cycles', cardsForTab(all, 'live')[0].id === 'demo')
check('demo score belongs to the batting side', demo.b.score === '150/4' && demo.a.score === null)
const chase = { id: 'demo', status: 'LIVE', teamA: 'India', teamB: 'Australia', teamAShort: 'IND', teamBShort: 'AUS', createdAt: '2026-12-20T00:00:00Z', scorecard: { runs: 84, wickets: 2, overs: '8.2', runRate: 10.08, innings: 2 } }
const chaseCard = apiCard(chase, { firstInnings: { runs: 170, wickets: 10, overs: '19.4' } })
check('chase shows both innings and runs needed', chaseCard.a.score === '170' && chaseCard.b.score === '84/2' && chaseCard.note.startsWith('Australia need 87 runs'), JSON.stringify(chaseCard))
check('demo winner is taken from the result', demo.a.won && !demo.b.won)
check('cached score is never labelled LIVE', apiCard(chase, { stale: true }).statusLabel === 'LAST KNOWN' && chaseCard.statusLabel === 'LIVE')
check('server test matches are hidden, real ones are not', ['verify-ai', 'resilience-test', 'sim-verify', 'ui-completed'].every((id) => isTestMatch({ id })) && !isTestMatch({ id: 'demo' }))
check('tabs partition all matches', TABS.reduce((n, t) => n + cardsForTab(all, t.id).length, 0) === all.length)
for (const s of ['2026', '2025', '2024']) check(`season ${s}`, run({ season: s }).length > 0 && run({ season: s }).every((c) => String(c.season) === s))
for (const f of FORMATS) check(`format ${f}`, run({ format: f }).every((c) => c.format === f))
for (const t of Object.keys(TOURNAMENTS)) check(`tournament ${t}`, run({ tournament: t }).length > 0 && run({ tournament: t }).every((c) => c.tournament === t))
check('search by team, any case', run({ q: 'mumbai INDIANS' }).length > 0 && run({ q: 'mumbai INDIANS' }).every((c) => [c.a.short, c.b.short].includes('MI')))
check('search combines with filters', run({ q: 'india', format: 'ODI', season: '2026' }).every((c) => c.format === 'ODI' && c.season === 2026))
check('search with no match is empty', run({ q: 'zzzz' }).length === 0)

console.log(`\n${SIM_MATCHES.length} simulated matches, ${live.length} live, ${by('tab', 'upcoming').length} upcoming, ${by('tab', 'completed').length} completed`)
for (const c of cards.filter((x, i) => i % 11 === 0)) console.log(`  ${c.format} ${c.a.short} ${c.a.score ?? '-'} v ${c.b.short} ${c.b.score ?? '-'} — ${c.note ?? 'upcoming'}`)
for (const s of SERIES) if (s.summary) console.log(`  ${s.name} ${s.season}: ${s.summary}`)
console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nALL CHECKS PASSED')
process.exit(failed ? 1 : 0)
