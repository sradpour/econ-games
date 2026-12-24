// Assignment mode, student side: instructions, one round at a time at the student's own pace, then the review.
// The server plays the rounds; this file only shows what it sends back.
import { html, store, setState, on, announce, money, num } from '../lib/dom.js';
import { playAssignment } from '../lib/api.js';
import { gameLabel, GAME_INFO, roundTable, brandTable, equationNote, customersAt, rivalsAverage } from '../lib/games.js';
import { attemptLimit, reflectionQuestions, isOffer } from '../lib/engine.js';
import { hasPartners } from '../lib/partners.js';
import { hasRivals, rivalCount, roundConfig } from '../lib/rivals.js';
import { reflectionReminder, classAverageLine, questionsLeft } from './reflection.js';
import { explainBest, soloConfig, withCosts } from '../lib/solo.js';
import { fmtDue } from '../lib/due.js';
import { soloDemoAct } from '../lib/demo.js';
import { decisionPanel, lastResult, spokenResult } from './panels.js';
import { copyButton } from '../lib/tables.js';
import { scene } from './scenes.js';
import { PARTNER_FACTS, partnerMinutes, partnerWhere, partnerRound, partnerSpoken, partnerReview, partnerRounds, earned } from './partners.js';
import { focusHeading } from '../app.js';

const activeOf = (g) => g.solo?.attempts.find((a) => a.status === 'active');
export const roundName = (n, c) => (n === 0 ? 'practice round' : `round ${n} of ${c.rounds}`);
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** Where an attempt is now: "round 3 of 8", or "partner 2 of 5, round 3" */
const whereNow = (t, c, a) => (hasPartners(t) ? partnerWhere(t, c, a.info) : roundName(a.round_no, c));
/** "Monopoly, round 3 of 8" for the page title */
export function soloTitle(g, c) {
  const a = activeOf(g);
  return a ? `${g.session.title}, ${whereNow(g.session.game_type, c, a)}` : g.session.title;
}
/** The game's name above the title, unless the title already says it. */
const kickerFor = (s) => { const label = gameLabel(s.game_type, true); return s.title.startsWith(label) ? '' : html`<p class="kicker">${label}</p>`; };

// ---------------------------------------------------------------------------
// What to know before starting (every kind of assignment)

