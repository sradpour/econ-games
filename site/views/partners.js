// Strategy games as assignments, student side: the repeated prisoner's dilemma, public goods and the commons with
// computer partners. solo.js shows the page around these: instructions, attempts, scores.
import { html, raw, store, money, num } from '../lib/dom.js';
import { potTable, lakeTable, equationNote } from '../lib/games.js';
import { lineChart } from '../lib/chart.js';
import { payoffMatrix, moveStrip } from './panels.js';
import { lakeBlock, poolBlock } from './commons.js';

const sum = (list) => list.reduce((s, x) => s + x, 0);
const mean = (list) => (list.length ? sum(list) / list.length : null);
const flat = (v, d) => num(v, Number.isInteger(Math.round(v * 100) / 100) ? 0 : d);
const andList = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const simple = (c) => c.variant === 'simple';
const MOVE = { C: 'cooperated', D: 'defected' };
const who = (t, c) => (t === 'commons' && !simple(c) ? 'Fisher' : 'Player');

/** What a student earns, in the game's own unit. */
export function earned(t, v) {
  if (t === 'commons') return money(v, Number.isInteger(v) ? 0 : 2);
  const unit = t === 'pd_live' ? 'point' : 'token';
  return `${flat(v, 1)} ${Number(v) === 1 ? unit : `${unit}s`}`;
}
export const partnerRounds = (c) => c.rounds_no_punish + c.rounds_punish;

/** Where the student is: "partner 2 of 5, round 3" */
export function partnerWhere(t, c, info) {
  if (info.practice) return t === 'commons' && !simple(c) ? 'practice season' : 'practice round';
  if (t === 'pd_live') return `${info.matches > 1 ? `partner ${info.match} of ${info.matches}, ` : ''}round ${info.round_in_match}`;
  if (t === 'public_goods') return `round ${info.round_no} of ${partnerRounds(c)}${info.stage === 'punish' ? ', deductions' : ''}`;
  if (simple(c)) return `round ${info.round_no} of ${c.rounds}`;
  return `${info.matches > 1 ? `fishing game ${info.match} of ${info.matches}, ` : ''}season ${info.season}`;
}

// ---------------------------------------------------------------------------
// Before starting

export const PARTNER_FACTS = {
  pd_live: (c) => `Earn as many points as you can with ${c.matches === 1 ? 'one computer partner' : `each of ${c.matches} computer partners`}.`,
  public_goods: (c) => `Earn as many tokens as you can over ${partnerRounds(c)} rounds. You share a pot with ${c.group_size - 1} computer ${c.group_size === 2 ? 'player' : 'players'}.`,
  commons: (c) => (simple(c) ? `Earn as much as you can over ${c.rounds} rounds. You share a pool with ${c.group_size - 1} computer ${c.group_size === 2 ? 'player' : 'players'}.`
    : `Earn as much as you can from ${c.matches === 1 ? 'one fishing game' : `${c.matches} fishing games`}. You share a lake with ${c.group_size - 1} computer ${c.group_size === 2 ? 'player' : 'players'}.`),
};
export function partnerMinutes(t, c) {
  const steps = t === 'pd_live' ? 0.4 * c.matches * (c.min_rounds + c.max_rounds) / 2 : t === 'public_goods' ? c.rounds_no_punish + 2 * c.rounds_punish : simple(c) ? c.rounds : c.matches * (c.min_seasons + c.max_seasons) / 2;
  return Math.max(10, 5 * Math.ceil((5 + 0.7 * steps) / 5));
}

// ---------------------------------------------------------------------------
// One decision

/** The decision card and the side column. key = something new for every step, so no form keeps old numbers. */
export function partnerRound(g, c, a) {
  const t = g.session.game_type, info = a.info;
  const main = t === 'pd_live' ? pdMove(c, info, a) : t === 'public_goods' ? (info.stage === 'punish' ? deductions(c, info, a) : contribute(c, info, a)) : simple(c) ? extractOrWait(c, info) : fish(c, info, a);
  const last = a.rounds[a.rounds.length - 1];
  return html`<div class="live-grid partner-round">
      <div class="col-main"><section class="decide card">${main}</section></div>
      <div class="col-side">${last ? html`${lastStep(t, c, last, info)}${soFar(t, c, a, info)}` : ''}</div></div>`;
}
const footnote = (t, c) => { const text = equationNote(t, c); return text ? html`<p class="footnote">As an equation: ${text}</p>` : ''; };
const button = (info) => (info.practice ? 'Submit practice' : 'Submit');

