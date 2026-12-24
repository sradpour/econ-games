// Strategy games as assignments: computer partners, completion scores, and what a student may see (no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, startGame, resolveStage, makeRng, isSolo, isOffer, ASSIGNMENT_DEFAULTS, PARTNER_GAMES } from '../site/lib/engine.js';
import { attemptSeed, startSolo, playSolo, soloPlan, soloProblem, decisionProblem, scenarioSeeds } from '../site/lib/solo.js';
import { GAME_INFO, SETTINGS, SUGGESTED_QUESTIONS, defaultsFor, equationNote, gameLabel, gameShort, lakeTable, potTable, quizFor, quizTable } from '../site/lib/games.js';
import { classOffers, exampleClass, split } from '../site/lib/offers.js';

const self = (x = {}) => ({ pace: 'self', ...x });
/** Plays a whole attempt; choose(info, log) → decision. Each log entry keeps the info the student had when deciding. */
function play(type, cfg, seed, choose, { practice = false, steps = Infinity } = {}) {
  let { state, round_no, info } = startSolo(type, self(cfg), seed, { practice });
  const log = [];
  while (round_no !== null && log.length < steps) {
    const r = playSolo(type, self(cfg), seed, state, round_no, choose(info, log));
    log.push({ ...r, step: round_no, info });
    ({ state, round_no, info } = r);
  }
  return { log, state, last: log[log.length - 1] };
}
const C = () => ({ move: 'C' }), D = () => ({ move: 'D' });
const copy = (i) => ({ move: i.history.length ? i.history[i.history.length - 1].them : 'C' });
const give = (n) => (i) => (i.stage === 'punish' ? { points: {} } : { contribution: n });
const take = (n) => () => ({ catch: n });
const EVERY = [['pd_live', {}, copy], ['public_goods', {}, give(8)], ['commons', {}, take(10)], ['commons', { variant: 'simple' }, () => ({ choice: 'wait' })]];
const mean = (l) => l.reduce((s, x) => s + x, 0) / l.length;

test('assignments always: individual, completion, same partners, no chat, whole numbers in range', () => {
  for (const t of PARTNER_GAMES) {
    const c = normalizeConfig(t, self({ grade_by: 'performance', team_mode: 'teams', matching: 'strangers', chat: 'on', group_size: 99, matches: 99, min_rounds: 40, max_rounds: 2, endowment: 0.2 }));
    assert.equal(c.grade_by, 'completion'); assert.equal(c.team_mode, 'individual'); assert.equal(c.practice, true); assert.equal(isSolo(t, c), true);
    if ('matching' in c) assert.equal(c.matching, 'partners');
    if (t === 'commons') assert.equal(c.chat, 'off');
    if ('group_size' in c) assert.equal(c.group_size, 8);
    if ('matches' in c) assert.ok(c.matches <= 10);
    if (t === 'pd_live') assert.ok(c.min_rounds <= c.max_rounds && c.max_rounds <= 30);
    assert.equal(soloProblem(t, c), null);
    assert.equal(c.reflect, true, 'written questions are on by default');
    // Live games keep every setting they had
    const live = normalizeConfig(t, { matching: 'strangers', chat: 'on', team_mode: 'teams' });
    assert.equal(live.pace, 'live'); assert.equal(live.reflect, false); assert.equal(live.team_mode, 'teams'); if ('chat' in live) assert.equal(live.chat, 'on'); if ('matching' in live) assert.equal(live.matching, 'strangers');
  }
  const p = normalizeConfig('public_goods', self({ rounds_no_punish: 0, rounds_punish: 0 }));
  assert.ok(p.rounds_no_punish + p.rounds_punish >= 1, 'there is always something to play');
  assert.equal(isOffer('ultimatum', self()), true); assert.equal(isOffer('ultimatum', { pace: 'live' }), false); assert.equal(isSolo('ultimatum', self()), false);
});