export function assignmentFacts(g, c) {
  const t = g.session.game_type;
  const limit = g.session.attempt_limit !== undefined ? g.session.attempt_limit : attemptLimit(c);
  const solo = !!g.solo;
  const many = c.product_plural, partners = hasPartners(t), offer = isOffer(t, c);
  const questions = reflectionQuestions(c).length;
  const goal = {
    monopoly: `Earn as much profit as you can over ${c.rounds} rounds. You are the only seller. What buyers want changes every round.`,
    competitive: `Earn as much profit as you can over ${c.rounds} rounds. The market price changes every round. You decide how many ${many} to make, or whether to open at all.`,
    oligopoly: `Earn as much profit as you can over ${c.rounds} rounds. You compete on price with ${rivalCount('oligopoly')} computer players. The number of buyers changes every round.`,
    monopolistic: `Earn as much profit as you can over ${c.rounds} rounds. You compete with ${rivalCount('monopolistic')} computer players on price and on brand. The number of buyers changes every round.`,
    costs: 'Work out how much a firm should make at each price.',
    pd_tournament: 'Write a strategy that earns as many points as it can against the other strategies.',
    ultimatum: `Decide how to split $${c.pie} with a classmate${c.variant === 'dictator' ? '' : ', and which offers you would accept'}.`,
  }[t] || PARTNER_FACTS[t](c);
  const answers = questions ? ' Your instructor also gives points for your written answers.' : '';
  const graded = partners ? `For finishing. Playing to the end earns 100. If you stop early, you earn the share of the game you played. What you earn in the game does not change your grade, because it depends on the partners you get.${answers}`
    : offer ? `For taking part. Submitting your answer earns 100. What you earn in the game does not change your grade.${answers}`
    : t === 'costs' ? 'At each price, by how close your profit is to the best possible. Your score is the average, from 0 to 100.'
    : t === 'pd_tournament' ? (c.grade_by === 'completion'
      ? `You get 100 for submitting a strategy that runs.${c.rank_bonus > 0 ? ` The best strategies earn up to ${c.rank_bonus} bonus points.` : ''} A draft that you never submit earns 0.`
      : 'By the points your strategy earns in the tournament.')
    : c.grade_by === 'completion' ? 'For finishing. Playing every scored round earns 100. Rounds you do not play earn 0.'
    : t === 'monopoly' ? 'Your score is your total profit as a share of the best possible total. It goes from 0 to 100. Rounds you do not play earn 0.'
    : t === 'monopolistic' ? 'Your total profit is compared with the total from a strong plan played against the same rivals. Matching or beating it earns 100. Staying closed all game earns 0. Rounds you do not play earn 0.'
    : t === 'oligopoly' ? 'Each round is scored from 0 to 100 by how close your profit is to the best possible against what your rivals did that round. Your score is the average. Rounds you do not play earn 0.'
    : 'Each round is scored from 0 to 100 by how close your profit is to the best possible. Your score is the average. Rounds you do not play earn 0.';
  const time = offer ? 'About 5 minutes. There is no time limit.' : partners ? `About ${partnerMinutes(t, c)} minutes. There is no time limit, and you can take breaks.` : solo ? `About ${5 + (t === 'monopolistic' ? 3 : 2) * c.rounds} minutes. There is no time limit, and you can take breaks.` : t === 'costs' ? 'About 45 minutes. There is no time limit, and you can take breaks.' : 'About 30 minutes. There is no time limit, and you can take breaks.';
  const rows = [
    ['Goal', goal],
    ['How it is graded', graded],
    ['Time', time],
    ...(offer ? [['Partners', 'Classmates, matched at random after the due date. There are no computer players.'], ['Result', 'You see it on this page after the due date.']] : []),
    ...(partners ? [['Your partners', 'Computer players, not classmates.']] : []),
    ...(t === 'pd_tournament' ? [] : offer ? [['Changes', 'You can change your answer until the due date.']] : partners ? [['Attempts', limit === 1 ? 'One.' : `${limit === null ? 'As many as you like' : `Up to ${limit}`}. Finishing one is enough for the grade.`],
      ['Partners', `${c.scenarios > 1 ? 'Each attempt has new partners. ' : ''}You see how they were programmed after each attempt.`]] : [['Attempts', limit === null ? 'As many as you like. Your best score counts.' : limit === 1 ? 'One.' : `Up to ${limit}. Your best score counts.`]]),
    ...(solo && !partners ? [[c.scenarios > 1 ? 'Your numbers' : 'Answers', `${c.scenarios > 1 ? `Most classmates have different numbers from yours. ${newNumbers(g, c)} ` : ''}You see the best answers after each attempt.`]] : []),
    ...(solo && hasRivals(t) ? [['Your rivals', 'Computer players, not classmates.']] : []),
    ...(solo && c.practice ? [['Practice', 'You start with one practice round. It is not scored.']] : []),
    ...(questions ? [['After the game', `Your instructor asks ${questions === 1 ? 'one question' : `${['', '', 'two', 'three'][questions]} questions`} to answer in writing.`]] : []),
    ['Due', g.session.closes_at ? `${fmtDue(g.session.closes_at)}${g.session.extended ? ' (your extension)' : ''}` : 'No due date.'],
    ['Saving', offer ? 'Your answer is saved when you submit it.' : partners ? 'Your work is saved after each decision. You can leave and come back on any device.' : solo ? 'Your work is saved after each round. You can leave and come back on any device.' : 'Your work is saved as you go. You can leave and come back on any device.'],
  ];
  return html`<dl class="facts">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
}

const rules = (g, c) => html`<ul class="rules">${GAME_INFO[g.session.game_type].rules(c).map((r) => html`<li>${r}</li>`)}</ul>`;

// This attempt's numbers: each scenario has its own costs, so an attempt shows and uses those.
const attemptConfig = (g, c, info) => ({ ...soloConfig(g.session.game_type, withCosts(c, info)), costs_known: true });
const costsVary = (c) => c.cost_change > 0 && c.scenarios > 1;
function costLine(g, c, info) {
  if (!info || info.wage === undefined || !costsVary(c)) return '';
  const rent = info.fixed_cost * (1 - c.avoidable_share);
  return html`<p class="cost-line">Your costs in this attempt: labor <strong>${money(info.wage, 2)}</strong> an hour, ${c.material_name} <strong>${money(info.material_price, 2)}</strong> per ${c.material_unit}, rent <strong>${money(rent, 2)}</strong>, equipment and utilities <strong>${money(info.fixed_cost - rent, 2)}</strong> a round.</p>`;
}
const newNumbers = (g, c) => (c.scenarios > 1 ? `Each attempt has new numbers: ${costsVary(c) ? 'your costs and ' : ''}${{ monopoly: 'what buyers want', competitive: 'the market prices' }[g.session.game_type] || 'your rivals'}.` : 'Each attempt has the same numbers.');

// ---------------------------------------------------------------------------
// The page

export function renderSolo(g, c) {
  const a = activeOf(g);
  if (a) return playing(g, c, a);
  const sl = g.solo;
  const done = sl.attempts;
  const kicker = kickerFor(g.session), partners = hasPartners(g.session.game_type);
  const next = sl.used + 1;
  const startBtn = sl.can_start ? html`<div class="row wrap start-row"><button type="button" class="primary big" data-action="solo-start">${done.length === 0 && next === 1
    ? (c.practice ? 'Start with the practice round' : 'Start round 1') : `Start attempt ${next}${sl.limit !== null ? ` of ${sl.limit}` : ''}`}</button></div>` : '';
  if (!done.length) {
    return html`${scene(g.session.game_type, c)}<section class="intro">${kicker}<h1>${g.session.title}</h1>
      ${sl.open ? html`${assignmentFacts(g, c)}${startBtn}<h2>How the game works</h2>${rules(g, c)}`
        : html`<p class="lede">The due date has passed, and you did not start this assignment. Ask your instructor if you need more time.</p>`}</section>`;
  }
  const last = done[done.length - 1];
  const best = done.filter((x) => x.status === 'submitted').reduce((m, x) => (!m || x.score > m.score ? x : m), null) || last;
  return html`${kicker}<h1>${g.session.title}: ${last.status === 'submitted' ? 'finished' : 'closed'}</h1>
    <div class="final-score"><div><p class="muted">${done.length > 1 ? 'Your best score' : 'Your score'}</p>
      <p class="score">${num(best.score, 1)}%</p>
      ${partners ? partnerTotals(g, best) : html`<p class="small">Total profit: <strong>${money(best.profit, 2)}</strong>${best.status === 'incomplete' ? html` · <strong>Incomplete</strong>: you played ${best.played} of ${c.rounds} rounds before the due date. The rest earned 0.` : ''}</p>`}${classAverageLine(g)}</div></div>
    ${reflectionReminder(g)}
    ${sl.can_start && partners ? html`<p>${last.status === 'submitted' ? `You are finished. ${sl.limit === null ? 'You can play again as often as you like' : `You can play ${sl.limit - sl.used === 1 ? 'once more' : `${sl.limit - sl.used} more times`}`} if you want to try another way of playing${c.scenarios > 1 ? ', with new partners' : ''}. It cannot lower your score.` : ''}</p>${startBtn}`
      : sl.can_start ? html`<p>${sl.limit === null ? 'You can try again as often as you like.' : `You have ${sl.limit - sl.used} more ${sl.limit - sl.used === 1 ? 'attempt' : 'attempts'}.`} Your best score counts. ${newNumbers(g, c)}</p>${startBtn}`
      : sl.open ? html`<p>You have used ${sl.limit === 1 ? 'your attempt' : `all ${sl.limit} attempts`}. This assignment is submitted.${questionsLeft(g) ? '' : ' There is nothing else to do.'}</p>` : html`<p>This assignment is closed.</p>`}
    ${done.slice().reverse().map((x) => review(g, c, x, done.length > 1, x === last))}`;
}

function playing(g, c, a) {
  const s = g.session;
  const n = a.round_no;
  if (hasPartners(s.game_type)) return playingWithPartners(g, c, a);
  // The market screens of the live game, given this attempt's round.
  const info = a.info;
  const c0 = attemptConfig(g, c, info);
  const t = s.game_type, rivals = hasRivals(t);
  const c1 = t === 'monopoly' ? { ...c0, demand_a: info.demand_a, demand_b: info.demand_b } : rivals ? roundConfig(t, c0, info) : { ...c0, market_price: info.market_price };
  const spend = t === 'monopolistic' ? Math.min(c0.max_branding, Math.max(0, Number(store.ui.preview?.branding) || 0)) : 0;
  const results = a.rounds.map((r) => ({ ...r.result, round_no: r.round_no }));
  const g1 = { ...g, soloRound: n, assignment: info, results, public: [],
    session: { ...s, status: 'running', stage: 'decide', round_no: n }, me: { ...g.me, required: true, is_captain: true, decision: null },
    ...(rivals ? { predict: (price, b = 0) => customersAt(t, c0, info, price, b) } : {}) };
  const moved = store.ui.soloMoved;
  return html`${kickerFor(s)}
    <h1>${s.title}: ${roundName(n, c)}</h1>
    <p class="solo-progress">${n === 0 ? 'This round is for practice. It is not scored.' : html`Attempt ${a.attempt_no}. Profit so far: <strong>${money(a.profit, 2)}</strong>.`} There is no time limit. Your work is saved after each round.</p>
    ${n === 0 ? '' : html`<progress class="rounds" max="${c.rounds}" value="${n - 1}" aria-label="Scored rounds played">${n - 1} of ${c.rounds}</progress>`}
    ${moved ? html`<p class="note">${moved}</p>` : ''}
    <div class="live-grid">
      <div class="col-main">
        <section class="decide card"><h2>${n === 0 ? 'Practice: ' : ''}Set your ${{ oligopoly: 'price', monopolistic: 'price, quantity and branding' }[t] || 'price and quantity'}</h2>
          ${costLine(g, c, info)}
          ${rivals ? rivalTables(t, c0, info, spend) : decisionTable(t, c1)}
          ${decisionPanel(g1, t === 'competitive' ? c0 : c1)}
          ${t === 'monopolistic' ? brandingTable(c0, info) : ''}</section>
      </div>
      <div class="col-side">${results.length ? html`${lastResult(g1, c1)}${roundsSoFar(g, c, a)}` : ''}</div>
    </div>
    <details class="rules-drawer"><summary>Rules and grading</summary>${rules(g, c0)}${assignmentFacts(g, c)}</details>`;
}

// Strategy games: the same page around a different decision
function playingWithPartners(g, c, a) {
  const s = g.session, t = s.game_type, info = a.info, moved = store.ui.soloMoved;
  // How far along: matches finished where the length is hidden, rounds finished otherwise
  const [at, of, what] = info.matches && t !== 'public_goods' ? [info.match - 1, info.matches, t === 'pd_live' ? 'Partners finished' : 'Fishing games finished'] : [info.round_no - 1, t === 'public_goods' ? partnerRounds(c) : c.rounds, 'Rounds finished'];
  return html`${kickerFor(s)}
    <h1>${s.title}: ${partnerWhere(t, c, info)}</h1>
    <p class="solo-progress">${info.practice ? 'This is for practice. It does not count.' : html`Attempt ${a.attempt_no}. You have earned <strong>${earned(t, a.profit)}</strong> so far.`} There is no time limit. Your work is saved after each decision.</p>
    ${info.practice || of < 2 ? '' : html`<progress class="rounds" max="${of}" value="${at}" aria-label="${what}">${at} of ${of}</progress>`}
    ${moved ? html`<p class="note">${moved}</p>` : ''}
    ${partnerRound(g, c, a)}
    <details class="rules-drawer"><summary>Rules and grading</summary>${rules(g, c)}${assignmentFacts(g, c)}</details>`;
}
function partnerTotals(g, a) {
  const t = g.session.game_type, unit = { pd_live: 'round', public_goods: 'round', commons: g.session.config.variant === 'simple' ? 'round' : 'season' }[t];
  return html`<p class="small">You earned <strong>${earned(t, a.profit)}</strong> over ${a.played} ${a.played === 1 ? unit : `${unit}s`}${a.played ? `, or ${earned(t, Math.round((100 * a.profit) / a.played) / 100)} a ${unit}` : ''}. What you earn does not change your grade.${a.status === 'incomplete' ? html` <strong>Incomplete</strong>: the due date came before the end of the game.` : ''}</p>`;
}

// This round as a table: what each number of units would bring in and cost.
function decisionTable(t, c) {
  const rows = roundTable(t, c), mono = t === 'monopoly', costs = rows[0].total_cost !== undefined;
  const units = cap(c.product_plural), one = c.product;
  return html`<h3 class="h4">This round</h3>
    <p class="small">${mono ? `To sell more ${c.product_plural}, you have to charge less.` : `You can sell any number of ${c.product_plural} at the market price of ${money(c.market_price, 2)}.`}
      ${costs ? `The last ${mono ? 'two columns compare what' : 'column shows what'} one more ${one} ${mono ? 'adds to your revenue and' : ''} ${mono ? 'to your costs' : 'would cost you'}.` : 'Work out your costs with the worksheet below.'} You can choose numbers between the rows.</p>
    <div class="scroll"><table class="mini decide-table"><caption class="sr">This round: what each number of ${c.product_plural} would bring in${costs ? ' and cost' : ''}</caption>
      <thead><tr><th scope="col">${units}</th>${mono ? html`<th scope="col">Highest price that sells them</th>` : ''}<th scope="col">Revenue</th>${costs ? html`<th scope="col">Total cost</th>${mono ? html`<th scope="col">Marginal revenue</th>` : ''}<th scope="col">Marginal cost</th>` : ''}</tr></thead>
      <tbody>${rows.map((r) => html`<tr><th scope="row">${r.q}</th>${mono ? html`<td>${money(r.price, 2)}</td>` : ''}<td>${money(r.revenue, 0)}</td>${costs ? html`<td>${money(r.total_cost, 0)}</td>${mono ? html`<td>${money(r.marginal_revenue, 2)}</td>` : ''}<td>${money(r.marginal_cost, 2)}</td>` : ''}</tr>`)}</tbody></table></div>
    ${footnote(t, c)}`;
}
// The formula behind the table, for those who want it. Nobody needs it to play.
const footnote = (t, c, info, spend) => { const text = equationNote(t, c, info, spend); return text ? html`<p class="footnote">As an equation: ${text}</p>` : ''; };

// Computer rivals: what they charged last round, and how many customers each price would bring if they did it again.
function rivalTables(t, c, info, spend) {
  const brand = t === 'monopolistic', many = c.product_plural, avg = rivalsAverage(info);
  const prices = info.rivals.map((r) => r.price);
  const rows = roundTable(t, c, info, spend), hard = rows[0].total_cost === undefined;
  return html`<h3 class="h4">This round</h3>
    <p class="small"><strong>${num(info.buyers)} buyers</strong> are in the market. ${info.sensitivity > c.price_sensitivity ? html`They care <strong>more about price</strong> than usual.` : info.sensitivity < c.price_sensitivity ? html`They care <strong>less about price</strong> than usual.` : 'They care about price as much as usual.'}${brand ? html` Your brand strength is <strong>${num(info.my_brand)}</strong>.` : ''} Your ${info.rivals.length} computer rivals last charged <strong>${money(avg, 2)}</strong> on average (from ${money(Math.min(...prices), 2)} to ${money(Math.max(...prices), 2)}).</p>
    <details class="rivals"><summary>See each rival</summary><div class="scroll"><table class="mini decide-table"><caption class="sr">Your computer rivals last round</caption>
      <thead><tr><th scope="col">Rival</th><th scope="col">Last price</th>${brand ? html`<th scope="col">Brand strength</th>` : ''}</tr></thead>
      <tbody>${info.rivals.map((r) => html`<tr><th scope="row">${r.name}</th><td>${money(r.price, 2)}</td>${brand ? html`<td>${num(r.brand)}</td>` : ''}</tr>`)}</tbody></table></div></details>
    <p class="small">The table shows what each price would bring <strong>if your rivals charge the same as last round</strong>${brand ? html` and you spend <strong>${money(spend)}</strong> on branding this round` : ''}. They choose at the same time as you, so expect small surprises. ${hard ? 'Work out your costs with the worksheet below.' : 'Profit is revenue minus total cost.'}</p>
    <div class="scroll"><table class="mini decide-table"><caption class="sr">This round: customers, revenue${hard ? ' and labor' : ' and cost'} at different prices</caption>
      <thead><tr><th scope="col">Your price</th><th scope="col">Customers</th><th scope="col">Revenue</th><th scope="col">${hard ? 'Labor hours needed' : `Total cost${brand ? ', with branding' : ''}`}</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><th scope="row">${money(r.price, 2)}</th><td>${num(r.q)}</td><td>${money(r.revenue)}</td><td>${hard ? num(r.hours, 1) : money(r.total_cost)}</td></tr>`)}</tbody></table></div>
    ${footnote(t, c, info, spend)}`;
}
// Monopolistic competition: customers at the typed price (or the rivals' average) for different branding budgets
function brandingTable(c, info) {
  const at = Number(store.ui.preview?.price) > 0 ? Number(store.ui.preview.price) : Math.round(100 * rivalsAverage(info)) / 100;
  return html`<h3 class="h4">What branding would do</h3>
      <p class="small">Customers this round at a price of <strong>${money(at, 2)}</strong>. About ${Math.round(100 * c.brand_decay)}% of your brand strength carries over to the next round.</p>
      <div class="scroll"><table class="mini decide-table"><caption class="sr">What different branding budgets would do this round</caption>
        <thead><tr><th scope="col">Spend on branding</th><th scope="col">Customers</th><th scope="col">Brand strength after</th></tr></thead>
        <tbody>${brandTable(c, info, at).map((r) => html`<tr><th scope="row">${money(r.spend)}</th><td>${num(r.q)}</td><td>${num(r.brand)}</td></tr>`)}</tbody></table></div>`;
}

