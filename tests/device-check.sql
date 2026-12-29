-- The device check's rules (supabase/schema.sql, "The device check"), played on the throwaway
-- database of run-rights-test.sh. Every line printed starts with PASS or FAIL.
--
-- It finds the tables and the functions by itself, so a new one that forgets to ask app_role()
-- fails here.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null

-- One line of the result.
create function t_is(p_name text, p_ok boolean) returns text language sql as $$
  select case when p_ok then 'PASS  ' else 'FAIL  ' end || 'device check: ' || p_name $$;
-- True when the database says "not allowed" (42501) to the person asking.
create function t_refused(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when insufficient_privilege then return true;
end $$;
-- How many rows of the app's tables the person asking can read, all tables together.
create function t_reads() returns bigint language plpgsql as $$
declare t text; n bigint; total bigint := 0;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm')
             and has_table_privilege('authenticated', c.oid, 'select') loop
    execute format('select count(*) from public.%I', t) into n;
    total := total + n;
  end loop;
  return total;
end $$;
-- How many rows the person asking can change or delete (tried, then undone).
create function t_changes() returns bigint language plpgsql as $$
declare t text; col text; n bigint; total bigint := 0;
begin
  for t, col in select c.relname, a.attname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum = 1
             where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'update') loop
    execute format('update public.%I set %I = %I where true', t, col, col);
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end $$;
-- The person and the session the next lines are asked with.
create function t_as(p_email text, p_session text) returns void language sql security definer set search_path = public, auth as $$
  select set_config('request.jwt.claims', jsonb_build_object('email', p_email, 'role', 'authenticated', 'session_id', p_session,
    'sub', (select u.id from auth.users u where lower(u.email) = p_email))::text, false) $$;
create function t_switch(p_mode text) returns void language sql security definer set search_path = public as $$
  update portal_device_switch set mode = p_mode where id $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d2', 'emp@x.com'), ('00000000-0000-0000-0000-0000000000d3', 'mon2@x.com'), ('00000000-0000-0000-0000-0000000000d4', 'off-list@x.com');
insert into profiles values ('mon2@x.com', 'Mon', 'monitor'), ('owner@x.com', 'Owner', 'manager') on conflict (email) do update set role = excluded.role;
insert into flags (message) values ('something to read');
insert into portal_kpi_viewers values ('emp@x.com');
\set s1 '00000000-0000-4000-8000-00000000b001'
\set s2 '00000000-0000-4000-8000-00000000b002'
\set s3 '00000000-0000-4000-8000-00000000b003'
\set s4 '00000000-0000-4000-8000-00000000b004'

select t_is('it starts off', mode = 'off') from portal_device_switch;
select t_is('its five tables have row level security and no rule', count(*) = 5) from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relname like 'portal\_device\_%' and c.relkind = 'r' and c.relrowsecurity
    and not exists (select 1 from pg_policies p where p.tablename = c.relname);
select t_is('no browser may touch its tables', not bool_or(has_table_privilege(r, c.oid, 'select, insert, update, delete, truncate')))
  from pg_class c, unnest(array['anon', 'authenticated']) r where c.relnamespace = 'public'::regnamespace and c.relname like 'portal\_device\_%' and c.relkind = 'r';
select t_is('a visitor may not ask', not has_function_privilege('anon', 'second_step_missing()', 'execute') and not has_function_privilege('anon', 'portal_second_step_set(text)', 'execute'));

set role authenticated;
-- What each person reads and may change while the switch is off: the measure for later.
select t_as('boss@x.com', :'s1') \g /dev/null
select t_reads() as boss_reads \gset
select t_as('emp@x.com', :'s2') \g /dev/null
select t_reads() as emp_reads \gset
select t_as('mon2@x.com', :'s3') \g /dev/null
select t_reads() as mon_reads \gset
select t_is('off: manager, employee and monitor read', :boss_reads > 0 and :emp_reads > 0 and :mon_reads > 0);
select t_is('off: nobody is asked', not second_step_missing());

-- Offered: the same.
select t_switch('invite') \g /dev/null
select t_is('offered: nothing is refused', not second_step_missing() and t_reads() = :mon_reads);

