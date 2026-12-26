/**
 * Commentary text rules — pure functions, no DB or network:
 *   composeCommentary  broadcast-style line built only from stored facts
 *   checkCommentary    rejects model output that goes beyond those facts
 *   createLineMemory   remembers recent lines per match to avoid repeats
 */

const surname = (name) => (name || '').replace(/^(?:[A-Z]\.\s*)+/, '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const normalise = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------

/** "good length on off stump, swinging away late, with extra bounce" */
function describeDelivery(m, from = '') {
  const pitch = [m.length, m.line, from].filter(Boolean).join(' ');
  return [pitch, m.movement, m.bounce && `with ${m.bounce}`].filter(Boolean).join(', ');
}

const RUN_WORDS = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' };

/** Outcome phrases. `leads` open the outcome sentence, `tails` close it. */
function outcomePhrases(ball) {
  if (ball.isWicket) {
    const out = {
      BOWLED: [', bowled', ' and is bowled', ' and is clean bowled'],
      CAUGHT: [' and is caught', ' and is out caught', ', caught'],
      LBW: [' and is out lbw', ', given out lbw', ', leg before wicket'],
      RUN_OUT: [' and is run out', ', and is run out going for the run'],
      STUMPED: [' and is stumped', ', and the stumping is completed'],
      HIT_WICKET: [' and is out hit wicket', ', hit wicket'],
    }[ball.wicketKind] || [' and is out'];
    return { leads: ['', 'Gone! ', 'Wicket! ', 'Out! '], tails: out };
  }
  if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    const n = RUN_WORDS[ball.extras] || ball.extras;
    const kind = `${ball.extraType === 'BYE' ? 'bye' : 'leg bye'}${ball.extras === 1 ? '' : 's'}`;
    return { leads: [''], tails: [`, and it goes for ${n} ${kind}`, ` — ${n} ${kind}`, `, ${n} ${kind} added`] };
  }
  switch (ball.runs) {
    case 6:
      return { leads: ['', 'Six! ', 'Maximum! '], tails: [' for six', ', all the way over the rope', ' and clears the boundary'] };
    case 4:
      return { leads: ['', 'Four! ', 'Boundary! '], tails: [' for four', ' and finds the boundary', ', and it reaches the rope'] };
    case 0:
      // A no-ball still costs a run, so "no run" would be wrong there.
      if (ball.extraType) return { leads: [''], tails: ['', ', nothing off the bat'] };
      return { leads: [''], tails: ['', ', no run', '. Dot ball', ' and there is no run'] };
    case 1:
      return { leads: [''], tails: [' for a single', ' and takes one', ', just the one'] };
    default: {
      const n = RUN_WORDS[ball.runs] || ball.runs;
      return { leads: [''], tails: [` for ${n}`, `, and they run ${n}`, ` and picks up ${n}`] };
    }
  }
}

/** Every phrasing the stored facts support, in a stable order. */
function variants(ball) {
  const m = ball.meta || {};
  const bowler = surname(ball.bowler);
  const batter = surname(ball.batsman);
  const delivery = describeDelivery(m);

  if (ball.extraType === 'WIDE' && !ball.isWicket) {
    const where = m.line || 'too wide';
    const count = ball.extras > 1 ? ` ${cap(RUN_WORDS[ball.extras] || String(ball.extras))} runs come from it.` : '';
    return [
      `${bowler} strays ${where}, and that's called wide.${count}`,
      `Wide called: ${bowler} sends this one ${where}.${count}`,
      `${cap(where)} from ${bowler}, and ${batter} gets an extra.${count}`,
      `${cap(where)}, and ${bowler} concedes a wide.${count}`,
      `${bowler} to ${batter}: ${where}, called wide.${count}`,
      `Wide. ${bowler} bowls it ${where} to ${batter}.${count}`,
      `${cap(where)} to ${batter}, and it is a wide from ${bowler}.${count}`,
      `From ${bowler}, ${where}. That is a wide.${count}`,
    ];
  }

  const phrases = outcomePhrases(ball);
  const noBall = ball.extraType === 'NO_BALL' ? 'No-ball. ' : '';
  const { tails } = phrases;
  const leads = noBall ? [''] : phrases.leads; // one exclamation is enough
  const wide = ball.extraType === 'WIDE' ? 'It is a wide, but ' : '';

  const openers = delivery
    ? [
        `${cap(delivery)}.`,
        `${cap(describeDelivery(m, `from ${bowler}`))}.`,
        `${bowler} to ${batter}: ${delivery}.`,
        `From ${bowler}, ${delivery}.`,
      ]
    : [''];

  // Shots are stored as verb phrases; free-text ones (admin balls) may not be.
  const verbLike = /^[\w-]+(?:s|ed|t)\b/i.test(m.shot || '');
  let actions;
  if (!m.shot) {
    actions = ball.isWicket
      ? [batter]
      : ball.runs > 0
        ? [`${batter} scores off ${bowler}`, `${batter} finds runs off ${bowler}`]
        : ball.extras > 0 && ball.extraType !== 'NO_BALL'
          ? [`${bowler} gets it past the bat`]
          : [`${bowler} to ${batter}`];
  } else if (verbLike) {
    actions = [`${batter} ${m.shot}`];
  } else {
    actions = [`${batter}, ${m.shot}`];
  }

  const note = m.note ? ` — ${m.note}` : '';
  const lines = [];
  for (const tail of tails) {
    for (const opener of openers) {
      for (const lead of leads) {
        for (const action of actions) {
          // Without a shot, ", bowled" style tails still read correctly.
          const outcome = `${wide}${action}${tail}${note}.`;
          lines.push([opener, `${noBall}${lead}${outcome}`].filter(Boolean).join(' '));
        }
      }
    }
  }
  return lines;
}

