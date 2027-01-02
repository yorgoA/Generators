#!/bin/bash
# Checks the employee / manager rights of supabase/schema.sql on a throwaway local Postgres.
# Needs Postgres installed (brew install postgresql). Usage: bash tests/run-rights-test.sh
set -e
cd "$(dirname "$0")/.."
export LC_ALL=C LANG=C
T=$(mktemp -d)
initdb -D "$T/pg" -U postgres -A trust --locale=C -E UTF8 >/dev/null
pg_ctl -D "$T/pg" -o "-p 54329 -k $T -c listen_addresses=''" -l "$T/pg.log" -w start >/dev/null
trap 'pg_ctl -D "$T/pg" -m fast stop >/dev/null; rm -rf "$T"' EXIT
export PGHOST=$T PGPORT=54329 PGUSER=postgres PGOPTIONS='-c client_min_messages=warning'
# Stand-ins for what Supabase provides: the two roles and auth.jwt()
psql -q -c "create role anon nologin; create role authenticated nologin; create schema auth;
  create function auth.jwt() returns jsonb language sql stable as \$\$ select nullif(current_setting('request.jwt.claims', true),'')::jsonb \$\$;
  create function auth.uid() returns uuid language sql stable as \$\$ select nullif(auth.jwt() ->> 'sub','')::uuid \$\$;
  grant usage on schema auth to authenticated, anon;
  create schema extensions; create extension pgcrypto schema extensions;
  create table auth.users (instance_id uuid, id uuid primary key, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz,
    raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
    confirmation_token text, recovery_token text, email_change_token_new text, email_change text);
  create table auth.identities (id uuid primary key, user_id uuid references auth.users(id) on delete cascade, provider_id text, identity_data jsonb,
    provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'boss@x.com');"
