// Instructor control room for one game (+ projector view).
import { html, raw, store, setState, setUi, on, toast, money, num, pct, plural, confirmed, fieldFail } from '../lib/dom.js';
import { rpc, watchSession } from '../lib/api.js';
import { gameLabel, normalizeConfig, MARKETS, SETTINGS } from '../lib/games.js';
import { lineChart } from '../lib/chart.js';
import { benchmarks, isSelfPaced, isSolo, isOffer, PARTNER_GAMES } from '../lib/engine.js';
import { castText, earned, partnerSpoken } from './partners.js';
import { classTable } from './offers.js';
import { downloadCsv, flatten } from '../lib/csv.js';
import { runTournament, HOUSE, computerName } from '../lib/pd.js';
import { syncClock, go } from '../app.js';
import { statusChip } from './student.js';
import { timerBar, renderPlay } from './play.js';
import { startSoloDemo } from '../lib/demo.js';
import { courseSiteRows, scoreCell } from '../lib/grades.js';
import { roundsTotal, moveStrip, firmHistory } from './panels.js';
import { tournamentResults } from './lab.js';
import { costsInstructor, costsProjector, costsSolve } from './costs.js';
import { writeClipboard } from '../lib/tables.js';
import { fmtDue, toLocalInput, fromLocalInput, defaultDue, shortWhen } from '../lib/due.js';

let stop = null, current = null, loading = false, again = false;

let chatTimer = null;
export function enterControl(id) {
  current = id;
  setState({ ctrl: null });
  store.ui.ichat = null;
  load();
  // The instructor sees every save (progress, who submitted), refreshed at most about once a second.
  stop = watchSession(id, { onChange: load, onSaved: (_p, reload) => reload(800), spread: 0, pollMs: 8000 });
  chatTimer = setInterval(() => {
    const st = store.ctrl;
    if (st?.session?.game_type === 'commons' && !isSolo('commons', st.session.config) && st.session.status === 'running' && document.visibilityState === 'visible') loadChat();
  }, 3000);
}
export function leaveControl() { stop?.(); stop = null; current = null; clearInterval(chatTimer); chatTimer = null; }

let chatBusy = false;
async function loadChat() {
  if (!current || chatBusy) return;
  chatBusy = true;
  try {
    const id = current;
    const cur = store.ui.ichat?.session === id ? store.ui.ichat : { session: id, items: [], last: 0 };
    const rows = await rpc('instructor_messages', { p_session: id, p_after: cur.last });
    if (id !== current || (!rows.length && store.ui.ichat)) return;
    const items = [...cur.items, ...rows];
    setUi('ichat', () => ({ session: id, items, last: items.length ? items[items.length - 1].id : 0 }));
  } catch (e) { /* try again next time */ } finally { chatBusy = false; }
}

async function load() {
  if (!current) return;
  if (loading) { again = true; return; }
  loading = true;
  try {
    const id = current;
    const st = await rpc('instructor_state', { p_session: id });
    if (id !== current) return;
    if (st.session.game_type === 'competitive' && ['running', 'paused'].includes(st.session.status)) {
      st.round_info = await rpc('instructor_round_info', { p_session: id }).catch(() => null);
    }
    if (isSelfPaced(st.session.game_type, st.session.config) || st.session.closes_at) {
      st.progress = await rpc('instructor_progress', { p_session: id }).catch(() => null);
      if (isOffer(st.session.game_type, st.session.config)) st.offers = await rpc('instructor_offers', { p_session: id }).catch(() => null);
      if (Object.keys(st.progress?.questions || {}).length) st.reflections = await rpc('instructor_reflections', { p_session: id }).catch(() => null);
    }
    syncClock(st.server_now);
    setState({ ctrl: st });
    if (st.session.game_type === 'commons' && !isSolo('commons', st.session.config) && !store.ui.ichat) loadChat();
  } catch (e) { setState({ ctrl: { error: e.message } }); }
  finally { loading = false; if (again) { again = false; load(); } }
}

const siteUrl = () => location.origin + location.pathname.replace(/index\.html$/, '');
const gameLink = (id) => `${siteUrl()}#/play/${id}`;

on('copy-game-link', async (el) => {
  const ok = await writeClipboard(gameLink(el.dataset.id));
  toast(ok ? 'Link copied. Paste it into your course site or an email.' : `Copying is blocked in this browser. The link is ${gameLink(el.dataset.id)}`, ok ? 'info' : 'error');
});

// ---------------------------------------------------------------------------

export function renderControl(route) {
  const st = store.ctrl;
  if (!st) return html`<main id="main" tabindex="-1" class="page"><p class="muted">Loading…</p></main>`;
  if (st.error) return html`<main id="main" tabindex="-1" class="page narrow"><h1>Can't open this game</h1><p>${st.error}</p><a href="#/teach">Back</a></main>`;
  const s = st.session;
  const c = normalizeConfig(s.game_type, s.config);
  if (route.preview && (isSolo(s.game_type, c) || isOffer(s.game_type, c))) {
    if (!store.game?.trial || store.game.back !== `#/teach/game/${s.id}`) {
      startSoloDemo(s.game_type, s.config, { title: s.title, back: `#/teach/game/${s.id}`,
        note: 'Preview: this is what students see, with its own set of numbers. Nothing is saved and no grade changes.' });
    }
    return renderPlay();
  }
  if (route.projector) return projector(st, c);
  if (route.solve && s.game_type === 'costs') return costsSolve(st, c);
  const teamOf = Object.fromEntries(st.teams.map((t) => [t.id, t]));
  return html`<main id="main" tabindex="-1" class="page control gt-${s.game_type}">
    <a class="back" href="#/teach">← ${s.class_name}</a>
    <div class="ctrl-head">
      <div>${s.title !== gameLabel(s.game_type, isSelfPaced(s.game_type, c)) ? html`<p class="kicker">${gameLabel(s.game_type, isSelfPaced(s.game_type, c))}</p>` : ''}<h1>${s.title}</h1>${statusChip(s.status)}</div>
      <div class="join-box"><span class="small muted">Students join at</span><strong>${siteUrl().replace(/^https?:\/\//, '')}</strong>
        <span class="small muted">Class code <strong>${s.join_code}</strong></span>
        <button class="link copy-btn" data-action="copy-game-link" data-id="${s.id}" title="${gameLink(s.id)}">⧉ Copy student link</button></div>
    </div>
    ${st.last_error ? html`<div class="banner error"><p><strong>The game engine reported a problem:</strong> ${st.last_error}</p><button data-action="ctl" data-op="retry">Try again</button></div>` : ''}
    ${controls(st, c)}
    ${s.status === 'lobby' ? lobbyPanel(st, c) : ''}
    ${s.game_type === 'pd_tournament' ? tournamentPanel(st, c) : (s.status !== 'lobby' && !isSolo(s.game_type, c) && !isOffer(s.game_type, c) ? livePanels(st, c, teamOf) : '')}
    ${st.offers && s.status !== 'lobby' ? offersPanel(st, c) : ''}
    ${st.progress && s.status !== 'lobby' ? progressPanel(st, c) : ''}
    ${st.reflections && s.status !== 'lobby' ? answersPanel(st) : ''}
    ${displaySettings(st, c)}
    <div class="danger-zone"><button class="danger" data-action="delete-game">Delete this game and its results</button>
      <span class="small muted">For a game you couldn't finish or a test. Download the grades first if you need them.</span></div>
  </main>`;
}

function dueEditor(s) {
  return html`<form class="due-edit" data-action="set-due">
    <p class="due-now">${s.closes_at ? html`<strong>Due ${fmtDue(s.closes_at)}.</strong> ${s.game_type === 'pd_tournament' ? 'Submissions close then. You run the tournament after that.' : 'It closes itself then.'}` : html`<strong>No due date.</strong> ${s.game_type === 'pd_tournament' ? 'Students can submit until you run the tournament.' : 'It stays open until you close it.'}`}</p>
    <div class="inline"><label for="due_at" class="small">${s.closes_at ? 'Change the due date' : 'Set a due date'}</label>
      <input id="due_at" name="due_at" type="datetime-local" value="${toLocalInput(s.closes_at) || defaultDue()}" required>
      <button type="submit">${s.closes_at ? 'Save' : 'Set due date'}</button>
      ${s.closes_at ? html`<button type="button" class="link" data-action="clear-due">Remove due date</button>` : ''}</div>
  </form>`;
}
on('set-due', async (form, d) => {
  const iso = fromLocalInput(d.due_at);
  if (!iso) throw fieldFail(form.due_at, 'Pick a date and time.');
  if (new Date(iso).getTime() <= Date.now()) throw fieldFail(form.due_at, 'That time has already passed. Pick a later time.');
  await rpc('instructor_set_due', { p_session: current, p_due: iso });
  toast(`Due ${fmtDue(iso)}`);
  load();
});
on('clear-due', async () => {
  await rpc('instructor_set_due', { p_session: current, p_due: null });
  toast('Due date removed.');
  load();
});

// ---------------------------------------------------------------------------
// Assignments: open and close, and where every student stands

const attemptsText = (c, word = 'attempt') => (c.attempts === 'one' ? `one ${word} each` : c.attempts === 'set' ? `up to ${c.attempts_n} ${word}s, best score counts` : `unlimited ${word}s, best score counts`);
/** Has the class's due date passed while someone still has an extension? */
const onlyExtensions = (st) => st.session.status !== 'finished' && st.session.closes_at && new Date(st.session.closes_at) <= new Date(st.server_now)
  && st.progress?.last_due && new Date(st.progress.last_due) > new Date(st.server_now);