/**
 * Compose a line from stored facts only. Starts from a seq-dependent variant
 * and skips any that `isUsed` reports as already spoken.
 */
function composeCommentary(ball, isUsed = () => false) {
  const lines = variants(ball);
  // 7 is coprime with most list sizes, so neighbouring balls differ in shape.
  const start = ((ball.seq || 0) * 7) % lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[(start + i) % lines.length];
    if (!isUsed(line)) return line;
  }
  return lines[start]; // every supported phrasing used: repeat, never invent
}

// ---------------------------------------------------------------------------
// Grounding check for model output
// ---------------------------------------------------------------------------

/**
 * Each entry is one concept and its synonyms. If a concept appears in the
 * model's text it must also appear in the stored facts.
 */
const CONCEPTS = {
  swing: /\b(?:sw[iu]ng\w*|shap(?:e|es|ed|ing)|tail(?:s|ed|ing)?|curv\w*|curl\w*)\b/i,
  seam: /\b(?:seam(?:s|ed|ing)?|nip\w*|jag\w*|deviat\w*)\b/i,
  spin: /\b(?:spin\w*|spun|turn(?:s|ed|ing)?|drift\w*|dip(?:s|ped|ping)?|rip(?:s|ped|ping)?|googly|doosra|leg-?break|off-?break)\b/i,
  skid: /\bskid\w*/i,
  flight: /\b(?:flight\w*|loop\w*|tossed up)\b/i,
  away: /\baway\b/i,
  bounce: /\b(?:bounc\w*|climb\w*|rear(?:s|ed|ing)|lift(?:s|ing))\b/i,
  variation: /\b(?:slower|cutters?|knuckle|quicker|kph|mph|km\/h)\b/i,
  yorker: /\b(?:yorker|blockhole|toe-?crush\w*)\b/i,
  fullToss: /\bfull[- ]toss\b/i,
  full: /\b(?:full(?:er|ish)?|overpitched|pitched up|half-?volley|yorker)\b/i,
  short: /\b(?:short(?:er|ish)?|bouncer|long hop)\b/i,
  goodLength: /\bgood[- ]length\b/i,
  backLength: /\bback of (?:a )?length\b/i,
  offSide: /\b(?:outside off|off[- ]stump|fourth stump|corridor)\b/i,
  legLine: /\b(?:leg[- ]stump|leg side|leg[- ]side|pads?)\b/i,
  middle: /\b(?:middle stump|middle and)\b/i,
  drive: /\b(?:driv\w*|drove)\b/i,
  pull: /\b(?:pull\w*|hook\w*)\b/i,
  cut: /\b(?:cut|cuts|cutting|slash\w*)\b/i,
  sweep: /\b(?:sweep\w*|swept|scoop\w*|ramp\w*)\b/i,
  flick: /\b(?:flick\w*|clip\w*|glanc\w*|work(?:s|ed|ing)?|tuck\w*|nudg\w*|whip\w*)\b/i,
  loft: /\b(?:loft\w*|slog\w*|chip(?:s|ped|ping)?|aerial|in the air|over)\b/i,
  push: /\b(?:push\w*|punch\w*|dab\w*|steer\w*|nudg\w*)\b/i,
  defend: /\b(?:defen[dcs]\w*|block(?:s|ed|ing)?|smother\w*|fend\w*)\b/i,
  leave: /\b(?:leaves|leaving|left alone|shoulders arms)\b/i,
  duck: /\b(?:duck\w*|sway\w*|weav\w*)\b/i,
  beaten: /\b(?:beaten|beats|miss(?:es|ed|ing)|play(?:s|ed)? and miss\w*)\b/i,
  edge: /\b(?:edg\w*|nick\w*|feather\w*)\b/i,
  charge: /\b(?:charg\w*|danc\w*|down the (?:track|pitch|wicket)|advanc\w*)\b/i,
  cover: /\bcovers?\b/i,
  point: /\bpoint\b/i,
  midwicket: /\b(?:mid-?wicket|cow corner)\b/i,
  midOff: /\bmid-?off\b/i,
  midOn: /\bmid-?on\b/i,
  longOff: /\blong-?off\b/i,
  longOn: /\blong-?on\b/i,
  square: /\bsquare\b/i,
  fineLeg: /\bfine[- ]leg\b/i,
  thirdMan: /\bthird(?: man)?\b/i,
  slips: /\b(?:slips?|gully|cordon)\b/i,
  keeper: /\b(?:keeper|gloves|behind the stumps)\b/i,
  gap: /\bgaps?\b/i,
  straight: /\bstraight\b/i,
  // Outcomes
  four: /\b(?:four|boundary|rope|ropes|fence)\b/i,
  six: /\b(?:six|maximum|stands|crowd)\b/i,
  out: /\b(?:out(?! (?:to|of)\b)|wicket|gone|dismiss\w*|departs?|falls|strikes?|breakthrough)\b/i,
  bowled: /\b(?:bowled|castled|timber|(?:stumps|bails) (?:are |is )?(?:hit|shattered|rattled|flying|fly))\b/i,
  caught: /\b(?:caught|catch\w*|pouched|held|taken)\b/i,
  lbw: /\b(?:lbw|leg before|plumb|trapped)\b/i,
  runOut: /\b(?:run[- ]out|direct hit|throw)\b/i,
  stumped: /\bstump(?:ed|ing)\b/i,
  wide: /\b(?:wide|wides|wayward)\b/i,
  noBall: /\b(?:no[- ]ball|overstep\w*)\b/i,
  bye: /\bbyes?\b/i,
  // Things we never record
  unrecorded:
    /\b(?:free[- ]hit|drop(?:s|ped)?|misfield\w*|overthrow\w*|div(?:e|es|ed|ing)|appeal\w*|review\w*|drs|umpire|fifty|half-century|century|hundred|milestone|hat-?trick|maiden|partnership|target|chase|chasing|required|score(?:board|line)?|total|again|another|back-to-back|consecutive)\b/i,
};

