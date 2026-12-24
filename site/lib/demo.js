// Demo mode: play any game alone in the browser against simulated players.
// Uses the same engine as real games; nothing is sent to the server.
import { startGame, resolveStage, normalizeConfig, benchmarks, attemptLimit, reflectionQuestions, wordCount, isOffer, GAME_LABELS } from './engine.js';
import { soloConfig, attemptSeed, startSolo, playSolo, decisionProblem } from './solo.js';
import { BOT_COUNT, botProfile, botDecide, fairShare, pickOne } from './bots.js';
import { exampleClass, split } from './offers.js';
import { gameLabel } from './games.js';
import { store, rerender } from './dom.js';

const DEMO_CONFIG = {
  competitive: { rounds: 6 }, monopolistic: { rounds: 6 }, oligopoly: { rounds: 6 }, monopoly: { rounds: 5 },
  pd_live: { matches: 2, min_rounds: 5, max_rounds: 8 },
  public_goods: { rounds_no_punish: 3, rounds_punish: 3, group_size: 4 },
  ultimatum: { rounds: 6 },
  commons: { matches: 2, min_seasons: 4, max_seasons: 6, chat: 'on', rounds: 5 },
  costs: {},
};
const MARKETS = ['competitive', 'monopolistic', 'oligopoly', 'monopoly'];
const pick = (arr) => pickOne(Math.random, arr);

let demo = null;

export function startDemo(gameType, options = {}) {
  const base = { ...DEMO_CONFIG[gameType], ...options, team_mode: 'individual', round_seconds: 0,
    contribute_seconds: 0, punish_seconds: 0, offer_seconds: 0, respond_seconds: 0, chat_seconds: 0, decide_seconds: 0 };
  const cfg = normalizeConfig(gameType, base);
  const n = BOT_COUNT[gameType];
  const letters = 'ABCDEFGHIJKLMNOP';
  const botName = (i) => (MARKETS.includes(gameType) || gameType === 'costs' ? `${cfg.business.charAt(0).toUpperCase() + cfg.business.slice(1)} ${letters[i]}` : `Computer player ${i + 1}`);
  const teams = [{ id: 'me', name: 'You' }, ...Array.from({ length: n }, (_, i) => ({ id: `bot${i}`, name: botName(i) }))];
  const g = startGame(gameType, cfg, teams, Math.random);
  demo = {
    type: gameType, config: g.config, state: g.state, open: g.open, teams,
    results: [], public: [], outputs: {}, finished: false, passed: false, myDecision: null,
    bench: benchmarks(gameType, g.config, teams.length),
    bots: Object.fromEntries(teams.slice(1).map((t, i) => [t.id, botProfile(gameType, i)])),
    chat: [], chatId: 0, chatOpened: null,
  };
  for (const o of g.outputs) if (o.visibility === 'students') demo.outputs[o.kind] = o.payload;
  store.ui.quiz = null; // the check is built from this demo's settings
  store.ui.cw = null;   // fresh worksheet for the costs game
  autoAdvance();
  publish();
}

export const demoActive = () => !!demo;
export function demoPass() {
  if (store.game?.trial) { trial.passed = true; publishTrial(); return; }
  if (demo) { demo.passed = true; publish(); }
}

export function demoSubmit(payload) {
  if (!demo || demo.finished || !demo.open.required.includes('me')) return;
  demo.myDecision = payload;
  resolveOnce();
  autoAdvance();
  publish();
}

// ---------------------------------------------------------------------------