function closeButtons(st) {
  const ext = onlyExtensions(st);
  return html`${ext ? '' : html`<button class="danger" data-action="close-assignment">Close it now</button>`}
    ${(st.progress?.rows || []).some((r) => r.extension?.due_at && r.open) ? html`<button class="danger" data-action="close-assignment" data-all="1">Close it for everyone, extensions too</button>` : ''}`;
}
on('close-assignment', async (el) => {
  const all = !!el.dataset.all;
  if (!confirmed(el, all ? 'Close it for everyone? Students with an extension lose their extra time, and unfinished work is scored as it stands.'
    : 'Close it for the class now? Unfinished work is scored as it stands. Students with an extension keep their extra time.')) return;
  const r = await rpc('instructor_control', { p_session: current, p_action: all ? 'finish_all' : 'finish' });
  toast(r?.open_until ? `Closed for the class. Extensions stay open until ${fmtDue(r.open_until)}.` : 'Closed.');
  load(); setTimeout(load, 1500);
});

function soloControls(st, c) {
  const s = st.session;
  const rows = st.progress?.rows || [];
  const count = (x) => rows.filter((r) => r.status === x).length;
  const preview = html`<a class="button" href="#/teach/game/${s.id}/preview">Preview as student</a>`;
  if (s.status === 'lobby') {
    return html`<section class="card controls"><p class="big-line">Opening the assignment…</p>
      <p class="small muted">This takes a few seconds. If it doesn't open, press Try again.</p>
      <div class="row wrap"><button data-action="ctl" data-op="retry">Try again</button></div></section>`;
  }
  return html`<section class="card controls">
    <p class="big-line">${s.status === 'finished' ? 'Closed. Scores are final.' : onlyExtensions(st) ? `Closed for the class. Open for students with an extension until ${fmtDue(st.progress.last_due)}.` : 'Open: students can start any time.'}</p>
    <p>${count('submitted')} submitted · ${count('in_progress')} in progress${count('incomplete') ? ` · ${count('incomplete')} incomplete` : ''} · ${count('not_started')} not started</p>
    <p class="small muted">${isOffer(s.game_type, c) ? `${c.variant === 'dictator' ? 'Dictator' : 'Ultimatum'} game, splitting $${c.pie}. No computer players. ${s.status === 'finished' ? '' : 'When it closes, classmates are matched at random and everyone sees their result.'} Graded by completion.`
      : PARTNER_GAMES.includes(s.game_type) ? `Played with computer partners${c.practice ? ' after a practice round' : ''}, ${attemptsText(c)}. Graded by completion.`
      : `${c.rounds} rounds${c.practice ? ' after a practice round' : ''}, ${attemptsText(c)}. Graded by ${c.grade_by === 'completion' ? 'completion' : 'performance'}.`}</p>
    ${isOffer(s.game_type, c) ? '' : PARTNER_GAMES.includes(s.game_type) ? partnerMean(s.game_type, c, rows) : classMean(rows)}
    ${s.status === 'finished' ? html`<p class="small muted">To let one student in again, give them an extension below.</p>` : dueEditor(s)}
    <div class="row wrap">${preview}${s.status === 'finished' ? '' : closeButtons(st)}</div>
  </section>`;
}

const ROW_STATUS = { not_started: 'Not started', in_progress: 'In progress', submitted: 'Submitted', incomplete: 'Incomplete' };
function rowStatus(r, t) {
  if (t === 'pd_tournament' && ['in_progress', 'incomplete'].includes(r.status)) return 'Draft only: not entered';
  if (r.status === 'in_progress' && r.round !== null) return r.round === 0 ? 'In progress: practice' : `In progress: round ${r.round}`;
  return ROW_STATUS[r.status];
}