/** Facts as searchable text: stored attributes plus the outcome in words. */
function factText(ball) {
  const m = ball.meta || {};
  const facts = [m.length, m.line, m.movement, m.bounce, m.shot, m.note];
  const total = ball.runs + ball.extras;
  if (ball.runs === 4 || (ball.extras >= 4 && total >= 4)) facts.push('four boundary');
  if (ball.runs === 6) facts.push('six maximum boundary over');
  if (ball.isWicket) {
    facts.push('out wicket');
    facts.push({
      BOWLED: 'bowled', CAUGHT: 'caught', LBW: 'lbw', RUN_OUT: 'run out', STUMPED: 'stumped', HIT_WICKET: 'hit wicket',
    }[ball.wicketKind]);
  }
  facts.push({ WIDE: 'wide', NO_BALL: 'no-ball', BYE: 'bye', LEG_BYE: 'leg bye pads' }[ball.extraType]);
  return facts.filter(Boolean).join(' ; ');
}

/** Returns null when the text is acceptable, otherwise the reason it is not. */
function checkCommentary(text, ball) {
  if (text.length < 15 || text.length > 240) return 'length';
  if (/[<>{}#*]/.test(text)) return 'markup';

  // Initials ("J. Bumrah") are not sentence ends.
  const plain = text.replace(/\b[A-Z]\.\s*/g, '');
  if (plain.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim()).length > 3) return 'too many sentences';

  // Digits: only this ball's own runs/extras. Blocks scores and over numbers.
  const allowed = new Set([ball.runs, ball.extras, ball.runs + ball.extras].map(String));
  if ((plain.match(/\d+/g) || []).some((n) => !allowed.has(n))) return 'unsupported number';

  const facts = factText(ball);
  for (const [concept, re] of Object.entries(CONCEPTS)) {
    if (re.test(plain) && !re.test(facts)) return `unsupported detail: ${concept}`;
  }

  // Capitalised words inside a sentence are names: only these two players.
  const names = `${ball.bowler} ${ball.batsman}`.toLowerCase();
  for (const [, word] of plain.matchAll(/[a-z,;:—-]\s+([A-Z][a-z]+)/g)) {
    if (!names.includes(word.toLowerCase())) return `unknown name: ${word}`;
  }

  // A wicket or boundary must actually be reported as one.
  if (ball.isWicket && !CONCEPTS.out.test(plain) && !/\b(?:bowled|caught|catch|lbw|leg before|stump(?:ed|ing))\b/i.test(plain)) {
    return 'wicket not mentioned';
  }
  if (ball.runs === 4 && !CONCEPTS.four.test(plain)) return 'four not mentioned';
  if (ball.runs === 6 && !CONCEPTS.six.test(plain) && !/\b(?:boundary|rope)\b/i.test(plain)) return 'six not mentioned';
  return null;
}

// ---------------------------------------------------------------------------
// Repeat protection
// ---------------------------------------------------------------------------

/** Bounded memory of recent lines; the default covers both innings of a T20. */
function createLineMemory(limit = 300) {
  const lines = new Map(); // normalised -> original, insertion ordered
  return {
    has: (line) => lines.has(normalise(line)),
    add(line) {
      lines.set(normalise(line), line);
      if (lines.size > limit) lines.delete(lines.keys().next().value);
    },
    recent: (n) => [...lines.values()].slice(-n),
  };
}

module.exports = { composeCommentary, checkCommentary, createLineMemory, factText };
