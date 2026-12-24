// Assignment mode: sequences, scoring and computer players (pure logic, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeRng, DEFAULTS, normalizeConfig, startGame, resolveStage, benchmarks, isSelfPaced, isSolo, attemptLimit, SELF_PACED_GAMES, SOLO_GAMES } from '../site/lib/engine.js';
import { roundTable, GAME_INFO, quizFor, quizTable, STORIES, customersAt, equationNote } from '../site/lib/games.js';
import { attemptSeed, soloConfig, soloPlan, soloProblem, startSolo, playSolo, soloScore, decisionProblem, bestMonopoly, sitOutProfit, explainBest, scenarioSeeds, withCosts } from '../site/lib/solo.js';
import { BOT_COUNT, botProfile, botDecide } from '../site/lib/bots.js';

/** Plays a whole attempt; choose(info, best, roundNo) → decision */
function playAll(type, cfg, seed, choose, opts = {}) {
  let { state, round_no, info } = startSolo(type, cfg, seed, opts);
  const plan = soloPlan(type, cfg, seed);
  const log = [];
  while (round_no !== null) {
    const best = (round_no === 0 ? plan.practice : plan.rounds[round_no - 1]).best;
    const r = playSolo(type, cfg, seed, state, round_no, choose(info, best, round_no));
    log.push({ ...r, round_no, info });
    state = r.state; round_no = r.round_no; info = r.info;
  }
  return { state, log, score: soloScore(type, cfg, state) };
}
const useBest = (_i, best) => (best.participate ? { price: best.price, quantity: best.quantity } : { participate: false });
const sitOut = () => ({ participate: false });
const RIVALS = ['oligopoly', 'monopolistic'];
const PLAIN = ['monopoly', 'competitive']; // no rivals: every round's best answer is known before it starts
const seeds = scenarioSeeds('monopoly', { scenarios: 40 }, 12345);

test('shared files are identical on the website and the server', () => {
  for (const f of ['engine.js', 'bots.js', 'solo.js', 'rivals.js', 'partners.js']) {
    assert.equal(readFileSync(new URL(`../site/lib/${f}`, import.meta.url), 'utf8'), readFileSync(new URL(`../supabase/functions/_shared/${f}`, import.meta.url), 'utf8'), f);
  }
});

test('one definition of self-paced games; live stays the default everywhere', () => {
  for (const t of SELF_PACED_GAMES) {
    assert.equal(normalizeConfig(t, {}).pace, 'live', t);
    assert.equal(isSelfPaced(t, normalizeConfig(t, {})), false);
    assert.equal(isSelfPaced(t, normalizeConfig(t, { pace: 'self' })), true);
    assert.equal(normalizeConfig(t, { pace: 'self', team_mode: 'teams' }).team_mode, 'individual');
  }
  assert.equal(isSelfPaced('no_such_game', { pace: 'self' }), false);
  assert.equal(isSolo('costs', { pace: 'self' }), false);
  assert.ok(SOLO_GAMES.every((t) => SELF_PACED_GAMES.includes(t)));
  assert.equal(attemptLimit({ attempts: 'one' }), 1);
  assert.equal(attemptLimit({ attempts: 'set', attempts_n: 4 }), 4);
  assert.equal(attemptLimit({ attempts: 'unlimited' }), null);
  const c = normalizeConfig('competitive', { pace: 'self', market_rule: 'cheapest' });
  assert.equal(c.market_rule, 'fixed');
  assert.equal(c.practice, true, 'practice round on by default');
  assert.equal(normalizeConfig('monopoly', {}).demand_noise, 0);
  assert.equal(normalizeConfig('competitive', { market_rule: 'cheapest' }).market_rule, 'cheapest', 'live play keeps the other rule');
});

test('monopoly: best play scores 100, sitting out every round scores 0', () => {
  for (const seed of seeds) {
    const cfg = { rounds: 8 };
    const best = playAll('monopoly', cfg, seed, useBest);
    assert.equal(best.score.score, 100);
    assert.ok(best.log.every((x) => x.review.points === 100 && x.result.unsold === 0 && Math.abs(x.result.profit - x.review.best.profit) < 0.005));
    assert.equal(playAll('monopoly', cfg, seed, sitOut).score.score, 0);
  }
});

