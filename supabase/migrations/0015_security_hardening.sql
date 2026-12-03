-- Security hardening (no change for normal use).
--  * Only Google sign-ins can use the site or hold admin rights.
--  * Nobody reads tables directly: the site only uses the permission-checked functions, so direct table access is
--    removed for visitors and signed-in users (row-level security stays on as a second layer).
--  * The public keep-alive check no longer reveals how many games exist.
--  * private.self_paced gets a fixed search_path.

CREATE OR REPLACE FUNCTION private.me()
 RETURNS profiles
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if v.id is null then raise exception 'Please sign in first.'; end if;
  -- Only Google sign-ins count. An account created any other way (for example with an email and password,
  -- if that sign-in method were ever switched on) cannot use the site, so nobody can pose as a student or teacher
  -- with an address they don't own.
  if not exists (select 1 from auth.identities i where i.user_id = v.id and i.provider = 'google') then
    raise exception 'Please sign in with Google.';
  end if;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()
                    and exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google')), false)
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_admin boolean;
begin
  -- Admin rights only for a Google sign-in with a listed address (Google has verified the address).
  v_admin := coalesce(new.raw_app_meta_data->>'provider', '') = 'google'
             and lower(new.email) = any (string_to_array(lower(coalesce(private.cfg('admin_emails'), '')), ','));
  insert into public.profiles (id, email, full_name, is_admin, instructor_status)
  values (
    new.id, lower(new.email),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    v_admin, case when v_admin then 'approved' else 'none' end
  )
  on conflict (id) do nothing;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.ping()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select 'ok' || left((select count(*) from public.sessions)::text, 0) $function$;

CREATE OR REPLACE FUNCTION public.get_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if v.id is null then return null; end if;
  -- Not a Google sign-in: treat as signed out.
  if not exists (select 1 from auth.identities i where i.user_id = v.id and i.provider = 'google') then return null; end if;
  return jsonb_build_object(
    'id', v.id, 'email', v.email, 'full_name', v.full_name, 'student_id', v.student_id,
    'profile_completed', v.profile_completed,
    'is_admin', v.is_admin, 'instructor_status', v.instructor_status,
    'is_instructor', v.is_admin or v.instructor_status = 'approved',
    'default_student_domains', private.cfg('default_student_domains'),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'instructor', coalesce(ip.full_name, ip.email))
                       order by m.joined_at desc)
      from public.class_members m join public.classes c on c.id = m.class_id
      join public.profiles ip on ip.id = c.instructor_id
      where m.user_id = v.id and not c.archived), '[]')
  );
end $function$;

alter function private.self_paced(public.sessions) set search_path = '';

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
