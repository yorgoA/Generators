\set ON_ERROR_STOP off
insert into profiles values ('emp@x.com','Emp','employee');
insert into entities (id,name,category) values ('00000000-0000-0000-0000-000000000001','Tank A','tank');
insert into entities (id,name,category,linked_tank_id) values ('00000000-0000-0000-0000-000000000002','Gen A','generator','00000000-0000-0000-0000-000000000001');
set role authenticated;
\echo '--- STRANGER (expect 0 rows, insert denied)'
set request.jwt.claims = '{"email":"nobody@x.com"}';
select count(*) as visible_entities from entities;
insert into deliveries (date,tank_id,liters) values (current_date,'00000000-0000-0000-0000-000000000001',100);
\echo '--- EMPLOYEE'
set request.jwt.claims = '{"email":"Emp@X.com"}';
select count(*) as visible_entities from entities;
insert into generator_readings (date,generator_id,hours_reading,kwh_reading,created_by) values (current_date,'00000000-0000-0000-0000-000000000002',10,100,'boss@x.com') returning created_by as stamped_as;
insert into deliveries (date,tank_id,liters,price_per_liter) values (current_date,'00000000-0000-0000-0000-000000000001',100,1.1) returning liters;
insert into flags (message) values ('meter looks wrong') returning status;
insert into days_off (date,tank_id,created_by) values (current_date - 1,'00000000-0000-0000-0000-000000000001','boss@x.com') returning 'day_off_by=' || created_by;
\echo 'employee update / delete (expect UPDATE 0, DELETE 0):'
insert into check_reviews (key,verdict) values ('Efficiency|2026-01-01|Gen A|','normal');
insert into meter_faults (generator_id,start_date) values ('00000000-0000-0000-0000-000000000002',current_date - 3);
delete from days_off;
select 'days_off_after_employee_delete=' || count(*) from days_off;
update generator_readings set hours_reading = 99;
delete from deliveries;
\echo 'employee forbidden inserts (expect 3 errors):'
insert into entities (name,category) values ('Hack','tank');
insert into profiles values ('emp2@x.com','x','manager');
update profiles set role='manager' where email='emp@x.com';
select role as emp_role_still from profiles where email='emp@x.com';
select count(*) as audit_visible_to_employee from audit_log;
\echo 'constraints (expect 3 errors): negative litres, future date, duplicate day'
insert into deliveries (date,tank_id,liters) values (current_date,'00000000-0000-0000-0000-000000000001',-5);
insert into tank_readings (date,tank_id,diesel_level) values (current_date+5,'00000000-0000-0000-0000-000000000001',50);
insert into generator_readings (date,generator_id,hours_reading) values (current_date,'00000000-0000-0000-0000-000000000002',11);
\echo 'employee sees only own profile line (expect 1):'
select count(*) as profiles_visible_to_employee from profiles;
\echo 'employee import attempt (expect error, data intact):'
select replace_all_data('{"entities":[]}'::jsonb);
select count(*) as entities_after_employee_import from entities;
\echo '--- MONITOR (reads like a manager, changes nothing)'
reset role;
insert into profiles values ('mon@x.com','Mon','monitor');
set role authenticated;
set request.jwt.claims = '{"email":"mon@x.com"}';
select 'monitor_sees=' || (select count(*) from entities) || '/' || (select count(*) from profiles) as monitor_reads;
select 'monitor_history_readable=' || (count(*) >= 0) from audit_log;
insert into flags (message) values ('monitor tries to report');
insert into tank_readings (date,tank_id,diesel_level) values (current_date - 1,'00000000-0000-0000-0000-000000000001',50);
insert into days_off (date,tank_id) values (current_date - 2,'00000000-0000-0000-0000-000000000001');
\echo 'monitor update / delete (expect UPDATE 0, DELETE 0):'
update generator_readings set notes = 'monitor was here';
delete from flags;
select 'monitor_left=' || (select count(*) from flags) || '/' || (select count(*) from generator_readings where notes = 'monitor was here');
select replace_all_data('{"entities":[]}'::jsonb);
select portal_accounts();
reset role;
delete from profiles where email = 'mon@x.com';
set role authenticated;
\echo '--- MANAGER'
set request.jwt.claims = '{"email":"boss@x.com"}';
update generator_readings set hours_reading = 12 returning hours_reading;
delete from deliveries returning liters;
insert into profiles values ('new@x.com','New','employee') returning email;
update flags set status='resolved', resolved_by='boss@x.com' returning status;
delete from days_off returning 'manager_removed_day_off=' || date;
insert into check_reviews (key,verdict) values ('Efficiency|2026-01-01|Gen A|','normal') returning 'check_answer_by=' || created_by;
update check_reviews set note='meter replaced' returning 'check_note=' || note;
update check_reviews set verdict='edit' returning 'check_answer_now=' || verdict;
insert into check_reviews (key,verdict) values ('k2','maybe');
insert into meter_faults (generator_id,start_date) values ('00000000-0000-0000-0000-000000000002',current_date - 3) returning 'meter_broken_by=' || created_by;
insert into meter_faults (generator_id,start_date,repaired_on) values ('00000000-0000-0000-0000-000000000002',current_date - 3,current_date - 5);
update meter_faults set repaired_on = current_date returning 'meter_repaired=' || (repaired_on is not null);
select actor, action, table_name, old_data->>'hours_reading' as old_h, new_data->>'hours_reading' as new_h from audit_log order by id;

