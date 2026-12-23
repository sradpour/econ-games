// One gradebook file for a whole class: a row per student, a column per game.

const UNIT = {
  competitive: 'profit $', monopolistic: 'profit $', oligopoly: 'profit $', monopoly: 'profit $',
  pd_live: 'avg points per round', pd_tournament: 'points', public_goods: 'earnings $', ultimatum: 'points',
  commons: 'earnings $', costs: 'score %',
};

const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const r2 = (v) => Math.round(Number(v) * 100) / 100;
/** An assignment score for a spreadsheet: blank = never started, 0 = started but earned nothing. */
export const scoreCell = (row) => (row?.score === null || row?.score === undefined ? '' : r2(row.score));

/**
 * Turns export_class output into { columns, rows } for downloadCsv.
 * Live games: the student's total, or the average per round for the repeated prisoner's dilemma (that game ranks by average).
 *   Blank = never joined that game; 0 = joined but earned nothing.
 * Assignments: the score out of 100 worked out by the database (ex.assignments), never a sum of earnings.
 *   Blank = never started; 0 = started but earned nothing. Costs assignments already store their score as earnings.
 * Written questions: the instructor's points in their own column (ex.reflections); blank = no points given yet.
 */
export function classGradebook(ex) {
  const games = ex.games || [];
  const assignments = ex.assignments || {}, reflections = ex.reflections || {};
  const used = new Set();
  const colOf = {}, bonusCol = {}, reflCol = {};
  const unique = (name) => { let col = name; for (let k = 2; used.has(col); k++) col = `${name} #${k}`; used.add(col); return col; };
  for (const g of games) {
    const when = shortDate(g.created_at), open = g.status === 'finished' ? '' : ' [still open]';
    colOf[g.id] = unique(`${g.title} (${when}, ${assignments[g.id] ? 'score %' : UNIT[g.game_type] || 'score'})${open}`);
    if (assignments[g.id]?.bonus) bonusCol[g.id] = unique(`${g.title} (${when}, rank bonus points)${open}`);
    if (reflections[g.id]) reflCol[g.id] = unique(`${g.title} (${when}, reflection points)${open}`);
  }
  const byAvg = Object.fromEntries(games.map((g) => [g.id, g.ranked_by === 'average' || g.game_type === 'pd_live']));
  const score = {};
  for (const s of ex.scores || []) {
    if (assignments[s.session_id]) continue;
    (score[s.user_id] ||= {})[s.session_id] = byAvg[s.session_id] ? (s.rounds ? r2(s.total / s.rounds) : 0) : r2(s.total);
  }
  for (const [id, a] of Object.entries(assignments)) {
    for (const [user, row] of Object.entries(a.scores || {})) if (scoreCell(row) !== '') (score[user] ||= {})[id] = scoreCell(row);
  }
  const rows = (ex.students || []).map((st) => {
    const mine = score[st.user_id] || {};
    const row = { student_name: st.name || '', student_id: st.student_id || '', email: st.email, still_in_class: st.in_class ? 'yes' : 'no',
      games_played: Object.keys(mine).length };
    for (const g of games) {
      row[colOf[g.id]] = g.id in mine ? mine[g.id] : '';
      if (bonusCol[g.id]) row[bonusCol[g.id]] = assignments[g.id].scores?.[st.user_id]?.bonus ?? '';
      if (reflCol[g.id]) row[reflCol[g.id]] = reflections[g.id][st.user_id] ?? '';
    }
    return row;
  });
  return { columns: ['student_name', 'student_id', 'email', 'still_in_class', 'games_played',
    ...games.flatMap((g) => [colOf[g.id], bonusCol[g.id], reflCol[g.id]].filter(Boolean))], rows };
}

/** Just what a course site's grade import needs, from instructor_progress rows. */
export const courseSiteRows = (rows) => rows.map((r) => ({ name: r.name, student_id: r.student_id || '', email: r.email, score: scoreCell(r) }));
