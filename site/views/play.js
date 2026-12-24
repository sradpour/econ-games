import { html, store, setState, setUi, on, toast, announce, rerender, plural } from '../lib/dom.js';
import { rpc, watchSession } from '../lib/api.js';
import { gameLabel, gameShort, GAME_INFO, quizFor, quizTable, normalizeConfig } from '../lib/games.js';
import { syncClock, focusHeading } from '../app.js';
import { isSelfPaced, PARTNER_GAMES } from '../lib/engine.js';
import { statusChip } from './student.js';
import { decisionPanel, lastResult, historyBlock, publicBlock, finalBlock, stageLabel, roundsTotal, spokenResult } from './panels.js';
import { renderSolo, soloTitle, assignmentFacts, submitSolo } from './solo.js';
import { renderOffer } from './offers.js';
import { renderLab } from './lab.js';
import { reflectionBlock } from './reflection.js';
import { demoSubmit, demoPass, soloDemoJoin } from '../lib/demo.js';
import { startChatPolling, stopChatPolling, commonsLoaded } from './commons.js';
import { scene } from './scenes.js';
import { dueText, fmtDue } from '../lib/due.js';

const label = (s) => gameLabel(s.game_type, isSelfPaced(s.game_type, s.config));

let stopWatch = null;
let currentId = null;
let loading = false, again = false;

export function enterPlay(id) {
  currentId = id;
  setState({ game: null });
  store.ui.quiz = null; store.ui.preview = null; store.ui.pg = null; store.ui.peek = null; store.ui.soloMoved = null; store.ui.lab = null; store.ui.refl = null; store.ui.offer = null;
  load();
  stopWatch = watchSession(id, { onChange: load, onSaved: savedElsewhere });
  startChatPolling();
}
// Someone saved: my team reloads (we share the decision); everyone else only updates the head count.
function savedElsewhere(p, reload) {
  const g = store.game;
  if (!g?.session || g.demo) return;
  if (p.team_id && g.me?.team_id && p.team_id === g.me.team_id) { reload(300); return; }
  // Notices sent at the same moment can carry slightly stale counts, so the head count only moves up here.
  if (Number.isFinite(p.players) && p.players > (g.session.player_count || 0)) { g.session.player_count = p.players; rerender(); }
}
export function leavePlay() { stopWatch?.(); stopWatch = null; currentId = null; stopChatPolling(); }

async function load() {
  if (!currentId) return;
  if (loading) { again = true; return; }
  loading = true;
  try {
    const id = currentId;
    const asked = Date.now();
    const g = await rpc('get_state', { p_session: id });
    if (id !== currentId) return;
    // A round was played while this answer was on its way, so it is out of date: ask again.
    if (g.solo && (store.ui.soloActAt || 0) >= asked) { again = true; return; }
    if (g.joined && g.session?.game_type === 'pd_tournament' && g.session.status === 'running') {
      g.tprogress = await rpc('tournament_progress', { p_session: id }).catch(() => null);
    }
    syncClock(g.server_now);
    const prev = store.game;
    const stageKey = g.session ? `${g.session.round_no}:${g.session.stage}:${g.session.status}` : '';
    if (prev && prev._stageKey !== stageKey) { store.ui.preview = null; store.ui.pg = null; }
    g._stageKey = stageKey;
    if (prev?.session && !g.solo && !g.offer && prev._stageKey !== stageKey) roundChanged(prev, g);
    setState({ game: g });
    commonsLoaded(g);
  } catch (e) {
    // A game link opened by someone who isn't in the class yet: ask for the class code.
    const id = currentId;
    const hint = /Game not found/.test(e.message) ? await rpc('game_class_hint', { p_session: id }).catch(() => null) : null;
    if (id !== currentId) return;
    setState({ game: hint && hint.member === false ? { needsClass: hint } : { error: e.message } });
  } finally {
    loading = false;
    if (again) { again = false; load(); }
  }
}
export const reloadGame = load;