function progressPanel(st, c) {
  const s = st.session, t = s.game_type;
  const solo = isSolo(t, c), costs = t === 'costs', tour = t === 'pd_tournament', offer = isOffer(t, c), partners = solo && PARTNER_GAMES.includes(t);
  const raw = (r) => (r.raw === null ? '' : partners ? earned(t, Number(r.raw)) : money(r.raw, offer ? 0 : 2));
  const rows = st.progress.rows;
  const unfinished = rows.filter((r) => r.status !== 'submitted').length;
  const cols = 6 + (solo || tour || offer ? 1 : 0) + (tour || offer ? 0 : 1);
  return html`<section class="card progress-card"><h2>Students (${rows.length})</h2>
    <p class="small muted">A blank score means the student never started. 0 means they started but earned nothing.${costs || tour || offer ? '' : ' With no finished attempt, the unfinished one counts as it stands.'}${partners || offer ? ' What a student earned in the game does not change the score.' : ''}</p>
    ${rows.length ? html`<div class="scroll"><table class="mini"><caption class="sr">Where each student stands</caption><thead><tr><th scope="col">Student</th><th scope="col">Status</th><th scope="col">Score</th>
      ${solo || offer ? html`<th scope="col">${partners || offer ? 'Earned in the game' : 'Profit'}</th>` : tour ? html`<th scope="col">Rank bonus</th>` : ''}${tour || offer ? '' : html`<th scope="col">${costs ? 'Submissions' : 'Attempts'}</th>`}<th scope="col">Last activity</th><th scope="col">Extension</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>
      ${rows.map((r) => {
        const open = store.ui.prow === r.user_id;
        const e = r.extension;
        return html`<tr data-key="pr-${r.user_id}"><th scope="row">${r.name}</th><td>${rowStatus(r, t)}</td><td>${r.score === null ? '' : `${num(r.score, 1)}%`}</td>
          ${solo || offer ? html`<td>${raw(r)}</td>` : tour ? html`<td>${r.bonus === null ? '' : `+${num(r.bonus, 1)}`}</td>` : ''}${tour || offer ? '' : html`<td>${r.attempts}${r.limit !== null ? ` of ${r.limit}` : ''}${r.resets ? ` (${r.resets} reset)` : ''}</td>`}
          <td>${shortWhen(r.last_activity)}</td><td>${e ? [e.due_at ? `until ${fmtDue(e.due_at)}` : '', e.extra_attempts ? `+${e.extra_attempts} ${e.extra_attempts === 1 ? 'attempt' : 'attempts'}` : ''].filter(Boolean).join(', ') : ''}</td>
          <td><button type="button" class="link" data-action="p-open" data-user="${r.user_id}" aria-expanded="${open ? 'true' : 'false'}">${open ? 'Close' : 'Manage'}<span class="sr"> ${r.name}</span></button></td></tr>
          ${open ? html`<tr class="peek-row" data-key="prx-${r.user_id}"><td colspan="${cols}">${studentDetail(st, c, r)}</td></tr>` : ''}`;
      })}</tbody></table></div>` : html`<p class="muted">Nobody is in this class yet.</p>`}
    <div class="row wrap exports">
      ${unfinished ? html`<button type="button" data-action="copy-unfinished">Copy emails of students who haven't finished (${unfinished})</button>` : ''}
      <button type="button" data-action="p-export" data-kind="grades">Download grades</button>
      <button type="button" data-action="p-export" data-kind="site">Download for your course site (name, ID, email, score)</button>
      ${solo ? html`<button type="button" data-action="p-export" data-kind="rounds">Download all rounds</button>` : ''}
      ${offer ? html`<button type="button" data-action="p-export" data-kind="offers">Download all offers and matches</button>` : ''}</div>
  </section>`;
}

function studentDetail(st, c, r) {
  const s = st.session;
  const e = r.extension || {};
  const tour = s.game_type === 'pd_tournament', noTries = tour || isOffer(s.game_type, c);
  const canExtend = !(tour && s.status === 'finished');
  const tries = store.ui.pAttempts?.user === r.user_id ? store.ui.pAttempts.items : null;
  const base = s.closes_at && new Date(s.closes_at) > new Date() ? new Date(new Date(s.closes_at).getTime() + 3 * 864e5).toISOString() : null;
  return html`<div class="peek-body">
    <p class="small">${r.email}${r.student_id ? ` · ID ${r.student_id}` : ''} · ${r.due_at ? `Due ${fmtDue(r.due_at)}` : 'No due date'}</p>
    ${canExtend ? html`<form class="stack ext-form" data-action="set-extension" data-user="${r.user_id}">
      <h3>Extension for ${r.name}</h3>
      <div class="field"><label for="ext_due">New due date (your time zone)</label><input id="ext_due" name="ext_due" type="datetime-local" value="${toLocalInput(e.due_at) || toLocalInput(base) || defaultDue()}" aria-describedby="ext_due_h">
        <span class="help" id="ext_due_h">${s.status === 'finished' ? 'The assignment has closed. It opens again for this student only.' : s.closes_at ? `Must be later than the class due date. ${noTries ? '' : 'Leave it empty to give extra attempts only.'}` : 'This has no due date yet, so the extension counts once it has one.'}</span></div>
      ${noTries ? '' : html`<div class="field"><label for="ext_extra">Extra attempts</label><input id="ext_extra" name="ext_extra" type="number" min="0" max="50" step="1" value="${e.extra_attempts || 0}"></div>`}
      <div class="row wrap"><button type="submit" class="primary">Save extension</button>${r.extension ? html`<button type="button" data-action="remove-extension" data-user="${r.user_id}">Remove extension</button>` : ''}</div></form>`
      : html`<p class="small muted">The tournament has run. Reopen submissions to give an extension.</p>`}
    ${isSolo(s.game_type, c) ? tries === null ? html`<p class="muted">Loading rounds…</p>` : tries.length ? tries.map((a) => attemptDetail(s.game_type, a)) : html`<p class="muted">No attempts yet.</p>` : ''}</div>`;
}

/** The average of the students who finished. Students see it only after the due date, and only if 5 or more finished. */
function classMean(rows) {
  const done = rows.filter((r) => r.status === 'submitted' && r.score !== null).map((r) => Number(r.score));
  return done.length ? html`<p>Class average: <strong>${num(done.reduce((a, b) => a + b, 0) / done.length, 1)}%</strong> of ${plural(done.length, 'finished student')}. ${done.length < 5 ? 'Students see it only when 5 or more have finished and the due date has passed.' : 'Students see it once the due date has passed.'}</p>` : '';
}

/** Strategy games: everyone who finishes scores 100, so the average that says something is what a round earned. */
function partnerMean(t, c, rows) {
  const per = rows.filter((r) => r.status === 'submitted' && r.played).map((r) => Number(r.raw) / r.played);
  return per.length ? html`<p>Class average: <strong>${earned(t, Math.round((100 * per.reduce((a, b) => a + b, 0)) / per.length) / 100)}</strong> a ${t === 'commons' && c.variant !== 'simple' ? 'season' : 'round'} (${plural(per.length, 'finished student')}). ${per.length < 5 ? 'Students see it only when 5 or more have finished and the due date has passed.' : 'Students see it once the due date has passed.'}</p>` : '';
}

// Ultimatum and dictator: every offer, who it went to, and what the class did
function offersPanel(st, c) {
  const list = st.offers, dictator = c.variant === 'dictator', matched = list.some((o) => o.matched_at), usd = (v) => money(v, 0);
  if (!list.length) return html`<section class="card"><h2>Offers</h2><p class="muted">No offers yet.</p></section>`;
  const up = (x, y) => x - y;
  return html`${classTable(c, { students: list.length, offers: list.map((o) => o.offer).sort(up), mins: dictator ? null : list.map((o) => o.min_accept).sort(up) })}
    <section class="card"><h2>${matched ? 'Offers and matches' : 'Offers so far'} (${list.length})</h2>
      <p class="small muted">${matched ? 'Only you see the names. Students see their own two results, and the table above when 5 or more took part.' : 'Students can change their answer until it closes. Then everyone is matched at random: each student makes one offer and gets one.'}</p>
      <div class="scroll"><table class="mini"><caption class="sr">Every student's ${dictator ? 'choice' : 'offer and smallest acceptable offer'}${matched ? ', and who they were matched with' : ''}</caption>
        <thead><tr><th scope="col">Student</th><th scope="col">${dictator ? 'Gave' : 'Offered'}</th>${dictator ? '' : html`<th scope="col">Accepts at least</th>`}${matched ? html`<th scope="col">To</th>${dictator ? '' : html`<th scope="col">Answer</th>`}<th scope="col">Got an offer from</th><th scope="col">Amount</th>${dictator ? '' : html`<th scope="col">Own answer</th>`}<th scope="col">Earned</th>` : ''}</tr></thead>
        <tbody>${list.map((o) => html`<tr><th scope="row">${o.name}</th><td>${usd(o.offer)}</td>${dictator ? '' : html`<td>${usd(o.min_accept)}</td>`}${matched ? o.matched_at ? html`<td>${o.gave_to || 'Removed student'}</td>${dictator ? '' : html`<td>${o.gave_accepted ? 'Accepted' : 'Turned down'}</td>`}<td>${o.got_from || 'Removed student'}</td><td>${usd(o.got_offer)}</td>${dictator ? '' : html`<td>${o.got_accepted ? 'Accepted' : 'Turned down'}</td>`}<td>${usd(Number(o.earned_proposer) + Number(o.earned_responder))}</td>`
    : html`<td colspan="${dictator ? 4 : 6}">Not matched yet</td>` : ''}</tr>`)}</tbody></table></div></section>`;
}

// Written answers: read them all in one place, and give points
const ANSWER_STATUS = { none: 'No answer', draft: 'Draft only', submitted: 'Submitted' };
function answersPanel(st) {
  const q = st.progress.questions, keys = Object.keys(q).sort();
  const by = Object.fromEntries(st.reflections.map((r) => [r.user_id, r]));
  const rows = st.progress.rows.filter((r) => r.reflection !== 'none' || r.reflection_points !== null);
  const sent = rows.filter((r) => r.reflection === 'submitted').length;
  return html`<section class="card answers-card"><h2>Written answers (${sent} submitted)</h2>
    <ol class="small">${keys.map((k) => html`<li>${q[k]}</li>`)}</ol>
    <p class="small muted">Points save when you leave the box. They are in their own column in the grade downloads and never change the score. Students do not see them on this site.</p>
    ${rows.length ? rows.map((r) => { const a = by[r.user_id] || {}; const text = a.answers || a.draft || {};
      return html`<article class="answer-row" data-key="ans-${r.user_id}"><h3>${r.name} <span class="small muted">${ANSWER_STATUS[r.reflection]}${a.submitted_at ? ` ${shortWhen(a.submitted_at)}` : ''}</span></h3>
        ${keys.map((k, i) => html`<p class="answer"><strong>${i + 1}.</strong> ${text[k] || html`<span class="muted">No answer</span>`}</p>`)}
        <div class="field inline-field"><label for="pts_${r.user_id}">Points<span class="sr"> for ${r.name}</span></label><input id="pts_${r.user_id}" type="number" min="0" max="1000" step="any" value="${r.reflection_points ?? ''}" data-change="refl-points" data-user="${r.user_id}"></div></article>`; })
      : html`<p class="muted">No answers yet.</p>`}</section>`;
}
on('refl-points', async (el) => {
  const v = el.value.trim() === '' ? null : Number(el.value);
  if (v !== null && !(v >= 0 && v <= 1000)) throw fieldFail(el, 'Enter a number from 0 to 1000, or leave it empty.');
  await rpc('instructor_reflection_points', { p_session: current, p_user: el.dataset.user, p_points: v });
  el.dataset.dirty = '';
  toast(v === null ? 'Points cleared' : 'Points saved');
  load();
});

const DETAIL = {
  monopoly: ['Demand', (r) => `${r.info.demand_a} − ${r.info.demand_b}P`],
  competitive: ['Market price', (r) => money(r.info.market_price, 2)],
  oligopoly: ['Buyers', (r) => num(r.info.buyers)],
  monopolistic: ['Buyers', (r) => num(r.info.buyers)],
};
/** Strategy games: each decision in words, and who the partners were. */
function partnerDetail(t, a) {
  const c = normalizeConfig(t, store.ctrl.session.config);
  const where = (r) => (r.round_no === 0 ? 'Practice' : r.result.match && t === 'pd_live' ? `Partner ${r.result.match}, round ${r.result.round_in_match}` : r.result.season ? `Fishing game ${r.result.match}, season ${r.result.season}` : `Round ${r.info.round_no}${r.info.stage === 'punish' ? ', deductions' : ''}`);
  const partners = (r) => (t === 'pd_live' ? (r.review.cast ? castText(t, c, r.review.cast)[0] : '') : r.review.cast.map((p) => `${p.label}: ${castText(t, c, p.kind)[0]}`).join(', '));
  return html`<h3>Attempt ${a.attempt_no}: ${a.status === 'reset' ? `reset by ${a.reset_by || 'an instructor'}, ${shortWhen(a.reset_at)}` : `${num(a.score, 1)}%, earned ${earned(t, Number(a.profit))}`}</h3>
    <div class="scroll"><table class="mini rules-table"><caption class="sr">Attempt ${a.attempt_no}, decision by decision</caption><thead><tr><th scope="col">When</th><th scope="col">What happened</th><th scope="col">Computer ${t === 'pd_live' ? 'partner' : 'players'}</th></tr></thead><tbody>
      ${a.rounds.map((r) => html`<tr><th scope="row">${where(r)}</th><td class="wide-cell">${partnerSpoken(t, c, r.result)}</td><td>${partners(r)}</td></tr>`)}</tbody></table></div>
    ${a.status === 'reset' ? '' : html`<button type="button" data-action="reset-attempt" data-id="${a.id}" data-n="${a.attempt_no}">Reset attempt ${a.attempt_no}</button>`}`;
}
function attemptDetail(t, a) {
  if (PARTNER_GAMES.includes(t)) return partnerDetail(t, a);
  const say = (x, q) => (x ? (t === 'oligopoly' ? money(x, 2) : `${num(q)} at ${money(x, 2)}`) : 'sat out');
  const [head, cell] = DETAIL[t], brand = t === 'monopolistic';
  return html`<h3>Attempt ${a.attempt_no}: ${a.status === 'reset' ? `reset by ${a.reset_by || 'an instructor'}, ${shortWhen(a.reset_at)}` : `${num(a.score, 1)}%, profit ${money(a.profit, 2)}`}</h3>
    ${a.rounds[0]?.info.wage !== undefined ? html`<p class="small muted">Costs: wage ${money(a.rounds[0].info.wage, 2)}, raw material ${money(a.rounds[0].info.material_price, 2)}, fixed cost ${money(a.rounds[0].info.fixed_cost, 2)}.</p>` : ''}
    <div class="scroll"><table class="mini"><caption class="sr">Attempt ${a.attempt_no}, round by round</caption><thead><tr><th scope="col">Round</th><th scope="col">${head}</th><th scope="col">Choice</th>${brand ? html`<th scope="col">Branding</th>` : ''}<th scope="col">Profit</th><th scope="col">Best choice</th><th scope="col">Best profit</th><th scope="col">Points</th></tr></thead><tbody>
      ${a.rounds.map((r) => html`<tr><th scope="row">${r.round_no || 'Practice'}</th><td>${cell(r)}</td><td>${say(r.result.price, r.result.produced)}</td>${brand ? html`<td>${money(r.result.branding || 0)}</td>` : ''}<td>${money(r.result.profit, 2)}</td><td>${say(r.review.best.price, r.review.best.quantity)}</td><td>${money(r.review.best.profit, 2)}</td><td>${r.round_no && r.review.points !== null ? num(r.review.points, 1) : '–'}</td></tr>`)}</tbody></table></div>
    ${a.status === 'reset' ? '' : html`<button type="button" data-action="reset-attempt" data-id="${a.id}" data-n="${a.attempt_no}">Reset attempt ${a.attempt_no}</button>`}`;
}

async function loadAttempts(user) {
  if (!isSolo(store.ctrl.session.game_type, store.ctrl.session.config)) return;
  const items = await rpc('instructor_attempts', { p_session: current, p_user: user });
  if (store.ui.prow === user) setUi('pAttempts', () => ({ user, items }));
}
on('p-open', async (el) => {
  const user = el.dataset.user;
  store.ui.prow = store.ui.prow === user ? null : user;
  setUi('pAttempts', () => null);
  if (store.ui.prow) await loadAttempts(user);
});
on('set-extension', async (form, d) => {
  const iso = fromLocalInput(d.ext_due);
  const extra = Math.round(Number(d.ext_extra || 0));
  const s = store.ctrl.session;
  if (iso && new Date(iso) <= new Date()) throw fieldFail(form.ext_due, 'Pick a time in the future.');
  if (iso && s.closes_at && new Date(iso) <= new Date(s.closes_at)) throw fieldFail(form.ext_due, 'Pick a time after the class due date, or leave this empty.');
  if (!iso && !extra) throw fieldFail(form.ext_due, 'Pick a new due date, or give extra attempts.');
  await rpc('instructor_set_extension', { p_session: current, p_user: form.dataset.user, p_due: iso, p_extra: extra });
  toast('Extension saved. The student sees the new due date right away.');
  store.ui.prow = null; load();
});
on('remove-extension', async (el) => {
  if (!confirmed(el, 'Remove this extension? The class due date applies to this student again.')) return;
  await rpc('instructor_set_extension', { p_session: current, p_user: el.dataset.user, p_due: null, p_extra: 0 });
  toast('Extension removed'); load();
});
on('reset-attempt', async (el) => {
  if (!confirmed(el, `Reset attempt ${el.dataset.n}? It no longer counts, and the student gets it back. A record of it stays here.`)) return;
  await rpc('instructor_reset_attempt', { p_attempt: el.dataset.id });
  toast('Attempt reset'); await Promise.all([load(), loadAttempts(store.ui.prow)]);
});
on('copy-unfinished', async () => {
  const list = store.ctrl.progress.rows.filter((r) => r.status !== 'submitted').map((r) => r.email);
  if (!await writeClipboard(list.join(', '))) throw new Error(`Copying is blocked in this browser. The addresses are: ${list.join(', ')}`);
  toast(`Copied ${plural(list.length, 'email address', 'email addresses')}.`);
});
on('p-export', async (el) => {
  const st = store.ctrl, s = st.session, t = s.game_type;
  const { rows } = await rpc('instructor_progress', { p_session: current });
  const base = `${s.class_name} - ${s.title}`;
  if (el.dataset.kind === 'site') { downloadCsv(`${base} - course site.csv`, courseSiteRows(rows)); return; }
  if (el.dataset.kind === 'grades') {
    const q = st.progress?.questions || {}, keys = Object.keys(q).sort();
    const refl = keys.length ? Object.fromEntries((await rpc('instructor_reflections', { p_session: current })).map((r) => [r.user_id, r])) : {};
    const reflectionCells = (r) => (keys.length ? { 'reflection status': ANSWER_STATUS[r.reflection], ...Object.fromEntries(keys.map((k, i) => [`answer ${i + 1}: ${q[k]}`, (refl[r.user_id]?.answers || refl[r.user_id]?.draft || {})[k] || ''])), 'reflection points': r.reflection_points ?? '' } : {});
    downloadCsv(`${base} - grades.csv`, rows.map((r) => ({ name: r.name, student_id: r.student_id || '', email: r.email, status: rowStatus(r, t), 'score %': scoreCell(r),
      ...(PARTNER_GAMES.includes(t) || t === 'ultimatum' ? { [`earned in the game (${{ pd_live: 'points', public_goods: 'tokens' }[t] || '$'})`]: r.raw ?? '' } : isSolo(t, s.config) ? { 'total profit $': r.raw ?? '' } : t === 'pd_tournament' ? { 'tournament points': r.raw ?? '', 'rank bonus': r.bonus ?? '' } : {}),
      attempts: r.attempts, last_activity: r.last_activity || '', due: r.due_at || '', extension: r.extension?.due_at || '', extra_attempts: r.extension?.extra_attempts || '', ...reflectionCells(r) })));
    return;
  }
  if (el.dataset.kind === 'offers') {
    const yes = (v) => (v === null ? '' : v ? 'accepted' : 'turned down');
    downloadCsv(`${base} - offers.csv`, (await rpc('instructor_offers', { p_session: current })).map((o) => ({ name: o.name, student_id: o.student_id || '', email: o.email, offer: o.offer, accepts_at_least: o.min_accept ?? '',
      offer_went_to: o.gave_to || '', answer: yes(o.gave_accepted), earned_from_own_offer: o.earned_proposer ?? '', got_offer_from: o.got_from || '', offer_received: o.got_offer ?? '', own_answer: yes(o.got_accepted), earned_from_offer_received: o.earned_responder ?? '', submitted_at: o.submitted_at })));
    return;
  }
  const all = await rpc('instructor_attempts', { p_session: current, p_user: null });
  if (PARTNER_GAMES.includes(t)) { downloadCsv(`${base} - all rounds.csv`, partnerRows(t, normalizeConfig(t, s.config), all)); return; }
  downloadCsv(`${base} - all rounds.csv`, all.flatMap((a) => a.rounds.map(({ info: { practice: _p, rivals: _r, round_no: _n, ...info }, ...r }) => ({ name: a.name, student_id: a.student_id || '', email: a.email, attempt: a.attempt_no, attempt_status: a.status,
    round: r.round_no || 'practice', ...info, ...(r.result.rivals ? { rivals_average_price: avgPrice(r.result.rivals) } : {}), price: r.result.price ?? '', made: r.result.produced, sold: r.result.sold, ...(t === 'monopolistic' ? { branding: r.result.branding || 0 } : {}), revenue: r.result.revenue, total_cost: r.result.total_cost, profit: r.result.profit,
    best_price: r.review.best.price ?? '', best_quantity: r.review.best.quantity, best_profit: r.review.best.profit, points: r.round_no ? r.review.points ?? '' : '', decided_at: r.decided_at }))));
});

/** One spreadsheet row per decision in a strategy game */
function partnerRows(t, c, all) {
  const list = (r, f) => r.result.others.map(f).join(' ');
  const cells = {
    pd_live: (r) => ({ partner: r.result.match, round_with_partner: r.result.round_in_match, you: r.result.you, partner_move: r.result.them, points: r.result.points, partner_type: r.review.cast ? castText(t, c, r.review.cast)[0] : '' }),
    public_goods: (r) => ({ round: r.info.round_no, step: r.info.stage === 'punish' ? 'deductions' : 'contribution', put_in: r.result.contribution, others_put_in: list(r, (o) => o.contribution), pot: r.result.group_total, points_given: r.result.points_given ?? '', points_received: r.result.points_received ?? '', earned: r.result.earnings ?? '' }),
    commons: (r) => (r.result.variant === 'simple' ? { round: r.info.round_no, choice: r.result.choice, extracted: r.result.extractors, earned: r.result.earnings }
      : { fishing_game: r.result.match, season: r.result.season, fish_at_start: r.result.stock_start, caught: r.result.catch, others_caught: list(r, (o) => o.catch), fish_next_season: r.result.stock_next, earned: r.result.earnings }),
  }[t];
  return all.flatMap((a) => a.rounds.map((r) => ({ name: a.name, student_id: a.student_id || '', email: a.email, attempt: a.attempt_no, attempt_status: a.status, practice: r.round_no === 0 ? 'yes' : '', ...cells(r),
    ...(t === 'pd_live' ? {} : { computer_players: r.review.cast.map((p) => `${p.label}=${castText(t, c, p.kind)[0]}`).join('; ') }), decided_at: r.decided_at })));
}

const avgPrice = (list) => { const p = list.map((x) => x.price).filter((x) => x !== null); return p.length ? Math.round((100 * p.reduce((a, b) => a + b, 0)) / p.length) / 100 : ''; };

function selfPacedControls(st, c) {
  const s = st.session;
  const joined = st.players.length;
  const submitted = (st.results || []).filter((r) => !r.payload?.auto).length;
  const solve = html`<a class="button" href="#/teach/game/${s.id}/solve">Solve it on screen</a>`;
  const exports = s.status !== 'lobby' ? html`<div class="row wrap exports">
      <button data-action="export" data-kind="summary">Download grades (one row per student)</button>
      <button data-action="export" data-kind="detail">Download all submissions</button></div>` : '';
  if (s.status === 'lobby') {
    return html`<section class="card controls"><p class="big-line">Opening the ${c.attempts === 'one' ? 'assignment' : 'practice'}…</p>
      <p class="small muted">This takes a few seconds. If it doesn't open, press Try again.</p>
      <div class="row wrap"><button data-action="ctl" data-op="retry">Try again</button>${solve}</div></section>`;
  }
  if (s.status === 'finished') return html`<section class="card controls"><p class="big-line">Closed. Scores are final.</p><div class="row wrap">${solve}<a class="button" href="#/teach/game/${s.id}/projector">Projector view</a></div>${exports}</section>`;
  return html`<section class="card controls">
    <p class="big-line">${onlyExtensions(st) ? `Closed for the class. Open for students with an extension until ${fmtDue(st.progress.last_due)}.` : 'Open: students can join and submit any time.'}</p>
    <p>${joined} ${joined === 1 ? 'student has' : 'students have'} opened it · ${submitted} submitted · ${attemptsText(c, 'submission')}</p>
    <p class="small muted">Students find it on their class page, or you can share the student link. When it closes, anyone who saved work but never submitted is scored on what they saved${c.show_answers ? ', and everyone can see the answer key' : ''}.</p>
    ${dueEditor(s)}
    <div class="row wrap">${solve}<a class="button" href="#/teach/game/${s.id}/projector">Projector view</a>
      ${closeButtons(st)}</div>
    ${exports}
  </section>`;
}

function controls(st, c) {
  const s = st.session;
  if (isSolo(s.game_type, c) || isOffer(s.game_type, c)) return soloControls(st, c);
  if (s.game_type === 'costs' && c.pace === 'self') return selfPacedControls(st, c);
  const total = roundsTotal(s.game_type, c);
  const prog = st.required?.length ? st.decisions.filter((d) => st.required.includes(d.team_id)).length : 0;
  const isT = s.game_type === 'pd_tournament';
  if (isT && s.status !== 'lobby') return ''; // the tournament panel has its own buttons
  return html`<section class="card controls">
    ${s.status === 'lobby' ? html`<div class="row spread"><p class="big-line">${plural(st.players.length, 'player')} joined · ${st.players.filter((p) => p.passed_check).length} passed the check</p>
      <div class="row">${s.game_type === 'costs' ? html`<a class="button" href="#/teach/game/${s.id}/solve">Solve it on screen</a>` : ''}<a class="button" href="#/teach/game/${s.id}/projector">Projector view</a><button class="primary big" data-action="ctl" data-op="start">Start game</button></div></div>` : ''}
    ${['running', 'paused'].includes(s.status) && !isT ? html`
      <div class="ctrl-status"><div class="round-badge"><span class="rb-n">${s.round_no}</span><span class="rb-of">${total ? `of ${total}` : 'round'}</span></div>
        <div class="grow">${timerBar(s, s.stage === 'punish' ? 'Punishment stage' : s.stage === 'respond' ? 'Responses' : s.stage === 'chat' ? 'Chat closes in' : 'Round closes in')}
        ${s.game_type === 'commons' ? html`<p class="small muted">${commonsWhere(st, c)}</p>` : ''}
        ${st.round_info?.market_price != null ? roundPriceNote(st.round_info.market_price, c) : ''}
        <p class="big-line">${prog} of ${st.required.length} ${s.game_type === 'costs' ? 'have saved work' : 'submitted'}</p></div></div>
      <div class="row wrap">
        ${s.status === 'running' ? html`<button data-action="ctl" data-op="pause">Pause</button>` : html`<button class="primary" data-action="ctl" data-op="resume">Resume</button>`}
        <button data-action="ctl" data-op="extend" data-seconds="30">+30 seconds</button>
        <button data-action="ctl" data-op="extend" data-seconds="60">+1 minute</button>
        <button class="primary" data-action="ctl" data-op="end_stage">${s.game_type === 'costs' ? 'End and score now' : `End ${s.stage === 'chat' ? 'chat' : s.stage === 'punish' || s.stage === 'respond' ? 'stage' : 'round'} now`}</button>
        <a class="button" href="#/teach/game/${s.id}/projector">Projector view</a>
        ${s.game_type === 'costs' ? html`<a class="button" href="#/teach/game/${s.id}/solve">Solve it on screen</a>` : ''}
        <button class="danger" data-action="ctl" data-op="finish">End game</button>
      </div>` : ''}
    ${!isT && s.status !== 'lobby' ? html`<div class="row wrap exports">
      <button data-action="export" data-kind="summary">Download grades (one row per student)</button>
      <button data-action="export" data-kind="detail">Download all rounds</button>
      ${s.game_type === 'commons' && c.chat !== 'off' ? html`<button data-action="export-chat">Download chat log</button>` : ''}
      ${s.game_type === 'costs' && s.status === 'finished' ? html`<a class="button" href="#/teach/game/${s.id}/solve">Solve it on screen</a>` : ''}</div>` : ''}
  </section>`;
}

on('ctl', async (el) => {
  const op = el.dataset.op;
  if (op === 'finish' && !confirmed(el, 'End the game now? Scores so far become final.')) return;
  if (op === 'start' && store.ctrl.players.some((p) => !p.passed_check)
      && !confirmed(el, 'Some players have not passed the quick check yet; they cannot submit until they do.')) return;
  await rpc('instructor_control', { p_session: current, p_action: op, p_seconds: el.dataset.seconds ? Number(el.dataset.seconds) : null });
  if (op === 'start') toast('Starting…');
  setTimeout(load, 600); setTimeout(load, 2000);
});
on('ctl-peek', (el) => setUi('ctlPeek', () => (store.ui.ctlPeek === el.dataset.id ? null : el.dataset.id)));
on('delete-game', async (el) => {
  if (!confirmed(el, 'This deletes the game and all its results permanently.')) return;
  const classId = store.ctrl?.session?.class_id;
  await rpc('delete_session', { p_session: current });
  toast('Game deleted');
  go(classId ? `#/teach/class/${classId}` : '#/teach');
});

