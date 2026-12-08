// Full simulated classes against a real local Postgres, using the same engine runner as production.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

process.env.DEVDB = 'econ_it';
const { sql, rpc, engineTick } = await import('../tools/devserver.mjs');

const PSQL = ['-h', '/var/tmp', '-p', '5433', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'];
const users = {};

async function login(email, name) {
  let id = await sql(`select id from auth.users where email = '${email}'`);
  if (!id) id = await sql(`insert into auth.users(email, raw_user_meta_data) values ('${email}', '{"full_name": "${name}"}') returning id`);
  users[email] = id;
  return id;
}
const as = (email) => (fn, args = {}) => rpc(fn, args, users[email]);
const fails = async (p, re) => { await assert.rejects(p, re); };

async function drain(times = 3) { for (let i = 0; i < times; i++) await engineTick(); }

before(async () => {
  execFileSync('psql', [...PSQL, '-c', 'drop database if exists econ_it', '-c', 'create database econ_it']);
  execFileSync('psql', [...PSQL, '-d', 'econ_it', '-f', 'tests/stubs.sql']);
  execFileSync('psql', [...PSQL, '-d', 'econ_it', '-f', 'supabase/migrations/0001_schema.sql']);
  for (const m of ['0003_admin_management', '0004_tournament_progress', '0005_strategy_names', '0006_commons', '0007_round_info', '0008_costs', '0009_submit_no_deadlock', '0010_demo_translator', '0011_costs_self_paced', '0012_homework_due_dates', '0013_class_delete_and_grades', '0014_faster_class_play', '0015_security_hardening', '0016_instructor_invites', '0017_admin_batch_users']) {
    execFileSync('psql', [...PSQL, '-d', 'econ_it', '-f', `supabase/migrations/${m}.sql`]);
  }
  await sql(`insert into private.app_config(key, value) values ('engine_url', 'local-queue') on conflict (key) do update set value = excluded.value`);
});

let classId, code;
const students = Array.from({ length: 30 }, (_, i) => `student${i + 1}@go.stockton.edu`);

test('admin is created automatically and can make a class', async () => {
  await login('siavash.radpour@stockton.edu', 'Siavash Radpour');
  const me = await as('siavash.radpour@stockton.edu')('get_me');
  assert.equal(me.is_admin, true);
  assert.equal(me.is_instructor, true);
  const c = await as('siavash.radpour@stockton.edu')('create_class', { p_name: 'ECON 1200', p_domains: ['go.stockton.edu'] });
  classId = c.id; code = c.join_code;
  assert.match(code, /^[A-Z2-9]{6}$/);
});

test('teacher domains auto-approve; others wait for approval', async () => {
  await login('colleague@stockton.edu', 'A Colleague');
  assert.equal((await as('colleague@stockton.edu')('request_instructor')).instructor_status, 'approved');
  await login('someone@gmail.com', 'Outsider');
  assert.equal((await as('someone@gmail.com')('request_instructor')).instructor_status, 'pending');
  await fails(as('someone@gmail.com')('create_class', { p_name: 'x', p_domains: [] }), /Instructor access required/);
});

test('admin can add an instructor by email, before or after they sign in', async () => {
  const admin = as('siavash.radpour@stockton.edu');
  // Not signed in yet: goes on the pre-approved list, and gets access on first Google sign-in.
  assert.equal((await admin('admin_add_instructor', { p_email: '  NewTeacher@Gmail.com ' })).status, 'invited');
  assert.deepEqual((await admin('admin_overview')).invites.map((i) => i.email), ['newteacher@gmail.com']);
  await login('newteacher@gmail.com', 'New Teacher');
  const me = await as('newteacher@gmail.com')('get_me');
  assert.equal(me.is_instructor, true);
  assert.equal(me.instructor_status, 'approved');
  assert.deepEqual((await admin('admin_overview')).invites, []);
  await as('newteacher@gmail.com')('create_class', { p_name: 'Invited class', p_domains: [] });
  // Already has an account: approved right away.
  await login('existing@gmail.com', 'Existing User');
  assert.equal((await as('existing@gmail.com')('get_me')).is_instructor, false);
  assert.equal((await admin('admin_add_instructor', { p_email: 'existing@gmail.com' })).status, 'approved');
  assert.equal((await as('existing@gmail.com')('get_me')).is_instructor, true);
  // A sign-in that is not Google does not use the pre-approval.
  await admin('admin_add_instructor', { p_email: 'notgoogle@gmail.com' });
  await sql(`insert into auth.users(email, raw_app_meta_data) values ('notgoogle@gmail.com', '{"provider": "email"}')`);
  assert.equal(await sql(`select instructor_status from public.profiles where email = 'notgoogle@gmail.com'`), 'none');
  assert.deepEqual((await admin('admin_overview')).invites.map((i) => i.email), ['notgoogle@gmail.com']);
  await admin('admin_remove_invite', { p_email: 'NotGoogle@gmail.com' });
  assert.deepEqual((await admin('admin_overview')).invites, []);
  // Checks.
  await fails(admin('admin_add_instructor', { p_email: 'not-an-email' }), /full email address/);
  await fails(as('someone@gmail.com')('admin_add_instructor', { p_email: 'x@y.edu' }), /Admins only/);
  await fails(as('someone@gmail.com')('admin_remove_invite', { p_email: 'x@y.edu' }), /Admins only/);
});

test('students sign in, add student ID, join with the class code; wrong domain is refused', async () => {
  for (const [i, e] of students.entries()) {
    await login(e, `Student ${i + 1}`);
    await as(e)('complete_profile', { p_full_name: `Student ${i + 1}`, p_student_id: `Z${1000 + i}` });
    await as(e)('join_class', { p_code: code.toLowerCase() });
  }
  await fails(as('someone@gmail.com')('join_class', { p_code: code }), /only accepts go.stockton.edu/);
  const roster = await as('siavash.radpour@stockton.edu')('class_roster', { p_class: classId });
  assert.equal(roster.length, 31); // 30 students + instructor
  assert.equal(roster.find((r) => r.email === students[0]).student_id, 'Z1000');
});

test('other teachers cannot see this class or its games', async () => {
  await fails(as('colleague@stockton.edu')('class_roster', { p_class: classId }), /Not your class/);
  const s = await as('siavash.radpour@stockton.edu')('create_session', { p_class: classId, p_game_type: 'competitive', p_title: 'Wheat market', p_config: {} });
  await fails(as('colleague@stockton.edu')('instructor_state', { p_session: s.id }), /Not your game/);
  await fails(as('someone@gmail.com')('get_state', { p_session: s.id }), /Game not found/);
  await as('siavash.radpour@stockton.edu')('delete_session', { p_session: s.id });
});

async function runIndividualGame(gameType, config, decide, nStudents = 30) {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: gameType, p_title: gameType, p_config: config });
  const players = students.slice(0, nStudents);
  for (const e of players) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  let guard = 0;
  for (;;) {
    const st = await T('instructor_state', { p_session: s.id });
    assert.equal(st.last_error, null, st.last_error);
    if (st.session.status === 'finished') return { id: s.id, final: st };
    for (const e of players) {
      const g = await as(e)('get_state', { p_session: s.id });
      if (!g.me.required) continue;
      const d = decide(e, g);
      if (d) await as(e)('submit_decision', { p_session: s.id, p_payload: d });
    }
    await drain();
    if (++guard > 200) throw new Error('game did not finish');
  }
}