test('monopoly: no whole-number choice beats the "best" one (checked against the live engine)', () => {
  const c = soloConfig('monopoly', {});
  for (const info of [{ demand_a: 100, demand_b: 5 }, { demand_a: 75, demand_b: 6 }, { demand_a: 125, demand_b: 4 }, { demand_a: 95, demand_b: 4.5 }]) {
    const best = bestMonopoly(c, info);
    for (let q = 0; q <= 60; q++) {
      for (let cents = 200; cents <= 3000; cents += 5) {
        const r = resolveStage({ gameType: 'monopoly', config: { ...c, pace: 'live', ...info, rounds: 99 }, state: { n_start: 1, cum: {}, rounds_played: {}, last: {} },
          round_no: 1, stage: 'decide', teams: [{ id: 'a', name: 'A' }], decisions: { a: { price: cents / 100, quantity: q } } });
        assert.ok(r.results[0].earnings <= best.profit + 0.005, `${q} at ${cents / 100} earns ${r.results[0].earnings} > ${best.profit}`);
      }
    }
  }
});

test('monopoly: demand changes within the limits, never twice the same in a row; sensible beats careless', () => {
  const cfg = { rounds: 10, demand_a_change: 20, demand_b_change: 10 };
  for (const s of seeds) {
    const rounds = soloPlan('monopoly', cfg, s).rounds.map((r) => r.info);
    assert.ok(rounds.every((r) => r.demand_a >= 80 && r.demand_a <= 120 && r.demand_b >= 4.5 && r.demand_b <= 5.5));
    assert.ok(rounds.every((r, i) => !i || r.demand_a !== rounds[i - 1].demand_a || r.demand_b !== rounds[i - 1].demand_b), 'never the same curve twice in a row');
  }
  for (const s of seeds.slice(0, 10)) {
    const rng = makeRng(s);
    const sensible = playAll('monopoly', {}, s, (i) => { const q = Math.round(i.demand_a * 0.36); return { price: Math.floor(((i.demand_a - q) / i.demand_b) * 100) / 100, quantity: q }; }).score.score;
    const careless = playAll('monopoly', {}, s, () => ({ price: 1 + Math.round(rng() * 19), quantity: Math.round(rng() * 100) })).score.score;
    assert.ok(sensible > 90, `sensible ${sensible}`);
    assert.ok(careless < 40, `careless ${careless}`);
  }
});

test('settings that cannot be graded are refused', () => {
  assert.equal(soloProblem('monopoly', {}), null);
  assert.equal(soloProblem('competitive', {}), null);
  assert.match(soloProblem('monopoly', { fixed_cost: 2000 }), /lose money/);
  assert.throws(() => startSolo('monopoly', { fixed_cost: 2000 }, 1), /cannot be graded/);
  assert.match(soloProblem('competitive', { market_price: 1 }), /never pays to produce/);
  // The New game page's quick setups all work for the competitive assignment
  for (const p of [{ fixed_cost: 300, avoidable_share: 0.8 }, { fixed_cost: 250, avoidable_share: 0.1 }, { productivity_half: 6 }]) assert.equal(soloProblem('competitive', p), null, JSON.stringify(p));
});

test('perfect competition: every sequence has a shutdown round and a produce-at-a-loss round, never first', () => {
  for (const seed of seeds) {
    const plan = soloPlan('competitive', { rounds: 8 }, seed);
    assert.equal(plan.rounds.filter((r) => !r.best.participate).length, 2);
    assert.ok(plan.rounds[0].best.participate);
    assert.ok(plan.rounds.some((r) => r.best.participate && r.best.profit < 0), 'a round where producing at a loss is best');
  }
  assert.equal(soloPlan('competitive', { rounds: 3 }, 5).rounds.filter((r) => !r.best.participate).length, 1);
});

test('perfect competition: P = MC scores about 100; sitting out is 100 in the low-price round and 0 otherwise', () => {
  for (const seed of seeds) {
    const pmc = playAll('competitive', { rounds: 8 }, seed, (i, best) => {
      const c = soloConfig('competitive', withCosts({}, i));
      return best.participate ? { price: i.market_price, quantity: Math.round((i.market_price - c.mc_intercept) / c.mc_slope) } : { participate: false };
    });
    assert.ok(pmc.score.score >= 99.9, String(pmc.score.score));
    const out = playAll('competitive', { rounds: 8 }, seed, sitOut);
    for (const x of out.log) assert.equal(x.review.points, x.review.best.participate ? 0 : 100);
    assert.equal(out.score.score, 25); // 2 of 8 rounds
  }
});

