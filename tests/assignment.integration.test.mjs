// Assignment mode against a real local Postgres: saved games, due dates, extensions, tournament and grades.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

process.env.DEVDB = 'econ_it_assign';
const { sql, rpc, engineTick, solo } = await import('../tools/devserver.mjs');
const { soloPlan } = await import('../site/lib/solo.js');
const { SELF_PACED_GAMES, SOLO_GAMES, PARTNER_GAMES, normalizeConfig } = await import('../site/lib/engine.js');
const { classGradebook, courseSiteRows } = await import('../site/lib/grades.js');

const PSQL = ['-h', '/var/tmp', '-p', '5433', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'];
const uid = {};
async function login(email, name) {
  uid[email] = await sql(`insert into auth.users(email, raw_user_meta_data) values ('${email}', '{"full_name": "${name}"}') returning id`);
}
const as = (e) => (fn, args = {}) => rpc(fn, args, uid[e]);
const fails = (p, re) => assert.rejects(p, re);
const drain = async (n = 3) => { for (let i = 0; i < n; i++) await engineTick(); };
const past = () => new Date(Date.now() - 60e3).toISOString();
const days = (n) => new Date(Date.now() + n * 864e5).toISOString();
/** Run SQL the way the public API does: as the signed-in role, which has no direct table access. */
const asApi = (e, q) => sql(`set role authenticated; ${q}`, uid[e]);

const TEACHER = 'siavash.radpour@stockton.edu';
const S = Array.from({ length: 6 }, (_, i) => `s${i + 1}@go.stockton.edu`);
const T = (fn, args) => as(TEACHER)(fn, args);
let classId;

before(async () => {
  execFileSync('psql', [...PSQL, '-c', 'drop database if exists econ_it_assign', '-c', 'create database econ_it_assign']);
  const run = (f) => execFileSync('psql', [...PSQL, '-d', 'econ_it_assign', '-f', f]);
  run('tests/stubs.sql');
  for (const f of readdirSync('supabase/migrations').sort()) if (!f.startsWith('0002')) run(`supabase/migrations/${f}`);
  await sql(`insert into private.app_config(key, value) values ('engine_url', 'local-queue') on conflict (key) do update set value = excluded.value`);
  await login(TEACHER, 'Siavash Radpour');
  await login('colleague@stockton.edu', 'A Colleague');
  await as('colleague@stockton.edu')('request_instructor');
  const c = await T('create_class', { p_name: 'ECON 1200 Winter', p_domains: ['go.stockton.edu'] });
  classId = c.id;
  for (const [i, e] of S.entries()) {
    await login(e, `Student ${i + 1}`);
    await as(e)('complete_profile', { p_full_name: `Student ${i + 1}`, p_student_id: `Z00${i + 1}` });
    await as(e)('join_class', { p_code: c.join_code });
  }
});

async function create(type, config = {}, title = type) {
  const s = await T('create_session', { p_class: classId, p_game_type: type, p_title: title, p_config: { pace: 'self', ...config } });
  await drain();
  return s.id;
}
async function open(e, id) { await as(e)('join_session', { p_session: id }); await as(e)('pass_check', { p_session: id }); }
const start = (e, id) => solo(uid[e], { action: 'start', session_id: id }).then((r) => r.solo);
const act = (sl) => sl.attempts.find((a) => a.status === 'active');
const decide = (e, id, a, decision, round = a.round_no) => solo(uid[e], { action: 'decide', session_id: id, attempt_id: a.id, round_no: round, decision });
const seedOf = (aid) => sql(`select seed from public.solo_attempts where id = '${aid}'`).then(Number);
const config = async (id) => (await T('instructor_state', { p_session: id })).session.config;
const row = async (e, id) => (await T('instructor_progress', { p_session: id })).rows.find((r) => r.email === e);
/** Plays the active attempt to the end (or for n rounds). pick(best, info) → decision */
async function play(e, id, pick, n = 99) {
  let sl = (await as(e)('get_state', { p_session: id })).solo;
  const type = (await T('instructor_state', { p_session: id })).session.game_type;
  const plan = soloPlan(type, await config(id), await seedOf(act(sl).id));
  for (let k = 0; k < n && act(sl); k++) {
    const a = act(sl);
    const best = (a.round_no === 0 ? plan.practice : plan.rounds[a.round_no - 1]).best;
    const r = await decide(e, id, a, pick(best, a.info));
    assert.equal(r.played, true);
    sl = r.solo;
  }
  return sl;
}
const useBest = (b) => (b.participate ? { price: b.price, quantity: b.quantity } : { participate: false });
const out = () => ({ participate: false });

test('the database and the website agree on which games can be assignments', async () => {
  assert.deepEqual(JSON.parse(await sql('select to_json(private.self_paced_games())')).sort(), [...SELF_PACED_GAMES].sort());
  assert.deepEqual(JSON.parse(await sql('select to_json(private.solo_games())')).sort(), [...SOLO_GAMES].sort());
  assert.deepEqual(JSON.parse(await sql('select to_json(private.partner_games())')), PARTNER_GAMES);
});

test('monopoly assignment: opens by itself; two students on different rounds; practice first; best play scores 100', async () => {
  const id = await create('monopoly', { rounds: 4, attempts: 'one', due_at: days(3) }, 'Monopoly HW');
  const st = await T('instructor_state', { p_session: id });
  assert.equal(st.last_error, null);
  assert.equal(st.session.status, 'running');
  assert.equal(st.session.config.due_at, undefined);
  for (const e of S.slice(0, 2)) await open(e, id);
  await fails(start(S[2], id), /Join the game first/);
  await as(S[2])('join_session', { p_session: id });
  await fails(start(S[2], id), /quick check/);
  let a = await start(S[0], id);
  assert.equal(act(a).round_no, 0, 'practice round first');
  assert.equal(act(a).info.practice, true);
  await start(S[1], id);
  await play(S[0], id, useBest, 3);
  const g0 = await as(S[0])('get_state', { p_session: id }), g1 = await as(S[1])('get_state', { p_session: id });
  assert.equal(act(g0.solo).round_no, 3);
  assert.equal(act(g1.solo).round_no, 0);
  const b = await play(S[1], id, out);
  a = await play(S[0], id, useBest);
  assert.equal(a.attempts[0].score, 100);
  assert.equal(a.attempts[0].status, 'submitted', 'finishing the last round submits it');
  assert.equal(b.attempts[0].score, 0);
  assert.equal(a.can_start, false);
  assert.ok(a.attempts[0].rounds[1].review.best.quantity > 0, 'answers show once the only attempt is used');
  await fails(start(S[0], id), /used all your attempts/);
});

test('scenarios: students get different numbers; with one scenario, everyone gets the same', async () => {
  const numbers = async (cfg) => {
    const id = await create('monopoly', { rounds: 3, practice: false, ...cfg });
    const out = [];
    for (const e of S) { await open(e, id); out.push(JSON.stringify(act(await start(e, id)).info)); }
    return new Set(out).size;
  };
  assert.ok(await numbers({}) >= 3, 'six students, mostly different numbers'); // fewer than 3 by chance: about 1 in 5,000
  assert.equal(await numbers({ scenarios: 1 }), 1);
});

test('a round is played once: double-clicks, stale tabs and resent rounds change nothing', async () => {
  const id = await create('monopoly', { rounds: 3, practice: false });
  await open(S[0], id);
  const starts = await Promise.all([start(S[0], id), start(S[0], id), start(S[0], id)]);
  assert.equal(new Set(starts.map((x) => act(x).id)).size, 1, 'three clicks on Start open one attempt');
  const a = act(starts[0]);
  const rs = await Promise.all([1, 2, 3, 4].map((k) => decide(S[0], id, a, { price: 10 + k, quantity: 10 })));
  assert.equal(rs.filter((r) => r.played).length, 1);
  const g = await as(S[0])('get_state', { p_session: id });
  assert.equal(act(g.solo).rounds.length, 1);
  assert.equal(act(g.solo).round_no, 2);
  // An old tab still showing round 1
  const late = await decide(S[0], id, a, { price: 5, quantity: 5 }, 1);
  assert.equal(late.played, false);
  assert.equal(act(late.solo).round_no, 2);
  // Skipping ahead is not possible either
  assert.equal((await decide(S[0], id, a, { price: 5, quantity: 5 }, 3)).played, false);
  await fails(decide(S[0], id, { ...a, round_no: 2 }, { price: 5, quantity: 2.5 }), /whole number/);
  await fails(decide(S[0], id, { ...a, round_no: 2 }, { price: -5, quantity: 2 }), /above \$0/);
});

test('the browser cannot set a score, see hidden information, or read another student\'s attempt', async () => {
  const id = await create('competitive', { rounds: 4, attempts: 'set', attempts_n: 2 });
  await open(S[0], id); await open(S[1], id);
  const a = act(await start(S[0], id));
  const r = await solo(uid[S[0]], { action: 'decide', session_id: id, attempt_id: a.id, round_no: a.round_no, score: 100, result: { profit: 1e6 },
    decision: { price: a.info.market_price, quantity: 1, score: 100, profit: 1e6, points: 100 } });
  assert.ok(r.solo.attempts[0].rounds[0].result.profit < 0);
  await start(S[1], id);
  // Nothing hidden in anything a student receives while more attempts are possible
  const sent = JSON.stringify([r, await as(S[0])('get_state', { p_session: id }), await as(S[0])('class_sessions', { p_class: classId })]);
  for (const word of ['seed', '"state"', '"plan"', '"best"', 'review', 'best_total', 'points', 'hint']) assert.ok(!sent.includes(word), word);
  // Another student's attempt id is useless
  await fails(decide(S[1], id, { ...a, round_no: 1 }, { price: 8, quantity: 10 }).then((x) => { if (x.played === false && !x.solo.attempts.some((y) => y.id === a.id)) throw new Error('refused'); }), /refused/);
  const other = await as(S[1])('get_state', { p_session: id });
  assert.ok(!JSON.stringify(other).includes(a.id));
  // Direct table and service-function access is closed
  for (const q of ['select * from public.solo_attempts', 'select * from public.solo_rounds', 'select * from public.extensions',
    `select public.solo_load('${id}', '${uid[S[0]]}')`, `select public.solo_save('${id}', '${uid[S[0]]}', '${a.id}', 1, '{}')`,
    `select public.solo_start('${id}', '${uid[S[0]]}', '{}')`]) await fails(asApi(S[0], q), /permission denied/);
  await fails(as(S[0])('instructor_attempts', { p_session: id }), /Not your game/);
  await fails(as(S[0])('instructor_progress', { p_session: id }), /Not your game/);
  await fails(as('colleague@stockton.edu')('instructor_attempts', { p_session: id }), /Not your game/);
  await fails(as(S[0])('instructor_set_extension', { p_session: id, p_user: uid[S[0]], p_due: days(9) }), /Not your game/);
  await fails(as(S[0])('instructor_reset_attempt', { p_attempt: a.id }), /Not your game/);
  await fails(as(S[0])('submit_decision', { p_session: id, p_payload: { price: 1 } }), /closed/);
});

test('attempts: new sequence each time, best finished score counts, answers show after each finished attempt', async () => {
  const id = await create('competitive', { rounds: 4, attempts: 'set', attempts_n: 2 });
  await open(S[0], id);
  await start(S[0], id);
  let sl = await play(S[0], id, useBest);
  assert.equal(sl.attempts[0].score, 100);
  assert.ok(sl.attempts[0].rounds.every((r) => r.review.best), 'best answers show once the attempt is finished');
  sl = await start(S[0], id);
  assert.ok(!JSON.stringify(act(sl)).includes('best'), 'never for the attempt being played');
  assert.equal(act(sl).round_no, 1, 'practice comes before the first attempt only');
  sl = await play(S[0], id, out);
  const infos = sl.attempts.map((x) => JSON.stringify(x.rounds.filter((r) => r.round_no > 0).map((r) => r.info.market_price)));
  assert.notEqual(infos[0], infos[1]);
  const r = await row(S[0], id);
  assert.equal(r.score, 100);
  assert.equal(r.attempts, 2);
  assert.equal(r.status, 'submitted');
});

test('due date: late decisions are refused, unfinished work is scored as it stands, extensions keep one student open', async () => {
  const id = await create('monopoly', { rounds: 4, practice: false, attempts: 'one', due_at: days(1) }, 'Due test');
  for (const e of S.slice(0, 4)) await open(e, id);
  for (const e of S.slice(0, 3)) await start(e, id);
  await play(S[0], id, useBest);      // finishes
  await play(S[1], id, useBest, 2);   // stops halfway
  await play(S[2], id, useBest, 1);   // stops, but gets an extension
  await fails(T('instructor_set_extension', { p_session: id, p_user: uid[S[2]], p_due: new Date(Date.now() + 3600e3).toISOString() }), /later than the class due date/);
  await T('instructor_set_extension', { p_session: id, p_user: uid[S[2]], p_due: days(3), p_extra: 1 });
  assert.equal((await as(S[2])('get_state', { p_session: id })).session.extended, true);
  assert.equal((await as(S[1])('get_state', { p_session: id })).session.extended, false);
  await T('instructor_set_due', { p_session: id, p_due: past() });
  await drain();
  assert.equal((await T('instructor_state', { p_session: id })).session.status, 'running', 'someone still has time');
  let g = await as(S[1])('get_state', { p_session: id });
  assert.equal(g.session.open_for_me, false);
  assert.equal(g.solo.attempts[0].status, 'incomplete');
  assert.ok(g.solo.attempts[0].score > 0 && g.solo.attempts[0].score < 100);
  await fails(decide(S[1], id, g.solo.attempts[0], { price: 10, quantity: 10 }), /due date has passed/);
  await fails(start(S[3], id), /due date has passed/);
  await fails(as(S[4])('join_session', { p_session: id }), /due date has passed/);
  // The check is in the database too, not only in the function that plays the round
  await fails(rpc('solo_save', { p_session: id, p_user: uid[S[1]], p_attempt: g.solo.attempts[0].id, p_round: g.solo.attempts[0].round_no, p_play: { finished: false } }), /due date has passed/);
  // The extended student plays on, and has a second attempt
  const sl = await play(S[2], id, useBest);
  assert.equal(sl.attempts[0].score, 100);
  assert.equal(sl.can_start, true);
  // The class list shows each student's own due date
  const mine = (await as(S[2])('class_sessions', { p_class: classId })).find((x) => x.id === id);
  assert.ok(new Date(mine.closes_at) > new Date());
  assert.equal(mine.mine.status, 'submitted');
  // Extension over: the assignment closes by itself
  await sql(`update public.extensions set due_at = now() - interval '1 minute' where session_id = '${id}'`);
  await drain();
  assert.equal((await T('instructor_state', { p_session: id })).session.status, 'finished');
  const want = { [S[0]]: ['submitted', 100], [S[1]]: ['incomplete', g.solo.attempts[0].score], [S[2]]: ['submitted', 100], [S[3]]: ['not_started', null] };
  for (const [e, [status, score]] of Object.entries(want)) { const r = await row(e, id); assert.equal(r.status, status, e); assert.equal(r.score, score, e); }

  // A late request, after everything closed: it opens again for that student only
  await fails(T('instructor_set_extension', { p_session: id, p_user: uid[S[3]], p_extra: 1 }), /needs a new due date/);
  await T('instructor_set_extension', { p_session: id, p_user: uid[S[3]], p_due: days(2) });
  await start(S[3], id);
  assert.equal((await play(S[3], id, useBest)).attempts[0].score, 100);
  await fails(start(S[1], id), /due date has passed/);
  // Close for everyone, extensions included
  const r1 = await T('instructor_control', { p_session: id, p_action: 'finish' });
  assert.ok(r1.open_until, 'closing for the class leaves the extension open');
  await T('instructor_control', { p_session: id, p_action: 'finish_all' });
  assert.equal((await T('instructor_state', { p_session: id })).session.status, 'finished');
});

test('leaving and coming back: everything submitted is still there, and the attempt replays from its seed', async () => {
  const id = await create('monopoly', { rounds: 3, practice: true });
  await open(S[4], id);
  await start(S[4], id);
  await play(S[4], id, () => ({ price: 12, quantity: 30 }), 2);
  const again = await as(S[4])('get_state', { p_session: id }); // another device: nothing but the sign-in
  assert.equal(act(again.solo).round_no, 2);
  assert.deepEqual(act(again.solo).rounds.map((r) => r.round_no), [0, 1]);
  assert.equal((await start(S[4], id)).attempts.length, 1, 'Start while playing just resumes');
  // Replay from the saved seed and decisions
  const { startSolo, playSolo } = await import('../site/lib/solo.js');
  const [att] = await T('instructor_attempts', { p_session: id, p_user: uid[S[4]] });
  const cfg = await config(id), seed = await seedOf(att.id);
  let { state } = startSolo('monopoly', cfg, seed, { practice: true });
  for (const r of att.rounds) { const p = playSolo('monopoly', cfg, seed, state, r.round_no, r.decision); state = p.state; assert.deepEqual(p.result, r.result); }
  assert.equal(JSON.stringify(att).includes('seed'), false);
});

test('resets are kept on record and give the attempt back', async () => {
  const id = await create('monopoly', { rounds: 3, practice: false, attempts: 'one' });
  await open(S[0], id); await start(S[0], id);
  const sl = await play(S[0], id, out);
  assert.equal(sl.can_start, false);
  await T('instructor_reset_attempt', { p_attempt: sl.attempts[0].id });
  let r = await row(S[0], id);
  assert.equal(r.score, null); assert.equal(r.status, 'not_started'); assert.equal(r.resets, 1);
  await start(S[0], id);
  assert.equal((await play(S[0], id, useBest)).attempts[0].score, 100);
  const all = await T('instructor_attempts', { p_session: id, p_user: uid[S[0]] });
  assert.deepEqual(all.map((a) => a.status), ['reset', 'submitted']);
  assert.equal(all[0].reset_by, 'Siavash Radpour');
  assert.ok(all[0].reset_at);
});

test('settings that cannot be graded stop the assignment from opening, with a clear message', async () => {
  const id = await create('monopoly', { fixed_cost: 5000 });
  const st = await T('instructor_state', { p_session: id });
  assert.equal(st.session.status, 'lobby');
  assert.match(st.last_error, /lose money/);
});

test('live games of the same types still run as before', async () => {
  const s = await T('create_session', { p_class: classId, p_game_type: 'monopoly', p_title: 'Live monopoly', p_config: { rounds: 2 } });
  await drain();
  assert.equal((await T('instructor_state', { p_session: s.id })).session.status, 'lobby', 'waits for Start');
  for (const e of S.slice(0, 2)) await open(e, s.id);
  await T('instructor_control', { p_session: s.id, p_action: 'start' }); await drain();
  await fails(as(S[3])('join_session', { p_session: s.id }), /already started/);
  await fails(start(S[0], s.id), /not an assignment/);
  await fails(T('instructor_set_due', { p_session: s.id, p_due: days(1) }), /Only assignment/);
  await fails(T('instructor_set_extension', { p_session: s.id, p_user: uid[S[0]], p_due: days(1) }), /Only assignments/);
  for (let r = 0; r < 2; r++) {
    for (const e of S.slice(0, 2)) await as(e)('submit_decision', { p_session: s.id, p_payload: { price: 12.8, quantity: 36 } });
    await drain();
  }
  const st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'finished');
  assert.deepEqual(st.outputs.final.leaderboard.map((x) => x.total), [448, 448]);
});