test('perfect competition: 30 students, 3 rounds, all submit so rounds end early', async () => {
  const { final } = await runIndividualGame('competitive', { rounds: 3 }, (e, g) => ({ participate: true, price: g.assignment.market_price, quantity: 60 }));
  assert.ok(final.public.every((p) => p.market_price >= 6 && p.market_price <= 10));
  const results = final.results;
  assert.equal(results.length, 90);
  assert.ok(results.every((r) => r.payload.sold > 50));
  assert.equal(final.outputs.benchmarks.price, 8);
  const info = await as('siavash.radpour@stockton.edu')('instructor_round_info', { p_session: final.session.id });
  assert.ok(info.market_price >= 6 && info.market_price <= 10);
  await fails(as(students[0])('instructor_round_info', { p_session: final.session.id }), /Not your game/);
  assert.equal(final.outputs.final.leaderboard.length, 30);
});

test('students only see their own results and the public leaderboard', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'monopoly', p_title: 'Monopoly', p_config: { rounds: 1 } });
  for (const e of students.slice(0, 4)) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  await as(students[0])('submit_decision', { p_session: s.id, p_payload: { price: 12.8, quantity: 36 } });
  await as(students[1])('submit_decision', { p_session: s.id, p_payload: { price: 5, quantity: 70 } });
  await T('instructor_control', { p_session: s.id, p_action: 'end_stage' });
  await drain();
  const g = await as(students[0])('get_state', { p_session: s.id });
  assert.equal(g.session.status, 'finished');
  assert.equal(g.results.length, 1);
  assert.equal(g.results[0].price, 12.8);
  assert.ok(g.public[0].leaderboard.length === 4);
  assert.equal(g.public[0].prices, undefined);
  assert.ok(g.all_results.length === 4, 'prices revealed at the end');
  await fails(as(students[0])('instructor_state', { p_session: s.id }), /Not your game/);
  await fails(as(students[0])('export_session', { p_session: s.id }), /Not your game/);
});

test('oligopoly in teams: create/join/leave/rename, lock at start, captain rotation, backup rule', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'oligopoly', p_title: 'Airlines', p_config: { rounds: 2, team_size: 4, round_seconds: 120 } });
  const ps = students.slice(0, 13);
  for (const e of ps) await as(e)('join_session', { p_session: s.id });
  const a = await as(ps[0])('create_team', { p_session: s.id, p_name: 'Price Busters' });
  await fails(as(ps[1])('create_team', { p_session: s.id, p_name: 'price busters' }), /taken/);
  await as(ps[1])('join_team', { p_team: a.team_id });
  await as(ps[2])('join_team', { p_team: a.team_id });
  await as(ps[3])('join_team', { p_team: a.team_id });
  await fails(as(ps[4])('join_team', { p_team: a.team_id }), /full/);
  await as(ps[3])('leave_team', { p_session: s.id });
  const b = await as(ps[4])('create_team', { p_session: s.id, p_name: 'Monopoly Money' });
  await as(ps[4])('rename_team', { p_team: b.team_id, p_name: 'Cartel-Free Zone' });
  let g = await as(ps[5])('get_state', { p_session: s.id });
  assert.deepEqual(g.teams.map((t) => t.name), ['Price Busters', 'Cartel-Free Zone']);
  // remaining 8 players have no team; the start fills existing teams then creates new ones
  for (const e of ps) await as(e)('pass_check', { p_session: s.id });
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  const st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'running');
  assert.ok(st.players.every((p) => p.team_id));
  const sizes = st.teams.map((t) => t.members.length);
  assert.ok(sizes.every((n) => n >= 1 && n <= 4));
  assert.equal(sizes.reduce((x, y) => x + y, 0), 13);
  await fails(as(ps[0])('leave_team', { p_session: s.id }), /locked/);

  // Captain rule: round 1 captain of Price Busters is the creator
  g = await as(ps[1])('get_state', { p_session: s.id });
  assert.equal(g.me.captain_name, 'Student 1');
  await fails(as(ps[1])('submit_decision', { p_session: s.id, p_payload: { price: 11 } }), /captain/);
  await as(ps[0])('submit_decision', { p_session: s.id, p_payload: { price: 11 } });
  g = await as(ps[1])('get_state', { p_session: s.id });
  assert.equal(g.me.decision.price, 11);
  assert.equal(g.me.decision_by, 'Student 1');

  // Backup: in the last 30 seconds anyone on a team that has not submitted can step in
  await sql(`update public.sessions set stage_ends_at = now() + interval '20 seconds' where id = '${s.id}'`);
  const other = st.teams.find((t) => t.name === 'Cartel-Free Zone');
  const nonCaptain = st.players.find((p) => p.team_id === other.id && p.name !== other.captain);
  if (nonCaptain) {
    const email = students[Number(nonCaptain.name.split(' ')[1]) - 1];
    await as(email)('submit_decision', { p_session: s.id, p_payload: { price: 12 } });
  }
  await T('instructor_control', { p_session: s.id, p_action: 'end_stage' });
  await drain();
  g = await as(ps[0])('get_state', { p_session: s.id });
  assert.equal(g.session.round_no, 2);
  assert.equal(g.me.captain_name, 'Student 2'); // rotated
  assert.ok(g.public[0].leaderboard.length >= 3);
  const mine = g.results[0];
  assert.equal(mine.price, 11);
  assert.ok(mine.sold > 0);
});

