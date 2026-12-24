import { html, store, setState, setUi, on, toast, rerender, plural, confirmed, fieldFail } from '../lib/dom.js';
import { rpc } from '../lib/api.js';
import { GAME_LABELS, gameLabel, gameShort, GAME_INFO, SETTINGS, SUGGESTED_QUESTIONS, defaultsFor, MARKETS, STORIES, COST_STORIES, normalizeConfig } from '../lib/games.js';
import { benchmarks, costsModel, isSelfPaced, isSolo, ASSIGNMENT_DEFAULTS, PARTNER_GAMES, reflectionQuestions } from '../lib/engine.js';
import { hasRivals, rivalCount } from '../lib/rivals.js';
import { soloProblem, soloPlan, scenarioSeeds } from '../lib/solo.js';
import { scene } from './scenes.js';
import { partnerMinutes } from './partners.js';
import { marginalProduct } from '../lib/engine.js';
import { go } from '../app.js';
import { statusChip } from './student.js';
import { fromLocalInput, defaultDue, dueText } from '../lib/due.js';

export async function enterTeach() {
  if (!store.me?.is_instructor) return;
  const teach = await rpc('instructor_home');
  setState({ teach });
  const r = store.route;
  if (r?.name === 'class') setUi('roster', () => ({ id: r.id, rows: null }));
  if (r?.name === 'class') loadRoster(r.id);
}
async function loadRoster(id) {
  const rows = await rpc('class_roster', { p_class: id });
  setUi('roster', () => ({ id, rows }));
}

const notInstructor = () => html`<main id="main" tabindex="-1" class="page narrow"><h1>Teach</h1>
  ${store.me.instructor_status === 'pending' ? html`<p>Your request for instructor access is waiting for the site admin.</p>`
    : html`<p>You need instructor access to run games.</p><button class="primary" data-action="request-instructor">Request instructor access</button>`}</main>`;

// ---------------------------------------------------------------------------

