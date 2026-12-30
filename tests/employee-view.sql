-- The employee view's rules (supabase/schema.sql, "Employee view"), played on the throwaway
-- database of run-rights-test.sh, after device-check.sql (whose t_... functions it uses). Every
-- line printed starts with PASS or FAIL.
--
-- The owner in the view is compared with a real employee: every table is read, changed and
-- deleted from, and every function of the file is tried, by both. The tables and the functions are
-- found by themselves, so a new one is compared too.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
create or replace function t_is(p_name text, p_ok boolean) returns text language sql as $$
  select case when p_ok then 'PASS  ' else 'FAIL  ' end || 'employee view: ' || p_name $$;

-- What happens when the person asking runs this: how many rows, or the refusal. Always undone.
create function t_try(p_sql text) returns text language plpgsql as $$
declare n bigint;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
    raise exception using errcode = 'P0099', message = n::text;
  exception
    when sqlstate 'P0099' then return sqlerrm;
    when others then return sqlstate || ' ' || sqlerrm;
  end;
end $$;
-- Everything the person asking gets, table by table and function by function.
create function t_everything() returns jsonb language plpgsql as $$
declare t text; col text; f record; r jsonb := '{}'; item text;
begin
  for t, col in select c.relname, a.attname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum = 1
             where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') loop
    r := r || jsonb_build_object('read ' || t, t_try(format('select 1 from public.%I', t)),
      'change ' || t, t_try(format('update public.%I set %I = %I where true', t, col, col)),
      'delete ' || t, t_try(format('delete from public.%I where true', t)));
  end loop;
  foreach item in array array[
    $q$insert into profiles values ('new@x.com', 'New', 'employee')$q$,
    $q$insert into entities (name, category) values ('New tank', 'tank')$q$,
    $q$insert into flags (message) values ('added')$q$,
    $q$insert into tank_readings (date, tank_id, diesel_level) select current_date - 9, id, 5 from entities where category = 'tank' limit 1$q$,
    $q$insert into days_off (date, tank_id) select current_date - 9, id from entities where category = 'tank' limit 1$q$,
    $q$insert into cycles (tank_id, code, start_date) select id, 'T1', current_date - 9 from entities where category = 'tank' limit 1$q$,
    $q$insert into audit_log (actor, action) values ('x', 'y')$q$,
    $q$select replace_all_data('{"entities":[]}')$q$,
    $q$select portal_account_add('Z', 'z@x.com', 'manager', 'a-long-test-value')$q$,
    $q$select portal_account_change('00000000-0000-0000-0000-0000000000f1', 'employee', null)$q$,
    $q$select portal_account_remove('00000000-0000-0000-0000-0000000000f1')$q$,
    $q$select portal_second_step_set('off')$q$,
    $q$select portal_kpi_viewer_set('z@x.com', true)$q$,
    $q$select save_push_subscription('https://push.example/z', 'k', 'a')$q$
  ] loop
    r := r || jsonb_build_object(item, t_try(item));
  end loop;
  -- The functions that need nothing from the person: their answer.
  for f in select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.pronargs = 0 and p.prokind = 'f'
             and p.prorettype <> 'trigger'::regtype and p.proname !~ '^t_' and p.proname not in ('app_email', 'employee_view_on', 'portal_employee_view', 'portal_presence_ping')
             and p.proname !~ '^(gen_random|gbt)' and pg_get_functiondef(p.oid) ~* 'language (sql|plpgsql)' loop
    begin
      execute format('select coalesce(jsonb_agg(x)::text, ''nothing'') from public.%I() x', f.proname) into t;
    exception when others then t := sqlstate || ' ' || sqlerrm;
    end;
    r := r || jsonb_build_object(f.proname || '()', t);
  end loop;
  return r;
end $$;
-- The lines where two people do not get the same.
create function t_differences(a jsonb, b jsonb) returns text language sql as $$
  select coalesce(string_agg(format('%s: %s / %s', k, a ->> k, b ->> k), E'\n      ' order by k), 'none')
  from (select jsonb_object_keys(a || b) k) keys where a -> k is distinct from b -> k $$;