function pdMove(c, info) {
  const n = info.history.length;
  return html`<h2>${info.practice ? 'Practice: your' : 'Your'} move</h2>
    <p>${info.practice ? 'Your practice partner is a computer player.' : n ? `Partner ${info.match} is a computer player.` : `Partner ${info.match} is new. It is a computer player, not a classmate.`}</p>
    ${payoffMatrix(c)}
    <div class="pd-buttons">
      <button type="button" class="pd c" data-action="pd-move" data-move="C">Cooperate</button>
      <button type="button" class="pd d" data-action="pd-move" data-move="D">Defect</button></div>
    ${n ? html`<div class="strip-wrap"><p class="small muted">Your rounds with partner ${info.match} so far (C = cooperate, D = defect)</p>${moveStrip(info.history.map((h) => h.you).join(''), info.history.map((h) => h.them).join(''), 'You', 'Partner')}</div>` : ''}`;
}

const mates = (info, all) => all.filter((l) => l !== info.label);
const letters = (n) => Array.from({ length: n }, (_, i) => 'ABCDEFGHIJ'[i]);
function groupLine(t, c, info) {
  const others = mates(info, letters(info.group_size));
  return html`<p>You are <strong>${who(t, c)} ${info.label}</strong>. ${others.length === 1 ? `${who(t, c)} ${others[0]} is a computer player` : `${who(t, c)}s ${andList(others)} are computer players`}, not ${others.length === 1 ? 'a classmate' : 'classmates'}.</p>`;
}

function contribute(c, info, a) {
  const tbl = potTable(c), typed = store.ui.pg?.contribution, first = info.phase === 2 && !info.practice && (info.round_no === c.rounds_no_punish + 1);
  return html`<h2>${info.practice ? 'Practice: how' : 'How'} many tokens will you put in the pot?</h2>
    ${first && c.rounds_no_punish ? html`<p class="note"><strong>Part 2 starts now.</strong> After everyone has put tokens in, you see what each player put in, and everyone can give deduction points. Each point costs the giver ${c.punish_cost} and takes ${c.punish_impact} from the player who gets it.</p>` : ''}
    ${groupLine('public_goods', c, info)}
    <p class="small">What you would earn this round${info.phase === 2 ? ', before any deductions' : ''}:</p>
    <div class="scroll"><table class="mini decide-table"><caption class="sr">What you would earn, by what you and the others put in</caption>
      <thead><tr><th scope="col">You put in</th>${tbl.others.map((o) => html`<th scope="col">If the others put in ${o} each</th>`)}</tr></thead>
      <tbody>${tbl.rows.map((r) => html`<tr><th scope="row">${r.mine}</th>${r.earn.map((e) => html`<td>${flat(e, 1)}</td>`)}</tr>`)}</tbody></table></div>
    ${footnote('public_goods', c)}
    <form class="partner-form" data-action="submit-contribution" data-key="pg-${a.id}-${a.round_no}">
      <div class="field"><label for="contribution">Tokens to put in (0 to ${c.endowment})</label>
        <input id="contribution" name="contribution" type="number" inputmode="numeric" min="0" max="${c.endowment}" step="1" required value="" data-input="pg-slide" aria-describedby="contribution_h">
        <span class="help" id="contribution_h">${typed >= 0 && typed <= c.endowment && store.ui.pg?.typed ? `You keep ${c.endowment - typed} of your ${c.endowment} tokens.` : `You keep the rest of your ${c.endowment} tokens.`}</span></div>
      <button class="primary big" type="submit">${button(info)}</button></form>`;
}

