// Strategy games as assignments: one student with computer partners, in the repeated prisoner's dilemma, the public goods
// game and the tragedy of the commons. The live game's engine works out every round; this file casts the partners, moves
// for them and keeps count. Pure functions only, and everything random comes from the attempt's seed.
//
// One step = one decision. A public goods round with deductions takes two steps. Step 0 is the unscored practice.
// The plan (who the partners are and how long each match lasts) stays on the server until the attempt is over.
import { startGame, resolveStage, makeRng, PARTNER_GAMES } from './engine.js';
import { commonsMove, pdMove } from './bots.js';

const ME = 'me';
const round2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const between = (rng, a, b) => a + rng() * (b - a);
const sum = (list) => list.reduce((s, x) => s + x, 0);
const stepRng = (seed, step) => makeRng((Number(seed) + 104729 * (step + 1)) >>> 0);

export const hasPartners = (gameType) => PARTNER_GAMES.includes(gameType);
const fishing = (t, c) => t === 'commons' && c.variant !== 'simple';
/** Games made of matches with a hidden length: a new partner, or a new lake. */
const hasMatches = (t, c) => t === 'pd_live' || fishing(t, c);
const teamsFor = (t, c) => [{ id: ME, name: 'You' }, ...Array.from({ length: t === 'pd_live' ? 1 : c.group_size - 1 }, (_, i) => ({ id: `p${i + 1}`, name: `Computer ${i + 1}` }))];

// ---------------------------------------------------------------------------
// The cast

const PD = ['grim', 'allc', 'pavlov', 'tf2t', 'random'];
const PG = ['enforcer', 'free_rider', 'matcher'];
const LAKE = [['copycat', 'steady'], ['copycat', 'greedy'], ['greedy', 'steady'], ['copycat', 'copycat']];

/** Who the partners are, and how long each match lasts. Never send it to a student during an attempt. */
export function partnerPlan(gameType, c, seed) {
  const rng = makeRng((seed ^ 0x3c6ef372) >>> 0);
  const mix = (list) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const many = (list, n) => Array.from({ length: n }, (_, i) => list[i % list.length]);
  const length = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  if (gameType === 'pd_live') {
    // Everybody meets a copycat and a defector; the others come by chance, and none comes twice before all have come once.
    const cast = mix(many(['tft', 'alld', ...mix(PD)], c.matches));
    return { cast, lengths: cast.map(() => length(c.min_rounds, c.max_rounds)) };
  }
  if (gameType === 'public_goods') {
    return { cast: many(PG, c.group_size - 1).map((kind) => ({ kind, start: Math.round(c.endowment * between(rng, 0.5, 0.7)) })) };
  }
  if (!fishing(gameType, c)) return { cast: many(mix(['copycat', 'greedy', 'steady']), c.group_size - 1) };
  const groups = mix(LAKE);
  return { cast: Array.from({ length: c.matches }, (_, m) => many(groups[m % groups.length], c.group_size - 1)),
    lengths: Array.from({ length: c.matches }, () => length(c.min_seasons, c.max_seasons)) };
}

/** The live engine's settings for this student's game. The next match gets the length the plan gives it. */
function engineConfig(t, c, plan, practice, match = 0) {
  const n = practice ? 1 : plan.lengths?.[Math.min(match, plan.lengths.length - 1)];
  return { ...c, pace: 'live', leaderboard: 'never',
    ...(t === 'pd_live' ? { min_rounds: n, max_rounds: n } : fishing(t, c) ? { min_seasons: n, max_seasons: n } : {}),
    ...(practice ? (hasMatches(t, c) ? { matches: 1 } : t === 'public_goods' ? { rounds_no_punish: 1, rounds_punish: 0 } : { rounds: 1 }) : {}) };
}

function totalUnits(t, c, plan) {
  if (hasMatches(t, c)) return sum(plan.lengths);
  return t === 'public_goods' ? c.rounds_no_punish + 2 * c.rounds_punish : c.rounds;
}

function begin(t, c, seed, plan, practice) {
  // Practice has a seed of its own, so it says nothing about the real game
  const g = startGame(t, engineConfig(t, c, plan, practice), teamsFor(t, c), stepRng(seed, practice ? 500 : 501));
  return { engine: g.state, open: { round_no: g.open.round_no, stage: g.open.stage, required: g.open.required, assignments: g.open.assignments }, last: {} };
}

