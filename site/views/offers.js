// Ultimatum and dictator assignments, student side: one offer (and the smallest offer you would accept), then the result
// once classmates have been matched. There are no computer players.
import { html, store, setState, on, announce, rerender, money, num, pct, plural } from '../lib/dom.js';
import { rpc } from '../lib/api.js';
import { gameLabel, GAME_INFO } from '../lib/games.js';
import { classOffers } from '../lib/offers.js';
import { offerDemoSave, offerDemoResult } from '../lib/demo.js';
import { fmtDue, shortWhen } from '../lib/due.js';
import { assignmentFacts } from './solo.js';
import { reflectionReminder } from './reflection.js';
import { scene } from './scenes.js';
import { focusHeading } from '../app.js';

const usd = (v) => money(v, 0);
const ui = () => (store.ui.offer?.session === store.game?.session.id ? store.ui.offer : null);
const setOffer = (patch) => { store.ui.offer = { ...(ui() || {}), session: store.game.session.id, ...patch }; rerender(); };

export function renderOffer(g, c) {
  const o = g.offer, s = g.session, label = gameLabel(s.game_type, true);
  const top = html`${scene(s.game_type, c)}${s.title.startsWith(label) ? '' : html`<p class="kicker">${label}</p>`}`;
  const rules = html`<details class="rules-drawer"><summary>Rules and grading</summary><ul class="rules">${GAME_INFO.ultimatum.rules(c).map((r) => html`<li>${r}</li>`)}</ul>${assignmentFacts(g, c)}</details>`;
  if (o.open && (!o.mine || ui()?.editing)) return html`${top}<h1>${s.title}</h1>${offerForm(g, c)}${rules}`;
  if (o.open) {
    return html`${top}<h1>${s.title}: submitted</h1>
      ${reflectionReminder(g)}
      <section class="card"><p>${mySentence(c, o.mine)}</p><p class="small muted">Submitted ${shortWhen(o.mine.submitted_at)}. This part of your grade is 100%.</p>
        <p>${s.closes_at ? html`You can change this until <strong>${fmtDue(s.closes_at)}</strong>. After that, come back here to see what happened.` : 'You can change this until your instructor closes the assignment. After that, come back here to see what happened.'}</p>
        <div class="row wrap"><button type="button" data-action="offer-edit">Change my answer</button>
          ${g.trial ? html`<button type="button" class="primary" data-action="offer-example">See an example result</button>` : ''}</div></section>${rules}`;
  }
  if (!o.mine) return html`${top}<h1>${s.title}</h1><p class="lede">The due date has passed, and you did not submit an offer. Ask your instructor if you need more time.</p>`;
  if (!o.result) {
    return html`${top}<h1>${s.title}: closed</h1>${reflectionReminder(g)}<section class="card"><p>${mySentence(c, o.mine)}</p>
      <p>${o.closed ? 'Too few classmates took part, so there was nobody to match you with. This does not change your grade: you still get 100% for taking part.' : 'Classmates have not been matched yet. Come back later to see your result.'}</p></section>${rules}`;
  }
  return html`${top}<h1>${s.title}: your result</h1>${reflectionReminder(g)}${results(c, o)}${rules}`;
}

const mySentence = (c, m) => (c.variant === 'dictator' ? html`You chose to give <strong>${usd(m.offer)}</strong> of ${usd(c.pie)} and keep <strong>${usd(c.pie - m.offer)}</strong>.`
  : html`You offered <strong>${usd(m.offer)}</strong> of ${usd(c.pie)}, and you would accept ${m.min_accept === 0 ? html`<strong>any offer</strong>` : m.min_accept === c.pie ? html`only <strong>${usd(c.pie)}</strong>` : html`<strong>${usd(m.min_accept)} or more</strong>`}.`);

function offerForm(g, c) {
  const pie = c.pie, dictator = c.variant === 'dictator', m = g.offer.mine, u = ui() || {};
  const step = pie <= 12 ? 1 : Math.ceil(pie / 10), rows = [];
  for (let x = 0; x < pie; x += step) rows.push(x);
  rows.push(pie);
  const ok = (v) => v !== undefined && v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= pie;
  const offer = u.offer ?? m?.offer, min = u.min ?? m?.min_accept;
  return html`<section class="decide card"><h2>${dictator ? `How much of ${usd(pie)} do you give?` : `How would you split ${usd(pie)}?`}</h2>
    <p>The other person is a classmate, picked at random after the due date. Nobody in the class learns who it was.</p>
    <div class="scroll offer-table"><table class="mini decide-table"><caption class="sr">What each ${dictator ? 'choice' : 'offer'} means</caption>
      <thead><tr><th scope="col">${dictator ? 'You give (they get)' : 'You offer (they get)'}</th><th scope="col">You keep</th></tr></thead>
      <tbody>${rows.map((x) => html`<tr><th scope="row">${usd(x)}</th><td>${usd(pie - x)}</td></tr>`)}</tbody></table></div>
    ${dictator ? '' : html`<p>If they turn your offer down, <strong>both of you get $0</strong>.</p>`}
    <form class="stack partner-form" data-action="offer-save" data-key="offer-${m ? 'edit' : 'new'}">
      <div class="field"><label for="offer">${dictator ? 'I give' : '1. I offer'} (whole dollars, $0 to ${usd(pie)})</label>
        <input id="offer" name="offer" type="number" inputmode="numeric" min="0" max="${pie}" step="1" required value="${m?.offer ?? ''}" data-input="offer-type" aria-describedby="offer_h">
        <span class="help" id="offer_h">${ok(offer) ? `The other person gets ${usd(offer)} and you keep ${usd(pie - offer)}${dictator ? '' : ', if they accept'}.` : 'You keep the rest.'}</span></div>
      ${dictator ? '' : html`<div class="field"><label for="min_accept">2. The smallest offer I would accept from someone else ($0 to ${usd(pie)})</label>
        <input id="min_accept" name="min_accept" type="number" inputmode="numeric" min="0" max="${pie}" step="1" required value="${m?.min_accept ?? ''}" data-input="offer-type" aria-describedby="min_h">
        <span class="help" id="min_h">${!ok(min) ? 'You turn down anything smaller, and then both of you get $0.' : Number(min) === 0 ? 'You accept any offer, even $0.' : `You accept ${usd(min)} or more. You turn down less, and then both of you get $0.`}</span></div>`}
      <div class="row wrap"><button class="primary big" type="submit">${m ? 'Save my new answer' : 'Submit my answer'}</button>${m ? html`<button type="button" data-action="offer-cancel">Keep my old answer</button>` : ''}</div>
    </form></section>`;
}

