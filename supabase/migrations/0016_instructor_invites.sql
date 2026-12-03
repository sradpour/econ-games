-- Add an instructor by email, without them signing in or requesting access first.
--  * If the person already has an account, they become an instructor right away.
--  * If not, the address goes on a pre-approved list; the first time they sign in with Google
--    (which verifies the address), they get instructor access automatically and leave the list.
--  * The admin page lists pre-approved addresses that have not signed in yet, with a Remove button.

create table if not exists private.instructor_invites (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);
revoke all on private.instructor_invites from public;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_google boolean;
  v_admin boolean;
  v_invited boolean;
begin
  -- Admin rights and pre-approved instructor access only for a Google sign-in (Google has verified the address).
  v_google := coalesce(new.raw_app_meta_data->>'provider', '') = 'google';
  v_admin := v_google
             and lower(new.email) = any (string_to_array(lower(coalesce(private.cfg('admin_emails'), '')), ','));
  v_invited := v_google and exists (select 1 from private.instructor_invites where email = lower(new.email));
  insert into public.profiles (id, email, full_name, is_admin, instructor_status)
  values (
    new.id, lower(new.email),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    v_admin, case when v_admin or v_invited then 'approved' else 'none' end
  )
  on conflict (id) do nothing;
  if v_invited then delete from private.instructor_invites where email = lower(new.email); end if;
  return new;
end $function$;

create or replace function public.admin_add_instructor(p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Enter a full email address.'; end if;
  if exists (select 1 from public.profiles where email = v_email) then
    update public.profiles set instructor_status = 'approved' where email = v_email and not is_admin;
    delete from private.instructor_invites where email = v_email;
    return jsonb_build_object('status', 'approved', 'email', v_email);
  end if;
  insert into private.instructor_invites(email) values (v_email) on conflict (email) do nothing;
  return jsonb_build_object('status', 'invited', 'email', v_email);
end $$;

create or replace function public.admin_remove_invite(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from private.instructor_invites where email = lower(trim(coalesce(p_email, '')));
end $$;

create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'instructors', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'email', email,
        'status', instructor_status, 'is_admin', is_admin, 'created_at', created_at) order by instructor_status, email)
      from public.profiles where instructor_status <> 'none' or is_admin), '[]'),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('email', email, 'added_at', added_at) order by email)
      from private.instructor_invites), '[]'),
    'gemini_key_set', private.cfg('gemini_api_key') is not null,
    'engine_url', private.cfg('engine_url'),
    'instructor_auto_domains', private.cfg('instructor_auto_domains'),
    'default_student_domains', private.cfg('default_student_domains'),
    'counts', jsonb_build_object(
      'users', (select count(*) from public.profiles),
      'classes', (select count(*) from public.classes),
      'sessions', (select count(*) from public.sessions))
  );
end $$;

do $$
declare f regprocedure;
begin
  foreach f in array array['public.admin_add_instructor(text)'::regprocedure, 'public.admin_remove_invite(text)'::regprocedure] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