/** What the student sees when a step opens: the same as in a live game, never the plan. */
function publicInfo(open, practice) {
  return { ...open.assignments.find((a) => a.team_id === ME).info, stage: open.stage, practice, round_no: practice ? 0 : open.round_no };
}

/** Start an attempt. Returns { state, round_no, info }. */
export function startPartners(gameType, c, seed, practice) {
  const plan = partnerPlan(gameType, c, seed);
  const state = { plan, ...begin(gameType, c, seed, plan, practice), done: { units: 0, total: totalUnits(gameType, c, plan), played: 0, earned: 0 } };
  return { state, round_no: practice ? 0 : 1, info: publicInfo(state.open, practice) };
}

/** Graded by completion: finishing earns 100, stopping earns the share of the game that was played. */
export const partnerScore = ({ done }) => ({ score: Math.round((1000 * done.units) / done.total) / 10, profit: round2(done.earned), played: done.played, rounds: null });

/** Is this a decision we can play? Returns null, or { field, message }. */
export function partnerProblem(gameType, c, stage, d) {
  const isWhole = (v) => v !== null && v !== '' && typeof v !== 'boolean' && Number.isInteger(Number(v)) && Number(v) >= 0;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { field: null, message: 'Make your choice first.' };
  if (gameType === 'pd_live') return ['C', 'D'].includes(d.move) ? null : { field: 'move', message: 'Choose Cooperate or Defect.' };
  if (gameType === 'commons' && c.variant === 'simple') return ['wait', 'extract'].includes(d.choice) ? null : { field: 'choice', message: 'Choose Wait or Extract.' };
  if (gameType === 'commons') return isWhole(d.catch) && Number(d.catch) <= c.max_catch ? null : { field: 'catch', message: `Enter a whole number of fish from 0 to ${c.max_catch}.` };
  if (stage !== 'punish') return isWhole(d.contribution) && Number(d.contribution) <= c.endowment ? null : { field: 'contribution', message: `Enter a whole number of tokens from 0 to ${c.endowment}.` };
  if (!d.points || typeof d.points !== 'object' || Array.isArray(d.points)) return { field: null, message: 'Enter your deduction points, or 0 for everyone.' };
  const bad = Object.entries(d.points).find(([, v]) => !isWhole(v));
  if (bad) return { field: `p_${bad[0]}`, message: 'Enter a whole number of points, or 0.' };
  return sum(Object.values(d.points).map(Number)) <= c.max_punish_points ? null : { field: null, message: `You can use at most ${c.max_punish_points} points in a round.` };
}
function cleanDecision(gameType, c, stage, d) {
  if (gameType === 'pd_live') return { move: d.move };
  if (gameType === 'commons') return c.variant === 'simple' ? { choice: d.choice } : { catch: Number(d.catch) };
  return stage === 'punish' ? { points: Object.fromEntries(Object.entries(d.points).map(([k, v]) => [k, Number(v)]).filter(([, v]) => v > 0)) } : { contribution: Number(d.contribution) };
}

// ---------------------------------------------------------------------------
// How the partners move

/**
 * Public goods. Matchers put in about what the others did last round, so a free rider drags the group down; once
 * deductions are possible they put in a little more. The enforcer also takes tokens from low contributors, and the free
 * rider only gives when that has cost it something. This is the pattern experiments with people find.
 */
function pgMove(bot, stage, info, last, c, rng) {
  const unit = c.endowment / 20;
  if (stage === 'punish') {
    const points = {}, avg = info.group_total / info.group_size;
    for (const o of info.others) {
      const short = (avg - o.contribution) / unit;
      const p = bot.kind === 'enforcer' ? clamp(Math.round(short / 3), 0, 4) : bot.kind === 'matcher' && short > 8 ? 1 : 0;
      if (p) points[o.label] = p;
    }
    return { points };
  }
  if (bot.kind === 'free_rider') {
    if (!last) return { contribution: Math.round(between(rng, 0, 3) * unit) };
    return { contribution: Math.round(clamp(last.points_received ? last.contribution + 2 * unit * last.points_received : last.contribution - unit * between(rng, 0, 1), 0, c.endowment)) };
  }
  if (!last) return { contribution: bot.start };
  const others = sum(last.others.map((o) => o.contribution)) / last.others.length;
  return { contribution: Math.round(clamp(0.4 * last.contribution + 0.6 * others + unit * between(rng, -1, 1) + (info.phase === 2 ? 2 * unit : 0), 0, c.endowment)) };
}