# The portal's owner account (portal_owner) becomes owner@x.com for the test.
schema() { sed -e "s/YOUR_EMAIL_HERE/boss@x.com/" -e "s/lower(u.email) = '[^']*'/lower(u.email) = 'owner@x.com'/" supabase/schema.sql; }
schema | psql -q -v ON_ERROR_STOP=1
schema | psql -q -v ON_ERROR_STOP=1   # must be safe to run twice
OUT=$(psql -f tests/rights.sql 2>&1)
echo "$OUT"
fail=0
check() { if echo "$OUT" | grep -q -- "$1"; then echo "PASS  $2"; else echo "FAIL  $2"; fail=1; fi; }
echo; echo "== Result =="
check 'row-level security policy for table "deliveries"' "stranger cannot add"
check 'stamped_as.*emp@x.com\|emp@x.com' "employee entry is stamped with their own email"
check 'UPDATE 0' "employee cannot change"
check 'DELETE 0' "employee cannot delete"
check 'row-level security policy for table "entities"' "employee cannot add a site"
check 'row-level security policy for table "profiles"' "employee cannot add a user"
check 'deliveries_liters_check' "negative litres refused"
check 'tank_readings_date_check' "future date refused"
check 'generator_readings_date_generator_id_key' "duplicate day refused"
check 'boss@x.com | update | generator_readings | 10    | 12' "manager correction recorded in history"
check 'boss@x.com | delete | deliveries' "manager deletion recorded in history"
check 'profiles_visible_to_employee' "employee profile query runs"
check 'Only a manager can import data' "employee cannot import"
check 'monitor_sees=2/3' "monitor reads the data and the user list"
check 'monitor_history_readable=true' "monitor reads the change history"
check 'row-level security policy for table "flags"' "monitor cannot report a problem"
check 'row-level security policy for table "tank_readings"' "monitor cannot add a reading"
check 'monitor_left=1/0' "monitor cannot change or delete"
check 'role_then=monitor' "manager gives the monitor role"
check 'day_off_by=emp@x.com' "employee marks a day off, stamped with their own email"
check 'days_off_after_employee_delete=1' "employee cannot remove a day off"
check 'row-level security policy for table "days_off"' "monitor cannot mark a day off"
check 'manager_removed_day_off=' "manager removes a day off"
check 'boss@x.com | delete | days_off' "day off removal recorded in history"
check 'row-level security policy for table "check_reviews"' "employee cannot answer a check"
check 'check_answer_by=boss@x.com' "manager answers a check, stamped with their own email"
check 'check_note=meter replaced' "manager adds a note to the answer"
check 'check_answer_now=edit' "manager changes the answer"
check 'check_reviews_verdict_check' "unknown answer refused"
check 'row-level security policy for table "meter_faults"' "employee cannot mark a meter as broken"
check 'meter_broken_by=boss@x.com' "manager marks a meter as broken, stamped with their own email"
check 'meter_faults_dates_check' "repair before the breakdown refused"
check 'meter_repaired=true' "manager marks the meter as repaired"
check 'cycles_no_overlap' "overlapping cycles refused"
check 'deliveries_liters_check' "bad import refused"
check ' import | all data' "import recorded once in history"
check 'Only a manager can manage accounts' "employee cannot manage accounts"
check 'accounts_after_add=2' "manager adds an account"
check 'password_is_hashed=true' "password is stored hashed and matches"
check 'identity_rows=1' "new account can sign in with email"
check 'at least 10 characters' "short password refused"
check 'already has an account' "same email twice refused"
check 'role_after_change=manager' "manager changes a role"
check 'cannot remove your own account' "manager cannot remove themself"
check 'cannot take the manager role away from yourself' "manager cannot demote themself"
check 'left_after_remove=0/0' "removed account loses access and sign-in"
check 'kpi_before=false' "KPI page closed to someone not on the list"
check 'permission denied for table portal_kpi_viewers' "KPI list cannot be read directly"
[ "$(echo "$OUT" | grep -c 'Not allowed')" = 3 ] && echo "PASS  only the owner account changes or reads the KPI list, and sees who is online" || { echo "FAIL  only the owner account changes or reads the KPI list, and sees who is online"; fail=1; }
check 'kpi_owner=true' "owner account sees the KPI page"
check 'kpi_list=kim@x.com' "owner account puts someone on the KPI list, once"
check 'An email is needed' "KPI list refuses what is not an email"
check 'kpi_after=true' "someone on the list sees the KPI page"
check 'owner_online_rows=' "owner account still sees who is online"
check 'kpi_taken_away=false' "owner account takes someone off the KPI list"
check 'push_employee=true' "employee is offered notifications"
check 'employee_phones=1' "employee registers a phone"
check 'Notifications are not for this account' "stranger cannot register a phone"
check 'push_stranger=false' "stranger is not offered notifications"
check 'push_manager=true' "manager is offered notifications"
check 'This is not a phone subscription' "a wrong phone address is refused"
check 'phones=1/boss@x.com/k2' "manager registers a phone once, under their own email"
check 'permission denied for table push_subscriptions' "nobody reads the phones from a browser"
check 'permission denied for table alerts_sent' "nobody reads the sent list from a browser"
check 'alert_sent=Service overdue' "manager sends an alert to the team"
check 'An alert needs a title' "an empty alert is refused"
check 'permission denied for table team_alerts' "nobody writes an alert directly"
check 'alert_employee=Service overdue/boss@x.com' "employee reads the alert, signed by the manager"
check 'Only a manager can send an alert' "employee cannot send an alert"
check 'alert_stranger=0' "stranger reads no alert"
echo; echo "== Device check =="
if psql -q -f tests/device-check.sql > "$T/device" 2>&1; then echo "PASS  the device check's test ran to its end"; else echo "FAIL  the device check's test stopped"; fail=1; fi
grep . "$T/device"
if grep -q '^FAIL\|ERROR' "$T/device"; then fail=1; fi
echo; echo "== Employee view =="
if psql -q -f tests/employee-view.sql > "$T/view" 2>&1; then echo "PASS  the employee view's test ran to its end"; else echo "FAIL  the employee view's test stopped"; fail=1; fi
grep . "$T/view"
if grep -q '^FAIL\|ERROR' "$T/view"; then fail=1; fi
schema | psql -q -v ON_ERROR_STOP=1
if [ "$(psql -Atc 'select mode from portal_device_switch')" = invite ]; then echo "PASS  running schema.sql again leaves the switch where it is"; else echo "FAIL  running schema.sql again leaves the switch where it is"; fail=1; fi
[ $fail = 0 ] && echo "ALL RIGHTS TESTS PASSED" || { echo "SOME TESTS FAILED"; exit 1; }