-- Required, with the password alone.
select t_switch('required') \g /dev/null
select t_as('boss@x.com', :'s1') \g /dev/null
select t_is('required: a manager is asked', second_step_missing());
select t_is('required: a manager reads nothing, from any table', t_reads() = 0);
select t_is('required: a manager changes nothing', t_changes() = 0);
delete from flags where true;
select t_is('required: a manager adds nothing', t_refused($$insert into flags (message) values ('x')$$) and t_refused($$insert into profiles values ('z@x.com', 'z', 'manager')$$));
select t_is('required: a manager cannot import', t_refused($$select replace_all_data('{"entities":[]}')$$));
select t_is('required: a manager cannot list accounts', t_refused('select portal_accounts()'));
select t_is('required: a manager cannot add an account', t_refused($$select portal_account_add('Z', 'z@x.com', 'manager', 'a-long-test-value')$$));
select t_is('required: a manager cannot change an account', t_refused($$select portal_account_change('00000000-0000-0000-0000-0000000000d2', 'manager', null)$$));
select t_is('required: a manager cannot remove an account', t_refused($$select portal_account_remove('00000000-0000-0000-0000-0000000000d2')$$));
select t_is('required: a manager gets no notifications', not push_allowed() and t_refused($$select save_push_subscription('https://push.example/z', 'k', 'a')$$));
select t_as('emp@x.com', :'s2') \g /dev/null
select t_is('required: an employee reads nothing, not even their own line', t_reads() = 0);
select t_is('required: an employee adds nothing', t_refused($$insert into flags (message) values ('x')$$));
select t_is('required: someone on the KPI list is refused', not portal_kpi_allowed());
select t_as('mon2@x.com', :'s3') \g /dev/null
select t_is('required: a monitor reads nothing', second_step_missing() and t_reads() = 0);
select t_as('off-list@x.com', :'s4') \g /dev/null
select t_is('required: a sign-in that is not on the list is asked too', second_step_missing() and t_reads() = 0);
select t_as('owner@x.com', :'s4') \g /dev/null
select t_is('required: the owner account is refused its pages', not portal_owner() and not portal_kpi_allowed() and t_refused('select * from portal_presence_list()') and t_refused('select * from portal_kpi_viewers_list()'));
select t_is('required: the password alone cannot turn it off', t_refused($$select portal_second_step_set('off')$$));

-- A session that passed.
reset role;
insert into portal_device_sessions (session_id, user_id) values (:'s1', (select id from auth.users where email = 'boss@x.com')), (:'s2', (select id from auth.users where email = 'emp@x.com'));
set role authenticated;
select t_as('boss@x.com', :'s1') \g /dev/null
select t_is('passed: the manager reads what they read before', not second_step_missing() and t_reads() = :boss_reads);
select t_is('passed: the manager manages accounts', jsonb_array_length(portal_accounts() -> 'accounts') > 0);
select t_as('emp@x.com', :'s2') \g /dev/null
select t_is('passed: the employee reads what they read before', t_reads() = :emp_reads and portal_kpi_allowed());
select t_is('passed: the employee still cannot do more than an employee', t_changes() = 0 and t_refused('select portal_accounts()'));
select t_as('boss@x.com', :'s3') \g /dev/null
select t_is('another sign-in of the same person has not passed', second_step_missing() and t_reads() = 0);
select t_as('mon2@x.com', :'s1') \g /dev/null
select t_is('the session of someone else opens nothing', second_step_missing() and t_reads() = 0);
select set_config('request.jwt.claims', '{"email":"boss@x.com"}', false) \g /dev/null
select t_is('a token with no session is refused', second_step_missing() and t_reads() = 0);

-- "Unblock".
reset role;
insert into portal_device_passes (user_id, valid_until) values ((select id from auth.users where email = 'mon2@x.com'), now() + interval '1 hour'), ((select id from auth.users where email = 'boss@x.com'), now() - interval '1 second');
set role authenticated;
select t_as('mon2@x.com', :'s3') \g /dev/null
select t_is('unblocked: the password is enough', not second_step_missing() and t_reads() = :mon_reads);
select t_as('boss@x.com', :'s3') \g /dev/null
select t_is('an unblock that is over opens nothing', second_step_missing() and t_reads() = 0);

-- The switch.
select t_as('boss@x.com', :'s1') \g /dev/null
select t_is('another manager cannot change the switch', t_refused($$select portal_second_step_set('off')$$));
select t_switch('off') \g /dev/null
select t_as('owner@x.com', :'s4') \g /dev/null
select portal_second_step_set('invite');
reset role;
select t_is('the owner account offers it', mode = 'invite') from portal_device_switch;
set role authenticated;
select t_is('the owner account cannot require it before passing', t_refused($$select portal_second_step_set('required')$$));
reset role;
insert into portal_device_sessions (session_id, user_id) select :'s4', id from auth.users where lower(email) = 'owner@x.com';
set role authenticated;
select portal_second_step_set('required');
select t_is('the owner account requires it after passing, and stays in', portal_owner() and not second_step_missing());
select portal_second_step_set('off');
reset role;
select t_is('and turns it off again', mode = 'off') from portal_device_switch;

-- Removing a person takes their devices with them.
insert into portal_device_keys (user_id, credential_id, public_key) select id, 'c-emp', 'k' from auth.users where email = 'emp@x.com';
delete from auth.users where email = 'emp@x.com';
select t_is('a removed person leaves no device and no session', not exists (select 1 from portal_device_keys) and not exists (select 1 from portal_device_sessions where session_id = :'s2'));
update portal_device_switch set mode = 'invite' where id;