test('perfect competition: producing in a shutdown round loses points by the extra loss over the avoidable fixed cost', () => {
  for (const seed of seeds) {
    const { log } = playAll('competitive', { rounds: 8 }, seed, (i) => ({ price: i.market_price, quantity: 20 }));
    const low = log.filter((x) => !x.review.best.participate);
    assert.ok(low.length);
    for (const x of low) {
      const c = soloConfig('competitive', withCosts({}, x.info));
      const want = Math.max(0, 100 - (100 * (sitOutProfit(c) - x.result.profit)) / (c.fixed_cost * c.avoidable_share));
      assert.ok(Math.abs(x.review.points - want) < 0.06);
    }
  }
});

test('scenarios: 20 by default, all different, near the chosen costs, and always gradable', () => {
  for (const type of PLAIN) {
    const set = scenarioSeeds(type, {}, 77);
    assert.equal(set.length, 20);
    assert.deepEqual(set, scenarioSeeds(type, {}, 77), 'the same set every time for one assignment');
    assert.notDeepEqual(set, scenarioSeeds(type, {}, 78), 'another assignment has another set');
    const plans = set.map((s) => soloPlan(type, {}, s));
    assert.equal(new Set(plans.map((p) => JSON.stringify(p.costs))).size, 20, 'no two scenarios share their costs');
    for (const p of plans) {
      assert.ok(p.costs.wage >= 12 && p.costs.wage <= 18 && p.costs.fixed_cost >= 80 && p.costs.fixed_cost <= 120);
      assert.ok(p.best_total > 0);
      for (const r of p.rounds) assert.equal(r.info.wage, p.costs.wage, 'the student sees the costs that count');
    }
  }
  assert.equal(scenarioSeeds('monopoly', { scenarios: 1 }, 5).length, 1);
  assert.equal(scenarioSeeds('monopoly', { scenarios: 50, cost_change: 0 }, 5).length, 50, 'works even when costs never change');
  assert.deepEqual(soloPlan('monopoly', { cost_change: 0 }, 5).costs, { wage: 15, material_price: 2, fixed_cost: 100 });
});

test('scenarios: a best answer from one attempt does not carry over to the next', () => {
  // What is best at the same market price, across the set
  const byPrice = {};
  for (const s of scenarioSeeds('competitive', {}, 77)) for (const r of soloPlan('competitive', {}, s).rounds) (byPrice[r.info.market_price] ??= []).push(r.best.quantity);
  assert.ok(new Set(byPrice[6]).size >= 4 && new Set(byPrice[7]).size >= 4);
  // A student who copies the best answers of attempt 1 into attempt 2, round by round, does badly
  for (const type of PLAIN) {
    const scores = ['a', 'b', 'c', 'd', 'e', 'f'].map((who) => {
      const [one, two] = [1, 2].map((k) => attemptSeed(type, {}, 77, who, k));
      const old = soloPlan(type, {}, one).rounds;
      return playAll(type, {}, two, (i, _b, n) => useBest(i, old[n - 1].best)).score.score;
    });
    assert.ok(scores.reduce((x, y) => x + y, 0) / 6 < 75, `${type} ${scores}`);
  }
});

test('scenarios: each student has an order of their own and sees all of them before any repeats', () => {
  const orderOf = (who) => Array.from({ length: 20 }, (_, k) => attemptSeed('monopoly', {}, 77, who, k + 1));
  const students = Array.from({ length: 30 }, (_, i) => `student-${i}`);
  for (const who of students) assert.equal(new Set(orderOf(who)).size, 20);
  assert.equal(attemptSeed('monopoly', {}, 77, 'x', 21), attemptSeed('monopoly', {}, 77, 'x', 1));
  assert.equal(new Set(students.map((w) => orderOf(w).join())).size, 30);
  assert.ok(new Set(students.map((w) => orderOf(w)[0])).size >= 12, 'first scenarios are spread over the class');
});

test('whatever the settings, the best choices score 100 and are always allowed', () => {
  const tries = { monopoly: { demand_noise: [0.05, 0.5], demand_a: [60, 250], demand_b: [2, 9], demand_a_change: [0, 60], demand_b_change: [0, 60], avoidable_share: [0, 1], fixed_cost: [0, 150], max_price: [5], max_quantity: [20] },
    competitive: { price_range: [0, 8], price_step: [0.05, 1], above_market_k: [1, 200], market_price: [0, 7, 14], price_noise: [0.2], avoidable_share: [0, 1], max_price: [10, 60], max_quantity: [40, 500] } };
  let n = 0;
  for (const type of PLAIN) for (const [key, values] of Object.entries(tries[type])) for (const v of values) {
    const cfg = { rounds: 4, [key]: v };
    if (soloProblem(type, cfg)) continue;
    n++;
    for (const seed of scenarioSeeds(type, cfg, 3).slice(0, 3)) {
      const { log, score } = playAll(type, cfg, seed, useBest);
      for (const x of log) assert.ok(Math.abs(x.result.profit - x.review.best.profit) < 0.02, `${type} ${key}=${v}`);
      assert.ok(score.score >= 99.5, `${type} ${key}=${v}: ${score.score}`);
    }
  }
  assert.ok(n >= 25, String(n));
});

