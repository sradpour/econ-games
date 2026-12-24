// Ultimatum and dictator assignments: what a class's offers add up to. Offers and smallest acceptable offers arrive as two
// sorted lists without names. The matching itself happens in the database when the assignment closes.

/** What one split earns the two people: { yes, proposer, responder } */
export function split(offer, min, pie) {
  const yes = min === null || min === undefined || offer >= min;
  return { yes, proposer: yes ? pie - offer : 0, responder: yes ? offer : 0 };
}

/**
 * One row per possible offer (or per range, for large amounts): how many made it, the share of the class that would accept
 * it, and what it would earn on average. Returns { rows, average, best }.
 */
export function classOffers(offers, mins, pie) {
  const step = pie <= 12 ? 1 : Math.ceil(pie / 10), rows = [];
  for (let from = 0; from <= pie; from += step) {
    const to = Math.min(pie, from + step - 1);
    const accept = mins ? mins.filter((m) => m <= from).length / mins.length : null;
    rows.push({ from, to, made: offers.filter((o) => o >= from && o <= to).length, accept, earns: accept === null ? null : Math.round(100 * accept * (pie - from)) / 100 });
  }
  const best = mins ? rows.reduce((b, r) => (r.earns > b.earns + 1e-9 ? r : b)) : null;
  return { rows, step, average: Math.round((100 * offers.reduce((s, o) => s + o, 0)) / offers.length) / 100, best };
}

/** A made-up class of 24 for the demo and the instructor's preview, in the pattern experiments usually find. */
export function exampleClass(pie) {
  const at = (list) => list.map((x) => Math.round((x * pie) / 10)).sort((a, b) => a - b);
  return { offers: at([1, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 6, 7]), mins: at([0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5]) };
}