test('finishing earns 100 whatever the student does; stopping early earns the share that was played', () => {
  const picks = { pd_live: [C, D, copy], public_goods: [give(0), give(20)], commons: [take(0), take(10), take(20)] };
  for (const t of PARTNER_GAMES) for (const f of picks[t]) for (let s = 1; s <= 15; s++) {
    const g = play(t, {}, s * 97, f, { practice: true });
    assert.equal(g.last.score.score, 100); assert.equal(g.last.finished, true); assert.equal(g.last.info.practice, false);
    const scores = g.log.map((r) => r.score.score);
    assert.ok(scores.every((x, i) => i === 0 || x >= scores[i - 1]), 'never goes down');
    assert.equal(scores[0], 0, 'practice does not count');
    assert.ok(scores.slice(0, -1).every((x) => x < 100), 'only the end earns 100');
    const earned = g.log.slice(1).map((r) => r.result).filter((r) => !r.before_deductions).reduce((a, r) => a + (r.earnings ?? r.points), 0);
    assert.ok(Math.abs(earned - g.last.score.profit) < 0.01, 'the total is the sum of the rounds');
  }
  const half = play('public_goods', { rounds_no_punish: 4, rounds_punish: 0 }, 5, give(5), { steps: 2 });
  assert.equal(half.last.score.score, 50); assert.equal(half.last.score.played, 2);
});