\echo 'overlapping cycles (expect 1 error):'
insert into cycles (tank_id, code, start_date) values ('00000000-0000-0000-0000-000000000001','1_26','2026-01-01');
insert into cycles (tank_id, code, start_date, end_date) values ('00000000-0000-0000-0000-000000000001','2_26','2026-02-01','2026-02-28');
\echo 'reading remembers its tank:'
select tank_id as reading_tank from generator_readings limit 1;
\echo 'import with one bad row (expect error, nothing changed):'
select replace_all_data('{"entities":[{"id":"00000000-0000-0000-0000-0000000000a1","name":"T","category":"tank"}],"deliveries":[{"id":"00000000-0000-0000-0000-0000000000d1","date":"2026-01-05","tank_id":"00000000-0000-0000-0000-0000000000a1","liters":-5}]}'::jsonb);
select count(*) as entities_after_failed_import, (select count(*) from generator_readings) as readings_after_failed_import from entities;
\echo 'good import:'
select replace_all_data('{"entities":[{"id":"00000000-0000-0000-0000-0000000000a1","name":"T","category":"tank"},{"id":"00000000-0000-0000-0000-0000000000a2","name":"G","category":"generator","linked_tank_id":"00000000-0000-0000-0000-0000000000a1"}],"generator_readings":[{"id":"00000000-0000-0000-0000-0000000000b1","date":"2026-01-05","generator_id":"00000000-0000-0000-0000-0000000000a2","hours_reading":5}]}'::jsonb) as imported;
select count(*) as entities_after_import, (select tank_id from generator_readings) as imported_reading_tank, (select count(*) from profiles) as profiles_kept from entities;
select action, table_name from audit_log order by id desc limit 1;

\echo '--- ACCOUNTS (portal Users page)'
set request.jwt.claims = '{"email":"emp@x.com"}';
select portal_accounts();
set request.jwt.claims = '{"email":"boss@x.com"}';
select portal_account_add('Sam', 'Sam@X.com', 'employee', 'short');
select portal_account_add('Sam', 'Sam@X.com', 'employee', 'a-long-test-value');
select portal_account_add('Sam', 'sam@x.com', 'employee', 'a-long-test-value');
select 'accounts_after_add=' || jsonb_array_length(portal_accounts() -> 'accounts');
create temp table sam as select (a ->> 'id')::uuid as id from jsonb_array_elements(portal_accounts() -> 'accounts') a where a ->> 'email' = 'sam@x.com';
select portal_account_change((select id from sam), 'manager', null);
select 'role_after_change=' || role from profiles where email = 'sam@x.com';
select portal_account_change((select id from sam), 'monitor', null);
select 'role_then=' || role from profiles where email = 'sam@x.com';
select portal_account_change('00000000-0000-0000-0000-0000000000f1', 'monitor', null);
select portal_account_remove('00000000-0000-0000-0000-0000000000f1');
select portal_account_change('00000000-0000-0000-0000-0000000000f1', 'employee', null);
reset role;
select 'password_is_hashed=' || (encrypted_password = extensions.crypt('a-long-test-value', encrypted_password)) from auth.users where email = 'sam@x.com';
select 'identity_rows=' || count(*) from auth.identities i join auth.users u on u.id = i.user_id where u.email = 'sam@x.com' and i.provider = 'email';
set role authenticated;
select portal_account_remove((select id from sam));
reset role;
select 'left_after_remove=' || (select count(*) from profiles where email = 'sam@x.com') || '/' || (select count(*) from auth.users where email = 'sam@x.com');