// ---------------------------------------------------------------------------
// Lobby

function lobbyPanel(st, c) {
  const s = st.session;
  const teams = st.teams.filter((t) => !t.is_solo);
  const unteamed = st.players.filter((p) => !p.team_id);
  return html`<section class="card">
    <h2>Players</h2>
    ${st.players.length === 0 ? html`<p class="muted">Nobody yet. Students open the game from their class page.</p>` : ''}
    ${s.team_mode === 'teams' ? html`
      <div class="team-admin">${teams.map((t) => html`<div class="team-box" data-key="${t.id}">
        <form class="inline" data-action="t-rename" data-team="${t.id}"><input name="name" value="${t.name}" aria-label="Team name"><button type="submit">Rename</button></form>
        <ul>${st.players.filter((p) => p.team_id === t.id).map((p) => playerLi(p, st))}</ul>
        <button class="link danger" data-action="t-delete" data-team="${t.id}">Remove team</button></div>`)}</div>
      ${unteamed.length ? html`<h3>Not on a team yet</h3><p class="small muted">They will be placed in teams with space when you start.</p><ul>${unteamed.map((p) => playerLi(p, st))}</ul>` : ''}`
      : html`<ul class="player-grid">${st.players.map((p) => playerLi(p, st))}</ul>`}
  </section>`;
}
function playerLi(p, st) {
  return html`<li data-key="${p.user_id}" class="player"><span>${p.name}</span>
    ${p.passed_check ? html`<span class="ok" title="Passed the quick check">✓</span>` : html`<button class="link small" data-action="p-check" data-user="${p.user_id}" title="Let them skip the check">mark checked</button>`}
    ${st.session.team_mode === 'teams' && st.teams.filter((t) => !t.is_solo).length ? html`<select data-change="p-move" data-user="${p.user_id}" aria-label="Move ${p.name}">
      <option value="">Move to…</option>${st.teams.filter((t) => !t.is_solo && t.id !== p.team_id).map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select>` : ''}
    <button class="link small danger" data-action="p-remove" data-user="${p.user_id}" data-name="${p.name}">remove</button></li>`;
}
const teamAct = (action, extra) => rpc('instructor_team_action', { p_session: current, p_action: action, p_team: extra.team ?? null, p_user: extra.user ?? null, p_name: extra.name ?? null }).then(load);
on('t-rename', async (form, d) => teamAct('rename', { team: form.dataset.team, name: d.name }));
on('t-delete', async (el) => { if (confirmed(el, 'Remove this team? Its members go back to having no team.')) await teamAct('delete_team', { team: el.dataset.team }); });
on('p-move', async (el) => { if (el.value) await teamAct('move_player', { team: el.value, user: el.dataset.user }); });
on('p-remove', async (el) => { if (confirmed(el, `Remove ${el.dataset.name} from this game?`)) await teamAct('remove_player', { user: el.dataset.user }); });
on('p-check', async (el) => teamAct('mark_checked', { user: el.dataset.user }));

// ---------------------------------------------------------------------------
// Live monitoring

function livePanels(st, c, teamOf) {
  const s = st.session;
  const t = s.game_type;
  if (t === 'costs') return costsInstructor(st, c, teamOf);
  const pubs = st.public;
  const b = st.outputs.benchmarks;
  const lastRound = pubs.length ? pubs[pubs.length - 1].round_no : null;
  const lastResults = st.results.filter((r) => r.round_no === lastRound);
  const totals = {};
  for (const r of st.results) totals[r.team_id] = (totals[r.team_id] || 0) + Number(r.earnings);
  const board = Object.entries(totals).map(([id, total]) => ({ id, name: teamOf[id]?.name || '?', total })).sort((x, y) => y.total - x.total);

  let chart = '';
  if (MARKETS.includes(t)) {
    const byRound = (k) => pubs.map((p) => [p.round_no, p[k]]);
    const prices = (fn) => pubs.map((p) => { const ps = st.results.filter((r) => r.round_no === p.round_no && r.payload.participated).map((r) => r.payload.price); return [p.round_no, ps.length ? fn(...ps) : null]; });
    const refs = [];
    if (b?.price) refs.push({ y: b.price, label: `${t === 'monopoly' ? 'Monopoly' : 'Competitive'} price ${money(b.price, 2)}` });
    if (b?.nash_price) refs.push({ y: b.nash_price, label: `Nash ${money(b.nash_price, 2)}` }, { y: b.joint_price, label: `Joint profit ${money(b.joint_price, 2)}` });
    chart = lineChart({ title: 'Prices by round', xInteger: true, xLabel: 'Round', yLabel: '$', refs,
      series: [{ name: t === 'monopoly' ? 'Average' : 'Market price', color: 'demand', dots: true, points: byRound(t === 'monopoly' ? 'average_price' : 'market_price') },
        { name: 'Highest', color: 'muted', dashed: true, points: prices(Math.max) }, { name: 'Lowest', color: 'muted', dashed: true, points: prices(Math.min) }] });
  } else if (t === 'pd_live') {
    chart = lineChart({ title: 'Cooperation rate', xInteger: true, xLabel: 'Round', yLabel: '%', yMax: 100, series: [{ color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p.cooperation_rate === null ? null : p.cooperation_rate * 100]) }] });
  } else if (t === 'public_goods') {
    chart = lineChart({ title: 'Average contribution', xInteger: true, xLabel: 'Round', yLabel: 'tokens',
      refs: c.rounds_punish > 0 && c.rounds_no_punish > 0 ? [] : [],
      series: [{ name: 'Average', color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p.average_contribution]) }] });
  } else if (t === 'commons') {
    chart = commonsChart(st, c);
  } else if (t === 'ultimatum') {
    chart = lineChart({ title: 'Offers', xInteger: true, xLabel: 'Round', yLabel: '$', series: [
      { name: 'Average offer', color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p.average_offer]) },
      ...(c.variant === 'dictator' ? [] : [{ name: 'Rejection rate × pie', color: 'supply', dashed: true, points: pubs.map((p) => [p.round_no, p.rejection_rate === null || p.rejection_rate === undefined ? null : p.rejection_rate * c.pie]) }])] });
  }

  return html`
    <div class="ctrl-grid">
      <section class="card">${raw(chart)}${b ? benchmarkNote(b) : ''}${t === 'public_goods' && c.rounds_punish ? html`<p class="small muted">Punishment starts in round ${c.rounds_no_punish + 1}.</p>` : ''}</section>
      <section class="card"><h2>Standings</h2>
        ${board.length ? html`<div class="scroll"><table class="board"><caption class="sr">Standings so far</caption><thead><tr><th scope="col">#</th><th scope="col">${s.team_mode === 'teams' ? 'Team' : 'Player'}</th><th scope="col">Total</th></tr></thead><tbody>
          ${board.slice(0, 50).map((r, i) => {
            const open = MARKETS.includes(t) && store.ui.ctlPeek === r.id;
            return html`<tr class="${open ? 'peek-open' : ''}" data-key="sb-${r.id}"><td>${i + 1}</td>
              <td>${MARKETS.includes(t) ? html`<button class="link peek" data-action="ctl-peek" data-id="${r.id}" aria-expanded="${open ? 'true' : 'false'}">${r.name}<span class="peek-caret" aria-hidden="true">${open ? '▾' : '▸'}</span></button>` : r.name}</td>
              <td>${MARKETS.includes(t) || t === 'commons' ? money(r.total, t === 'commons' ? 2 : 0) : num(r.total, 1)}</td></tr>
              ${open ? html`<tr class="peek-row" data-key="sbp-${r.id}"><td colspan="3">${firmHistory(st.results.filter((x) => x.team_id === r.id).map((x) => ({
                round_no: x.round_no, price: x.payload.participated ? x.payload.price : null, produced: x.payload.produced, sold: x.payload.sold,
                branding: x.payload.branding, profit: x.payload.profit })), t, st.public, r.name)}</td></tr>` : ''}`;
          })}</tbody></table></div>${MARKETS.includes(t) ? html`<p class="small muted">Click a name to see that firm's choices round by round.</p>` : ''}` : html`<p class="muted">After the first round.</p>`}
      </section>
    </div>
    ${['running', 'paused'].includes(s.status) ? currentDecisions(st, c, teamOf) : ''}
    ${t === 'commons' && c.chat !== 'off' ? chatMonitor(st, c) : ''}
    ${lastResults.length ? lastRoundTable(st, c, teamOf, lastResults, lastRound) : ''}`;
}

