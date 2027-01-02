-- Generators app: database + access rights.
-- Run once in Supabase: SQL Editor > New query > paste everything > Run.
-- BEFORE running: replace YOUR_EMAIL_HERE (last lines) with your own Google email.
-- Safe to run again later: it only adds what is missing.

create extension if not exists pgcrypto;
create extension if not exists btree_gist;   -- needed to forbid overlapping cycles

-- People allowed in, and their role ------------------------------------------
create table if not exists profiles (
  email      text primary key check (email = lower(email)),
  full_name  text,
  role       text not null check (role in ('employee', 'monitor', 'manager')),
  created_at timestamptz not null default now()
);

-- Monitor was added later: a database made before it gets the wider list of roles here.
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('employee', 'monitor', 'manager'));

create or replace function app_email() returns text
language sql stable as $$ select lower(auth.jwt() ->> 'email') $$;

-- ---- The device check ----------------------------------------------------------
-- One check by the person's own device, after the password.
--
-- The portal signs people in with one password. With this, the password alone is no longer
-- enough: after it, the person's own phone or computer must answer once (Face ID, fingerprint
-- or the computer's PIN). The portal asks, this app's server checks the answer
-- (api/portal/device) and writes here "this session passed".
--
-- The switch (portal_device_switch.mode) has three positions:
--   'off'       nothing changes for anyone. It starts there.
--   'invite'    the portal offers people to set up their device; nothing is refused yet.
--   'required'  a session that did not pass is refused everything in this app.
-- Only the portal's owner account changes it (portal_second_step_set, further down), from the
-- portal's Users page, and 'required' can only be set from a session that has itself passed the
-- check (so the owner cannot lock themselves out by turning it on). In an emergency it is turned
-- off from the SQL editor:
--   update public.portal_device_switch set mode = 'off' where id;
--
-- Who must pass: everyone. Where it is refused: in app_role() just below, which every access right
-- of this file asks. A session that did not pass has no role, so it reads and writes nothing.
-- A NEW TABLE OR FUNCTION MUST ASK app_role() TOO (tests/device-check.sql tries every table).
--
-- "Unblock" (portal_device_passes): a manager lets one person in with the password alone until
-- a given time (the end of the day), for someone who forgot their PIN or changed phone.
--
-- The five tables are closed: row level security on and no rule, so a browser can never read or
-- change them. Only this app's server (secret key) and the functions of this file touch them.
-- The fuel station and Electricity have the same five; none reads another's.

create table if not exists public.portal_device_switch (
  id         boolean primary key default true check (id),
  mode       text not null default 'off' check (mode in ('off', 'invite', 'required')),
  changed_at timestamptz not null default now(),
  changed_by uuid
);
insert into public.portal_device_switch (id) values (true) on conflict do nothing;