function deductions(c, info, a) {
  const pts = store.ui.pg?.points || {}, used = sum(Object.values(pts).map((x) => Number(x) || 0));
  return html`<h2>Will you give any deduction points?</h2>
    <p>You put in <strong>${info.your_contribution}</strong>. The pot was <strong>${info.group_total}</strong>, so you have earned <strong>${flat(info.base_earnings, 1)}</strong> so far this round.</p>
    <form class="punish partner-form" data-action="submit-punish" data-key="pun-${a.id}-${a.round_no}">
      <div class="scroll"><table class="mini"><caption class="sr">What each computer player put in, and your deduction points</caption><thead><tr><th scope="col">Computer player</th><th scope="col">Put in</th><th scope="col">Your points</th></tr></thead><tbody>
        ${info.others.map((o) => html`<tr><th scope="row">Player ${o.label}</th><td>${o.contribution}</td>
          <td><input type="number" inputmode="numeric" name="p_${o.label}" min="0" max="${c.max_punish_points}" step="1" value="0" data-input="pg-points" aria-label="Deduction points for player ${o.label}"></td></tr>`)}</tbody></table></div>
      <p class="${used > c.max_punish_points ? 'neg' : ''}">Points used: ${used} of ${c.max_punish_points}. They cost you ${flat(used * c.punish_cost, 1)} and take ${flat(used * c.punish_impact, 1)} from the others.</p>
      <button class="primary big" type="submit">${used ? 'Submit' : 'Submit without giving points'}</button></form>
    <p class="small muted">Each point costs you ${c.punish_cost} and takes ${c.punish_impact} from that player. The computer players are choosing too.</p>`;
}