function benchmarkNote(b) {
  if (b.kind === 'commons' && b.variant === 'simple') return html`<p class="small muted">In a group of ${b.group_size}: everyone waits = ${money(b.all_wait_each)} each; everyone extracts = ${money(b.all_extract_each)} each; a lone extractor gets ${money(b.lone_extractor)}. ${b.note}</p>`;
  if (b.kind === 'commons') return html`<p class="small muted">Lake of ${b.capacity} (group of ${b.group_size}): the group can catch at most ${b.sustainable_group_catch} per season (${num(b.sustainable_per_person, 1)} each) and keep the lake full. If everyone takes the maximum, the group wants ${b.greedy_group_catch}. ${b.note}</p>`;
  if (b.kind === 'competitive') return html`<p class="small muted">Competitive equilibrium: price ${money(b.price, 2)}, ${num(b.quantity_per_firm)} units per firm, profit ${money(b.profit_per_firm)}.</p>`;
  if (b.kind === 'monopoly') return html`<p class="small muted">Profit-maximising monopoly: price ${money(b.price, 2)}, quantity ${num(b.quantity)}, profit ${money(b.profit)} (competitive price would be ${money(b.competitive_price, 2)}).</p>`;
  return html`<p class="small muted">With ${b.firms} firms: Nash price ${money(b.nash_price, 2)} (${num(b.nash_quantity)} units, profit ${money(b.nash_profit)}); joint-profit price ${money(b.joint_price, 2)} (profit ${money(b.joint_profit)}). ${b.note}</p>`;
}

