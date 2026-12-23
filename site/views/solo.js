// Assignment mode, student side: instructions, one round at a time at the student's own pace, then the review.
// The server plays the rounds; this file only shows what it sends back.
import { html, store, setState, on, announce, money, num } from '../lib/dom.js';
import { playAssignment } from '../lib/api.js';
import { GAME_LABELS, GAME_INFO, roundTable } from '../lib/games.js';
import { attemptLimit } from '../lib/engine.js';
import { explainBest, soloConfig, withCosts } from '../lib/solo.js';
import { fmtDue } from '../lib/due.js';
import { soloDemoAct } from '../lib/demo.js';
import { decisionPanel, lastResult, spokenResult } from './panels.js';
import { copyButton } from '../lib/tables.js';
import { scene } from './scenes.js';
import { focusHeading } from '../app.js';

const activeOf = (g) => g.solo?.attempts.find((a) => a.status === 'active');
export const roundName = (n, c) => (n === 0 ? 'practice round' : `round ${n} of ${c.rounds}`);
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** "Monopoly, round 3 of 8" for the page title */
export function soloTitle(g, c) {
  const a = activeOf(g);
  return a ? `${g.session.title}, ${roundName(a.round_no, c)}` : g.session.title;
}

// ---------------------------------------------------------------------------
// What to know before starting (every kind of assignment)