export function renderTeach() {
  if (!store.me.is_instructor) return notInstructor();
  const t = store.teach;
  if (!t) return html`<main id="main" tabindex="-1" class="page"><p class="muted">Loading…</p></main>`;
  const active = t.classes.filter((c) => !c.archived), archived = t.classes.filter((c) => c.archived);
  return html`<main id="main" tabindex="-1" class="page teach">
    <div class="page-head"><h1>Your classes</h1></div>
    ${active.length === 0 ? html`<section class="empty"><h2>Create your first class</h2><p>Students join with a six-letter code. You can limit sign-ups to your school's email domain.</p></section>` : ''}
    ${active.map((c) => classCard(c))}
    <details class="card newclass" ${active.length === 0 ? 'open' : ''}><summary>New class</summary>
      <form class="stack" data-action="create-class">
        <label>Class name <input name="name" required placeholder="ECON 1200 — Fall 2026"></label>
        <label>Who can join <input name="domains" value="${t.default_student_domains || ''}" placeholder="go.stockton.edu">
          <span class="help">Email domains, separated by commas. Leave blank to allow any Google account.</span></label>
        <button class="primary" type="submit">Create class</button>
      </form></details>
    ${archived.length ? html`<details class="archived"><summary>Archived classes (${archived.length})</summary>${archived.map((c) => classCard(c))}</details>` : ''}
  </main>`;
}

/** Due date, or the reminder that a tournament is waiting for you. */
const sessionNote = (s) => (s.ready_to_run ? html` · <strong class="g-ready">Submissions closed: ready to run</strong>`
  : s.closes_at && s.status !== 'finished' ? html` · <span class="g-due">${dueText(s.closes_at)}</span>` : s.self_paced ? ' · assignment' : '');

function classCard(c) {
  return html`<section class="class-card card" data-key="${c.id}">
    <div class="cc-head">
      <div><h2><a href="#/teach/class/${c.id}">${c.name}</a></h2>
        <p class="muted small">${plural(Math.max(0, c.members - 1), 'student')} · ${c.allowed_domains.length ? c.allowed_domains.join(', ') : 'any account'}</p></div>
      <div class="code-box" title="Class code"><span class="small muted">Class code</span><strong>${c.join_code}</strong></div>
    </div>
    ${c.sessions.length ? html`<ul class="game-list">${c.sessions.slice(0, 8).map((s) => html`<li data-key="${s.id}"><a class="game-row ${s.status} gt-${s.game_type}" href="#/teach/game/${s.id}">
      <span class="g-title">${s.title}</span><span class="g-type">${gameLabel(s.game_type, s.self_paced)} · ${plural(s.players, 'player')}${sessionNote(s)}</span>${statusChip(s.status)}</a></li>`)}</ul>
      ${c.sessions.length > 8 ? html`<p class="small"><a href="#/teach/class/${c.id}">All ${c.sessions.length} games</a></p>` : ''}` : html`<p class="muted">No games yet.</p>`}
    <div class="row"><a class="button primary" href="#/teach/new/${c.id}">New game</a><a class="button" href="#/teach/class/${c.id}">Class page: roster, grades, settings</a></div>
  </section>`;
}

on('create-class', async (form, d) => {
  const c = await rpc('create_class', { p_name: d.name, p_domains: splitDomains(d.domains) });
  form.reset();
  toast(`Created. Class code ${c.join_code}`);
  await enterTeach();
});
const splitDomains = (s) => String(s || '').split(/[,\s]+/).map((x) => x.trim().replace(/^@/, '').toLowerCase()).filter(Boolean);

// ---------------------------------------------------------------------------
// Class page

export function renderClass(id) {
  if (!store.me.is_instructor) return notInstructor();
  const c = store.teach?.classes.find((x) => x.id === id);
  if (!c) return html`<main id="main" tabindex="-1" class="page"><p class="muted">Loading…</p></main>`;
  const roster = store.ui.roster?.id === id ? store.ui.roster.rows : null;
  const students = (roster || []).filter((r) => r.user_id !== store.me.id);
  return html`<main id="main" tabindex="-1" class="page teach">
    <a class="back" href="#/teach">← Your classes</a>
    <div class="page-head"><h1>${c.name}</h1><div class="code-box big"><span class="small muted">Class code</span><strong>${c.join_code}</strong></div></div>
    <section class="card">
      <h2>Settings</h2>
      <form class="stack" data-action="update-class" data-id="${c.id}">
        <label>Class name <input name="name" value="${c.name}" required></label>
        <label>Who can join <input name="domains" value="${c.allowed_domains.join(', ')}"><span class="help">Email domains, separated by commas. Blank = any Google account.</span></label>
        <label class="switch"><input type="checkbox" name="archived" ${c.archived ? 'checked' : ''}> <span>Archived (hidden from students)</span></label>
        <div class="row"><button class="primary" type="submit">Save</button><button type="button" data-action="new-code" data-id="${c.id}">Make a new class code</button></div>
      </form>
    </section>
    <section class="card">
      <div class="row spread"><h2>Students (${roster ? students.length : '…'})</h2>${roster ? html`<button data-action="roster-csv" data-id="${c.id}">Download roster</button>` : ''}</div>
      ${roster === null ? html`<p class="muted">Loading…</p>` : students.length === 0 ? html`<p class="muted">Nobody has joined yet. Share the class code ${c.join_code}.</p>` :
        html`<div class="scroll"><table class="mini"><caption class="sr">Students in this class</caption><thead><tr><th scope="col">Name</th><th scope="col">Student ID</th><th scope="col">Email</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>
        ${students.map((r) => html`<tr data-key="${r.user_id}"><td>${r.name || '–'}</td><td>${r.student_id || '–'}</td><td>${r.email}</td>
          <td><button class="link danger" data-action="remove-member" data-class="${c.id}" data-user="${r.user_id}" data-name="${r.name || r.email}">Remove</button></td></tr>`)}
        </tbody></table></div>`}
    </section>
    <section class="card"><div class="row spread"><h2>Games (${c.sessions.length})</h2>
        <div class="row">${c.sessions.length ? html`<button data-action="class-grades" data-id="${c.id}">Download all grades (one file)</button>` : ''}<a class="button primary" href="#/teach/new/${c.id}">New game</a></div></div>
      ${c.sessions.length ? html`<p class="small muted">The grades file has one row per student and one column per game that has started. Assignments show a score out of 100. A blank cell means the student never started; 0 means they started but earned nothing.</p>` : html`<p class="muted">No games yet.</p>`}
      <ul class="game-list deletable">${c.sessions.map((s) => html`<li data-key="${s.id}"><a class="game-row ${s.status} gt-${s.game_type}" href="#/teach/game/${s.id}">
        <span class="g-title">${s.title}</span><span class="g-type">${gameLabel(s.game_type, s.self_paced)} · ${plural(s.players, 'player')}${sessionNote(s)}</span>${statusChip(s.status)}</a>
        <button class="link danger g-del" data-action="delete-game-row" data-id="${s.id}" data-class="${c.id}" title="Delete ${s.title}">Delete</button></li>`)}</ul></section>
    <details class="card danger-card"><summary>Delete this class</summary>
      <p>This permanently deletes <strong>${c.name}</strong>, its ${plural(c.sessions.length, 'game')} and every result in them, and removes ${plural(Math.max(0, c.members - 1), 'student')} from it. It cannot be undone.
        ${c.sessions.length ? 'Download the grades first if you need them.' : ''} To keep it but hide it from students, tick "Archived" above instead.</p>
      <form class="stack" data-action="delete-class" data-id="${c.id}">
        <label>Type the class name to confirm<input name="confirm_name" autocomplete="off" required placeholder="${c.name}"></label>
        <div class="row"><button class="danger" type="submit">Delete class permanently</button></div>
      </form>
    </details>
  </main>`;
}

on('update-class', async (form, d) => {
  await rpc('update_class', { p_class: form.dataset.id, p_name: d.name, p_domains: splitDomains(d.domains), p_archived: !!form.archived.checked, p_new_code: false });
  toast('Saved'); await enterTeach();
});
on('new-code', async (el) => {
  if (!confirmed(el, 'Make a new class code? The old one stops working; students already in the class stay in.')) return;
  const c = store.teach.classes.find((x) => x.id === el.dataset.id);
  await rpc('update_class', { p_class: c.id, p_name: c.name, p_domains: c.allowed_domains, p_archived: c.archived, p_new_code: true });
  await enterTeach();
});
on('remove-member', async (el) => {
  if (!confirmed(el, `Remove ${el.dataset.name} from this class?`)) return;
  await rpc('remove_class_member', { p_class: el.dataset.class, p_user: el.dataset.user });
  await loadRoster(el.dataset.class);
});
on('roster-csv', async (el) => {
  const { downloadCsv } = await import('../lib/csv.js');
  const rows = store.ui.roster.rows.filter((r) => r.user_id !== store.me.id).map((r) => ({ name: r.name, student_id: r.student_id, email: r.email, joined: r.joined_at }));
  const c = store.teach.classes.find((x) => x.id === el.dataset.id);
  downloadCsv(`${c.name} roster.csv`, rows);
});

on('delete-game-row', async (el) => {
  const c = store.teach.classes.find((x) => x.id === el.dataset.class);
  const g = c?.sessions.find((x) => x.id === el.dataset.id);
  if (!g) return;
  if (!confirmed(el, `Delete "${g.title}"${g.players ? ` and the results of its ${plural(g.players, 'player')}` : ''}? This cannot be undone.`)) return;
  await rpc('delete_session', { p_session: g.id });
  toast(`Deleted "${g.title}"`);
  await enterTeach();
});
on('class-grades', async (el) => {
  const [{ downloadCsv }, { classGradebook }] = await Promise.all([import('../lib/csv.js'), import('../lib/grades.js')]);
  const ex = await rpc('export_class', { p_class: el.dataset.id });
  if (!ex.games.length) { toast('No game in this class has started yet, so there are no grades.', 'warn'); return; }
  const { columns, rows } = classGradebook(ex);
  downloadCsv(`${ex.class_name} - all grades.csv`, rows, columns);
});
on('delete-class', async (form, d) => {
  const c = store.teach.classes.find((x) => x.id === form.dataset.id);
  if (!c) return;
  if ((d.confirm_name || '').trim().toLowerCase() !== c.name.trim().toLowerCase()) throw fieldFail(form.confirm_name, 'The name you typed does not match the class name.');
  await rpc('delete_class', { p_class: c.id });
  toast(`Deleted ${c.name}`);
  go('#/teach');
  await enterTeach();
});

// ---------------------------------------------------------------------------
// New game

const PRESETS = {
  standard: { label: 'Standard', patch: {} },
  highfixed: { label: 'High fixed cost', patch: { fixed_cost: 300, avoidable_share: 0.8 }, help: 'Losses are likely; sitting out becomes a real choice (shutdown rule).' },
  sunk: { label: 'Mostly sunk fixed cost', patch: { fixed_cost: 250, avoidable_share: 0.1 }, help: 'Sitting out saves little, so firms keep selling at a loss.' },
  steepmc: { label: 'Fast-falling productivity', patch: { productivity_half: 6 }, help: 'The kitchen crowds quickly: each extra hour adds much less, so marginal cost rises steeply.' },
};

export function renderNewGame(classId) {
  if (!store.me.is_instructor) return notInstructor();
  const c = store.teach?.classes.find((x) => x.id === classId);
  if (!c) return html`<main id="main" tabindex="-1" class="page"><p class="muted">Loading…</p></main>`;
  const ng = store.ui.newGame?.classId === classId ? store.ui.newGame : null;
  if (!ng?.type) {
    return html`<main id="main" tabindex="-1" class="page teach"><a class="back" href="#/teach">← Your classes</a>
      <h1>New game for ${c.name}</h1>
      <h2 class="group-h">Costs and production</h2>
      <div class="type-grid">${typeCard('costs', classId)}</div>
      <h2 class="group-h">Market structures</h2>
      <div class="type-grid">${MARKETS.map((t) => typeCard(t, classId))}</div>
      <h2 class="group-h">Games of strategy</h2>
      <div class="type-grid">${['pd_live', 'pd_tournament', 'public_goods', 'ultimatum', 'commons'].map((t) => typeCard(t, classId))}</div>
    </main>`;
  }
  const values = ng.values;
  const selfPaced = isSelfPaced(ng.type, values);
  return html`<main id="main" tabindex="-1" class="page teach"><button class="link back" data-action="ng-back">← Choose a different game</button>
    <h1>${gameLabel(ng.type, selfPaced)}</h1><p class="lede">${gameShort(ng.type, values)}</p>
    ${MARKETS.includes(ng.type) ? html`<div class="presets"><span class="small muted">Quick setups:</span>${Object.entries(PRESETS).map(([k, p]) =>
      html`<button class="${ng.preset === k ? 'chosen' : ''}" data-action="ng-preset" data-preset="${k}" title="${p.help || ''}">${p.label}</button>`)}
      ${ng.preset && PRESETS[ng.preset].help ? html`<p class="small muted">${PRESETS[ng.preset].help}</p>` : ''}</div>` : ''}
    <form class="card settings" data-action="create-game">
      <label>Title students will see <input name="title" required value="${values.title}" data-input="ng-field"></label>
      ${selfPaced && (PARTNER_GAMES.includes(ng.type) || ng.type === 'ultimatum') ? strategySummary(ng.type, values) : isSolo(ng.type, values) ? soloSummary(ng.type, values) : MARKETS.includes(ng.type) ? costSummary(ng.type, values) : ''}
      ${ng.type === 'costs' ? costsSummary(values) : ''}
      <div class="settings-grid">${SETTINGS[ng.type].filter((s) => !s.showIf || s.showIf(values)).map((s) => field(s, values[s.key]))}</div>
      ${selfPaced || ng.type === 'pd_tournament' ? dueField(ng.type, values, selfPaced) : ''}
      <div class="row"><button class="primary big" type="submit">${selfPaced ? 'Create and open it' : 'Create game'}</button></div>
      <p class="small muted">${selfPaced
        ? 'It opens right away. Students find it on their class page, or you can copy a student link from the next page.'
        : 'Players join from their class page. You start the game when everyone is in.'}</p>
    </form></main>`;
}

const hasDue = (values, selfPaced) => values.has_due ?? selfPaced;
function dueField(type, values, selfPaced) {
  const on = hasDue(values, selfPaced);
  const help = type === 'costs' ? 'At the due time it closes itself: unsubmitted saved work is scored and the answer key appears (if you chose to show it).'
    : type === 'pd_tournament' ? 'At the due time submissions close. The game page then reminds you to run the tournament.'
    : type === 'ultimatum' ? 'At the due time it closes itself, classmates are matched at random, and everyone sees their result. Without a due date, that happens when you close it.'
    : PARTNER_GAMES.includes(type) ? 'At the due time it closes itself. An unfinished attempt earns the share of the game that was played.'
    : 'At the due time it closes itself. Unfinished attempts are scored as they stand: rounds not played earn 0.';
  return html`<div class="due-field">
    <label class="switch wide"><input type="checkbox" name="f_has_due" ${on ? 'checked' : ''} data-change="ng-field"> <span>${type === 'pd_tournament' ? 'Close submissions on a due date' : 'Close it automatically on a due date'}</span>
      <span class="help">${help} You can change the date later, and give one student more time.</span></label>
    ${on ? html`<label for="f_due_at">Due date and time (your time zone)<input id="f_due_at" name="f_due_at" type="datetime-local" value="${values.due_at || defaultDue()}" data-input="ng-field" required></label>` : ''}
  </div>`;
}

// What an assignment with these settings looks like, or why it can't be graded
let soloNote = { key: '', html: '' };
function soloSummary(type, values) {
  const key = JSON.stringify([type, values]);
  if (soloNote.key === key) return soloNote.html;
  const problem = soloProblem(type, values);
  let out;
  if (problem) out = html`<div class="error"><strong>This assignment can't be graded yet.</strong> ${problem}</div>`;
  else {
    const c = normalizeConfig(type, { ...values, pace: 'self' });
    const p = soloPlan(type, values, scenarioSeeds(type, values, 1)[0]);
    out = html`<div class="note small">${c.scenarios > 1 ? `There are ${c.scenarios} scenarios. Each student gets them in a different order, one per attempt, and sees the best answers after each attempt.`
      : 'Every student gets the same numbers on every attempt, and sees the best answers after the first one.'}
      ${c.scenarios > 1 && !(c.cost_change > 0) ? html`<strong>Costs are the same in every scenario, so students can reuse best answers they have seen.</strong>` : ''}
      For example, with a wage of ${'$'}${p.costs.wage.toFixed(2)}, raw material at ${'$'}${p.costs.material_price.toFixed(2)} and a fixed cost of ${'$'}${p.costs.fixed_cost.toFixed(2)}:
      ${hasRivals(type) ? rivalSummary(type, c, p)
        : type === 'monopoly' ? p.rounds.map((r) => `Q = ${r.info.demand_a} − ${r.info.demand_b}P (best: ${r.best.participate ? `${r.best.quantity} at ${'$'}${r.best.price.toFixed(2)}` : 'sit out'})`).join('; ')
        : p.rounds.map((r) => `${'$'}${r.info.market_price.toFixed(2)} (best: ${r.best.participate ? `make ${r.best.quantity}` : 'sit out'})`).join('; ')}.
      Playing it takes about ${5 + (type === 'monopolistic' ? 3 : 2) * c.rounds} minutes.</div>`;
  }
  soloNote = { key, html: out };
  return out;
}