test('costs assignment: a set number of submissions, and extensions past the class due date', async () => {
  const best = { 3: 0, 4: 0, 5: 7, 6: 7, 7: 8, 8: 8, 9: 9, 10: 9 };
  const worse = { 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10, 9: 10, 10: 10 };
  const id = await create('costs', { attempts: 'set', attempts_n: 2, due_at: days(1) }, 'Costs HW');
  const [a, b, c] = S;
  for (const e of [a, b, c]) await open(e, id);
  for (let k = 0; k < 2; k++) await as(a)('costs_submit', { p_session: id, p_payload: { schedule: worse } });
  await fails(as(a)('costs_submit', { p_session: id, p_payload: { schedule: best } }), /used all 2 submissions/);
  await T('instructor_set_extension', { p_session: id, p_user: uid[a], p_extra: 1 });
  await as(a)('costs_submit', { p_session: id, p_payload: { schedule: best } });
  for (const e of [b, c]) await as(e)('submit_decision', { p_session: id, p_payload: { schedule: worse } });
  await T('instructor_set_extension', { p_session: id, p_user: uid[c], p_due: days(5) });
  await T('instructor_set_due', { p_session: id, p_due: past() });
  await drain(5);
  let st = await T('instructor_state', { p_session: id });
  assert.equal(st.session.status, 'running');
  assert.equal((await row(a, id)).score, 100);
  const rb = await row(b, id);
  assert.equal(rb.status, 'incomplete'); assert.ok(rb.score > 0, 'saved work is scored at the class due date');
  assert.equal((await row(c, id)).score, null, 'not scored while there is still time');
  await fails(as(b)('submit_decision', { p_session: id, p_payload: { schedule: best } }), /due date has passed/);
  await as(c)('submit_decision', { p_session: id, p_payload: { schedule: best } });
  await sql(`update public.extensions set due_at = now() - interval '1 minute' where session_id = '${id}'`);
  await drain(5);
  st = await T('instructor_state', { p_session: id });
  assert.equal(st.session.status, 'finished');
  assert.equal((await row(c, id)).score, 100);
  // After closing: open again for b alone; the answer key disappears until the end
  await T('instructor_set_extension', { p_session: id, p_user: uid[b], p_due: days(2) });
  const g = await as(b)('get_state', { p_session: id });
  assert.equal(g.public.length, 0);
  assert.equal(g.outputs.final, undefined);
  await as(b)('costs_submit', { p_session: id, p_payload: { schedule: best } });
  await drain();
  await T('instructor_control', { p_session: id, p_action: 'finish_all' });
  await drain();
  st = await T('instructor_state', { p_session: id });
  assert.equal(st.session.status, 'finished');
  assert.deepEqual(st.outputs.final.leaderboard.map((x) => x.total), [100, 100, 100]);
});