export function assignmentFacts(g, c) {
  const t = g.session.game_type;
  const limit = g.session.attempt_limit !== undefined ? g.session.attempt_limit : attemptLimit(c);
  const solo = !!g.solo;
  const many = c.product_plural;
  const goal = {
    monopoly: `Earn as much profit as you can over ${c.rounds} rounds. You are the only seller. What buyers want changes every round.`,
    competitive: `Earn as much profit as you can over ${c.rounds} rounds. The market price changes every round. You decide how many ${many} to make, or whether to open at all.`,
    costs: 'Work out how much a firm should make at each price.',
    pd_tournament: 'Write a strategy that earns as many points as it can against the other strategies.',
  }[t];
  const graded = t === 'costs' ? 'At each price, by how close your profit is to the best possible. Your score is the average, from 0 to 100.'
    : t === 'pd_tournament' ? (c.grade_by === 'completion'
      ? `You get 100 for submitting a strategy that runs.${c.rank_bonus > 0 ? ` The best strategies earn up to ${c.rank_bonus} bonus points.` : ''} A draft that you never submit earns 0.`
      : 'By the points your strategy earns in the tournament.')
    : c.grade_by === 'completion' ? 'For finishing. Playing every scored round earns 100. Rounds you do not play earn 0.'
    : t === 'monopoly' ? 'Your score is your total profit as a share of the best possible total. It goes from 0 to 100. Rounds you do not play earn 0.'
    : 'Each round is scored from 0 to 100 by how close your profit is to the best possible. Your score is the average. Rounds you do not play earn 0.';
  const time = solo ? `About ${5 + 2 * c.rounds} minutes. There is no time limit, and you can take breaks.` : t === 'costs' ? 'About 45 minutes. There is no time limit, and you can take breaks.' : 'About 30 minutes. There is no time limit, and you can take breaks.';
  const rows = [
    ['Goal', goal],
    ['How it is graded', graded],
    ['Time', time],
    ...(t === 'pd_tournament' ? [] : [['Attempts', limit === null ? 'As many as you like. Your best score counts.' : limit === 1 ? 'One.' : `Up to ${limit}. Your best score counts.`]]),
    ...(solo ? [[c.scenarios > 1 ? 'Your numbers' : 'Answers', `${c.scenarios > 1 ? `Most classmates have different numbers from yours. ${newNumbers(g, c)} ` : ''}You see the best answers after each attempt.`]] : []),
    ...(solo && c.practice ? [['Practice', 'You start with one practice round. It is not scored.']] : []),
    ['Due', g.session.closes_at ? `${fmtDue(g.session.closes_at)}${g.session.extended ? ' (your extension)' : ''}` : 'No due date.'],
    ['Saving', solo ? 'Your work is saved after each round. You can leave and come back on any device.' : 'Your work is saved as you go. You can leave and come back on any device.'],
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
const newNumbers = (g, c) => (c.scenarios > 1 ? `Each attempt has new numbers: ${costsVary(c) ? 'your costs and ' : ''}${g.session.game_type === 'monopoly' ? 'what buyers want' : 'the market prices'}.` : 'Each attempt has the same numbers.');

// ---------------------------------------------------------------------------
// The page

export function renderSolo(g, c) {
  const a = activeOf(g);
  if (a) return playing(g, c, a);
  const sl = g.solo;
  const done = sl.attempts;
  const kicker = g.session.title.startsWith(GAME_LABELS[g.session.game_type]) ? '' : html`<p class="kicker">${GAME_LABELS[g.session.game_type]}</p>`;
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
      <p class="small">Total profit: <strong>${money(best.profit, 2)}</strong>${best.status === 'incomplete' ? html` · <strong>Incomplete</strong>: you played ${best.played} of ${c.rounds} rounds before the due date. The rest earned 0.` : ''}</p></div></div>
    ${sl.can_start ? html`<p>${sl.limit === null ? 'You can try again as often as you like.' : `You have ${sl.limit - sl.used} more ${sl.limit - sl.used === 1 ? 'attempt' : 'attempts'}.`} Your best score counts. ${newNumbers(g, c)}</p>${startBtn}`
      : sl.open ? html`<p>You have used ${sl.limit === 1 ? 'your attempt' : `all ${sl.limit} attempts`}. This assignment is submitted. There is nothing else to do.</p>` : html`<p>This assignment is closed.</p>`}
    ${done.slice().reverse().map((x) => review(g, c, x, done.length > 1, x === last))}`;
}

function playing(g, c, a) {
  const s = g.session;
  const n = a.round_no;
  // The market screens of the live game, given this attempt's round.
  const info = a.info;
  const c0 = attemptConfig(g, c, info);
  const c1 = s.game_type === 'monopoly' ? { ...c0, demand_a: info.demand_a, demand_b: info.demand_b } : c0;
  const results = a.rounds.map((r) => ({ ...r.result, round_no: r.round_no }));
  const g1 = { ...g, soloRound: n, assignment: info, results, public: [],
    session: { ...s, status: 'running', stage: 'decide', round_no: n }, me: { ...g.me, required: true, is_captain: true, decision: null } };
  const moved = store.ui.soloMoved;
  return html`${s.title.startsWith(GAME_LABELS[s.game_type]) ? '' : html`<p class="kicker">${GAME_LABELS[s.game_type]}</p>`}
    <h1>${s.title}: ${roundName(n, c)}</h1>
    <p class="solo-progress">${n === 0 ? 'This round is for practice. It is not scored.' : html`Attempt ${a.attempt_no}. Profit so far: <strong>${money(a.profit, 2)}</strong>.`} There is no time limit. Your work is saved after each round.</p>
    ${n === 0 ? '' : html`<progress class="rounds" max="${c.rounds}" value="${n - 1}" aria-label="Scored rounds played">${n - 1} of ${c.rounds}</progress>`}
    ${moved ? html`<p class="note">${moved}</p>` : ''}
    <div class="live-grid">
      <div class="col-main">
        <section class="decide card"><h2>${n === 0 ? 'Practice: ' : ''}Set your price and quantity</h2>
          ${costLine(g, c, info)}
          ${decisionTable(s.game_type, s.game_type === 'monopoly' ? c1 : { ...c1, market_price: info.market_price })}
          ${decisionPanel(g1, c1)}</section>
      </div>
      <div class="col-side">${results.length ? html`${lastResult(g1, c1)}${roundsSoFar(g, c, a)}` : ''}</div>
    </div>
    <details class="rules-drawer"><summary>Rules and grading</summary>${rules(g, c0)}${assignmentFacts(g, c)}</details>`;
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
      <tbody>${rows.map((r) => html`<tr><th scope="row">${r.q}</th>${mono ? html`<td>${money(r.price, 2)}</td>` : ''}<td>${money(r.revenue, 0)}</td>${costs ? html`<td>${money(r.total_cost, 0)}</td>${mono ? html`<td>${money(r.marginal_revenue, 2)}</td>` : ''}<td>${money(r.marginal_cost, 2)}</td>` : ''}</tr>`)}</tbody></table></div>`;
}

// Past rounds: the market price, or how many buyers wanted one at the price the student chose
const marketCell = (t, info, r) => (t !== 'monopoly' ? money(info.market_price, 2) : r.participated ? num(Math.floor(Math.max(0, info.demand_a - info.demand_b * r.price) + 1e-6)) : '–');
const marketHead = (t) => (t === 'monopoly' ? 'Buyers wanted' : 'Market price');
const nm = (n) => (n === 0 ? 'Practice' : n);

function roundsSoFar(g, c, a) {
  const t = g.session.game_type;
  return html`<details class="card history" open><summary>Your rounds so far</summary><div class="scroll"><table class="mini"><caption class="sr">Your rounds so far</caption>
    <thead><tr><th scope="col">Round</th><th scope="col">${marketHead(t)}</th><th scope="col">Your price</th><th scope="col">Made</th><th scope="col">Sold</th><th scope="col">Profit</th></tr></thead>
    <tbody>${a.rounds.slice().reverse().map(({ round_no, info, result: r }) => html`<tr><th scope="row">${nm(round_no)}</th><td>${marketCell(t, info, r)}</td><td>${r.participated ? money(r.price, 2) : 'sat out'}</td><td>${num(r.produced)}</td><td>${num(r.sold)}</td><td class="${r.profit < 0 ? 'neg' : ''}">${money(r.profit, 2)}</td></tr>`)}</tbody></table></div></details>`;
}

// After an attempt: each choice beside the best one, what to change, and why the best choice is best.
export function review(g, c, a, numbered = false, open = true) {
  const t = g.session.game_type;
  if (!a.rounds.length) return '';
  const said = (r) => (r.participated ? `${num(r.produced)} at ${money(r.price, 2)}` : 'Sat out');
  const bestSaid = (b) => (b.participate ? `${num(b.quantity)} at ${money(b.price, 2)}` : 'Sit out');
  return html`<details class="card" data-key="rev-${a.id}" ${open ? 'open' : ''}><summary>${numbered ? `Attempt ${a.attempt_no}: ${a.score === null || a.score === undefined ? '' : `${num(a.score, 1)}%`}` : 'Round by round'}</summary>
    ${costLine(g, c, a.rounds[0].info)}
    <div class="copyable"><div class="scroll"><table class="mini review"><caption class="sr">Attempt ${a.attempt_no}, round by round</caption><thead><tr><th scope="col">Round</th><th scope="col">${marketHead(t)}</th><th scope="col">Your choice</th><th scope="col">Sold</th><th scope="col">Revenue</th><th scope="col">Cost</th><th scope="col">Your profit</th>
      <th scope="col">Best choice</th><th scope="col">Best profit</th></tr></thead>
      <tbody>${a.rounds.map(({ round_no, info, result: r, review: v }) => html`<tr><th scope="row">${nm(round_no)}</th><td>${marketCell(t, info, r)}</td><td>${said(r)}</td><td>${num(r.sold)}</td><td>${money(r.revenue, 2)}</td><td>${money(r.total_cost, 2)}</td><td class="${r.profit < 0 ? 'neg' : ''}">${money(r.profit, 2)}</td>
        ${v ? html`<td>${bestSaid(v.best)}</td><td>${money(v.best.profit, 2)}</td>` : ''}</tr>`)}</tbody></table></div>${copyButton()}</div>
    <h2 class="h3">How to do better</h2>
    <ul class="why">${a.rounds.map(({ round_no, info, hint, review: v }) => (v ? html`<li><strong>${round_no === 0 ? 'Practice' : `Round ${round_no}`}.</strong> ${hint} ${explainBest(t, c, info, v.best)}</li>` : ''))}</ul>
  </details>`;
}

// ---------------------------------------------------------------------------
// Actions

const act = (body) => (store.game.trial ? soloDemoAct(body) : playAssignment({ session_id: store.game.session.id, ...body }));

function show(solo, message) {
  store.ui.soloActAt = Date.now();
  store.ui.preview = null;
  setState({ game: { ...store.game, solo } });
  if (message) announce(message);
  focusHeading();
}
on('solo-start', async () => {
  store.ui.soloMoved = null;
  const { solo } = await act({ action: 'start' });
  show(solo);
});
export async function submitSolo(decision) {
  const g = store.game;
  const a = activeOf(g);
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
  const next = now?.status === 'active' ? `${cap(roundName(now.round_no, g.session.config).replace(/ of .*/, ''))} is open.` : 'The assignment is finished and submitted.';
  show(r.solo, `${played === 0 ? 'Practice round' : `Round ${played}`} result: ${spokenResult(g.session.game_type, done?.result || {})} ${next}`);
}