test('pause, resume and extend keep the timer consistent', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'competitive', p_title: 'Timer', p_config: { rounds: 2, round_seconds: 180 } });
  await as(students[0])('join_session', { p_session: s.id });
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  await T('instructor_control', { p_session: s.id, p_action: 'pause' });
  let st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'paused');
  assert.ok(st.session.paused_remaining_ms > 170000);
  await fails(as(students[0])('submit_decision', { p_session: s.id, p_payload: { price: 8, quantity: 10 } }), /check|closed/);
  await T('instructor_control', { p_session: s.id, p_action: 'extend', p_seconds: 60 });
  await T('instructor_control', { p_session: s.id, p_action: 'resume' });
  st = await T('instructor_state', { p_session: s.id });
  const left = (new Date(st.session.stage_ends_at) - new Date(st.server_now)) / 1000;
  assert.ok(left > 230 && left <= 241, `left=${left}`);
  // A timer that runs out ends the round automatically (tick)
  await sql(`update public.sessions set stage_ends_at = now() - interval '1 second' where id = '${s.id}'`);
  await drain();
  st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.round_no, 2);
  assert.equal(st.results[0].payload.participated, false); // didn't pass the check, sat out
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
  st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'finished');
  assert.ok(st.outputs.final);
});

test('repeated prisoner\'s dilemma: anonymous pairs, random length matches, finishes', async () => {
  const { final } = await runIndividualGame('pd_live', { matches: 2, min_rounds: 10, max_rounds: 12 },
    (e, g) => ({ move: Number(e.match(/\d+/)[0]) % 3 === 0 ? 'D' : 'C' }), 9);
  const ends = final.public.filter((p) => p.match_over);
  assert.equal(ends.length, 2);
  assert.ok(final.outputs.final.ranked_by === 'average');
  const g = await as(students[0])('get_state', { p_session: final.session.id });
  assert.ok(!JSON.stringify(g).includes('student'), 'no emails leak to students');
});

test('public goods with strangers matching and punishment phase', async () => {
  const { final } = await runIndividualGame('public_goods', { rounds_no_punish: 2, rounds_punish: 2, matching: 'strangers' },
    (e, g) => (g.session.stage === 'contribute'
      ? { contribution: e.startsWith('student1') ? 0 : 15 }
      : { points: Object.fromEntries((g.assignment.others || []).filter((o) => o.contribution === 0).map((o) => [o.label, 2])) }), 12);
  const r4 = final.results.filter((r) => r.round_no === 4);
  assert.ok(r4.some((r) => r.payload.points_received > 0));
  assert.equal(final.public.length, 4);
});

test('ultimatum game: offers, responses, byes', async () => {
  const { final } = await runIndividualGame('ultimatum', { rounds: 2 },
    (e, g) => (g.session.stage === 'offer' ? { offer: 3 } : { accept: g.assignment.offer >= 3 }), 7);
  const props = final.results.filter((r) => r.payload.role === 'proposer');
  assert.ok(props.every((r) => r.payload.points === 7));
  assert.ok(final.results.some((r) => r.payload.role === 'bye'));
});

