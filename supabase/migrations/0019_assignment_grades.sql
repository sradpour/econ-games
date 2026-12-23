-- Assignment mode, part 3: tournament due dates, each student's status, grades, the instructor's progress view and resets.

-- ---------------------------------------------------------------------------
-- Tournament: submissions stop at the due date, but the tournament itself waits for the instructor.

create or replace function private.require_writing_open(p_session uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions;
begin
  perform private.me();
  select * into s from public.sessions where id = p_session;
  if s.game_type = 'pd_tournament' and s.status = 'running' and not private.open_for(s, auth.uid()) then
    raise exception 'The due date has passed. Strategy submissions are closed.';
  end if;
end $$;

alter function public.save_strategy(uuid, text, text, text, boolean, text) set schema private;
alter function private.save_strategy(uuid, text, text, text, boolean, text) rename to save_strategy_open;
create or replace function public.save_strategy(p_session uuid, p_description text, p_code text, p_explanation text, p_submit boolean, p_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_writing_open(p_session);
  return private.save_strategy_open(p_session, p_description, p_code, p_explanation, p_submit, p_name);
end $$;

alter function public.consume_translation(uuid) set schema private;
alter function private.consume_translation(uuid) rename to consume_translation_open;
create or replace function public.consume_translation(p_session uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_writing_open(p_session);
  return private.consume_translation_open(p_session);
end $$;

-- Reopening after the due date clears it, or students still could not submit.
create or replace function public.instructor_reopen_tournament(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  if s.game_type <> 'pd_tournament' then raise exception 'Not a strategy tournament.'; end if;
  update public.sessions set status = 'running', finished_at = null, stage = 'writing', version = version + 1,
    closes_at = case when closes_at <= now() then null else closes_at end where id = p_session;
end $$;

create or replace function private.ready_to_run(p_session public.sessions) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_session.game_type = 'pd_tournament' and p_session.status = 'running' and coalesce(private.last_due(p_session) <= now(), false)
$$;

-- ---------------------------------------------------------------------------
-- One student on one assignment: status, score out of 100, raw result. Used by every screen and download.
--   status: not_started | in_progress | submitted | incomplete (time ran out before finishing)
--   score:  null = never started, 0 = started but earned nothing

create or replace function private.assignment_row(p_session public.sessions, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_open boolean := private.open_for(p_session, p_user);
  v_team uuid := (select team_id from public.session_players where session_id = p_session.id and user_id = p_user);
  v_status text := 'not_started';
  v_score numeric; v_raw numeric; v_bonus numeric; v_round int; v_used int := 0; v_last timestamptz;
  a public.solo_attempts; x public.strategies; r public.results; n int; v_rank int; v_draft timestamptz; v_sub jsonb;
begin
  if private.solo_game(p_session) then
    select count(*), max(last_activity_at) into v_used, v_last from public.solo_attempts
     where session_id = p_session.id and user_id = p_user and status <> 'reset';
    -- The best finished attempt counts; with none, the unfinished one as it stands.
    select * into a from public.solo_attempts where session_id = p_session.id and user_id = p_user and status <> 'reset'
     order by (status = 'submitted') desc, score desc, attempt_no limit 1;
    if a.id is not null then
      v_status := case when a.status = 'submitted' then 'submitted' when v_open then 'in_progress' else 'incomplete' end;
      v_score := a.score; v_raw := a.profit;
      v_round := (select round_no from public.solo_attempts where session_id = p_session.id and user_id = p_user and status = 'active');
    end if;
  elsif p_session.game_type = 'costs' then
    select payload into v_sub from public.decisions where session_id = p_session.id and team_id = v_team and stage = 'submitted';
    select max(submitted_at) into v_draft from public.decisions where session_id = p_session.id and team_id = v_team;
    select * into r from public.results where session_id = p_session.id and team_id = v_team;
    v_used := coalesce((v_sub->>'attempt')::int, 0); v_last := v_draft; v_score := r.earnings;
    v_status := case when v_sub is not null then 'submitted' when v_draft is null then 'not_started' when v_open then 'in_progress' else 'incomplete' end;
    if v_draft is not null and v_score is null and v_sub is null and not v_open then v_score := 0; end if;
  elsif p_session.game_type = 'pd_tournament' then
    select * into x from public.strategies where session_id = p_session.id and team_id = v_team;
    select * into r from public.results where session_id = p_session.id and team_id = v_team;
    v_last := x.updated_at; v_raw := r.earnings;
    if x.team_id is not null then
      v_status := case when x.submitted then 'submitted' when v_open then 'in_progress' else 'incomplete' end;
      v_score := case when x.submitted and nullif(r.payload->>'disqualified', '') is null then 100 else 0 end;
    end if;
    if r.team_id is not null and v_score = 100 and coalesce((p_session.config->>'rank_bonus')::numeric, 0) > 0 then
      select count(*), 1 + count(*) filter (where o.earnings > r.earnings) into n, v_rank from public.results o where o.session_id = p_session.id;
      v_bonus := round((p_session.config->>'rank_bonus')::numeric * case when n > 1 then (n - v_rank)::numeric / (n - 1) else 1 end, 1);
    end if;
  end if;
  return jsonb_build_object('status', v_status, 'score', v_score, 'raw', v_raw, 'bonus', v_bonus, 'round', v_round, 'attempts', v_used,
    'limit', private.attempt_limit(p_session, p_user), 'last_activity', v_last, 'due_at', private.due_for(p_session, p_user), 'open', v_open,
    'extension', (select jsonb_build_object('due_at', e.due_at, 'extra_attempts', e.extra_attempts)
                  from public.extensions e where e.session_id = p_session.id and e.user_id = p_user));
end $$;

-- Does this game's grade come from assignment_row (score %), rather than from adding up earnings?
create or replace function private.graded_as_assignment(p_session public.sessions) returns boolean
language sql stable set search_path = '' as $$
  select private.solo_game(p_session) or (p_session.game_type = 'pd_tournament' and p_session.config->>'grade_by' = 'completion')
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
        (select jsonb_build_object('status', m->'status', 'round', m->'round', 'score', case when m->>'status' in ('submitted', 'incomplete') and s.game_type <> 'pd_tournament' then m->'score' end)
         from private.assignment_row(s, auth.uid()) m) end)
      order by s.created_at desc)
    from public.sessions s where s.class_id = p_class), '[]');
end $$;

create or replace function public.instructor_home() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles;
begin
  v := private.require_instructor();
  return jsonb_build_object(
    'default_student_domains', private.cfg('default_student_domains'),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'join_code', c.join_code, 'allowed_domains', c.allowed_domains,
        'archived', c.archived, 'created_at', c.created_at,
        'instructor', case when c.instructor_id <> v.id then (select coalesce(full_name, email) from public.profiles where id = c.instructor_id) end,
        'members', (select count(*) from public.class_members m where m.class_id = c.id),
        'sessions', coalesce((select jsonb_agg(jsonb_build_object(
            'id', s.id, 'title', s.title, 'game_type', s.game_type, 'status', s.status, 'created_at', s.created_at,
            'closes_at', s.closes_at, 'self_paced', private.self_paced(s), 'ready_to_run', private.ready_to_run(s),
            'players', (select count(*) from public.session_players sp where sp.session_id = s.id))
            order by s.created_at desc) from public.sessions s where s.class_id = c.id), '[]'))
        order by c.archived, c.created_at desc)
      from public.classes c where c.instructor_id = v.id), '[]')
  );