// Strategy games: who the partners are, how long it takes and how it is graded
function strategySummary(type, values) {
  const c = normalizeConfig(type, values);
  const graded = html`<strong>Graded by completion:</strong> ${type === 'ultimatum' ? 'submitting an answer earns 100' : 'finishing earns 100, whatever the student earned in the game'}. You give points for the written answers yourself.`;
  const what = {
    pd_live: `Each student plays ${c.matches} computer ${c.matches === 1 ? 'partner' : 'partners'}, one match each. The partners play in different ways, for example copying the student's last move, never forgiving a defection, or always defecting.`,
    public_goods: `Each student is in a group with ${c.group_size - 1} computer ${c.group_size === 2 ? 'player' : 'players'}. ${c.rounds_no_punish && c.rounds_punish ? `After round ${c.rounds_no_punish}, players can take tokens away from each other, and the look back at the end compares the two parts.` : ''}`,
    commons: `Each student shares a ${c.variant === 'simple' ? 'pool' : 'lake'} with ${c.group_size - 1} computer ${c.group_size === 2 ? 'player' : 'players'}. There is no chat.`,
    ultimatum: `Each student makes one offer${c.variant === 'dictator' ? '' : ' and says the smallest offer they would accept'}. There are no computer players. You see who was matched with whom; students do not.`,
  }[type];
  return html`<div class="note small">${what} ${type === 'ultimatum' ? '' : `Students are told that their partners are computer players, and see how they were programmed after each attempt. Playing it takes about ${partnerMinutes(type, c)} minutes.`} ${graded}</div>`;
}