\echo '--- KPI PAGE (portal Users page, "KPIs" line)'
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f2', 'Owner@X.com'), ('00000000-0000-0000-0000-0000000000f3', 'kim@x.com');
set role authenticated;
set request.jwt.claims = '{"email":"kim@x.com","sub":"00000000-0000-0000-0000-0000000000f3"}';
select 'kpi_before=' || portal_kpi_allowed();
\echo 'someone else touches the list (expect 3 errors):'
select portal_kpi_viewer_set('kim@x.com', true);
select * from portal_kpi_viewers_list();
select count(*) from portal_kpi_viewers;
set request.jwt.claims = '{"email":"owner@x.com","sub":"00000000-0000-0000-0000-0000000000f2"}';
select 'kpi_owner=' || portal_kpi_allowed();
select portal_kpi_viewer_set(' Kim@X.com ', true);
select portal_kpi_viewer_set('kim@x.com', true);
select 'kpi_list=' || string_agg(email, ',') from portal_kpi_viewers_list();
select portal_kpi_viewer_set('not an email', true);
set request.jwt.claims = '{"email":"kim@x.com","sub":"00000000-0000-0000-0000-0000000000f3"}';
select 'kpi_after=' || portal_kpi_allowed();
\echo 'the KPI page does not open the Online page (expect 1 error):'
select count(*) as online_rows from portal_presence_list();
set request.jwt.claims = '{"email":"owner@x.com","sub":"00000000-0000-0000-0000-0000000000f2"}';
select 'owner_online_rows=' || count(*) from portal_presence_list();
select portal_kpi_viewer_set('kim@x.com', false);
set request.jwt.claims = '{"email":"kim@x.com","sub":"00000000-0000-0000-0000-0000000000f3"}';
select 'kpi_taken_away=' || portal_kpi_allowed();
reset role;

\echo '--- NOTIFICATIONS (phones registered from the portal)'
set role authenticated;
set request.jwt.claims = '{"email":"emp@x.com"}';
select 'push_employee=' || push_allowed();
select save_push_subscription('https://push.example/emp', 'k', 'a');
set request.jwt.claims = '{"email":"nobody@x.com"}';
select 'push_stranger=' || push_allowed();
select save_push_subscription('https://push.example/nobody', 'k', 'a');
set request.jwt.claims = '{"email":"boss@x.com"}';
select 'push_manager=' || push_allowed();
select save_push_subscription('not-a-phone', 'k', 'a');
select save_push_subscription('https://push.example/boss', 'k', 'a');
select save_push_subscription('https://push.example/boss', 'k2', 'a2');
select count(*) from push_subscriptions;
\echo '--- ALERTS TO THE TEAM'
select 'alert_sent=' || (send_team_alert(' Service overdue ', 'Gen A: 25 h') ->> 'title');
select send_team_alert('Service overdue', '');
insert into team_alerts (title, body, created_by) values ('x', 'y', 'emp@x.com');
set request.jwt.claims = '{"email":"emp@x.com"}';
select 'alert_employee=' || title || '/' || created_by from team_alerts;
select send_team_alert('From an employee', 'x');
set request.jwt.claims = '{"email":"nobody@x.com"}';
select 'alert_stranger=' || count(*) from team_alerts;
set request.jwt.claims = '{"email":"boss@x.com"}';
select count(*) from alerts_sent;
reset role;
select 'phones=' || count(*) || '/' || min(email) || '/' || min(p256dh) from push_subscriptions where email <> 'emp@x.com';
select 'employee_phones=' || count(*) from push_subscriptions where email = 'emp@x.com';