function fish(c, info, a) {
  const rows = lakeTable(c, info.stock, info.capacity), typed = store.ui.pg?.catch;
  return html`<h2>${info.practice ? 'Practice: how' : 'How'} many fish will you catch?</h2>
    ${lakeBlock({ ...info, matches: 1 })}
    ${groupLine('commons', c, info)}
    <p class="small">What happens to the lake if all ${info.group_size} of you catch the same number:</p>
    <div class="scroll"><table class="mini decide-table"><caption class="sr">The lake next season, if everyone catches the same number</caption>
      <thead><tr><th scope="col">If everyone catches</th><th scope="col">Caught in all</th><th scope="col">Left in the lake</th><th scope="col">Fish next season</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><th scope="row">${r.each}</th><td>${r.caught}</td><td>${r.left}</td><td>${r.empty ? html`<strong class="neg">0, lake is empty</strong>` : r.next}</td></tr>`)}</tbody></table></div>
    ${footnote('commons', c)}
    <form class="partner-form" data-action="submit-catch" data-key="lake-${a.id}-${a.round_no}">
      <div class="field"><label for="catch">Fish to catch (0 to ${c.max_catch})</label>
        <input id="catch" name="catch" type="number" inputmode="numeric" min="0" max="${c.max_catch}" step="1" required value="" data-input="catch-slide" aria-describedby="catch_h">
        <span class="help" id="catch_h">${typed >= 0 && store.ui.pg?.typed ? `You earn ${money(typed * c.fish_price, 2)}${typed > info.stock ? ', if there are enough fish' : ''}.` : `Each fish earns you ${money(c.fish_price, 2)}.`}</span></div>
      <button class="primary big" type="submit">${button(info)}</button></form>`;
}

function extractOrWait(c, info) {
  const n = info.group_size, all = info.pool * info.multiplier / n;
  const cell = (v) => money(v, Number.isInteger(v) ? 0 : 2);
  const ks = Array.from({ length: n }, (_, k) => k); // how many of the others extract
  return html`<h2>${info.practice ? 'Practice: extract' : 'Extract'} or wait?</h2>
    ${poolBlock(info)}
    ${groupLine('commons', c, info)}
    <div class="scroll"><table class="mini decide-table"><caption>What you would get</caption>
      <thead><tr><td></td>${ks.map((k) => html`<th scope="col">${k === 0 ? 'Nobody else extracts' : k === 1 ? '1 other extracts' : `${k} others extract`}</th>`)}</tr></thead>
      <tbody><tr><th scope="row">You wait</th>${ks.map((k) => html`<td>${cell(k === 0 ? all : 0)}</td>`)}</tr>
        <tr><th scope="row">You extract</th>${ks.map((k) => html`<td>${cell(Math.round((100 * info.pool) / (k + 1)) / 100)}</td>`)}</tr></tbody></table></div>
    <div class="pd-buttons">
      <button type="button" class="pd c" data-action="commons-choice" data-choice="wait">Wait</button>
      <button type="button" class="pd d" data-action="commons-choice" data-choice="extract">Extract</button></div>`;
}

// ---------------------------------------------------------------------------
// What just happened, and the rounds so far

/** One step's outcome in a sentence or two, on the page and for screen readers. */
export function partnerSpoken(t, c, r) {
  if (t === 'pd_live') return `You ${MOVE[r.you]} and your partner ${MOVE[r.them]}. You earned ${earned(t, r.points)}.${r.match_over ? ` That was the last of ${r.match_length} rounds with this partner.` : ''}`;
  if (t === 'public_goods') {
    if (r.before_deductions) return `You put in ${r.contribution} and the pot was ${r.group_total}. You have earned ${flat(r.base_earnings, 1)} so far this round.`;
    const cut = r.punishment_round ? (r.points_received || r.points_given ? ` ${r.points_received ? `Others gave you ${r.points_received} deduction ${r.points_received === 1 ? 'point' : 'points'}, which cost you ${flat(r.deduction, 1)}.` : 'Nobody gave you deduction points.'}${r.points_given ? ` The points you gave cost you ${flat(r.cost_of_punishing, 1)}.` : ''}` : ' Nobody gave you deduction points.') : '';
    return `You put in ${r.contribution} and the others put in ${andList(r.others.map((o) => o.contribution))}.${cut} You earned ${earned(t, r.earnings)}.`;
  }
  if (r.variant === 'simple') return `You ${r.choice === 'wait' ? 'waited' : 'extracted'}. ${r.extractors === 0 ? 'Everyone waited, so the pool grew.' : `${r.extractors} of ${r.group_size} extracted.`} You earned ${earned(t, r.earnings)}.`;
  return `You caught ${r.catch}${r.requested > r.catch ? ` of the ${r.requested} you asked for` : ''}, and the others caught ${andList(r.others.map((o) => o.catch))}. ${r.stock_next === 0 ? 'The lake is empty.' : `${r.stock_left} fish were left, so ${r.stock_next} are in the lake next season.`} You earned ${earned(t, r.earnings)}.${r.match_over ? ` That fishing game is over after ${r.match_length} ${r.match_length === 1 ? 'season' : 'seasons'}.` : ''}`;
}
function lastStep(t, c, last, info) {
  const r = last.result, practice = last.info.practice;
  if (r.before_deductions) return ''; // the decision card already shows it
  const next = !r.match_over ? '' : t === 'pd_live' ? 'You have a new partner now.' : 'The lake is full again.';
  return html`<section class="card result-card"><h2>${practice ? 'Practice result' : t === 'pd_live' ? `Last round${r.match_over ? ` with partner ${r.match}` : ''}` : t === 'commons' && !simple(c) ? `Season ${r.season}${r.match_over ? ` of fishing game ${r.match}` : ''}` : `Round ${last.info.round_no}`}</h2>
    <p>${partnerSpoken(t, c, r)} ${next}</p>${practice ? html`<p class="small muted">Practice does not count. The real game starts now.</p>` : ''}
    ${t === 'public_goods' && !practice && info.phase === 1 && info.round_no > 1 ? html`<p class="small">Others put in: ${r.others.map((o) => `Player ${o.label} ${o.contribution}`).join(', ')}.</p>` : ''}</section>`;
}

const done = (a) => a.rounds.filter((r) => r.round_no > 0 && !r.result.before_deductions);
const byMatch = (a) => { const out = []; for (const r of done(a)) (out[r.result.match - 1] ||= []).push(r); return out; };
const others = (r) => mean(r.others.map((o) => o.contribution));

function soFar(t, c, a, info) {
  const rounds = done(a);
  if (!rounds.length) return '';
  const table = (caption, head, rows) => html`<details class="card history" open><summary>${caption}</summary><div class="scroll"><table class="mini"><caption class="sr">${caption}</caption><thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
  if (t === 'pd_live') return table('Your partners so far', ['Partner', 'Rounds', 'Your points'], byMatch(a).map((rs, i) => html`<tr><th scope="row">${i + 1}</th><td>${rs.length}</td><td>${flat(sum(rs.map((r) => r.result.points)), 1)}</td></tr>`));
  if (t === 'public_goods') return table('Your rounds so far', ['Round', 'You put in', "Others' average", 'Deductions', 'You earned'], rounds.slice().reverse().map(({ info: i, result: r }) => html`<tr><th scope="row">${i.round_no}</th><td>${r.contribution}</td><td>${num(others(r), 1)}</td><td>${r.punishment_round ? flat(r.deduction + r.cost_of_punishing, 1) : '–'}</td><td>${flat(r.earnings, 1)}</td></tr>`));
  if (simple(c)) return table('Your rounds so far', ['Round', 'You', 'Extracted', 'You earned'], rounds.slice().reverse().map(({ info: i, result: r }) => html`<tr><th scope="row">${i.round_no}</th><td>${r.choice === 'wait' ? 'Waited' : 'Extracted'}</td><td>${r.extractors} of ${r.group_size}</td><td>${money(r.earnings, 2)}</td></tr>`));
  const now = (byMatch(a)[info.match - 1] || []).slice().reverse(), before = byMatch(a).slice(0, info.match - 1);
  return html`${now.length ? table('This fishing game', ['Season', 'Fish at start', 'You', 'Others', 'Fish next season'], now.map(({ result: r }) => html`<tr><th scope="row">${r.season}</th><td>${r.stock_start}</td><td>${r.catch}</td><td>${r.others.map((o) => o.catch).join(', ')}</td><td>${r.stock_next}</td></tr>`)) : ''}
    ${before.length ? html`<p class="small">${before.map((rs, i) => `Fishing game ${i + 1}: you earned ${money(sum(rs.map((r) => r.result.earnings)), 2)} in ${rs.length} seasons.`).join(' ')}</p>` : ''}`;
}

