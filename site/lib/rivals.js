// Assignments with computer rivals (oligopoly and monopolistic competition): who the rivals are, how many customers a
// price would bring, the best answer to what the rivals did, and the reference plan that branding is judged against.
// Pure functions: the edge function plays real attempts with them, and the site uses the same code for the table a
// student decides from. Rivals are the live game's computer players (bots.js); the market is the live game's engine.
import { resolveStage, makeRng, benchmarks, brandEffects, variableCost } from './engine.js';
import { BOT_COUNT, botProfile, botDecide } from './bots.js';

export const RIVAL_GAMES = ['oligopoly', 'monopolistic'];
export const hasRivals = (gameType) => RIVAL_GAMES.includes(gameType);
export const rivalCount = (gameType) => BOT_COUNT[gameType];
const ME = 'me';
const round2 = (v) => Math.round(v * 100) / 100;
const id = (i) => `r${i}`;
const branded = (gameType) => gameType === 'monopolistic';

/** How much buyers like an offer: customers are shared out in proportion to these numbers. */
const taste = (gameType, c, brand) => (branded(gameType) ? brandEffects(brand || 0, c) : { appeal: c.appeal, lambda: c.price_sensitivity });
const pull = (gameType, c, price, brand) => { const t = taste(gameType, c, brand); return Math.exp(t.appeal - t.lambda * price); };

/** This round's settings: the scenario's settings with this round's number of buyers and how much they care about price. */
export const roundConfig = (gameType, c, info) => ({ ...c, buyers_per_firm: info.buyers / (rivalCount(gameType) + 1), price_sensitivity: info.sensitivity ?? c.price_sensitivity });

/** My brand strength after spending `spend` this round. */
export const brandAfter = (c, stock, spend) => round2(c.brand_decay * (stock || 0) + Number(spend || 0));

/**
 * What a price would bring against given rivals: { others, appeal, lambda, customers(price) }.
 * `rivals` is a list of { price, brand }; `myBrand` is my brand strength this round (after this round's spending).
 */
export function outlook(gameType, c, buyers, rivals, myBrand = 0) {
  const n = rivalCount(gameType) + 1;
  const others = n * c.outside_weight + rivals.reduce((s, r) => s + (r.price === null ? 0 : pull(gameType, c, r.price, r.brand)), 0);
  const t = taste(gameType, c, myBrand);
  return { others, ...t, customers: (price) => { const w = Math.exp(t.appeal - t.lambda * price); return Math.floor((buyers * w) / (w + others) + 1e-9); } };
}

/** Profit from one price if output matches demand, counting this round's branding. */
function profitAt(gameType, c, look, price, spend) {
  const q = Math.min(look.customers(price), branded(gameType) ? c.max_quantity : Infinity);
  return { price, quantity: q, profit: round2(round2(q * price) - round2(round2(variableCost(q, c)) + c.fixed_cost + spend)) };
}
/** The best whole-cent price (and matching output) for one round, sitting out aside. */
export function bestPrice(gameType, c, look, spend = 0, step = 0.01) {
  let best = null;
  const n = Math.round(c.max_price / step);
  for (let k = 1; k <= n; k++) {
    const x = profitAt(gameType, c, look, round2(k * step), spend);
    if (!best || x.profit > best.profit + 1e-9) best = x;
  }
  return best;
}
const sitOut = (c) => -round2(c.fixed_cost * (1 - c.avoidable_share));

// ---------------------------------------------------------------------------
// One scenario

/** The rivals and the number of buyers in every round. The names and opening prices are public; the rest is not. */
export function drawRivals(gameType, c, seed) {
  const rng = makeRng((Number(seed) ^ 0x2545f491) >>> 0);
  const n = rivalCount(gameType);
  const bench = benchmarks(gameType, c, n + 1);
  const rivals = Array.from({ length: n }, (_, i) => {
    const profile = botProfile(gameType, i, rng);
    return { name: `Computer rival ${String.fromCharCode(65 + i)}`, profile,
      price: round2(Math.min(c.max_price, bench.nash_price * (1 + profile.bias + 0.2 * (rng() - 0.5)))),
      brand: branded(gameType) ? round2(profile.brand / Math.max(0.05, 1 - c.brand_decay)) : 0 }; // established brands
  });
  const base = c.buyers_per_firm * (n + 1), step = base >= 300 ? 20 : base >= 100 ? 10 : 5;
  const grid = [];
  for (let b = step; b <= base * 2; b += step) if (Math.abs(b - base) <= (base * c.buyers_change) / 100 + 1e-9) grid.push(b);
  if (!grid.length) grid.push(Math.round(base));
  const drawBuyers = (prev) => { let b; let k = 0; do b = grid[Math.floor(rng() * grid.length)]; while (b === prev && grid.length > 1 && k++ < 20); return b; };
  // How much buyers care about price: high, usual or low, never the same twice in a row. This moves the best price, so
  // one good price cannot simply be repeated.
  const levels = c.sensitivity_change > 0 ? [-1, 0, 1].map((k) => Math.round(1000 * c.price_sensitivity * (1 + (k * c.sensitivity_change) / 100)) / 1000) : [c.price_sensitivity];
  const drawLevel = (prev) => { const l = levels.filter((x) => x !== prev || levels.length === 1); return l[Math.floor(rng() * l.length)]; };
  const draw = (prev) => ({ info: { buyers: drawBuyers(prev?.info.buyers), sensitivity: drawLevel(prev?.info.sensitivity) } });
  const rounds = [];
  for (let r = 0; r < c.rounds; r++) rounds.push(draw(rounds[r - 1]));
  return { rounds, practice: draw(null), rivals, nash_quantity: bench.nash_quantity };
}