// Past rounds: what the market was like, by game
const avgOf = (list) => { const p = (list || []).map((x) => x.price).filter((x) => x !== null); return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null; };
const CONTEXT = {
  // How many buyers wanted one at the price the student chose
  monopoly: [['Buyers wanted', (info, r) => (r.participated ? num(Math.floor(Math.max(0, info.demand_a - info.demand_b * r.price) + 1e-6)) : '–')]],
  competitive: [['Market price', (info) => money(info.market_price, 2)]],
  oligopoly: [['Buyers', (info) => num(info.buyers)], ['Rivals charged', (_i, r) => money(avgOf(r.rivals), 2)]],
  monopolistic: [['Buyers', (info) => num(info.buyers)], ['Rivals charged', (_i, r) => money(avgOf(r.rivals), 2)]],
};
const nm = (n) => (n === 0 ? 'Practice' : n);

function roundsSoFar(g, c, a) {
  const t = g.session.game_type, made = t !== 'oligopoly', brand = t === 'monopolistic';
  const ctx = CONTEXT[t].filter(([h]) => h !== 'Buyers'); // the full table comes after the attempt
  return html`<details class="card history" open><summary>Your rounds so far</summary><div class="scroll"><table class="mini"><caption class="sr">Your rounds so far</caption>
    <thead><tr><th scope="col">Round</th>${ctx.map(([h]) => html`<th scope="col">${h}</th>`)}<th scope="col">Your price</th>${made ? html`<th scope="col">Made</th>` : ''}<th scope="col">Sold</th>${brand ? html`<th scope="col">Branding</th>` : ''}<th scope="col">Profit</th></tr></thead>
    <tbody>${a.rounds.slice().reverse().map(({ round_no, info, result: r }) => html`<tr><th scope="row">${nm(round_no)}</th>${ctx.map(([, f]) => html`<td>${f(info, r)}</td>`)}<td>${r.participated ? money(r.price, 2) : 'sat out'}</td>${made ? html`<td>${num(r.produced)}</td>` : ''}<td>${num(r.sold)}</td>${brand ? html`<td>${money(r.branding)}</td>` : ''}<td class="${r.profit < 0 ? 'neg' : ''}">${money(r.profit, 2)}</td></tr>`)}</tbody></table></div></details>`;
}