// ---------------------------------------------------------------------------
// After an attempt: how the partners were programmed, and what to notice

/** What a kind of computer player does: [short name, the rule] */
export function castText(t, c, kind) {
  const u = (x) => Math.max(1, Math.round((x * c.endowment) / 20));
  return {
    pd_live: {
      tft: ['Copycat (Tit for Tat)', 'It cooperated first. After that it did whatever you did the round before.'],
      tf2t: ['Patient copycat (Tit for Two Tats)', 'It cooperated, unless you had defected in both of the last two rounds.'],
      grim: ['Never forgives (Grim Trigger)', 'It cooperated until you defected once. After that it always defected.'],
      pavlov: ['Repeats what worked (Win-Stay, Lose-Shift)', `It cooperated first. It kept its move after earning ${c.payoff_T} or ${c.payoff_R}, and switched after earning ${c.payoff_P} or ${c.payoff_S}.`],
      allc: ['Always cooperates', 'It cooperated every round, whatever you did.'],
      alld: ['Always defects', 'It defected every round, whatever you did.'],
      random: ['Random', 'It cooperated or defected by chance, whatever you did.'],
    },
    public_goods: {
      free_rider: ['Free rider', `It started with almost nothing, and gave less over time. It put in more only after deduction points had cost it tokens. It never gave points.`],
      matcher: ['Follower', `It put in about as much as the others had the round before, and a little more once there were deductions. It gave 1 point to a player who was far below the average.`],
      enforcer: ['Follower who enforces', `It put in about as much as the others had the round before, and a little more once there were deductions. It gave more points the further a player was below the average: about 1 for every ${u(3)} tokens.`],
    },
    commons: simple(c) ? {
      greedy: ['Greedy', 'It extracted in about 7 rounds out of 10.'],
      steady: ['Careful', 'It usually waited. After waiting while someone else extracted, it often extracted too.'],
      copycat: ['Careful', 'It usually waited. After waiting while someone else extracted, it often extracted too.'],
    } : {
      steady: ['Careful', 'It caught about its share of what the lake could replace.'],
      greedy: ['Greedy', 'It caught 4 to 8 fish more than its share of what the lake could replace.'],
      copycat: ['Copycat', 'It started with its share of what the lake could replace. After that it caught as many as the others had on average the season before.'],
    },
  }[t][kind];
}
const review = (rs) => rs[rs.length - 1].review;
/** A list, not a table: the rules are sentences, and a list fits a phone. */
const castList = (t, c, cast) => html`<dl class="facts cast">${cast.slice().sort((x, y) => x.label.localeCompare(y.label)).map((p) => { const [name, rule] = castText(t, c, p.kind); return html`<div><dt>${who(t, c)} ${p.label}</dt><dd><strong>${name}.</strong> ${rule}</dd></div>`; })}</dl>`;