test('tragedy of the commons: anonymous group chat, then catches; lakes shrink when overfished', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'commons', p_title: 'Fishing',
    p_config: { matches: 1, min_seasons: 2, max_seasons: 2, chat: 'on' } });
  const ps = students.slice(0, 9);
  for (const e of ps) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  let g = await as(ps[0])('get_state', { p_session: s.id });
  assert.equal(g.session.stage, 'chat');
  assert.equal(g.assignment.group_size, 3);
  assert.equal(g.assignment.stock, 60);
  // Everyone says hello in their group
  for (const e of ps) await as(e)('send_message', { p_session: s.id, p_body: `  hello   from ${e.split('@')[0]} ` });
  await fails(as(ps[0])('send_message', { p_session: s.id, p_body: 'x'.repeat(201) }), /at most 200/);
  await fails(as(ps[0])('send_message', { p_session: s.id, p_body: '   ' }), /Type a message/);
  const m = await as(ps[0])('get_messages', { p_session: s.id });
  assert.equal(m.messages.length, 3, 'only my group of three');
  assert.ok(m.messages.every((x) => /^[ABC]$/.test(x.label) && x.name === undefined && x.email === undefined));
  assert.equal(m.messages.filter((x) => x.mine).length, 1);
  assert.equal(m.messages.find((x) => x.mine).body, 'hello from student1');
  const after = await as(ps[0])('get_messages', { p_session: s.id, p_after: m.messages[2].id });
  assert.equal(after.messages.length, 0);
  const all = await T('instructor_messages', { p_session: s.id });
  assert.equal(all.length, 9);
  assert.ok(all.every((x) => x.name && x.student_id));
  await fails(as(ps[0])('instructor_messages', { p_session: s.id }), /Not your game/);
  // Everyone is ready: the decision stage opens and chat closes
  for (const e of ps) await as(e)('submit_decision', { p_session: s.id, p_payload: { ready: true } });
  await drain();
  g = await as(ps[0])('get_state', { p_session: s.id });
  assert.equal(g.session.stage, 'decide');
  await fails(as(ps[0])('send_message', { p_session: s.id, p_body: 'too late' }), /chat is closed/);
  assert.equal((await as(ps[0])('get_messages', { p_session: s.id })).messages.length, 3, 'transcript still visible');
  for (const e of ps) await as(e)('submit_decision', { p_session: s.id, p_payload: { catch: 15 } });
  await drain();
  g = await as(ps[0])('get_state', { p_session: s.id });
  assert.equal(g.results[0].catch, 15);
  assert.equal(g.results[0].stock_next, 30);
  assert.equal(g.session.round_no, 2);
  assert.equal(g.session.stage, 'chat');
  assert.equal(g.assignment.stock, 30);
  assert.equal((await as(ps[0])('get_messages', { p_session: s.id })).messages.length, 3, 'partners keep their chat history');
  await T('instructor_control', { p_session: s.id, p_action: 'end_stage' });
  await drain();
  await T('instructor_control', { p_session: s.id, p_action: 'end_stage' });
  await drain();
  const st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'finished');
  assert.equal(st.results.filter((r) => r.round_no === 2).length, 9);
  assert.ok(st.results.filter((r) => r.round_no === 2).every((r) => r.payload.auto && r.payload.catch === 10), 'missed: last catch repeated, rationed from 30 fish');
  assert.equal(st.outputs.benchmarks.sustainable_per_person, 10);
});

test('30 students submitting at the same instant never deadlock', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'public_goods', p_title: 'Rush',
    p_config: { auto_advance: false, contribute_seconds: 0, rounds_no_punish: 2, rounds_punish: 0 } });
  for (const e of students) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  for (let wave = 0; wave < 4; wave++) {
    const out = await Promise.allSettled(students.map((e, i) => as(e)('submit_decision', { p_session: s.id, p_payload: { contribution: (i + wave) % 20 } })));
    const bad = out.filter((o) => o.status === 'rejected').map((o) => o.reason.message);
    assert.deepEqual(bad, [], `wave ${wave}: ${bad.length} failed (${bad[0]})`);
  }
  const st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.decisions.length, 30);
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
});

test('class play: a save tells only its team (others get counts); a round change tells everyone once', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'public_goods', p_title: 'Quiet saves',
    p_config: { auto_advance: true, contribute_seconds: 0, rounds_no_punish: 2, rounds_punish: 0 } });
  const topic = `session:${s.id}`;
  const count = async (event) => Number(await sql(`select count(*) from realtime.messages where topic = '${topic}' and event = '${event}'`));
  for (const e of students) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  assert.equal(await count('changed'), 0, 'joining and the quick check do not reload everyone');
  assert.equal(await count('saved'), 60);
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  const changedAtStart = await count('changed');
  assert.ok(changedAtStart >= 1 && changedAtStart <= 4, `start: ${changedAtStart}`);
  // 29 of 30 save: no "changed", 29 "saved" with the saver's team and the running count
  await Promise.all(students.slice(0, 29).map((e, i) => as(e)('submit_decision', { p_session: s.id, p_payload: { contribution: i % 20 } })));
  assert.equal(await count('changed'), changedAtStart, 'saves do not reload everyone');
  assert.equal(await count('saved'), 89);
  // Saves arrive together, so each notice's count is a snapshot that may not include saves still in flight;
  // the instructor's screen re-reads the real numbers after a burst.
  const top = JSON.parse(await sql(`select payload from realtime.messages where topic = '${topic}' and event = 'saved' order by (payload->>'submitted')::int desc, id desc limit 1`));
  assert.equal(top.required, 30);
  assert.ok(top.submitted >= 1 && top.submitted <= 29, `submitted ${top.submitted}`);
  assert.ok(top.team_id);
  assert.equal((await T('instructor_state', { p_session: s.id })).progress?.submitted ?? 29, 29);
  // The last save ends the round: one more round of "changed"
  await as(students[29])('submit_decision', { p_session: s.id, p_payload: { contribution: 5 } });
  await drain();
  const after = await count('changed');
  assert.ok(after > changedAtStart && after <= changedAtStart + 4, `round end: ${after - changedAtStart}`);
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
});

test('game channel: only people who can see the game may listen; nobody but the database can send', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Channel', p_config: { pace: 'self' } });
  await drain();
  const topic = `session:${s.id}`;
  const uid = async (email) => sql(`select id from public.profiles where email = '${email}'`);
  const listen = async (email, t = topic) => Number(await sql(
    `set role authenticated; set realtime.topic = '${t}'; select count(*) from realtime.messages where topic = '${t}'`, await uid(email)));
  assert.ok(await listen(students[0]) > 0, 'a class member can listen');
  assert.ok(await listen('siavash.radpour@stockton.edu') > 0, 'the teacher can listen');
  assert.equal(await listen('someone@gmail.com'), 0, 'an outsider cannot');
  assert.equal(await listen('colleague@stockton.edu'), 0, 'another teacher cannot');
  assert.equal(await listen(students[0], 'session:not-a-uuid'), 0);
  await assert.rejects(sql(`set role authenticated; set realtime.topic = '${topic}'; insert into realtime.messages(topic, event, payload) values ('${topic}', 'changed', '{}')`,
    await uid(students[0])), /row-level security/);
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
});

