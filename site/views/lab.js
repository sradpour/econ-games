// Strategy lab: describe → translate → check → test → submit; then tournament results.
import { html, store, setUi, on, toast, announce, fieldFail, num } from '../lib/dom.js';
import { rpc, translateStrategy } from '../lib/api.js';
import { HOUSE, testStrategy, READY_MADE, readyMade } from '../lib/pd.js';
import { fmtDue } from '../lib/due.js';
import { isSelfPaced } from '../lib/engine.js';
import { assignmentFacts } from './solo.js';
import { moveStrip, payoffMatrix } from './panels.js';
import { reloadGame } from './play.js';

const lab = () => store.ui.lab || {};
/** The translator's explanation, or what to do when it gave none. */
export const explained = (text) => (text?.trim() ? html`<div class="explain">${text.split('\n').filter(Boolean).map((l) => html`<p>${l}</p>`)}</div>`
  : html`<p class="note">The translator did not explain this strategy. Test it in step 3 and check that each move is what you would do, or press "Translate again" for an explanation.</p>`);

export function renderLab(g, c) {
  if (g.session.status === 'finished') return tournamentResults(g);
  const saved = g.strategy || {};
  const L = lab();
  const code = L.code ?? saved.code ?? '';
  const explanation = L.explanation ?? saved.explanation ?? '';
  const description = L.description ?? saved.description ?? '';
  const sname = L.name ?? saved.name ?? '';
  const alone = g.session.team_mode !== 'teams';
  const our = alone ? 'your' : "your team's", You = alone ? 'You have' : 'Your team has', who = alone ? 'students' : 'teams';
  const due = g.session.closes_at;
  const closed = g.session.open_for_me === false;
  const status = saved.submitted ? 'Submitted' : code || description ? 'Draft only: not entered' : 'Not started';
  if (closed) {
    return html`<section class="lab-head"><p class="kicker">Strategy tournament</p><h1>${g.session.title}</h1>
      <p class="lab-status">Status: <strong>${status}</strong>. Submissions closed ${fmtDue(due)}.</p>
      ${saved.submitted ? html`<div class="entered card"><p class="entered-title">✓ “${saved.submitted_name || 'Your strategy'}” is entered.</p>
        <p>Your instructor will run the tournament. The results and all your matches will appear on this page.</p></div>`
        : html`<p>${You} not entered a strategy, so it will not play. Ask your instructor if you need more time.</p>`}</section>`;
  }
  const dirty = saved.submitted && (code !== saved.submitted_code || sname.trim() !== (saved.submitted_name || ''));
  return html`
    <section class="lab-head">
      <p class="kicker">Strategy tournament · ${g.team?.name || ''}</p>
      <h1>${g.session.title}</h1>
      <p class="lab-status">Status: <strong>${status}</strong>.${due ? html` <strong>Due ${fmtDue(due)}</strong>.` : ''}</p>
      <p class="lede">Describe how ${alone ? 'you want' : 'your team wants'} to play, check the translation, test it, then submit. Every strategy will play every other strategy.</p>
      ${isSelfPaced(g.session.game_type, c) && !saved.submitted ? assignmentFacts(g, c) : ''}
      ${saved.submitted ? html`<div class="entered card">
          <p class="entered-title">✓ “${saved.submitted_name || 'Your strategy'}” is entered${saved.submitted_by ? ` (by ${saved.submitted_by})` : ''}.</p>
          <p><strong>What happens next:</strong> ${due ? 'after the due date' : `when all ${who} are ready`}, your instructor runs the tournament. Every entered strategy plays every other one, and the results and all your matches appear on this page automatically. You don't need to do anything else.</p>
          ${g.tprogress ? html`<p class="small">${g.tprogress.entered} of ${g.tprogress.teams} ${who} have entered so far.</p>` : ''}
          <p class="small muted">Want to change it? Until the tournament runs you can edit the description or the program below, test the new version, and replace your entered strategy.${dirty ? ' Your draft below is different from the entered version.' : ''}</p>
        </div>`
        : html`<p class="note">${You} not entered a strategy yet. A draft does not play: remember to press Submit in step 4.${g.tprogress ? ` ${g.tprogress.entered} of ${g.tprogress.teams} ${who} have entered so far.` : ''}</p>`}
    </section>

    <section class="card lab-step">
      <h2>1. Name and describe your strategy</h2>
      <form data-action="translate" class="stack">
        <label>Strategy name <input name="sname" maxlength="40" value="${sname}" data-input="lab-name" placeholder="e.g. Forgiving Fox" required>
          <span class="help">Shown on the tournament scoreboard.</span></label>
        <label for="lab_desc">Your strategy in plain English</label>
        <textarea id="lab_desc" name="description" rows="5" maxlength="3000" data-input="lab-desc" required placeholder="In plain English: what do you do in the first round? How do you react to what the other player did? Do you ever forgive, punish, or change your mind? Be as specific as you can.">${description}</textarea>
        <button class="primary" type="submit" ${L.translating ? 'disabled' : ''}>${L.translating ? `Translating… ${Math.round((Date.now() - L.translateStarted) / 1000)} s` : code ? 'Translate again' : 'Translate'}</button>
        ${L.translating ? html`<p class="small muted">Sent to Google's Gemini; waiting for its answer. This usually takes 5–20 seconds. If nothing comes back within 90 seconds you'll see an error here.</p>` : ''}
        ${L.translateError ? html`<p class="error">${L.translateError}</p>` : ''}
        ${saved.translations_used ? html`<p class="small muted">Translations used${alone ? '' : ' by your team'}: ${saved.translations_used} of 40.</p>` : ''}
      </form>
      ${L.translateError || L.ready ? readyPicker(L.ready) : ''}
    </section>

    ${code ? html`<section class="card lab-step">
      <h2>2. Check it does what you meant</h2>
      ${explained(explanation)}
      ${L.assumptions?.length ? html`<div class="note"><strong>Assumptions the translator made:</strong><ul>${L.assumptions.map((a) => html`<li>${a}</li>`)}</ul></div>` : ''}
      <form data-action="fix-translation" class="stack">
        <label>Not right? Say what's wrong <textarea name="feedback" rows="2" placeholder="It should forgive after two rounds, not one."></textarea></label>
        <button type="submit" ${L.translating ? 'disabled' : ''}>Fix the translation</button>
      </form>
    </section>

    <section class="card lab-step">
      <h2>3. Test it</h2>
      <p class="muted">Plays one match against each of ${HOUSE.length} practice opponents (computer players that each play a different way) and against a copy of itself. Match lengths are random, between ${c.min_rounds} and ${c.max_rounds} rounds.</p>
      <button data-action="run-tests" ${L.testing ? 'disabled' : ''}>${L.testing ? 'Running…' : 'Run test matches'}</button>
      ${L.testError ? html`<p class="error">${L.testError}</p>` : ''}
      ${L.tests ? testTable(L.tests) : ''}
    </section>

    <section class="card lab-step">
      <h2>4. ${saved.submitted ? 'Entered' : 'Submit'}</h2>
      ${!saved.submitted ? html`<p>Submit when you are happy with the test results. You can still change it later, until your instructor runs the tournament.</p>
          <button class="primary big" data-action="submit-strategy">Submit strategy</button>`
        : dirty ? html`<p>This draft is different from the strategy ${alone ? 'you' : 'your team'} entered. Test it first, then replace the entered version if you prefer it.</p>
          <button class="primary big" data-action="submit-strategy">Replace ${alone ? 'my' : 'our'} entered strategy with this draft</button>`
        : html`<p class="saved">This is the version ${alone ? 'you' : 'your team'} entered. Nothing else to do; results appear here after the tournament.</p>`}
    </section>` : ''}
    <details class="rules-drawer"><summary>Payoffs</summary>${payoffMatrix(c)}</details>`;
}