export function partnerReview(g, c, a) {
  const t = g.session.game_type, rounds = done(a);
  if (!rounds.length || !rounds[0].review) return html`<p class="muted">You finished no rounds in this attempt.</p>`;
  return t === 'pd_live' ? pdReview(c, a) : t === 'public_goods' ? pgReview(c, rounds) : simple(c) ? poolReview(c, rounds) : lakeReview(c, a);
}

function pdReview(c, a) {
  const matches = byMatch(a);
  const rows = matches.map((rs, i) => ({ n: i + 1, rs, mine: sum(rs.map((r) => r.result.points)), ...review(rs) }));
  const total = (f) => sum(rows.map(f));
  const plans = [['Always cooperate', (r) => r.plans.always_c], ['Always defect', (r) => r.plans.always_d], ["Copy the partner's last move", (r) => r.plans.copy]];
  const best = plans.map(([name, f]) => ({ name, total: total(f) })).sort((x, y) => y.total - x.total)[0];
  return html`<h2 class="h3">Your partners and how they were programmed</h2>
    <dl class="facts cast">${rows.map((r) => { const [name, rule] = castText('pd_live', c, r.cast), n = r.rs.filter((x) => x.result.you === 'C').length;
    return html`<div><dt>Partner ${r.n}</dt><dd><strong>${name}.</strong> ${rule} You cooperated in ${n} of ${r.rs.length} rounds.</dd></div>`; })}</dl>
    <h2 class="h3">What other ways of playing would have earned</h2>
    <p>The same partners, over the same number of rounds. Partners who react to you would have moved differently.</p>
    <div class="scroll"><table class="mini review wraps"><caption class="sr">Points from each partner: yours, and three simple plans</caption><thead><tr><th scope="col">Partner</th><th scope="col">You</th>${plans.map(([n]) => html`<th scope="col">${n}</th>`)}</tr></thead>
      <tbody>${rows.map((r) => html`<tr><th scope="row">${r.n}</th><td><strong>${flat(r.mine, 1)}</strong></td>${plans.map(([, f]) => html`<td>${flat(f(r), 1)}</td>`)}</tr>`)}</tbody>
      <tfoot><tr><th scope="row">Total</th><td><strong>${flat(total((r) => r.mine), 1)}</strong></td>${plans.map(([, f]) => html`<td>${flat(total(f), 1)}</td>`)}</tr></tfoot></table></div>
    <h2 class="h3">What to notice</h2>
    <ul class="why">${c.payoff_T > c.payoff_R && c.payoff_P > c.payoff_S ? html`<li>In a single round, defecting always earns you more, whatever your partner does (${c.payoff_T} instead of ${c.payoff_R}, or ${c.payoff_P} instead of ${c.payoff_S}).</li>` : ''}
      <li>Over many rounds, a partner who reacts can reward you for cooperating and punish you for defecting. Always defecting pays only against partners who do not react.</li>
      <li>Of the three plans, "${best.name.toLowerCase()}" would have earned the most here: ${flat(best.total, 1)} points. You earned ${flat(total((r) => r.mine), 1)}.</li></ul>
    <details class="rivals"><summary>See every round</summary>${rows.map((r) => html`<p class="small"><strong>Partner ${r.n}</strong></p>${moveStrip(r.rs.map((x) => x.result.you).join(''), r.rs.map((x) => x.result.them).join(''), 'You', 'Partner')}`)}</details>`;
}

