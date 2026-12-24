// Computer players: how simulated opponents decide. Pure functions with no browser code and no shared state, so
// demo mode (in the browser) and assignment mode (on the server) use the same players.
// Everything random goes through `rng`, so a saved seed replays the same opponents.
import { costsModel } from './engine.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;
const between = (rng, a, b) => a + rng() * (b - a);
export const pickOne = (rng, arr) => arr[Math.floor(rng() * arr.length)];

/** How many computer players join one person, by game. */
export const BOT_COUNT = { competitive: 11, monopolistic: 9, oligopoly: 5, monopoly: 0, pd_live: 3, public_goods: 3, ultimatum: 3, commons: 5, costs: 7 };

/** A computer player's fixed character for one game. The object may gain memory as it plays; keep it with the game. */
export function botProfile(type, i, rng = Math.random) {
  if (type === 'public_goods') return { kind: i === 0 ? 'free-rider' : 'conditional', start: between(rng, 8, 16) };
  if (type === 'ultimatum') return { offers: pickOne(rng, [[4, 5], [3, 4, 5], [5], [2, 3, 4]]), threshold: pickOne(rng, [2, 3, 3, 4]) };
  if (type === 'monopolistic') return { brand: pickOne(rng, [0, 0, 15, 30, 50]), bias: between(rng, -0.15, 0.15) };
  if (type === 'commons') return { kind: ['copycat', 'greedy', 'steady', 'greedy', 'steady'][i % 5] };
  if (type === 'costs') return { kind: ['right', 'counts_rent', 'forgets_opening', 'no_fee', 'max', 'mc_only', 'right'][i % 7] };
  return { bias: between(rng, -0.12, 0.12) };
}

/** The catch per person that keeps a lake at its best level. */
export function fairShare(info, config) {
  if (!info.capacity) return 0;
  return Math.max(0, Math.floor((info.stock - info.capacity / config.growth) / info.group_size));
}

/** What a prisoner's dilemma strategy does next. history: [{ you, them }] as this player sees it. */
export function pdMove(strat, history, rng) {
  const them = history.map((x) => x.them), last = them[them.length - 1];
  switch (strat) {
    case 'tft': return history.length ? last : 'C';
    case 'grim': return them.includes('D') ? 'D' : 'C';
    case 'random': return rng() < 0.5 ? 'C' : 'D';
    case 'allc': return 'C';
    case 'alld': return 'D';
    case 'tf2t': return them.length >= 2 && them.slice(-2).every((m) => m === 'D') ? 'D' : 'C';
    default: return !history.length || history[history.length - 1].you === last ? 'C' : 'D'; // pavlov: win-stay, lose-shift
  }
}

/** Oligopoly and monopolistic competition: near its own last price and the market's, with a small random drift. */
export function rivalMove({ type: t, config: c, bench, bot, last: mine, lastPublic }, rng) {
  const ref = mine?.price != null ? 0.5 * mine.price + 0.5 * (lastPublic?.market_price ?? mine.price) : bench.nash_price * (1 + bot.bias + between(rng, -0.2, 0.25));
  const drift = mine && mine.profit < 0 ? -0.5 : between(rng, -0.4, 0.4);
  const price = r2(clamp(ref + drift, c.mc_intercept, c.max_price));
  if (t === 'oligopoly') return { participate: true, price };
  const q = Math.round((mine?.demand ?? bench.nash_quantity) * between(rng, 0.95, 1.15));
  return { participate: true, price, quantity: q, branding: bot.brand };
}

/** Tragedy of the commons: catch, extract or wait. bot.promise is what it said in the demo's chat. */
export function commonsMove({ config: c, bot, info = {}, stage, round_no, last: mine }, rng) {
  if (stage === 'chat') return { ready: true };
  const promise = bot.promise?.round === round_no ? bot.promise.value : null;
  if (info.variant === 'simple') {
    const burned = mine && mine.extractors > 0 && mine.choice === 'wait';
    if (bot.kind === 'greedy') return { choice: rng() < (promise ? 0.5 : 0.7) ? 'extract' : 'wait' };
    if (promise === 'wait' && !burned) return { choice: 'wait' };
    return { choice: burned && rng() < 0.6 ? 'extract' : rng() < 0.2 ? 'extract' : 'wait' };
  }
  const share = fairShare(info, c);
  let want;
  if (bot.kind === 'greedy') want = (promise ?? share) + Math.round(between(rng, 4, 8));
  else if (bot.kind === 'copycat') {
    const avg = mine && !mine.empty_lake && mine.others.length ? mine.others.reduce((s2, o) => s2 + o.catch, 0) / mine.others.length : share;
    want = promise ?? Math.round(avg);
  } else want = promise ?? share + Math.round(between(rng, -1, 1));
  return { catch: clamp(Math.round(want), 0, c.max_catch) };
}