function rivalSummary(type, c, p) {
  const b = benchmarks(type, { ...c, ...p.costs }, rivalCount(type) + 1), d = (v) => `${'$'}${v.toFixed(2)}`;
  return `${rivalCount(type)} computer rivals, with ${p.rounds.map((r) => r.info.buyers).join(', ')} buyers in the ${c.rounds} rounds. Rivals start around ${d(b.nash_price)}. ${type === 'monopolistic'
    ? `The plan that scores 100 ${p.reference.spend ? `spends ${d(p.reference.spend)} a round on branding for ${c.rounds - p.reference.stop} rounds` : 'spends nothing on branding'} and earns ${d(p.reference.total)}`
    : `The best price each round depends on what the rivals do, usually near that; the price that would earn all firms the most is ${d(b.joint_price)}`}`;
}

function costSummary(type, values) {
  const c = normalizeConfig(type, values);
  const q = 4 * c.productivity_half;
  return html`<div class="note small">With these settings, marginal cost = ${'$'}${c.mc_intercept.toFixed(2)} + ${c.mc_slope.toFixed(3)} × quantity.
    At ${q} ${c.product_plural}, one more hour of labor adds ${marginalProduct(q, c).toFixed(2)} ${c.product_plural}, so the next ${c.product} costs ${'$'}${(c.mc_intercept + c.mc_slope * q).toFixed(2)}.
    ${type === 'competitive' && c.market_rule !== 'cheapest' ? (() => { const b = benchmarks('competitive', c, 1); return `Market price: ${'$'}${b.price.toFixed(2)}${c.market_price > 0 ? '' : ' (the competitive equilibrium)'}. The best a firm can do is make about ${Math.round(b.quantity_per_firm)} ${c.product_plural} (marginal cost = price), for a profit of ${'$'}${b.profit_per_firm.toFixed(0)} per round.`; })() : ''}</div>`;
}

