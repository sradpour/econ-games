// Tiny rendering toolkit: views return HTML strings, `morph` patches the live DOM so that
// inputs keep their focus and typed values when the page refreshes with new data.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => (v === null || v === undefined ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]));

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => (s instanceof Raw ? s : new Raw(s ?? ''));

/** Tagged template: interpolations are escaped unless wrapped in raw() or produced by html``. Arrays are joined. */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += flat(v) + strings[i + 1]; });
  return new Raw(out);
}
function flat(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(flat).join('');
  return esc(v);
}

// ---------------------------------------------------------------------------
// DOM morphing

function syncAttrs(from, to) {
  // A <details> element's open/closed state belongs to the user once it is on the page.
  // A field with an error keeps its link to the message, and a heading that was given focus stays focusable.
  const keep = (name) => name === 'data-dirty' || (name === 'open' && from.tagName === 'DETAILS')
    || (from.dataset?.err && ['data-err', 'aria-invalid', 'aria-describedby'].includes(name)) || (name === 'tabindex' && /^H[12]$/.test(from.tagName));
  for (const a of [...from.attributes]) if (!to.hasAttribute(a.name) && !keep(a.name)) from.removeAttribute(a.name);
  for (const a of [...to.attributes]) if (from.getAttribute(a.name) !== a.value && !keep(a.name)) from.setAttribute(a.name, a.value);
}

function syncFormValue(from, to) {
  const tag = from.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
  const userOwned = document.activeElement === from || from.dataset.dirty === '1';
  if (to.hasAttribute('data-force')) { from.dataset.dirty = ''; }
  else if (userOwned) return;
  if (from.type === 'checkbox' || from.type === 'radio') from.checked = to.hasAttribute('checked');
  else if (tag === 'TEXTAREA') { if (from.value !== to.value) from.value = to.textContent; }
  else if (tag === 'SELECT') {
    const sel = [...to.options].findIndex((o) => o.hasAttribute('selected'));
    if (sel >= 0 && from.selectedIndex !== sel) from.selectedIndex = sel;
  } else {
    const v = to.getAttribute('value') ?? '';
    if (from.value !== v) from.value = v;
  }
}

const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute('data-key') : null);

function morphNode(from, to) {
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName || keyOf(from) !== keyOf(to)) {
    from.replaceWith(to);
    return;
  }
  if (from.nodeType === 3 || from.nodeType === 8) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  syncAttrs(from, to);
  syncFormValue(from, to);
  if (from.hasAttribute('data-preserve')) return;
  if (from.tagName === 'TEXTAREA') return;
  morphChildren(from, to);
}

export function morphChildren(fromParent, toParent) {
  const toKids = [...toParent.childNodes];
  let i = 0;
  for (; i < toKids.length; i++) {
    const want = toKids[i];
    let cur = fromParent.childNodes[i];
    const k = keyOf(want);
    if (k && cur && keyOf(cur) !== k) {
      const match = [...fromParent.childNodes].slice(i + 1).find((n) => keyOf(n) === k);
      if (match) { fromParent.insertBefore(match, cur); cur = match; }
    }
    if (!cur) fromParent.appendChild(want);
    else morphNode(cur, want);
  }
  while (fromParent.childNodes.length > toKids.length) fromParent.lastChild.remove();
}

export function patch(container, htmlString) {
  const t = document.createElement('template');
  t.innerHTML = String(htmlString);
  // Error messages are added to the page outside the views; lift them out while the page updates, then put them back.
  const errors = [...container.querySelectorAll('[data-foreign]')].map((n) => ({ n, prev: n.previousElementSibling, parent: n.parentElement }));
  for (const { n } of errors) n.remove();
  morphChildren(container, t.content);
  for (const { n, prev, parent } of errors) {
    if (prev?.isConnected) prev.after(n); else if (!prev && parent?.isConnected) parent.prepend(n);
  }
}

// ---------------------------------------------------------------------------
// Store and render loop