-- The devices a person has set up: the public half of each device's key.
create table if not exists public.portal_device_keys (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  credential_id text not null unique,
  public_key    text not null,
  counter       bigint not null default 0,
  transports    text[] not null default '{}',
  label         text not null default '',
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists portal_device_keys_user on public.portal_device_keys (user_id);

-- The one-time numbers this app gives the portal: one per try, for one session, two minutes.
create table if not exists public.portal_device_nonces (
  nonce      text primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null,
  purpose    text not null check (purpose in ('setup', 'confirm')),
  expires_at timestamptz not null
);

-- The sessions that passed the check.
create table if not exists public.portal_device_sessions (
  session_id   uuid primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  confirmed_at timestamptz not null default now()
);
create index if not exists portal_device_sessions_user on public.portal_device_sessions (user_id);

-- "Unblock": the password alone is enough for this person until valid_until.
create table if not exists public.portal_device_passes (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  valid_until timestamptz not null,
  given_by    uuid,
  given_at    timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['portal_device_switch', 'portal_device_keys', 'portal_device_nonces', 'portal_device_sessions', 'portal_device_passes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on public.%I to service_role', t);
    end if;
  end loop;
end $$;

-- "Is this session refused for not having passed the check?" False while the switch is not on
-- 'required', for a session that passed, and for a person who was unblocked. Anyone else is
-- refused, an account that is not on this app's list included.
create or replace function public.second_step_missing()
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  return
    exists (select 1 from public.portal_device_switch s where s.mode = 'required')
    and not exists (
      select 1 from public.portal_device_sessions d
      where d.user_id = auth.uid() and d.session_id::text = (auth.jwt() ->> 'session_id')
    )
    and not exists (
      select 1 from public.portal_device_passes x
      where x.user_id = auth.uid() and x.valid_until > now()
    );
end $$;
revoke all on function public.second_step_missing() from public, anon;
grant execute on function public.second_step_missing() to authenticated;

-- ---- Employee view -------------------------------------------------------------
-- The portal's owner sees the site exactly as an employee does, to try a change. The switch is on
-- the portal. While it is on, this database gives the owner an employee's rights and nothing more:
-- what an employee cannot read or save, the owner cannot either. It is not a matter of screens only.
--
--   * The account's real role (profiles.role) is never changed. What is kept here is a note: "this
--     sign-in is in employee view until ...". Switching back looks at the real role, so the owner
--     can always come back, and the view ends by itself after two hours whatever happens.
--   * One sign-in at a time: the same person's phone, signed in on its own, stays manager.
--   * Only the portal's owner account can turn it on, and it only ever takes rights away.
--   * What is saved meanwhile is REAL, under the owner's name.
--
-- Where it is applied: in app_role() just below, and in the answers given to the portal's own pages
-- (portal_owner() and portal_kpi_allowed(), further down, with the switch itself).
-- The table is closed: row level security on and no rule. Only the functions of this file touch it.
create table if not exists public.portal_employee_views (
  session_id uuid primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  until      timestamptz not null
);
alter table public.portal_employee_views enable row level security;
revoke all on public.portal_employee_views from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.portal_employee_views to service_role;
  end if;
end $$;

-- "Is this sign-in in employee view right now?"
create or replace function public.employee_view_on()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return exists (
    select 1 from public.portal_employee_views v
    where v.user_id = auth.uid()
      and v.session_id::text = (auth.jwt() ->> 'session_id')
      and v.until > now()
  );
end $$;
revoke all on function public.employee_view_on() from public, anon;
grant execute on function public.employee_view_on() to authenticated;

-- Role of the signed-in person. Null = no access: not on the list, or the device check is
-- required and this session did not pass it. A manager in employee view is an employee.
create or replace function app_role() returns text
language sql stable security definer set search_path = public as $$
  select case when role = 'manager' and public.employee_view_on() then 'employee' else role end
  from profiles where email = lower(auth.jwt() ->> 'email') and not public.second_step_missing()
$$;

-- Data ------------------------------------------------------------------------
create table if not exists entities (            -- tanks and generators (Entity_Master)
  id                  uuid primary key default gen_random_uuid(),
  name                text not null unique,
  category            text not null check (category in ('tank', 'generator')),
  linked_tank_id      uuid references entities(id),
  capacity_kw         numeric check (capacity_kw >= 0),       -- generators
  oil_interval_h      numeric default 300,
  marwaha_interval_h  numeric default 730,
  sebabet_interval_h  numeric default 1000,
  capacity_l          numeric check (capacity_l >= 0),        -- tanks: size of the tank
  reorder_level_l     numeric check (reorder_level_l >= 0),   -- tanks: "order diesel" alert level
  active              boolean not null default true
);

create table if not exists cycles (
  id             uuid primary key default gen_random_uuid(),
  tank_id        uuid not null references entities(id),
  code           text not null,                  -- e.g. 3_26
  month          text,
  year           int,
  start_date     date not null,
  end_date       date,
  status         text not null default 'Open' check (status in ('Open', 'Closed')),
  opening_stock  numeric,                        -- optional override
  physical_check numeric,                        -- measured stock at cycle end
  unique (tank_id, code),
  check (end_date is null or end_date >= start_date),
  -- two cycles of the same tank can never cover the same day
  constraint cycles_no_overlap exclude using gist (tank_id with =, daterange(start_date, coalesce(end_date, 'infinity'::date), '[]') with &&)
);

create table if not exists tank_readings (       -- daily diesel level per tank
  id           uuid primary key default gen_random_uuid(),
  date         date not null check (date <= current_date + 1),
  tank_id      uuid not null references entities(id),
  diesel_level numeric not null check (diesel_level >= 0),
  created_by   text default app_email(),
  created_at   timestamptz not null default now(),
  unique (date, tank_id)
);

create table if not exists generator_readings (  -- daily meters per generator
  id            uuid primary key default gen_random_uuid(),
  date          date not null check (date <= current_date + 1),
  generator_id  uuid not null references entities(id),
  tank_id       uuid references entities(id),   -- tank the generator was on that day (filled automatically)
  hours_reading numeric check (hours_reading >= 0),
  kwh_reading   numeric check (kwh_reading >= 0),
  notes         text,
  created_by    text default app_email(),
  created_at    timestamptz not null default now(),
  unique (date, generator_id),
  check (hours_reading is not null or kwh_reading is not null)
);

create table if not exists deliveries (
  id              uuid primary key default gen_random_uuid(),
  date            date not null check (date <= current_date + 1),
  tank_id         uuid not null references entities(id),
  liters          numeric not null check (liters > 0),
  price_per_liter numeric check (price_per_liter >= 0),
  reference       text,
  created_by      text default app_email(),
  created_at      timestamptz not null default now()
);

create table if not exists services (
  id                 uuid primary key default gen_random_uuid(),
  date               date not null check (date <= current_date + 1),
  generator_id       uuid not null references entities(id),
  service_type       text not null,
  hours_at_service   numeric,
  oil_added_l        numeric,
  notes              text,
  hours_before_reset numeric,
  created_by         text default app_email(),
  created_at         timestamptz not null default now()
);

create table if not exists flags (               -- "report a problem" from the team
  id          uuid primary key default gen_random_uuid(),
  date        date,
  entity_id   uuid references entities(id) on delete set null,
  message     text not null,
  status      text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by text,
  created_by  text default app_email(),
  created_at  timestamptz not null default now()
);

create table if not exists days_off (            -- a day when no reading was taken at a site (day off, holiday)
  id          uuid primary key default gen_random_uuid(),
  date        date not null check (date <= current_date + 1),
  tank_id     uuid not null references entities(id) on delete cascade,
  created_by  text default app_email(),
  created_at  timestamptz not null default now(),
  unique (date, tank_id)
);

create table if not exists check_reviews (       -- a manager's answer to a line of the Checks page
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,                -- which line: kind | date | where | detail
  verdict     text not null check (verdict in ('normal', 'edit')),
  note        text,                                -- why it is normal, or what to correct, in the manager's words
  created_by  text default app_email(),
  created_at  timestamptz not null default now()
);

create table if not exists meter_faults (        -- days when a generator's kWh meter is broken: its energy is estimated from its hours
  id           uuid primary key default gen_random_uuid(),
  generator_id uuid not null references entities(id) on delete cascade,
  start_date   date not null,                      -- first day the meter shows wrong values
  repaired_on  date,                               -- first day it reads right again; empty while it is still broken
  usual_kw     numeric check (usual_kw > 0),       -- output to estimate with; empty = the generator's own usual output
  note         text,
  created_by   text default app_email(),
  created_at   timestamptz not null default now(),
  constraint meter_faults_dates_check check (repaired_on is null or repaired_on > start_date)
);

alter table check_reviews add column if not exists note text;
alter table generator_readings add column if not exists tank_id uuid references entities(id);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cycles_no_overlap') then
    alter table cycles add constraint cycles_no_overlap exclude using gist (tank_id with =, daterange(start_date, coalesce(end_date, 'infinity'::date), '[]') with &&);
  end if;
end $$;

-- A reading remembers its tank, so moving a generator later does not rewrite history.
create or replace function stamp_reading_tank() returns trigger
language plpgsql as $$
begin
  if new.tank_id is null then
    select linked_tank_id into new.tank_id from entities where id = new.generator_id;
  end if;
  return new;
end $$;
drop trigger if exists stamp_tank on generator_readings;
create trigger stamp_tank before insert on generator_readings for each row execute function stamp_reading_tank();

-- Change history: every correction or deletion is recorded, automatically ----
create table if not exists audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      text,
  action     text not null,
  table_name text not null,
  row_id     text,
  old_data   jsonb,
  new_data   jsonb
);

create or replace function audit_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.skip_audit', true) = '1' then return null; end if;  -- bulk import: logged once instead
  insert into audit_log (actor, action, table_name, row_id, old_data, new_data)
  values (coalesce(app_email(), 'system'), lower(tg_op), tg_table_name,
          coalesce(to_jsonb(old) ->> 'id', to_jsonb(old) ->> 'email'),
          to_jsonb(old), case when tg_op = 'UPDATE' then to_jsonb(new) end);
  return null;
end $$;

-- "Entered by" is always the signed-in person (an employee cannot fake it).
create or replace function stamp_author() returns trigger
language plpgsql as $$
begin
  if new.created_by is null or app_role() is distinct from 'manager' then
    new.created_by := coalesce(app_email(), new.created_by);
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['tank_readings','generator_readings','deliveries','services','flags','days_off','check_reviews','meter_faults'] loop
    execute format('drop trigger if exists stamp on %I', t);
    execute format('create trigger stamp before insert on %I for each row execute function stamp_author()', t);
  end loop;
end $$;

-- Access rights ---------------------------------------------------------------
-- Everyone on the list can read the data.
-- Employee: can ADD readings, deliveries, services, problem reports and days off. Nothing else.
-- Manager: can add, change and delete everything, and read the change history.
-- Monitor: reads everything a manager reads (user list and change history included). Changes nothing.
do $$
declare t text;
begin
  foreach t in array array['profiles','entities','cycles','tank_readings','generator_readings','deliveries','services','flags','days_off','check_reviews','meter_faults'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists read_all on %I', t);
    execute format('drop policy if exists add_rows on %I', t);
    execute format('drop policy if exists manager_update on %I', t);
    execute format('drop policy if exists manager_delete on %I', t);
    -- "(select ...)": asked once per read, not once per row.
    execute format('create policy read_all on %I for select to authenticated using ((select app_role()) is not null)', t);
    execute format('create policy manager_update on %I for update to authenticated using (app_role() = ''manager'') with check (app_role() = ''manager'')', t);
    execute format('create policy manager_delete on %I for delete to authenticated using (app_role() = ''manager'')', t);
    execute format('drop trigger if exists audit on %I', t);
    execute format('create trigger audit after update or delete on %I for each row execute function audit_change()', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
  foreach t in array array['tank_readings','generator_readings','deliveries','services','flags','days_off'] loop
    execute format('create policy add_rows on %I for insert to authenticated with check (app_role() in (''employee'',''manager''))', t);
  end loop;
  foreach t in array array['profiles','entities','cycles','check_reviews','meter_faults'] loop
    execute format('create policy add_rows on %I for insert to authenticated with check (app_role() = ''manager'')', t);
  end loop;
end $$;

-- The user list is for managers and monitors; everyone else only sees their own line.
drop policy if exists read_all on profiles;
create policy read_all on profiles for select to authenticated
  using (app_role() in ('manager', 'monitor') or (app_role() is not null and email = app_email()));

alter table audit_log enable row level security;
drop policy if exists read_manager on audit_log;
create policy read_manager on audit_log for select to authenticated using (app_role() in ('manager', 'monitor'));
grant select on audit_log to authenticated;
revoke all on audit_log from anon;

-- Import / restore: replaces all the data in ONE transaction. If anything in the
-- file is refused, nothing is changed. Manager only. The user list is not touched.
create or replace function replace_all_data(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n jsonb;
begin
  if app_role() is distinct from 'manager' then
    raise exception 'Only a manager can import data.' using errcode = '42501';
  end if;
  perform set_config('app.skip_audit', '1', true);
  delete from check_reviews where true;
  delete from meter_faults where true;
  delete from days_off where true;
  delete from flags where true;
  delete from services where true;
  delete from deliveries where true;
  delete from generator_readings where true;
  delete from tank_readings where true;
  delete from cycles where true;
  update entities set linked_tank_id = null where true;
  delete from entities where true;

  insert into entities (id, name, category, linked_tank_id, capacity_kw, oil_interval_h, marwaha_interval_h, sebabet_interval_h, capacity_l, reorder_level_l, active)
  select id, name, category, linked_tank_id, capacity_kw, coalesce(oil_interval_h, 300), coalesce(marwaha_interval_h, 730), coalesce(sebabet_interval_h, 1000), capacity_l, reorder_level_l, coalesce(active, true)
  from jsonb_populate_recordset(null::entities, coalesce(p -> 'entities', '[]'));

  insert into cycles (id, tank_id, code, month, year, start_date, end_date, status, opening_stock, physical_check)
  select id, tank_id, code, month, year, start_date, end_date, coalesce(status, 'Open'), opening_stock, physical_check
  from jsonb_populate_recordset(null::cycles, coalesce(p -> 'cycles', '[]'));

  insert into tank_readings (id, date, tank_id, diesel_level, created_by, created_at)
  select id, date, tank_id, diesel_level, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::tank_readings, coalesce(p -> 'tank_readings', '[]'));

  insert into generator_readings (id, date, generator_id, tank_id, hours_reading, kwh_reading, notes, created_by, created_at)
  select id, date, generator_id, tank_id, hours_reading, kwh_reading, notes, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::generator_readings, coalesce(p -> 'generator_readings', '[]'));

  insert into deliveries (id, date, tank_id, liters, price_per_liter, reference, created_by, created_at)
  select id, date, tank_id, liters, price_per_liter, reference, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::deliveries, coalesce(p -> 'deliveries', '[]'));

  insert into services (id, date, generator_id, service_type, hours_at_service, oil_added_l, notes, hours_before_reset, created_by, created_at)
  select id, date, generator_id, service_type, hours_at_service, oil_added_l, notes, hours_before_reset, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::services, coalesce(p -> 'services', '[]'));

  insert into flags (id, date, entity_id, message, status, resolved_by, created_by, created_at)
  select id, date, entity_id, message, coalesce(status, 'open'), resolved_by, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::flags, coalesce(p -> 'flags', '[]'));

  insert into days_off (id, date, tank_id, created_by, created_at)
  select id, date, tank_id, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::days_off, coalesce(p -> 'days_off', '[]'));

  insert into check_reviews (id, key, verdict, note, created_by, created_at)
  select id, key, verdict, note, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::check_reviews, coalesce(p -> 'check_reviews', '[]'));

  insert into meter_faults (id, generator_id, start_date, repaired_on, usual_kw, note, created_by, created_at)
  select id, generator_id, start_date, repaired_on, usual_kw, note, coalesce(created_by, 'import'), coalesce(created_at, now())
  from jsonb_populate_recordset(null::meter_faults, coalesce(p -> 'meter_faults', '[]'));

  n := jsonb_build_object('entities', (select count(*) from entities), 'cycles', (select count(*) from cycles),
    'generator_readings', (select count(*) from generator_readings), 'tank_readings', (select count(*) from tank_readings),
    'deliveries', (select count(*) from deliveries), 'services', (select count(*) from services));
  perform set_config('app.skip_audit', '', true);
  insert into audit_log (actor, action, table_name, new_data) values (app_email(), 'import', 'all data', n);
  return n;
