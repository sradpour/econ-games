// Written questions after an assignment: drafts save while the student types; submitting makes the answers final until
// the student submits again. Instructors give points by hand.
import { html, store, setState, on, announce, rerender, fieldFail } from '../lib/dom.js';
import { rpc } from '../lib/api.js';
import { wordCount } from '../lib/engine.js';
import { soloDemoReflect } from '../lib/demo.js';
import { shortWhen } from '../lib/due.js';

const keysOf = (r) => Object.keys(r.questions).sort();
const ui = () => (store.ui.refl?.session === store.game?.session.id ? store.ui.refl : null);
const minWords = (g) => Math.max(0, Math.round(Number(g.session.config.reflection_min) || 0));
/** Finished playing, and answers are still missing? */
export const questionsLeft = (g) => !!(g.reflection?.ready && g.reflection.open && !g.reflection.submitted_at);

export function reflectionBlock(g) {
  const r = g.reflection;
  if (!r || !r.ready || g.solo?.attempts.some((a) => a.status === 'active')) return '';
  const keys = keysOf(r), many = keys.length > 1;
  const title = many ? 'Questions about the game' : 'A question about the game';
  const editing = r.open && (!r.submitted_at || ui()?.editing);
  if (!editing) {
    const shown = r.answers || r.draft;
    const newer = r.answers && r.open && keys.some((k) => (r.draft[k] || '') !== (r.answers[k] || ''));
    return html`<section class="card reflection" id="reflection"><h2>${title}</h2>
      <p>${r.submitted_at ? html`<strong>Submitted</strong> ${shortWhen(r.submitted_at)}.` : keys.some((k) => (r.draft[k] || '').trim()) ? 'You did not submit your answers before the due date. Your instructor can see this draft.' : 'You did not answer before the due date.'}</p>
      ${keys.map((k, i) => html`<h3>${many ? `${i + 1}. ` : ''}${r.questions[k]}</h3><p class="answer">${shown[k] || 'No answer'}</p>`)}
      ${newer ? html`<p class="note">You have a newer draft that is not submitted.</p>` : ''}
      ${r.open ? html`<button type="button" data-action="refl-edit">Change my answers</button>` : ''}</section>`;
  }
  const typed = ui()?.answers || {}, min = minWords(g);
  return html`<section class="card reflection" id="reflection"><h2>${title}</h2>
    <p>Your instructor reads ${many ? 'these' : 'this'}. ${min ? `Write at least ${min} words${many ? ' for each' : ''}. ` : ''}Your draft saves as you type${r.submitted_at ? '. What you submitted before stays until you submit again' : ''}.</p>
    <form class="stack" data-action="refl-submit">
      ${keys.map((k, i) => { const text = typed[k] ?? r.draft[k] ?? ''; const n = wordCount(text);
        return html`<div class="field"><label for="refl_${k}">${many ? `${i + 1}. ` : ''}${r.questions[k]}</label>
          <textarea id="refl_${k}" name="${k}" rows="5" maxlength="6000" data-input="refl-type" data-change="refl-save" aria-describedby="refl_${k}_n">${text}</textarea>
          <span class="help" id="refl_${k}_n">${n} ${n === 1 ? 'word' : 'words'}${min ? ` of at least ${min}` : ''}</span></div>`; })}
      <div class="row wrap"><button type="submit" class="primary">Submit ${many ? 'answers' : 'answer'}</button>
        <span class="small muted">${{ saving: 'Saving draft…', saved: 'Draft saved.', failed: 'Draft not saved. Check your connection; it will try again.' }[ui()?.status] || ''}</span></div>
    </form></section>`;
}

/** At the top of the results, so nobody misses that something is left to do. */
export const reflectionReminder = (g) => (questionsLeft(g) ? html`<p class="note"><strong>One more step:</strong> your instructor asks ${keysOf(g.reflection).length === 1 ? 'a question' : `${keysOf(g.reflection).length} questions`} about the game. <button type="button" class="link" data-action="refl-go">Go to the ${keysOf(g.reflection).length === 1 ? 'question' : 'questions'}</button></p>` : '');
export const classAverageLine = (g) => (g.class_average?.per_round !== undefined ? html`<p>Class average: <strong>${{ commons: (v) => `$${v.toFixed(2)}`, public_goods: (v) => `${v} tokens` }[g.session.game_type]?.(Number(g.class_average.per_round)) || `${g.class_average.per_round} points`}</strong> a ${g.session.game_type === 'commons' && g.session.config.variant !== 'simple' ? 'season' : 'round'} (${g.class_average.students} students finished).</p>`
  : g.class_average ? html`<p>Class average: <strong>${g.class_average.score}%</strong> (${g.class_average.students} students finished).</p>` : '');

const answers = () => Object.fromEntries(keysOf(store.game.reflection).map((k) => [k, ui()?.answers?.[k] ?? store.game.reflection.draft[k] ?? '']));
const send = (submit) => (store.game.trial ? soloDemoReflect(answers(), submit, minWords(store.game)) : rpc('save_reflection', { p_session: store.game.session.id, p_answers: answers(), p_submit: submit }));
let timer = null;
async function saveDraft() {
  clearTimeout(timer); timer = null;
  const u = ui();
  if (!u?.dirty) return;
  u.dirty = false; u.status = 'saving'; rerender();
  try {
    const r = await send(false);
    if (ui() !== u) return;
    store.game.reflection = r; u.status = u.dirty ? 'saving' : 'saved';
  } catch { u.dirty = true; u.status = 'failed'; timer = setTimeout(saveDraft, 5000); }
  rerender();
}
on('refl-type', (el) => {
  if (!ui()) store.ui.refl = { session: store.game.session.id, answers: {} };
  const u = ui();
  u.answers = { ...u.answers, [el.name]: el.value }; u.dirty = true; u.status = '';
  clearTimeout(timer); timer = setTimeout(saveDraft, 1200);
  rerender();
});
on('refl-save', () => { saveDraft(); }); // not awaited: a click on Submit right after typing must not find the form busy
on('refl-submit', async (form) => {
  clearTimeout(timer); timer = null;
  const min = Math.max(1, minWords(store.game)), now = answers();
  for (const [i, k] of keysOf(store.game.reflection).entries()) {
    const n = wordCount(now[k]);
    if (n < min) throw fieldFail(form.elements[k], n === 0 ? 'Write an answer to this question before you submit.' : `Answer ${i + 1} has ${n} ${n === 1 ? 'word' : 'words'}. It needs at least ${min}.`);
  }
  const r = await send(true); // the server checks again
  store.ui.refl = null;
  setState({ game: { ...store.game, reflection: r } });
  announce('Your answers are submitted.');
  go();
});
on('refl-edit', () => { store.ui.refl = { session: store.game.session.id, editing: true, answers: { ...store.game.reflection.draft } }; rerender(); go(); });
/** Move to the questions, for keyboard and screen reader users too. */
function go() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const h = document.querySelector('#reflection h2');
    if (!h) return;
    h.tabIndex = -1; h.focus(); h.scrollIntoView({ block: 'start' });
  }));
}
on('refl-go', go);