export const store = { ui: {} };
let renderFn = null;
let scheduled = false;
export function setRenderer(fn) { renderFn = fn; }
export function rerender() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; renderFn?.(); });
}
export function setState(patchObj) { Object.assign(store, patchObj); rerender(); }
export function setUi(key, value) {
  store.ui[key] = typeof value === 'function' ? value(store.ui[key]) : { ...(store.ui[key] || {}), ...value };
  rerender();
}

// ---------------------------------------------------------------------------
// Event delegation: data-action on buttons/links/forms, data-input / data-change on fields

const handlers = {};
export function on(name, fn) { handlers[name] = fn; }

let toastTimer;
/** A short notice. Errors stay until dismissed; other notices fade (they only repeat what the page already shows). */
export function toast(message, kind = 'info') {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.replaceChildren(Object.assign(document.createElement('span'), { textContent: message }));
  clearTimeout(toastTimer);
  el.className = `toast show ${kind}`;
  if (kind === 'error') {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Dismiss' });
    b.addEventListener('click', () => { el.className = 'toast'; el.replaceChildren(); });
    el.append(b);
  } else toastTimer = setTimeout(() => { el.className = 'toast'; el.replaceChildren(); }, 4000);
}

/** Says something to screen readers without showing it: one short status message, such as a round's result. */
export function announce(message, urgent = false) {
  const id = urgent ? 'say-now' : 'say';
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div'); el.id = id; el.className = 'sr';
    el.setAttribute('role', urgent ? 'alert' : 'status');
    document.body.appendChild(el);
  }
  el.textContent = '';
  setTimeout(() => { el.textContent = message; }, 60); // a change is announced; the same text twice is not
}

// ---------------------------------------------------------------------------
// Errors stay on the page, next to the field or button they concern, until the problem is fixed.

let errN = 0;
const errorsFor = new Map(); // the field, button or form → its message
export function clearError(owner) {
  const e = errorsFor.get(owner);
  if (!e) return;
  errorsFor.delete(owner);
  e.node.remove();
  if (owner.dataset.err) {
    delete owner.dataset.err; owner.removeAttribute('aria-invalid');
    if (e.described) owner.setAttribute('aria-describedby', e.described); else owner.removeAttribute('aria-describedby');
  }
}
export function clearErrors(within = null) { for (const o of [...errorsFor.keys()]) if (!within || within === o || within.contains(o)) clearError(o); }

/** Show an error beside `owner` (a form field, a button or a form). */
export function showError(owner, message, { quiet = false } = {}) {
  clearError(owner);
  const node = Object.assign(document.createElement('p'), { className: 'inline-error', id: `err-${++errN}`, textContent: message });
  node.dataset.foreign = '1';
  const isField = owner.matches('input, select, textarea');
  const described = owner.getAttribute('aria-describedby');
  if (isField) {
    owner.dataset.err = '1'; owner.setAttribute('aria-invalid', 'true');
    owner.setAttribute('aria-describedby', [described, node.id].filter(Boolean).join(' '));
    const group = owner.type === 'radio' ? owner.closest('fieldset') : null;
    if (group) group.append(node); else (owner.closest('label, .inline') || owner).after(node);
  } else if (owner.tagName === 'FORM') owner.append(node);
  else (owner.closest('.row, .inline') || owner).after(node);
  errorsFor.set(owner, { node, described });
  if (!quiet) announce(`Error: ${message}`, true);
}
/** An error that belongs to one field: `throw fieldFail(input, 'Pick a date.')`. */
export function fieldFail(field, message) { const e = new Error(message); e.fieldEl = field; return e; }