// A new round or stage: say what happened in one short message, and move to the heading unless the person is typing.
function roundChanged(prev, g) {
  const s = g.session;
  const r = g.results?.[g.results.length - 1];
  const fresh = r && r.round_no !== prev.results?.[prev.results.length - 1]?.round_no && s.game_type !== 'costs';
  const now = s.status === 'finished' ? 'The game is over.' : s.status === 'paused' ? 'The game is paused.'
    : s.round_no !== prev.session.round_no && s.stage ? `Round ${s.round_no} is open.` : s.stage ? `${stageLabel(s, g)}.` : '';
  announce(`${fresh ? `Round ${r.round_no} result: ${spokenResult(s.game_type, r)} ` : ''}${now}`);
  const typing = document.activeElement?.matches?.('input, textarea, select');
  if (!typing && (s.round_no !== prev.session.round_no || s.status !== prev.session.status)) focusHeading();
}

/** "Monopoly, round 3 of 8" */
export function playTitle() {
  const g = store.game;
  if (!g?.session) return '';
  const s = g.session;
  const cfg = normalizeConfig(s.game_type, s.config);
  if (!g.joined || s.status === 'finished') return g.offer?.result ? `${s.title}: your result` : s.title;
  if (!g.me?.passed_check) return `${s.title}: quick check`;
  if (g.solo) return soloTitle(g, cfg);
  if (g.offer) return s.title;
  const total = roundsTotal(s.game_type, cfg);
  return s.round_no > 0 && s.game_type !== 'costs' && s.stage !== 'writing' ? `${s.title}, round ${s.round_no}${total ? ` of ${total}` : ''}` : s.title;
}

// ---------------------------------------------------------------------------

export function renderPlay() {
  const g = store.game;
  if (!g) return html`<main id="main" tabindex="-1" class="page"><p class="muted">Loading game…</p></main>`;
  if (g.error) return html`<main id="main" tabindex="-1" class="page narrow"><h1>Can't open this game</h1><p>${g.error}</p><p><a href="#/">Back to your classes</a></p></main>`;
  if (g.needsClass) return joinClassPage(g.needsClass);
  const s = g.session;
  const cfg = normalizeConfig(s.game_type, s.config);
  return html`<main id="main" tabindex="-1" class="page play gt-${s.game_type}">
    ${g.trial ? html`<a class="back" href="${g.back}">← Back</a>
      <div class="demo-banner"><span>${g.note || 'Demo of an assignment. It works like the real one, but nothing is sent or saved.'}</span>
        <button class="link" data-action="trial-restart">Start over</button></div>`
      : g.demo ? html`<a class="back" href="#/demo">← All demos</a>
      <div class="demo-banner"><span>Demo: you're playing against computer players. There's no timer and nothing is saved.</span>
        <button class="link" data-action="demo-restart">Start over</button></div>
      ${s.game_type === 'commons' ? html`<div class="presets demo-variant"><span class="small muted">Version:</span>
        <button class="${cfg.variant !== 'simple' ? 'chosen' : ''}" data-action="demo-variant" data-variant="fishery">Fishery: choose how many fish to catch</button>
        <button class="${cfg.variant === 'simple' ? 'chosen' : ''}" data-action="demo-variant" data-variant="simple">Simple: extract or wait</button>
        <p class="small muted">Switching starts the demo over.</p></div>` : ''}` : html`<a class="back" href="#/">← ${s.class_name}</a>`}
    ${s.closes_at && s.status !== 'finished' && !g.demo ? dueBanner(g) : ''}
    ${!g.joined ? intro(g, cfg)
      : g.solo && (s.status === 'finished' || g.me.passed_check) ? renderSolo(g, cfg) // closed or not: the student's own score and review
      : g.offer && (s.status === 'finished' || g.me.passed_check) ? renderOffer(g, cfg)
      : s.status === 'finished' ? finished(g, cfg)
      : !g.me.passed_check ? quiz(g, cfg)
      : s.status === 'lobby' ? lobby(g, cfg)
      : s.team_mode === 'teams' && !g.me.team_id ? lateTeams(g)
      : live(g, cfg)}
    ${g.joined && g.me.passed_check ? reflectionBlock(g) : ''}
  </main>`;
}

