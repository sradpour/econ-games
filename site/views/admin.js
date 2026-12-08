import { html, store, setState, setUi, on, toast, confirmed, plural } from '../lib/dom.js';
import { rpc } from '../lib/api.js';

export async function enterAdmin() {
  if (!store.me?.is_admin) return;
  const [admin, users, classes] = await Promise.all([
    rpc('admin_overview'), rpc('admin_list_users', { p_search: null }), rpc('admin_list_classes'),
  ]);
  setState({ admin, adminUsers: users, adminClasses: classes });
}

export function renderAdmin() {
  if (!store.me.is_admin) return html`<main class="page narrow"><h1>Admin</h1><p>Admins only.</p></main>`;
  const a = store.admin;
  if (!a) return html`<main class="page"><p class="muted">Loading…</p></main>`;
  const pending = a.instructors.filter((i) => i.status === 'pending');
  const others = a.instructors.filter((i) => i.is_admin || i.status === 'approved');
  const declined = a.instructors.filter((i) => !i.is_admin && i.status === 'rejected');
  return html`<main class="page teach">
    <h1>Admin</h1>
    <p class="muted">${a.counts.users} users · ${a.counts.classes} classes · ${a.counts.sessions} games</p>
    <section class="card"><h2>Instructor requests</h2>
      ${pending.length === 0 ? html`<p class="muted">No requests waiting.</p>` : html`<ul class="req-list">${pending.map((i) => html`<li data-key="${i.id}">
        <span><strong>${i.name || '–'}</strong> ${i.email}</span>
        <span class="row"><button class="primary" data-action="set-instructor" data-id="${i.id}" data-status="approved">Approve</button>
        <button data-action="set-instructor" data-id="${i.id}" data-status="rejected">Decline</button></span></li>`)}</ul>`}
    </section>
    <section class="card"><h2>Instructors</h2>
      <form class="inline" data-action="admin-add-instructor">
        <input name="email" type="email" required placeholder="teacher@school.edu" aria-label="Instructor email" autocomplete="off">
        <button type="submit" class="primary">Add instructor</button>
      </form>
      <p class="small muted">They get instructor access with no request needed. If they have not signed in yet, they get it the first time they sign in with Google using this address.</p>
      ${(a.invites || []).length ? html`<h3 class="small">Added, not signed in yet</h3><ul class="req-list">${a.invites.map((i) => html`<li data-key="${i.email}">
        <span>${i.email} <span class="small muted">added ${when(i.added_at)}</span></span>
        <span><button class="link danger" data-action="admin-remove-invite" data-email="${i.email}">Remove</button></span></li>`)}</ul>` : ''}
      <ul class="req-list">${others.map((i) => html`<li data-key="${i.id}"><span><strong>${i.name || '–'}</strong> ${i.email}${i.is_admin ? ' (admin)' : ''}</span>
        <span>${i.is_admin ? '' : i.status === 'approved' ? html`<button class="link danger" data-action="set-instructor" data-id="${i.id}" data-status="none">Remove access</button>`
          : ''}</span></li>`)}</ul>
      ${declined.length ? html`<details class="small"><summary>Declined requests (${declined.length})</summary>
        <p class="muted">These people asked for instructor access and you declined. They use the site as students. If one asks again, the request shows up above.</p>
        <ul class="req-list">${declined.map((i) => html`<li data-key="${i.id}"><span><strong>${i.name || '–'}</strong> ${i.email}</span>
          <span><button class="link" data-action="set-instructor" data-id="${i.id}" data-status="approved">Approve after all</button></span></li>`)}</ul></details>` : ''}
    </section>
    ${usersSection()}
    ${classesSection()}
    <section class="card"><h2>Settings</h2>
      <form class="stack" data-action="admin-config" data-key="instructor_auto_domains">
        <label>Instructor domains (approved automatically)<input name="value" value="${a.instructor_auto_domains || ''}"><span class="help">Teachers with these email domains get instructor access as soon as they ask. Others wait for you.</span></label>
        <button type="submit">Save</button></form>
      <form class="stack" data-action="admin-config" data-key="default_student_domains">
        <label>Default student domains for new classes<input name="value" value="${a.default_student_domains || ''}"></label>
        <button type="submit">Save</button></form>
      <form class="stack" data-action="admin-config" data-key="gemini_api_key">
        <label>Gemini API key (strategy translator) <input name="value" type="password" autocomplete="off" placeholder="${a.gemini_key_set ? 'A key is saved. Paste a new one to replace it.' : 'Paste your free key from Google AI Studio'}">
        <span class="help">Stored on the server only; students never see it. ${a.gemini_key_set ? 'Status: saved.' : 'Status: not set, so the translator is off.'}</span></label>
        <button type="submit">Save key</button></form>
      <p class="small muted">Engine: ${a.engine_url ? 'connected' : 'not configured'}</p>
    </section>
  </main>`;
}

