/**
 * Delivery attributes for simulated balls: length, line, movement, bounce,
 * shot and note. They are stored with the ball and are the ONLY details
 * commentary may describe, so each set must be consistent with the outcome
 * and with the bowler's style (seamers swing/seam it, spinners turn it).
 *
 * Phrase forms (the composer in commentary.js relies on these):
 *   length    adjective phrase    "back of a length"
 *   line      prepositional       "outside off"
 *   movement  participle phrase   "swinging away late"
 *   shot      present-tense verb  "drives it through extra cover"
 */

const SPINNERS = new Set([
  'R. Jadeja', 'A. Patel', 'K. Yadav', 'A. Zampa', 'G. Maxwell', 'T. Head',
]);

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const styleOf = (bowlerName) => (SPINNERS.has(bowlerName) ? 'spin' : 'pace');

const AWAY = {
  pace: ['swinging away late', 'nipping away off the seam', 'shaping away'],
  spin: ['turning away', 'drifting in, then turning away'],
};
const IN = {
  pace: ['swinging back in', 'nipping back in off the seam', 'tailing in late'],
  spin: ['turning back in', 'skidding on'],
};

/** Adds movement to most balls. Short balls can seam, but do not swing. */
function withMovement(ball, style) {
  if (Math.random() < 0.4) return ball;
  if (style === 'pace' && /short|back of/.test(ball.length)) {
    return { ...ball, movement: pick(['nipping away off the seam', 'nipping back in off the seam']) };
  }
  return { ...ball, movement: pick([...AWAY[style], ...IN[style]]) };
}

const SIXES = [
  { length: 'full', line: 'on the stumps', shot: 'lofts it straight down the ground' },
  { length: 'full', line: 'on leg stump', shot: 'sweeps it over square leg' },
  { length: 'full', line: 'outside off', shot: 'lofts it over extra cover' },
  { length: 'short', line: 'on middle stump', shot: 'pulls it over deep midwicket' },
  { length: 'overpitched', line: 'on the pads', shot: 'flicks it over deep square leg' },
];
const FOURS = [
  { length: 'full', line: 'wide outside off', shot: 'drives it through the covers' },
  { length: 'overpitched', line: 'on off stump', shot: 'drives it straight past the bowler' },
  { length: 'short', line: 'outside off', shot: 'cuts it behind point' },
  { length: 'short', line: 'on middle stump', shot: 'pulls it in front of square' },
  { length: 'full', line: 'on the pads', shot: 'flicks it down to fine leg' },
  { length: 'back of a length', line: 'outside off', shot: 'punches it through cover point' },
];
const THREES = [
  { length: 'full', line: 'outside off', shot: 'drives it into the gap at deep extra cover' },
  { length: 'full', line: 'on the pads', shot: 'clips it into the gap at deep midwicket' },
];
const ONES_AND_TWOS = [
  { length: 'good length', line: 'on middle stump', shot: 'nudges it into the leg side' },
  { length: 'good length', line: 'outside off', shot: 'pushes it into the covers' },
  { length: 'full', line: 'on off stump', shot: 'drives it down to long-off' },
  { length: 'full', line: 'on leg stump', shot: 'works it out to deep midwicket' },
  { length: 'back of a length', line: 'on the pads', shot: 'glances it down to fine leg' },
  { length: 'back of a length', line: 'outside off', shot: 'dabs it down to third man' },
  { length: 'short', line: 'on middle stump', shot: 'pulls it out to deep square leg' },
];

function dotMeta(style) {
  return pick([
    { length: 'good length', line: 'outside off', movement: pick(AWAY[style]), shot: 'is beaten on the outside edge' },
    withMovement({ length: 'good length', line: 'on off stump', shot: 'defends it solidly' }, style),
    withMovement({ length: 'full', line: 'on middle stump', shot: 'blocks it back to the bowler' }, style),
    withMovement({ length: 'good length', line: 'wide outside off', shot: 'leaves it alone' }, style),
    { length: 'full', line: 'outside off', shot: 'drives it straight to mid-off' },
    { length: 'back of a length', line: 'outside off', shot: 'pushes it straight to backward point' },
    ...(style === 'pace'
      ? [
          { length: 'back of a length', line: 'on off stump', bounce: 'extra bounce', shot: 'fends it down into the pitch' },
          { length: 'short', line: 'on middle stump', bounce: 'steep bounce', shot: 'ducks underneath it' },
        ]
      : [{ length: 'flighted', line: 'on off stump', movement: pick(AWAY.spin), shot: 'smothers it with a defensive stride' }]),
  ]);
}

function wicketMeta(kind, style) {
  switch (kind) {
    case 'BOWLED':
      return pick([
        { length: style === 'pace' ? 'yorker length' : 'full', line: 'on middle stump', movement: pick(IN[style]), shot: 'plays all around it' },
        { length: 'good length', line: 'on off stump', movement: pick(IN[style]), shot: 'plays across the line' },
      ]);
    case 'CAUGHT':
      return pick([
        withMovement({ length: 'full', line: 'wide outside off', shot: 'mistimes the lofted drive' }, style),
        { length: 'good length', line: 'outside off', movement: pick(AWAY[style]), shot: 'edges it behind', note: 'taken by the keeper' },
        style === 'pace'
          ? { length: 'short', line: 'on middle stump', bounce: 'extra bounce', shot: 'top-edges the pull' }
          : withMovement({ length: 'flighted', line: 'on leg stump', shot: 'top-edges the sweep' }, style),
      ]);
    case 'LBW':
      return { length: 'full', line: 'on middle stump', movement: pick(IN[style]), shot: 'is trapped on the pads' };
    case 'RUN_OUT':
      return { length: 'good length', line: 'on off stump', shot: 'pushes it straight to mid-off', note: 'direct hit' };
    case 'STUMPED':
      return { length: 'flighted', line: 'outside off', movement: pick(AWAY.spin), shot: 'charges down the track and misses' };
    case 'HIT_WICKET':
      return { length: 'short', line: 'on middle stump', shot: 'goes too deep in the crease' };
    default:
      return {};
  }
}

function metaFor(ball, bowlerName) {
  const style = styleOf(bowlerName);

  if (ball.isWicket && ball.extraType !== 'WIDE') return wicketMeta(ball.wicketKind, style);
  if (ball.extraType === 'WIDE') {
    if (ball.isWicket) return { line: 'wide outside off', shot: 'charges down the track and misses' };
    return { line: pick(['down the leg side', 'too wide outside off']) };
  }
  if (ball.extraType === 'BYE') {
    return { length: 'good length', line: 'outside off', movement: pick(AWAY[style]), shot: 'is beaten on the outside edge' };
  }
  if (ball.extraType === 'LEG_BYE') {
    return { length: 'good length', line: 'on the pads', movement: pick(IN[style]), shot: 'misses the flick' };
  }

  // Runs off the bat — also covers no-balls.
  if (ball.runs === 6) return withMovement(pick(SIXES), style);
  if (ball.runs === 4) return withMovement(pick(FOURS), style);
  if (ball.runs === 3) return withMovement(pick(THREES), style);
  if (ball.runs > 0) return withMovement(pick(ONES_AND_TWOS), style);
  return dotMeta(style);
}

module.exports = { metaFor, styleOf };