test('no formula needed: a student who only picks the best row of the table does well', () => {
  for (const type of PLAIN) {
    const scores = seeds.slice(0, 20).map((seed) => playAll(type, { rounds: 8 }, seed, (i) => {
      const c = soloConfig(type, withCosts({ rounds: 8 }, i));
      const rows = roundTable(type, type === 'monopoly' ? { ...c, demand_a: i.demand_a, demand_b: i.demand_b } : { ...c, market_price: i.market_price });
      const best = rows.reduce((a, r) => (r.revenue - r.total_cost > a.revenue - a.total_cost ? r : a));
      const sitting = sitOutProfit(c);
      return best.revenue - best.total_cost > sitting ? { price: best.price, quantity: best.q } : { participate: false };
    }));
    // Every price in the table really sells the number beside it
    for (const { log } of scores) for (const x of log) if (x.result.participated) assert.equal(x.result.sold, x.result.produced);
    const all = scores.map((x) => x.score.score);
    assert.ok(Math.min(...all) >= 85, `${type} ${all}`);
  }
  assert.equal(roundTable('monopoly', { ...soloConfig('monopoly', { difficulty: 'hard' }) })[1].total_cost, undefined, 'hard mode leaves costs to the student');
});

test('no assignment screen text uses a formula', () => {
  const c = soloConfig('monopoly', {});
  assert.ok(!/Q =|× P/.test(GAME_INFO.monopoly.rules(c).join(' ') + quizFor('monopoly', { pace: 'self' }).map((x) => x.q).join(' ')));
  assert.match(GAME_INFO.monopoly.rules({ ...c, pace: 'live' }).join(' '), /Q = 100 − 5 × P/, 'live games keep their rules text');
});

test('quick checks: answers are read from a table; only hard mode asks for a calculation', () => {
  for (const type of ['monopoly', 'competitive', 'oligopoly', 'monopolistic']) for (const story of Object.values(STORIES)) for (const extra of [{}, { pace: 'self' }, { wage: 22, fixed_cost: 180, demand_a: 140, demand_b: 7 }]) {
    if (RIVALS.includes(type) && extra.pace) continue; // their own test below
    const cfg = { ...story, ...extra }, t = quizTable(type, cfg), items = quizFor(type, cfg);
    assert.equal(t.rows.length, 5);
    for (const q of items) {
      assert.ok(!/ × | = |hour of labor would add/.test(q.q), q.q);
      assert.equal(new Set(q.options).size, 4, `${q.q} ${q.options}`);
      assert.ok(q.options.includes(q.answer));
    }
    const read = items.find((q) => /What does one more/.test(q.q)), units = Number(/making (\d+)/.exec(read.q)[1]);
    assert.equal(read.answer, t.rows.find((r) => r[0] === units).at(-1), 'the answer is in the table');
    if (type !== 'monopoly') continue;
    const top = items[0], n = Number(/sell (\d+)/.exec(top.q)[1]);
    assert.equal(top.answer, t.rows.find((r) => r[0] === n)[1]);
    const [, price, made] = /charge (\$[\d.]+) and make (\d+)/.exec(items[1].q), row = t.rows.find((r) => r[1] === price);
    assert.equal(items[1].answer, String(row[0])); assert.ok(Number(made) > row[0]);
  }
  assert.equal(quizTable('competitive', { difficulty: 'hard' }), null);
  assert.equal(quizTable('monopoly', { difficulty: 'hard' }).head.length, 2, 'demand only: costs are the student’s work');
  assert.equal(quizTable('pd_live', {}), null);
});

test('quick checks with rivals: the table is the one students decide from', () => {
  for (const type of RIVALS) for (const difficulty of ['normal', 'hard']) {
    const cfg = { pace: 'self', difficulty }, t = quizTable(type, cfg), items = quizFor(type, cfg);
    assert.deepEqual(t.head.slice(0, 3), ['Your price', 'Customers', 'Revenue']);
    const q = items.find((x) => /how many customers would you get/.test(x.q)), price = /\$[\d.]+/.exec(q.q)[0];
    assert.equal(q.answer, String(t.rows.find((r) => r[0] === price)[1]));
    for (const x of items) { assert.equal(new Set(x.options).size, 4, x.q); if (difficulty === 'normal') assert.ok(!/ × | = |hour of labor would add/.test(x.q), x.q); }
  }
});