test('tournament assignment: opens by itself, joins on day three, closes at the due date, waits to be run, graded on completion', async () => {
  const id = await create('pd_tournament', { include_house: true, grade_by: 'completion', rank_bonus: 10, due_at: days(5) }, 'Tournament HW');
  let st = await T('instructor_state', { p_session: id });
  assert.equal(st.session.status, 'running');
  assert.equal(st.session.stage, 'writing');
  const save = (e, submit, name = 'N') => as(e)('save_strategy', { p_session: id, p_description: 'd', p_code: 'function strategy(){return "C"}', p_explanation: '', p_submit: submit, p_name: name });
  await open(S[0], id); await save(S[0], true);
  await sql(`update public.sessions set created_at = now() - interval '3 days', started_at = now() - interval '3 days' where id = '${id}'`);
  await open(S[1], id); await save(S[1], true, 'Late but in');
  await open(S[2], id); await save(S[2], false);
  await open(S[3], id);
  const status = async (e) => (await as(e)('class_sessions', { p_class: classId })).find((x) => x.id === id).mine.status;
  assert.deepEqual([await status(S[0]), await status(S[2]), await status(S[3]), await status(S[4])], ['submitted', 'in_progress', 'not_started', 'not_started']);
  await T('instructor_set_extension', { p_session: id, p_user: uid[S[4]], p_due: days(8) });
  await T('instructor_set_due', { p_session: id, p_due: past() });
  await drain();
  st = await T('instructor_state', { p_session: id });
  assert.equal(st.session.status, 'running', 'not finished: the instructor still has to run it');
  await fails(save(S[2], true), /due date has passed/);
  await fails(as(S[2])('consume_translation', { p_session: id }), /due date has passed/);
  const home = async () => (await T('instructor_home')).classes[0].sessions.find((x) => x.id === id);
  assert.equal((await home()).ready_to_run, false, 'an extension is still open');
  await open(S[4], id); await save(S[4], true, 'Extended');
  await sql(`update public.extensions set due_at = now() - interval '1 minute' where session_id = '${id}'`);
  assert.equal((await home()).ready_to_run, true);
  st = await T('instructor_state', { p_session: id });
  const teamOf = (e) => st.players.find((p) => p.email === e).team_id;
  await T('instructor_save_tournament', { p_session: id, p_results: { ranking: [
    { team_id: teamOf(S[1]), total: 300, rank: 1 }, { team_id: null, house: true, total: 250, rank: 2 },
    { team_id: teamOf(S[0]), total: 200, rank: 3 }, { team_id: teamOf(S[4]), total: 100, rank: 4, disqualified: 'did not run' }], matches: [] } });
  const grades = Object.fromEntries((await T('instructor_progress', { p_session: id })).rows.map((r) => [r.email, [r.score, r.bonus]]));
  assert.deepEqual(grades[S[1]], [100, 10]);
  assert.deepEqual(grades[S[0]], [100, 5]);
  assert.deepEqual(grades[S[4]], [0, null], 'a program that does not run is not a valid entry');
  assert.deepEqual(grades[S[2]], [0, null]);
  assert.deepEqual(grades[S[3]], [null, null]);
  // Reopening after the due date lets students submit again
  await T('instructor_reopen_tournament', { p_session: id });
  await save(S[2], true);
});

