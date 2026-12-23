-- Assignment mode, part 1: one definition of which games can be assignments, due dates per student
-- (individual extensions), and closing that leaves extended students open.
-- Live games are untouched: everything here applies only when a game's pace is 'self', or to a tournament's due date.

-- The one place in the database that lists these games. site/lib/engine.js has the same lists (a test compares them).
create or replace function private.self_paced_games() returns text[] language sql immutable set search_path = '' as
$$ select array['costs', 'monopoly', 'competitive', 'pd_tournament'] $$;
-- Played round by round in a saved game per student (public.solo_attempts).
create or replace function private.solo_games() returns text[] language sql immutable set search_path = '' as
$$ select array['monopoly', 'competitive'] $$;

create or replace function private.self_paced(p_session public.sessions) returns boolean
language sql immutable set search_path = '' as $$
  select p_session.game_type = any (private.self_paced_games()) and coalesce(p_session.config->>'pace', '') = 'self'
$$;
create or replace function private.solo_game(p_session public.sessions) returns boolean
language sql immutable set search_path = '' as $$
  select p_session.game_type = any (private.solo_games()) and coalesce(p_session.config->>'pace', '') = 'self'
$$;

-- One student's extra time and extra attempts on one assignment.
create table if not exists public.extensions (
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  due_at timestamptz,
  extra_attempts int not null default 0 check (extra_attempts between 0 and 50),
  granted_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index if not exists extensions_user_idx on public.extensions(user_id);
create index if not exists extensions_granted_by_idx on public.extensions(granted_by);
alter table public.extensions enable row level security;
revoke all on public.extensions from anon, authenticated;

-- When this assignment closes for one student (null = no due date), and for the last student.
create or replace function private.due_for(p_session public.sessions, p_user uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when p_session.closes_at is null then null else greatest(p_session.closes_at,
    (select e.due_at from public.extensions e where e.session_id = p_session.id and e.user_id = p_user)) end
$$;
create or replace function private.last_due(p_session public.sessions) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when p_session.closes_at is null then null else greatest(p_session.closes_at,
    (select max(e.due_at) from public.extensions e where e.session_id = p_session.id)) end
$$;
create or replace function private.open_for(p_session public.sessions, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_session.status in ('running', 'paused')
     and coalesce(private.due_for(p_session, p_user) >= now() - interval '2 seconds', true)
$$;
-- Attempts this student may use (null = unlimited).
create or replace function private.attempt_limit(p_session public.sessions, p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case p_session.config->>'attempts' when 'one' then 1
              when 'set' then greatest(1, coalesce(nullif(p_session.config->>'attempts_n', '')::int, 1)) end
    + coalesce((select e.extra_attempts from public.extensions e where e.session_id = p_session.id and e.user_id = p_user), 0)
$$;

create or replace function public.create_session(p_class uuid, p_game_type text, p_title text, p_config jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.profiles; s public.sessions; v_due timestamptz; v_self boolean;
begin
  v := private.require_instructor();
  if not exists (select 1 from public.classes where id = p_class and (instructor_id = v.id or v.is_admin)) then
    raise exception 'Not your class.';
  end if;
  v_self := p_game_type = any (private.self_paced_games()) and coalesce(p_config->>'pace', '') = 'self';
  if v_self then p_config := p_config || jsonb_build_object('team_mode', 'individual', 'round_seconds', 0); end if;
  -- Optional due date: any assignment, or a strategy tournament however it is run.
  if v_self or p_game_type = 'pd_tournament' then v_due := nullif(p_config->>'due_at', '')::timestamptz; end if;
  p_config := p_config - 'due_at';
  insert into public.sessions(class_id, instructor_id, game_type, title, config, closes_at)
  values (p_class, (select instructor_id from public.classes where id = p_class), p_game_type,
          coalesce(nullif(trim(p_title), ''), p_game_type), coalesce(p_config, '{}'), v_due)
  returning * into s;
  insert into private.session_state(session_id) values (s.id);
  -- Assignments open right away: no Start button, students join any time.
  if private.self_paced(s) then perform private.call_engine(s.id, 'start'); end if;
  return jsonb_build_object('id', s.id);
end $$;

create or replace function public.instructor_set_due(p_session uuid, p_due timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  if not (private.self_paced(s) or s.game_type = 'pd_tournament') then
    raise exception 'Only assignment / practice games and strategy tournaments have a due date.';
  end if;
  if s.status = 'finished' then raise exception 'This game is already closed.'; end if;
  update public.sessions set closes_at = p_due, version = version + 1 where id = p_session;
  return jsonb_build_object('ok', true, 'closes_at', p_due);
end $$;

-- Give one student a later due date, extra attempts, or both. No date and no attempts removes the extension.
-- If the assignment has already closed, it opens again for that student only.
create or replace function public.instructor_set_extension(p_session uuid, p_user uuid, p_due timestamptz default null, p_extra int default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  if not (private.self_paced(s) or s.game_type = 'pd_tournament') then raise exception 'Only assignments can have extensions.'; end if;
  if not exists (select 1 from public.class_members where class_id = s.class_id and user_id = p_user) then
    raise exception 'That student is not in this class.';
  end if;
  if coalesce(p_extra, 0) not between 0 and 50 then raise exception 'Extra attempts must be between 0 and 50.'; end if;
  if p_due is null and coalesce(p_extra, 0) = 0 then
    delete from public.extensions where session_id = p_session and user_id = p_user;
    update public.sessions set version = version + 1 where id = p_session;
    return jsonb_build_object('ok', true, 'removed', true);
  end if;
  if p_due is not null and p_due <= now() then raise exception 'Pick a time in the future.'; end if;
  if p_due is not null and s.closes_at is not null and p_due <= s.closes_at then
    raise exception 'An extension must be later than the class due date.';
  end if;
  if s.status = 'finished' then
    if s.game_type = 'pd_tournament' then raise exception 'The tournament has already run. Reopen submissions first.'; end if;
    if p_due is null then raise exception 'This assignment has closed, so the extension needs a new due date.'; end if;
  end if;
  insert into public.extensions(session_id, user_id, due_at, extra_attempts, granted_by)
  values (p_session, p_user, p_due, coalesce(p_extra, 0), auth.uid())
  on conflict (session_id, user_id) do update set due_at = excluded.due_at, extra_attempts = excluded.extra_attempts,
    granted_by = excluded.granted_by, updated_at = now();
  if s.status = 'finished' then
    -- Open again for this student. Everyone else's due date stays in the past; the answer key goes away until the end.
    delete from public.round_public where session_id = p_session;
    delete from public.session_outputs where session_id = p_session and kind = 'final';
    update public.sessions set status = 'running', stage = case when private.solo_game(s) then 'play' else 'decide' end,
      closes_at = least(coalesce(closes_at, finished_at, now()), now()), finished_at = null where id = p_session;
  end if;
  update public.sessions set version = version + 1 where id = p_session;
  return jsonb_build_object('ok', true);
end $$;

-- Close an assignment for good (its last due date has passed).
create or replace function private.close_assignment(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  select * into s from public.sessions where id = p_session;
  if private.solo_game(s) then
    -- Saved games already carry the score they would get if they stopped now, so there is nothing to work out.
    update public.sessions set status = 'finished', stage = null, finished_at = now(), version = version + 1 where id = p_session;
  else
    update private.session_state set advancing_until = now() + interval '20 seconds' where session_id = p_session;
    perform private.call_engine(p_session, 'finish');
  end if;
end $$;

-- Costs worksheets saved but never submitted by students whose own due date has passed: ready to be scored as they stand.
create or replace function private.costs_lapsed(p_session public.sessions) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d.team_id::text, d.payload), '{}')
  from public.decisions d join public.session_players sp on sp.session_id = d.session_id and sp.team_id = d.team_id
  where p_session.game_type = 'costs' and private.self_paced(p_session)
    and d.session_id = p_session.id and d.round_no = p_session.round_no and d.stage = p_session.stage
    and private.due_for(p_session, sp.user_id) < now() - interval '2 seconds'
    and not exists (select 1 from public.decisions x where x.session_id = d.session_id and x.team_id = d.team_id and x.stage = 'submitted')
    and not exists (select 1 from public.results r where r.session_id = d.session_id and r.team_id = d.team_id)
$$;

create or replace function public.tick() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select s.id from public.sessions s where s.status = 'running' and s.stage is not null loop
    if private.maybe_advance(r.id) then n := n + 1; end if;
  end loop;
  -- Assignments past their due date: close them, unless someone still has an extension. (A tournament waits for the
  -- instructor, who has to run it.)
  for r in select s.id, private.last_due(s) <= now() as over, private.costs_lapsed(s) <> '{}' as lapsed
           from public.sessions s join private.session_state st on st.session_id = s.id
           where s.closes_at is not null and s.closes_at <= now() and s.status in ('running', 'paused')
             and private.self_paced(s) and s.game_type <> 'pd_tournament'
             and (st.advancing_until is null or st.advancing_until < now()) loop
    if r.over then
      perform private.close_assignment(r.id); n := n + 1;
    elsif r.lapsed then
      update private.session_state set advancing_until = now() + interval '20 seconds' where session_id = r.id;
      perform private.call_engine(r.id, 'score'); n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- "Close it now" closes an assignment for the class but leaves extensions open; 'finish_all' closes it for everyone.
alter function public.instructor_control(uuid, text, int) set schema private;
alter function private.instructor_control(uuid, text, int) rename to instructor_control_live;
create or replace function public.instructor_control(p_session uuid, p_action text, p_seconds int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  s := private.require_owner(p_session);
  if private.self_paced(s) and s.game_type <> 'pd_tournament' and s.status in ('running', 'paused') then
    if p_action in ('finish', 'finish_all') then
      if p_action = 'finish_all' then update public.extensions set due_at = now() where session_id = p_session and due_at > now(); end if;
      update public.sessions set closes_at = least(coalesce(closes_at, now()), now()), version = version + 1
       where id = p_session returning * into s;
      if private.last_due(s) > now() then return jsonb_build_object('ok', true, 'open_until', private.last_due(s)); end if;
      perform private.close_assignment(p_session);
      return jsonb_build_object('ok', true);
    elsif private.solo_game(s) then
      raise exception 'Students play this assignment on their own, so there is no round to control.';
    end if;
  end if;
  return private.instructor_control_live(p_session, p_action, p_seconds);
end $$;

create or replace function public.engine_load(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions; st private.session_state; v_costs boolean;
begin
  select * into s from public.sessions where id = p_session;
  select * into st from private.session_state where session_id = p_session;
  v_costs := s.game_type = 'costs' and private.self_paced(s);
  return jsonb_build_object(
    'session', to_jsonb(s), 'state', st.state, 'required', to_jsonb(st.required_team_ids),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', coalesce(t.name, 'Removed team')) order by x.ord)
                       from unnest(st.team_ids) with ordinality as x(id, ord) left join public.teams t on t.id = x.id), '[]'),
    'decisions', coalesce((select jsonb_object_agg(d.team_id::text, d.payload) from public.decisions d
                           where d.session_id = s.id and d.round_no = s.round_no and d.stage = s.stage), '{}'),
    -- Costs assignment: submitted attempts, their scores so far, and unsubmitted work whose time is up
    'submitted', case when v_costs then coalesce((select jsonb_object_agg(d.team_id::text, d.payload) from public.decisions d
                           where d.session_id = s.id and d.round_no = s.round_no and d.stage = 'submitted'), '{}') end,
    'scored', case when v_costs then coalesce((select jsonb_object_agg(r.team_id::text, r.payload) from public.results r
                           where r.session_id = s.id and r.round_no = s.round_no), '{}') end,
    'lapsed', case when v_costs then private.costs_lapsed(s) end
  );
end $$;

create or replace function public.join_session(p_session uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.profiles;
  s public.sessions;
  t uuid;
  v_writing boolean;
begin
  v := private.me();
  select * into s from public.sessions where id = p_session;
  if s.id is null or not public.can_see_session(p_session) then raise exception 'Game not found.'; end if;
  if exists (select 1 from public.session_players where session_id = p_session and user_id = v.id) then
    return jsonb_build_object('ok', true);
  end if;
  if v.full_name is null then raise exception 'Please finish your profile first.'; end if;
  if s.status = 'finished' then raise exception 'This game has finished.'; end if;
  -- A tournament takes new players for as long as strategies are being written.
  v_writing := s.game_type = 'pd_tournament' and s.status = 'running' and s.stage = 'writing';
  if s.status <> 'lobby' and private.team_mode(s) = 'individual' and not private.self_paced(s) and not v_writing then
    raise exception 'This game has already started. Ask your instructor to let you into the next one.';
  end if;
  if (private.self_paced(s) or v_writing) and s.status <> 'lobby' and not private.open_for(s, v.id) then
    raise exception 'The due date has passed.';
  end if;
  insert into public.session_players(session_id, user_id) values (p_session, v.id);
  if private.team_mode(s) = 'individual' then
    insert into public.teams(session_id, name, created_by, is_solo)
    values (p_session, private.unique_team_name(p_session, v.full_name), v.id, true)
    returning id into t;
    update public.session_players set team_id = t, team_joined_at = now() where session_id = p_session and user_id = v.id;
    if s.status in ('running', 'paused') and not private.solo_game(s) and (private.self_paced(s) or v_writing) then
      update private.session_state set team_ids = array_append(team_ids, t),
        required_team_ids = case when s.game_type = 'costs' then array_append(required_team_ids, t) else required_team_ids end
       where session_id = p_session;
    end if;
  end if;
  perform private.notify_saved(p_session, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.submit_decision(p_session uuid, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.sessions;
  st private.session_state;
  sp public.session_players;
  cap uuid;
  existing public.decisions;
  backup boolean;
begin
  perform private.me();
  -- A shared lock: saves run side by side, and the round can't end in the middle of one.
  select * into s from public.sessions where id = p_session for share;
  select * into st from private.session_state where session_id = p_session;
  select * into sp from public.session_players where session_id = p_session and user_id = auth.uid();
  if sp.user_id is null then raise exception 'Join the game first.'; end if;
  if sp.team_id is null then raise exception 'Join a team first.'; end if;
  if not sp.passed_check then raise exception 'Please complete the quick check first.'; end if;
  if s.status <> 'running' or s.stage is null or s.game_type = 'pd_tournament' or private.solo_game(s) then
    raise exception 'Decisions are closed right now.';
  end if;
  if s.stage_ends_at is not null and s.stage_ends_at < now() - interval '2 seconds' then
    raise exception 'Time is up for this round.';
  end if;
  if not private.open_for(s, auth.uid()) then
    raise exception 'The due date has passed, so this assignment no longer accepts changes.';
  end if;
  if not (sp.team_id = any (st.required_team_ids)) then raise exception 'You have nothing to decide in this stage.'; end if;
  if jsonb_typeof(p_payload) <> 'object' then raise exception 'Invalid decision.'; end if;
  if s.game_type = 'costs' and length(p_payload::text) > 20000 then raise exception 'That worksheet is too large to save.'; end if;

  select * into existing from public.decisions
   where session_id = p_session and round_no = s.round_no and stage = s.stage and team_id = sp.team_id;
  cap := private.captain_of(sp.team_id, s.round_no);
  backup := s.stage_ends_at is not null and s.stage_ends_at - now() < interval '30 seconds' and existing.team_id is null;
  -- In the costs game the whole team shares one worksheet, so anyone on the team can save it.
  if s.game_type <> 'costs' and cap is distinct from auth.uid() and not backup then
    raise exception 'Only this round''s captain can submit (others can step in during the last 30 seconds).';
  end if;

  insert into public.decisions(session_id, round_no, stage, team_id, payload, submitted_by)
  values (p_session, s.round_no, s.stage, sp.team_id, p_payload, auth.uid())
  on conflict (session_id, round_no, stage, team_id)
  do update set payload = excluded.payload, submitted_by = excluded.submitted_by, submitted_at = now();

  -- Tell the team (who share the decision) and the instructor; other students just update their counter.
  perform private.notify_saved(p_session, sp.team_id);
  perform private.maybe_advance(p_session);
  return jsonb_build_object('ok', true, 'round_no', s.round_no, 'stage', s.stage);
end $$;

create or replace function public.costs_submit(p_session uuid, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.sessions;
  st private.session_state;
  sp public.session_players;
  prev int;
  v_limit int;
begin
  perform private.me();
  select * into s from public.sessions where id = p_session for share;
  if s.id is null or s.game_type <> 'costs' or not private.self_paced(s) then raise exception 'This game is not self-paced.'; end if;
  if s.status <> 'running' then raise exception 'This assignment is closed.'; end if;
  if not private.open_for(s, auth.uid()) then raise exception 'The due date has passed.'; end if;
  select * into st from private.session_state where session_id = p_session;
  -- Lock this student's own row so a double-click can't count as two first attempts.
  select * into sp from public.session_players where session_id = p_session and user_id = auth.uid() for update;
  if sp.team_id is null then raise exception 'Join the game first.'; end if;
  if not sp.passed_check then raise exception 'Please complete the quick check first.'; end if;
  if jsonb_typeof(p_payload) <> 'object' or length(p_payload::text) > 20000 then raise exception 'Invalid worksheet.'; end if;
  if not (sp.team_id = any (st.required_team_ids)) then
    update private.session_state set team_ids = array_append(team_ids, sp.team_id), required_team_ids = array_append(required_team_ids, sp.team_id)
     where session_id = p_session and not (sp.team_id = any (team_ids));
  end if;
  select (payload->>'attempt')::int into prev from public.decisions
   where session_id = p_session and round_no = s.round_no and stage = 'submitted' and team_id = sp.team_id;
  v_limit := private.attempt_limit(s, auth.uid());
  if coalesce(prev, 0) >= v_limit then
    if v_limit = 1 then raise exception 'You have already submitted this assignment.'; end if;
    raise exception 'You have used all % submissions.', v_limit;
  end if;
  insert into public.decisions(session_id, round_no, stage, team_id, payload, submitted_by)
  values (p_session, s.round_no, s.stage, sp.team_id, p_payload, auth.uid())
  on conflict (session_id, round_no, stage, team_id)
  do update set payload = excluded.payload, submitted_by = excluded.submitted_by, submitted_at = now();
  insert into public.decisions(session_id, round_no, stage, team_id, payload, submitted_by)
  values (p_session, s.round_no, 'submitted', sp.team_id,
          p_payload || jsonb_build_object('attempt', coalesce(prev, 0) + 1, 'submitted_at', now()), auth.uid())
  on conflict (session_id, round_no, stage, team_id)
  do update set payload = excluded.payload, submitted_by = excluded.submitted_by, submitted_at = now();
  perform private.notify_saved(p_session, sp.team_id);
  perform private.call_engine(p_session, 'score');
  return jsonb_build_object('ok', true, 'attempt', coalesce(prev, 0) + 1);
end $$;

revoke execute on all functions in schema private from public;
do $$
declare f text;
begin
  foreach f in array array['public.instructor_set_extension(uuid, uuid, timestamptz, int)', 'public.instructor_control(uuid, text, int)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