// After an attempt: each choice beside the best one, what to change, and why the best choice is best.
export function review(g, c, a, numbered = false, open = true) {
  if (hasPartners(g.session.game_type)) {
    if (!a.rounds.length) return '';
    return html`<details class="card partner-review" data-key="rev-${a.id}" ${open ? 'open' : ''}><summary>${numbered ? `Attempt ${a.attempt_no}: ${earned(g.session.game_type, a.profit)}${a.status === 'incomplete' ? ', incomplete' : ''}` : 'Look back at the game'}</summary>${partnerReview(g, c, a)}</details>`;
  }
  const t = g.session.game_type, ctx = CONTEXT[t], brand = t === 'monopolistic';
  if (!a.rounds.length) return '';
  const amount = (q, price) => (t === 'oligopoly' ? money(price, 2) : `${num(q)} at ${money(price, 2)}`);
  const said = (r) => (r.participated ? amount(r.produced, r.price) : 'Sat out');
  const bestSaid = (b) => (b.participate ? amount(b.quantity, b.price) : 'Sit out');
  return html`<details class="card" data-key="rev-${a.id}" ${open ? 'open' : ''}><summary>${numbered ? `Attempt ${a.attempt_no}: ${a.score === null || a.score === undefined ? '' : `${num(a.score, 1)}%`}` : 'Round by round'}</summary>
    ${costLine(g, c, a.rounds[0].info)}
    ${brand ? referenceBlock(c, a) : ''}
    ${brand ? html`<p class="small">In this table, "best choice" is the best price and output with the brand strength you had that round.</p>` : ''}
    <div class="copyable"><div class="scroll"><table class="mini review ${brand ? 'tight' : ''}"><caption class="sr">Attempt ${a.attempt_no}, round by round</caption><thead><tr><th scope="col">Round</th>${ctx.map(([h]) => html`<th scope="col">${h}</th>`)}<th scope="col">Your ${t === 'oligopoly' ? 'price' : 'choice'}</th><th scope="col">Sold</th>${brand ? html`<th scope="col">Branding</th>` : ''}<th scope="col">Revenue</th><th scope="col">Cost</th><th scope="col">Your profit</th>
      <th scope="col">Best ${t === 'oligopoly' ? 'price' : 'choice'}</th><th scope="col">Best profit</th></tr></thead>
      <tbody>${a.rounds.map(({ round_no, info, result: r, review: v }) => html`<tr><th scope="row">${nm(round_no)}</th>${ctx.map(([, f]) => html`<td>${f(info, r)}</td>`)}<td>${said(r)}</td><td>${num(r.sold)}</td>${brand ? html`<td>${money(r.branding)}</td>` : ''}<td>${money(r.revenue, 2)}</td><td>${money(r.total_cost, 2)}</td><td class="${r.profit < 0 ? 'neg' : ''}">${money(r.profit, 2)}</td>
        ${v ? html`<td>${bestSaid(v.best)}</td><td>${money(v.best.profit, 2)}</td>` : ''}</tr>`)}</tbody></table></div>${copyButton()}</div>
    ${t === 'oligopoly' && a.rounds[0].review ? priceComparison(a) : ''}
    <h2 class="h3">How to do better</h2>
    <ul class="why">${a.rounds.map(({ round_no, info, hint, review: v }) => (v ? html`<li><strong>${round_no === 0 ? 'Practice' : `Round ${round_no}`}.</strong> ${hint} ${v.why || explainBest(t, c, info, v.best)}</li>` : ''))}</ul>
  </details>`;
}