test('self-paced: scoring one student\'s submission does not reload the whole class', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Quiet scoring', p_config: { pace: 'self' } });
  await drain();
  const topic = `session:${s.id}`;
  const count = async (event) => Number(await sql(`select count(*) from realtime.messages where topic = '${topic}' and event = '${event}'`));
  const a = students[3];
  await as(a)('join_session', { p_session: s.id }); await as(a)('pass_check', { p_session: s.id });
  const before = await count('changed');
  await as(a)('costs_submit', { p_session: s.id, p_payload: { schedule: { 5: 7 } } });
  await drain();
  assert.equal(await count('changed'), before);
  const g = await as(a)('get_state', { p_session: s.id });
  assert.equal(g.results.length, 1, 'still scored');
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
});

test('costs game: any teammate saves the shared worksheet; nothing ends until the instructor does', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Bakery costs',
    p_config: { team_mode: 'teams', team_size: 3, auto_advance: true } });
  const ps = students.slice(0, 6);
  for (const e of ps) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  const a = await as(ps[0])('create_team', { p_session: s.id, p_name: 'Rye' });
  for (const e of ps.slice(1, 3)) await as(e)('join_team', { p_team: a.team_id });
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  let g = await as(ps[2])('get_state', { p_session: s.id });
  assert.equal(g.session.stage, 'decide');
  assert.equal(g.team.name, 'Rye');
  // Not the captain, still allowed to save
  await as(ps[2])('submit_decision', { p_session: s.id, p_payload: { v: { 'mp:1': '30' }, schedule: { 3: 0, 4: 0, 5: 7, 6: 7, 7: 8, 8: 8, 9: 9, 10: 9 } } });
  await as(ps[1])('submit_decision', { p_session: s.id, p_payload: { v: { 'mp:1': '30', 'mp:2': '50' }, schedule: { 3: 0, 4: 0, 5: 7, 6: 7, 7: 8, 8: 8, 9: 9, 10: 9 } } });
  g = await as(ps[0])('get_state', { p_session: s.id });
  assert.equal(g.me.decision.v['mp:2'], '50', 'teammates see the latest saved worksheet');
  const other = await as(ps[3])('get_state', { p_session: s.id });
  await as(ps[3])('submit_decision', { p_session: s.id, p_payload: { v: {}, schedule: { 3: 10 } } });
  await fails(as(ps[3])('submit_decision', { p_session: s.id, p_payload: { v: { x: 'y'.repeat(21000) } } }), /too large/);
  await drain();
  g = await as(ps[0])('get_state', { p_session: s.id });
  assert.equal(g.session.status, 'running', 'every team saved, but the game keeps going');
  assert.ok(other.team.id !== g.team.id);
  await T('instructor_control', { p_session: s.id, p_action: 'end_stage' });
  await drain();
  const st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'finished');
  const byTeam = Object.fromEntries(st.results.map((r) => [r.team_id, r]));
  assert.equal(Number(byTeam[g.team.id].earnings), 100);
  assert.ok(Number(byTeam[other.team.id].earnings) < 60);
  assert.equal(st.outputs.final.leaderboard[0].name, 'Rye');
  g = await as(ps[1])('get_state', { p_session: s.id });
  assert.equal(g.results[0].score, 100);
  assert.equal(g.public[0].correct.length, 8);
});

test('costs game, self-paced: opens without Start, students join any time, submissions scored, attempts enforced', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const best = { 3: 0, 4: 0, 5: 7, 6: 7, 7: 8, 8: 8, 9: 9, 10: 9 };
  const worse = { 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10, 9: 10, 10: 10 };
  // Practice: unlimited attempts, best counts
  const s = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Costs homework',
    p_config: { pace: 'self', attempts: 'unlimited', team_mode: 'teams' } });
  await drain();
  let st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'running', 'opens by itself');
  const [a, b, c] = students.slice(0, 3);
  for (const e of [a, b]) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  let g = await as(a)('get_state', { p_session: s.id });
  assert.equal(g.session.team_mode, 'individual');
  assert.equal(g.me.required, true, 'a late joiner can work right away');
  await as(a)('submit_decision', { p_session: s.id, p_payload: { v: { 'mp:1': '30' }, schedule: worse } });
  await as(a)('costs_submit', { p_session: s.id, p_payload: { v: {}, schedule: worse } });
  await drain();
  g = await as(a)('get_state', { p_session: s.id });
  assert.equal(g.results.length, 1);
  assert.equal(g.results[0].attempt, 1);
  assert.ok(g.results[0].score < 70);
  assert.equal((await as(a)('costs_submit', { p_session: s.id, p_payload: { v: {}, schedule: best } })).attempt, 2);
  await drain();
  await as(a)('costs_submit', { p_session: s.id, p_payload: { v: {}, schedule: worse } });
  await drain();
  g = await as(a)('get_state', { p_session: s.id });
  assert.equal(g.results[0].attempt, 3);
  assert.equal(g.results[0].best_score, 100, 'best attempt counts');
  // b only saves; c joins after a has finished
  await as(b)('submit_decision', { p_session: s.id, p_payload: { v: {}, schedule: best } });
  await as(c)('join_session', { p_session: s.id }); await as(c)('pass_check', { p_session: s.id });
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
  st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'finished');
  const lb = st.outputs.final.leaderboard;
  assert.equal(lb.length, 3);
  assert.deepEqual(lb.map((x) => x.total), [100, 100, 0]);
  const rb = st.results.find((r) => r.team_id === lb.find((x) => x.name.startsWith('Student 2')).team_id);
  assert.equal(rb.payload.auto, true, 'saved work is scored at closing');
  await fails(as(a)('costs_submit', { p_session: s.id, p_payload: { schedule: best } }), /closed/);

  // Assignment: one attempt
  const s2 = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Costs quiz', p_config: { pace: 'self', attempts: 'one', level: 'easy' } });
  await drain();
  await as(a)('join_session', { p_session: s2.id });
  await fails(as(a)('costs_submit', { p_session: s2.id, p_payload: { schedule: best } }), /quick check/);
  await as(a)('pass_check', { p_session: s2.id });
  await as(a)('costs_submit', { p_session: s2.id, p_payload: { schedule: best } });
  await fails(as(a)('costs_submit', { p_session: s2.id, p_payload: { schedule: best } }), /already submitted/);
  await drain();
  g = await as(a)('get_state', { p_session: s2.id });
  assert.equal(g.results.length, 1);
  // Live costs games are untouched: they still wait for Start
  const s3 = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Live costs', p_config: {} });
  await drain();
  assert.equal((await T('instructor_state', { p_session: s3.id })).session.status, 'lobby');
  await fails(as(a)('costs_submit', { p_session: s3.id, p_payload: { schedule: best } }), /not self-paced/);
});