function currentDecisions(st, c, teamOf) {
  const s = st.session;
  const dec = Object.fromEntries(st.decisions.map((d) => [d.team_id, d]));
  const req = st.required || [];
  const describe = (p) => {
    if (!p) return '';
    if (MARKETS.includes(s.game_type)) return p.participate === false ? 'sitting out' : [p.price !== undefined ? money(p.price, 2) : '', p.quantity !== undefined ? `× ${p.quantity}` : '', p.branding ? `brand ${money(p.branding)}` : ''].join(' ');
    if (p.move) return p.move === 'C' ? 'Cooperate' : 'Defect';
    if (p.ready) return 'ready';
    if (p.catch !== undefined) return `${p.catch} fish`;
    if (p.choice) return p.choice;
    if (p.contribution !== undefined) return `${p.contribution} tokens`;
    if (p.points) return Object.entries(p.points).map(([k, v]) => `${k}:${v}`).join(' ') || 'no points';
    if (p.offer !== undefined) return `offers $${p.offer}`;
    if (p.accept !== undefined) return p.accept ? 'accepts' : 'rejects';
    return JSON.stringify(p);
  };
  return html`<details class="card" open><summary>This ${s.stage === 'decide' || s.stage === 'move' ? 'round' : 'stage'}: ${s.stage === 'chat' ? 'who is ready' : 'who has submitted'}</summary>
    <ul class="sub-grid">${req.map((id) => html`<li class="${dec[id] ? 'in' : 'waiting'}" data-key="${id}"><span>${teamOf[id]?.name || '?'}</span>
      <span class="small">${dec[id] ? describe(dec[id].payload) : 'waiting'}</span></li>`)}</ul></details>`;
}

