/**
 * Team and tournament identity for the simulated catalogue.
 * `colors` is [primary, accent, text]. Crests are drawn from these in
 * TeamLogo.jsx — no official logos are used.
 */
const team = (short, name, primary, accent, text = '#ffffff') => ({
  short,
  name,
  colors: [primary, accent, text],
})

export const TEAMS = Object.fromEntries(
  [
    // International
    team('IND', 'India', '#1d5fbf', '#ff9933'),
    team('AUS', 'Australia', '#f2c230', '#0b6b3a', '#14351f'),
    team('ENG', 'England', '#14295c', '#d7263d'),
    team('NZ', 'New Zealand', '#18181b', '#d4d4d8'),
    team('SA', 'South Africa', '#0a6e4a', '#f5c518'),
    team('PAK', 'Pakistan', '#0b5136', '#a7f3d0'),
    team('SL', 'Sri Lanka', '#17357e', '#f6b719'),
    team('BAN', 'Bangladesh', '#05664a', '#ef3340'),
    team('AFG', 'Afghanistan', '#1959b8', '#d32f2f'),
    team('WI', 'West Indies', '#7a1531', '#f2b632'),
    team('UAE', 'United Arab Emirates', '#a61c28', '#0f8a4b'),
    // IPL
    team('CSK', 'Chennai Super Kings', '#f7cf1d', '#1b4d9b', '#17305c'),
    team('MI', 'Mumbai Indians', '#0a4d9e', '#d1ab3e'),
    team('RCB', 'Royal Challengers Bengaluru', '#b3121d', '#d9b45b'),
    team('KKR', 'Kolkata Knight Riders', '#3b2161', '#e8c04a'),
    team('RR', 'Rajasthan Royals', '#d61a7f', '#254aa5'),
    team('DC', 'Delhi Capitals', '#1b4aa0', '#e02c2c'),
    team('SRH', 'Sunrisers Hyderabad', '#ea5b17', '#18181b'),
    team('PBKS', 'Punjab Kings', '#c8142b', '#d6d6db'),
    team('GT', 'Gujarat Titans', '#1c2c4c', '#c9a55c'),
    team('LSG', 'Lucknow Super Giants', '#1f6fae', '#f28c28'),
    // T10 — invented franchises
    team('DFC', 'Desert Falcons', '#b7791f', '#3b2505'),
    team('GST', 'Gulf Storm', '#0e7490', '#a5f3fc'),
    team('PRL', 'Pearl Divers', '#5b4b8a', '#e9d5ff'),
    team('HRC', 'Harbour Chargers', '#be3a1d', '#fed7aa'),
    team('OAS', 'Oasis Royals', '#15803d', '#fde047'),
    team('DUN', 'Dune Riders', '#7c2d12', '#fdba74'),
  ].map((t) => [t.short, t]),
)

export const TOURNAMENTS = {
  ipl: { label: 'IPL', name: 'Indian Premier League', colors: ['#1e3a8a', '#7c3aed'] },
  worldcup: { label: 'World Cup', name: 'T20 World Cup', colors: ['#9d174d', '#4c1d95'] },
  asiacup: { label: 'Asia Cup', name: 'Asia Cup', colors: ['#0f766e', '#1e40af'] },
  t10: { label: 'T10 League', name: 'T10 Super League', colors: ['#c2410c', '#831843'] },
  bilateral: { label: 'Bilateral', name: 'Bilateral series', colors: ['#166534', '#134e4a'] },
}

export const FORMATS = ['Test', 'ODI', 'T20', 'T10']

/** Gradient background for a tournament banner. */
export const bannerStyle = (tournament) => {
  const [from, to] = TOURNAMENTS[tournament].colors
  return { backgroundImage: `linear-gradient(120deg, ${from}, ${to})` }
}