test('homework: due date set at creation, shown to students, changeable, closes and scores the game by itself', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const best = { 3: 0, 4: 0, 5: 7, 6: 7, 7: 8, 8: 8, 9: 9, 10: 9 };
  const due = new Date(Date.now() + 3 * 864e5).toISOString();
  const s = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Costs HW',
    p_config: { pace: 'self', attempts: 'one', due_at: due } });
  await drain();
  let st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'running');
  assert.equal(new Date(st.session.closes_at).toISOString(), due);
  assert.equal(st.session.config.due_at, undefined, 'due date lives in its own column');
  const [a, b] = students.slice(5, 7);
  const list = await as(a)('class_sessions', { p_class: classId });
  const row = list.find((x) => x.id === s.id);
  assert.equal(row.self_paced, true);
  assert.equal(new Date(row.closes_at).toISOString(), due);
  for (const e of [a, b]) { await as(e)('join_session', { p_session: s.id }); await as(e)('pass_check', { p_session: s.id }); }
  const g = await as(a)('get_state', { p_session: s.id });
  assert.equal(new Date(g.session.closes_at).toISOString(), due);
  await as(a)('costs_submit', { p_session: s.id, p_payload: { schedule: best } });
  await as(b)('submit_decision', { p_session: s.id, p_payload: { schedule: best } });
  // Only the owner can change it; live games have no due date
  await fails(as(a)('instructor_set_due', { p_session: s.id, p_due: due }), /not your game|Not your|owner|Instructor/i);
  const live = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Live', p_config: { due_at: due } });
  assert.equal((await T('instructor_state', { p_session: live.id })).session.closes_at, null);
  await fails(T('instructor_set_due', { p_session: live.id, p_due: due }), /Only assignment/);
  // Clearing keeps it open; a ticking clock does nothing
  await T('instructor_set_due', { p_session: s.id, p_due: null });
  await drain();
  assert.equal((await T('instructor_state', { p_session: s.id })).session.status, 'running');
  // Move the due date into the past: the next tick closes it and scores b's saved work
  await T('instructor_set_due', { p_session: s.id, p_due: new Date(Date.now() - 60e3).toISOString() });
  await fails(as(b)('submit_decision', { p_session: s.id, p_payload: { schedule: {} } }), /due date has passed/);
  await fails(as(b)('costs_submit', { p_session: s.id, p_payload: { schedule: best } }), /due date has passed/);
  await drain();
  st = await T('instructor_state', { p_session: s.id });
  assert.equal(st.session.status, 'finished', 'closed by itself at the due date');
  assert.deepEqual(st.outputs.final.leaderboard.map((x) => x.total), [100, 100]);
  await fails(T('instructor_set_due', { p_session: s.id, p_due: due }), /already closed/);
});

test('a game link opened before joining the class names the class to join', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Link test', p_config: { pace: 'self' } });
  await login('newcomer@go.stockton.edu', 'New Comer');
  const N = as('newcomer@go.stockton.edu');
  await N('complete_profile', { p_full_name: 'New Comer', p_student_id: 'Z9999' });
  await fails(N('get_state', { p_session: s.id }), /Game not found/);
  const h = await N('game_class_hint', { p_session: s.id });
  assert.equal(h.member, false);
  assert.equal(h.class_name, 'ECON 1200');
  assert.equal(h.instructor, 'Siavash Radpour');
  assert.equal(await N('game_class_hint', { p_session: '00000000-0000-0000-0000-000000000000' }), null);
  await N('join_class', { p_code: code });
  assert.equal((await N('game_class_hint', { p_session: s.id })).member, true);
  assert.equal((await N('get_state', { p_session: s.id })).joined, false);
  await N('join_session', { p_session: s.id });
  await T('instructor_control', { p_session: s.id, p_action: 'finish' });
  await drain();
});