test('an unfinished attempt: rounds not played earn 0; completion grading counts rounds', () => {
  for (const type of PLAIN) {
    const seed = seeds[1];
    let { state, round_no, info } = startSolo(type, { rounds: 4 }, seed);
    const plan = soloPlan(type, { rounds: 4 }, seed);
    let r;
    for (let k = 0; k < 2; k++) { r = playSolo(type, { rounds: 4 }, seed, state, round_no, useBest(info, plan.rounds[round_no - 1].best)); ({ state, round_no, info } = r); }
    assert.equal(r.finished, false);
    assert.ok(r.score.score > 5 && r.score.score < 95, `${type} ${r.score.score}`);
    if (type === 'competitive') assert.equal(r.score.score, 50);
    assert.equal(soloScore(type, { rounds: 4, grade_by: 'completion' }, state).score, 50);
  }
});

test('the practice round is not scored and carries nothing over', () => {
  const { log, score } = playAll('monopoly', { rounds: 3 }, seeds[2], (i, b, n) => (n === 0 ? { price: 0.5, quantity: 200 } : useBest(i, b)), { practice: true });
  assert.equal(log.length, 4);
  assert.equal(log[0].info.practice, true);
  assert.equal(log[0].result.cumulative, undefined);
  assert.equal(log[1].result.cumulative, log[1].result.profit);
  assert.equal(score.score, 100);
  assert.equal(score.played, 3);
});

test('the same seed and decisions give the same attempt again; bad decisions are refused with the field to fix', () => {
  const play = () => playAll('monopoly', { rounds: 5, demand_noise: 0.2 }, 4242, () => ({ price: 9, quantity: 50 }));
  assert.deepEqual(play().log, play().log);
  assert.equal(decisionProblem('monopoly', {}, { price: 5, quantity: 3 }), null);
  assert.equal(decisionProblem('monopoly', {}, { participate: false }), null);
  assert.equal(decisionProblem('monopoly', {}, { price: '', quantity: 3 }).field, 'price');
  assert.equal(decisionProblem('monopoly', {}, { price: 1e9, quantity: 3 }).field, 'price');
  assert.equal(decisionProblem('monopoly', {}, { price: 5, quantity: 2.5 }).field, 'quantity');
  assert.equal(decisionProblem('monopoly', {}, { price: 5, quantity: -1 }).field, 'quantity');
  assert.equal(decisionProblem('monopoly', {}, { price: 5, quantity: null }).field, 'quantity');
  assert.ok(decisionProblem('monopoly', {}, null));
  // What opens a round never carries the answer or later rounds
  const { info } = startSolo('monopoly', {}, 7, { practice: true });
  assert.deepEqual(Object.keys(info).sort(), ['demand_a', 'demand_b', 'fixed_cost', 'material_price', 'practice', 'round_no', 'wage']);
});

test('hints name the mistake without the answer; explanations give the reason', () => {
  for (const type of PLAIN) {
    const { log } = playAll(type, { rounds: 8 }, seeds[3], (i) => ({ price: (i.market_price ?? 14) + 0, quantity: 12 }));
    for (const x of log) {
      assert.ok(!/\d/.test(x.hint.replace(`the ${x.result.sold} `, '')), x.hint);
      const why = explainBest(type, {}, x.info, x.review.best);
      assert.ok(why.length > 40 && (() => { const m = /adds only \$([\d.]+) .* but \$([\d.]+)/.exec(why); return !m || Number(m[1]) <= Number(m[2]) + 0.01; })() && !/NaN|undefined|null/.test(why), why);
    }
  }
});