// Oligopoly: the student's price beside two classic answers
function priceComparison(a) {
  return html`<h2 class="h3">Your price beside two reference prices</h2>
    <p><strong>Everyone does their best:</strong> the price at which no firm gains by changing its own price (the Nash equilibrium). <strong>Highest joint profit:</strong> the price that would earn all firms together the most. It is hard to keep, because each firm gains by charging a little less than the others.</p>
    <div class="scroll"><table class="mini review"><caption class="sr">Your price, the Nash price and the joint-profit price, by round</caption>
      <thead><tr><th scope="col">Round</th><th scope="col">Your price</th><th scope="col">Rivals' average price</th><th scope="col">Everyone does their best</th><th scope="col">Highest joint profit</th></tr></thead>
      <tbody>${a.rounds.map(({ round_no, result: r, review: v }) => (v ? html`<tr><th scope="row">${nm(round_no)}</th><td>${r.participated ? money(r.price, 2) : 'Sat out'}</td><td>${money(avgOf(r.rivals), 2)}</td><td>${money(v.nash_price, 2)}</td><td>${money(v.joint_price, 2)}</td></tr>` : ''))}</tbody></table></div>`;
}

// Monopolistic competition: the plan the score is compared with. Branding pays off later, so it is judged over the whole game.
function referenceBlock(c, a) {
  const rows = a.rounds.filter((r) => r.round_no > 0 && r.review?.reference);
  if (!rows.length) return '';
  const ref = rows.map((r) => r.review.reference), sum = (list) => list.reduce((x, y) => x + y, 0);
  const spent = ref.filter((x) => x.branding > 0).length, each = Math.max(...ref.map((x) => x.branding));
  return html`<h2 class="h3">The plan your score is compared with</h2>
    <p>${spent ? `Spend ${money(each)} on branding in each of the first ${spent} rounds${spent < c.rounds ? ', then nothing, because a brand is worth nothing after the last round' : ''}.` : 'Spend nothing on branding.'} Each round, set the price and output that would be best if rivals kept last round's prices. Against your rivals, that plan earned <strong>${money(sum(ref.map((x) => x.profit)), 2)}</strong>${rows.length < c.rounds ? ` in the ${rows.length} rounds you played` : ''}. You earned <strong>${money(sum(rows.map((r) => r.result.profit)), 2)}</strong> and spent ${money(sum(rows.map((r) => r.result.branding || 0)))} on branding; the plan spent ${money(sum(ref.map((x) => x.branding)))}.</p>
    <details class="rivals"><summary>See the plan round by round</summary><div class="scroll"><table class="mini review"><caption class="sr">Your choices beside the plan, by round</caption>
      <thead><tr><th scope="col">Round</th><th scope="col">Your branding</th><th scope="col">Plan: branding</th><th scope="col">Your profit</th><th scope="col">Plan: choice</th><th scope="col">Plan: profit</th></tr></thead>
      <tbody>${rows.map(({ round_no, result: r, review: v }) => html`<tr><th scope="row">${round_no}</th><td>${money(r.branding || 0)}</td><td>${money(v.reference.branding)}</td><td class="${r.profit < 0 ? 'neg' : ''}">${money(r.profit, 2)}</td><td>${v.reference.price === null ? 'Sit out' : `${num(v.reference.quantity)} at ${money(v.reference.price, 2)}`}</td><td>${money(v.reference.profit, 2)}</td></tr>`)}</tbody></table></div></details>`;
}