test('the student never receives the partners’ programs, the hidden lengths or the seed during an attempt', () => {
  for (const [t, cfg, f] of EVERY) for (let s = 1; s <= 8; s++) {
    const seed = s * 1009, g = play(t, cfg, seed, f, { practice: true }), plan = soloPlan(t, self(cfg), seed);
    const c = normalizeConfig(t, self(cfg));
    for (const r of g.log) {
      const seen = JSON.stringify([r.info, r.result]);
      assert.ok(!/cast|kind|strat|length"|lengths|seed|plan|tft|grim|pavlov|free_rider|enforcer|matcher|greedy|steady|copycat/.test(seen.replace(/"match_length"/g, '')), seen);
      if (r.result.match_length !== undefined) assert.equal(r.result.match_over, true, 'a length shows only once the match is over');
    }
    if (plan.lengths) for (const L of plan.lengths) assert.ok(L >= (c.min_rounds ?? c.min_seasons) && L <= (c.max_rounds ?? c.max_seasons));
  }
});

test('the same seed and decisions give the same game again; practice leaves no trace', () => {
  for (const [t, cfg, f] of EVERY) {
    const a = play(t, cfg, 4242, f, { practice: true }), b = play(t, cfg, 4242, f, { practice: true }), n = play(t, cfg, 4242, f);
    assert.deepEqual(a, b);
    assert.deepEqual(a.log.slice(1).map((r) => [r.info, r.result]), n.log.map((r) => [r.info, r.result]));
    assert.equal(a.log[0].result.cumulative, undefined);
  }
});

test('students get different partners, and each attempt has new ones', () => {
  for (const t of PARTNER_GAMES) {
    const plans = scenarioSeeds(t, self(), 77).map((s) => JSON.stringify(soloPlan(t, self(), s)));
    assert.equal(new Set(plans).size, 20, `${t}: 20 different sets`);
    const mine = [1, 2, 3].map((n) => attemptSeed(t, self(), 77, 'ana', n));
    assert.equal(new Set(mine).size, 3);
    assert.ok(new Set(Array.from({ length: 10 }, (_, i) => attemptSeed(t, self(), 77, `s${i}`, 1))).size > 3);
    assert.equal(new Set(Array.from({ length: 10 }, (_, i) => attemptSeed(t, self({ scenarios: 1 }), 77, `s${i}`, 1))).size, 1, 'with one set, everyone gets it');
  }
});

test('prisoner’s dilemma: partners play their programs, and everybody meets a copycat and a defector', () => {
  for (let s = 1; s <= 40; s++) {
    const g = play('pd_live', {}, s * 31, (i, log) => ({ move: (s + log.length) % 3 ? 'C' : 'D' }));
    const cast = [];
    for (const r of g.log) {
      const h = r.info.history, last = h[h.length - 1], them = r.result.them;
      cast[r.result.match - 1] = r.review.cast;
      if (!h.length && ['tft', 'grim', 'pavlov', 'tf2t', 'allc'].includes(r.review.cast)) assert.equal(them, 'C');
      if (h.length) ({ tft: () => assert.equal(them, last.you), grim: () => assert.equal(them, h.some((x) => x.you === 'D') ? 'D' : 'C'), pavlov: () => assert.equal(them, last.you === last.them ? 'C' : 'D'),
        tf2t: () => assert.equal(them, h.length > 1 && last.you === 'D' && h[h.length - 2].you === 'D' ? 'D' : 'C'), allc: () => assert.equal(them, 'C'), alld: () => assert.equal(them, 'D'), random: () => {} })[r.review.cast]();
    }
    assert.equal(new Set(cast).size, 5, 'nobody twice'); assert.ok(cast.includes('tft') && cast.includes('alld'));
  }
});

test('prisoner’s dilemma: "what other plans would have earned" is exactly what they earn', () => {
  for (let s = 1; s <= 25; s++) {
    const totals = (f) => { const m = {}; for (const r of play('pd_live', {}, s * 53, f).log) m[r.result.match] = { points: (m[r.result.match]?.points || 0) + r.result.points, plans: r.review.plans }; return Object.values(m); };
    const c = totals(C), d = totals(D), t = totals(copy);
    c.forEach((m, i) => { assert.equal(m.plans.always_c, m.points); assert.equal(d[i].plans.always_d, d[i].points); assert.equal(t[i].plans.copy, t[i].points); assert.deepEqual(m.plans, d[i].plans, 'the same whatever the student did'); });
  }
  const avg = (f) => mean(Array.from({ length: 200 }, (_, i) => play('pd_live', {}, i * 13 + 1, f).last.score.profit));
  assert.ok(avg(copy) > avg(C) && avg(copy) > avg(D), 'reacting beats both simple plans on average');
});

test('public goods: free riding pays without deductions, and giving pays with them', () => {
  const run = (f) => { const a = [[], []], o = [[], []]; for (let s = 1; s <= 120; s++) for (const r of play('public_goods', {}, s * 77, f).log) if (!r.result.before_deductions) { const k = r.result.punishment_round ? 1 : 0; a[k].push(r.result.earnings); o[k].push(mean(r.result.others.map((x) => x.contribution))); } return { earn: a.map(mean), others: o.map(mean) }; };
  const none = run(give(0)), all = run(give(20)), ten = run(give(10));
  assert.ok(none.earn[0] > all.earn[0] + 3, 'Part 1: keeping everything earns more'); assert.ok(all.earn[1] > none.earn[1] + 3, 'Part 2: giving earns more');
  assert.ok(ten.others[1] > ten.others[0] + 2, 'the others give more once deductions are possible');
});

test('public goods: each deduction round takes two decisions, and the points add up', () => {
  const g = play('public_goods', { rounds_no_punish: 1, rounds_punish: 2 }, 9, (i) => (i.stage === 'punish' ? { points: { [i.others[0].label]: 3 } } : { contribution: 0 }));
  assert.deepEqual(g.log.map((r) => r.info.stage), ['contribute', 'contribute', 'punish', 'contribute', 'punish']);
  assert.deepEqual(g.log.map((r) => r.info.round_no), [1, 2, 2, 3, 3], 'the round the student sees'); assert.deepEqual(g.log.map((r) => r.step), [1, 2, 3, 4, 5]);
  const r = g.log[2].result;
  assert.equal(r.points_given, 3); assert.equal(r.cost_of_punishing, 3); assert.ok(r.points_received > 0, 'somebody who gives nothing gets points'); assert.equal(r.deduction, 3 * r.points_received);
  assert.ok(Math.abs(r.earnings - (r.base_earnings - 3 - r.deduction)) < 1e-9);
  assert.equal(g.log[1].result.earnings, undefined, 'nothing is final before the second step');
});

test('commons: restraint keeps the lake, taking everything empties it, and an emptied lake counts as finished', () => {
  let kept = 0; const earned = { greedy: 0, fair: 0 };
  for (let s = 1; s <= 60; s++) {
    const greedy = play('commons', {}, s * 11, take(20)), fair = play('commons', {}, s * 11, (i) => ({ catch: Math.max(0, Math.floor((i.stock - 30) / 3)) }));
    assert.equal(greedy.last.score.score, 100); assert.ok(greedy.log.filter((r) => r.result.match_over).every((r) => r.result.stock_next === 0));
    assert.ok(greedy.log.every((r) => r.review.length >= r.result.season), 'the review knows how long the game would have lasted');
    if (fair.log.every((r) => r.result.stock_next > 0)) kept++;
    earned.greedy += greedy.last.score.profit; earned.fair += fair.last.score.profit;
  }
  assert.equal(kept, 60); assert.ok(earned.fair > 1.4 * earned.greedy, 'over many games, restraint earns much more');
});

test('bad decisions are refused with the field to fix, for the step that is open', () => {
  const no = (t, d, info, cfg = {}) => decisionProblem(t, self(cfg), d, info);
  assert.equal(no('pd_live', { move: 'X' }).field, 'move'); assert.equal(no('pd_live', { move: 'D' }), null);
  assert.equal(no('public_goods', { contribution: 21 }, { stage: 'contribute' }).field, 'contribution'); assert.equal(no('public_goods', { contribution: 2.5 }, { stage: 'contribute' }).field, 'contribution'); assert.equal(no('public_goods', { contribution: '' }, { stage: 'contribute' }).field, 'contribution');
  assert.ok(no('public_goods', { contribution: 5 }, { stage: 'punish' }), 'a contribution is not an answer to the deductions step'); assert.ok(no('public_goods', { points: {} }, { stage: 'contribute' }));
  assert.match(no('public_goods', { points: { A: 6, B: 5 } }, { stage: 'punish' }).message, /at most 10/); assert.equal(no('public_goods', { points: { A: -1 } }, { stage: 'punish' }).field, 'p_A'); assert.equal(no('public_goods', { points: { A: 0, B: 10 } }, { stage: 'punish' }), null);
  assert.equal(no('commons', { catch: 21 }).field, 'catch'); assert.equal(no('commons', { catch: 0 }), null); assert.equal(no('commons', { choice: 'take' }, {}, { variant: 'simple' }).field, 'choice');
  for (const bad of [null, undefined, [], 'C']) assert.ok(no('pd_live', bad));
  const s = startSolo('public_goods', self(), 3); assert.throws(() => playSolo('public_goods', self(), 3, s.state, 1, { contribution: 99 }), /0 to 20/);
});

test('live games: the same engine results as before for the same random numbers', () => {
  // A live game never sees the assignment settings
  const run = (cfg) => { const rng = makeRng(5), teams = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, name: id })); const out = [];
    for (const [t, d] of [['pd_live', () => ({ move: 'C' })], ['public_goods', (st) => (st === 'punish' ? { points: {} } : { contribution: 7 })], ['commons', (st) => (st === 'chat' ? { ready: true } : { catch: 5 })], ['ultimatum', (st) => (st === 'respond' ? { accept: true } : { offer: 4 })]]) {
      let g = startGame(t, cfg, teams, rng), o = g.open, state = g.state; for (let k = 0; k < 12 && o; k++) { const r = resolveStage({ gameType: t, config: g.config, state, round_no: o.round_no, stage: o.stage, teams, decisions: Object.fromEntries(o.required.map((id) => [id, d(o.stage)])) }, rng); out.push(r.results, r.round_public, o.stage, o.seconds); state = r.state; o = r.open; } }
    return out; };
  assert.deepEqual(run({}), run({ pace: 'live', attempts: 'one', practice: false, scenarios: 3 }));
  assert.ok(run({}).includes('chat'), 'live commons still opens with the chat');
});

