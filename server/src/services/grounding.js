/**
 * Number check for model output: every figure in an answer must exist in the
 * data it was given. Pure functions, no DB or network.
 */

// "one" is left out: it is mostly used as a pronoun ("this one", "no one").
const NUMBER_WORDS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, century: 100,
};

/** All numbers in a text, as digits or words. "T20" is a name, not a number. */
function numbersIn(text) {
  const digits = (text.match(/(?<![\w.])\d+(?:\.\d+)?/g) || []).map(Number);
  const words = (text.toLowerCase().match(/[a-z]+/g) || [])
    .filter((w) => Object.hasOwn(NUMBER_WORDS, w))
    .map((w) => NUMBER_WORDS[w]);
  return new Set([...digits, ...words]);
}

/** Numbers in `text` that do not occur in `source`. */
function inventedNumbers(text, source) {
  const known = numbersIn(source);
  return [...numbersIn(text)].filter((n) => !known.has(n));
}

/** True when `line` keeps every number and player of `fact` and adds none. */
function restates(line, fact) {
  if (inventedNumbers(line, fact).length || inventedNumbers(fact, line).length) return false;
  const players = [...fact.matchAll(/\b[A-Z]\. ([A-Z][\w-]+)/g)].map((m) => m[1]);
  return players.every((surname) => line.includes(surname));
}

module.exports = { inventedNumbers, restates };