export function testTable(results) {
  // Practice opponents are numbered, never named: students should not see (or copy) textbook strategies.
  const order = HOUSE.map((h) => h.id);
  const name = (id) => (id === 'me2' ? 'A copy of your own strategy' : `Practice opponent ${order.indexOf(id) + 1}`);
  const errs = results.flatMap((r) => r.errorsA);
  return html`
    ${errs.length ? html`<div class="error"><strong>The translated strategy did not run properly.</strong> Press "Translate again" or describe what should change.</div>` : ''}
    <ul class="tests">${results.map((r) => html`<li>
      <div class="test-head"><strong>vs ${name(r.b)}</strong><span>You <strong>${r.scoreA}</strong> · Them <strong>${r.scoreB}</strong></span></div>
      ${moveStrip(r.movesA, r.movesB, 'You', 'Them')}</li>`)}</ul>`;
}

const sid = () => store.game.session.id;
const currentCode = () => lab().code ?? store.game.strategy?.code ?? '';
const currentName = () => (lab().name ?? store.game.strategy?.name ?? '').trim();

on('lab-desc', (el) => { store.ui.lab = { ...lab(), description: el.value }; });
on('lab-name', (el) => { store.ui.lab = { ...lab(), name: el.value }; });
on('lab-code', (el) => { store.ui.lab = { ...lab(), code: el.value, tests: null }; });