const roleOf = (u) => (u.is_admin ? 'Admin' : u.instructor_status === 'approved' ? 'Instructor' : u.instructor_status === 'pending' ? 'Instructor (pending)' : 'Student');
const when = (t) => (t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'never');

// ---------------------------------------------------------------------------
// All users: search, filter by role and class, sort by any column, select for batch actions.

const ROLE_FILTERS = [['all', 'Everyone'], ['student', 'Students'], ['instructor', 'Instructors'], ['pending', 'Instructor requests'], ['admin', 'Admins']];
const roleKey = (u) => (u.is_admin ? 'admin' : u.instructor_status === 'approved' ? 'instructor' : u.instructor_status === 'pending' ? 'pending' : 'student');
const ROLE_ORDER = { admin: 0, instructor: 1, pending: 2, student: 3 };
const COLUMNS = [
  ['name', 'Name'], ['email', 'Email'], ['role', 'Role'], ['student_id', 'Student ID'],
  ['classes', 'Classes'], ['games', 'Games'], ['last_sign_in_at', 'Last sign-in'], ['created_at', 'Joined'],
];
const canSelect = (u) => !u.is_admin && u.id !== store.me.id;
const view = () => ({ q: '', role: 'all', cls: 'all', sort: 'created_at', dir: -1, sel: {}, ...(store.ui.au || {}) });
const classNames = (u) => [...(u.class_list || []), ...(u.teaches || [])].map((c) => c.name);