test('a live individual tournament also takes late joiners while strategies are being written', async () => {
  const s = await T('create_session', { p_class: classId, p_game_type: 'pd_tournament', p_title: 'Live T', p_config: { team_mode: 'individual', due_at: days(2) } });
  await drain();
  assert.equal((await T('instructor_state', { p_session: s.id })).session.status, 'lobby');
  await open(S[0], s.id);
  await T('instructor_control', { p_session: s.id, p_action: 'start' }); await drain();
  await open(S[1], s.id);
  const st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.teams.length, 2);
  assert.ok(st.session.closes_at);
});

test('grade downloads: blank, 0, incomplete and complete; live games keep their own units', async () => {
  const ex = await T('export_class', { p_class: classId });
  const { columns, rows } = classGradebook(ex);
  const col = (t) => columns.find((c) => c.startsWith(t));
  assert.match(col('Due test'), /score %/);
  assert.match(col('Costs HW'), /score %/);
  assert.match(col('Live monopoly'), /profit \$/);
  const of = (e) => rows.find((r) => r.email === e);
  assert.equal(of(S[0])['Live monopoly' && col('Live monopoly')], 448);
  assert.equal(of(S[0])[col('Monopoly HW')], 100);
  assert.equal(of(S[1])[col('Monopoly HW')], 0, 'started but earned nothing');
  assert.equal(of(S[2])[col('Monopoly HW')], '', 'joined but never started');
  assert.equal(of(S[5])[col('Monopoly HW')], '', 'never opened it');
  assert.ok(of(S[1])[col('Due test')] > 0 && of(S[1])[col('Due test')] < 100, 'incomplete');
  assert.ok(columns.some((c) => c.startsWith('Tournament HW') && /rank bonus/.test(c)));
  assert.equal(new Set(columns).size, columns.length);
  const id = ex.games.find((g) => g.title === 'Monopoly HW').id;
  const lms = courseSiteRows((await T('instructor_progress', { p_session: id })).rows);
  assert.deepEqual(Object.keys(lms[0]), ['name', 'student_id', 'email', 'score']);
  assert.deepEqual(lms.slice(0, 3).map((r) => r.score), [100, 0, '']);
});

