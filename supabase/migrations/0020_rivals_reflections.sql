-- Assignments, part 4: oligopoly and monopolistic competition against computer rivals, written questions after an
-- assignment, and the class average once the due date has passed. Live games are untouched.

-- site/lib/engine.js has the same lists (a test compares them).
create or replace function private.self_paced_games() returns text[] language sql immutable set search_path = '' as
$$ select array['costs', 'monopoly', 'competitive', 'oligopoly', 'monopolistic', 'pd_tournament'] $$;
create or replace function private.solo_games() returns text[] language sql immutable set search_path = '' as
$$ select array['monopoly', 'competitive', 'oligopoly', 'monopolistic'] $$;

-- ---------------------------------------------------------------------------
-- Reflection: one to three questions the instructor adds. Drafts save as the student types; submitted answers stay as
-- they are until the student submits again. Points are the instructor's; nothing is graded automatically.

create table if not exists public.reflections (
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  draft jsonb not null default '{}',
  answers jsonb,
  submitted_at timestamptz,
  points numeric check (points between 0 and 1000),
  graded_by uuid references public.profiles(id) on delete set null,
  graded_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index if not exists reflections_user_idx on public.reflections(user_id);
create index if not exists reflections_graded_by_idx on public.reflections(graded_by);
-- No policies and no grants: reachable only through the functions below.
alter table public.reflections enable row level security;
revoke all on public.reflections from anon, authenticated;

-- The questions, as { q1: text, ... }; empty when there are none.
create or replace function private.reflection_questions(p_session public.sessions) returns jsonb
language sql stable set search_path = '' as $$
  select case when private.self_paced(p_session) and p_session.config->>'reflect' = 'true' then
    coalesce((select jsonb_object_agg(k, trim(p_session.config->>('reflection_' || k))) from unnest(array['q1', 'q2', 'q3']) k
              where trim(coalesce(p_session.config->>('reflection_' || k), '')) <> ''), '{}') else '{}'::jsonb end
$$;

-- Has this student finished the game at least once? The questions come after it.
create or replace function private.has_finished(p_session public.sessions, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when private.solo_game(p_session) then exists (select 1 from public.solo_attempts a where a.session_id = p_session.id and a.user_id = p_user and a.status = 'submitted')
    when p_session.game_type = 'costs' then exists (select 1 from public.decisions d join public.session_players sp on sp.session_id = d.session_id and sp.team_id = d.team_id
      where d.session_id = p_session.id and sp.user_id = p_user and d.stage = 'submitted')
    when p_session.game_type = 'pd_tournament' then exists (select 1 from public.strategies x join public.session_players sp on sp.session_id = x.session_id and sp.team_id = x.team_id
      where x.session_id = p_session.id and sp.user_id = p_user and x.submitted)
    else false end
$$;

create or replace function private.my_reflection(p_session public.sessions, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('questions', private.reflection_questions(p_session), 'ready', private.has_finished(p_session, p_user),
    'open', private.open_for(p_session, p_user), 'draft', coalesce(r.draft, '{}'), 'answers', r.answers, 'submitted_at', r.submitted_at)
  from (select 1) x left join public.reflections r on r.session_id = p_session.id and r.user_id = p_user
$$;

create or replace function public.save_reflection(p_session uuid, p_answers jsonb, p_submit boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.profiles; s public.sessions; v_q jsonb; v_clean jsonb; v_min int; k text; n int;
begin
  v := private.me();
  select * into s from public.sessions where id = p_session;
  if s.id is null or not exists (select 1 from public.session_players where session_id = p_session and user_id = v.id) then raise exception 'Join the game first.'; end if;
  v_q := private.reflection_questions(s);
  if v_q = '{}' then raise exception 'This assignment has no questions.'; end if;
  if not private.open_for(s, v.id) then raise exception 'The due date has passed, so answers can no longer be changed.'; end if;
  if not private.has_finished(s, v.id) then raise exception 'Finish the game first. The questions come after it.'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' then raise exception 'Invalid answers.'; end if;
  -- Only this assignment's questions, and only text
  select coalesce(jsonb_object_agg(q.key, coalesce(p_answers->>q.key, '')), '{}') into v_clean from jsonb_each_text(v_q) q;
  if length(v_clean::text) > 20000 then raise exception 'These answers are too long to save.'; end if;
  if p_submit then
    v_min := greatest(1, coalesce(nullif(s.config->>'reflection_min', '')::numeric::int, 0));
    for k in select key from jsonb_each_text(v_q) order by key loop
      n := coalesce(array_length(regexp_split_to_array(nullif(trim(regexp_replace(v_clean->>k, '\s+', ' ', 'g')), ''), ' '), 1), 0);
      if n < v_min then
        raise exception '%', case when n = 0 then 'Answer every question before you submit.' else format('Answer %s has %s words. It needs at least %s.', substr(k, 2), n, v_min) end;
      end if;
    end loop;
  end if;
  insert into public.reflections(session_id, user_id, draft, answers, submitted_at)
  values (p_session, v.id, v_clean, case when p_submit then v_clean end, case when p_submit then now() end)
  on conflict (session_id, user_id) do update set draft = excluded.draft, updated_at = now(),
    answers = coalesce(excluded.answers, public.reflections.answers), submitted_at = coalesce(excluded.submitted_at, public.reflections.submitted_at);
  if p_submit then perform private.notify_saved(p_session, null); end if;
  return private.my_reflection(s, v.id);
end $$;

create or replace function public.instructor_reflections(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_owner(p_session);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'draft', r.draft, 'answers', r.answers, 'submitted_at', r.submitted_at,
      'points', r.points, 'graded_at', r.graded_at)) from public.reflections r where r.session_id = p_session), '[]');
end $$;

-- Points for one student's answers; null clears them.
create or replace function public.instructor_reflection_points(p_session uuid, p_user uuid, p_points numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  if private.reflection_questions(s) = '{}' then raise exception 'This assignment has no questions.'; end if;
  if p_points is not null and p_points not between 0 and 1000 then raise exception 'Points must be between 0 and 1000.'; end if;
  if not exists (select 1 from public.class_members where class_id = s.class_id and user_id = p_user)
     and not exists (select 1 from public.session_players where session_id = p_session and user_id = p_user) then raise exception 'That student is not in this class.'; end if;
  insert into public.reflections(session_id, user_id, points, graded_by, graded_at) values (p_session, p_user, p_points, auth.uid(), now())
  on conflict (session_id, user_id) do update set points = excluded.points, graded_by = excluded.graded_by, graded_at = excluded.graded_at;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- The class average: only once the class due date has passed (and this student is done), and only if 5 or more finished.

create or replace function private.class_average(p_session public.sessions, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_avg numeric; v_n int;
begin
  if not private.self_paced(p_session) or p_session.game_type = 'pd_tournament' or private.open_for(p_session, p_user) then return null; end if;
  if p_session.status <> 'finished' and coalesce(p_session.closes_at > now(), true) then return null; end if;
  select avg((r->>'score')::numeric), count(*) into v_avg, v_n
    from public.session_players sp cross join lateral private.assignment_row(p_session, sp.user_id) r
   where sp.session_id = p_session.id and sp.user_id <> p_session.instructor_id and r->>'status' = 'submitted' and r->>'score' is not null;
  if v_n < 5 then return null; end if;
  return jsonb_build_object('score', round(v_avg, 1), 'students', v_n);
end $$;

create or replace function public.get_state(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions; g jsonb; v_uid uuid := auth.uid();
begin
  g := private.get_state_live(p_session); -- checks who is asking
  select * into s from public.sessions where id = p_session;
  g := jsonb_set(g, '{session}', g->'session' || jsonb_build_object('closes_at', private.due_for(s, v_uid),
    'class_closes_at', s.closes_at, 'self_paced', private.self_paced(s), 'open_for_me', private.open_for(s, v_uid),
    'attempt_limit', private.attempt_limit(s, v_uid),
    'extended', exists (select 1 from public.extensions e where e.session_id = s.id and e.user_id = v_uid)));
  if private.solo_game(s) then g := g || jsonb_build_object('solo', private.solo_state(s, v_uid)); end if;
  if private.self_paced(s) then
    g := g || jsonb_build_object('class_average', private.class_average(s, v_uid));
    if private.reflection_questions(s) <> '{}' then g := g || jsonb_build_object('reflection', private.my_reflection(s, v_uid)); end if;
  end if;
  return g;
end $$;

-- ---------------------------------------------------------------------------
-- Where the answers show up: the student's class page, the instructor's list, and the class gradebook

create or replace function private.reflection_status(p_session public.sessions, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when private.reflection_questions(p_session) = '{}' then '{}'::jsonb else jsonb_build_object(
    'reflection', case when r.submitted_at is not null then 'submitted' when exists (select 1 from jsonb_each_text(coalesce(r.draft, '{}')) d where trim(d.value) <> '') then 'draft' else 'none' end,
    'reflection_points', r.points) end
  from (select 1) x left join public.reflections r on r.session_id = p_session.id and r.user_id = p_user
$$;

create or replace function public.class_sessions(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.me();
  if not exists (select 1 from public.class_members where class_id = p_class and user_id = auth.uid())
     and not exists (select 1 from public.classes where id = p_class and instructor_id = auth.uid()) then
    raise exception 'You are not in this class.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'title', s.title, 'game_type', s.game_type, 'status', s.status, 'created_at', s.created_at,
      'closes_at', private.due_for(s, auth.uid()), 'self_paced', private.self_paced(s), 'open_for_me', private.open_for(s, auth.uid()),
      'joined', exists (select 1 from public.session_players sp where sp.session_id = s.id and sp.user_id = auth.uid()),
      'mine', case when private.self_paced(s) or s.game_type = 'pd_tournament' then
        (select jsonb_build_object('status', m->'status', 'round', m->'round', 'score', case when m->>'status' in ('submitted', 'incomplete') and s.game_type <> 'pd_tournament' then m->'score' end,
           'questions_left', m->>'status' = 'submitted' and private.open_for(s, auth.uid()) and coalesce(private.reflection_status(s, auth.uid())->>'reflection', 'submitted') <> 'submitted')
         from private.assignment_row(s, auth.uid()) m) end)
      order by s.created_at desc)
    from public.sessions s where s.class_id = p_class), '[]');
end $$;

create or replace function public.instructor_progress(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  return jsonb_build_object('server_now', now(), 'closes_at', s.closes_at, 'last_due', private.last_due(s), 'ready_to_run', private.ready_to_run(s),
    'questions', private.reflection_questions(s),
    'rows', coalesce((select jsonb_agg(private.assignment_row(s, p.id) || private.reflection_status(s, p.id) || jsonb_build_object('user_id', p.id, 'name', coalesce(p.full_name, p.email),
        'email', p.email, 'student_id', p.student_id,
        'resets', (select count(*) from public.solo_attempts a where a.session_id = s.id and a.user_id = p.id and a.status = 'reset'))
        order by p.full_name, p.email)
      from public.profiles p where p.id <> s.instructor_id and (
        exists (select 1 from public.class_members m where m.class_id = s.class_id and m.user_id = p.id)
        or exists (select 1 from public.session_players sp where sp.session_id = s.id and sp.user_id = p.id))), '[]'));
end $$;

create or replace function public.export_class(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare ex jsonb;
begin
  ex := private.export_class_live(p_class); -- checks who is asking
  return ex || jsonb_build_object('assignments', coalesce((
    select jsonb_object_agg(s.id::text, jsonb_build_object('bonus', coalesce((s.config->>'rank_bonus')::numeric, 0) > 0, 'scores',
      coalesce((select jsonb_object_agg(st->>'user_id', private.assignment_row(s, (st->>'user_id')::uuid) - 'extension')
                from jsonb_array_elements(ex->'students') st), '{}')))
    from public.sessions s where s.class_id = p_class and s.status <> 'lobby' and private.graded_as_assignment(s)), '{}'),
    'reflections', coalesce((
    select jsonb_object_agg(s.id::text, coalesce((select jsonb_object_agg(r.user_id::text, r.points) from public.reflections r where r.session_id = s.id and r.points is not null), '{}'))
    from public.sessions s where s.class_id = p_class and s.status <> 'lobby' and private.reflection_questions(s) <> '{}'), '{}'));
end $$;

revoke execute on all functions in schema private from public;
do $$
declare f text;
begin
  foreach f in array array['public.save_reflection(uuid, jsonb, boolean)', 'public.instructor_reflections(uuid)', 'public.instructor_reflection_points(uuid, uuid, numeric)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