test('computer players: every game type can be played out from a seed, the same way each time', () => {
  for (const type of Object.keys(BOT_COUNT)) {
    const run = () => {
      const rng = makeRng(31);
      const cfg = normalizeConfig(type, { rounds: 3, matches: 1, min_rounds: 3, max_rounds: 4, rounds_no_punish: 2, rounds_punish: 2, min_seasons: 3, max_seasons: 4, team_mode: 'individual' });
      const teams = Array.from({ length: Math.max(1, BOT_COUNT[type]) }, (_, i) => ({ id: `b${i}`, name: `B${i}` }));
      const g = startGame(type, cfg, teams, rng);
      const bots = Object.fromEntries(teams.map((t, i) => [t.id, botProfile(type, i, rng)]));
      const bench = benchmarks(type, cfg, teams.length);
      let { state, open } = g; const results = []; const pub = [];
      for (let k = 0; k < 60; k++) {
        const decisions = {};
        for (const id of open.required) decisions[id] = botDecide({ type, config: cfg, bench, bot: bots[id], stage: open.stage, round_no: open.round_no,
          info: open.assignments.find((a) => a.team_id === id)?.info || {}, last: results.filter((r) => r.team_id === id).at(-1)?.payload, lastPublic: pub.at(-1)?.payload }, rng);
        const r = resolveStage({ gameType: type, config: cfg, state, round_no: open.round_no, stage: open.stage, teams, decisions }, rng);
        results.push(...r.results); pub.push(...r.round_public); state = r.state;
        if (r.finished) return results;
        open = r.open;
      }
      throw new Error(`${type} did not finish`);
    };
    if (type === 'pd_tournament') continue;
    const a = run();
    assert.ok(a.length, type);
    assert.deepEqual(a, run(), `${type} replays`);
  }
  assert.ok(DEFAULTS.monopoly);
});

// ---------------------------------------------------------------------------
// Computer rivals: oligopoly and monopolistic competition

/** Plays a whole attempt. pick({ info, c, r, rng, state }) → decision */
function playRivals(type, cfg, seed, pick, practice = false) {
  const rng = makeRng(seed ^ 99);
  let { state, round_no: r, info } = startSolo(type, cfg, seed, { practice });
  const log = [];
  for (;;) {
    const x = playSolo(type, cfg, seed, state, r, pick({ info, c: soloConfig(type, withCosts(cfg, info)), r, rng, state }));
    log.push({ ...x, info });
    if (x.finished) return { log, score: x.score.score, profit: x.score.profit, state: x.state };
    ({ state, round_no: r, info } = x);
  }
}
const tableBest = (type, info, c, spend) => roundTable(type, c, info, spend).reduce((a, r) => (r.revenue - r.total_cost > a.revenue - a.total_cost ? r : a));
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const average = (type, pick, n = 10) => mean(scenarioSeeds(type, { rounds: 8 }, 21).slice(0, n).map((s) => playRivals(type, { rounds: 8 }, s, pick).score));

test('rivals: a table reader does well, a careless student does badly, closing every round earns 0', () => {
  for (const type of RIVALS) {
    const reader = average(type, ({ info, c, r }) => { const b = type === 'monopolistic' && r < 8 ? 100 : 0; const x = tableBest(type, info, c, b); return { price: x.price, quantity: x.q, branding: b }; });
    const careless = average(type, ({ rng }) => ({ price: Math.round(600 + 1200 * rng()) / 100, quantity: Math.round(30 + 60 * rng()), branding: Math.round(60 * rng()) }));
    const random = average(type, ({ rng, c }) => ({ price: Math.round(100 * (1 + rng() * (c.max_price - 1))) / 100, quantity: Math.round(200 * rng()), branding: Math.round(200 * rng()) }));
    assert.ok(reader >= 90, `${type} reader ${reader}`);
    assert.ok(careless <= 60, `${type} careless ${careless}`);
    assert.ok(random <= 40, `${type} random ${random}`);
    assert.equal(average(type, () => ({ participate: false })), 0);
  }
});

test('oligopoly: one good price cannot simply be repeated', () => {
  const reader = average('oligopoly', ({ info, c }) => { const x = tableBest('oligopoly', info, c, 0); return { price: x.price }; });
  for (const price of [10.5, 11.5, 12.5]) assert.ok(average('oligopoly', () => ({ price })) <= reader - 7, String(price));
});

test('monopolistic competition: following the reference plan scores about 100; ignoring branding costs a lot', () => {
  const plan = ({ info, c, r, state }) => { const { spend, stop } = state.plan.reference; const b = r <= 8 - stop ? spend : 0;
    let best = null; for (let p = 5; p < 25; p = Math.round((p + 0.05) * 100) / 100) { const q = customersAt('monopolistic', c, info, p, b); const v = p * q - (c.mc_intercept * q + (c.mc_slope / 2) * q * q); if (!best || v > best.v) best = { v, p, q }; }
    return { price: best.p, quantity: best.q, branding: b }; };
  assert.ok(average('monopolistic', plan) >= 97);
  const none = average('monopolistic', ({ info, c }) => { const x = tableBest('monopolistic', info, c, 0); return { price: x.price, quantity: x.q, branding: 0 }; });
  assert.ok(none < 70 && none > 30, String(none));
  // The assignment defaults leave a real choice: the plan neither skips branding nor always spends the maximum
  const refs = scenarioSeeds('monopolistic', { rounds: 8 }, 21).map((s) => soloPlan('monopolistic', { rounds: 8 }, s).reference);
  assert.ok(refs.every((x) => x.spend > 0 && x.stop >= 1), JSON.stringify(refs.map((x) => [x.spend, x.stop])));
  assert.ok(refs.some((x) => x.spend < 200));
});