function resolveOnce() {
  const d = demo;
  const decisions = {};
  for (const id of d.open.required) {
    decisions[id] = id === 'me' ? d.myDecision : botDecide({
      type: d.type, config: d.config, bench: d.bench, bot: d.bots[id], stage: d.open.stage, round_no: d.open.round_no,
      info: d.open.assignments.find((a) => a.team_id === id)?.info || {},
      last: d.results.filter((x) => x.team_id === id).at(-1)?.payload, lastPublic: d.public[d.public.length - 1]?.payload,
    });
  }
  const r = resolveStage({
    gameType: d.type, config: d.config, state: d.state, round_no: d.open.round_no, stage: d.open.stage,
    teams: d.teams, decisions,
  }, Math.random);
  d.state = r.state;
  d.results.push(...r.results);
  d.public.push(...r.round_public);
  for (const o of r.outputs) if (o.visibility === 'students') d.outputs[o.kind] = o.payload;
  d.myDecision = null;
  if (r.finished) { d.finished = true; return; }
  d.open = r.open;
}

// ---------------------------------------------------------------------------
// Commons demo chat: computer groupmates answer (and do not always keep their word).

const myInfo = () => demo.open.assignments.find((a) => a.team_id === 'me')?.info || {};
const groupmates = () => {
  const st = demo.state;
  const gi = st.group_of?.me;
  return gi === undefined ? [] : st.groups[gi].filter((x) => x !== 'me');
};
function botSay(id, body) {
  const info = myInfo();
  demo.chat.push({ id: ++demo.chatId, key: info.group_key, round_no: demo.open.round_no, label: demo.state.labels[id], body, mine: false });
}
function openChatIfNeeded() {
  const d = demo;
  if (d.type !== 'commons' || d.finished || d.open.stage !== 'chat' || d.chatOpened === d.open.round_no) return;
  d.chatOpened = d.open.round_no;
  const info = myInfo();
  const mates = groupmates();
  if (!mates.length || Math.random() < 0.3) return;
  const id = pick(mates);
  if (info.variant === 'simple') botSay(id, pick(['hi', 'Should we all wait?', 'What is everyone doing this round?']));
  else if (info.stock > 0) botSay(id, pick(['Hi everyone.', `${info.stock} fish left. How many each?`, 'How many are we taking this season?']));
}

export function demoChatSend(body) {
  const d = demo;
  if (!d || d.type !== 'commons' || d.open.stage !== 'chat') return;
  const info = myInfo();
  d.chat.push({ id: ++d.chatId, key: info.group_key, round_no: d.open.round_no, label: info.label, body, mine: true });
  publish();
  const n = Number((body.match(/\d+/) || [])[0]);
  const wantsWait = /wait/i.test(body);
  const round = d.open.round_no;
  groupmates().forEach((id, k) => {
    setTimeout(() => {
      if (!demo || demo !== d || d.open.round_no !== round || d.open.stage !== 'chat') return;
      const bot = d.bots[id];
      if (info.variant === 'simple') {
        if (wantsWait) {
          bot.promise = { round, value: 'wait' };
          botSay(id, bot.kind === 'extractor' ? pick(['Sure, waiting.', 'ok']) : pick(["Yes, let's all wait.", 'Agreed, I wait.']));
        } else if (Math.random() < 0.7) botSay(id, pick(['If we all wait we each get double.', 'ok', 'I will wait if you do.']));
      } else if (Number.isFinite(n) && n >= 0) {
        bot.promise = { round, value: n };
        botSay(id, bot.kind === 'greedy' ? pick(['Deal.', `Sure, ${n}.`, 'ok']) : pick([`OK, ${n} each.`, `${n} works for me.`]));
      } else if (Math.random() < 0.75) {
        botSay(id, pick(['hi', `If we each take ${fairShare(info, d.config)} the lake refills.`, "I won't take much this season.", 'ok']));
      }
      publish();
    }, 900 + k * 900 + Math.random() * 600);
  });
}

// Stages where you have nothing to do (a bye, or the other side's turn) resolve on their own.
function autoAdvance() {
  let guard = 0;
  while (!demo.finished && !demo.open.required.includes('me') && guard++ < 200) resolveOnce();
}