const AT_DUE = {
  costs: "If you haven't submitted by then, your saved work is scored as it stands.",
  pd_tournament: 'Submit your strategy before then. A draft does not count.',
  ultimatum: 'After that, classmates are matched and your result shows here.',
};
function dueBanner(g) {
  const iso = g.session.closes_at;
  const left = new Date(iso).getTime() - Date.now();
  const soon = left > 0 && left < 864e5;
  return html`<p class="due-banner ${left <= 0 ? 'past' : soon ? 'soon' : ''}">${left <= 0
    ? html`The due date (${fmtDue(iso)}) has passed. ${g.session.game_type === 'pd_tournament' ? 'Your instructor will run the tournament.' : 'This assignment is closed for you.'}`
    : html`<strong>${dueText(iso)}</strong>${g.session.extended ? ' (your extension)' : ''}${soon ? ' (less than a day left)' : ''}. ${g.solo && PARTNER_GAMES.includes(g.session.game_type) ? 'If you have not finished by then, you earn the share of the game you played.' : g.solo ? 'Rounds you have not played by then earn 0.' : AT_DUE[g.session.game_type] || ''}`}</p>`;
}

function joinClassPage(h) {
  return html`<main id="main" tabindex="-1" class="page narrow join-first">
    <h1>Join the class first</h1>
    <p class="lede">This game is part of <strong>${h.class_name}</strong>${h.instructor ? html` (${h.instructor})` : ''}. Enter the class code from your instructor to join the class, then you'll go straight to the game.</p>
    <form class="card stack" data-action="join-class-for-game">
      <label for="jc_code">Class code<input id="jc_code" name="code" required placeholder="6 letters" autocomplete="off" autocapitalize="characters" maxlength="8" autofocus></label>
      ${h.wrong ? html`<p class="error-text">That code is for ${h.wrong}, not ${h.class_name}. You've joined ${h.wrong}; check the code for this class.</p>` : ''}
      <div class="row"><button class="primary" type="submit">Join and open the game</button></div>
    </form>
    <p class="small muted">Signed in as ${store.me?.email}. Wrong account? Sign out from the menu and sign in with your school account.</p>
    <p><a href="#/">Back to your classes</a></p>
  </main>`;
}
on('join-class-for-game', async (_f, d) => {
  const hint = store.game?.needsClass;
  const r = await rpc('join_class', { p_code: d.code });
  const { refreshMe } = await import('../app.js');
  await refreshMe().catch(() => {});
  const id = currentId;
  const g = await rpc('get_state', { p_session: id }).catch(() => null);
  if (!g) { setState({ game: { needsClass: { ...hint, wrong: r.name } } }); return; }
  toast(`Joined ${r.name}`);
  load();
});

function rulesList(s, cfg) {
  return html`<ul class="rules">${GAME_INFO[s.game_type].rules(cfg).map((r) => html`<li>${r}</li>`)}</ul>`;
}

function intro(g, cfg) {
  const s = g.session;
  const selfPaced = isSelfPaced(s.game_type, cfg);
  const writing = s.game_type === 'pd_tournament' && s.stage === 'writing'; // a tournament takes late joiners while strategies are written
  const late = s.open_for_me === false && s.status !== 'lobby' && s.status !== 'finished';
  const canJoin = s.status === 'lobby' || (s.status !== 'finished' && !late && (s.team_mode === 'teams' || selfPaced || writing));
  return html`<section class="intro">
    ${scene(s.game_type, cfg)}
    ${!s.title.startsWith(label(s)) ? html`<p class="kicker">${label(s)}</p>` : ''}
    <h1>${s.title}</h1>
    ${selfPaced ? '' : statusChip(s.status)}
    <p class="lede">${gameShort(s.game_type, cfg)}</p>
    ${selfPaced ? assignmentFacts(g, cfg) : ''}
    ${selfPaced ? html`<h2>How the game works</h2>` : ''}
    ${rulesList(s, cfg)}
    ${canJoin ? html`<button class="primary big" data-action="join-session">${selfPaced ? 'Continue to the quick check' : 'Join this game'}</button>`
      : late ? html`<p class="muted">The due date has passed. Ask your instructor if you need more time.</p>`
      : s.status === 'finished' ? html`<p class="muted">This game has finished.</p>`
      : html`<p class="muted">This game has already started. Wait for the next one.</p>`}
  </section>`;
}
on('join-session', async () => {
  if (store.game?.trial) { soloDemoJoin(); focusHeading(); return; }
  await rpc('join_session', { p_session: currentId }); await load(); focusHeading();
});

// ---------------------------------------------------------------------------
// Comprehension check

function quiz(g, cfg) {
  const s = g.session;
  if (!store.ui.quiz || store.ui.quiz.session !== s.id) store.ui.quiz = { session: s.id, items: quizFor(s.game_type, cfg), answers: {}, marks: {} };
  const qz = store.ui.quiz;
  return html`<section class="quiz">
    ${scene(s.game_type, cfg)}
    <p class="kicker">${s.title.startsWith(label(s)) ? s.title : `${label(s)}: ${s.title}`}</p>
    <h1>How this game works</h1>
    ${rulesList(s, cfg)}
    <h2>Quick check</h2>
    <p class="muted">Answer these to unlock the game.</p>
    ${quizTableView(quizTable(s.game_type, cfg))}
    <form data-action="check-quiz" class="stack">
      ${qz.items.map((item, i) => {
        const chosen = qz.answers[i];
        const mark = qz.marks[i];
        const wrong = mark === 'wrong';
        return html`<fieldset class="q ${mark || ''}">
          <legend>${item.q}</legend>
          ${item.options.map((o) => html`<label class="opt"><input type="radio" name="q${i}" value="${o}" ${chosen === o ? 'checked' : ''} data-change="quiz-pick" data-i="${i}" required> <span>${o}</span></label>`)}
          ${wrong ? html`<p class="feedback">Not quite. Re-read the rules above and try again.</p>` : mark === 'right' ? html`<p class="feedback ok">Correct.</p>` : ''}
        </fieldset>`;
      })}
      <button class="primary" type="submit">Check answers</button>
      ${g.demo ? html`<button type="button" class="link" data-action="demo-skip-check">Skip the check (demo only)</button>` : ''}
    </form>
  </section>`;
}
/** The table the questions ask about */
const quizTableView = (t) => (t ? html`<div class="card quiz-table"><div class="scroll"><table class="mini"><caption class="sr">Table for the quick check</caption>
    <thead><tr>${t.head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
    <tbody>${t.rows.map((r) => html`<tr>${r.map((v, i) => (i === 0 ? html`<th scope="row">${v}</th>` : html`<td>${v}</td>`))}</tr>`)}</tbody></table></div>
    <p class="small muted">${t.note}</p></div>` : '');
on('quiz-pick', (el) => {
  const qz = store.ui.quiz;
  qz.answers[el.dataset.i] = el.value;
  delete qz.marks[el.dataset.i];
  el.closest('fieldset')?.classList.remove('wrong', 'right');
});
on('check-quiz', async () => {
  const qz = store.ui.quiz;
  qz.items.forEach((item, i) => { qz.marks[i] = qz.answers[i] === item.answer ? 'right' : 'wrong'; });
  const ok = qz.items.every((item, i) => qz.answers[i] === item.answer);
  if (ok && store.game?.demo) { demoPass(); toast('All correct. You are in.'); focusHeading(); return; }
  if (ok) { await rpc('pass_check', { p_session: currentId }); toast('All correct. You are in.'); await load(); focusHeading(); }
  else {
    rerender();
    const n = qz.items.filter((_, i) => qz.marks[i] === 'wrong').length;
    announce(`${n} of ${qz.items.length} answers ${n === 1 ? 'is' : 'are'} not right yet. Your other answers are kept.`);
    requestAnimationFrame(() => document.querySelector('.q.wrong input')?.focus());
  }
});

// ---------------------------------------------------------------------------
// Lobby & teams

function lobby(g, cfg) {
  const s = g.session;
  if (s.team_mode !== 'teams') {
    return html`<section class="waiting">
      ${scene(s.game_type, cfg)}
      ${!s.title.startsWith(label(s)) ? html`<p class="kicker">${label(s)}</p>` : ''}
      <h1>${s.title}</h1>
      <div class="pulse" aria-hidden="true"></div>
      <p class="lede">You're in. The game starts when your instructor is ready.</p>
      <p class="muted">${plural(s.player_count, 'player')} joined so far.</p>
      ${s.game_type === 'pd_tournament' ? '' : rulesList(s, cfg)}
    </section>`;
  }
  return html`<section class="teams">
    ${!s.title.startsWith(label(s)) ? html`<p class="kicker">${label(s)}</p>` : ''}
    <h1>${s.title}</h1>
    <p class="lede">Form a team of up to ${s.team_cap}. Anyone without a team when the game starts is placed in one automatically.</p>
    ${teamPicker(g, true)}
  </section>`;
}

function teamPicker(g, canCreate) {
  const s = g.session;
  const mine = g.team;
  const ui = store.ui.teamEdit || {};
  return html`
    ${mine ? html`<div class="myteam card">
      ${ui.editing && canCreate ? html`<form class="inline" data-action="rename-team">
          <input name="name" value="${mine.name}" maxlength="40" required aria-label="Team name"><button class="primary" type="submit">Save</button>
          <button type="button" data-action="cancel-rename">Cancel</button></form>`
        : html`<div class="myteam-head"><h2>${mine.name}</h2>${canCreate ? html`<button class="link" data-action="start-rename">Rename</button>` : ''}</div>`}
      <ul class="members">${mine.members.map((m) => html`<li>${m.name}${m.is_me ? ' (you)' : ''}</li>`)}</ul>
      ${canCreate ? html`<button data-action="leave-team">Leave team</button>` : ''}
    </div>` : ''}
    ${canCreate ? html`<form class="createteam inline" data-action="create-team">
      <label class="sr" for="tn">New team name</label>
      <input id="tn" name="name" placeholder="New team name" maxlength="40" required><button class="primary" type="submit">Create team</button>
    </form>` : ''}
    <h3>${mine ? 'Other teams' : 'Teams'}</h3>
    ${(g.teams || []).filter((t) => t.id !== mine?.id).length === 0 ? html`<p class="muted">No other teams yet.</p>` : ''}
    <ul class="team-list">${(g.teams || []).filter((t) => t.id !== mine?.id).map((t) => {
      const full = t.members.length >= s.team_cap;
      return html`<li data-key="${t.id}" class="team-row">
        <div><strong>${t.name}</strong><span class="muted"> ${t.members.length}/${s.team_cap}</span>
        <div class="small muted">${t.members.join(', ') || 'Empty'}</div></div>
        <button data-action="join-team" data-team="${t.id}" ${full ? 'disabled' : ''}>${full ? 'Full' : 'Join'}</button>
      </li>`;
    })}</ul>`;
}
on('create-team', async (form, d) => { await rpc('create_team', { p_session: currentId, p_name: d.name }); form.reset(); await load(); });
on('join-team', async (el) => { await rpc('join_team', { p_team: el.dataset.team }); await load(); });
on('leave-team', async () => { await rpc('leave_team', { p_session: currentId }); await load(); });
on('start-rename', () => setUi('teamEdit', { editing: true }));
on('cancel-rename', () => setUi('teamEdit', { editing: false }));
on('rename-team', async (_f, d) => { await rpc('rename_team', { p_team: store.game.team.id, p_name: d.name }); setUi('teamEdit', { editing: false }); await load(); });

function lateTeams(g) {
  return html`<section class="teams"><h1>${g.session.title}</h1>
    <p class="lede">The game has started. Join one of the existing teams to play.</p>${teamPicker(g, false)}</section>`;
}

// ---------------------------------------------------------------------------
// Live game

export function timerBar(s, label = 'Time left') {
  if (s.status === 'paused') return html`<div class="timer paused"><span class="timer-label">Paused by your instructor</span></div>`;
  if (!s.stage_ends_at) return html`<div class="timer none"><span class="timer-label">No time limit this round</span></div>`;
  const total = Math.max(1, (new Date(s.stage_ends_at) - new Date(s.stage_started_at || s.stage_ends_at)) / 1000) || 60;
  return html`<div class="timer" data-deadline="${s.stage_ends_at}" data-total="${totalSeconds(s) || total}">
    <span class="timer-label">${label}</span><span class="timer-text">–:––</span>
    <span class="timer-track" aria-hidden="true"><span class="timer-fill"></span></span></div>`;
}
function totalSeconds(s) {
  const c = normalizeConfig(s.game_type, s.config);
  if (s.game_type === 'public_goods') return s.stage === 'punish' ? c.punish_seconds : c.contribute_seconds;
  if (s.game_type === 'ultimatum') return s.stage === 'respond' ? c.respond_seconds : c.offer_seconds;
  if (s.game_type === 'commons') return s.stage === 'chat' ? c.chat_seconds : c.decide_seconds;
  return c.round_seconds ?? c.writing_seconds;
}

function live(g, cfg) {
  const s = g.session;
  if (s.game_type === 'pd_tournament') return renderLab(g, cfg);
  if (s.game_type === 'costs') {
    return html`
      ${scene(s.game_type, cfg)}
      <section class="live-head">
        <div class="lh-title">${!s.title.startsWith(label(s)) ? html`<p class="kicker">${label(s)}</p>` : ''}<h1>${s.title}</h1></div>
      </section>
      ${isSelfPaced(s.game_type, cfg) ? '' : timerBar(s)}
      ${s.team_mode === 'teams' && g.team ? html`<div class="teamstrip"><strong>${g.team.name}</strong>
        <span>${g.team.members.map((m) => m.name).join(', ')} · anyone can edit</span></div>` : ''}
      ${s.status === 'paused' ? html`<p class="note">The game is paused. Your saved work stays in.</p>` : ''}
      ${decisionPanel(g, cfg)}
      <details class="rules-drawer"><summary>Rules</summary>${rulesList(s, cfg)}</details>`;
  }
  const total = roundsTotal(s.game_type, cfg);
  const season = s.game_type === 'commons' && g.assignment?.season;
  return html`
    ${scene(s.game_type, cfg)}
    <section class="live-head">
      <div class="lh-title">${!s.title.startsWith(label(s)) ? html`<p class="kicker">${label(s)}</p>` : ''}<h1>${s.title}</h1></div>
      <div class="round-badge"><span class="rb-n">${season || s.round_no}</span><span class="rb-of">${season ? 'season' : total ? `of ${total}` : 'round'}</span></div>
    </section>
    ${timerBar(s, s.game_type === 'commons' && s.stage === 'chat' ? 'Chat time left' : 'Time left')}
    ${s.team_mode === 'teams' && g.team ? html`<div class="teamstrip"><strong>${g.team.name}</strong>
      <span>${g.me.is_captain ? 'You are captain this round' : `Captain this round: ${g.me.captain_name || '–'}`}</span></div>` : ''}
    <div class="live-grid">
      <div class="col-main">
        <section class="decide card">
          <h2>${stageLabel(s, g)}</h2>
          ${decisionPanel(g, cfg)}
        </section>
        ${lastResult(g, cfg)}
      </div>
      <div class="col-side">
        ${publicBlock(g, cfg)}
        ${historyBlock(g, cfg)}
      </div>
    </div>
    <details class="rules-drawer"><summary>Rules</summary>${rulesList(s, cfg)}</details>`;
}

function finished(g, cfg) {
  const s = g.session;
  return html`<section class="final">
    ${scene(s.game_type, cfg)}
    ${!s.title.startsWith(label(s)) ? html`<p class="kicker">${label(s)}</p>` : ''}
    <h1>${s.title}</h1>
    <p class="lede">Game over.</p>
    ${s.game_type === 'pd_tournament' ? renderLab(g, cfg) : finalBlock(g, cfg)}
  </section>`;
}

// ---------------------------------------------------------------------------
// Submitting decisions

on('demo-skip-check', () => { demoPass(); focusHeading(); });

export async function submit(payload, message = 'Decision saved. You can change it until time runs out.') {
  if (store.game?.solo) { await submitSolo(payload); return; }
  if (store.game?.demo) {
    const before = store.game;
    demoSubmit(payload);
    if (store.game.session.round_no !== before.session.round_no || store.game.session.status !== before.session.status) roundChanged(before, store.game);
    return;
  }
  await rpc('submit_decision', { p_session: currentId, p_payload: payload });
  toast(message);
  await load();
}