test('class grades: one export for every started game; teachers delete their own games and classes only', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const C = as('colleague@stockton.edu');
  const ex = await T('export_class', { p_class: classId });
  assert.equal(ex.class_name, 'ECON 1200');
  assert.ok(ex.games.length >= 5);
  assert.ok(ex.games.every((g) => g.status !== 'lobby'), 'games that never started are left out');
  assert.ok(!ex.students.some((x) => x.email === 'siavash.radpour@stockton.edu'), 'not the teacher');
  assert.ok(ex.students.length >= 30);
  const { classGradebook } = await import('../site/lib/grades.js');
  const book = classGradebook(ex);
  assert.equal(book.rows.length, ex.students.length);
  assert.equal(book.columns.length, 5 + ex.games.length);
  assert.equal(new Set(book.columns).size, book.columns.length, 'column names are unique');
  const s1 = book.rows.find((r) => r.email === students[0]);
  assert.ok(s1.games_played >= 3);
  const pc = ex.games.find((g) => g.game_type === 'competitive');
  const own = await T('export_session', { p_session: pc.id });
  const mine = own.students.find((x) => x.email === students[0]);
  const col = book.columns.find((k) => k.startsWith(pc.title) && k.includes('profit $'));
  assert.equal(s1[col], Math.round(Number(mine.total) * 100) / 100, 'same total as the game\'s own grades file');
  await fails(C('export_class', { p_class: classId }), /Not your class/);
  await fails(as(students[0])('export_class', { p_class: classId }), /Instructor access required/);

  // Delete a game from another teacher's class: refused; own: gone with its results
  const g = await T('create_session', { p_class: classId, p_game_type: 'costs', p_title: 'Oops', p_config: { pace: 'self' } });
  await drain();
  await fails(C('delete_session', { p_session: g.id }), /Not your game/);
  await T('delete_session', { p_session: g.id });
  await fails(T('instructor_state', { p_session: g.id }), /Game not found/);

  // A test class with a game, a student and results, deleted by its teacher
  const tc = await T('create_class', { p_name: 'Test class', p_domains: [] });
  await as(students[0])('join_class', { p_code: tc.join_code });
  const tg = await T('create_session', { p_class: tc.id, p_game_type: 'costs', p_title: 'Test', p_config: { pace: 'self' } });
  await drain();
  await as(students[0])('join_session', { p_session: tg.id }); await as(students[0])('pass_check', { p_session: tg.id });
  await as(students[0])('costs_submit', { p_session: tg.id, p_payload: { schedule: { 5: 7 } } });
  await drain();
  await fails(C('delete_class', { p_class: tc.id }), /Not your class/);
  await fails(as(students[0])('delete_class', { p_class: tc.id }), /Instructor access required/);
  await T('delete_class', { p_class: tc.id });
  const home = await T('instructor_home');
  assert.ok(!JSON.stringify(home).includes(tc.id));
  assert.ok(!(await as(students[0])('get_me')).classes.some((x) => x.id === tc.id), 'gone from the student\'s list too');
  await fails(as(students[0])('get_state', { p_session: tg.id }), /Game not found/);
});

test('security: only Google sign-ins count; no direct table reads; keep-alive reveals nothing', async () => {
  // An account made some other way (e.g. email + password), even with a teacher-looking address
  const id = await sql(`insert into auth.users(email, raw_user_meta_data, raw_app_meta_data)
    values ('fake.teacher@stockton.edu', '{"full_name": "Fake Teacher"}', '{"provider": "email", "providers": ["email"]}') returning id`);
  users['fake.teacher@stockton.edu'] = id;
  const F = as('fake.teacher@stockton.edu');
  assert.equal(await F('get_me'), null, 'treated as signed out');
  await fails(F('request_instructor'), /sign in with Google/);
  await fails(F('join_class', { p_code: code }), /sign in with Google/);
  await fails(F('create_class', { p_name: 'Fake', p_domains: [] }), /sign in with Google/);
  assert.equal(await sql(`select instructor_status from public.profiles where id = '${id}'`), 'none');
  // A listed admin address that didn't come from Google never becomes admin
  await sql(`update private.app_config set value = value || ',fake.admin@stockton.edu' where key = 'admin_emails'`);
  const aid = await sql(`insert into auth.users(email, raw_app_meta_data) values ('fake.admin@stockton.edu', '{"provider": "email"}') returning id`);
  assert.equal(await sql(`select is_admin from public.profiles where id = '${aid}'`), 'f');
  // Even a signed-in student can't read tables directly, only through the checked functions
  const sid = users[students[0]];
  for (const t of ['profiles', 'classes', 'class_members', 'sessions', 'results', 'decisions', 'chat_messages', 'strategies']) {
    await assert.rejects(sql(`set role authenticated; select count(*) from public.${t}`, sid), /permission denied/, t);
    await assert.rejects(sql(`set role anon; select count(*) from public.${t}`), /permission denied/, t);
  }
  assert.equal(await sql(`set role anon; select public.ping()`), 'ok');
  assert.equal((await as(students[0])('get_me')).email, students[0], 'normal use still works');
});

test('strategy tournament: save, rate limit hook, results saved by instructor', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const s = await T('create_session', { p_class: classId, p_game_type: 'pd_tournament', p_title: 'Axelrod', p_config: {} });
  for (const e of students.slice(0, 6)) await as(e)('join_session', { p_session: s.id });
  const t1 = await as(students[0])('create_team', { p_session: s.id, p_name: 'Nice Guys' });
  await as(students[1])('join_team', { p_team: t1.team_id });
  await T('instructor_control', { p_session: s.id, p_action: 'start' });
  await drain();
  await as(students[0])('consume_translation', { p_session: s.id });
  await fails(as(students[0])('save_strategy', { p_session: s.id, p_description: 'tit for tat', p_code: 'function strategy(){return "C"}', p_explanation: '1. C', p_submit: true }), /name/);
  await as(students[0])('save_strategy', { p_session: s.id, p_description: 'tit for tat', p_code: 'function strategy(){return "C"}', p_explanation: '1. C', p_submit: true, p_name: 'Forgiving Fox' });
  const g = await as(students[1])('get_state', { p_session: s.id });
  assert.equal(g.strategy.submitted, true);
  assert.equal(g.strategy.submitted_name, 'Forgiving Fox');
  assert.equal(g.strategy.translations_used, 1);
  const st = await T('instructor_state', { p_session: s.id });
  const ranking = st.teams.map((t, i) => ({ team_id: t.id, name: t.name, total: 100 - i, rank: i + 1 }));
  await T('instructor_save_tournament', { p_session: s.id, p_results: { ranking, matches: [] } });
  const g2 = await as(students[0])('get_state', { p_session: s.id });
  assert.equal(g2.session.status, 'finished');
  assert.equal(g2.outputs.tournament.ranking.length, st.teams.length);
});

