-- Admin page: the user list can be sorted, filtered (by role and class) and searched in the browser,
-- and selected users can be changed together.
--  * admin_list_users also returns each person's classes (as a student) and the classes they teach.
--  * admin_delete_users / admin_set_instructors act on a list of people at once, with the same rules as the
--    single-person versions: admins and your own account are never touched.

create or replace function public.admin_list_users(p_search text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.created_at desc)
    from (
      select p.id, p.email, p.full_name as name, p.student_id, p.is_admin, p.instructor_status, p.created_at,
             u.last_sign_in_at,
             (select count(*) from public.class_members m where m.user_id = p.id) as classes,
             (select count(*) from public.session_players sp where sp.user_id = p.id) as games,
             coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
                       from public.class_members m join public.classes c on c.id = m.class_id
                       where m.user_id = p.id and c.instructor_id <> p.id), '[]') as class_list,
             coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
                       from public.classes c where c.instructor_id = p.id), '[]') as teaches
      from public.profiles p left join auth.users u on u.id = p.id
      where p_search is null or trim(p_search) = ''
         or p.email ilike '%' || trim(p_search) || '%'
         or coalesce(p.full_name, '') ilike '%' || trim(p_search) || '%'
         or coalesce(p.student_id, '') ilike '%' || trim(p_search) || '%'
      order by p.created_at desc
      limit 5000
    ) x), '[]');
end $$;

-- Delete several accounts (and their game history; classes they teach go too). Returns how many were deleted.
create or replace function public.admin_delete_users(p_users uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(cardinality(p_users), 0) > 1000 then raise exception 'Select at most 1000 people at a time.'; end if;
  select coalesce(array_agg(p.id), '{}') into v_ids from public.profiles p
   where p.id = any (coalesce(p_users, '{}')) and not p.is_admin and p.id <> auth.uid();
  delete from auth.users where id = any (v_ids);
  delete from public.profiles where id = any (v_ids);
  return cardinality(v_ids);
end $$;

-- Give or take away instructor access for several people. Returns how many changed.
create or replace function public.admin_set_instructors(p_users uuid[], p_status text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_status not in ('none', 'approved', 'rejected') then raise exception 'Bad status'; end if;
  update public.profiles set instructor_status = p_status
   where id = any (coalesce(p_users, '{}')) and not is_admin and id <> auth.uid() and instructor_status <> p_status;
  get diagnostics n = row_count;
  return n;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.admin_delete_users(uuid[])', 'public.admin_set_instructors(uuid[], text)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
