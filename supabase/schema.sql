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
  role       text not null check (role in ('employee', 'manager')),
  created_at timestamptz not null default now()
);

create or replace function app_email() returns text
language sql stable as $$ select lower(auth.jwt() ->> 'email') $$;

-- Role of the signed-in person (null = not on the list = no access).
create or replace function app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where email = lower(auth.jwt() ->> 'email')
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
  foreach t in array array['tank_readings','generator_readings','deliveries','services','flags'] loop
    execute format('drop trigger if exists stamp on %I', t);
    execute format('create trigger stamp before insert on %I for each row execute function stamp_author()', t);
  end loop;
end $$;

-- Access rights ---------------------------------------------------------------
-- Everyone on the list can read the data.
-- Employee: can ADD readings, deliveries, services and problem reports. Nothing else.
-- Manager: can add, change and delete everything, and read the change history.
do $$
declare t text;
begin
  foreach t in array array['profiles','entities','cycles','tank_readings','generator_readings','deliveries','services','flags'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists read_all on %I', t);
    execute format('drop policy if exists add_rows on %I', t);
    execute format('drop policy if exists manager_update on %I', t);
    execute format('drop policy if exists manager_delete on %I', t);
    execute format('create policy read_all on %I for select to authenticated using (app_role() is not null)', t);
    execute format('create policy manager_update on %I for update to authenticated using (app_role() = ''manager'') with check (app_role() = ''manager'')', t);
    execute format('create policy manager_delete on %I for delete to authenticated using (app_role() = ''manager'')', t);
    execute format('drop trigger if exists audit on %I', t);
    execute format('create trigger audit after update or delete on %I for each row execute function audit_change()', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
  foreach t in array array['tank_readings','generator_readings','deliveries','services','flags'] loop
    execute format('create policy add_rows on %I for insert to authenticated with check (app_role() in (''employee'',''manager''))', t);
  end loop;
  foreach t in array array['profiles','entities','cycles'] loop
    execute format('create policy add_rows on %I for insert to authenticated with check (app_role() = ''manager'')', t);
  end loop;
end $$;

-- The user list is for managers; everyone else only sees their own line.
drop policy if exists read_all on profiles;
create policy read_all on profiles for select to authenticated using (app_role() = 'manager' or email = app_email());

alter table audit_log enable row level security;
drop policy if exists read_manager on audit_log;
create policy read_manager on audit_log for select to authenticated using (app_role() = 'manager');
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

  n := jsonb_build_object('entities', (select count(*) from entities), 'cycles', (select count(*) from cycles),
    'generator_readings', (select count(*) from generator_readings), 'tank_readings', (select count(*) from tank_readings),
    'deliveries', (select count(*) from deliveries), 'services', (select count(*) from services));
  perform set_config('app.skip_audit', '', true);
  insert into audit_log (actor, action, table_name, new_data) values (app_email(), 'import', 'all data', n);
  return n;
end $$;
revoke all on function replace_all_data(jsonb) from public, anon;
grant execute on function replace_all_data(jsonb) to authenticated;

-- First manager (you). Replace with your Google email, in lowercase.
insert into profiles (email, full_name, role)
values ('YOUR_EMAIL_HERE', 'Manager', 'manager')
on conflict (email) do update set role = 'manager';