end $$;

-- ---------------------------------------------------------------------------
-- Instructor: progress of the whole class, one student's rounds, resets

create or replace function public.instructor_progress(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  return jsonb_build_object('server_now', now(), 'closes_at', s.closes_at, 'last_due', private.last_due(s), 'ready_to_run', private.ready_to_run(s),
    'rows', coalesce((select jsonb_agg(private.assignment_row(s, p.id) || jsonb_build_object('user_id', p.id, 'name', coalesce(p.full_name, p.email),
        'email', p.email, 'student_id', p.student_id,
        'resets', (select count(*) from public.solo_attempts a where a.session_id = s.id and a.user_id = p.id and a.status = 'reset'))
        order by p.full_name, p.email)
      from public.profiles p where p.id <> s.instructor_id and (
        exists (select 1 from public.class_members m where m.class_id = s.class_id and m.user_id = p.id)
        or exists (select 1 from public.session_players sp where sp.session_id = s.id and sp.user_id = p.id))), '[]'));
end $$;

-- Every attempt with its rounds, reset ones included: for one student, or for the whole class (downloads).
create or replace function public.instructor_attempts(p_session uuid, p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_owner(p_session);
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'user_id', a.user_id, 'name', coalesce(p.full_name, p.email), 'email', p.email,
      'student_id', p.student_id, 'attempt_no', a.attempt_no, 'status', a.status, 'score', a.score, 'profit', a.profit, 'played', a.played,
      'started_at', a.started_at, 'submitted_at', a.submitted_at, 'reset_at', a.reset_at,
      'reset_by', (select coalesce(full_name, email) from public.profiles where id = a.reset_by),
      'rounds', coalesce((select jsonb_agg(jsonb_build_object('round_no', r.round_no, 'info', r.info, 'decision', r.decision, 'result', r.result,
          'review', r.review, 'decided_at', r.decided_at) order by r.round_no) from public.solo_rounds r where r.attempt_id = a.id), '[]'))
      order by p.full_name, a.attempt_no)
    from public.solo_attempts a join public.profiles p on p.id = a.user_id
    where a.session_id = p_session and (p_user is null or a.user_id = p_user)), '[]');
end $$;

-- A reset attempt no longer counts, but stays on record with who reset it and when.
create or replace function public.instructor_reset_attempt(p_attempt uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.solo_attempts;
begin
  select * into a from public.solo_attempts where id = p_attempt;
  if a.id is null then raise exception 'Attempt not found.'; end if;
  perform private.require_owner(a.session_id);
  update public.solo_attempts set status = 'reset', reset_at = now(), reset_by = auth.uid() where id = p_attempt and status <> 'reset';
  update public.sessions set version = version + 1 where id = a.session_id;
end $$;

-- ---------------------------------------------------------------------------
-- Class gradebook: assignments get their own scores (0–100); everything else is exported as before.

alter function public.export_class(uuid) set schema private;
alter function private.export_class(uuid) rename to export_class_live;
create or replace function public.export_class(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare ex jsonb;
begin
  ex := private.export_class_live(p_class); -- checks who is asking
  return ex || jsonb_build_object('assignments', coalesce((
    select jsonb_object_agg(s.id::text, jsonb_build_object('bonus', coalesce((s.config->>'rank_bonus')::numeric, 0) > 0, 'scores',
      coalesce((select jsonb_object_agg(st->>'user_id', private.assignment_row(s, (st->>'user_id')::uuid) - 'extension')
                from jsonb_array_elements(ex->'students') st), '{}')))
    from public.sessions s where s.class_id = p_class and s.status <> 'lobby' and private.graded_as_assignment(s)), '{}'));
end $$;

revoke execute on all functions in schema private from public;
do $$
declare f text;
begin
  foreach f in array array['public.save_strategy(uuid, text, text, text, boolean, text)', 'public.consume_translation(uuid)',
      'public.instructor_progress(uuid)', 'public.instructor_attempts(uuid, uuid)', 'public.instructor_reset_attempt(uuid)', 'public.export_class(uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