let tick = null;
async function doTranslate(body) {
  setUi('lab', { translating: true, translateStarted: Date.now(), translateError: null });
  clearInterval(tick);
  tick = setInterval(() => setUi('lab', {}), 1000); // refresh the elapsed-seconds counter
  try {
    const r = await translateStrategy({ session_id: sid(), ...body });
    setUi('lab', { code: r.code, explanation: r.explanation, assumptions: r.assumptions, tests: null, translating: false, description: body.description });
    await rpc('save_strategy', { p_session: sid(), p_description: body.description, p_code: r.code, p_explanation: r.explanation, p_submit: false, p_name: currentName() });
    await reloadGame();
    toast('Translated. Check the explanation, then test it.');
  } catch (e) {
    setUi('lab', { translateError: e.message, description: body.description });
    announce(`The translator did not answer. ${e.message} Your text is kept. You can choose a ready-made strategy instead.`, true);
    // Keep the student's words even if they leave now: save them as a draft (the program, if any, stays as it was).
    const old = store.game.strategy || {};
    await rpc('save_strategy', { p_session: sid(), p_description: body.description, p_code: currentCode(), p_explanation: lab().explanation ?? old.explanation ?? '', p_submit: false, p_name: currentName() }).catch(() => {});
  } finally { clearInterval(tick); setUi('lab', { translating: false }); }
}
on('translate', async (_f, d) => doTranslate({ description: d.description }));
on('fix-translation', async (form, d) => {
  if (!d.feedback?.trim()) throw new Error('Say what should change first.');
  await doTranslate({ description: lab().description ?? store.game.strategy?.description ?? '', previous_code: currentCode(), feedback: d.feedback });
  form.reset();
});