test('completion grading: finishing earns 100 whatever the profit', async () => {
  const id = await create('monopoly', { rounds: 3, practice: false, grade_by: 'completion', attempts: 'unlimited' });
  assert.equal(normalizeConfig('monopoly', await config(id)).attempts, 'unlimited');
  await open(S[0], id); await start(S[0], id);
  const sl = await play(S[0], id, out);
  assert.equal(sl.attempts[0].score, 100);
  assert.equal(sl.can_start, true);
  assert.ok(sl.attempts[0].rounds[0].review.best, 'answers show as soon as an attempt is finished');
  await T('instructor_control', { p_session: id, p_action: 'finish' });
  assert.equal((await as(S[0])('get_state', { p_session: id })).solo.can_start, false);
});

// ---------------------------------------------------------------------------
// Computer rivals, reflection questions and the class average

/** Plays the active attempt of a game with computer rivals. pick(info, config) → decision */
async function playRivals(e, id, pick) {
  let sl = (await as(e)('get_state', { p_session: id })).solo;
  const c = await config(id);
  while (act(sl)) { const a = act(sl); const r = await decide(e, id, a, pick(a.info, c)); assert.equal(r.played, true); sl = r.solo; }
  return sl;
}
const avgPrice = (info) => Math.round((100 * info.rivals.reduce((s, r) => s + r.price, 0)) / info.rivals.length) / 100;

test('oligopoly assignment: computer rivals on the server, individual play, nothing hidden is sent', async () => {
  const id = await create('oligopoly', { rounds: 4, attempts: 'set', attempts_n: 2 });
  const st = (await T('instructor_state', { p_session: id })).session;
  assert.equal(st.status, 'running'); assert.equal(st.config.team_mode, 'individual');
  await open(S[0], id); await open(S[1], id);
  const first = await start(S[0], id);
  const info = act(first).info;
  assert.equal(info.rivals.length, 5);
  assert.deepEqual(Object.keys(info.rivals[0]).sort(), ['name', 'price']);
  assert.match(info.rivals[0].name, /^Computer rival/);
  for (const secret of ['profile', 'bias', 'seed', 'nash', 'plan', 'review', 'best']) assert.ok(!JSON.stringify(first).includes(secret), secret);
  const sl = await playRivals(S[0], id, (i) => ({ price: avgPrice(i) }));
  const a = sl.attempts[0];
  assert.equal(a.status, 'submitted'); assert.ok(a.score >= 85, String(a.score));
  assert.ok(a.rounds.every((r) => r.review.nash_price > 0 && r.review.joint_price > r.review.nash_price && r.review.why));
  assert.ok(a.rounds.every((r) => r.result.rivals.length === 5));
  await start(S[1], id);
  const out0 = await playRivals(S[1], id, () => ({ participate: false }));
  assert.equal(out0.attempts[0].score, 0);
  const r = await row(S[0], id);
  assert.equal(r.status, 'submitted'); assert.equal(Number(r.score), a.score);
});

test('monopolistic competition assignment: branding carries over, the whole game is compared with the reference plan', async () => {
  const id = await create('monopolistic', { rounds: 5, attempts: 'one' });
  await open(S[0], id);
  await start(S[0], id);
  const sl = await playRivals(S[0], id, (i) => ({ price: 12.5, quantity: 60, branding: i.round_no < 4 ? 80 : 0 }));
  const a = sl.attempts[0];
  assert.ok(a.score > 40, String(a.score));
  const scored = a.rounds.filter((r) => r.round_no > 0);
  assert.equal(scored[0].info.my_brand, 0, 'practice leaves no brand behind');
  assert.equal(scored[1].info.my_brand, 80);
  assert.ok(scored.every((r) => r.review.points === null && r.review.reference.profit !== undefined));
});