function shownUsers(all, v) {
  const q = v.q.trim().toLowerCase();
  const rows = all.filter((u) => {
    if (v.role !== 'all' && roleKey(u) !== v.role) return false;
    if (v.cls === 'none' && (u.class_list || []).length + (u.teaches || []).length > 0) return false;
    if (v.cls !== 'all' && v.cls !== 'none' && ![...(u.class_list || []), ...(u.teaches || [])].some((c) => c.id === v.cls)) return false;
    if (!q) return true;
    return [u.name, u.email, u.student_id, ...classNames(u)].some((x) => String(x || '').toLowerCase().includes(q));
  });
  const key = (u) => (v.sort === 'role' ? ROLE_ORDER[roleKey(u)]
    : ['classes', 'games'].includes(v.sort) ? Number(u[v.sort]) || 0
    : ['last_sign_in_at', 'created_at'].includes(v.sort) ? (u[v.sort] ? Date.parse(u[v.sort]) : 0)
    : String(u[v.sort] || '').toLowerCase());
  return rows.sort((a, b) => {
    const x = key(a), y = key(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return c * v.dir || String(a.email).localeCompare(String(b.email));
  });
}

function usersSection() {
  const all = store.adminUsers || [];
  const v = view();
  const shown = shownUsers(all, v);
  const pickable = shown.filter(canSelect);
  const picked = pickable.filter((u) => v.sel[u.id]);
  const allPicked = pickable.length > 0 && picked.length === pickable.length;
  const teaching = picked.filter((u) => (u.teaches || []).length).length;
  const classes = store.adminClasses || [];
  const arrow = (k) => (v.sort === k ? (v.dir > 0 ? ' ▲' : ' ▼') : '');
  return html`<section class="card users-card"><h2>All users (${all.length})</h2>
    <div class="user-tools">
      <input type="search" placeholder="Search name, email, student ID or class" value="${v.q}" data-input="au-q" aria-label="Search users">
      <select data-change="au-role" aria-label="Filter by role">${ROLE_FILTERS.map(([k, l]) => html`<option value="${k}" ${v.role === k ? 'selected' : ''}>${l}</option>`)}</select>
      <select data-change="au-cls" aria-label="Filter by class">
        <option value="all" ${v.cls === 'all' ? 'selected' : ''}>All classes</option>
        ${classes.map((c) => html`<option value="${c.id}" ${v.cls === c.id ? 'selected' : ''}>${c.name}</option>`)}
        <option value="none" ${v.cls === 'none' ? 'selected' : ''}>In no class</option>
      </select>
      <button type="button" class="link" data-action="au-csv">Download this list</button>
    </div>
    <p class="small muted">Showing ${plural(shown.length, 'person', 'people')}${shown.length !== all.length ? ` of ${all.length}` : ''}. Click a column to sort. Tick people to change them together; admins and your own account can't be ticked.</p>
    ${picked.length ? html`<div class="batchbar" role="region" aria-label="Selected people">
      <strong>${plural(picked.length, 'person', 'people')} selected</strong>
      <button data-action="au-batch" data-op="approved">Make instructors</button>
      <button data-action="au-batch" data-op="none">Remove instructor access</button>
      <button class="danger" data-action="au-batch" data-op="delete">Delete accounts</button>
      <button class="link" data-action="au-clear">Clear selection</button>
      ${teaching ? html`<span class="small">${plural(teaching, 'selected person teaches', 'selected people teach')} classes: deleting them deletes those classes too.</span>` : ''}
    </div>` : ''}
    <div class="scroll"><table class="mini users-table"><thead><tr>
      <th class="pick"><input type="checkbox" data-change="au-all" ${allPicked ? 'checked' : ''} ${pickable.length ? '' : 'disabled'} aria-label="Select everyone shown"></th>
      ${COLUMNS.map(([k, l]) => html`<th aria-sort="${v.sort === k ? (v.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="sort" data-action="au-sort" data-key="${k}">${l}${arrow(k)}</button></th>`)}
      <th></th></tr></thead><tbody>
      ${shown.map((u) => html`<tr data-key="${u.id}" class="${v.sel[u.id] && canSelect(u) ? 'picked' : ''}">
        <td class="pick">${canSelect(u) ? html`<input type="checkbox" data-change="au-pick" data-id="${u.id}" ${v.sel[u.id] ? 'checked' : ''} aria-label="Select ${u.name || u.email}">` : ''}</td>
        <td>${u.name || '–'}</td><td>${u.email}</td><td>${roleOf(u)}</td><td>${u.student_id || '–'}</td>
        <td title="${classNames(u).join(', ')}">${classSummary(u)}</td><td>${u.games}</td><td>${when(u.last_sign_in_at)}</td><td>${when(u.created_at)}</td>
        <td>${canSelect(u) ? html`<button class="link danger" data-action="admin-delete-user" data-id="${u.id}" data-name="${u.name || u.email}">Delete</button>` : ''}</td></tr>`)}
    </tbody></table></div>
    <p class="small muted">Deleting an account removes the person and their game history; classes they teach are deleted too.</p></section>`;
}

function classSummary(u) {
  const names = classNames(u);
  if (!names.length) return '–';
  const t = (u.teaches || []).length;
  const first = names.slice(0, 2).join(', ');
  return `${first}${names.length > 2 ? ` +${names.length - 2}` : ''}${t ? ` (teaches ${t})` : ''}`;
}

on('au-q', (el) => setUi('au', { q: el.value }));
on('au-role', (el) => setUi('au', { role: el.value }));
on('au-cls', (el) => setUi('au', { cls: el.value }));
on('au-sort', (el) => {
  const v = view();
  const k = el.dataset.key;
  setUi('au', { sort: k, dir: v.sort === k ? -v.dir : (['games', 'classes', 'last_sign_in_at', 'created_at'].includes(k) ? -1 : 1) });
});
on('au-pick', (el) => setUi('au', (v) => ({ ...view(), ...v, sel: { ...(v?.sel || {}), [el.dataset.id]: el.checked } })));
on('au-all', (el) => {
  const v = view();
  const sel = { ...v.sel };
  for (const u of shownUsers(store.adminUsers || [], v).filter(canSelect)) sel[u.id] = el.checked;
  setUi('au', { sel });
});
on('au-clear', () => setUi('au', { sel: {} }));
on('au-csv', async () => {
  const { downloadCsv } = await import('../lib/csv.js');
  const rows = shownUsers(store.adminUsers || [], view()).map((u) => ({
    name: u.name || '', email: u.email, role: roleOf(u), student_id: u.student_id || '',
    classes: classNames(u).join('; '), games: u.games, last_sign_in: u.last_sign_in_at || '', joined: u.created_at || '',
  }));
  downloadCsv('users.csv', rows, ['name', 'email', 'role', 'student_id', 'classes', 'games', 'last_sign_in', 'joined']);
});
on('au-batch', async (el) => {
  const v = view();
  const picked = shownUsers(store.adminUsers || [], v).filter((u) => canSelect(u) && v.sel[u.id]);
  if (!picked.length) return;
  const ids = picked.map((u) => u.id);
  const who = plural(picked.length, 'person', 'people');
  const op = el.dataset.op;
  if (op === 'delete') {
    if (!confirmed(el, `Delete ${who} and their game history? This cannot be undone.`)) return;
    const n = await rpc('admin_delete_users', { p_users: ids });
    toast(`Deleted ${plural(n, 'account')}`);
  } else {
    if (!confirmed(el, op === 'approved' ? `Make ${who} instructors?` : `Remove instructor access from ${who}?`)) return;
    const n = await rpc('admin_set_instructors', { p_users: ids, p_status: op });
    toast(n ? `Updated ${plural(n, 'person', 'people')}` : 'Nothing to change: they already had that access.');
  }
  setUi('au', { sel: {} });
  await enterAdmin();
});

function classesSection() {
  const classes = store.adminClasses || [];
  return html`<section class="card"><h2>All classes</h2>
    ${classes.length === 0 ? html`<p class="muted">No classes yet.</p>` : html`<div class="scroll"><table class="mini"><thead><tr><th>Class</th><th>Instructor</th><th>Code</th><th>Students</th><th>Games</th><th>Created</th><th></th></tr></thead><tbody>
      ${classes.map((c) => html`<tr data-key="${c.id}"><td>${c.name}${c.archived ? html` <span class="chip">archived</span>` : ''}</td><td>${c.instructor}</td><td>${c.join_code}</td><td>${c.students}</td><td>${c.games}</td><td>${when(c.created_at)}</td>
        <td><button class="link danger" data-action="admin-delete-class" data-id="${c.id}" data-name="${c.name}">Delete</button></td></tr>`)}
    </tbody></table></div>`}
    <p class="small muted">Deleting a class removes its games, results and student enrollments. Student accounts stay.</p></section>`;
}

on('admin-delete-user', async (el) => {
  if (!confirmed(el, `Delete ${el.dataset.name}'s account and game history? This cannot be undone.`)) return;
  await rpc('admin_delete_user', { p_user: el.dataset.id });
  toast(`Deleted ${el.dataset.name}`); await enterAdmin();
});
on('admin-delete-class', async (el) => {
  if (!confirmed(el, `Delete the class "${el.dataset.name}" with all its games and results? This cannot be undone.`)) return;
  await rpc('admin_delete_class', { p_class: el.dataset.id });
  toast(`Deleted ${el.dataset.name}`); await enterAdmin();
});

on('admin-add-instructor', async (form, d) => {
  const r = await rpc('admin_add_instructor', { p_email: d.email });
  form.reset();
  toast(r.status === 'approved' ? `${r.email} is now an instructor` : `${r.email} will be an instructor on first sign-in`);
  await enterAdmin();
});
on('admin-remove-invite', async (el) => {
  await rpc('admin_remove_invite', { p_email: el.dataset.email });
  toast(`Removed ${el.dataset.email}`); await enterAdmin();
});
on('set-instructor', async (el) => {
  await rpc('admin_set_instructor', { p_user: el.dataset.id, p_status: el.dataset.status });
  toast('Updated'); await enterAdmin();
});
on('admin-config', async (form, d) => {
  if (form.dataset.key === 'gemini_api_key' && !d.value) throw new Error('Paste the key first.');
  await rpc('admin_set_config', { p_key: form.dataset.key, p_value: d.value });
  form.reset(); toast('Saved'); await enterAdmin();
});