test('oligopoly: no price beats the best one against what the rivals did', () => {
  for (const seed of scenarioSeeds('oligopoly', { rounds: 4 }, 3).slice(0, 4)) {
    let { state, round_no: r } = startSolo('oligopoly', { rounds: 4 }, seed);
    while (r) {
      const tries = [6, 9, 10.5, 11, 11.37, 12, 13.2, 15].map((price) => playSolo('oligopoly', { rounds: 4 }, seed, state, r, { price }));
      const rivals = JSON.stringify(tries[0].result.rivals);
      for (const x of tries) {
        assert.equal(JSON.stringify(x.result.rivals), rivals, 'rivals choose at the same time: they cannot react to this round');
        assert.ok(x.result.profit <= x.review.best.profit + 0.005);
      }
      const b = tries[0].review.best;
      const again = playSolo('oligopoly', { rounds: 4 }, seed, state, r, { price: b.price });
      assert.ok(Math.abs(again.result.profit - b.profit) < 0.01); assert.equal(again.review.points, 100);
      ({ state, round_no: r } = again);
    }
  }
});

test('rivals: the same seed replays the same game; the student never receives anything hidden', () => {
  for (const type of RIVALS) {
    const cfg = { rounds: 4 }, seed = scenarioSeeds(type, cfg, 8)[0];
    const pick = ({ r }) => ({ price: 10 + r / 2, quantity: 50, branding: 40 });
    const a = playRivals(type, cfg, seed, pick, true), b = playRivals(type, cfg, seed, pick, true);
    assert.deepEqual(a, b);
    for (const { info } of a.log) {
      assert.deepEqual(Object.keys(info).sort(), ['buyers', 'fixed_cost', 'material_price', ...(type === 'monopolistic' ? ['my_brand'] : []), 'practice', 'rivals', 'round_no', 'sensitivity', 'wage'].sort());
      for (const r of info.rivals) assert.deepEqual(Object.keys(r).sort(), type === 'monopolistic' ? ['brand', 'name', 'price'] : ['name', 'price']);
    }
    // What the student sees next is what the rivals just did
    assert.deepEqual(a.log[2].info.rivals.map((r) => r.price), a.log[1].result.rivals.map((r) => r.price));
    // Practice leaves no trace: round 1 opens like an attempt without practice
    assert.deepEqual(a.log[1].info.rivals, startSolo(type, cfg, seed).info.rivals);
  }
});

test('rivals: the table is right when rivals do keep their prices, and buyers change between rounds', () => {
  for (const type of RIVALS) {
    const cfg = { rounds: 6 }, seed = scenarioSeeds(type, cfg, 2)[1];
    const { log } = playRivals(type, cfg, seed, () => ({ price: 11, quantity: 100, branding: 50 }));
    for (const x of log) {
      const c = soloConfig(type, withCosts(cfg, x.info));
      const actual = { ...x.info, rivals: x.info.rivals.map((r, i) => ({ ...r, price: x.result.rivals[i].price, ...(type === 'monopolistic' ? { brand: x.state.engine.brand[`r${i}`] } : {}) })) };
      assert.equal(customersAt(type, c, actual, 11, 50), type === 'monopolistic' ? x.result.demand : x.result.sold);
    }
    assert.ok(new Set(log.map((x) => x.info.buyers)).size >= 3);
    for (let k = 1; k < log.length; k++) assert.notEqual(log[k].info.buyers, log[k - 1].info.buyers);
  }
});