function costsSummary(values) {
  const m = costsModel(values);
  const c = m.c;
  const minAvc = Math.min(...m.rows.filter((r) => r.q).map((r) => r.avc));
  return html`<div class="note small">With these settings the correct supply schedule is
    ${m.supply.map((x) => `${'$'}${x.price} → ${x.q}`).join(', ')} ${c.product_plural}.
    The ${c.business} should close when the price${c.card_fee > 0 ? ' it keeps' : ''} is below ${'$'}${minAvc.toFixed(2)} (lowest average variable cost).
    ${c.pace === 'self' ? 'Self-paced: it opens as soon as you create it; students work individually.' : ''}</div>`;
}

function typeCard(t, classId) {
  return html`<button class="type-card gt-${t}" data-action="ng-type" data-type="${t}" data-class="${classId}">
    ${scene(t, normalizeConfig(t, {}), 'card-scene')}<strong>${GAME_LABELS[t]}</strong><span>${GAME_INFO[t].short}</span></button>`;
}

function field(s, v) {
  const id = `f_${s.key}`;
  // The help text describes the field instead of being part of its name.
  const by = s.help ? html`aria-describedby="${id}_help"` : '';
  const help = s.help ? html`<span class="help" id="${id}_help">${s.help}</span>` : '';
  const wrap = (input) => html`<div class="field ${s.wide ? 'wide-field' : ''}" data-key="${id}"><label for="${id}">${s.label}</label>${input}${help}</div>`;
  if (s.type === 'bool') return html`<div class="field" data-key="${id}"><label class="switch wide"><input type="checkbox" name="${id}" ${by} ${v ? 'checked' : ''} data-change="ng-field"> <span>${s.label}</span></label>${help}</div>`;
  if (s.type === 'text') return wrap(html`<input id="${id}" type="text" name="${id}" ${by} value="${v ?? ''}" maxlength="${s.maxlength || 40}" data-input="ng-field">`);
  if (s.type === 'select') return wrap(html`<select id="${id}" name="${id}" ${by} data-change="ng-field">${s.options.map(([val, lab]) => html`<option value="${val}" ${String(v) === val ? 'selected' : ''}>${lab}</option>`)}</select>`);
  // Limits only on whole-number fields: with a minimum, browsers also insist on min + n × step for the others.
  return wrap(html`<input id="${id}" type="number" name="${id}" ${by} value="${v}" ${s.step === 1 && s.min !== undefined ? html`min="${s.min}"` : ''} ${s.step === 1 && s.max !== undefined ? html`max="${s.max}"` : ''} step="${s.step ?? 'any'}" data-input="ng-field">`);
}