test('grading export has one row per student per round with student IDs', async () => {
  const T = as('siavash.radpour@stockton.edu');
  const home = await T('instructor_home');
  const comp = home.classes[0].sessions.find((x) => x.game_type === 'competitive' && x.status === 'finished' && x.players === 30);
  const ex = await T('export_session', { p_session: comp.id });
  assert.equal(ex.rows.length, 90);
  assert.ok(ex.rows.every((r) => r.student_id && r.email.endsWith('@go.stockton.edu')));
  assert.equal(ex.students.length, 30);
});

test('demo translator allowance: signed-in users only, 15 per day', async () => {
  const e = students[5];
  for (let i = 1; i <= 15; i++) assert.equal((await as(e)('consume_demo_translation')).used, i);
  await fails(as(e)('consume_demo_translation'), /15 demo translations/);
  assert.equal((await as(students[6])('consume_demo_translation')).used, 1, 'each person has their own allowance');
  await fails(rpc('consume_demo_translation', {}, null), /sign in/i);
});

test('engine functions are not callable by students', async () => {
  const fns = ['engine_load', 'engine_apply', 'tick', 'engine_get_config'];
  for (const fn of fns) {
    const ok = await sql(`select has_function_privilege('authenticated', p.oid, 'execute') from pg_proc p where proname = '${fn}'`);
    assert.equal(ok, 'f', fn);
  }
  const st = await sql(`select has_function_privilege('authenticated', 'public.get_state(uuid)', 'execute')`);
  assert.equal(st, 't');
});

test('admin batch: classes listed per person; change access or delete many at once, never admins or yourself', async () => {
  const A = as('siavash.radpour@stockton.edu');
  const batch = ['zz-b1@go.stockton.edu', 'zz-b2@go.stockton.edu', 'zz-b3@go.stockton.edu'];
  for (const e of batch) { await login(e, e.slice(0, 5)); await as(e)('join_class', { p_code: code }); }
  const list = await A('admin_list_users', { p_search: null });
  const b1 = list.find((u) => u.email === batch[0]);
  assert.deepEqual(b1.class_list.map((c) => c.name), ['ECON 1200']);
  assert.deepEqual(b1.teaches, []);
  const me = list.find((u) => u.email === 'siavash.radpour@stockton.edu');
  assert.ok(me.teaches.some((c) => c.name === 'ECON 1200'));
  assert.ok(!me.class_list.some((c) => c.name === 'ECON 1200'), 'the class you teach is not listed as one you are in');
  const ids = batch.map((e) => list.find((u) => u.email === e).id);
  const meId = users['siavash.radpour@stockton.edu'];
  await fails(as(students[0])('admin_set_instructors', { p_users: ids, p_status: 'approved' }), /Admins only/);
  await fails(as(students[0])('admin_delete_users', { p_users: ids }), /Admins only/);
  assert.equal(await A('admin_set_instructors', { p_users: [...ids, meId], p_status: 'approved' }), 3, 'yourself (an admin) skipped');
  assert.equal(await A('admin_set_instructors', { p_users: ids, p_status: 'approved' }), 0, 'already instructors');
  assert.equal(await A('admin_set_instructors', { p_users: ids.slice(0, 2), p_status: 'none' }), 2);
  await fails(A('admin_set_instructors', { p_users: ids, p_status: 'admin' }), /Bad status/);
  assert.equal(await A('admin_delete_users', { p_users: [...ids, meId] }), 3, 'yourself skipped');
  assert.equal(await sql(`select count(*) from auth.users where email like 'zz-b_@go.stockton.edu'`), '0');
  assert.equal(await sql(`select is_admin from public.profiles where id = '${meId}'`), 't');
  assert.equal(await A('admin_delete_users', { p_users: [] }), 0);
});

test('admin can list and delete users and classes; others cannot', async () => {
  const A = as('siavash.radpour@stockton.edu');
  await login('zz-junk@go.stockton.edu', 'Junk Account');
  await as('zz-junk@go.stockton.edu')('join_class', { p_code: code });
  const found = await A('admin_list_users', { p_search: 'junk' });
  assert.equal(found.length, 1);
  assert.equal(found[0].classes, 1);
  await fails(as(students[0])('admin_list_users', { p_search: '' }), /Admins only/);
  await fails(as(students[0])('admin_delete_user', { p_user: found[0].id }), /Admins only/);
  await fails(A('admin_delete_user', { p_user: users['siavash.radpour@stockton.edu'] }), /own account/);
  await A('admin_delete_user', { p_user: found[0].id });
  assert.equal((await A('admin_list_users', { p_search: 'junk' })).length, 0);
  assert.equal(await sql(`select count(*) from auth.users where email = 'zz-junk@go.stockton.edu'`), '0');
  // classes
  await login('colleague@stockton.edu', 'A Colleague');
  const cc = await as('colleague@stockton.edu')('create_class', { p_name: 'Colleague Class', p_domains: [] });
  const all = await A('admin_list_classes');
  assert.ok(all.some((c) => c.name === 'Colleague Class' && c.instructor === 'A Colleague'));
  await fails(as('colleague@stockton.edu')('admin_delete_class', { p_class: cc.id }), /Admins only/);
  await A('admin_delete_class', { p_class: cc.id });
  assert.ok(!(await A('admin_list_classes')).some((c) => c.id === cc.id));
});