function publish() {
  const d = demo;
  openChatIfNeeded();
  const name = Object.fromEntries(d.teams.map((t) => [t.id, t.name]));
  const mine = d.results.filter((r) => r.team_id === 'me');
  const g = {
    demo: true,
    server_now: new Date().toISOString(),
    session: {
      id: `demo-${d.type}`, title: `${GAME_LABELS[d.type]} (demo)`, game_type: d.type, config: d.config,
      status: d.finished ? 'finished' : 'running', round_no: d.open.round_no, stage: d.open.stage,
      stage_ends_at: null, team_mode: 'individual', team_cap: 1, class_name: 'Demo', player_count: d.teams.length,
    },
    joined: true,
    me: { passed_check: d.passed, team_id: 'me', is_captain: true, required: !d.finished && d.open.required.includes('me'), decision: null },
    team: { id: 'me', name: 'You', members: [{ name: 'You', is_me: true }] },
    assignment: d.open.assignments.find((a) => a.team_id === 'me')?.info || null,
    results: mine.map((r) => ({ ...r.payload, round_no: r.round_no })),
    public: d.public.map((p) => ({ ...p.payload, round_no: p.round_no })),
    outputs: d.outputs,
  };
  if (d.type === 'commons') {
    const key = g.assignment?.group_key ?? d.chat[d.chat.length - 1]?.key;
    g.chat = { items: d.chat.filter((m) => m.key === key) };
  }
  if (d.finished && MARKETS.includes(d.type)) {
    g.all_results = d.results.map((r) => ({ team: name[r.team_id], round_no: r.round_no, price: r.payload.price,
      produced: r.payload.produced, sold: r.payload.sold, branding: r.payload.branding, profit: r.payload.profit }));
  }
  store.game = g;
  store.ui.preview = null; store.ui.pg = null;
  rerender();
}

// ---------------------------------------------------------------------------
// An assignment played in this browser only: the public demo and the instructor's "Preview as student".
// Same rules, scoring and screens as the real thing (solo.js), but nothing is sent or saved.

let trial = null;

export function startSoloDemo(gameType, config = {}, { title, back, note } = {}) {
  demo = null;
  const c = gameType === 'ultimatum' ? normalizeConfig(gameType, { ...config, pace: 'self' }) : soloConfig(gameType, config);
  trial = { type: gameType, config: c, title: title || `${gameLabel(gameType, true)} assignment (demo)`, back: back || '#/demo', note,
    seed: Math.floor(Math.random() * 4294967296), joined: false, passed: false, attempts: [], limit: attemptLimit(c),
    questions: Object.fromEntries(reflectionQuestions(c).map((q) => [q.key, q.text])), refl: { draft: {}, answers: null, submitted_at: null } };
  store.ui.refl = null; store.ui.offer = null; store.ui.pg = null; store.ui.preview = null; store.ui.soloMoved = null; store.ui.soloActAt = 0;
  store.ui.quiz = null;
  publishTrial();
}
export function soloDemoJoin() { trial.joined = true; publishTrial(); }