function castOf(t, c, plan, practice, match) {
  if (t === 'pd_live') return [practice ? 'random' : plan.cast[match - 1]];
  return fishing(t, c) ? plan.cast[match - 1] : plan.cast;
}

/** Prisoner's dilemma: what three simple plans would have earned against this partner, over the same rounds. */
function replay(c, strat, seed, firstStep, rounds) {
  const pay = { CC: c.payoff_R, CD: c.payoff_S, DC: c.payoff_T, DD: c.payoff_P };
  const run = (mine) => {
    const seen = []; let total = 0; // seen = the partner's view
    for (let k = 0; k < rounds; k++) {
      const them = pdMove(strat, seen, stepRng(seed, firstStep + k)), me = mine(seen);
      total += pay[me + them];
      seen.push({ you: them, them: me });
    }
    return round2(total);
  };
  return { always_c: run(() => 'C'), always_d: run(() => 'D'), copy: run((seen) => (seen.length ? seen[seen.length - 1].you : 'C')) };
}

/** Play one step. Returns the same as playSolo in solo.js. */
export function playPartners(gameType, c, seed, state0, step, decision) {
  const t = gameType, practice = step === 0;
  const state = structuredClone(state0), { plan, open } = state;
  const problem = partnerProblem(t, c, open.stage, decision);
  if (problem) throw new Error(problem.message);
  const d = cleanDecision(t, c, open.stage, decision);
  const rng = stepRng(seed, step), match = state.engine.match || 1;
  const cast = castOf(t, c, plan, practice, match);
  const infoOf = (id) => open.assignments.find((a) => a.team_id === id).info;
  const decisions = { [ME]: d };
  open.required.filter((id) => id !== ME).forEach((id) => {
    const bot = cast[Number(id.slice(1)) - 1], info = infoOf(id), last = state.last[id];
    decisions[id] = t === 'pd_live' ? { move: pdMove(bot, info.history, rng) }
      : t === 'public_goods' ? pgMove(bot, open.stage, info, last, c, rng)
      : commonsMove({ config: c, bot: { kind: bot }, info, stage: open.stage, round_no: open.round_no, last }, rng);
  });
  const r = resolveStage({ gameType: t, config: engineConfig(t, c, plan, practice, match), state: state.engine, round_no: open.round_no, stage: open.stage, teams: teamsFor(t, c), decisions }, rng);
  const mine = r.results.find((x) => x.team_id === ME)?.payload;
  const over = !!r.round_public[0]?.payload.match_over;

  let result;
  if (mine) {
    result = { ...mine, auto: false, ...(over && !practice ? { match_over: true, match_length: match_rounds(mine) } : {}) };
    if (practice) delete result.cumulative;
  } else {
    // Public goods, before the deductions: what everyone put in
    const { your_contribution: contribution, group_total, group_size, label, base_earnings, others } = r.open.assignments.find((a) => a.team_id === ME).info;
    result = { before_deductions: true, contribution, group_total, group_size, label, base_earnings, others, kept: c.endowment - contribution, punishment_round: true };
  }
  const review = t === 'pd_live' ? { cast: practice ? null : cast[0], plans: practice ? null : replay(c, cast[0], seed, step - mine.round_in_match + 1, mine.round_in_match) }
    : { cast: cast.map((k, i) => ({ label: state.engine.labels[`p${i + 1}`], kind: k.kind || k })), ...(plan.lengths && !practice ? { length: plan.lengths[match - 1] } : {}) };

  const finished = !practice && !!r.finished;
  if (practice) Object.assign(state, begin(t, c, seed, plan, false));
  else {
    const done = state.done;
    if (mine) { done.played += 1; done.earned = round2(done.earned + Number(mine.earnings ?? mine.points)); }
    // A lake emptied early ends its fishing game: that counts as playing it to the end.
    done.units = hasMatches(t, c) ? sum(plan.lengths.slice(0, match - 1)) + (over ? plan.lengths[match - 1] : match_rounds(mine)) : step;
    state.engine = r.state;
    state.last = over ? {} : { ...state.last, ...Object.fromEntries(r.results.map((x) => [x.team_id, x.payload])) };
    state.open = finished ? null : { round_no: r.open.round_no, stage: r.open.stage, required: r.open.required, assignments: r.open.assignments };
  }
  return { state, decision: d, result, review, hint: '', finished, round_no: finished ? null : step + 1,
    info: finished ? null : publicInfo(state.open, false), score: partnerScore(state) };
}
const match_rounds = (r) => r.round_in_match ?? r.season;