test('reflection: after the game, drafts save, submitted answers stay, instructor points export separately', async () => {
  const id = await create('monopoly', { rounds: 3, practice: false, attempts: 'set', attempts_n: 2, reflect: true, reflection_q1: ' How did you choose? ', reflection_q2: '', reflection_q3: 'Why?', reflection_min: 3 }, 'Reflect');
  const me = as(S[0]);
  await open(S[0], id);
  const state = async () => (await me('get_state', { p_session: id })).reflection;
  assert.deepEqual((await state()).questions, { q1: 'How did you choose?', q3: 'Why?' });
  assert.equal((await state()).ready, false);
  await fails(me('save_reflection', { p_session: id, p_answers: { q1: 'x' }, p_submit: false }), /Finish the game first/);
  await start(S[0], id); await play(S[0], id, useBest);
  assert.equal((await state()).ready, true);
  await me('save_reflection', { p_session: id, p_answers: { q1: 'I looked', extra: 'ignored', q3: 5 }, p_submit: false });
  assert.deepEqual((await state()).draft, { q1: 'I looked', q3: '5' });
  assert.equal((await row(S[0], id)).reflection, 'draft');
  await fails(me('save_reflection', { p_session: id, p_answers: { q1: 'I looked', q3: '' }, p_submit: true }), /Answer 1 has 2 words. It needs at least 3/);
  await fails(me('save_reflection', { p_session: id, p_answers: { q1: 'I compared revenue and cost', q3: ' ' }, p_submit: true }), /Answer every question/);
  await me('save_reflection', { p_session: id, p_answers: { q1: 'I compared revenue and cost', q3: 'Fewer people would buy' }, p_submit: true });
  await me('save_reflection', { p_session: id, p_answers: { q1: 'half a new', q3: '' }, p_submit: false });
  const st = await state();
  assert.equal(st.answers.q1, 'I compared revenue and cost', 'a later draft does not touch what was submitted');
  assert.equal(st.draft.q1, 'half a new');
  assert.equal('points' in st, false);
  // Nobody else can write here, read it, or give points
  await fails(as(S[1])('save_reflection', { p_session: id, p_answers: { q1: 'x' }, p_submit: false }), /Join the game first/);
  await fails(as(S[1])('instructor_reflections', { p_session: id }), /./);
  await fails(as(S[0])('instructor_reflection_points', { p_session: id, p_user: uid[S[0]], p_points: 10 }), /./);
  await fails(as('colleague@stockton.edu')('instructor_reflections', { p_session: id }), /./);
  await fails(asApi(S[0], 'select * from public.reflections'), /permission denied/);
  // Points: separate from the score, in both downloads
  await fails(T('instructor_reflection_points', { p_session: id, p_user: uid[S[0]], p_points: -1 }), /between 0 and 1000/);
  await T('instructor_reflection_points', { p_session: id, p_user: uid[S[0]], p_points: 8.5 });
  const r = await row(S[0], id);
  assert.equal(Number(r.reflection_points), 8.5); assert.equal(Number(r.score), 100); assert.equal(r.reflection, 'submitted');
  assert.equal((await T('instructor_reflections', { p_session: id }))[0].answers.q3, 'Fewer people would buy');
  const book = classGradebook(await T('export_class', { p_class: classId }));
  const col = book.columns.find((x) => x.startsWith('Reflect') && x.includes('reflection points'));
  assert.ok(col, book.columns.join(' | '));
  assert.equal(book.rows.find((x) => x.email === S[0])[col], 8.5);
  assert.equal(book.rows.find((x) => x.email === S[1])[col], '');
  // Closed: answers can no longer change; points still can
  await T('instructor_control', { p_session: id, p_action: 'finish' });
  await fails(me('save_reflection', { p_session: id, p_answers: { q1: 'late change now', q3: 'late change now' }, p_submit: true }), /due date has passed/);
  await T('instructor_reflection_points', { p_session: id, p_user: uid[S[0]], p_points: null });
  assert.equal((await row(S[0], id)).reflection_points, null);
});

test('reflection: costs assignments and tournaments too; none when it is off or the game is live', async () => {
  const q = { reflect: true, reflection_q1: 'Why?' };
  const costs = await create('costs', { ...q });
  await open(S[0], costs);
  assert.equal((await as(S[0])('get_state', { p_session: costs })).reflection.ready, false);
  await as(S[0])('costs_submit', { p_session: costs, p_payload: { schedule: {} } }); await drain();
  assert.equal((await as(S[0])('save_reflection', { p_session: costs, p_answers: { q1: 'Because' }, p_submit: true })).answers.q1, 'Because');
  const off = await create('monopoly', { rounds: 3, reflection_q1: 'Not asked' });
  await open(S[0], off);
  assert.equal((await as(S[0])('get_state', { p_session: off })).reflection, undefined);
  const live = (await T('create_session', { p_class: classId, p_game_type: 'monopoly', p_title: 'live', p_config: { pace: 'live', ...q } })).id;
  await as(S[0])('join_session', { p_session: live });
  assert.equal((await as(S[0])('get_state', { p_session: live })).reflection, undefined);
});

test('class average: only after the due date, only once this student is done, and only with 5 finishers', async () => {
  const id = await create('monopoly', { rounds: 3, practice: false, attempts: 'one' });
  const seen = async (e) => (await as(e)('get_state', { p_session: id })).class_average;
  for (const [i, e] of S.slice(0, 4).entries()) { await open(e, id); await start(e, id); await play(e, id, i < 2 ? useBest : out); }
  await open(S[4], id); await start(S[4], id);
  assert.equal(await seen(S[0]), null, 'still open');
  await T('instructor_set_extension', { p_session: id, p_user: uid[S[4]], p_due: days(3) });
  await T('instructor_set_due', { p_session: id, p_due: past() });
  assert.equal(await seen(S[0]), null, 'only four finished');
  await play(S[4], id, useBest);
  assert.deepEqual(await seen(S[0]), { score: 60, students: 5 });
  assert.equal(await seen(S[4]), null, 'an extension is still running for this student');
  await T('instructor_control', { p_session: id, p_action: 'finish_all' }); await drain();
  assert.deepEqual(await seen(S[4]), { score: 60, students: 5 });
});

// ---------------------------------------------------------------------------
// Strategy games

/** Plays the open attempt to the end (or for n steps) with choose(info). */
async function playOn(e, id, choose, n = 200) {
  let sl = (await as(e)('get_state', { p_session: id })).solo;
  for (let k = 0; k < n && act(sl); k++) { const a = act(sl); const r = await decide(e, id, a, choose(a.info)); assert.equal(r.played, true); sl = r.solo; }
  return sl;
}
const HIDDEN = /"(cast|lengths|plan|kind|seed|engine|review|strat)"|tft|grim|pavlov|free_rider|enforcer|greedy|steady/;