function results(c, o) {
  const r = o.result, m = o.mine, dictator = c.variant === 'dictator', total = Number(r.earned_proposer) + Number(r.earned_responder);
  return html`<div class="final-score"><div><p class="muted">You earned in the game</p><p class="score">${usd(total)}</p><p class="small">For your grade, taking part counts: 100%.</p></div></div>
    <section class="card"><h2>${dictator ? 'What you gave' : 'Your offer'}</h2>
      <p>${dictator ? html`You gave a classmate <strong>${usd(m.offer)}</strong> and kept <strong>${usd(r.earned_proposer)}</strong>.`
    : html`You offered a classmate <strong>${usd(m.offer)}</strong>. The smallest offer they would accept was <strong>${usd(r.gave_min)}</strong>, so they <strong>${r.gave_accepted ? 'accepted' : 'turned it down'}</strong>. You earned <strong>${usd(r.earned_proposer)}</strong>${r.gave_accepted ? '' : ', and so did they'}.`}</p></section>
    <section class="card"><h2>${dictator ? 'What you got' : 'The offer you got'}</h2>
      <p>${dictator ? html`A classmate gave you <strong>${usd(r.got_offer)}</strong>.`
    : html`A classmate offered you <strong>${usd(r.got_offer)}</strong>. The smallest offer you would accept was ${usd(m.min_accept)}, so you <strong>${r.got_accepted ? 'accepted' : 'turned it down'}</strong>. You earned <strong>${usd(r.earned_responder)}</strong>${r.got_accepted ? '' : ', and so did they'}.`}</p></section>
    ${o.class ? classTable(c, o.class, m) : html`<p class="muted">What the class did shows here when 5 or more students take part.</p>`}`;
}

/** What the whole class chose, without names. mine = this student's own answer, to mark it. */
export function classTable(c, cl, mine = null) {
  const t = classOffers(cl.offers, cl.mins, c.pie), dictator = !cl.mins;
  const row = (r) => (t.step === 1 ? usd(r.from) : r.from === r.to ? usd(r.from) : `${usd(r.from)} to ${usd(r.to)}`);
  const at = mine ? t.rows.find((r) => mine.offer >= r.from && mine.offer <= r.to) : null;
  return html`<section class="card"><h2>What the class did</h2>
    <p>${plural(cl.students, 'student')} took part. The average ${dictator ? 'gift' : 'offer'} was <strong>${money(t.average, 2)}</strong> of ${usd(c.pie)}.</p>
    <div class="scroll"><table class="mini review wraps"><caption class="sr">The class's ${dictator ? 'choices' : 'offers, and how many students would accept each offer'}</caption>
      <thead><tr><th scope="col">${dictator ? 'Gave' : 'Offer'}</th><th scope="col">Students who chose it</th>${dictator ? '' : html`<th scope="col">Students who would accept${t.step > 1 ? ' the lowest of these' : ' it'}</th><th scope="col">What it earns on average</th>`}</tr></thead>
      <tbody>${t.rows.map((r) => html`<tr><th scope="row">${row(r)}${r === at ? ' (you)' : ''}</th><td>${r.made}</td>${dictator ? '' : html`<td>${pct(r.accept)}</td><td>${money(r.earns, 2)}</td>`}</tr>`)}</tbody></table></div>
    ${dictator ? html`<p>Nobody could turn down a gift, so every dollar given was a choice. If people cared only about their own money, every gift would be $0.</p>`
    : html`<p>With this class, an offer of <strong>${usd(t.best.from)}</strong> would have earned the most on average: ${pct(t.best.accept)} of students would accept it, and the person making it keeps ${usd(c.pie - t.best.from)}. If people cared only about their own money, everyone would accept any offer above $0. ${cl.mins.filter((x) => x > 1).length ? `Here, ${num((100 * cl.mins.filter((x) => x > 1).length) / cl.mins.length)}% would turn down $1.` : ''}</p>`}</section>`;
}

on('offer-type', (el) => setOffer({ [el.name === 'offer' ? 'offer' : 'min']: el.value }));
on('offer-edit', () => { setOffer({ editing: true }); focusHeading(); });
on('offer-cancel', () => { store.ui.offer = null; rerender(); focusHeading(); });
on('offer-save', async (form) => {
  const g = store.game, offer = Number(form.offer.value), min = form.min_accept ? Number(form.min_accept.value) : null;
  const o = g.trial ? offerDemoSave(offer, min) : await rpc('save_offer', { p_session: g.session.id, p_offer: offer, p_min: min });
  store.ui.offer = null;
  setState({ game: { ...store.game, offer: o, ...(g.reflection ? { reflection: { ...g.reflection, ready: true } } : {}) } });
  announce('Your answer is submitted. You can change it until the due date.');
  focusHeading();
});
on('offer-example', () => { offerDemoResult(); focusHeading(); });