-- The owner (the portal's one account), another manager, an employee and a monitor.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'worker@x.com') on conflict do nothing;
insert into profiles values ('worker@x.com', 'Worker', 'employee'), ('owner@x.com', 'Owner', 'manager'), ('mon2@x.com', 'Mon', 'monitor'), ('boss@x.com', 'Boss', 'manager')
  on conflict (email) do update set role = excluded.role;
update portal_device_switch set mode = 'off' where id;
-- The owner is also on the list of the KPI page: the view closes it all the same.
insert into portal_kpi_viewers values ('owner@x.com') on conflict do nothing;
insert into entities (name, category) values ('Tank of the view', 'tank');
insert into flags (message) values ('something to read');
\set mac '00000000-0000-4000-8000-00000000c001'
\set phone '00000000-0000-4000-8000-00000000c002'
\set other '00000000-0000-4000-8000-00000000c003'

select t_is('its table has row level security and no rule', c.relrowsecurity and not exists (select 1 from pg_policies p where p.tablename = c.relname))
  from pg_class c where c.oid = 'portal_employee_views'::regclass;
select t_is('no browser may touch its table', not bool_or(has_table_privilege(r, 'portal_employee_views', 'select, insert, update, delete, truncate'))) from unnest(array['anon', 'authenticated']) r;
select t_is('a visitor may not ask', not bool_or(has_function_privilege('anon', f, 'execute'))) from unnest(array['employee_view_on()', 'portal_employee_view()', 'portal_employee_view_set(boolean)', 'portal_owner_account()']) f;

set role authenticated;
select t_as('worker@x.com', :'other') \g /dev/null
select t_everything() as employee \gset
select t_as('owner@x.com', :'mac') \g /dev/null
select t_everything() as before \gset
select t_is('off: the owner is a manager, and may switch', app_role() = 'manager' and portal_owner() and portal_employee_view() = '{"may": true, "until": null}');
select t_is('off: the comparison means something (' || count(*) || ' differences between the owner and an employee)', count(*) > 25)
  from jsonb_each(:'before'::jsonb) o where o.value is distinct from :'employee'::jsonb -> o.key;

-- On.
select t_is('on: for two hours', portal_employee_view_set(true) between now() + interval '119 minutes' and now() + interval '121 minutes');
select t_is('on: the owner has an employee''s role', app_role() = 'employee' and employee_view_on() and not portal_owner() and not portal_kpi_allowed() and not push_allowed());
select t_everything() as viewed \gset
select t_is('on: the same as a real employee, table by table and function by function (' || (select count(*) from jsonb_object_keys(:'viewed'::jsonb)) || ' things tried). Differences: ' || d, d = 'none')
  from t_differences(:'viewed', :'employee') d;
select t_is('on: may still switch back', (portal_employee_view() ->> 'may')::boolean and portal_employee_view() ->> 'until' is not null);
select t_as('owner@x.com', :'phone') \g /dev/null
select t_is('on: the same person''s phone stays manager', app_role() = 'manager' and portal_owner());
select t_as('boss@x.com', :'mac') \g /dev/null
select t_is('on: the view of someone else''s sign-in changes nothing', app_role() = 'manager');

-- Back.
select t_as('owner@x.com', :'mac') \g /dev/null
select t_is('back: the switch answers', portal_employee_view_set(false) is null);
select t_everything() as after \gset
select t_is('back: everything as before. Differences: ' || d, d = 'none') from t_differences(:'after', :'before') d;

-- What is saved, and the end by itself.
select portal_employee_view_set(true) \g /dev/null
insert into flags (message) values ('saved in the view');
select t_is('on: what is saved is under the owner''s name', created_by = 'owner@x.com') from flags where message = 'saved in the view';
reset role;
update portal_employee_views set until = now() - interval '1 second' where true;
set role authenticated;
select t_is('over: the owner is a manager again, with nothing to do', app_role() = 'manager' and portal_owner() and portal_employee_view() ->> 'until' is null);

-- Who may not.
select t_as('boss@x.com', :'other') \g /dev/null
select t_is('another manager cannot switch', not (portal_employee_view() ->> 'may')::boolean and t_refused('select portal_employee_view_set(true)') and app_role() = 'manager');
select t_as('worker@x.com', :'other') \g /dev/null
select t_is('an employee cannot switch', not (portal_employee_view() ->> 'may')::boolean and t_refused('select portal_employee_view_set(true)'));
select t_as('mon2@x.com', :'other') \g /dev/null
select t_is('a monitor cannot switch', not (portal_employee_view() ->> 'may')::boolean and t_refused('select portal_employee_view_set(true)') and app_role() = 'monitor');
select set_config('request.jwt.claims', '{"email":"owner@x.com","sub":"' || (portal_account.id) || '"}', false) from (select '00000000-0000-0000-0000-0000000000f9' id) portal_account \g /dev/null
select t_is('a token with no session cannot switch', t_refused('select portal_employee_view_set(true)'));

-- With the device check required: the view opens nothing.
reset role;
update portal_device_switch set mode = 'required' where id;
delete from portal_device_sessions where true;
set role authenticated;
select t_as('owner@x.com', :'mac') \g /dev/null
select t_is('device check required, not passed: cannot switch, and has no role', t_refused('select portal_employee_view_set(true)') and not (portal_employee_view() ->> 'may')::boolean and app_role() is null);
reset role;
insert into portal_device_sessions (session_id, user_id) select :'mac', id from auth.users where lower(email) = 'owner@x.com';
set role authenticated;
select portal_employee_view_set(true) \g /dev/null
select t_is('device check required and passed: can switch, and is an employee', app_role() = 'employee');
select portal_employee_view_set(false) \g /dev/null
reset role;
update portal_device_switch set mode = 'invite' where id;