test('prisoner\'s dilemma assignment: computer partners on the server, nothing hidden is sent, finishing earns 100', async () => {
  const id = await create('pd_live', { matches: 2, min_rounds: 2, max_rounds: 3, reflect: false });
  const [a, b] = S;
  await open(a, id); await open(b, id);
  let sl = await start(a, id);
  assert.equal(act(sl).round_no, 0, 'practice first'); assert.equal(act(sl).info.practice, true);
  assert.equal(act(await start(b, id)).round_no, 0);
  sl = (await decide(a, id, act(sl), { move: 'C' })).solo;
  const g = await as(a)('get_state', { p_session: id });
  assert.ok(!HIDDEN.test(JSON.stringify(g)), 'no partner program, length or seed'); assert.equal(act(g.solo).score, null);
  assert.equal((await row(a, id)).round, 1); assert.equal((await row(b, id)).round, 0);
  // A double-click, and a round sent again later, play once
  const at = act(sl), two = await Promise.all([decide(a, id, at, { move: 'C' }), decide(a, id, at, { move: 'D' })]);
  assert.equal(two.filter((r) => r.played).length, 1); assert.equal((await decide(a, id, at, { move: 'D' })).played, false);
  await fails(decide(a, id, act((await as(a)('get_state', { p_session: id })).solo), { move: 'B' }), /Cooperate or Defect/);
  sl = await playOn(a, id, () => ({ move: 'C' }));
  const done = sl.attempts[0];
  assert.equal(done.status, 'submitted'); assert.equal(done.score, 100);
  assert.ok(done.rounds.filter((r) => r.round_no > 0).every((r) => r.review.cast && r.review.plans), 'the partners\' programs show afterwards');
  const r = await row(a, id); assert.equal(r.score, 100); assert.equal(Number(r.raw), Number(done.profit)); assert.equal(r.played, done.rounds.length - 1);
  // A new attempt has new partners, and hides them again
  const next = await start(a, id); assert.equal(act(next).round_no, 1, 'practice only before the first attempt'); assert.ok(!HIDDEN.test(JSON.stringify(act(next))));
  // Another student sees none of it
  assert.ok(!JSON.stringify(await as(b)('get_state', { p_session: id })).includes(done.id)); await fails(as(b)('instructor_attempts', { p_session: id }), /not your|instructor|access/i);
  await fails(asApi(b, 'select * from public.solo_attempts'), /permission denied/);
});

test('public goods assignment: a round with deductions takes two decisions; the instructor sees the round, not the step', async () => {
  const id = await create('public_goods', { rounds_no_punish: 1, rounds_punish: 2, practice: false });
  const e = S[0]; await open(e, id);
  let sl = await start(e, id); assert.equal(act(sl).info.stage, 'contribute');
  sl = (await decide(e, id, act(sl), { contribution: 0 })).solo; sl = (await decide(e, id, act(sl), { contribution: 0 })).solo;
  const p = act(sl); assert.equal(p.info.stage, 'punish'); assert.equal(p.round_no, 3); assert.equal(p.info.round_no, 2); assert.equal((await row(e, id)).round, 2);
  await fails(decide(e, id, p, { contribution: 5 }), /deduction points/); await fails(decide(e, id, p, { points: { A: 99 } }), /at most 10/);
  sl = await playOn(e, id, (i) => (i.stage === 'punish' ? { points: {} } : { contribution: 0 }));
  assert.equal(sl.attempts[0].score, 100); assert.equal(sl.attempts[0].played, 3);
  const full = sl.attempts[0].rounds.filter((r) => r.result.earnings !== undefined).map((r) => r.result);
  assert.ok(full.slice(1).some((r) => r.points_received > 0), 'computer players take tokens from someone who gives nothing');
  assert.ok(Math.abs(full.reduce((s, r) => s + r.earnings, 0) - Number(sl.attempts[0].profit)) < 0.01);
});

test('commons assignment: no chat, unfinished work earns its share, the class average is per season', async () => {
  const id = await create('commons', { matches: 1, min_seasons: 4, max_seasons: 4, chat: 'on', practice: false });
  assert.equal((await config(id)).chat, 'off');
  for (const e of S.slice(0, 5)) { await open(e, id); await start(e, id); await playOn(e, id, () => ({ catch: 10 })); }
  const z = S[5]; await open(z, id); await start(z, id); await playOn(z, id, () => ({ catch: 10 }), 1);
  await fails(as(z)('send_message', { p_session: id, p_body: 'hello' }), /chat|closed/i);
  assert.equal((await as(S[0])('get_state', { p_session: id })).class_average, null, 'not while it is open');
  await sql(`update public.sessions set closes_at = now() - interval '1 minute' where id = '${id}'`); await drain();
  const r = await row(z, id); assert.equal(r.status, 'incomplete'); assert.equal(Number(r.score), 25);
  const g = await as(z)('get_state', { p_session: id }); assert.equal(g.session.status, 'finished'); assert.equal(g.class_average.students, 5); assert.ok(g.class_average.per_round > 5); assert.equal(g.class_average.score, undefined);
  await fails(decide(z, id, { id: g.solo.attempts[0].id, round_no: 2 }, { catch: 1 }), /due date/);
  const ex = await T('export_class', { p_class: classId }); assert.equal(Number(ex.assignments[id].scores[uid[z]].score), 25); assert.equal(Number(ex.assignments[id].scores[uid[S[0]]].score), 100);
});

const offerOf = async (e, id) => (await as(e)('get_state', { p_session: id })).offer;
const send = (e, id, offer, min = null) => as(e)('save_offer', { p_session: id, p_offer: offer, p_min: min });

