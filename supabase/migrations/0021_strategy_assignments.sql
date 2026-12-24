-- Assignments, part 5: the strategy games. The repeated prisoner's dilemma, public goods and the commons are played with
-- computer partners in the same saved games as the market assignments. In the ultimatum and dictator games there are no
-- computer players: each student submits one offer, and classmates are matched at random when the assignment closes.
-- Live games are untouched.

-- site/lib/engine.js has the same lists (a test compares them).
create or replace function private.self_paced_games() returns text[] language sql immutable set search_path = '' as
$$ select array['costs', 'monopoly', 'competitive', 'oligopoly', 'monopolistic', 'pd_tournament', 'pd_live', 'public_goods', 'commons', 'ultimatum'] $$;
create or replace function private.solo_games() returns text[] language sql immutable set search_path = '' as
$$ select array['monopoly', 'competitive', 'oligopoly', 'monopolistic', 'pd_live', 'public_goods', 'commons'] $$;
-- Graded by completion: what a student earns depends partly on the partners they get.
create or replace function private.partner_games() returns text[] language sql immutable set search_path = '' as
$$ select array['pd_live', 'public_goods', 'commons'] $$;
create or replace function private.offer_game(p_session public.sessions) returns boolean
language sql immutable set search_path = '' as $$
  select p_session.game_type = 'ultimatum' and coalesce(p_session.config->>'pace', '') = 'self'
$$;

-- ---------------------------------------------------------------------------
-- Ultimatum and dictator: one offer per student, and the smallest offer they would accept.
-- The rest of the row is filled in once, when the student is matched.

create table if not exists public.offers (
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  offer int not null check (offer >= 0),
  min_accept int check (min_accept >= 0),   -- null in the dictator game
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  matched_at timestamptz,
  gave_to uuid references public.profiles(id) on delete set null,   -- the classmate who got my offer
  gave_min int, gave_accepted boolean, earned_proposer numeric,
  got_from uuid references public.profiles(id) on delete set null,  -- the classmate whose offer I got
  got_offer int, got_accepted boolean, earned_responder numeric,
  primary key (session_id, user_id)
);
create index if not exists offers_user_idx on public.offers(user_id);
create index if not exists offers_gave_to_idx on public.offers(gave_to);
create index if not exists offers_got_from_idx on public.offers(got_from);
-- No policies and no grants: reachable only through the functions below.
alter table public.offers enable row level security;
revoke all on public.offers from anon, authenticated;