function pgReview(c, rounds) {
  const parts = [rounds.filter((r) => !r.result.punishment_round), rounds.filter((r) => r.result.punishment_round)];
  const both = parts[0].length && parts[1].length;
  const cells = (f) => parts.filter((p) => p.length).map((p) => html`<td>${num(mean(p.map((r) => f(r.result))), 1)}</td>`);
  const o1 = both ? mean(parts[0].map((r) => others(r.result))) : 0, o2 = both ? mean(parts[1].map((r) => others(r.result))) : 0;
  const e1 = both ? mean(parts[0].map((r) => r.result.earnings)) : 0, e2 = both ? mean(parts[1].map((r) => r.result.earnings)) : 0;
  const x = (r) => r.info.round_no, all = c.endowment * c.mpcr * c.group_size;
  return html`<h2 class="h3">${both ? 'With and without deductions' : 'Your rounds on average'}</h2>
    <div class="scroll"><table class="mini review wraps"><caption class="sr">Average per round${both ? ', without and with deductions' : ''}</caption><thead><tr><th scope="col">Average per round</th>${parts[0].length ? html`<th scope="col">Part 1: no deductions</th>` : ''}${parts[1].length ? html`<th scope="col">${parts[0].length ? 'Part 2: ' : ''}with deductions</th>` : ''}</tr></thead><tbody>
      <tr><th scope="row">You put in</th>${cells((r) => r.contribution)}</tr>
      <tr><th scope="row">The others put in, each</th>${cells(others)}</tr>
      <tr><th scope="row">Tokens in the pot</th>${cells((r) => r.group_total)}</tr>
      <tr><th scope="row">Deductions cost you</th>${cells((r) => r.deduction + r.cost_of_punishing)}</tr>
      <tr><th scope="row">You earned</th>${cells((r) => r.earnings)}</tr></tbody></table></div>
    ${raw(lineChart({ title: 'Tokens put in, by round', xInteger: true, xLabel: 'Round', yLabel: 'tokens', yMax: c.endowment,
      series: [{ name: "Others' average", color: 'demand', dots: true, points: rounds.map((r) => [x(r), Math.round(10 * others(r.result)) / 10]) }, { name: 'You', color: 'supply', dashed: true, dots: true, points: rounds.map((r) => [x(r), r.result.contribution]) }] }))}
    ${both ? html`<p>Deductions were possible from round ${c.rounds_no_punish + 1} on. The others then put in ${num(o2, 1)} on average, ${o2 > o1 + 0.05 ? 'up from' : o2 < o1 - 0.05 ? 'down from' : 'the same as'} ${num(o1, 1)}. You earned ${num(e2, 1)} a round, ${e2 > e1 + 0.05 ? 'up from' : e2 < e1 - 0.05 ? 'down from' : 'the same as'} ${num(e1, 1)}.</p>` : ''}
    <h2 class="h3">How the computer players were programmed</h2>
    ${castList('public_goods', c, review(rounds).cast)}
    <h2 class="h3">What to notice</h2>
    <ul class="why"><li>If everyone put in all ${c.endowment} tokens, each player would earn ${flat(all, 1)} a round. If nobody put in anything, each would earn ${c.endowment}.</li>
      ${c.mpcr < 1 ? html`<li>Still, each token you put in gives you back only ${c.mpcr}. Without deductions, keeping your tokens always earns you more, whatever the others do. That is the free-rider problem.</li>` : ''}
      ${parts[1].length ? html`<li>Deductions make free riding expensive. They also cost the player who gives them, so they are a sacrifice that helps the whole group.</li>` : ''}</ul>`;
}