test('ultimatum assignment: one offer each, no computer players, matched once when it closes, names stay hidden', async () => {
  const id = await create('ultimatum', { reflect: true, reflection_q1: 'Why?', due_at: days(2) });
  const [a, b, c, d, e, z] = S;
  assert.equal((await as(a)('get_state', { p_session: id })).session.status, 'running');
  await fails(send(a, id, 4, 3), /Join the game first/); await as(a)('join_session', { p_session: id }); await fails(send(a, id, 4, 3), /quick check/); await as(a)('pass_check', { p_session: id });
  for (const [o, m] of [[11, 3], [-1, 3], [4, null], [4, 11], [null, 3]]) await fails(send(a, id, o, m), /whole number from 0 to 10/);
  await fails(as(a)('submit_decision', { p_session: id, p_payload: { offer: 5 } }), /nothing to decide|closed/); await fails(solo(uid[a], { action: 'start', session_id: id }), /not an assignment/);
  await fails(as(a)('save_reflection', { p_session: id, p_answers: { q1: 'x' }, p_submit: true }), /Finish the game first/);
  assert.equal((await row(a, id)).score, null, 'blank until something is submitted');
  await send(a, id, 4, 3); await as(a)('save_reflection', { p_session: id, p_answers: { q1: 'Because.' }, p_submit: true });
  const again = await send(a, id, 5, 2); assert.equal(again.mine.offer, 5); assert.equal(again.result, null);
  for (const [k, s] of [b, c, d, e].entries()) { await open(s, id); await send(s, id, k + 1, 5 - k); }
  // While it is open nobody sees anyone else's answer
  const g = await as(b)('get_state', { p_session: id }); assert.deepEqual(Object.keys(g.offer.mine).sort(), ['min_accept', 'offer', 'submitted_at']); assert.equal(g.offer.class, null); assert.equal(g.offer.result, null);
  await fails(asApi(b, 'select * from public.offers'), /permission denied/); await fails(as(b)('instructor_offers', { p_session: id }), /not your|instructor|access/i);
  assert.deepEqual(await row(a, id).then((r) => [r.status, Number(r.score), r.raw]), ['submitted', 100, null]);
  await sql(`update public.sessions set closes_at = now() - interval '1 minute' where id = '${id}'`); await drain();
  const list = await T('instructor_offers', { p_session: id }), by = Object.fromEntries(list.map((o) => [o.name, o]));
  assert.equal(list.length, 5); assert.equal(new Set(list.map((o) => o.gave_to)).size, 5, 'everyone gets exactly one offer'); assert.equal(new Set(list.map((o) => o.got_from)).size, 5);
  for (const o of list) {
    assert.notEqual(o.gave_to, o.name); assert.equal(by[o.gave_to].got_from, o.name); assert.equal(o.gave_min, by[o.gave_to].min_accept); assert.equal(o.got_offer, by[o.got_from].offer);
    const yes = o.offer >= o.gave_min; assert.equal(o.gave_accepted, yes); assert.equal(Number(o.earned_proposer), yes ? 10 - o.offer : 0); assert.equal(Number(by[o.gave_to].earned_responder), yes ? o.offer : 0);
  }
  const mine = await as(a)('get_state', { p_session: id }), text = JSON.stringify(mine.offer);
  assert.ok(mine.offer.result); assert.equal(mine.offer.class.students, 5); assert.deepEqual(mine.offer.class.offers, [1, 2, 3, 4, 5]); assert.equal(mine.offer.closed, true);
  for (const s of [b, c, d, e]) assert.ok(!text.includes(uid[s])); assert.ok(!/Student \d/.test(text), 'no names');
  await fails(send(a, id, 1, 1), /due date/); assert.equal((await offerOf(z, id)).mine, null); assert.equal((await row(z, id)).score, null);
  // An extension for one student: matched on their own, and nobody else's result changes
  const before = JSON.stringify(await T('instructor_offers', { p_session: id }));
  await T('instructor_set_extension', { p_session: id, p_user: uid[z], p_due: days(1) }); await open(z, id); await send(z, id, 3, 1);
  assert.equal((await offerOf(z, id)).class, null, 'no peeking before the end'); await fails(send(a, id, 1, 1), /due date/); assert.ok((await offerOf(a, id)).result);
  await T('instructor_control', { p_session: id, p_action: 'finish_all' });
  const after = await T('instructor_offers', { p_session: id }), late = after.find((o) => o.email === z);
  assert.equal(JSON.stringify(after.filter((o) => o.email !== z)), before); assert.ok(late.matched_at && late.gave_to !== late.name && late.got_from !== late.name && late.gave_to !== late.got_from);
  const ex = await T('export_class', { p_class: classId }); assert.equal(Number(ex.assignments[id].scores[uid[a]].score), 100);
});

test('dictator assignment and very small classes', async () => {
  const [a, b, c] = S, id = await create('ultimatum', { variant: 'dictator', pie: 20 });
  for (const s of [a, b]) await open(s, id); await send(a, id, 0, 7); await send(b, id, 12);
  await T('instructor_control', { p_session: id, p_action: 'finish' });
  const x = await offerOf(a, id); assert.equal(x.mine.min_accept, null); assert.deepEqual([Number(x.result.earned_proposer), Number(x.result.earned_responder)], [20, 12]); assert.equal(x.class, null, 'with fewer than 5, the class table stays hidden');
  const one = await create('ultimatum', {}); await open(c, one); await send(c, one, 4, 4); await T('instructor_control', { p_session: one, p_action: 'finish' });
  const y = await offerOf(c, one); assert.equal(y.closed, true); assert.equal(y.result, null); assert.equal(Number((await row(c, one)).score), 100, 'taking part still counts');
  const none = await create('ultimatum', {}); await T('instructor_control', { p_session: none, p_action: 'finish' }); assert.equal((await as(a)('get_state', { p_session: none })).session.status, 'finished');
});

test('live strategy games are not assignments: no saved games, no offers, the timers and the chat stay', async () => {
  for (const type of ['pd_live', 'public_goods', 'commons', 'ultimatum']) {
    const s = await T('create_session', { p_class: classId, p_game_type: type, p_title: `live ${type}`, p_config: {} });
    for (const e of S.slice(0, 4)) await open(e, s.id);
    await T('instructor_control', { p_session: s.id, p_action: 'start' }); await drain();
    const g = await as(S[0])('get_state', { p_session: s.id });
    assert.equal(g.session.status, 'running'); assert.equal(g.session.round_no, 1); assert.ok(g.session.stage_ends_at, 'timed'); assert.equal(g.solo, undefined); assert.equal(g.offer, undefined); assert.equal(g.session.self_paced, false); assert.equal(g.reflection, undefined);
    if (type === 'commons') assert.equal(g.session.stage, 'chat');
    await fails(send(S[0], s.id, 3, 3), /does not take offers/); await fails(solo(uid[S[0]], { action: 'start', session_id: s.id }), /not an assignment/);
    await T('instructor_control', { p_session: s.id, p_action: 'finish' }); await drain();
    assert.equal((await as(S[0])('get_state', { p_session: s.id })).session.status, 'finished');
  }
});
