// Data access. Two back-ends behind the same functions:
//  - Supabase (real database + Google sign-in) when js/config.js is filled in
//  - Demo (this browser's storage only) when it is empty
window.Store = (function () {
  const TABLES = ['entities', 'cycles', 'tank_readings', 'generator_readings', 'deliveries', 'services', 'flags', 'days_off', 'check_reviews', 'meter_faults', 'audit_log', 'profiles'];
  const cfg = window.APP_CONFIG || {};
  const live = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  const DEMO_KEY = 'generators_demo_db_v2';
  // The Supabase library is served by this site, from js/vendor/ next to this file, not by a CDN:
  // @supabase/ssr 0.12.7 and @supabase/supabase-js 2.116.0. README.md, "Supabase library files".
  const VENDOR = new URL('vendor/', document.currentScript.src).href;
  let sb = null;

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src + ' (check the internet connection)'));
      document.head.appendChild(s);
    });
  }

  // ---- Demo back-end ---------------------------------------------------------
  function demoSeed() {
    // Invented sample data for the last 60 days, so every screen has something to show.
    let seedN = 20260227;
    const rnd = () => { seedN |= 0; seedN = (seedN + 0x6d2b79f5) | 0; let t = Math.imul(seedN ^ (seedN >>> 15), 1 | seedN); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const iso = (d) => d.toISOString().slice(0, 10);
    const day = (n) => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d; };
    const T1 = 't-mrah', T2 = 't-print';
    const g = (id, name, tank, cap, oil) => ({ id, name, category: 'generator', linked_tank_id: tank, capacity_kw: cap, oil_interval_h: oil, marwaha_interval_h: 730, sebabet_interval_h: 1000, active: true });
    const entities = [
      { id: T1, name: 'Mrah Ghanem - Khezen', category: 'tank', linked_tank_id: null, capacity_l: 12000, reorder_level_l: 2500, active: true },
      { id: T2, name: 'Printania - Khezen', category: 'tank', linked_tank_id: null, capacity_l: 20000, reorder_level_l: 4000, active: true },
      g('g-450', 'Mrah Ghanem - 450', T1, 450, 300), g('g-600', 'Mrah Ghanem - 600', T1, 600, 300),
      g('g-g1', 'Printania - G1', T2, 600, 300), g('g-g2', 'Printania - G2', T2, 500, 300), g('g-g3', 'Printania - G3', T2, 600, 300),
    ];
    // Cycles: one per calendar month, the current one still open.
    const cycles = [];
    const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const now = day(0);
    for (let k = -2; k <= 0; k++) {
      const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1)), e = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k + 1, 0));
      for (const t of [T1, T2]) cycles.push({ id: uuid(), tank_id: t, code: `${s.getUTCMonth() + 1}_${String(s.getUTCFullYear()).slice(2)}`, month: MN[s.getUTCMonth()], year: s.getUTCFullYear(),
        start_date: iso(s), end_date: k === 0 ? null : iso(e), status: k === 0 ? 'Open' : 'Closed', opening_stock: null, physical_check: null });
    }
    const tank_readings = [], generator_readings = [], deliveries = [];
    const meters = { 'g-450': [35000, 6200000], 'g-600': [9300, 1550000], 'g-g1': [1600, 1600000], 'g-g2': [1900, 2600000], 'g-g3': [1700, 350000] };
    const level = { [T1]: 6000, [T2]: 9000 };
    let price = 1.02;
    for (let n = -60; n <= -1; n++) {
      const d = iso(day(n));
      if (n === -9) continue; // one forgotten day, to show the "missing day" check
      for (const t of [T1, T2]) {
        const gens = entities.filter((e) => e.linked_tank_id === t);
        let used = 0;
        for (const e of gens) {
          const idle = rnd() < 0.12, h = idle ? rnd() * 0.6 : 5 + rnd() * 9;
          const kwh = idle ? 0 : h * e.capacity_kw * (0.32 + rnd() * 0.12);
          meters[e.id][0] += h; meters[e.id][1] += kwh;
          used += idle ? h * 15 : kwh / (3.35 + rnd() * 0.45);
          generator_readings.push({ id: uuid(), date: d, generator_id: e.id, hours_reading: +meters[e.id][0].toFixed(2), kwh_reading: +meters[e.id][1].toFixed(1), notes: null, created_by: 'employee@demo' });
        }
        const low = t === T1 ? 3000 : 5000;
        if (level[t] - used < low && n < -3) {
          const liters = t === T1 ? 5000 : 8000; price += (rnd() - 0.45) * 0.03;
          deliveries.push({ id: uuid(), date: d, tank_id: t, liters, price_per_liter: +price.toFixed(3), reference: 'R-' + (1000 + deliveries.length), created_by: 'employee@demo' });
          level[t] += liters;
        }
        level[t] -= used;
        tank_readings.push({ id: uuid(), date: d, tank_id: t, diesel_level: Math.round(level[t]), created_by: 'employee@demo' });
      }
    }
    for (const c of cycles.filter((x) => x.status === 'Closed')) { // physical check = last level of the month, give or take
      const last = tank_readings.filter((r) => r.tank_id === c.tank_id && r.date <= c.end_date).pop();
      if (last) c.physical_check = last.diesel_level + Math.round((rnd() - 0.6) * 120);
    }
    const sv = (n, gen, type, notes) => { const d = iso(day(n)); const r = generator_readings.filter((x) => x.generator_id === gen && x.date <= d).pop();
      return { id: uuid(), date: d, generator_id: gen, service_type: type, hours_at_service: r ? r.hours_reading : null, oil_added_l: type === 'Oil Change' ? 30 : null, notes: notes || null, hours_before_reset: null, created_by: 'employee@demo' }; };
    const services = [
      sv(-12, 'g-450', 'Oil Change', 'filters diesel and oil'), sv(-30, 'g-600', 'Oil Change'), sv(-20, 'g-g1', 'Oil Change'), sv(-41, 'g-g2', 'Oil Change'), sv(-6, 'g-g3', 'Oil Change'),
      sv(-55, 'g-450', 'Marwaha Change'), sv(-50, 'g-g1', 'Marwaha Change'), sv(-58, 'g-g2', 'Sebabet Replacement', 'joint change'), sv(-45, 'g-450', 'Sebabet Replacement'),
    ];
    const flags = [{ id: uuid(), date: iso(day(-2)), entity_id: 'g-g2', message: 'kWh meter screen is hard to read, please check the value I entered.', status: 'open', resolved_by: null, created_by: 'employee@demo', created_at: day(-2).toISOString() }];
    const profiles = [
      { email: 'manager@demo', full_name: 'Demo manager', role: 'manager' },
      { email: 'employee@demo', full_name: 'Demo employee', role: 'employee' },
    ];
    return { entities, cycles, tank_readings, generator_readings, deliveries, services, flags, days_off: [], check_reviews: [], meter_faults: [], audit_log: [], profiles };
  }
  function demoRead() {
    try { const d = JSON.parse(localStorage.getItem(DEMO_KEY)); if (d && d.entities) { for (const t of TABLES) if (!d[t]) d[t] = []; return d; } } catch (e) { /* fall through */ }
    const d = demoSeed(); demoWrite(d); return d;
  }
  function demoWrite(d) { localStorage.setItem(DEMO_KEY, JSON.stringify(d)); }
  const demoRole = () => localStorage.getItem('generators_demo_role') || 'manager';
  const pk = (t) => (t === 'profiles' ? 'email' : 'id');
  function demoAudit(d, action, table, row, patch) {
    d.audit_log.push({ id: d.audit_log.length + 1, at: new Date().toISOString(), actor: demoRole() + '@demo', action, table_name: table, row_id: String(row[pk(table)]), old_data: { ...row }, new_data: patch ? { ...row, ...patch } : null });
  }

  // ---- Public API ------------------------------------------------------------
  async function init() {
    if (!live) return;
    const p = portal();
    if (p) { // session cookie shared with the portal, in the format the portal writes
      const { createBrowserClient } = await import(VENDOR + 'supabase-ssr.js');
      sb = createBrowserClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { cookieOptions: { domain: p.domain } });
      return;
    }
    await loadScript(VENDOR + 'supabase.js');
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  }

  // One login for all the apps: when this site is opened on a subdomain of the portal
  // (generators.<company domain>), the portal signs people in and this site reads that session.
  // On any other address (localhost, the hosting address) it keeps its own login page.
  function portal() {
    if (!live) return null;
    for (const url of [cfg.PORTAL_URL, cfg.PORTAL_LOCAL_URL]) {
      try {
        const u = new URL(url);
        if (location.hostname.endsWith('.' + u.hostname) && location.protocol === u.protocol) return { url: u.origin, domain: u.hostname };
      } catch (e) { /* not set */ }
    }
    return null;
  }
  const portalLogin = () => { const p = portal(); return p ? `${p.url}/?next=${encodeURIComponent(location.href)}` : null; };

  // The device check (supabase/schema.sql): once it is required, the database gives nothing to a
  // sign-in that the person's own device has not confirmed. The refusal is the database's; this
  // only says so, and sends the person to the portal, which asks the device and brings them back.
  // A database that does not have the check yet answers an error: then nothing is asked.
  async function deviceMissing() {
    const { data, error } = await sb.rpc('second_step_missing');
    return !error && data === true;
  }
  const CONFIRM_FIRST = 'Confirm on your own device first: open the site again from the portal.';
  function goConfirm() {
    const p = portal();
    if (!p) throw new Error(CONFIRM_FIRST);
    location.replace(`${p.url}/confirm?next=${encodeURIComponent(location.href)}`);
    return new Promise(() => {}); // the page is leaving
  }

  // "Employee view": the owner sees the site as an employee, to try a change. The switch is on the
  // portal. The database then gives this sign-in an employee's rights (supabase/schema.sql,
  // "Employee view"); the screens only follow. A database that does not have it yet answers an
  // error: then nobody is in it.
  async function employeeView() {
    const { data, error } = await sb.rpc('portal_employee_view');
    return error || !data ? { may: false, until: null } : data;
  }
  /** Where "Switch back" goes: the portal ends the view in every app, then opens this page again. */
  const employeeViewEnd = () => { const p = portal(); return p ? `${p.url}/employee-view?end=1&next=${encodeURIComponent(location.href)}` : null; };

  async function session() {
    if (!live) {
      const role = demoRole();
      return { email: role + '@demo', name: 'Demo ' + role, role, demo: true };
    }
    const { data } = await sb.auth.getSession();
    if (!data.session) return null;
    const email = (data.session.user.email || '').toLowerCase();
    const [{ data: p }, missing, view] = await Promise.all([sb.from('profiles').select('*').eq('email', email).maybeSingle(), deviceMissing(), employeeView()]);
    if (missing) return goConfirm();
    const viewUntil = view.may ? view.until : null;
    return { email, name: (p && p.full_name) || email, role: viewUntil ? 'employee' : p ? p.role : null, mayView: view.may, viewUntil };
  }

  // "I am here", for the portal's Online page (see portal_presence in supabase/schema.sql).
  // Never shown and never in the way: a failure is ignored.
  async function ping() {
    if (!live || !sb || document.hidden) return;
    try { await sb.rpc('portal_presence_ping'); } catch (e) { /* ignored */ }
  }

  const redirectTo = () => location.origin + location.pathname;
  async function signInGoogle() {
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo() } });
    if (error) throw error;
  }
  async function signInEmail(email) {
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo() } });
    if (error) throw error;
  }
  async function signInPassword(email, password) {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(/invalid/i.test(error.message) ? 'Wrong email or password.' : error.message);
  }
  async function signOut() {
    if (!live) return;
    const p = portal();
    if (p) { location.assign(p.url + '/logout'); return new Promise(() => {}); } // the portal signs out of every app
    await sb.auth.signOut();
  }
  function setDemoRole(role) { localStorage.setItem('generators_demo_role', role); }

  async function loadAll() {
    if (!live) return demoRead();
    const db = {};
    const missing = deviceMissing(); // required while the page was open: the tables come back empty
    await Promise.all(TABLES.map(async (t) => {
      if (t === 'audit_log') { // newest changes only; empty for employees
        const { data, error } = await sb.from(t).select('*').order('id', { ascending: false }).limit(400);
        db[t] = error ? [] : data;
        return;
      }
      const all = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from(t).select('*').order(pk(t)).range(from, from + 999);
        if (error) { if (t === 'days_off' || t === 'check_reviews' || t === 'meter_faults') break; throw error; } // the site still opens before the database has this table
        all.push(...data);
        if (data.length < 1000) break;
      }
      db[t] = all;
    }));
    if (await missing) return goConfirm();
    return db;
  }

  async function insert(table, rowOrRows) {
    const rows = (Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows]).map((r) => (table === 'profiles' || r.id ? r : { id: uuid(), ...r }));
    if (!live) {
      const d = demoRead();
      const who = demoRole() + '@demo';
      for (const r of rows) {
        if (d[table].some((x) => x[pk(table)] === r[pk(table)])) throw new Error('This entry already exists.');
        d[table].push({ created_by: who, created_at: new Date().toISOString(), ...r });
      }
      demoWrite(d);
      return rows;
    }
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await sb.from(table).insert(rows.slice(i, i + 500));
      if (error) throw new Error(await why(friendly(error)));
    }
    return rows;
  }

  async function update(table, id, patch) {
    if (!live) {
      const d = demoRead();
      const row = d[table].find((x) => x[pk(table)] === id);
      if (row) { demoAudit(d, 'update', table, row, patch); Object.assign(row, patch); }
      demoWrite(d);
      return;
    }
    const { data, error } = await sb.from(table).update(patch).eq(pk(table), id).select();
    if (error) throw new Error(friendly(error));
    if (!data.length) throw new Error(await why('Not allowed: only a manager can change this.'));
  }

  async function remove(table, id) {
    if (!live) {
      const d = demoRead();
      const gone = d[table].find((x) => x[pk(table)] === id);
      if (gone) demoAudit(d, 'delete', table, gone);
      d[table] = d[table].filter((x) => x[pk(table)] !== id);
      demoWrite(d);
      return;
    }
    const { data, error } = await sb.from(table).delete().eq(pk(table), id).select();
    if (error) throw new Error(friendly(error));
    if (!data.length) throw new Error(await why('Not allowed: only a manager can delete this.'));
  }

  // The alerts sent to the team since `since`, newest first (js/team-alert.js).
  async function teamAlerts(since) {
    if (!live) return (demoRead().team_alerts || []).filter((a) => a.created_at >= since).reverse();
    const { data, error } = await sb.from('team_alerts').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(5);
    if (error) throw error;
    return data;
  }
  // Sends one, through the site's server (api/team-alert.js), which also tells the phones.
  // Answers how many phones got it; null when they could not be told.
  async function sendTeamAlert(title, body) {
    if (!live) {
      const d = demoRead();
      d.team_alerts = [...(d.team_alerts || []), { id: uuid(), title, body, created_by: demoRole() + '@demo', created_at: new Date().toISOString() }];
      demoWrite(d);
      return 0;
    }
    const { data } = await sb.auth.getSession();
    if (!data.session) throw new Error('You are signed out: open the site again.');
    const r = await fetch('/api/team-alert', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` }, body: JSON.stringify({ title, body }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(await why(friendly({ message: out.error || 'The alert could not be sent. Try again.' })));
    return out.phones;
  }

  // Empties the data tables (not the user list). Manager only.
  async function clearData() {
    const order = ['meter_faults', 'check_reviews', 'days_off', 'flags', 'services', 'deliveries', 'generator_readings', 'tank_readings', 'cycles'];
    if (!live) {
      const d = demoRead();
      for (const t of [...order, 'entities']) d[t] = [];
      demoWrite(d);
      return;
    }
    for (const t of order) {
      const { error } = await sb.from(t).delete().not('id', 'is', null);
      if (error && (t === 'check_reviews' || t === 'meter_faults')) continue; // the database may not have this table yet
      if (error) throw new Error(friendly(error));
    }
    let r = await sb.from('entities').delete().eq('category', 'generator');
    if (r.error) throw new Error(friendly(r.error));
    r = await sb.from('entities').delete().not('id', 'is', null);
    if (r.error) throw new Error(friendly(r.error));
  }

  // Replaces all data (not the user list) in one go: everything is accepted, or nothing changes.
  async function replaceAll(data) {
    const tables = ['entities', 'cycles', 'tank_readings', 'generator_readings', 'deliveries', 'services', 'flags', 'days_off', 'check_reviews', 'meter_faults'];
    if (!live) {
      const d = demoRead();
      for (const t of tables) d[t] = (data[t] || []).map((r) => ({ ...r }));
      d.audit_log.push({ id: d.audit_log.length + 1, at: new Date().toISOString(), actor: demoRole() + '@demo', action: 'import', table_name: 'all data', row_id: null, old_data: null, new_data: null });
      demoWrite(d);
      return;
    }
    const payload = {};
    for (const t of tables) payload[t] = data[t] || [];
    const { error } = await sb.rpc('replace_all_data', { p: payload });
    if (error) throw new Error(await why(friendly(error)));
  }

  // A refusal may be the device check's, when it became required while the page was open.
  const why = async (message) => (await deviceMissing() ? CONFIRM_FIRST : message);

  function resetDemo() { localStorage.removeItem(DEMO_KEY); }

  function friendly(error) {
    const m = error.message || String(error);
    if (/row-level security/i.test(m)) return 'Not allowed with your access level.';
    if (/days_off/i.test(m) && /schema cache|does not exist/i.test(m)) return 'Days off are not set up in the database yet: ask the manager to run supabase/schema.sql.';
    if (/check_reviews/i.test(m) && /schema cache|does not exist/i.test(m)) return 'Reviewing a check is not set up in the database yet: run supabase/schema.sql in Supabase (see the README).';
    if (/meter_faults/i.test(m) && /schema cache|does not exist/i.test(m)) return 'Broken meters are not set up in the database yet: run supabase/schema.sql in Supabase (see the README).';
    if (/send_team_alert/i.test(m) && /schema cache|does not exist/i.test(m)) return 'Alerts are not set up in the database yet: run supabase/schema.sql in Supabase (see the README).';
    if (/meter_faults_dates_check/i.test(m)) return 'The repair date must be after the day the meter broke.';
    if (/duplicate key/i.test(m)) return 'This entry already exists (same date).';
    if (/cycles_no_overlap/i.test(m)) return 'These dates overlap another cycle of the same tank.';
    if (/_check"/i.test(m)) return 'A value was refused by the database (negative number, date in the future, or end before start): ' + (error.details || m);
    if (/foreign key/i.test(m)) return 'This item is still used by other entries, so it cannot be deleted.';
    return m;
  }

  return { live, uuid, loadScript, init, session, signInGoogle, signInEmail, signInPassword, signOut, ping, portal, portalLogin, employeeViewEnd, setDemoRole, loadAll, insert, update, remove, teamAlerts, sendTeamAlert, clearData, replaceAll, resetDemo };
})();