end $$;
revoke all on function replace_all_data(jsonb) from public, anon;
grant execute on function replace_all_data(jsonb) to authenticated;

-- Accounts, for the portal's "Users" page ----------------------------------------
-- The portal manages the accounts of every app from one place. It reaches these functions
-- through the routes in api/portal, with the session of the person using it. Manager only.
-- An account = a sign-in (email + password) plus a line in profiles (name + role).
create or replace function portal_manager() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'manager' then
    raise exception 'Only a manager can manage accounts.' using errcode = '42501';
  end if;
end $$;

create or replace function portal_accounts() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  perform portal_manager();
  return jsonb_build_object('me', app_email(), 'accounts', (
    select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', lower(u.email), 'name', coalesce(p.full_name, ''), 'role', p.role)
                              order by lower(coalesce(p.full_name, p.email))), '[]'::jsonb)
    from auth.users u join profiles p on p.email = lower(u.email)));
end $$;

create or replace function portal_account_add(p_name text, p_email text, p_role text, p_password text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
begin
  perform portal_manager();
  if coalesce(trim(p_name), '') = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'A name and a valid email are needed.'; end if;
  if p_role not in ('employee', 'monitor', 'manager') then raise exception 'Choose the kind of account.'; end if;
  if length(coalesce(p_password, '')) < 10 then raise exception 'The password needs at least 10 characters.'; end if;
  select id into v_id from auth.users where lower(email) = v_email;
  if v_id is not null and exists (select 1 from profiles where email = v_email) then
    raise exception 'This email already has an account here.';
  end if;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
            crypt(p_password, gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('email_verified', true), now(), now(),
            '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text,
            jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
            'email', now(), now(), now());
  else -- a sign-in without access (removed earlier, or never listed): it gets the new password
    update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = v_id;
  end if;
  insert into profiles (email, full_name, role) values (v_email, trim(p_name), p_role)
  on conflict (email) do update set full_name = excluded.full_name, role = excluded.role;
end $$;

create or replace function portal_account_change(p_id uuid, p_role text, p_password text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_email text;
begin
  perform portal_manager();
  select lower(email) into v_email from auth.users where id = p_id;
  if v_email is null or not exists (select 1 from profiles where email = v_email) then raise exception 'Unknown account.'; end if;
  if p_password is not null and length(p_password) < 10 then raise exception 'The password needs at least 10 characters.'; end if;
  if p_role is not null and p_role not in ('employee', 'monitor', 'manager') then raise exception 'Unknown role.'; end if;
  if p_role <> 'manager' and v_email = app_email() then raise exception 'You cannot take the manager role away from yourself.'; end if;
  if p_password is not null then
    update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = p_id;
  end if;
  if p_role is not null then update profiles set role = p_role where email = v_email; end if;
end $$;

create or replace function portal_account_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
declare v_email text;
begin
  perform portal_manager();
  select lower(email) into v_email from auth.users where id = p_id;
  if v_email is null then raise exception 'Unknown account.'; end if;
  if v_email = app_email() then raise exception 'You cannot remove your own account.'; end if;
  delete from profiles where email = v_email;  -- no access any more; what the person recorded stays
  delete from auth.users where id = p_id;      -- and no sign-in
end $$;

do $$
declare f text;
begin
  foreach f in array array['portal_manager()', 'portal_accounts()', 'portal_account_add(text, text, text, text)',
                           'portal_account_change(uuid, text, text)', 'portal_account_remove(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---- Who is online ---------------------------------------------------------
-- Who is online, for the portal's "Online" page.
--
-- Every signed-in browser that has the app open says "I am here" about once a minute
-- (portal_presence_ping). One line per person, holding the last time they were seen.
--
-- Only ONE account may read it: the email written in portal_owner_account() below. To change who that
-- is, change the email there and run this file again. Nobody else can read the table, not even
-- an owner or a manager: it has row level security on and no rule, so the only ways in are the
-- two functions.
--
-- Safe to run more than once, and before or after the app is updated.

-- The ONE account the portal keeps its owner pages for. The email is written here and nowhere else.
-- Only for the functions of this file: it says who the person is, whatever the employee view.
create or replace function public.portal_owner_account()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from auth.users u where u.id = auth.uid() and lower(u.email) = 'yorgoaoun5@hotmail.com'
  ) and not public.second_step_missing();
$$;

-- "May this person open the owner's pages?" The Online page and the KPI page both ask this
-- function. Not in employee view: an employee does not have them.
create or replace function public.portal_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.portal_owner_account() and not public.employee_view_on();
$$;

create table if not exists public.portal_presence (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  email     text not null,
  last_seen timestamptz not null default now()
);

alter table public.portal_presence enable row level security;
revoke all on public.portal_presence from public, anon, authenticated;

-- "I am here": the person signed in, now. The email and the time come from the database, so
-- nobody can say it for someone else or for another time.
create or replace function public.portal_presence_ping()
returns void
language sql
security definer
set search_path = public, auth
as $$
  insert into public.portal_presence (user_id, email, last_seen)
  select u.id, lower(u.email), now() from auth.users u where u.id = auth.uid()
  on conflict (user_id) do update set email = excluded.email, last_seen = excluded.last_seen;
$$;

-- Everyone's last time seen, for the one account allowed to look.
create or replace function public.portal_presence_list()
returns table (email text, last_seen timestamptz)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.portal_owner() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query select p.email, p.last_seen from public.portal_presence p order by p.last_seen desc;
end $$;

revoke all on function public.portal_owner_account() from public, anon, authenticated;
revoke all on function public.portal_owner() from public, anon;
revoke all on function public.portal_presence_ping() from public, anon;
revoke all on function public.portal_presence_list() from public, anon;
grant execute on function public.portal_owner() to authenticated;
grant execute on function public.portal_presence_ping() to authenticated;
grant execute on function public.portal_presence_list() to authenticated;

-- ---- The switch of the employee view -------------------------------------------
-- See "Employee view", at the top of this file.
--
-- For the portal: may this person switch, and is this sign-in switched now (until when)?
-- `may` stays true in employee view: it is the real role that counts.
create or replace function public.portal_employee_view()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'may', public.portal_owner_account()
           and exists (select 1 from public.profiles p where p.email = public.app_email() and p.role = 'manager'),
    'until', (
      select v.until from public.portal_employee_views v
      where v.user_id = auth.uid()
        and v.session_id::text = (auth.jwt() ->> 'session_id')
        and v.until > now()
    )
  );
$$;

-- The switch, for the sign-in that asks. On: for two hours from now; answers when it ends. Off:
-- always accepted.
create or replace function public.portal_employee_view_set(p_on boolean)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_until timestamptz;
begin
  -- This sign-in's note, and those of anyone that are over.
  delete from public.portal_employee_views v
  where v.until <= now() or (v.user_id = auth.uid() and v.session_id = v_session);
  if p_on is not true then
    return null;
  end if;

  if v_session is null or (public.portal_employee_view() ->> 'may')::boolean is not true then
    raise exception 'Only the owner can switch to employee view.' using errcode = '42501';
  end if;
  insert into public.portal_employee_views (session_id, user_id, until)
  values (v_session, auth.uid(), now() + interval '2 hours')
  on conflict (session_id) do update set user_id = excluded.user_id, until = excluded.until
  returning until into v_until;
  return v_until;
end $$;

revoke all on function public.portal_employee_view() from public, anon;
revoke all on function public.portal_employee_view_set(boolean) from public, anon;
grant execute on function public.portal_employee_view() to authenticated;
grant execute on function public.portal_employee_view_set(boolean) to authenticated;

-- ---- The switch of the device check ------------------------------------------
-- Changes portal_device_switch (at the top of this file), for the portal's owner account only.
create or replace function public.portal_second_step_set(p_mode text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.portal_owner() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off', 'invite', 'required') then
    raise exception 'The switch is off, invite or required.' using errcode = '22023';
  end if;
  if p_mode = 'required' and not exists (
    select 1 from public.portal_device_sessions d
    where d.user_id = auth.uid() and d.session_id::text = (auth.jwt() ->> 'session_id')
  ) then
    raise exception 'Confirm on your own device first, then turn this on.' using errcode = '42501';
  end if;
  -- "where id": Supabase refuses an update without a where clause from the app's connections.
  update public.portal_device_switch set mode = p_mode, changed_at = now(), changed_by = auth.uid() where id;
end $$;
revoke all on function public.portal_second_step_set(text) from public, anon;
grant execute on function public.portal_second_step_set(text) to authenticated;

-- ---- Who may see the KPI page -----------------------------------------------
-- The portal's KPI page is for the account written in portal_owner_account() above, and for the people
-- that account puts on this list from the portal's Users page ("KPIs" line). One line per email.
--
-- Being on the list only opens the KPI page. What the person reads there is still what their
-- own account in this app may read.
--
-- Nobody can read or change the list directly: it has row level security on and no rule, so
-- the only ways in are the three functions.

create table if not exists public.portal_kpi_viewers (
  email    text primary key,
  added_at timestamptz not null default now()
);

alter table public.portal_kpi_viewers enable row level security;
revoke all on public.portal_kpi_viewers from public, anon, authenticated;

-- "May I see the KPI page?", for the person signed in.
create or replace function public.portal_kpi_allowed()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.portal_owner() or (
    exists (
      select 1
      from auth.users u
      join public.portal_kpi_viewers v on v.email = lower(u.email)
      where u.id = auth.uid()
    ) and not public.second_step_missing() and not public.employee_view_on()
  );
$$;

-- The list, for the one account that decides.
create or replace function public.portal_kpi_viewers_list()
returns table (email text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.portal_owner() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query select v.email from public.portal_kpi_viewers v order by v.email;
end $$;

-- Puts one person on the list (p_allowed true) or takes them off (false). Only the one account
-- that decides can do it.
create or replace function public.portal_kpi_viewer_set(p_email text, p_allowed boolean)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not public.portal_owner() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+$' then
    raise exception 'An email is needed.' using errcode = '22023';
  end if;
  if p_allowed then
    insert into public.portal_kpi_viewers (email) values (v_email) on conflict do nothing;
  else
    delete from public.portal_kpi_viewers v where v.email = v_email;
  end if;
end $$;

revoke all on function public.portal_kpi_allowed() from public, anon;
revoke all on function public.portal_kpi_viewers_list() from public, anon;
revoke all on function public.portal_kpi_viewer_set(text, boolean) from public, anon;
grant execute on function public.portal_kpi_allowed() to authenticated;
grant execute on function public.portal_kpi_viewers_list() to authenticated;
grant execute on function public.portal_kpi_viewer_set(text, boolean) to authenticated;

-- ---- Notifications on a phone -------------------------------------------------
-- A person turns notifications on once, in the portal: the portal then tells this
-- app "this phone belongs to the person signed in" (save_push_subscription). Twice a day the
-- site looks for something to say (api/cron/alerts.js): a service that is close or late, a tank
-- under 1,000 L. That goes to managers and monitors only (api/_lib/alerts.js). An employee's
-- phone only gets the alerts a manager sends by hand (send_team_alert, further down).
--
--  * push_subscriptions: one line per phone.
--  * alerts_sent: what was already said, so the same thing is not said every day. A line goes
--    away when its problem is over (service done, tank filled), so it can be said again next time.
-- Both are closed to every browser (row level security on, no rule): only the site's server
-- reads and writes them, with the secret key. The two functions are the only way in.
--
-- Safe to run more than once.

create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  email      text not null,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.alerts_sent (
  key     text primary key,
  sent_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
alter table public.alerts_sent enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
revoke all on public.alerts_sent from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.push_subscriptions, public.alerts_sent to service_role;
    grant select on public.profiles, public.entities, public.cycles, public.tank_readings, public.generator_readings,
      public.deliveries, public.services, public.days_off to service_role;
  end if;
end $$;

-- Yes or no: so the portal knows whether to show its "Turn on notifications" button.
create or replace function public.push_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_role() is not null;
$$;

-- Always written for the person signed in, never for someone else.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.push_allowed() then
    raise exception 'Notifications are not for this account.' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 2000
     or coalesce(length(p_p256dh), 0) not between 1 and 300
     or coalesce(length(p_auth), 0) not between 1 and 300 then
    raise exception 'This is not a phone subscription.';
  end if;
  insert into public.push_subscriptions (endpoint, email, p256dh, auth)
  values (p_endpoint, public.app_email(), p_p256dh, p_auth)
  on conflict (endpoint) do update
    set email = excluded.email, p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

revoke all on function public.push_allowed() from public, anon;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.push_allowed() to authenticated;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- ---- Alerts a manager sends to the team -----------------------------------------
-- From the Checks page, "Send alert" on a service that is overdue. Everyone who has the app open
-- sees it on top of the screen, employees included (js/team-alert.js); the phones registered
-- above get it too (api/team-alert.js).
--
-- Everyone on the list reads the alerts. Only send_team_alert() writes one: it asks for a manager
-- and signs it with their own email. Nobody changes or deletes one from a browser.
--
-- Safe to run more than once.

create table if not exists public.team_alerts (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(title) between 1 and 80),
  body        text not null check (length(body) between 1 and 300),
  created_by  text not null,
  created_at  timestamptz not null default now()
);
create index if not exists team_alerts_created_at on public.team_alerts (created_at);
alter table public.team_alerts enable row level security;
revoke all on public.team_alerts from public, anon, authenticated;
grant select on public.team_alerts to authenticated;
drop policy if exists read_all on public.team_alerts;
create policy read_all on public.team_alerts for select to authenticated using ((select app_role()) is not null);

create or replace function public.send_team_alert(p_title text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text := trim(coalesce(p_title, ''));
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if public.app_role() is distinct from 'manager' then
    raise exception 'Only a manager can send an alert.' using errcode = '42501';
  end if;
  if length(v_title) not between 1 and 80 or length(v_body) not between 1 and 300 then
    raise exception 'An alert needs a title (80 characters at most) and a message (300 at most).' using errcode = '22023';
  end if;
  insert into public.team_alerts (title, body, created_by) values (v_title, v_body, public.app_email()) returning id into v_id;
  return jsonb_build_object('id', v_id, 'title', v_title, 'body', v_body);
end;
$$;
revoke all on function public.send_team_alert(text, text) from public, anon;
grant execute on function public.send_team_alert(text, text) to authenticated;

-- First manager (you). Replace with your Google email, in lowercase.
insert into profiles (email, full_name, role)
values ('YOUR_EMAIL_HERE', 'Manager', 'manager')
on conflict (email) do update set role = 'manager';