function lakeReview(c, a) {
  const games = byMatch(a), cap = c.fish_per_member * c.group_size;
  const good = c.growth > 1 ? Math.floor(Math.floor(cap * (1 - 1 / c.growth)) / c.group_size) : 0;
  return html`${games.map((rs, i) => {
    const v = review(rs), last = rs[rs.length - 1].result, mine = sum(rs.map((r) => r.result.earnings)), emptied = last.stock_next === 0, over = !!last.match_over;
    return html`<h2 class="h3">${games.length > 1 || c.matches > 1 ? `Fishing game ${i + 1}` : 'Your fishing game'}: you earned ${money(mine, 2)}</h2>
      ${raw(lineChart({ title: `Fish in the lake${games.length > 1 ? `, fishing game ${i + 1}` : ''}`, xInteger: true, xLabel: 'Season', yLabel: 'fish', yMax: cap,
        series: [{ name: 'Fish at the start of the season', color: 'demand', dots: true, points: [...rs.map((r) => [r.result.season, r.result.stock_start]), ...(emptied ? [[last.season + 1, 0]] : [])] }] }))}
      <div class="scroll"><table class="mini review"><caption class="sr">Fishing game ${i + 1}, season by season</caption><thead><tr><th scope="col">Season</th><th scope="col">Fish at start</th><th scope="col">You caught</th>${last.others.map((o) => html`<th scope="col">Fisher ${o.label} caught</th>`)}<th scope="col">Fish next season</th></tr></thead>
        <tbody>${rs.map(({ result: r }) => html`<tr><th scope="row">${r.season}</th><td>${r.stock_start}</td><td>${r.catch}</td>${r.others.map((o) => html`<td>${o.catch}</td>`)}<td>${r.stock_next}</td></tr>`)}</tbody></table></div>
      <p>${emptied ? `The lake was empty after season ${last.season}. ${v.length > last.season ? `This fishing game would have lasted ${v.length} seasons.` : ''}` : over ? `This fishing game lasted ${v.length} seasons.` : ''}
        ${good > 0 && over ? `If all ${c.group_size} of you had caught ${good} every season, the lake would have stayed full, and you would have earned ${money(good * c.fish_price * v.length, 2)}.` : ''}</p>
      ${castList('commons', c, v.cast)}`; })}
    <h2 class="h3">What to notice</h2>
    <ul class="why"><li>Catching one more fish pays only you. The smaller lake next season costs everyone. So each fisher has a reason to catch too many.</li>
      <li>When everyone does that, the lake shrinks and everyone earns less. This is the tragedy of the commons.</li></ul>`;
}

function poolReview(c, rounds) {
  const each = c.pool_per_member * c.multiplier;
  return html`<h2 class="h3">Your rounds</h2>
    <div class="scroll"><table class="mini review"><caption class="sr">Round by round</caption><thead><tr><th scope="col">Round</th><th scope="col">You</th>${rounds[0].result.others.map((o) => html`<th scope="col">Player ${o.label}</th>`)}<th scope="col">You earned</th></tr></thead>
      <tbody>${rounds.map(({ info, result: r }) => html`<tr><th scope="row">${info.round_no}</th><td>${r.choice === 'wait' ? 'Waited' : 'Extracted'}</td>${r.others.map((o) => html`<td>${o.choice === 'wait' ? 'Waited' : 'Extracted'}</td>`)}<td>${money(r.earnings, 2)}</td></tr>`)}</tbody></table></div>
    <p>You earned ${money(sum(rounds.map((r) => r.result.earnings)), 2)}. If everyone had waited every round, you would have earned ${money(each * rounds.length, 2)}.</p>
    <h2 class="h3">How the computer players were programmed</h2>${castList('commons', c, review(rounds).cast)}
    <h2 class="h3">What to notice</h2>
    <ul class="why">${c.group_size > c.multiplier ? html`<li>Extracting earns you more than waiting, whatever the others do. Yet everyone earns more if all of you wait.</li>` : html`<li>Everyone earns more if all of you wait, but it takes only one player who extracts to leave the others with nothing.</li>`}</ul>`;
}