test('screens: partners are always called computer players, never classmates; no formula is needed', () => {
  for (const t of PARTNER_GAMES) for (const x of [{}, { variant: 'simple' }, { group_size: 2, matches: 1 }]) {
    const c = normalizeConfig(t, self(x)), text = [gameShort(t, c), ...GAME_INFO[t].rules(c), ...quizFor(t, self(x)).flatMap((q) => [q.q, q.answer])].join(' ');
    assert.match(text, /computer player|computer partner/); assert.ok(!/anonymous|deadline|in time|seconds to/.test(text), text);
    assert.ok(!/ = /.test(text)); assert.ok(/not (a )?classmate/.test(GAME_INFO[t].rules(c).join(' ')));
    for (const q of quizFor(t, self(x))) { assert.equal(new Set(q.options).size, q.options.length, q.q); assert.ok(q.options.length >= 3 && q.options.includes(q.answer), q.q); }
    assert.ok(!/computer/.test(GAME_INFO[t].rules(normalizeConfig(t, {})).join(' ')), 'live rules are unchanged');
  }
  for (const v of ['ultimatum', 'dictator']) { const c = normalizeConfig('ultimatum', self({ variant: v })); assert.match(GAME_INFO.ultimatum.rules(c).join(' '), /no computer players/); for (const q of quizFor('ultimatum', c)) assert.equal(new Set(q.options).size, q.options.length); }
  assert.equal(gameLabel('pd_live', true), "Repeated prisoner's dilemma"); assert.match(gameLabel('pd_live', false), /live/);
  for (const t of [...PARTNER_GAMES, 'ultimatum']) assert.equal(SUGGESTED_QUESTIONS[t].length, 2);
});

