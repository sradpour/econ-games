-- Assignment mode, part 2: one saved game per student, played on the server.
-- The assignment edge function plays the rounds; these functions decide who may play, and save each round once.
-- The seed, the engine state and the best answers never leave the server until a student may see the answers.

alter table private.session_state add column if not exists solo_seed bigint;

create table if not exists public.solo_attempts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  attempt_no int not null,
  status text not null default 'active' check (status in ('active', 'submitted', 'reset')),
  round_no int,                       -- the open round (0 = practice); null once finished
  info jsonb,                         -- what the student sees for the open round
  seed bigint not null,               -- replays the attempt if a grade is questioned
  state jsonb not null,
  score numeric not null default 0,   -- the score if the attempt stopped now: rounds not played earn 0
  profit numeric not null default 0,
  played int not null default 0,      -- scored rounds played
  started_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  submitted_at timestamptz,
  reset_at timestamptz,
  reset_by uuid references public.profiles(id) on delete set null,
  unique (session_id, user_id, attempt_no)
);
-- A double-click on Start can't open two attempts.
create unique index if not exists solo_attempts_one_active on public.solo_attempts(session_id, user_id) where status = 'active';
create index if not exists solo_attempts_user_idx on public.solo_attempts(user_id);
create index if not exists solo_attempts_reset_by_idx on public.solo_attempts(reset_by);

create table if not exists public.solo_rounds (
  attempt_id uuid not null references public.solo_attempts(id) on delete cascade,
  round_no int not null,
  info jsonb not null,
  decision jsonb not null,
  result jsonb not null,
  review jsonb not null,              -- best answer and points; only shown once the answers may be revealed
  hint text not null default '',
  decided_at timestamptz not null default now(),
  primary key (attempt_id, round_no)
);
-- No policies and no grants: both tables are reachable only through the functions below.
alter table public.solo_attempts enable row level security;
alter table public.solo_rounds enable row level security;
revoke all on public.solo_attempts, public.solo_rounds from anon, authenticated;

-- Everything one student may see about their own attempts.
create or replace function private.solo_state(p_session public.sessions, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_open boolean := private.open_for(p_session, p_user);
  v_limit int := private.attempt_limit(p_session, p_user);
  v_used int;
  v_active boolean;
  v_reveal boolean;
begin
  select count(*), coalesce(bool_or(status = 'active'), false) into v_used, v_active
    from public.solo_attempts where session_id = p_session.id and user_id = p_user and status <> 'reset';
  -- Best answers: once this student can't use them any more.
  v_reveal := not v_open or (v_used >= v_limit and not v_active);
  return jsonb_build_object(
    'open', v_open, 'limit', v_limit, 'used', v_used, 'reveal', coalesce(v_reveal, false),
    'can_start', v_open and not v_active and coalesce(v_used < v_limit, true),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'attempt_no', a.attempt_no,
        'status', case when a.status = 'active' and not v_open then 'incomplete' else a.status end,
        'round_no', a.round_no, 'info', case when v_open then a.info end,
        'score', case when a.status = 'submitted' or not v_open then a.score end, 'profit', a.profit, 'played', a.played,
        'started_at', a.started_at, 'submitted_at', a.submitted_at,
        'rounds', coalesce((select jsonb_agg(jsonb_build_object('round_no', r.round_no, 'info', r.info, 'result', r.result)
            || case when a.status = 'submitted' or not v_open then jsonb_build_object('hint', r.hint) else '{}' end
            || case when v_reveal then jsonb_build_object('review', r.review) else '{}' end order by r.round_no)
          from public.solo_rounds r where r.attempt_id = a.id), '[]')) order by a.attempt_no)
      from public.solo_attempts a where a.session_id = p_session.id and a.user_id = p_user and a.status <> 'reset'), '[]'));
end $$;