// ---------------------------------------------------------------------------
// Actions

const act = (body) => (store.game.trial ? soloDemoAct(body) : playAssignment({ session_id: store.game.session.id, ...body }));

function show(solo, message) {
  store.ui.soloActAt = Date.now();
  store.ui.preview = null; store.ui.pg = null;
  const { reflection } = store.game; // the questions open as soon as one attempt is finished
  const ready = solo.attempts.some((a) => a.status === 'submitted');
  setState({ game: { ...store.game, solo, ...(reflection ? { reflection: { ...reflection, ready } } : {}) } });
  if (message) announce(message);
  focusHeading();
}
on('solo-start', async () => {
  store.ui.soloMoved = null;
  const { solo } = await act({ action: 'start' });
  show(solo);
});
export async function submitSolo(decision) {
  const g = store.game, t = g.session.game_type, partners = hasPartners(t);
  const a = activeOf(g);
  // The buttons of the next round appear where this round's were: the second half of a double-click must not press them.
  if (partners && Date.now() - (store.ui.soloActAt || 0) < 400) return;
  const played = a.round_no;
  const r = await act({ action: 'decide', attempt_id: a.id, round_no: played, decision });
  const now = r.solo.attempts.find((x) => x.id === a.id);
  if (r.played === false) {
    store.ui.soloMoved = 'That round was already played, perhaps in another tab, so nothing was changed. This is where you are now.';
    show(r.solo, store.ui.soloMoved);
    return;
  }
  store.ui.soloMoved = null;
  const done = now?.rounds[now.rounds.length - 1];
  const c = g.session.config;
  const next = now?.status !== 'active' ? 'The assignment is finished and submitted.' : partners ? `Now: ${partnerWhere(t, c, now.info)}.` : `${cap(roundName(now.round_no, c).replace(/ of .*/, ''))} is open.`;
  show(r.solo, partners ? `${partnerSpoken(t, c, done.result)} ${next}` : `${played === 0 ? 'Practice round' : `Round ${played}`} result: ${spokenResult(t, done?.result || {})} ${next}`);
}
