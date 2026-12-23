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
  grant usage on schema auth to authenticated, anon;"
sed "s/YOUR_EMAIL_HERE/boss@x.com/" supabase/schema.sql | psql -q -v ON_ERROR_STOP=1
sed "s/YOUR_EMAIL_HERE/boss@x.com/" supabase/schema.sql | psql -q -v ON_ERROR_STOP=1   # must be safe to run twice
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
check 'cycles_no_overlap' "overlapping cycles refused"
check 'deliveries_liters_check' "bad import refused"
check ' import | all data' "import recorded once in history"
[ $fail = 0 ] && echo "ALL RIGHTS TESTS PASSED" || { echo "SOME TESTS FAILED"; exit 1; }