-- What one student may see: their own offer, their result once they have been matched, and the class's choices without
-- names (only after this student is done, and only if 5 or more took part).
create or replace function private.offer_state(p_session public.sessions, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare o public.offers; v_open boolean := private.open_for(p_session, p_user); v_n int; v_class jsonb;
begin
  select * into o from public.offers where session_id = p_session.id and user_id = p_user;
  if not v_open then
    select count(*), jsonb_build_object('students', count(*), 'offers', jsonb_agg(x.offer order by x.offer),
        'mins', case when p_session.config->>'variant' = 'dictator' then null else jsonb_agg(x.min_accept order by x.min_accept) end)
      into v_n, v_class from public.offers x where x.session_id = p_session.id and x.matched_at is not null;
  end if;
  return jsonb_build_object('open', v_open and o.matched_at is null, 'closed', p_session.status = 'finished',
    'mine', case when o.user_id is not null then jsonb_build_object('offer', o.offer, 'min_accept', o.min_accept, 'submitted_at', o.updated_at) end,
    'result', case when o.matched_at is not null then jsonb_build_object('gave_min', o.gave_min, 'gave_accepted', o.gave_accepted, 'earned_proposer', o.earned_proposer,
      'got_offer', o.got_offer, 'got_accepted', o.got_accepted, 'earned_responder', o.earned_responder) end,
    'class', case when v_n >= 5 then v_class end);
end $$;

create or replace function public.save_offer(p_session uuid, p_offer int, p_min int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.profiles; s public.sessions; sp public.session_players; v_pie int; v_dictator boolean;
begin
  v := private.me();
  select * into s from public.sessions where id = p_session for share; -- closing waits for this, and this for closing
  if s.id is null or not private.offer_game(s) then raise exception 'This game does not take offers.'; end if;
  select * into sp from public.session_players where session_id = p_session and user_id = v.id;
  if sp.user_id is null then raise exception 'Join the game first.'; end if;
  if not sp.passed_check then raise exception 'Please complete the quick check first.'; end if;
  if not private.open_for(s, v.id) then raise exception 'The due date has passed, so your offer can no longer change.'; end if;
  if exists (select 1 from public.offers where session_id = p_session and user_id = v.id and matched_at is not null) then
    raise exception 'You have already been matched with a classmate, so your offer can no longer change.';
  end if;
  v_pie := (s.config->>'pie')::numeric::int; v_dictator := s.config->>'variant' = 'dictator';
  if p_offer is null or p_offer not between 0 and v_pie then raise exception 'Your offer must be a whole number from 0 to %.', v_pie; end if;
  if v_dictator then p_min := null;
  elsif p_min is null or p_min not between 0 and v_pie then raise exception 'The smallest offer you would accept must be a whole number from 0 to %.', v_pie; end if;
  insert into public.offers(session_id, user_id, offer, min_accept) values (p_session, v.id, p_offer, p_min)
  on conflict (session_id, user_id) do update set offer = excluded.offer, min_accept = excluded.min_accept, updated_at = now();
  perform private.notify_saved(p_session, null);
  return private.offer_state(s, v.id);
end $$;

-- Match everyone who has not been matched yet. In a random circle, each student's offer goes to the next one, so everybody
-- is a proposer once and a responder once, whatever the number of students. Someone with an extension comes later and is
-- matched with random classmates; that never changes the classmates' own results.
create or replace function private.match_offers(p_session public.sessions) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_pie int := (p_session.config->>'pie')::numeric::int;
  v_dictator boolean := p_session.config->>'variant' = 'dictator';
  ids uuid[]; n int; v_others int; k int; me public.offers; a public.offers; b public.offers; v_yes boolean; v_got boolean;
begin
  select array_agg(user_id order by random()) into ids from public.offers
   where session_id = p_session.id and matched_at is null and user_id <> p_session.instructor_id;
  n := coalesce(cardinality(ids), 0);
  if n = 0 then return 0; end if;
  select count(*) into v_others from public.offers where session_id = p_session.id and matched_at is not null;
  if n + v_others < 2 then return 0; end if; -- nobody to match with
  for k in 1..n loop
    select * into me from public.offers where session_id = p_session.id and user_id = ids[k];
    if n >= 3 or v_others = 0 then
      select * into a from public.offers where session_id = p_session.id and user_id = ids[k % n + 1];
      select * into b from public.offers where session_id = p_session.id and user_id = ids[(k + n - 2) % n + 1];
    else
      select * into a from public.offers where session_id = p_session.id and user_id <> me.user_id and user_id <> p_session.instructor_id order by random() limit 1;
      select * into b from public.offers where session_id = p_session.id and user_id <> me.user_id and user_id <> p_session.instructor_id
       order by (user_id = a.user_id), random() limit 1;
    end if;
    v_yes := v_dictator or me.offer >= a.min_accept; v_got := v_dictator or b.offer >= me.min_accept;
    update public.offers set matched_at = now(), gave_to = a.user_id, gave_min = a.min_accept, gave_accepted = v_yes, earned_proposer = case when v_yes then v_pie - me.offer else 0 end,
      got_from = b.user_id, got_offer = b.offer, got_accepted = v_got, earned_responder = case when v_got then b.offer else 0 end
     where session_id = p_session.id and user_id = me.user_id;
  end loop;
  return n;
end $$;

-- Close an assignment for good (its last due date has passed).
create or replace function private.close_assignment(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  select * into s from public.sessions where id = p_session;
  if private.solo_game(s) or private.offer_game(s) then
    -- Saved games already carry the score they would get if they stopped now, so there is nothing to work out.
    update public.sessions set status = 'finished', stage = null, finished_at = now(), version = version + 1
     where id = p_session and status <> 'finished' returning * into s;
    if s.id is not null and private.offer_game(s) then perform private.match_offers(s); end if;
  else
    update private.session_state set advancing_until = now() + interval '20 seconds' where session_id = p_session;
    perform private.call_engine(p_session, 'finish');
  end if;
end $$;

-- Every offer with its matches, for the instructor.
create or replace function public.instructor_offers(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_owner(p_session);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', o.user_id, 'name', coalesce(p.full_name, p.email), 'email', p.email, 'student_id', p.student_id,
      'offer', o.offer, 'min_accept', o.min_accept, 'submitted_at', o.updated_at, 'matched_at', o.matched_at,
      'gave_to', (select coalesce(x.full_name, x.email) from public.profiles x where x.id = o.gave_to), 'gave_min', o.gave_min, 'gave_accepted', o.gave_accepted, 'earned_proposer', o.earned_proposer,
      'got_from', (select coalesce(x.full_name, x.email) from public.profiles x where x.id = o.got_from), 'got_offer', o.got_offer, 'got_accepted', o.got_accepted, 'earned_responder', o.earned_responder)
      order by p.full_name, p.email)
    from public.offers o join public.profiles p on p.id = o.user_id where o.session_id = p_session), '[]');
end $$;

-- ---------------------------------------------------------------------------
-- The same functions as before, now covering these games