// Backup for when the translator is down or out of free quota: choose a ready-made strategy and adjust it.
function readyPicker(r = {}) {
  const kind = READY_MADE.find((x) => x.id === r.id) || READY_MADE[0];
  return html`<form class="ready stack" data-action="use-ready">
    <h3>Or choose a ready-made strategy</h3>
    <p>Your text above is kept. Pick the option closest to what you described, then adjust it. You can still use the translator later.</p>
    <label for="rm_id">Strategy<select id="rm_id" name="id" data-change="ready-pick">${READY_MADE.map((x) => html`<option value="${x.id}" ${x.id === kind.id ? 'selected' : ''}>${x.name}</option>`)}</select></label>
    ${kind.fields.map((f) => html`<label for="rm_${f.key}" data-key="${kind.id}-${f.key}">${f.label}<select id="rm_${f.key}" name="${f.key}">${f.options.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>`)}
    <button type="submit">Use this strategy</button></form>`;
}
on('ready-pick', (el) => setUi('lab', { ready: { id: el.value } }));
on('use-ready', async (_f, d) => {
  const r = readyMade(d.id, d);
  const description = lab().description ?? store.game.strategy?.description ?? '';
  setUi('lab', { ready: { id: d.id }, code: r.code, explanation: r.explanation, assumptions: null, tests: null, translateError: null });
  await rpc('save_strategy', { p_session: sid(), p_description: description, p_code: r.code, p_explanation: r.explanation, p_submit: false, p_name: currentName() });
  await reloadGame();
  toast('Ready-made strategy added. Check it in step 2, then test it.');
});

on('run-tests', async () => {
  const code = currentCode();
  if (!code) throw new Error('Translate your strategy first.');
  setUi('lab', { testing: true, testError: null });
  try {
    const tests = await testStrategy(code, store.game.session.config);
    setUi('lab', { tests, testing: false });
  } catch (e) {
    setUi('lab', { testing: false, tests: null, testError: 'The translated strategy does not run properly. Press "Translate again" or describe what should change.' });
  }
});

on('submit-strategy', async () => {
  const code = currentCode();
  if (!code.includes('function strategy')) throw new Error('Translate your strategy first.');
  if (!currentName()) throw fieldFail(document.querySelector('input[name=sname]'), 'Give your strategy a name.');
  try { await testStrategy(code, store.game.session.config, [HOUSE[0].id]); }
  catch (e) { throw new Error('The translated strategy does not run properly. Press "Translate again" (or describe what should change) before submitting.'); }
  const L = lab(); const saved = store.game.strategy || {};
  await rpc('save_strategy', {
    p_session: sid(), p_description: L.description ?? saved.description ?? '', p_code: code,
    p_explanation: L.explanation ?? saved.explanation ?? '', p_submit: true, p_name: currentName(),
  });
  store.ui.lab = { ...L, code: undefined, description: undefined, name: undefined };
  toast(saved.submitted ? 'Entered strategy replaced with your new version.' : 'Strategy entered. Results will appear here after the tournament.');
  await reloadGame();
});

// ---------------------------------------------------------------------------

export function tournamentResults(g, opts = {}) {
  const t = g.outputs?.tournament;
  if (!t) return html`<p class="muted">The tournament results are not available.</p>`;
  const myId = opts.instructor ? null : g.team?.id;
  const nameOf = Object.fromEntries(t.ranking.map((r) => [r.entrant_id, r.name]));
  const mine = myId ? t.ranking.find((r) => r.team_id === myId) : null;
  const myMatches = mine ? t.matches.filter((m) => m.a === mine.entrant_id || m.b === mine.entrant_id) : [];
  return html`
    ${mine ? html`<div class="final-score"><div class="place"><span class="place-n">${mine.rank}</span><span class="place-of">of ${t.ranking.length}</span></div>
      <div><p class="muted">${mine.name && mine.name !== mine.team ? `“${mine.name}” scored` : 'Your strategy scored'}</p><p class="score">${num(mine.total)}</p><p class="small muted">${num(mine.average, 2)} points per round · ${mine.wins} wins, ${mine.ties} ties, ${mine.losses} losses</p></div></div>` : ''}
    <section class="card"><h2>Ranking</h2>
      <div class="scroll"><table class="board"><caption class="sr">Tournament ranking</caption><thead><tr><th scope="col">#</th><th scope="col">Strategy</th><th scope="col">Total</th><th scope="col">Per round</th><th scope="col">W–T–L</th></tr></thead><tbody>
      ${t.ranking.map((r) => html`<tr class="${r.team_id && r.team_id === myId ? 'me' : ''}"><td>${r.rank}</td><td><strong>${r.name}</strong>${r.team && r.team !== r.name ? html`<div class="small muted">${r.team}</div>` : ''}${r.house ? html` <span class="chip">computer</span>${opts.instructor && r.house_name ? html`<div class="small muted">${r.house_name}</div>` : ''}` : ''}${r.disqualified ? html`<div class="small neg">Its program did not run, so it cooperated every round</div>` : ''}</td>
        <td>${num(r.total)}</td><td>${num(r.average, 2)}</td><td>${r.wins}–${r.ties}–${r.losses}</td></tr>`)}
      </tbody></table></div>
      <p class="small muted">Each pair played ${t.repeats} ${t.repeats === 1 ? 'match' : 'matches'}; match lengths were ${t.lengths.join(', ')} rounds.</p>
    </section>
    ${mine ? html`<section class="card"><h2>Your matches</h2>${matchList(myMatches, nameOf, mine.entrant_id)}</section>` : ''}
    <details class="card"><summary>Every match (${t.matches.length})</summary>${matchList(t.matches, nameOf, null)}</details>`;
}

function matchList(matches, nameOf, me) {
  return html`<ul class="matches">${matches.map((m) => {
    const flip = me && m.b === me;
    const [na, nb, ma, mb, sa, sb] = flip ? [nameOf[m.b], nameOf[m.a], m.movesB, m.movesA, m.scoreB, m.scoreA] : [nameOf[m.a], nameOf[m.b], m.movesA, m.movesB, m.scoreA, m.scoreB];
    return html`<li><p><strong>${na}</strong> ${sa} – ${sb} <strong>${nb}</strong> <span class="small muted">(match ${m.rep}, ${m.length} rounds)</span></p>${moveStrip(ma, mb, na, nb)}</li>`;
  })}</ul>`;
}