-- Called with the student's own sign-in: may they play this assignment? Returns who they are.
create or replace function public.solo_access(p_session uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles; s public.sessions; sp public.session_players;
begin
  v := private.me();
  select * into s from public.sessions where id = p_session;
  if s.id is null or not public.can_see_session(p_session) then raise exception 'Game not found.'; end if;
  if not private.solo_game(s) then raise exception 'This game is not an assignment.'; end if;
  select * into sp from public.session_players where session_id = p_session and user_id = v.id;
  if sp.user_id is null then raise exception 'Join the game first.'; end if;
  if not sp.passed_check then raise exception 'Please complete the quick check first.'; end if;
  return v.id;
end $$;

-- The rest is for the edge function only (service role).
create or replace function public.solo_load(p_session uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; v_seed bigint;
begin
  select * into s from public.sessions where id = p_session;
  update private.session_state set solo_seed = ('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint
   where session_id = p_session and solo_seed is null;
  select solo_seed into v_seed from private.session_state where session_id = p_session;
  return jsonb_build_object('game_type', s.game_type, 'config', s.config, 'base_seed', v_seed,
    'open', private.open_for(s, p_user), 'solo', private.solo_state(s, p_user),
    'next_attempt', (select coalesce(max(attempt_no), 0) + 1 from public.solo_attempts where session_id = p_session and user_id = p_user),
    'active', (select jsonb_build_object('id', a.id, 'round_no', a.round_no, 'seed', a.seed, 'state', a.state)
               from public.solo_attempts a where a.session_id = p_session and a.user_id = p_user and a.status = 'active'));
end $$;

create or replace function public.solo_start(p_session uuid, p_user uuid, p_attempt jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  select * into s from public.sessions where id = p_session for share;
  perform 1 from public.session_players where session_id = p_session and user_id = p_user for update;
  if not private.open_for(s, p_user) then raise exception 'The due date has passed, so you can''t start a new attempt.'; end if;
  if not exists (select 1 from public.solo_attempts where session_id = p_session and user_id = p_user and status = 'active') then
    if not (private.solo_state(s, p_user)->>'can_start')::boolean then raise exception 'You have used all your attempts.'; end if;
    insert into public.solo_attempts(session_id, user_id, attempt_no, round_no, info, seed, state)
    values (p_session, p_user, (p_attempt->>'attempt_no')::int, (p_attempt->>'round_no')::int, p_attempt->'info',
            (p_attempt->>'seed')::bigint, p_attempt->'state')
    on conflict do nothing;
    perform private.notify_saved(p_session, null);
  end if;
  return private.solo_state(s, p_user);
end $$;

-- Save one round. The attempt row is locked and must still be on the round that was played, so a double-click, a
-- refresh or a second tab can never play a round twice.
create or replace function public.solo_save(p_session uuid, p_user uuid, p_attempt uuid, p_round int, p_play jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; a public.solo_attempts; v_done boolean := (p_play->>'finished')::boolean;
begin
  select * into s from public.sessions where id = p_session for share;
  select * into a from public.solo_attempts where id = p_attempt and session_id = p_session and user_id = p_user for update;
  if a.id is null then raise exception 'That attempt was not found.'; end if;
  if a.status <> 'active' or a.round_no is distinct from p_round then
    return jsonb_build_object('played', false, 'solo', private.solo_state(s, p_user));
  end if;
  if not private.open_for(s, p_user) then raise exception 'The due date has passed, so this round was not saved.'; end if;
  insert into public.solo_rounds(attempt_id, round_no, info, decision, result, review, hint)
  values (a.id, p_round, a.info, p_play->'decision', p_play->'result', p_play->'review', coalesce(p_play->>'hint', ''));
  update public.solo_attempts set state = p_play->'state', round_no = (p_play->>'round_no')::int, info = p_play->'info',
    score = (p_play->'score'->>'score')::numeric, profit = (p_play->'score'->>'profit')::numeric, played = (p_play->'score'->>'played')::int,
    status = case when v_done then 'submitted' else 'active' end, submitted_at = case when v_done then now() end, last_activity_at = now()
   where id = a.id;
  perform private.notify_saved(p_session, (select team_id from public.session_players where session_id = p_session and user_id = p_user));
  return jsonb_build_object('played', true, 'solo', private.solo_state(s, p_user));
end $$;

-- What a student sees: the game as before, plus their own due date, attempts and saved game.
alter function public.get_state(uuid) set schema private;
alter function private.get_state(uuid) rename to get_state_live;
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
  return g;
end $$;

revoke execute on all functions in schema private from public;
do $$
declare f text;
begin
  foreach f in array array['public.solo_access(uuid)', 'public.get_state(uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.solo_load(uuid, uuid)', 'public.solo_start(uuid, uuid, jsonb)', 'public.solo_save(uuid, uuid, uuid, int, jsonb)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