// ---------------------------------------------------------------------------
// Confirmation: a dialog that waits as long as it needs to.
//   if (!confirmed(el, 'Delete this?')) return;
// The first call opens the dialog and returns false. "Yes" runs the same action again, and that time it returns true.
let yesTo = null;
export function confirmed(el, message) {
  const key = `${el.dataset.action}|${JSON.stringify(el.dataset)}`;
  if (yesTo === key) { yesTo = null; return true; }
  const label = (el.tagName === 'FORM' ? '' : el.textContent.trim());
  const d = document.createElement('dialog');
  d.className = 'confirm';
  d.setAttribute('aria-labelledby', 'cf-title'); d.setAttribute('aria-describedby', 'cf-text');
  d.innerHTML = String(html`<h2 id="cf-title">Are you sure?</h2><p id="cf-text">${message}</p>
    <div class="row wrap"><button type="button" class="cf-no">Cancel</button><button type="button" class="danger cf-yes">${label && label.length <= 40 ? label : 'Yes, continue'}</button></div>`);
  document.body.appendChild(d);
  const again = confirming; // the action and data this question came from
  d.addEventListener('close', () => {
    const yes = d.returnValue === 'yes';
    d.remove();
    if (el.isConnected) el.focus?.();
    if (yes && again) { yesTo = key; Promise.resolve(run(again.name, el, again.extra)).finally(() => { yesTo = null; }); }
  });
  d.querySelector('.cf-no').addEventListener('click', () => d.close('no'));
  d.querySelector('.cf-yes').addEventListener('click', () => d.close('yes'));
  d.showModal();
  return false;
}
let confirming = null;

async function run(name, el, extra) {
  const fn = handlers[name];
  if (!fn) { console.warn('No handler for', name); return; }
  const busyTarget = el.closest('button, form');
  try {
    busyTarget?.setAttribute('aria-busy', 'true');
    if (busyTarget) clearErrors(busyTarget);
    confirming = { name, extra };
    await fn(el, extra);
  } catch (e) {
    console.error(e);
    const message = e.message || String(e);
    const form = el.closest('form');
    const named = e.field && form ? form.elements[e.field] : null;
    const field = e.fieldEl?.isConnected ? e.fieldEl : named instanceof HTMLElement ? named : null;
    const owner = field || (busyTarget?.isConnected ? busyTarget : null);
    if (owner) { showError(owner, message); field?.focus(); } else toast(message, 'error');
  } finally {
    busyTarget?.removeAttribute('aria-busy');
  }
}

export function installEvents(root) {
  root.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el || el.tagName === 'FORM') return;
    if (el.closest('[aria-busy="true"]')) { ev.preventDefault(); return; }
    ev.preventDefault();
    run(el.dataset.action, el);
  });
  root.addEventListener('submit', (ev) => {
    const form = ev.target.closest('form[data-action]');
    if (!form) return;
    ev.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    const data = Object.fromEntries(new FormData(form).entries());
    for (const f of form.querySelectorAll('[data-dirty]')) f.dataset.dirty = '';
    run(form.dataset.action, form, data);
  });
  root.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.matches('input, textarea, select')) { el.dataset.dirty = '1'; clearError(el); }
    if (el.dataset.input) run(el.dataset.input, el);
  });
  root.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.type === 'radio') for (const r of el.closest('fieldset')?.querySelectorAll('input[type=radio]') || []) clearError(r); else clearError(el);
    if (el.dataset.change) run(el.dataset.change, el);
  });
  // The browser's own checks (required, min, max…): show the message on the page instead of a bubble that disappears.
  let first = null;
  root.addEventListener('invalid', (ev) => {
    const el = ev.target;
    ev.preventDefault();
    if (el.type === 'radio' && el !== [...el.form.elements].find((x) => x.name === el.name)) return; // one message per question
    showError(el, el.type === 'radio' ? 'Choose an answer.' : el.validationMessage || 'Check this field.', { quiet: !!first });
    if (!first) { first = el; el.focus(); setTimeout(() => { first = null; }, 0); }
  }, true);
}

// ---------------------------------------------------------------------------
// Formatting helpers

export const money = (v, digits = 0) => {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '–';
  const n = Number(v);
  const s = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 ? '−' : ''}$${s}`;
};
export const num = (v, digits = 0) => (v === null || v === undefined || Number.isNaN(Number(v)) ? '–'
  : Number(v).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const pct = (v) => (v === null || v === undefined ? '–' : `${Math.round(Number(v) * 100)}%`);
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
