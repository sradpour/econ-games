// Plays one student's assignment on the server: start an attempt, or play one round and open the next.
//   user.rpc(fn, args)    calls the database as the signed-in student (who they are, may they play)
//   service.rpc(fn, args) calls it with service rights (load and save the hidden game state)
// The browser only ever sends { action, session_id, attempt_id, round_no, decision }.
import { attemptSeed, startSolo, playSolo, decisionProblem } from './solo.js';

export async function runSolo({ user, service }, body) {
  const session = body?.session_id;
  if (!session) throw new Error('Which assignment?');
  const uid = await user.rpc('solo_access', { p_session: session });
  if (!uid) throw new Error('Please sign in first.');
  const load = () => service.rpc('solo_load', { p_session: session, p_user: uid });
  const g = await load();

  if (body.action === 'start') {
    if (g.active && g.open) return { solo: g.solo }; // already playing (another tab, or a double-click)
    if (!g.solo.can_start) throw new Error(g.open ? 'You have used all your attempts.' : 'The due date has passed, so you can\'t start a new attempt.');
    const seed = attemptSeed(g.game_type, g.config, g.base_seed, uid, g.next_attempt);
    // The practice round comes before the first attempt only.
    const a = startSolo(g.game_type, g.config, seed, { practice: g.config.practice !== false && g.next_attempt === 1 });
    const solo = await service.rpc('solo_start', { p_session: session, p_user: uid,
      p_attempt: { attempt_no: g.next_attempt, round_no: a.round_no, info: a.info, seed, state: a.state } });
    return { solo };
  }

  if (body.action === 'decide') {
    const round = Number(body.round_no);
    if (!g.open) throw new Error('The due date has passed, so this round was not saved.');
    // Not the open round: it was already played (a double-click, a refresh or another tab). Send back where things stand.
    if (!g.active || g.active.id !== body.attempt_id || g.active.round_no !== round) return { played: false, solo: g.solo };
    const problem = decisionProblem(g.game_type, g.config, body.decision, g.active.state.open);
    if (problem) { const e = new Error(problem.message); e.field = problem.field; throw e; }
    const { attempt_id } = body;
    const p = playSolo(g.game_type, g.config, g.active.seed, g.active.state, round, body.decision);
    return service.rpc('solo_save', { p_session: session, p_user: uid, p_attempt: attempt_id, p_round: round, p_play: p });
  }
  throw new Error('Unknown action.');
}