function lastRoundTable(st, c, teamOf, rows, roundNo) {
  const t = st.session.game_type;
  let head, row;
  if (MARKETS.includes(t)) {
    head = html`<tr><th scope="col">Firm</th><th scope="col">Price</th><th scope="col">Made</th><th scope="col">Sold</th>${t === 'monopolistic' ? html`<th scope="col">Brand</th>` : ''}<th scope="col">Profit</th><th scope="col">Total</th></tr>`;
    row = (r) => { const p = r.payload; return html`<tr><td>${teamOf[r.team_id]?.name}</td><td>${p.participated ? money(p.price, 2) : html`<span class="muted">${p.auto ? 'missed' : 'out'}</span>`}</td><td>${num(p.produced)}</td><td>${num(p.sold)}</td>${t === 'monopolistic' ? html`<td>${num(p.brand_stock)}</td>` : ''}<td class="${p.profit < 0 ? 'neg' : ''}">${money(p.profit)}</td><td>${money(p.cumulative)}</td></tr>`; };
  } else if (t === 'pd_live') {
    head = html`<tr><th scope="col">Player</th><th scope="col">Move</th><th scope="col">Partner's</th><th scope="col">Points</th><th scope="col">Total</th></tr>`;
    row = (r) => { const p = r.payload; return html`<tr><td>${teamOf[r.team_id]?.name}</td><td>${p.bye ? 'bye' : p.you}${p.auto ? '*' : ''}</td><td>${p.them || ''}</td><td>${p.points}</td><td>${p.cumulative}</td></tr>`; };
  } else if (t === 'commons' && c.variant === 'simple') {
    head = html`<tr><th scope="col">Player</th><th scope="col">Group</th><th scope="col">Choice</th><th scope="col">Extractors</th><th scope="col">Earned</th><th scope="col">Total</th></tr>`;
    row = (r) => { const p = r.payload; return html`<tr><td>${teamOf[r.team_id]?.name}</td><td>${p.label}</td><td>${p.choice}${p.auto ? '*' : ''}</td><td>${p.extractors} of ${p.group_size}</td><td>${money(p.earnings, 2)}</td><td>${money(p.cumulative, 2)}</td></tr>`; };
  } else if (t === 'commons') {
    head = html`<tr><th scope="col">Player</th><th scope="col">Lake</th><th scope="col">Fish at start</th><th scope="col">Caught</th><th scope="col">Group caught</th><th scope="col">Next season</th><th scope="col">Total</th></tr>`;
    rows = rows.slice().sort((a, b) => (a.payload.lake - b.payload.lake) || a.payload.label.localeCompare(b.payload.label));
    row = (r) => { const p = r.payload; return html`<tr><td>${teamOf[r.team_id]?.name}</td><td>${p.lake} (${p.label})</td><td>${p.stock_start}</td><td>${p.catch}${p.auto ? '*' : ''}${p.requested > p.catch ? html` <span class="small muted">asked ${p.requested}</span>` : ''}</td><td>${p.group_catch}</td><td class="${p.stock_next === 0 ? 'neg' : ''}">${p.stock_next}</td><td>${money(p.cumulative, 2)}</td></tr>`; };
  } else if (t === 'public_goods') {
    head = html`<tr><th scope="col">Player</th><th scope="col">Put in</th><th scope="col">Pot</th><th scope="col">Gave</th><th scope="col">Received</th><th scope="col">Earned</th></tr>`;
    row = (r) => { const p = r.payload; return html`<tr><td>${teamOf[r.team_id]?.name}</td><td>${p.contribution}${p.auto ? '*' : ''}</td><td>${p.group_total}</td><td>${p.points_given}</td><td>${p.points_received}</td><td>${num(p.earnings, 1)}</td></tr>`; };
  } else {
    head = html`<tr><th scope="col">Player</th><th scope="col">Role</th><th scope="col">Offer</th><th scope="col">Outcome</th><th scope="col">Earned</th></tr>`;
    row = (r) => { const p = r.payload; return html`<tr><td>${teamOf[r.team_id]?.name}</td><td>${p.role}</td><td>${p.offer ?? '–'}</td><td>${p.bye ? '' : p.no_offer ? 'no offer' : p.accepted ? 'accepted' : 'rejected'}</td><td>${p.points}</td></tr>`; };
  }
  return html`<details class="card"><summary>Round ${roundNo} results</summary><div class="scroll"><table class="mini"><caption class="sr">Results of round ${roundNo}</caption><thead>${head}</thead><tbody>${rows.map(row)}</tbody></table></div>
    <p class="small muted">* no decision submitted in time.</p></details>`;
}

// ---------------------------------------------------------------------------
// Display settings (can change any time)

