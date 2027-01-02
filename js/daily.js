// The phone view (/daily), for managers and monitors: the few numbers worth a glance, on one screen,
// made to be added to the phone's home screen (daily.webmanifest). It is the only screen of a monitor
// (look-only account): no link leads them to the site, and the site sends them back here (js/app.js, boot).
//   1. the diesel in stock now, and how many days it lasts
//   2. each site: tank level, days left, and whether today's readings are entered
//   3. energy, diesel and efficiency of the last day entered
//   4. what needs attention: diesel to order, services due, missed days, problems reported
//   5. the running cycle, and the last 7 days
// Nothing can be entered here. It refreshes itself. An employee is sent back to the site.
// Demo mode: the access level is switched here too, or a demo monitor could not leave this page.
(function () {
  const REFRESH_MS = 5 * 60000;
  const DAYS = 7;
  const HOME = '../index.html';
  const cfg = window.APP_CONFIG || {};
  const { addDays } = Calc;
  const $ = (q) => document.querySelector(q);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmt = (n, d = 0) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const usd = (n) => (n == null || isNaN(n) ? '–' : '$' + fmt(n));
  const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const pill = (s) => (s ? `<span class="pill ${s.k}">${esc(s.t)}</span>` : '');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const utc = (iso, o) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
  const shortDate = (iso) => utc(iso, { day: 'numeric', month: 'short' });
  const dayLabel = (d, t) => (d === t ? 'Today' : d === addDays(t, -1) ? 'Yesterday' : utc(d, { weekday: 'short', day: 'numeric', month: 'short' }));

  let me = null, busy = false;

  function view(db) {
    const c = Calc.build(db), t = today();

    // Sites: tank outlook, and whether today's readings are in.
    const sites = c.tankStatus(t).map((x) => {
      const gens = c.gens.filter((g) => g.linked_tank_id === x.tank.id && g.active !== false);
      const done = gens.filter((g) => db.generator_readings.some((r) => r.date === t && r.generator_id === g.id)).length;
      const lvl = db.tank_readings.some((r) => r.date === t && r.tank_id === x.tank.id);
      const entry = gens.length && done >= gens.length && lvl ? { k: 'ok', t: 'Entered today' }
        : done || lvl ? { k: 'warn', t: `Today: ${done}/${gens.length} generators${lvl ? '' : ', no tank level'}` }
        : c.isOff(x.tank.id, t) ? { k: 'missing', t: 'Day off today' }
        : { k: 'missing', t: 'Not entered yet today' };
      return { ...x, entry };
    });
    const measured = sites.filter((x) => x.level != null);
    const totalL = sum(measured, (x) => x.level);
    const lowest = measured.filter((x) => x.daysLeft != null).sort((a, b) => a.daysLeft - b.daysLeft)[0];

    // Energy and diesel per day, all sites together. Diesel is known from one tank level to the next.
    const from = addDays(t, -(DAYS - 1)), perDay = new Map();
    for (const d of c.tankDays) {
      if (d.date < from || d.date > t) continue;
      const x = perDay.get(d.date) || { kwh: 0, hours: 0, used: 0, kwhMeasured: 0 };
      x.kwh += d.kwh; x.hours += d.hours;
      if (d.consumed > 0) { x.used += d.consumed; x.kwhMeasured += d.kwh; }
      perDay.set(d.date, x);
    }
    const days = Array.from({ length: DAYS }, (_, i) => { const day = addDays(t, -i), x = perDay.get(day); return { day, x, eff: x && x.used > 0 ? x.kwhMeasured / x.used : null }; });
    const last = days.find((d) => d.x);

    // The running cycle.
    const cur = c.tanks.map((tk) => c.cycleFor(tk.id, t)).find(Boolean);
    const code = cur ? cur.code : c.codes[0];
    const rep = code ? c.report(code) : null;

    // What needs attention, worst first.
    const checks = c.checks(t), todo = [];
    for (const x of sites) if (x.status.k === 'bad' || x.status.k === 'warn') todo.push({ text: x.tank.name, note: x.daysLeft != null ? `about ${fmt(x.daysLeft, 1)} days of diesel left` : '', s: x.status });
    for (const h of c.health()) for (const i of h.items) {
      if (i.status.k !== 'bad' && i.status.k !== 'warn') continue;
      todo.push({ text: `${h.gen.name} · ${i.label}`, note: i.remaining < 0 ? `${fmt(-i.remaining)} h late` : `${fmt(i.remaining)} h left${i.dueDays != null ? `, about ${fmt(i.dueDays)} days` : ''}`, s: i.status });
    }
    const missed = {};
    for (const i of checks) if (i.type === 'Missing day' && i.review !== 'normal' && i.date >= addDays(t, -DAYS)) missed[i.who] = (missed[i.who] || 0) + 1;
    for (const [who, n] of Object.entries(missed)) todo.push({ text: who, note: `${n} day${n > 1 ? 's' : ''} not entered in the last ${DAYS}`, s: { k: 'warn', t: 'Missed' } });
    const flags = db.flags.filter((f) => f.status === 'open').length;
    if (flags) todo.push({ text: 'Problems reported by the team', note: '', s: { k: 'bad', t: String(flags) } });
    const toFix = checks.filter((i) => i.sev === 'bad' && i.review !== 'normal' && i.type !== 'Service overdue' && i.date >= addDays(t, -30)).length;
    if (toFix) todo.push({ text: 'Entries to fix', note: 'last 30 days', s: { k: 'bad', t: String(toFix) } });
    todo.sort((a, b) => (a.s.k === b.s.k ? 0 : a.s.k === 'bad' ? -1 : 1));

    const portal = Store.portal(); // opened through the portal: the top line goes back to it, to open another app
    const at = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return `<div class="daily">
      ${portal ? `<a class="back" href="${esc(portal.url)}/"><span aria-hidden="true">←</span> All apps</a>` : ''}
      <header><img class="logo" src="../icons/logo.png" alt="" width="32" height="30"><div class="t"><h1>${esc(cfg.SITE_NAME || 'Generators')} · Generators</h1><p>${esc(utc(t, { weekday: 'long', day: 'numeric', month: 'long' }))}</p></div>
        <button id="rf" aria-label="Refresh">↻ ${at}</button></header>
      <div id="rferr" class="card warnbox" hidden>Could not refresh. These are the numbers of ${at}.</div>

      <section class="card hero"><h2>Diesel in stock</h2>
        ${measured.length ? `<b>${fmt(totalL)} L</b><p>${lowest ? lowest.daysLeft < 0.5 ? `<strong>${esc(lowest.tank.name)}</strong> should be empty by now: check its level`
          : `About <strong>${fmt(lowest.daysLeft, 1)} days</strong> left${sites.length > 1 ? ` at ${esc(lowest.tank.name)}, the first to run out` : ''} (around ${esc(shortDate(lowest.emptyOn))})` : 'Not enough history yet to say how long it lasts'}</p>` : '<p>No tank level entered yet.</p>'}
      </section>

      <section class="card"><h2>Sites</h2>
        ${sites.map((x) => `<div class="site"><div class="rowsb"><strong>${esc(x.tank.name)}</strong>${pill(x.status)}</div>
          ${x.level == null ? '<p class="small muted">No tank level entered yet.</p>' : `<div class="big">${x.estimated ? '≈ ' : ''}${fmt(x.level)} <small>L${x.capacity ? ' of ' + fmt(x.capacity) : ''}</small></div>
          ${x.pct != null ? `<div class="bar tall"><i class="${x.status.k}" style="width:${x.pct}%"></i>${x.reorder && x.capacity ? `<u style="left:${Math.min(100, (x.reorder / x.capacity) * 100)}%" title="Order level"></u>` : ''}</div>` : ''}
          <p class="small muted">${x.perDay ? `${fmt(x.perDay)} L per day lately · <b>${fmt(x.daysLeft, 1)} days left</b>` : 'No forecast yet'} · measured ${esc(dayLabel(x.lastDate, t).toLowerCase())}</p>`}
          <p class="small">${pill(x.entry)}</p></div>`).join('') || '<p class="muted">No site yet.</p>'}
      </section>

      <section class="card"><h2>${last ? `Last day entered · ${esc(dayLabel(last.day, t))}` : 'Last day entered'}</h2>
        ${last ? `<div class="two">
          <div><span>Energy</span><b>${fmt(last.x.kwh)}</b><em>kWh · ${fmt(last.x.hours, 1)} h run</em></div>
          <div><span>Diesel used</span><b>${fmt(last.x.used)}</b><em>litres</em></div>
          <div><span>Efficiency</span><b>${fmt(last.eff, 2)}</b><em>kWh per litre ${pill(Calc.effStatus(last.eff))}</em></div>
        </div>` : `<p class="muted">Nothing entered in the last ${DAYS} days.</p>`}
      </section>

      <section class="card"><h2>Needs attention</h2>
        <ul class="alerts">${todo.map((x) => `<li><span>${esc(x.text)}${x.note ? `<br><span class="small muted">${esc(x.note)}</span>` : ''}</span>${pill(x.s)}</li>`).join('') || '<li class="muted">Nothing needs attention.</li>'}</ul>
      </section>

      ${rep ? `<section class="card"><h2>Cycle ${esc(code)}${rep.sites[0] ? ` · since ${esc(shortDate(rep.sites.map((s) => s.cycle.start_date).sort()[0]))}` : ''}</h2><div class="two">
        <div><span>Energy</span><b>${fmt(rep.tot.kwh)}</b><em>kWh produced</em></div>
        <div><span>Diesel used</span><b>${fmt(rep.tot.consumed)}</b><em>litres · ${fmt(rep.tot.delivered)} delivered</em></div>
        <div><span>Efficiency</span><b>${fmt(rep.tot.eff, 2)}</b><em>kWh per litre ${pill(Calc.effStatus(rep.tot.eff))}</em></div>
        <div><span>Fuel cost</span><b>${usd(rep.tot.cost)}</b><em>${rep.tot.cost == null ? 'no delivery price yet' : rep.tot.kwh > 0 ? '$' + fmt(rep.tot.cost / rep.tot.kwh, 3) + ' per kWh' : ''}</em></div>
      </div>${rep.sites.length > 1 ? `
        <table class="bysite"><thead><tr><th>By site</th><th class="num">kWh</th><th class="num">Diesel (L)</th><th class="num">kWh/L</th></tr></thead>
        <tbody>${rep.sites.map((s) => `<tr><td>${esc(s.tank.name)}</td><td class="num">${fmt(s.kwh)}</td><td class="num">${fmt(s.consumed)}</td><td class="num">${fmt(s.eff, 2)}</td></tr>`).join('')}</tbody></table>` : ''}</section>` : ''}

      <section class="card"><h2>Last ${DAYS} days</h2>
        <table><thead><tr><th>Day</th><th class="num">kWh</th><th class="num">Diesel (L)</th><th class="num">kWh/L</th></tr></thead>
        <tbody>${days.map((d) => `<tr><td>${esc(dayLabel(d.day, t))}</td><td class="num">${d.x ? fmt(d.x.kwh) : '–'}</td><td class="num">${d.x ? fmt(d.x.used) : '–'}</td><td class="num">${fmt(d.eff, 2)}</td></tr>`).join('')}</tbody></table>
        <p class="small muted">Diesel is counted from one tank level to the next: a day with no level shows with the next one entered.</p>
      </section>

      <footer>${me.role === 'manager' ? `<a href="${HOME}#dashboard">Full site</a>` : ''}<button id="th">${document.documentElement.classList.contains('dark') || (!document.documentElement.classList.contains('light') && matchMedia('(prefers-color-scheme: dark)').matches) ? 'Light mode' : 'Dark mode'}</button>${me.demo ? `<select id="dr" aria-label="Demo access level">${[['manager', 'View as manager'], ['monitor', 'View as monitor'], ['employee', 'View as employee']].map(([v, l]) => `<option value="${v}"${v === me.role ? ' selected' : ''}>${l}</option>`).join('')}</select>` : '<button id="so">Sign out</button>'}</footer>
    </div>`;
  }

  async function load() {
    if (busy) return;
    busy = true;
    const rf = $('#rf'); if (rf) rf.disabled = true;
    try {
      $('#app').innerHTML = view(await Store.loadAll());
      $('#rf').onclick = load;
      // Light or dark: the same switch, and the same saved choice, as the menu of the full site.
      const th = $('#th'); if (th) th.onclick = () => {
        const r = document.documentElement, dark = r.classList.contains('dark') || (!r.classList.contains('light') && matchMedia('(prefers-color-scheme: dark)').matches), next = dark ? 'light' : 'dark';
        r.classList.remove('light', 'dark'); r.classList.add(next);
        try { localStorage.setItem('generators_theme', next); } catch (e) { /* private window */ }
        th.textContent = next === 'dark' ? 'Light mode' : 'Dark mode';
      };
      const dr = $('#dr'); if (dr) dr.onchange = () => { Store.setDemoRole(dr.value); location.replace(dr.value === 'employee' ? HOME : location.pathname); };
      const so = $('#so'); if (so) so.onclick = async () => { await Store.signOut(); location.replace(HOME); };
    } catch (e) {
      const er = $('#rferr');
      if (er) { er.hidden = false; if (rf) rf.disabled = false; }
      else $('#app').innerHTML = `<p class="boot">Could not load the numbers: ${esc(e.message || e)}</p>`;
    } finally { busy = false; }
  }

  async function boot() {
    try {
      await Store.init();
      me = await Store.session();
      if (!me) return location.replace(Store.portalLogin() || HOME); // the site (or the portal) has the login page
      if (me.role !== 'monitor' && me.role !== 'manager') return location.replace(HOME); // this page is for managers and monitors
      const tick = () => { if (!document.hidden) { Store.ping(); load(); } };
      tick();
      TeamAlert.start();
      setInterval(tick, REFRESH_MS);
      document.addEventListener('visibilitychange', tick);
    } catch (e) { $('#app').innerHTML = `<p class="boot">Could not start: ${esc(e.message || e)}</p>`; }
  }
  boot();
})();