// Costs game: computer teams make the classic mistakes (or none).
function costsBot(kind, config) {
  const m = costsModel(config);
  const pick = (p, f) => { let b = 0; for (let w = 1; w <= m.maxWorkers; w++) if (f(w, p) > f(b, p) + 1e-9) b = w; return b; };
  const sch = {};
  for (const p of m.c.price_list) {
    let w;
    if (kind === 'counts_rent') { w = m.best(p); if (m.profit(w, p) < 0) w = 0; }
    else if (kind === 'forgets_opening') w = pick(p, (k, P) => (k ? P * m.keep * m.rows[k].q - m.rows[k].tc + m.opening : -m.fixed));
    else if (kind === 'no_fee') w = pick(p, (k, P) => (k ? P * m.rows[k].q - m.rows[k].tc : -m.fixed) + (k ? 0.01 * k : 0));
    else if (kind === 'max') w = m.maxWorkers;
    else if (kind === 'mc_only') w = Math.max(1, m.rows.filter((r) => r.workers > 1 && r.mc <= p * m.keep).length + 1);
    else w = m.best(p);
    sch[String(p)] = w;
  }
  return { schedule: sch };
}

/**
 * One computer player's decision for the open stage.
 * ctx: { type, config, bench, bot, info, stage, round_no, last, lastPublic }
 *   bench = benchmarks() for this market, bot = its botProfile, info = its assignment for this round,
 *   last = its own latest result payload, lastPublic = the latest public round payload.
 */
export function botDecide(ctx, rng = Math.random) {
  const { type: t, config: c, bench, bot, info = {}, stage, round_no, last: mine, lastPublic } = ctx;
  const U = (a, b) => between(rng, a, b);
  if (t === 'costs') return costsBot(bot.kind, c);
  if (t === 'competitive') {
    // Price takers: price at (or a touch below) the market price, produce roughly where marginal cost = price.
    const P = info.market_price ?? bench.price;
    const price = r2(clamp(P * (1 + U(-0.04, 0.01)), c.mc_intercept, c.max_price));
    const q = Math.max(0, Math.round(((P - c.mc_intercept) / c.mc_slope) * U(0.8, 1.2)));
    return { participate: true, price, quantity: q };
  }
  if (t === 'oligopoly' || t === 'monopolistic') return rivalMove(ctx, rng);
  if (t === 'pd_live') {
    if (!bot.byMatch || bot.byMatch.match !== info.match) bot.byMatch = { match: info.match, strat: pickOne(rng, ['tft', 'tft', 'grim', 'random', 'allc', 'alld', 'pavlov', 'tf2t']) };
    return { move: pdMove(bot.byMatch.strat, info.history || [], rng) };
  }
  if (t === 'public_goods') {
    if (stage === 'punish') {
      if (bot.kind === 'free-rider') return { points: {} };
      const pts = {};
      for (const o of info.others || []) if (o.contribution <= 4) pts[o.label] = 2;
      return { points: pts };
    }
    if (bot.kind === 'free-rider') return { contribution: Math.round(U(0, 4)) };
    if (!mine) return { contribution: Math.round(bot.start) };
    const others = mine.others.map((o) => o.contribution);
    const avg = others.reduce((s, x) => s + x, 0) / Math.max(1, others.length);
    const punished = mine.points_received > 0 ? 3 : 0;
    return { contribution: Math.round(clamp(0.5 * mine.contribution + 0.5 * avg - U(0, 2) + punished, 0, c.endowment)) };
  }
  if (t === 'commons') return commonsMove(ctx, rng);
  if (t === 'ultimatum') {
    if (stage === 'offer') return { offer: Math.min(c.pie, Math.round(pickOne(rng, bot.offers) * c.pie / 10)) };
    return { accept: (info.offer ?? 0) >= Math.round(bot.threshold * c.pie / 10) };
  }
  return {};
}