function displaySettings(st, c) {
  const s = st.session;
  const keys = ['leaderboard', 'show_prices', 'reveal_at_end', 'auto_advance'];
  const fields = SETTINGS[s.game_type].filter((f) => keys.includes(f.key) && (!f.showIf || f.showIf(c)));
  const rest = SETTINGS[s.game_type].filter((f) => !keys.includes(f.key) && (!f.showIf || f.showIf(c)));
  return html`<details class="card"><summary>Settings</summary>
    ${fields.length ? html`<form class="stack" data-action="save-display">
      ${fields.map((f) => f.type === 'bool'
        ? html`<label class="switch"><input type="checkbox" name="${f.key}" ${c[f.key] ? 'checked' : ''}> <span>${f.label}</span></label>`
        : html`<label>${f.label}<select name="${f.key}">${f.options.map(([v, l]) => html`<option value="${v}" ${c[f.key] === v ? 'selected' : ''}>${l}</option>`)}</select></label>`)}
      <button type="submit">Save display settings</button></form>` : ''}
    <dl class="settings-list">${rest.map((f) => html`<div><dt>${f.label}</dt><dd>${f.type === 'select' ? (f.options.find(([v]) => v === String(c[f.key]))?.[1] ?? c[f.key]) : f.type === 'bool' ? (c[f.key] ? 'Yes' : 'No') : c[f.key]}</dd></div>`)}</dl>
    <p class="small muted">${s.status === 'lobby' ? 'To change the other settings, delete this game and create a new one.' : 'Game settings are locked once the game starts.'}</p>
  </details>`;
}
on('save-display', async (form) => {
  const s = store.ctrl.session;
  const patchCfg = {};
  for (const el of form.elements) if (el.name) patchCfg[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  await rpc('update_session', { p_session: s.id, p_title: s.title, p_config: { ...s.config, ...patchCfg } });
  toast('Saved'); load();
});

// ---------------------------------------------------------------------------
// Strategy tournament

function tournamentPanel(st, c) {
  const s = st.session;
  const teamOf = Object.fromEntries(st.teams.map((t) => [t.id, t]));
  const strat = Object.fromEntries(st.strategies.map((x) => [x.team_id, x]));
  const submitted = st.teams.filter((t) => strat[t.id]?.submitted);
  const ui = store.ui.tourn || {};
  if (s.status === 'lobby') return '';
  const ready = st.progress?.ready_to_run;
  const ext = onlyExtensions(st);
  return html`
    ${s.status === 'finished' ? '' : html`<section class="card controls">
      ${ready ? html`<p class="big-line ready-run">Submissions closed: ready to run.</p><p>Press Run tournament below. Students see the results right after.</p>`
        : ext ? html`<p class="big-line">Submissions are closed for the class.</p><p>Students with an extension can submit until ${fmtDue(st.progress.last_due)}. If you run the tournament now, they miss it.</p>` : ''}
      ${dueEditor(s)}</section>`}
    ${s.status !== 'finished' ? html`<section class="card">
      <div class="row spread"><h2>Strategies: ${submitted.length} of ${st.teams.length} submitted</h2>
        <button class="primary big" data-action="run-tournament" ${ui.running || !submitted.length ? 'disabled' : ''}>${ui.running ? `Running… ${Math.round((ui.progress || 0) * 100)}%` : 'Run tournament'}</button></div>
      <p class="small muted">The tournament runs in this browser in a sandbox (about a second), then results are saved and shown to students. Only submitted strategies play.</p>
      ${ui.error ? html`<p class="error">${ui.error}</p>` : ''}
      <ul class="strat-list">${st.teams.map((t) => { const x = strat[t.id]; return html`<li data-key="${t.id}"><details><summary><strong>${t.name}</strong>${x?.name ? html` <span class="small">“${x.name}”</span>` : ''}
        <span class="chip ${x?.submitted ? 'st-running' : 'st-lobby'}">${x?.submitted ? (x.has_newer_draft ? 'submitted, editing a new draft' : 'submitted') : x?.code ? 'draft only' : 'nothing yet'}</span> <span class="small muted">${t.members.join(', ')}</span></summary>
        ${x ? html`${x.name ? html`<p><strong>“${x.name}”</strong></p>` : ''}<p><em>${x.description || '–'}</em></p>${x.explanation ? html`<div class="explain">${x.explanation.split('\n').filter(Boolean).map((l) => html`<p>${l}</p>`)}</div>` : ''}
        <pre class="mono">${x.code}</pre>` : ''}</details></li>`; })}</ul>
      <div class="row"><button class="danger" data-action="ctl" data-op="finish">Close without a tournament</button></div>
    </section>` : html`<section class="card"><div class="row spread"><h2>Tournament results</h2>
        <div class="row"><button data-action="reopen-tournament">Reopen submissions</button>
        <button data-action="export" data-kind="summary">Download grades</button></div></div>
      ${tournamentResults({ outputs: st.outputs }, { instructor: true })}</section>`}`;
}

on('run-tournament', async (el) => {
  const st = store.ctrl;
  const early = st.session.closes_at && !st.progress?.ready_to_run;
  if (early && !confirmed(el, `Submissions are still open until ${fmtDue(st.progress?.last_due || st.session.closes_at)}${onlyExtensions(st) ? ' for students with an extension' : ''}. Run the tournament now anyway?`)) return;
  const c = normalizeConfig(st.session.game_type, st.session.config);
  const entrants = st.strategies.filter((x) => x.submitted && st.teams.some((t) => t.id === x.team_id))
    .map((x) => { const team = st.teams.find((t) => t.id === x.team_id).name; return { id: x.team_id, team_id: x.team_id, name: x.name || team, team, code: x.code }; });
  if (c.include_house) HOUSE.filter((h) => h.id !== 'house:random').forEach((h, i) => entrants.push({ id: h.id, name: computerName(i), house_name: h.name, code: h.code }));
  if (entrants.length < 2) throw new Error('At least two strategies are needed.');
  setUi('tourn', { running: true, progress: 0, error: null });
  try {
    const results = await runTournament(entrants, c, (p) => setUi('tourn', { progress: p }));
    await rpc('instructor_save_tournament', { p_session: st.session.id, p_results: results });
    toast('Tournament complete. Students can see the results now.');
    setUi('tourn', { running: false });
    await load();
  } catch (e) {
    setUi('tourn', { running: false, error: e.message });
  }
});
on('reopen-tournament', async (el) => {
  if (!confirmed(el, 'Reopen submissions? Students can change their strategies and you can run the tournament again.')) return;
  await rpc('instructor_reopen_tournament', { p_session: current });
  load();
});

// ---------------------------------------------------------------------------
// Exports

on('export', async (el) => {
  const ex = await rpc('export_session', { p_session: current });
  const base = `${ex.session.class_name} - ${ex.session.title}`;
  const final = ex.final?.leaderboard || [];
  const rankOf = Object.fromEntries(final.map((r) => [r.name, r.rank]));
  if (el.dataset.kind === 'summary') {
    const rows = ex.students.map((s) => ({
      student_name: s.student_name, student_id: s.student_id, email: s.email, team: s.team,
      total_earnings: Math.round(Number(s.total) * 100) / 100, rounds: s.rounds,
      average_per_round: s.rounds ? Math.round((Number(s.total) / s.rounds) * 100) / 100 : '',
      rank: rankOf[s.team] ?? '', passed_check: s.passed_check ? 'yes' : 'no',
    }));
    downloadCsv(`${base} - grades.csv`, rows);
  } else {
    const rows = ex.rows.map((r) => ({ student_name: r.student_name, student_id: r.student_id, email: r.email, team: r.team, round: r.round, earnings: r.earnings, submitted_by: r.decision_by, ...flatten(r.payload) }));
    downloadCsv(`${base} - all rounds.csv`, rows);
  }
});

// ---------------------------------------------------------------------------
// Projector

function projector(st, c) {
  const s = st.session;
  const t = s.game_type;
  const total = roundsTotal(t, c);
  const teamOf = Object.fromEntries(st.teams.map((x) => [x.id, x]));
  const totals = {};
  for (const r of st.results) totals[r.team_id] = (totals[r.team_id] || 0) + Number(r.earnings);
  const board = Object.entries(totals).map(([id, v]) => ({ name: teamOf[id]?.name || '?', v })).sort((a, b) => b.v - a.v).slice(0, 10);
  const showBoard = c.leaderboard === 'live' || (s.status === 'finished' && c.leaderboard !== 'never');
  const pubs = st.public;
  let chart = '';
  if (MARKETS.includes(t) && pubs.length) chart = lineChart({ title: 'Market price', xInteger: true, height: 260, series: [{ color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p[t === 'monopoly' ? 'average_price' : 'market_price']]) }] });
  if (t === 'pd_live' && pubs.length) chart = lineChart({ title: 'Cooperation rate (%)', xInteger: true, height: 260, yMax: 100, series: [{ color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, (p.cooperation_rate ?? 0) * 100]) }] });
  if (t === 'public_goods' && pubs.length) chart = lineChart({ title: 'Average contribution', xInteger: true, height: 260, series: [{ color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p.average_contribution]) }] });
  if (t === 'commons' && pubs.length) chart = commonsChart(st, c, 260);
  if (t === 'costs' && pubs.length) chart = costsProjector(st, c);
  if (t === 'ultimatum' && pubs.length) chart = lineChart({ title: 'Average offer ($)', xInteger: true, height: 260, series: [{ color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p.average_offer]) }] });
  const prog = st.required?.length ? st.decisions.filter((d) => st.required.includes(d.team_id)).length : 0;
  return html`<main id="main" tabindex="-1" class="projector gt-${t}">
    <a class="proj-exit" href="#/teach/game/${s.id}">Exit projector view</a>
    <h1>${s.title}</h1>
    ${s.status === 'lobby' || (isSelfPaced(t, c) && s.status === 'running') ? html`<div class="proj-join"><p>Go to</p><p class="proj-url">${siteUrl().replace(/^https?:\/\//, '')}</p>
      <p>Sign in, join class <strong class="proj-code">${s.join_code}</strong>, then open <strong>${s.title}</strong>.</p>
      <p class="proj-count">${plural(st.players.length, 'player')} in</p></div>` : ''}
    ${['running', 'paused'].includes(s.status) && t !== 'pd_tournament' && !isSelfPaced(t, c) ? html`<div class="proj-live">
      ${t === 'costs' ? '' : html`<div class="proj-round">Round <strong>${s.round_no}</strong>${total ? ` of ${total}` : ''}</div>`}
      ${st.round_info?.market_price != null ? html`<p class="proj-price">Market price this round: <strong>${money(st.round_info.market_price, 2)}</strong></p>` : ''}
      ${timerBar(s)}<p class="proj-count">${prog} of ${st.required.length} ${t === 'costs' ? 'have saved work' : 'submitted'}</p></div>` : ''}
    <div class="proj-grid">${chart ? html`<div class="card">${raw(chart)}</div>` : ''}
      ${showBoard && board.length ? html`<div class="card"><h2>Leaderboard</h2><ol class="proj-board">${board.map((r) => html`<li><span>${r.name}</span><strong>${MARKETS.includes(t) || t === 'commons' ? money(r.v) : t === 'costs' ? `${num(r.v, 1)}%` : num(r.v, 1)}</strong></li>`)}</ol></div>` : ''}
      ${t === 'pd_tournament' && s.status === 'finished' ? html`<div class="card wide">${tournamentResults({ outputs: st.outputs }, { instructor: true })}</div>` : ''}
    </div>
  </main>`;
}

// ---------------------------------------------------------------------------
// Tragedy of the commons

/** "Fishing game 1 of 2, season 3" for the open stage, worked out from the last resolved season. */
function commonsWhere(st, c) {
  if (c.variant === 'simple') return `Round ${st.session.round_no} of ${c.rounds}${st.session.stage === 'chat' ? ': groups are chatting' : ''}`;
  const last = st.public[st.public.length - 1];
  const match = !last ? 1 : last.match_over ? last.match + 1 : last.match;
  const season = !last || last.match_over ? 1 : last.season + 1;
  return `Fishing game ${match} of ${c.matches}, season ${season}${st.session.stage === 'chat' ? ': groups are chatting' : ''}. Each fishing game ends after a hidden ${c.min_seasons}–${c.max_seasons} seasons.`;
}

function commonsChart(st, c, height = 220) {
  const pubs = st.public;
  if (c.variant === 'simple') {
    return lineChart({ title: 'Share extracting', xInteger: true, xLabel: 'Round', yLabel: '%', yMax: 100, height,
      series: [{ name: 'Extracting', color: 'supply', dots: true, points: pubs.map((p) => [p.round_no, p.extract_rate === null ? null : p.extract_rate * 100]) },
        { name: 'Groups where all waited', color: 'demand', dashed: true, dots: true, points: pubs.map((p) => [p.round_no, p.groups ? (100 * p.groups_all_waited) / p.groups : null]) }] });
  }
  const nLakes = Math.max(0, ...pubs.map((p) => p.lakes?.length || 0));
  const lakeLines = Array.from({ length: Math.min(nLakes, 20) }, (_, i) => ({ color: 'muted',
    points: pubs.map((p) => { const l = p.lakes[i]; return [p.round_no, l ? (100 * l.next) / l.capacity : null]; }) }));
  return lineChart({ title: 'Fish left after regrowth (% of a full lake)', xInteger: true, xLabel: 'Round', yLabel: '% full', yMax: 100, height,
    series: [...lakeLines, { name: 'Average lake', color: 'demand', dots: true, points: pubs.map((p) => [p.round_no, p.average_level * 100]) }] });
}

function groupName(key, c) {
  const m = /g(\d+)$/.exec(key || '');
  return m ? `${c.variant === 'simple' ? 'Group' : 'Lake'} ${Number(m[1]) + 1}` : key;
}

function chatMonitor(st, c) {
  const items = (store.ui.ichat?.session === st.session.id ? store.ui.ichat.items : []).slice(-150).reverse();
  const who = c.variant === 'simple' ? 'Player' : 'Fisher';
  return html`<details class="card ichat" ${st.session.stage === 'chat' ? 'open' : ''}><summary>Group chat (${plural(store.ui.ichat?.items?.length || 0, 'message')})</summary>
    <p class="small muted">Students see each other only as ${who} A, B, C. You see names. Newest first; updates every few seconds.</p>
    ${items.length ? html`<ol class="ichat-list">${items.map((m) => html`<li data-key="${m.id}"><span class="small muted">Round ${m.round_no} · ${groupName(m.group_key, c)} · ${who} ${m.label} (${m.name || '?'})</span><span>${m.body}</span></li>`)}</ol>`
      : html`<p class="muted">No messages yet.</p>`}
  </details>`;
}

on('export-chat', async () => {
  const st = store.ctrl;
  const c = normalizeConfig(st.session.game_type, st.session.config);
  const rows = await rpc('instructor_messages', { p_session: current, p_after: 0 });
  downloadCsv(`${st.session.class_name} - ${st.session.title} - chat.csv`, rows.map((m) => ({
    round: m.round_no, group: groupName(m.group_key, c), label: m.label, student_name: m.name, student_id: m.student_id, email: m.email,
    message: m.body, time: new Date(m.at).toLocaleString(),
  })));
});

// This round's market price in perfect competition, with the best response for the instructor.
function roundPriceNote(P, c) {
  const b = benchmarks('competitive', { ...c, market_rule: 'fixed', market_price: P }, 1);
  return html`<p class="big-line">Market price this round: <strong>${money(P, 2)}</strong>
    <span class="small muted"> Best response: make ${num(b.quantity_per_firm)} (marginal cost = price), profit ${money(b.profit_per_firm)}.</span></p>`;
}