test('settings: assignments hide timers, chat, groups and leaderboards; live games hide the assignment settings', () => {
  for (const t of [...PARTNER_GAMES, 'ultimatum']) {
    const keys = (pace) => { const c = { ...defaultsFor(t), ...(pace === 'self' ? ASSIGNMENT_DEFAULTS[t] : {}), pace }; return SETTINGS[t].filter((s) => !s.showIf || s.showIf(c)).map((s) => s.key); };
    const a = keys('self'), l = keys('live');
    assert.ok(!a.some((k) => /seconds|leaderboard|auto_advance|^chat|matching|team_|grade_by/.test(k)), a.join()); assert.ok(a.includes('reflection_q1'));
    assert.ok(!l.some((k) => /attempts|practice|scenarios|reflect/.test(k)), l.join()); assert.ok(l.includes('leaderboard'));
    assert.equal(new Set(a).size, a.length); assert.equal(new Set(l).size, l.length);
  }
});

test('tables: what the student reads is what the game pays', () => {
  const c = normalizeConfig('public_goods', self()), t = potTable(c);
  assert.deepEqual(t.rows.find((r) => r.mine === 10).earn, [14, 26, 38]);
  const g = play('public_goods', {}, 12, give(10)).log[0].result;
  assert.ok(Math.abs(g.earnings - (20 - 10 + 0.4 * g.group_total)) < 1e-9); assert.match(equationNote('public_goods', c), /20 − your tokens \+ 0\.4/);
  const lake = normalizeConfig('commons', self());
  assert.deepEqual(lakeTable(lake, 60, 60).map((r) => r.next), [60, 60, 60, 30, 0]);
  const q = quizFor('commons', self())[0], each = Number(/catches (\d+)/.exec(q.q)[1]); assert.equal(q.answer, String(quizTable('commons', self()).rows.find((r) => r[0] === each)[3]));
  const p = quizFor('public_goods', self())[0], [, mine, other] = /put in (\d+) tokens and the others put in (\d+)/.exec(p.q); assert.equal(Number(p.answer), t.rows.find((r) => r.mine === Number(mine)).earn[t.others.indexOf(Number(other))]);
  for (const max of [1, 3, 7, 20, 45, 300]) { const rows = lakeTable({ ...lake, max_catch: max }, 60, 60); assert.ok(rows.length <= 8 && rows.at(-1).each === max && rows[0].each === 0); }
});

test('offers: one split, and what a class’s answers add up to', () => {
  assert.deepEqual(split(4, 3, 10), { yes: true, proposer: 6, responder: 4 }); assert.deepEqual(split(2, 3, 10), { yes: false, proposer: 0, responder: 0 }); assert.deepEqual(split(0, null, 10), { yes: true, proposer: 10, responder: 0 });
  const r = classOffers([3, 4, 5, 5], [0, 2, 4, 5], 10);
  assert.equal(r.average, 4.25); assert.equal(r.rows.length, 11); assert.equal(r.rows[4].accept, 0.75); assert.equal(r.rows[4].earns, 4.5); assert.equal(r.best.from, 5); assert.equal(r.rows.reduce((s, x) => s + x.made, 0), 4);
  assert.equal(classOffers([1, 2], null, 10).best, null);
  for (const pie of [1, 5, 10, 100, 1000]) { const e = exampleClass(pie), t = classOffers(e.offers, e.mins, pie); assert.ok(t.rows.length <= 13); assert.equal(t.rows.reduce((s, x) => s + x.made, 0), 24, `pie ${pie}`); }
});