on('ng-type', (el) => {
  const t = el.dataset.type;
  setUi('newGame', () => ({ classId: el.dataset.class, type: t, preset: MARKETS.includes(t) ? 'standard' : null, values: { title: GAME_LABELS[t], ...defaultsFor(t) } }));
  window.scrollTo(0, 0);
});
on('ng-back', () => setUi('newGame', () => null));
on('ng-preset', (el) => {
  const ng = store.ui.newGame;
  const keep = ['title', 'pace', 'attempts', 'attempts_n', 'practice', 'grade_by', 'has_due', 'due_at', 'team_mode', 'team_size', 'rounds', 'round_seconds', 'scenarios', 'cost_change', 'reflect', 'reflection_q1', 'reflection_q2', 'reflection_q3', 'reflection_min', ...Object.keys(ASSIGNMENT_DEFAULTS[ng.type] || {})];
  const base = { ...defaultsFor(ng.type), ...Object.fromEntries(keep.filter((k) => k in ng.values).map((k) => [k, ng.values[k]])) };
  setUi('newGame', { preset: el.dataset.preset, values: { ...base, ...PRESETS[el.dataset.preset].patch } });
  for (const i of document.querySelectorAll('.settings input, .settings select')) i.dataset.dirty = '';
});
/** A start; every question can be changed. */
function suggestQuestions(ng) {
  if (!ng.values.reflection_q1) (SUGGESTED_QUESTIONS[ng.type] || []).forEach((q, i) => { ng.values[`reflection_q${i + 1}`] = q; });
}
on('ng-field', (el) => {
  const ng = store.ui.newGame;
  const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
  const key = el.name.startsWith('f_') ? el.name.slice(2) : el.name;
  ng.values = { ...ng.values, [key]: v };
  // Switching to an assignment fills in what suits one; every value can still be changed.
  if (key === 'pace') {
    const d = defaultsFor(ng.type);
    if (isSolo(ng.type, ng.values) && MARKETS.includes(ng.type)) ng.values.rounds = 8;
    else if (d.rounds) ng.values.rounds = d.rounds;
    for (const k of Object.keys(ASSIGNMENT_DEFAULTS[ng.type] || {})) ng.values[k] = v === 'self' ? ASSIGNMENT_DEFAULTS[ng.type][k] : d[k];
    if (ng.values.title === gameLabel(ng.type, v !== 'self')) ng.values.title = gameLabel(ng.type, v === 'self');
    if (ng.values.reflect) suggestQuestions(ng);
    if (ng.type === 'pd_tournament') ng.values = { ...ng.values, include_house: v === 'self', grade_by: v === 'self' ? 'completion' : 'points' };
    for (const i of document.querySelectorAll('.settings input, .settings select')) if (i !== el) i.dataset.dirty = '';
  }
  if (key === 'reflect' && v) suggestQuestions(ng);
  const stories = ng.type === 'costs' ? COST_STORIES : STORIES;
  if (key === 'story' && stories[v]) {
    ng.values = { ...ng.values, ...stories[v] };
    for (const k of Object.keys(stories[v])) { const i = document.querySelector(`[name="f_${k}"]`); if (i) i.dataset.dirty = ''; }
  }
  if ((MARKETS.includes(ng.type) || ng.type === 'costs' || ng.values.pace === 'self') && (el.type === 'number' || key === 'output' || key === 'prices')) rerender(); // refresh the summary
  if (el.tagName === 'SELECT' || el.type === 'checkbox') rerender(); // may show/hide dependent fields
});
on('create-game', async () => {
  const ng = store.ui.newGame;
  const { title, has_due: _d, due_at, ...config } = ng.values;
  for (const s of SETTINGS[ng.type]) if (s.type === 'number' && config[s.key] === '') delete config[s.key];
  const selfPaced = isSelfPaced(ng.type, config);
  if ((selfPaced || ng.type === 'pd_tournament') && hasDue(ng.values, selfPaced)) {
    const input = document.querySelector('[name="f_due_at"]');
    const iso = fromLocalInput(input?.value || due_at || defaultDue());
    if (!iso || new Date(iso).getTime() <= Date.now()) throw fieldFail(input, 'Pick a due date in the future, or turn off the due date.');
    config.due_at = iso;
  }
  if (selfPaced && config.reflect && !reflectionQuestions(config).length) throw fieldFail(document.querySelector('[name="f_reflection_q1"]'), 'Write at least one question, or turn the questions off.');
  if (isSolo(ng.type, config)) {
    const problem = soloProblem(ng.type, config);
    if (problem) throw new Error(problem);
  }
  const r = await rpc('create_session', { p_class: ng.classId, p_game_type: ng.type, p_title: title, p_config: config });
  store.ui.newGame = null;
  go(`#/teach/game/${r.id}`);
});