test('rivals: extreme settings are refused with a reason, or stay gradable', () => {
  let played = 0, refused = 0;
  const tries = { buyers_per_firm: [20, 60, 300], price_sensitivity: [0.15, 0.8, 1.5], outside_weight: [0, 1], buyers_change: [0, 60], sensitivity_change: [0, 40], fixed_cost: [0, 400], wage: [4, 40], max_price: [10, 100], demand_noise: [0.5], appeal: [1, 6],
    brand_decay: [0, 0.95], brand_appeal: [0, 1], brand_loyalty: [0, 0.9], max_branding: [0, 500] };
  for (const type of RIVALS) for (const [k, vs] of Object.entries(tries)) for (const v of vs) {
    if (!(k in normalizeConfig(type, {}))) continue;
    const cfg = { rounds: 3, [k]: v };
    const problem = soloProblem(type, cfg);
    if (problem) { refused++; assert.ok(problem.length > 20); continue; }
    played++;
    const seed = scenarioSeeds(type, cfg, 4)[0];
    const good = playRivals(type, cfg, seed, ({ info, c, r }) => { const b = type === 'monopolistic' && r < 3 ? Math.min(100, c.max_branding) : 0; const x = tableBest(type, info, c, b); return { price: x.price, quantity: x.q, branding: b }; });
    assert.ok(good.score >= 30 && good.score <= 100, `${type} ${k}=${v}: ${good.score}`);
    assert.equal(playRivals(type, cfg, seed, () => ({ participate: false })).score, 0, `${type} ${k}=${v}`);
  }
  assert.ok(played >= 25 && refused >= 2, `${played} played, ${refused} refused`);
});

test('rivals: live games keep their own settings; assignments get milder branding and no random shocks', () => {
  assert.equal(normalizeConfig('monopolistic', {}).brand_appeal, 0.6);
  assert.equal(normalizeConfig('monopolistic', { pace: 'self' }).brand_appeal, 0.3);
  assert.equal(normalizeConfig('monopolistic', { pace: 'self', brand_appeal: 0.5 }).brand_appeal, 0.5);
  assert.equal(normalizeConfig('oligopoly', {}).demand_noise, 0.1);
  assert.equal(normalizeConfig('oligopoly', {}).team_mode, 'teams');
  assert.equal(normalizeConfig('oligopoly', { pace: 'self', demand_noise: 0.4 }).demand_noise, 0);
  assert.equal(normalizeConfig('oligopoly', { pace: 'self' }).team_mode, 'individual');
});

test('every table has its equation as a footnote, and the monopoly one is right', () => {
  const c = soloConfig('monopoly', {});
  assert.match(equationNote('monopoly', { ...c, demand_a: 110, demand_b: 5.5 }), /^Q = 110 − 5.5 × P/);
  assert.match(equationNote('competitive', soloConfig('competitive', {})), /^marginal cost = \$2.00 \+ \$0.1 × Q/);
  assert.equal(equationNote('competitive', soloConfig('competitive', { difficulty: 'hard' })), '', 'hard mode leaves costs to the student');
  // The rivals' equation gives the same customers as the table
  const { info } = startSolo('oligopoly', {}, scenarioSeeds('oligopoly', {}, 1)[0]);
  const co = soloConfig('oligopoly', withCosts({}, info)), text = equationNote('oligopoly', co, info);
  const [, buyers, others, a, l] = /customers = (\d+) × w ÷ \(w \+ ([\d.]+)\), where w = e\^\(([\d.]+) − ([\d.]+) × your price\)/.exec(text).map(Number);
  const w = Math.exp(a - l * 11);
  assert.ok(Math.abs((buyers * w) / (w + others) - customersAt('oligopoly', co, info, 11)) < 2, text);
});

test('classroom monopoly: every row of the table is what the live game really pays, also with a price cap', () => {
  for (const cfg of [{}, { demand_a: 140, demand_b: 7, wage: 22 }, { max_price: 12 }, { demand_a: 60, demand_b: 4, fixed_cost: 40 }]) {
    const c = normalizeConfig('monopoly', cfg), rows = roundTable('monopoly', c);
    for (const r of rows.slice(1).filter((x) => x.price > 0)) {
      const g = startGame('monopoly', c, [{ id: 'a', name: 'A' }], makeRng(1));
      const p = resolveStage({ gameType: 'monopoly', config: g.config, state: g.state, round_no: 1, stage: 'decide', teams: [{ id: 'a', name: 'A' }], decisions: { a: { price: r.price, quantity: r.q } } }, makeRng(1)).results[0].payload;
      assert.equal(p.sold, r.q); assert.ok(Math.abs(p.revenue - r.revenue) < 0.01); assert.ok(Math.abs(p.total_cost - r.total_cost) < 0.01);
    }
    for (const r of rows) if (r.price === c.max_price && c.max_price * c.demand_b < c.demand_a - r.q) assert.equal(r.marginal_revenue, c.max_price, 'with the price at its cap, one more unit sells at that price');
    // Picking the best row gets close to the best possible profit
    const best = Math.max(...rows.map((r) => r.revenue - r.total_cost)), b = benchmarks('monopoly', c, 1);
    if (!cfg.max_price) assert.ok(best >= 0.9 * b.profit - 1, `${best} ${b.profit}`);
  }
});