create or replace function private.has_finished(p_session public.sessions, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when private.solo_game(p_session) then exists (select 1 from public.solo_attempts a where a.session_id = p_session.id and a.user_id = p_user and a.status = 'submitted')
    when private.offer_game(p_session) then exists (select 1 from public.offers o where o.session_id = p_session.id and o.user_id = p_user)
    when p_session.game_type = 'costs' then exists (select 1 from public.decisions d join public.session_players sp on sp.session_id = d.session_id and sp.team_id = d.team_id
      where d.session_id = p_session.id and sp.user_id = p_user and d.stage = 'submitted')
    when p_session.game_type = 'pd_tournament' then exists (select 1 from public.strategies x join public.session_players sp on sp.session_id = x.session_id and sp.team_id = x.team_id
      where x.session_id = p_session.id and sp.user_id = p_user and x.submitted)
    else false end
$$;

create or replace function private.assignment_row(p_session public.sessions, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_open boolean := private.open_for(p_session, p_user);
  v_team uuid := (select team_id from public.session_players where session_id = p_session.id and user_id = p_user);
  v_status text := 'not_started';
  v_score numeric; v_raw numeric; v_bonus numeric; v_round int; v_used int := 0; v_played int; v_last timestamptz;
  a public.solo_attempts; x public.strategies; o public.offers; r public.results; n int; v_rank int; v_draft timestamptz; v_sub jsonb;
begin
  if private.solo_game(p_session) then
    select count(*), max(last_activity_at) into v_used, v_last from public.solo_attempts
     where session_id = p_session.id and user_id = p_user and status <> 'reset';
    -- The best finished attempt counts; with none, the unfinished one as it stands.
    select * into a from public.solo_attempts where session_id = p_session.id and user_id = p_user and status <> 'reset'
     order by (status = 'submitted') desc, score desc, attempt_no limit 1;
    if a.id is not null then
      v_status := case when a.status = 'submitted' then 'submitted' when v_open then 'in_progress' else 'incomplete' end;
      v_score := a.score; v_raw := a.profit; v_played := a.played;
      -- In the strategy games a round can take two decisions, so the round the student sees comes from what they are shown.
      v_round := (select coalesce((q.info->>'round_no')::int, q.round_no) from public.solo_attempts q where q.session_id = p_session.id and q.user_id = p_user and q.status = 'active');
    end if;
  elsif private.offer_game(p_session) then
    select * into o from public.offers where session_id = p_session.id and user_id = p_user;
    if o.user_id is not null then
      v_status := 'submitted'; v_score := 100; v_used := 1; v_last := o.updated_at; v_raw := o.earned_proposer + o.earned_responder;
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
      select count(*), 1 + count(*) filter (where q.earnings > r.earnings) into n, v_rank from public.results q where q.session_id = p_session.id;
      v_bonus := round((p_session.config->>'rank_bonus')::numeric * case when n > 1 then (n - v_rank)::numeric / (n - 1) else 1 end, 1);
    end if;
  end if;
  return jsonb_build_object('status', v_status, 'score', v_score, 'raw', v_raw, 'bonus', v_bonus, 'round', v_round, 'attempts', v_used, 'played', v_played,
    'limit', private.attempt_limit(p_session, p_user), 'last_activity', v_last, 'due_at', private.due_for(p_session, p_user), 'open', v_open,
    'extension', (select jsonb_build_object('due_at', e.due_at, 'extra_attempts', e.extra_attempts)
                  from public.extensions e where e.session_id = p_session.id and e.user_id = p_user));
end $$;

create or replace function private.graded_as_assignment(p_session public.sessions) returns boolean
language sql stable set search_path = '' as $$
  select private.solo_game(p_session) or private.offer_game(p_session) or (p_session.game_type = 'pd_tournament' and p_session.config->>'grade_by' = 'completion')
$$;

-- With computer partners everybody who finishes scores 100, so the average that says something is what a round earned.
create or replace function private.class_average(p_session public.sessions, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_avg numeric; v_n int;
begin
  if not private.self_paced(p_session) or p_session.game_type = 'pd_tournament' or private.offer_game(p_session) or private.open_for(p_session, p_user) then return null; end if;
  if p_session.status <> 'finished' and coalesce(p_session.closes_at > now(), true) then return null; end if;
  if p_session.game_type = any (private.partner_games()) then
    select avg(f.per_round), count(*) into v_avg, v_n from (
      select distinct on (a.user_id) a.profit / nullif(a.played, 0) as per_round from public.solo_attempts a
       where a.session_id = p_session.id and a.status = 'submitted' and a.user_id <> p_session.instructor_id order by a.user_id, a.attempt_no) f;
    if v_n < 5 then return null; end if;
    return jsonb_build_object('per_round', round(v_avg, 2), 'students', v_n);
  end if;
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
  if private.offer_game(s) then g := g || jsonb_build_object('offer', private.offer_state(s, v_uid)); end if;
  if private.self_paced(s) then
    g := g || jsonb_build_object('class_average', private.class_average(s, v_uid));
    if private.reflection_questions(s) <> '{}' then g := g || jsonb_build_object('reflection', private.my_reflection(s, v_uid)); end if;
  end if;
  return g;
end $$;

revoke execute on all functions in schema private from public;
do $$
declare f text;
begin
  foreach f in array array['public.save_offer(uuid, int, int)', 'public.instructor_offers(uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