/** The market before the first round. */
export function openingMarket(plan) {
  const n = plan.rivals.length;
  return {
    n_start: n + 1, cum: { [ME]: 0 }, rounds_played: { [ME]: 0 }, last: {},
    brand: { [ME]: 0, ...Object.fromEntries(plan.rivals.map((r, i) => [id(i), r.brand])) },
    rivals: plan.rivals.map((r) => ({ price: r.price, profit: 1, demand: plan.nash_quantity })),
    market_price: round2(plan.rivals.reduce((s, r) => s + r.price, 0) / n),
  };
}

/** What everyone can see before deciding: last round's prices (and brand strength), never what rivals will do next. */
export const publicMarket = (gameType, plan, market) => ({
  rivals: plan.rivals.map((r, i) => ({ name: r.name, price: market.rivals[i].price, ...(branded(gameType) ? { brand: market.brand[id(i)] } : {}) })),
  ...(branded(gameType) ? { my_brand: market.brand[ME] } : {}),
});

/** Play one round. Returns the new market, my result, and what the rivals actually did. */
export function playMarket(gameType, c0, seed, plan, market, roundNo, decision) {
  const info = roundNo === 0 ? plan.practice.info : plan.rounds[roundNo - 1].info;
  const c = { ...roundConfig(gameType, c0, info), pace: 'live', rounds: 1e9, leaderboard: 'never', demand_noise: 0 };
  const rng = makeRng((Number(seed) + 104729 * (roundNo + 1)) >>> 0);
  const bench = { nash_quantity: plan.nash_quantity };
  const decisions = { [ME]: decision };
  plan.rivals.forEach((r, i) => {
    decisions[id(i)] = botDecide({ type: gameType, config: c, bench, bot: { ...r.profile }, stage: 'decide', round_no: roundNo,
      last: market.rivals[i], lastPublic: { market_price: market.market_price } }, rng);
  });
  const teams = [{ id: ME, name: 'You' }, ...plan.rivals.map((r, i) => ({ id: id(i), name: r.name }))];
  const { rivals: _r, market_price: _m, ...state } = structuredClone(market);
  const out = resolveStage({ gameType, config: c, state, round_no: roundNo, stage: 'decide', teams, decisions }, rng);
  const of = (t) => out.results.find((x) => x.team_id === t).payload;
  const s = out.state;
  const next = { n_start: s.n_start, cum: { [ME]: s.cum[ME] }, rounds_played: { [ME]: s.rounds_played[ME] }, last: {}, brand: s.brand || market.brand,
    rivals: plan.rivals.map((_, i) => { const p = of(id(i)); return { price: p.price, profit: p.profit, ...(p.demand !== undefined ? { demand: p.demand } : {}) }; }),
    market_price: out.round_public[0].payload.market_price };
  const rivals = plan.rivals.map((r, i) => ({ name: r.name, price: of(id(i)).price, sold: of(id(i)).sold, ...(branded(gameType) ? { brand: s.brand[id(i)] } : {}) }));
  return { market: next, result: of(ME), rivals, config: c };
}

/** The best I could have done in a round, given what the rivals did and (monopolistic competition) my branding that round. */
export function bestAgainst(gameType, c, info, rivals, myBrand, spend) {
  const b = bestPrice(gameType, c, outlook(gameType, c, info.buyers, rivals, myBrand), spend);
  const out = sitOut(c);
  return b && b.profit > out + 1e-9 ? { participate: true, ...b } : { participate: false, price: null, quantity: 0, profit: out };
}

// ---------------------------------------------------------------------------
// Monopolistic competition: the reference plan
// Branding pays off in later rounds, so no single round has a right answer. The reference is the best of a family of
// simple plans that use only what the student can see: spend the same on branding each round, stop some rounds before
// the end, and set the price and output that would be best if rivals kept last round's prices.

function followPlan(c, seed, plan, spend, stop) {
  let market = openingMarket(plan);
  const rounds = [];
  for (let r = 1; r <= c.rounds; r++) {
    const b = r <= c.rounds - stop ? spend : 0;
    const info = plan.rounds[r - 1].info;
    const cr = roundConfig('monopolistic', c, info);
    const seen = publicMarket('monopolistic', plan, market);
    const x = bestPrice('monopolistic', cr, outlook('monopolistic', cr, info.buyers, seen.rivals, brandAfter(c, seen.my_brand, b)), b, 0.05);
    const d = x.profit > sitOut(c) ? { participate: true, price: x.price, quantity: x.quantity, branding: b } : { participate: false };
    const p = playMarket('monopolistic', c, seed, plan, market, r, d);
    market = p.market;
    rounds.push({ price: p.result.price, quantity: p.result.produced, branding: b, profit: p.result.profit });
  }
  return { spend, stop, total: round2(rounds.reduce((s, x) => s + x.profit, 0)), rounds };
}
export function referencePlan(c, seed, plan) {
  let best = null;
  const top = c.max_branding, step = Math.max(1, Math.round(top / 20));
  for (let stop = 0; stop <= Math.min(3, c.rounds - 1); stop++) {
    for (let b = 0; b <= top; b += step) {
      if (b === 0 && stop > 0) continue;
      const x = followPlan(c, seed, plan, b, stop);
      if (!best || x.total > best.total) best = x;
    }
  }
  return best;
}