/** The same answers the assignment edge function gives. */
export function soloDemoAct({ action, round_no, decision }) {
  const t = trial;
  const active = t.attempts.find((a) => a.status === 'active');
  if (action === 'start' && !active) {
    const no = t.attempts.length + 1, seed = attemptSeed(t.type, t.config, t.seed, 'me', no);
    const s = startSolo(t.type, t.config, seed, { practice: t.config.practice && no === 1 });
    t.attempts.push({ id: `trial-${no}`, attempt_no: no, status: 'active', seed, state: s.state, round_no: s.round_no, info: s.info, rounds: [], score: 0, profit: 0, played: 0 });
  }
  let played = false;
  if (action === 'decide' && active && active.round_no === round_no) {
    const bad = decisionProblem(t.type, t.config, decision, active.info);
    if (bad) throw Object.assign(new Error(bad.message), { field: bad.field });
    const p = playSolo(t.type, t.config, active.seed, active.state, round_no, decision);
    active.rounds.push({ round_no, info: active.info, result: p.result, review: p.review, hint: p.hint });
    const { score, profit, played: done } = p.score;
    Object.assign(active, { state: p.state, round_no: p.round_no, info: p.info, score, profit, played: done, status: p.finished ? 'submitted' : 'active', submitted_at: p.finished ? new Date().toISOString() : null });
    played = true;
  }
  return { played, solo: trialState() };
}
// Ultimatum and dictator: the student's own offer, then (on request) a result with a made-up class
const trialOffer = () => ({ open: !trial.result, closed: !!trial.result, mine: trial.offer || null, result: trial.result || null, class: trial.class || null });
export function offerDemoSave(offer, min) {
  trial.offer = { offer, min_accept: trial.config.variant === 'dictator' ? null : min, submitted_at: new Date().toISOString() };
  return trialOffer();
}
export function offerDemoResult() {
  const { offer, min_accept: min } = trial.offer, { pie } = trial.config, dictator = min === null;
  const { offers, mins } = exampleClass(pie), any = (list) => list[Math.floor(Math.random() * list.length)];
  const theirMin = dictator ? null : any(mins), theirOffer = any(offers), gave = split(offer, theirMin, pie), got = split(theirOffer, min, pie);
  trial.result = { gave_min: theirMin, gave_accepted: gave.yes, earned_proposer: gave.proposer, got_offer: theirOffer, got_accepted: got.yes, earned_responder: got.responder };
  const up = (x, y) => x - y;
  trial.class = { students: offers.length + 1, offers: [...offers, offer].sort(up), mins: dictator ? null : [...mins, min].sort(up) };
  trial.note = 'Example with made-up classmates. In a real assignment these are the choices your class made.';
  publishTrial();
}
const trialReflection = () => ({ questions: trial.questions, ready: !!trial.offer || trial.attempts.some((a) => a.status === 'submitted'), open: true, ...trial.refl });
/** The same checks the database makes when a student saves or submits answers. */
export function soloDemoReflect(answers, submit, min) {
  if (submit) for (const k of Object.keys(trial.questions).sort()) {
    const n = wordCount(answers[k]);
    if (!n) throw new Error('Answer every question before you submit.');
    if (n < min) throw new Error(`Answer ${k.slice(1)} has ${n} words. It needs at least ${min}.`);
  }
  trial.refl = submit ? { draft: answers, answers, submitted_at: new Date().toISOString() } : { ...trial.refl, draft: answers };
  return trialReflection();
}
function trialState() {
  const t = trial;
  const active = t.attempts.some((a) => a.status === 'active');
  const used = t.attempts.length;
  return { open: true, limit: t.limit, used, can_start: !active && (t.limit === null || used < t.limit),
    attempts: t.attempts.map(({ seed, state, ...a }) => ({ ...a, score: a.status === 'submitted' ? a.score : null,
      rounds: a.rounds.map(({ review, hint, ...r }) => ({ ...r, ...(a.status === 'submitted' ? { hint, review } : {}) })) })) };
}
function publishTrial() {
  const t = trial;
  store.game = {
    demo: true, trial: true, back: t.back, note: t.note, server_now: new Date().toISOString(),
    session: { id: `trial-${t.type}`, title: t.title, game_type: t.type, config: t.config, status: 'running', round_no: 0, stage: 'play',
      stage_ends_at: null, team_mode: 'individual', team_cap: 1, class_name: 'Demo', player_count: 1, self_paced: true, open_for_me: true, attempt_limit: t.limit, closes_at: null },
    joined: t.joined, me: { passed_check: t.passed, team_id: 'me', is_captain: true, required: true, decision: null },
    team: { id: 'me', name: 'You', members: [{ name: 'You', is_me: true }] }, results: [], public: [], outputs: {}, ...(isOffer(t.type, t.config) ? { offer: trialOffer() } : { solo: trialState() }),
    ...(Object.keys(t.questions).length ? { reflection: trialReflection() } : {}),
  };
  rerender();
}
