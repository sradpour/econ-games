// Assignment mode: one saved game per student, played round by round against the clock of their own choosing.
// Pure functions only (no database, no browser): the edge function plays real attempts with them, and the site uses
// the same code for the demo and for the instructor's preview.
//
// Round 0 is the unscored practice round; scored rounds are 1..rounds.
// A scenario is one set of numbers for a whole attempt: the firm's costs, and a demand curve, market price or number of
// buyers per round. Oligopoly and monopolistic competition also have computer rivals (rivals.js). In the strategy games
// (partners.js) a scenario is a cast of computer partners, and a "round" here is one decision.
// The attempt's seed fixes its scenario, so an attempt can be replayed.
import { normalizeConfig, resolveStage, makeRng, variableCost, benchmarks, SOLO_GAMES } from './engine.js';
import { hasPartners, partnerPlan, startPartners, playPartners, partnerProblem, partnerScore } from './partners.js';
import { hasRivals, rivalCount, drawRivals, openingMarket, publicMarket, playMarket, bestAgainst, referencePlan, outlook, roundConfig, brandAfter } from './rivals.js';

const ME = 'me';
const round2 = (v) => Math.round(v * 100) / 100;
const round1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

/** Mixes numbers and text into one seed. */
function mixSeed(...parts) {
  let h = 2166136261;
  for (const ch of parts.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rng = makeRng(h >>> 0);
  rng();
  return Math.floor(rng() * 4294967296);
}

/** The assignment's set of scenarios: one seed each, all with different costs (or partners) as far as the settings allow. */
export function scenarioSeeds(gameType, rawConfig, baseSeed) {
  const c = soloConfig(gameType, rawConfig);
  const seeds = [], seen = new Set();
  for (let k = 0; seeds.length < c.scenarios; k++) {
    const seed = mixSeed(baseSeed, k);
    const key = JSON.stringify(hasPartners(gameType) ? partnerPlan(gameType, c, seed) : scenarioCosts(gameType, c, seed));
    if (seen.has(key) && k < 20 * c.scenarios) continue;
    seen.add(key); seeds.push(seed);
  }
  return seeds;
}

/**
 * The scenario one student gets on one attempt. Every student goes through the set in an order of their own, so
 * classmates rarely have the same numbers, and nobody meets a scenario again before seeing them all.
 */
export function attemptSeed(gameType, rawConfig, baseSeed, student, attemptNo) {
  const seeds = scenarioSeeds(gameType, rawConfig, baseSeed);
  const rng = makeRng(mixSeed(baseSeed, 'order', student));
  for (let i = seeds.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [seeds[i], seeds[j]] = [seeds[j], seeds[i]]; }
  return seeds[(Math.max(1, Number(attemptNo) || 1) - 1) % seeds.length];
}

/** The assignment's settings, cleaned, with limits widened so they never get in the way of the best answer. */
export function soloConfig(gameType, rawConfig) {
  if (!SOLO_GAMES.includes(gameType)) throw new Error('This game cannot be played as an assignment.');
  const c = normalizeConfig(gameType, { ...rawConfig, pace: 'self' });
  if (gameType === 'monopoly') {
    const g = demandGrid(c);
    c.max_price = Math.max(c.max_price, Math.ceil(Math.max(...g.a) / Math.min(...g.b)));
    c.max_quantity = Math.max(c.max_quantity, Math.ceil(Math.max(...g.a)));
  }
  return c;
}

const COST_KEYS = ['wage', 'material_price', 'fixed_cost'];
/** The settings with one scenario's costs filled in. `info` is what a round shows the student. */
export const withCosts = (rawConfig, info) => ({ ...rawConfig, ...Object.fromEntries(COST_KEYS.filter((k) => info?.[k] !== undefined).map((k) => [k, info[k]])) });

/** The firm's costs in the scenario with this seed: near the instructor's numbers, and always gradable. */
function scenarioCosts(gameType, c, seed) {
  const base = Object.fromEntries(COST_KEYS.map((k) => [k, c[k]]));
  if (!(c.cost_change > 0)) return base;
  const step = { wage: c.wage >= 10 ? 1 : c.wage >= 4 ? 0.5 : 0.1, material_price: c.material_price >= 5 ? 0.5 : c.material_price >= 1 ? 0.2 : 0.05, fixed_cost: c.fixed_cost >= 50 ? 10 : c.fixed_cost >= 10 ? 2 : 0.5 };
  const rng = makeRng((seed ^ 0x5bd1e995) >>> 0);
  for (let tries = 0; tries < 40; tries++) {
    const costs = Object.fromEntries(COST_KEYS.map((k) => { const g = gridAround(c[k], c.cost_change, step[k]); return [k, g.length ? pick(rng, g) : c[k]]; }));
    if (!costsProblem(gameType, soloConfig(gameType, { ...c, ...costs }))) return costs;
  }
  return base;
}

export const sitOutProfit = (c) => -round2(c.fixed_cost * (1 - c.avoidable_share));

// ---------------------------------------------------------------------------
// Monopoly: the demand curve moves between rounds

function gridAround(base, changePct, step) {
  const lo = base * (1 - changePct / 100), hi = base * (1 + changePct / 100);
  const out = [];
  for (let k = -200; k <= 200; k++) {
    const v = Math.round((base + k * step) * 1000) / 1000;
    if (v > 0 && v >= lo - 1e-9 && v <= hi + 1e-9) out.push(v);
  }
  return out;
}
function demandGrid(c) {
  const stepA = c.demand_a >= 40 ? 5 : c.demand_a >= 10 ? 1 : 0.5;
  const stepB = c.demand_b >= 3 ? 0.5 : c.demand_b >= 1 ? 0.25 : 0.05;
  return { a: gridAround(c.demand_a, c.demand_a_change, stepA), b: gridAround(c.demand_b, c.demand_b_change, stepB) };
}

/** Best whole-number quantity for one demand curve, at the highest price that sells it (or sitting out). */
export function bestMonopoly(c, info) {
  const { demand_a: a, demand_b: b } = info;
  const out = sitOutProfit(c);
  let best = { participate: false, price: null, quantity: 0, profit: out };
  const top = Math.min(c.max_quantity, Math.floor(a + 1e-9));
  for (let q = 1; q <= top; q++) {
    const price = Math.min(c.max_price, Math.floor(((a - q) / b) * 100 + 1e-6) / 100); // rounded down to the cent, so all q sell
    if (!(price > 0)) break;
    const profit = round2(round2(q * price) - round2(round2(variableCost(q, c)) + c.fixed_cost));
    if (profit > best.profit + 1e-9) best = { participate: true, price, quantity: q, profit };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Perfect competition: the market price moves between rounds

/** Best whole-number quantity at a given market price, sitting out aside. */
function bestProducing(c, P) {
  let best = null;
  for (let q = 1; q <= c.max_quantity; q++) {
    const profit = round2(round2(q * P) - round2(round2(variableCost(q, c)) + c.fixed_cost));
    if (!best || profit > best.profit + 1e-9) best = { participate: true, price: P, quantity: q, profit };
  }
  return best;
}
export function bestCompetitive(c, info) {
  const out = sitOutProfit(c);
  const b = bestProducing(c, info.market_price);
  return b && b.profit > out + 1e-9 ? b : { participate: false, price: null, quantity: 0, profit: out };
}

/** Which market prices this assignment can use, sorted by what they teach. Near-ties are left out: they teach nothing. */
function priceGrid(c) {
  const step = c.price_step > 0 ? c.price_step : 0.5;
  const base = c.market_price > 0 ? c.market_price
    : (c.demand_a + c.mc_intercept / c.mc_slope) / (c.demand_b + 1 / c.mc_slope);
  const center = round2(Math.round(base / step) * step);
  const avoidable = c.fixed_cost * c.avoidable_share;
  const gap = Math.max(1, 0.1 * avoidable);
  const out = sitOutProfit(c);
  const all = [];
  const top = Math.min(c.max_price, center + c.price_range + 1e-9);
  for (let k = 1; k <= 2000; k++) {
    const P = round2(k * step);
    if (P > top) break;
    const profit = bestProducing(c, P).profit;
    all.push({ P, profit, produce: profit - out >= gap, close: out - profit >= gap });
  }
  const inRange = all.filter((x) => x.produce && x.P >= center - c.price_range - 1e-9);
  return {
    normal: (inRange.length ? inRange : all.filter((x) => x.produce).slice(-1)).map((x) => x.P),
    // Below the shutdown price: the two closest such prices, so the right answer is not obvious.
    close: all.filter((x) => x.close).slice(-2).map((x) => x.P),
    // Worth producing even though profit is negative.
    loss: all.filter((x) => x.produce && x.profit < 0).slice(-2).map((x) => x.P),
  };
}

// ---------------------------------------------------------------------------
// The sequence for one attempt

function drawMonopoly(c, seed) {
  const grid = demandGrid(c);
  const curves = grid.a.flatMap((a) => grid.b.map((b) => ({ demand_a: a, demand_b: b })));
  const value = new Map(curves.map((x) => [x, bestMonopoly(c, x)]));
  const avg = curves.reduce((s, x) => s + value.get(x).profit, 0) / curves.length;
  const rng = makeRng(seed);
  const total = (seq) => seq.reduce((s, x) => s + value.get(x).profit, 0);
  let best = null;
  for (let tries = 0; tries < 200; tries++) {
    const seq = [];
    for (let r = 0; r < c.rounds; r++) {
      let x = pick(rng, curves);
      for (let k = 0; k < 20 && curves.length > 1 && x === seq[r - 1]; k++) x = pick(rng, curves);
      seq.push(x);
    }
    if (!best || total(seq) > total(best)) best = seq;
    if (avg > 0 && total(seq) >= 0.25 * avg * c.rounds) { best = seq; break; }
  }
  const mk = (x) => ({ info: { ...x, ...costsOf(c) }, best: value.get(x) });
  return { rounds: best.map(mk), practice: mk(pick(rng, curves)), best_total: round2(total(best)) };
}

function drawCompetitive(c, seed) {
  const grid = priceGrid(c);
  const rng = makeRng(seed);
  const R = c.rounds;
  const nClose = R >= 8 ? 2 : 1;
  const special = [];
  for (let k = 0; k < nClose; k++) special.push(pick(rng, grid.close));
  if (R >= 4 && grid.loss.length) special.push(pick(rng, grid.loss));
  // Low prices land anywhere except the first scored round.
  const at = Array.from({ length: R - 1 }, (_, i) => i + 1);
  for (let i = at.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [at[i], at[j]] = [at[j], at[i]]; }
  const seq = Array(R).fill(null);
  special.forEach((P, k) => { seq[at[k]] = P; });
  for (let r = 0; r < R; r++) {
    if (seq[r] !== null) continue;
    let P = pick(rng, grid.normal);
    for (let k = 0; k < 20 && grid.normal.length > 1 && P === seq[r - 1]; k++) P = pick(rng, grid.normal);
    seq[r] = P;
  }
  const mk = (P) => { const info = { market_price: P, ...costsOf(c) }; return { info, best: bestCompetitive(c, info) }; };
  const rounds = seq.map(mk);
  return { rounds, practice: mk(pick(rng, grid.normal)), best_total: round2(rounds.reduce((s, x) => s + x.best.profit, 0)) };
}

const costsOf = (c) => Object.fromEntries(COST_KEYS.map((k) => [k, c[k]]));

/** One scenario: the costs, every round's demand curve or market price, and the best answers. Never send it to a student. */
export function soloPlan(gameType, rawConfig, seed) {
  const base = soloConfig(gameType, rawConfig);
  if (hasPartners(gameType)) return partnerPlan(gameType, base, seed);
  const c = soloConfig(gameType, { ...base, ...scenarioCosts(gameType, base, seed) });
  if (hasRivals(gameType)) return rivalPlan(gameType, c, seed);
  return { costs: costsOf(c), ...(gameType === 'monopoly' ? drawMonopoly(c, seed) : drawCompetitive(c, seed)) };
}
/** With rivals, the best answers depend on how the game goes, so they are worked out round by round. */
function rivalPlan(gameType, c, seed) {
  const plan = { costs: costsOf(c), ...drawRivals(gameType, c, seed) };
  for (const r of [...plan.rounds, plan.practice]) Object.assign(r.info, costsOf(c));
  if (gameType === 'monopolistic') plan.reference = referencePlan(c, seed, plan);
  return plan;
}

/** Can these settings be graded? Returns null when they can, or a sentence saying what to change. */
export function soloProblem(gameType, rawConfig) {
  let c;
  try { c = soloConfig(gameType, rawConfig); } catch (e) { return e.message; }
  if (hasPartners(gameType)) return null; // graded by completion, so any settings will do
  const p = costsProblem(gameType, c);
  if (p || gameType !== 'monopolistic') return p;
  // Try two whole scenarios: the reference plan must earn clearly more than staying closed.
  return [7919, 15838].every((s) => worthPlaying(c, soloPlan(gameType, rawConfig, s))) ? null
    : 'With these settings even a good plan earns little more than staying closed, so it cannot be graded. Lower the fixed cost or the wage, or raise the number of buyers.';
}
const worthPlaying = (c, plan) => plan.reference.total - c.rounds * sitOutProfit(soloConfig('monopolistic', { ...c, ...plan.costs })) >= 0.25 * c.rounds * Math.max(4, c.fixed_cost);
function costsProblem(gameType, c) {
  if (!(c.mc_slope > 0)) return 'Marginal cost must rise with output. Set a wage above $0.';
  if (hasRivals(gameType)) {
    const b = benchmarks(gameType, c, rivalCount(gameType) + 1);
    if (!(b.nash_price < 0.8 * c.max_price)) return `Rivals would charge about $${b.nash_price.toFixed(2)}, too close to the highest allowed price. Raise the highest allowed price or the price sensitivity.`;
    // The hardest round: fewest buyers, who care most about price
    const hard = benchmarks(gameType, { ...c, buyers_per_firm: c.buyers_per_firm * (1 - c.buyers_change / 100), price_sensitivity: c.price_sensitivity * (1 + c.sensitivity_change / 100) }, rivalCount(gameType) + 1);
    if (!(hard.nash_profit - sitOutProfit(c) >= 0.5 * Math.max(4, c.fixed_cost))) return 'With these settings firms earn little more than they would by staying closed, so it cannot be graded. Lower the fixed cost or the wage, or raise the number of buyers.';
    return null;
  }
  if (gameType === 'monopoly') {
    for (let k = 1; k <= 10; k++) {
      if (!(drawMonopoly(c, k * 7919).best_total > 0)) {
        return 'With these settings even the best choices lose money over the whole game, so it cannot be graded. Lower the fixed cost or the wage, raise the demand intercept, or make demand change less between rounds.';
      }
    }
    return null;
  }
  const g = priceGrid(c);
  if (!g.normal.length) return 'With these settings it never pays to produce. Raise the market price or lower the costs.';
  if (!g.close.length) return 'These settings leave no market price low enough to make sitting out the best choice. Raise the share of fixed cost that is equipment and utilities, raise the cost of materials, or use a smaller price step.';
  return null;
}

// ---------------------------------------------------------------------------
// Playing

/** What the student sees when a round opens. No best answers, no later rounds. */
const publicInfo = (gameType, plan, roundNo, market) => ({ round_no: roundNo, practice: roundNo === 0, ...(roundNo === 0 ? plan.practice : plan.rounds[roundNo - 1]).info,
  ...(market ? publicMarket(gameType, plan, market) : {}) });

/** Start an attempt. Returns { state, round_no, info }. */
export function startSolo(gameType, rawConfig, seed, { practice = false } = {}) {
  const problem = soloProblem(gameType, rawConfig);
  if (problem) throw new Error(problem);
  if (hasPartners(gameType)) return startPartners(gameType, soloConfig(gameType, rawConfig), seed, practice);
  const plan = soloPlan(gameType, rawConfig, seed);
  if (!(gameType !== 'monopoly' || plan.best_total > 0)) throw new Error('These settings cannot be graded. Ask your instructor to check them.');
  const rivals = hasRivals(gameType);
  const state = { plan, engine: rivals ? openingMarket(plan) : freshEngine(), points: {}, profit: {} };
  const round_no = practice ? 0 : 1;
  return { state, round_no, info: publicInfo(gameType, plan, round_no, rivals ? state.engine : null) };
}
const freshEngine = () => ({ n_start: 1, cum: { [ME]: 0 }, rounds_played: { [ME]: 0 }, last: {} });

/** 0–100 for one round, by how close the profit is to the best available. */
export function roundPoints(gameType, c, best, profit) {
  const out = sitOutProfit(c);
  // In a price war the best may be barely better than closing. Then small mistakes should not cost everything.
  if (hasRivals(gameType) && best.participate) return clamp(100 - (100 * (best.profit - profit)) / Math.max(best.profit - out, 0.5 * c.fixed_cost, 1), 0, 100);
  if (best.participate) return clamp((100 * (profit - out)) / (best.profit - out), 0, 100);
  if (profit >= out - 1e-9) return 100;
  const avoidable = c.fixed_cost * c.avoidable_share;
  return avoidable > 0 ? clamp(100 - (100 * (out - profit)) / avoidable, 0, 100) : 0;
}

/** The assignment's score if it stopped now: rounds not played earn 0. */
export function soloScore(gameType, rawConfig, state) {
  if (hasPartners(gameType)) return partnerScore(state);
  const c = soloConfig(gameType, rawConfig);
  const played = Object.keys(state.points || {}).length;
  const profit = round2(Object.values(state.profit || {}).reduce((s, x) => s + x, 0));
  let score;
  if (c.grade_by === 'completion') score = (100 * played) / c.rounds;
  else if (gameType === 'monopoly') score = (100 * profit) / state.plan.best_total;
  else if (gameType === 'monopolistic') {
    // Branding pays off later, so the whole game is compared with the reference plan. Closing every round earns 0.
    const out = sitOutProfit(soloConfig(gameType, { ...c, ...state.plan.costs }));
    score = (100 * (profit - played * out)) / (state.plan.reference.total - c.rounds * out);
  }
  else score = Object.values(state.points).reduce((s, x) => s + x, 0) / c.rounds;
  return { score: round1(clamp(score, 0, 100)), profit, played, rounds: c.rounds };
}

/** Is this a decision we can play? Returns null, or { field, message } for the first thing to fix. info = the open round. */
export function decisionProblem(gameType, rawConfig, d, info) {
  const c = soloConfig(gameType, rawConfig);
  if (hasPartners(gameType)) return partnerProblem(gameType, c, info?.stage, d);
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { field: null, message: 'Enter your decision first.' };
  if (d.participate === false) return null;
  const isNum = (v) => v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));
  if (!isNum(d.price) || Number(d.price) <= 0) return { field: 'price', message: 'Enter a price above $0.' };
  if (Number(d.price) > c.max_price) return { field: 'price', message: `The highest price allowed is $${c.max_price}.` };
  if (gameType === 'monopolistic') {
    if (d.branding !== undefined && d.branding !== null && d.branding !== '' && (!isNum(d.branding) || Number(d.branding) < 0)) return { field: 'branding', message: 'Enter what to spend on branding, or 0.' };
    if (Number(d.branding) > c.max_branding) return { field: 'branding', message: `The most you can spend on branding is $${c.max_branding} a round.` };
  }
  if (gameType === 'oligopoly') return null;
  if (!isNum(d.quantity) || Number(d.quantity) < 0 || !Number.isInteger(Number(d.quantity))) return { field: 'quantity', message: 'Enter how many to make, as a whole number.' };
  if (Number(d.quantity) > c.max_quantity) return { field: 'quantity', message: `The most you can make is ${c.max_quantity}.` };
  return null;
}

/**
 * Play one round with the live game's engine.
 * Returns { state, result, review, finished, round_no, info, score } where `review` holds the best answer (keep it
 * on the server until the student may see it) and `result` is what the student sees right away.
 */
export function playSolo(gameType, rawConfig, seed, state0, roundNo, decision) {
  if (hasPartners(gameType)) return playPartners(gameType, soloConfig(gameType, rawConfig), seed, state0, roundNo, decision);
  const c = soloConfig(gameType, withCosts(rawConfig, state0.plan.costs));
  const problem = decisionProblem(gameType, rawConfig, decision);
  if (problem) throw new Error(problem.message);
  if (hasRivals(gameType)) return playWithRivals(gameType, rawConfig, c, seed, state0, roundNo, decision);
  const state = structuredClone(state0);
  const cur = roundNo === 0 ? state.plan.practice : state.plan.rounds[roundNo - 1];
  const cfg = { ...c, pace: 'live', rounds: 1e9, leaderboard: 'never' }; // this file counts the rounds
  const engine = state.engine;
  if (gameType === 'monopoly') {
    // The tiny extra keeps "exactly 35 buyers" from turning into 34 through decimal rounding.
    cfg.demand_a = cur.info.demand_a + 1e-9; cfg.demand_b = cur.info.demand_b;
  } else {
    cfg.market_price = cur.info.market_price;
  }
  const d = decision.participate === false ? { participate: false }
    : { participate: true, price: round2(Number(decision.price)), quantity: Number(decision.quantity) };
  const r = resolveStage({ gameType, config: cfg, state: engine, round_no: roundNo, stage: 'decide',
    teams: [{ id: ME, name: 'You' }], decisions: { [ME]: d } }, makeRng((Number(seed) + 104729 * (roundNo + 1)) >>> 0));
  const p = r.results[0].payload;
  const best = cur.best;
  const points = round1(roundPoints(gameType, c, best, p.profit));
  const last = roundNo >= c.rounds;
  if (roundNo === 0) state.engine = freshEngine(); // practice leaves no trace in the running total
  else { state.engine = r.state; state.points[roundNo] = points; state.profit[roundNo] = p.profit; }
  const result = { ...p, auto: false, ...(gameType === 'monopoly' ? { demand_a: cur.info.demand_a, demand_b: cur.info.demand_b } : { market_price: cur.info.market_price }) };
  if (roundNo === 0) delete result.cumulative;
  const next = last ? null : roundNo + 1;
  return {
    state, decision: d, result, review: { best, sit_out_profit: sitOutProfit(c), points },
    hint: hintFor(gameType, c, cur.info, p, best),
    finished: last, round_no: next, info: next === null ? null : publicInfo(gameType, state.plan, next),
    score: soloScore(gameType, rawConfig, state),
  };
}

function playWithRivals(gameType, rawConfig, c, seed, state0, roundNo, decision) {
  const state = structuredClone(state0), { plan } = state;
  const brand = gameType === 'monopolistic';
  const seen = publicInfo(gameType, plan, roundNo, state.engine); // what the student saw when deciding
  const d = decision.participate === false ? { participate: false }
    : { participate: true, price: round2(Number(decision.price)), ...(brand ? { quantity: Number(decision.quantity), branding: round2(Number(decision.branding) || 0) } : {}) };
  const p = playMarket(gameType, c, seed, plan, state.engine, roundNo, d);
  const spend = d.branding || 0, myBrand = brand ? brandAfter(c, seen.my_brand, d.participate ? spend : 0) : 0;
  const best = bestAgainst(gameType, p.config, seen, p.rivals, myBrand, d.participate ? spend : 0);
  const points = brand ? null : round1(roundPoints(gameType, c, best, p.result.profit));
  const last = roundNo >= c.rounds;
  if (roundNo === 0) state.engine = openingMarket(plan); // practice leaves no trace
  else { state.engine = p.market; state.points[roundNo] = brand ? 0 : points; state.profit[roundNo] = p.result.profit; }
  const result = { ...p.result, auto: false, buyers: seen.buyers, rivals: p.rivals.map(({ name, price }) => ({ name, price })) };
  if (roundNo === 0) delete result.cumulative;
  const review = { best, sit_out_profit: sitOutProfit(c), points, why: whyWithRivals(gameType, p.config, seen, p, best, myBrand, spend) };
  if (brand) { if (roundNo) review.reference = plan.reference.rounds[roundNo - 1]; } else {
    const b = benchmarks('oligopoly', p.config, plan.rivals.length + 1);
    Object.assign(review, { nash_price: b.nash_price, joint_price: b.joint_price });
  }
  const next = last ? null : roundNo + 1;
  return { state, decision: d, result, review, hint: hintFor(gameType, c, seen, p.result, best), finished: last, round_no: next,
    info: next === null ? null : publicInfo(gameType, plan, next, state.engine), score: soloScore(gameType, rawConfig, state) };
}

/** The best choice against what the rivals really charged, in words and this round's numbers. */
function whyWithRivals(gameType, c, info, p, best, myBrand, spend) {
  const units = c.product_plural || 'units';
  const prices = p.rivals.filter((r) => r.price !== null).map((r) => r.price);
  const avg = prices.reduce((s, x) => s + x, 0) / Math.max(1, prices.length);
  const lead = `Your rivals charged ${usd(avg)} on average.`;
  if (!best.participate) return `${lead} No price would have covered your avoidable costs, so staying closed (${usd(sitOutProfit(c))}) was best.`;
  const look = outlook(gameType, c, info.buyers, p.rivals, myBrand);
  const at = (price) => { const q = look.customers(price); return { q, profit: round2(q * price - variableCost(q, c) - c.fixed_cost - spend) }; };
  const lo = at(round2(best.price - 1)), hi = at(round2(best.price + 1));
  return `${lead}${gameType === 'monopolistic' ? ' With the brand strength you had,' : ''} ${gameType === 'monopolistic' ? 'the' : 'The'} best was ${usd(best.price)}, selling ${best.quantity} ${units} for a profit of ${usd(best.profit)}. Charging $1 less would have sold ${lo.q}, for ${usd(lo.profit)}. Charging $1 more would have sold ${hi.q}, for ${usd(hi.profit)}.`;
}

// ---------------------------------------------------------------------------
// Feedback in words

const usd = (v) => `${v < 0 ? '−' : ''}$${Math.abs(v).toFixed(2)}`;

/** What the student could have done better, in a sentence. */
export function hintFor(gameType, c, info, p, best) {
  const units = c.product_plural || 'units';
  if (p.profit >= best.profit - 0.005) return 'This was the best choice you could make this round.';
  if (!p.participated) return best.participate ? 'Opening would have cost you less than staying closed, or earned you more. Compare the best profit you can make with the rent you pay when closed.' : '';
  if (!best.participate) return 'You lost more by opening than the rent you would have paid by staying closed. Check whether any output earns back your avoidable costs.';
  if (gameType === 'competitive') {
    if (p.price > info.market_price + 0.005) return 'You priced above the market price, so most buyers went elsewhere.';
    if (p.price < info.market_price - 0.005) return 'You priced below the market price. You would have sold everything at the market price too.';
    return p.produced < best.quantity ? `One more of your ${units} would have cost less to make than it sells for. Compare marginal cost with the price.`
      : `Your last ${units} cost more to make than they sold for. Compare marginal cost with the price.`;
  }
  if (hasRivals(gameType)) {
    if (gameType === 'monopolistic') {
      const missed = (p.demand ?? p.sold) - p.sold;
      if (p.unsold > 0.1 * p.produced) return `You made ${p.unsold} more ${units} than customers wanted. Unsold ${units} still cost you.`;
      if (missed > 0.1 * (p.demand || 1)) return `You ran out: ${missed} more customers wanted your ${units}.`;
    }
    if (Math.abs(p.price - best.price) < 0.255) return 'Your price was close to the best one.';
    return p.price > best.price ? `Your price was too high. A lower one would have won enough extra customers to pay for itself.`
      : `Your price was too low. You sold more, but earned less on each ${c.product || 'unit'}, and the last ones cost more to make.`;
  }
  if (p.unsold > 0) return `You made more than buyers wanted at your price. Unsold ${units} still cost you.`;
  const canCharge = (info.demand_a - p.sold) / info.demand_b;
  if (canCharge - p.price >= 0.05) return `Buyers would have paid a higher price for the ${p.sold} ${units} you made.`;
  return p.produced < best.quantity ? `A slightly lower price would have sold more ${units}, and each one would have added more to revenue than to cost.`
    : `Your last ${units} added less to revenue than they cost to make. Try a higher price and fewer ${units}.`;
}

/** Why the best choice is best, with this round's numbers. For after the attempt. */
export function explainBest(gameType, rawConfig, info, best) {
  const c = soloConfig(gameType, withCosts(rawConfig, info));
  const units = c.product_plural || 'units';
  const out = sitOutProfit(c);
  if (!best.participate) {
    const q = bestProducing(c, info.market_price ?? c.max_price);
    return gameType === 'competitive'
      ? `At a price of ${usd(info.market_price)}, the best you could do by opening is ${usd(q.profit)} (making ${q.quantity}). Staying closed costs only the rent, ${usd(out)}, so sitting out is best.`
      : `No price covers your avoidable costs with this demand, so staying closed (${usd(out)}) is best.`;
  }
  const mc = c.mc_intercept + c.mc_slope * best.quantity;
  if (gameType === 'competitive') {
    return `Keep adding ${units} while the next one costs less than the ${usd(info.market_price)} it sells for. At ${best.quantity}, marginal cost is ${usd(mc)}. ${best.profit < 0 ? `You still lose money (${usd(best.profit)}), but less than the ${usd(-out)} of rent you would pay by closing.` : `Profit is ${usd(best.profit)}.`}`;
  }
  // What the next unit would really add, at the highest whole-cent price that sells each quantity.
  const priceFor = (q) => Math.max(0, Math.min(c.max_price, Math.floor(((info.demand_a - q) / info.demand_b) * 100 + 1e-6) / 100));
  const q = best.quantity;
  const addsRevenue = (q + 1) * priceFor(q + 1) - q * best.price;
  const addsCost = variableCost(q + 1, c) - variableCost(q, c);
  return `The highest price that sells ${q} ${units} is ${usd(best.price)}. To sell one more, you would have to lower the price for all of them. That adds only ${usd(addsRevenue)} to revenue (marginal revenue) but ${usd(addsCost)} to cost (marginal cost), so stop at ${q}.`;
}
