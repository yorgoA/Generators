(function () {
  const S = { me: null, db: null, c: null, f: {}, entry: {}, adminTab: 'entities', pendingImport: null, draft: {} };
  const $ = (q, el) => (el || document).querySelector(q);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmt = (n, d = 0) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const usd = (n) => (n == null || isNaN(n) ? '–' : '$' + fmt(n, 2));
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fdate = (iso) => { if (!iso) return '–'; if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return esc(iso); const [y, m, d] = iso.split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const isMgr = () => S.me && S.me.role === 'manager';
  // Monitor (look only): the phone view (daily/) is their only screen. They never get this site: see boot().
  const isMon = () => S.me && S.me.role === 'monitor';
  const pill = (s) => (s ? `<span class="pill ${s.k}">${esc(s.t)}</span>` : '');
  const opts = (list, sel, blank) => (blank != null ? `<option value="">${esc(blank)}</option>` : '') + list.map(([v, l]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');

  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), bad ? 5000 : 2500);
  }

  // The menu. Same look in every Aoun Station app (css/brand.css): a line drawing, then the name.
  const ICON = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10.5V20h14v-9.5"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 17 4-6"/><path d="M3 20h18"/>',
    truck: '<path d="M3 6h11v10H3z"/><path d="M14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17.5" cy="17.5" r="1.8"/>',
    tool: '<path d="M20 7.5a4.5 4.5 0 0 1-6.2 4.2L7 18.5 5.5 17l6.8-6.8A4.5 4.5 0 0 1 16.5 4L14 6.5l.5 3 3 .5z"/>',
    pulse: '<path d="M3 12h4l2.5-7 5 14 2.5-7h4"/>',
    drop: '<path d="M12 3s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.2 12 3 12 3z"/>',
    report: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M10 13h6M10 17h6"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
    apps: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2.5 12H5M19 12h2.5M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
  };
  const ico = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  // Light or dark. The device decides until the person uses the switch of the menu; the choice
  // is then kept in this browser (the same key is read at the top of index.html and daily/).
  const THEME_KEY = 'generators_theme', root = document.documentElement;
  const isDark = () => root.classList.contains('dark') || (!root.classList.contains('light') && matchMedia('(prefers-color-scheme: dark)').matches);
  function switchTheme() {
    const next = isDark() ? 'light' : 'dark';
    root.classList.remove('light', 'dark'); root.classList.add(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private window: the choice lasts until the page is closed */ }
  }
  // Paper is white: a page printed from the dark screen is printed light.
  let before = null;
  window.addEventListener('beforeprint', () => { before = root.className; root.className = 'light'; });
  window.addEventListener('afterprint', () => { if (before != null) root.className = before; before = null; });

  const NAV = [
    { id: 'dashboard', label: 'Dashboard', icon: 'home' }, { id: 'entry', label: 'Daily entry', icon: 'edit' },
    { id: 'deliveries', label: 'Deliveries', icon: 'truck' },
    // Opened from their card on the dashboard, so not listed in the menu (card: true).
    { id: 'readings', label: 'Readings', icon: 'gauge', card: true },
    { id: 'services', label: 'Services', icon: 'tool', card: true, back: 'health' }, { id: 'health', label: 'Health', icon: 'pulse', card: true },
    { id: 'stock', label: 'Stock', mgr: true, icon: 'drop' }, { id: 'report', label: 'Monthly report', mgr: true, icon: 'report' }, { id: 'settings', label: 'Settings', mgr: true, icon: 'sliders' },
  ];

  // ---- Generic form dialog ---------------------------------------------------
  function openForm({ title, fields, submitLabel = 'Save', onSubmit, note, done = () => 'Saved' }) {
    const dlg = $('#dlg');
    dlg.innerHTML = `<form class="form"><h2>${esc(title)}</h2>${note ? `<div class="small muted">${esc(note)}</div>` : ''}
      ${fields.map((f) => `<div><label for="f_${f.name}">${esc(f.label)}${f.required ? ' *' : ''}</label>${
        f.type === 'select' ? `<select id="f_${f.name}" name="${f.name}"${f.required ? ' required' : ''}>${opts(f.options, f.value == null ? '' : f.value, f.required ? null : '—')}</select>`
        : f.type === 'textarea' ? `<textarea id="f_${f.name}" name="${f.name}" rows="2">${esc(f.value)}</textarea>`
        : `<input id="f_${f.name}" name="${f.name}" type="${f.type === 'number' ? 'text' : f.type || 'text'}" value="${esc(f.value)}"${f.type === 'number' ? ' inputmode="decimal" autocomplete="off"' : ''}${f.required ? ' required' : ''}${f.disabled ? ' disabled' : ''}>`
      }${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</div>`).join('')}
      <div class="err" hidden></div>
      <div class="row"><button type="button" data-close>Cancel</button><button class="primary" type="submit">${esc(submitLabel)}</button></div></form>`;
    const form = $('form', dlg);
    $('[data-close]', dlg).onclick = () => dlg.close();
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const vals = {};
      for (const f of fields) {
        if (f.disabled) continue;
        const raw = form.elements[f.name].value.trim();
        vals[f.name] = raw === '' ? null : f.type === 'number' ? (parseNum(raw).bad ? NaN : parseNum(raw).value) : raw;
      }
      const btn = $('button[type=submit]', form); btn.disabled = true;
      try { const badF = fields.find((f) => Number.isNaN(vals[f.name])); if (badF) throw new Error(`"${form.elements[badF.name].value}" is not a number (${badF.label}).`); const out = await onSubmit(vals); dlg.close(); await refresh(); toast(done(out)); }
      catch (e) { const er = $('.err', form); er.textContent = e.message || String(e); er.hidden = false; btn.disabled = false; }
    };
    dlg.showModal();
  }
  async function del(table, id, what) {
    if (!confirm(`Delete this ${what}? This cannot be undone.`)) return;
    try { await Store.remove(table, id); await refresh(); toast('Deleted'); } catch (e) { toast(e.message, true); }
  }

  // ---- Views -----------------------------------------------------------------
  const V = {};
  const X = {}; // optional extras plugged in by insights.js

  // Numbers typed on a phone: "35400,5", "35 400.5" and "1,234.5" are understood.
  // Anything else is refused with a message, never silently dropped.
  function parseNum(raw) {
    let t = String(raw == null ? '' : raw).trim().replace(/[\s\u00a0']/g, '');
    if (t === '') return { value: null };
    if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    // The site shows 6,500 for six thousand five hundred, so a comma followed by exactly three digits is read the same way.
    else if (t.includes(',')) t = t.match(/,/g).length > 1 || /^\d{1,3},\d{3}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
    return /^\d+(\.\d+)?$/.test(t) ? { value: parseFloat(t) } : { bad: true, value: null };
  }

  // Anything saved for this site on this day: the tank level or a meter of one of its generators.
  const enteredOn = (tankId, d) => S.db.tank_readings.some((r) => r.date === d && r.tank_id === tankId)
    || S.db.generator_readings.some((r) => r.date === d && (S.c.E.get(r.generator_id) || {}).linked_tank_id === tankId);
  // The days of the last 30 with nothing entered for this site, days off left out. Nothing counts before the site's first reading.
  function missedDays(tankId) {
    const t = today(), out = [];
    const first = [...S.db.tank_readings.filter((r) => r.tank_id === tankId), ...S.db.generator_readings.filter((r) => (S.c.E.get(r.generator_id) || {}).linked_tank_id === tankId)]
      .reduce((m, r) => (!m || r.date < m ? r.date : m), null);
    if (!first) return out;
    for (let d = Calc.addDays(t, -1); d > first && d >= Calc.addDays(t, -30); d = Calc.addDays(d, -1)) if (!enteredOn(tankId, d) && !S.c.isOff(tankId, d)) out.push(d);
    return out;
  }

  V.entry = () => {
    const c = S.c, st = S.entry, t = today();
    if (!st.date || (st.seen && st.seen !== t)) st.date = t; // a new day started: never keep yesterday's date by accident
    st.seen = t;
    if (!st.tank || !c.E.get(st.tank)) st.tank = c.tanks[0] && c.tanks[0].id;
    if (!st.tank) return `<div class="head"><h1>Daily entry</h1></div><div class="card empty">No site yet.</div>`;
    const gens = c.gens.filter((g) => g.linked_tank_id === st.tank && g.active !== false);
    const before = (list) => list.filter((r) => r.date < st.date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const tr = S.db.tank_readings.find((r) => r.date === st.date && r.tank_id === st.tank);
    const prevT = before(S.db.tank_readings.filter((r) => r.tank_id === st.tank));
    const dels = S.db.deliveries.filter((d) => d.tank_id === st.tank && d.date === st.date);
    const cyc = c.cycleFor(st.tank, st.date);
    const full = isMgr(); // an employee only enters the day: the cycle and the 14-day follow-up are for the manager
    const missed = full ? [] : missedDays(st.tank);
    // An employee enters today or a day that was missed, nothing else. A missed day just saved stays on screen,
    // shown as submitted: jumping back to Today's empty fields looked as if nothing had been saved.
    const kept = !full && st.keep === `${st.date}|${st.tank}`;
    if (!full && st.date !== t && !missed.includes(st.date) && !kept) st.date = t;
    const off = S.db.days_off.find((x) => x.tank_id === st.tank && x.date === st.date);
    const nothing = st.date < t && !enteredOn(st.tank, st.date);
    const wd = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    const dayNote = off ? `<div class="card dayoff"><span><b>Day off.</b> Marked as a day with no reading${off.created_by ? ' by ' + esc(off.created_by) : ''}.</span>${isMgr() ? `<button data-act="del-day-off" data-id="${off.id}">Remove the day off</button>` : ''}</div>`
      : nothing && Calc.isSunday(st.date) ? `<div class="card dayoff"><span><b>Day off.</b> Sunday: no reading is expected.</span></div>`
      : nothing ? `<div class="card dayoff"><span>Nothing is entered for <b>${fdate(st.date)}</b>. If nobody took the readings that day, mark it instead of leaving it empty.</span><button data-act="add-day-off" data-id="${st.date}">No reading taken this day</button></div>` : '';
    const locked = (existing) => !!existing && !isMgr();
    // What is already saved shows as submitted, not as fields again. A manager gets the fields back with Edit, to correct.
    const editing = isMgr() && st.edit === `${st.date}|${st.tank}`;
    const sent = (x) => `<span class="pill ok">Submitted</span>${x.created_by ? ` <span class="small muted">by ${esc(x.created_by)}</span>` : ''}`;
    const readingOf = (g) => S.db.generator_readings.find((x) => x.date === st.date && x.generator_id === g.id);
    // A kWh meter the manager marked as broken: whoever enters the day is told its value is expected to look wrong.
    const brokenNote = (g) => ((S.db.meter_faults || []).some((f) => f.generator_id === g.id && f.start_date <= st.date && (!f.repaired_on || st.date < f.repaired_on))
      ? '<div class="small" style="margin-top:4px"><span class="pill warn">kWh meter broken</span> Enter what it shows: its energy is estimated.</div>' : '');
    const anySent = !!tr || gens.some(readingOf);
    const allSent = !editing && !!tr && gens.length > 0 && gens.every(readingOf);
    const val = (key, saved, existing) => { const d = S.draft[`${st.date}|${st.tank}|${key}`]; return !locked(existing) && d !== undefined ? d : saved == null ? '' : saved; };
    const field = (key, label, saved, existing, prev, prevVal, unit, mode) => `<div><label for="e_${key}">${label}</label>
      <input id="e_${key}" type="text" inputmode="decimal" autocomplete="off" data-e="${key}" data-mode="${mode}" data-prev="${prevVal == null ? '' : prevVal}" data-prevdate="${prev ? prev.date : ''}" value="${esc(val(key, saved, existing))}"${locked(existing) ? ' disabled' : ''}>
      <div class="hint">${prev ? `Previous: ${fmt(prevVal, 2)} ${unit} on ${fdate(prev.date)}` : 'No previous reading'} <span class="diff"></span></div></div>`;
    return `<div class="head"><h1>Daily entry</h1><span class="${st.date === t ? 'muted' : 'pill warn'}">${fdate(st.date)}${st.date === t ? ' · today' : ' · not today'}</span></div>
    <div class="card"><div class="entry-top">
      ${full ? `<div><label for="e_date">Date</label><input id="e_date" type="date" value="${st.date}" max="${t}" data-entry="date"></div>`
        : `<div><label>Day</label><div class="daypick"><button class="${st.date === t ? 'sel' : ''}" data-act="pick-day" data-id="${t}">Today · ${wd(t)} ${fdate(t)}</button>${kept ? `<button class="sel" data-act="pick-day" data-id="${st.date}">${wd(st.date)} ${fdate(st.date)} · saved</button>` : ''}${missed.map((d) => `<button class="miss${st.date === d ? ' sel' : ''}" data-act="pick-day" data-id="${d}">${wd(d)} ${fdate(d)}</button>`).join('')}</div>
            <div class="hint">${missed.length ? `${missed.length} day${missed.length > 1 ? 's' : ''} not entered at this site: open each one to enter it or to say no reading was taken.` : 'No missed day at this site.'}</div></div>`}
      <div><label for="e_site">Site</label><select id="e_site" data-entry="tank">${opts(c.tanks.map((x) => [x.id, x.name]), st.tank)}</select></div>
      ${full ? `<div><label>Cycle</label><div style="padding-top:8px">${cyc ? `<b>${esc(cyc.code)}</b> <span class="muted">${esc(cyc.status)}</span>` : '<span class="pill bad">No cycle for this date</span>'}</div></div>` : ''}
    </div></div>
    ${full && X.entryStrip ? X.entryStrip() : ''}
    ${dayNote}
    ${full && X.entryChecks ? X.entryChecks() : ''}
    <div class="card"><h2>Diesel tank</h2>
      ${tr && !editing ? `<div class="sent"><div><label>Tank level (litres)</label><b>${fmt(tr.diesel_level)}</b></div><div>${sent(tr)}</div></div>`
        : field('level', 'Tank level today (litres)', tr && tr.diesel_level, tr, prevT, prevT && prevT.diesel_level, 'L', 'tank')}
      <div class="small muted">${dels.length ? `Delivered this day: ${fmt(dels.reduce((s, d) => s + Number(d.liters), 0))} L` : 'No delivery recorded this day.'} <a href="#deliveries">Deliveries</a></div>
      <h2 style="margin-top:18px">Generators</h2>
      ${gens.map((g) => {
        const r = readingOf(g);
        if (r && !editing) return `<div class="entry-gen sent"><div class="name">${esc(g.name)}<small>${sent(r)}${r.notes ? `<br>${esc(r.notes)}` : ''}</small>${brokenNote(g)}</div>
          <div><label>Hours meter</label><b>${fmt(r.hours_reading, 2)}</b></div><div><label>kWh meter</label><b>${fmt(r.kwh_reading, 1)}</b></div></div>`;
        const list = S.db.generator_readings.filter((x) => x.generator_id === g.id);
        const pH = before(list.filter((x) => x.hours_reading != null)), pK = before(list.filter((x) => x.kwh_reading != null));
        return `<div class="entry-gen"><div class="name">${esc(g.name)}<small>${g.capacity_kw ? 'Capacity ' + fmt(g.capacity_kw) : ''}${r ? ` · entered${r.created_by ? ' by ' + esc(r.created_by) : ''}` : ''}</small>${brokenNote(g)}
            <input type="text" aria-label="Notes for ${esc(g.name)}" placeholder="Notes (optional)" data-e="n:${g.id}" value="${esc(val('n:' + g.id, r && r.notes, r))}" style="margin-top:6px"${locked(r) ? ' disabled' : ''}></div>
          ${field('h:' + g.id, 'Hours meter', r && r.hours_reading, r, pH, pH && pH.hours_reading, 'h', 'meter')}
          ${field('k:' + g.id, 'kWh meter', r && r.kwh_reading, r, pK, pK && pK.kwh_reading, 'kWh', 'meter')}</div>`;
      }).join('') || '<div class="empty">No generator linked to this site.</div>'}
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px;align-items:center;flex-wrap:wrap">
        ${allSent ? `<span class="small muted">Everything is submitted for ${fdate(st.date)}. ${isMgr() ? 'Use Edit to correct a value.' : 'If a value is wrong, report it: only a manager can correct it.'}</span>` : !isMgr() ? '<span class="small muted">Once saved, only a manager can correct a reading. Check before saving.</span>' : ''}
        <button data-act="flag">Report a problem</button>${isMgr() && anySent ? `<button data-act="edit-entry" data-id="${editing ? '' : `${st.date}|${st.tank}`}">${editing ? 'Cancel edit' : 'Edit'}</button>` : ''}${allSent ? '' : `<button class="primary" data-act="save-entry">Save readings for ${fdate(st.date)}</button>`}</div>
    </div>`;
  };

  function updateDiff(inp) {
    const out = inp.parentElement.querySelector('.diff'); if (!out) return;
    const prev = parseFloat(inp.dataset.prev), p = parseNum(inp.value);
    if (p.bad) { out.innerHTML = '· <span class="down">not a number</span>'; return; }
    if (isNaN(prev) || p.value == null) { out.textContent = ''; return; }
    const d = p.value - prev;
    if (inp.dataset.mode === 'tank') out.innerHTML = `· <span class="${d > 0 ? 'up' : ''}">${d > 0 ? '+' : ''}${fmt(d)} L</span>`;
    else out.innerHTML = d < 0 ? `· <span class="down">lower than previous</span>` : `· <span class="up">+${fmt(d, 2)}</span>`;
  }

  async function saveEntry() {
    const st = S.entry, date = st.date, tankId = st.tank, tank = S.c.E.get(tankId);
    const el = (k) => $(`[data-e="${k}"]`);
    const num = (k, label) => { const e = el(k); if (!e || e.disabled) return undefined; const p = parseNum(e.value); if (p.bad) { e.focus(); throw new Error(`"${e.value}" is not a number (${label}). Nothing was saved.`); } return p.value; };
    const delta = (k, v) => { const e = el(k), p = parseFloat(e.dataset.prev); return isNaN(p) || v == null ? null : { d: v - p, gap: e.dataset.prevdate ? Calc.dayDiff(e.dataset.prevdate, date) : 0 }; };
    const inserts = [], updates = [], warn = [];
    let tankOp = null;
    try {
      const tr = S.db.tank_readings.find((r) => r.date === date && r.tank_id === tankId);
      const level = num('level', 'tank level');
      if (level != null && (!tr || Number(tr.diesel_level) !== level)) {
        tankOp = tr ? () => Store.update('tank_readings', tr.id, { diesel_level: level }) : () => Store.insert('tank_readings', { date, tank_id: tankId, diesel_level: level });
        const dl = delta('level', level);
        if (tank.capacity_l && level > tank.capacity_l) warn.push(`Tank level ${fmt(level)} L is more than the tank holds (${fmt(tank.capacity_l)} L)`);
        else if (dl && dl.d > 0 && !S.db.deliveries.some((d) => d.tank_id === tankId && d.date > el('level').dataset.prevdate && d.date <= date)) warn.push(`Tank level went UP by ${fmt(dl.d)} L but no delivery is recorded. Add the delivery, or check the level`);
      }
      for (const g of S.c.gens.filter((x) => x.linked_tank_id === tankId && x.active !== false)) {
        const r = S.db.generator_readings.find((x) => x.date === date && x.generator_id === g.id);
        const h = num('h:' + g.id, `${g.name}, hours`), k = num('k:' + g.id, `${g.name}, kWh`);
        if (h === undefined) continue; // locked: already saved
        const notes = (el('n:' + g.id).value || '').trim() || null;
        if (h == null && k == null) { if (r) throw new Error(`${g.name}: to remove a saved reading, use Readings → Delete.`); continue; }
        if (!r && !isMgr() && (h == null || k == null)) { el((h == null ? 'h:' : 'k:') + g.id).focus(); throw new Error(`${g.name}: enter both the hours meter and the kWh meter (or leave both empty).`); }
        if (r && (r.hours_reading == null ? null : Number(r.hours_reading)) === h && (r.kwh_reading == null ? null : Number(r.kwh_reading)) === k && (r.notes || null) === notes) continue;
        const dh = delta('h:' + g.id, h), dk = delta('k:' + g.id, k);
        if (dh && dh.d < 0) warn.push(`${g.name}: hours meter is LOWER than the previous reading`);
        else if (dh && dh.gap > 0 && dh.d > 24 * dh.gap + 0.5) warn.push(`${g.name}: ${fmt(dh.d, 1)} hours in ${dh.gap} day(s) is more than the time elapsed`);
        if (dk && dk.d < 0) warn.push(`${g.name}: kWh meter is LOWER than the previous reading`);
        else if (dk && dh && dh.d > 0.5 && g.capacity_kw && dk.d > g.capacity_kw * dh.d * 1.1) warn.push(`${g.name}: ${fmt(dk.d)} kWh in ${fmt(dh.d, 1)} h is more than this generator can produce`);
        if (r) updates.push(() => Store.update('generator_readings', r.id, { hours_reading: h, kwh_reading: k, notes }));
        else inserts.push({ date, generator_id: g.id, tank_id: tankId, hours_reading: h, kwh_reading: k, notes });
      }
    } catch (e) { return toast(e.message, true); }
    if (!tankOp && !inserts.length && !updates.length) return toast('Nothing new to save.');
    // An employee on a missed day: make sure today's readings are not saved under that older day by mistake.
    if (!isMgr() && date !== today() && !confirm(`These readings will be saved for ${fdate(date)}, a day that was missed, NOT for today.\n\nIf they are today's readings, press Cancel and choose "Today" at the top.\n\nSave for ${fdate(date)}?`)) return;
    if (warn.length && !confirm(`Please check before saving:\n\n• ${warn.join('\n• ')}\n\nSave anyway?`)) return;
    const btn = $('[data-act="save-entry"]'); if (btn) btn.disabled = true;
    try {
      if (inserts.length) await Store.insert('generator_readings', inserts); // one request: all generators or none
      if (tankOp) await tankOp();
      for (const u of updates) await u();
      for (const key of Object.keys(S.draft)) if (key.startsWith(`${date}|${tankId}|`)) delete S.draft[key];
      st.edit = null; st.keep = `${date}|${tankId}`;
      await refresh(); toast(`Readings saved for ${fdate(date)}`);
    } catch (e) { await refresh(); toast(`${e.message} Check what was saved before trying again.`, true); }
  }

  V.readings = () => {
    const c = S.c, f = S.f;
    const gensOf = c.gens.filter((g) => !f.tank || g.linked_tank_id === f.tank);
    let rows = c.rows.filter((r) => (!f.code || (r.cycle && r.cycle.code === f.code)) && (!f.tank || (r.tank && r.tank.id === f.tank)) && (!f.gen || r.gen.id === f.gen));
    const total = rows.length, limit = f.limit || 150;
    rows = rows.slice(0, limit);
    // A generator with no reading saved yet has no line of its own: say so, or it looks forgotten.
    const empty = f.code ? [] : gensOf.filter((g) => g.active !== false && (!f.gen || g.id === f.gen) && !c.rows.some((r) => r.gen.id === g.id));
    return `<div class="head"><h1>Readings</h1><span class="sp"></span><a class="btn noprint" href="#entry">+ Daily entry</a></div>
    <div class="filters">
      <div><label>Cycle</label><select data-f="code">${opts(c.codes.map((x) => [x, x]), f.code, 'All cycles')}</select></div>
      <div><label>Site</label><select data-f="tank">${opts(c.tanks.map((t) => [t.id, t.name]), f.tank, 'All sites')}</select></div>
      <div><label>Generator</label><select data-f="gen">${opts(gensOf.map((g) => [g.id, g.name]), f.gen, 'All generators')}</select></div>
    </div>
    <div class="card"><div class="tw" style="border-top:0;margin-top:-16px"><table><thead><tr><th>Date</th><th>Cycle</th><th>Generator</th><th class="num">Hours meter</th><th class="num">Working h</th><th class="num">kWh meter</th><th class="num">Working kWh</th><th class="num">Tank level</th><th class="num">Tank used</th><th class="num">Diesel share</th><th class="num">kWh/L</th><th>Status</th><th>Notes</th>${isMgr() ? '<th></th>' : ''}</tr></thead>
    <tbody>${empty.map((g) => `<tr><td>–</td><td>–</td><td>${esc(g.name)}</td><td colspan="${isMgr() ? 11 : 10}"><span class="pill missing">No reading entered yet</span> <a class="noprint" href="#entry" data-act="go-entry" data-id="${g.linked_tank_id}">Open Daily entry</a></td></tr>`).join('')}${rows.map((r) => {
      const d = r.tankDay;
      const flag = r.kBroken ? `<span class="pill warn">kWh meter broken: ${r.kFromDiesel ? 'estimated from the diesel' : r.kEstimated ? 'estimated from hours' : r.kUnknown ? 'cannot be estimated' : 'did not run'}</span>` : r.kEstimated ? '<span class="pill warn">kWh estimated from hours</span>' : r.oddH || r.oddK ? '<span class="pill bad">Meter value not counted</span>' : r.resetH || r.resetK ? '<span class="pill warn">Meter restarted</span>' : d && d.consumed != null && d.consumed < 0 ? '<span class="pill warn">Level rose: delivery missing?</span>' : !d ? '<span class="pill missing">No tank level</span>' : pill(r.status) + (r.kSpan > 1 ? ` <span class="small muted">kWh of ${r.kDays} days</span>` : '');
      return `<tr><td>${fdate(r.date)}</td><td>${esc(r.cycle ? r.cycle.code : '–')}</td><td>${esc(r.gen.name)}</td><td class="num">${fmt(r.hours, 2)}</td><td class="num">${fmt(r.workH, 2)}</td><td class="num">${fmt(r.kwh, 1)}</td><td class="num">${r.kEstimated ? '≈ ' : ''}${fmt(r.workK, 1)}</td>
        <td class="num">${d ? fmt(d.level) : '–'}</td><td class="num">${d ? fmt(d.consumed) : '–'}</td><td class="num">${fmt(r.fuel, 1)}</td><td class="num">${fmt(r.eff, 2)}</td><td>${flag}</td><td class="small">${esc(r.notes)}</td>
        ${isMgr() ? `<td class="act"><button class="ghost" data-act="edit-reading" data-id="${r.id}">Edit</button><button class="ghost danger" data-act="del-reading" data-id="${r.id}">Delete</button></td>` : ''}</tr>`;
    }).join('')}
    ${rows.length || empty.length ? '' : '<tr><td colspan="14" class="empty">No readings for this filter.</td></tr>'}</tbody></table></div></div>
    ${total > limit ? `<p class="muted">Showing ${limit} of ${total}. <button data-act="more">Show more</button></p>` : `<p class="muted small">${total} reading(s). Diesel share: idle generators count ${Calc.IDLE_RATE} L/h, the rest of the tank's consumption is split by kWh. A kWh reading that follows days without one is spread over those days.</p>`}`;
  };

  V.deliveries = () => {
    const c = S.c, f = S.f;
    const rows = S.db.deliveries.map((d) => ({ ...d, tank: c.E.get(d.tank_id), cycle: c.cycleFor(d.tank_id, d.date) }))
      .filter((d) => (!f.code || (d.cycle && d.cycle.code === f.code)) && (!f.tank || d.tank_id === f.tank)).sort((a, b) => (a.date < b.date ? 1 : -1));
    const L = rows.reduce((s, d) => s + Number(d.liters), 0), U = rows.reduce((s, d) => s + d.liters * (d.price_per_liter || 0), 0);
    return `<div class="head"><h1>Diesel deliveries</h1><span class="sp"></span><button class="primary" data-act="add-delivery">+ Add delivery</button></div>
    <div class="filters"><div><label>Cycle</label><select data-f="code">${opts(c.codes.map((x) => [x, x]), f.code, 'All cycles')}</select></div>
      <div><label>Site</label><select data-f="tank">${opts(c.tanks.map((t) => [t.id, t.name]), f.tank, 'All sites')}</select></div></div>
    <div class="card"><div class="tw" style="border-top:0;margin-top:-16px"><table><thead><tr><th>Date</th><th>Cycle</th><th>Tank</th><th class="num">Litres</th><th class="num">Price / L</th><th class="num">Total</th><th>Reference</th><th>By</th>${isMgr() ? '<th></th>' : ''}</tr></thead>
    <tbody>${rows.map((d) => `<tr><td>${fdate(d.date)}</td><td>${esc(d.cycle ? d.cycle.code : '–')}</td><td>${esc(d.tank ? d.tank.name : '?')}</td><td class="num">${fmt(d.liters)}</td><td class="num">${d.price_per_liter == null ? '–' : '$' + fmt(d.price_per_liter, 3)}</td><td class="num">${d.price_per_liter == null ? '–' : usd(d.liters * d.price_per_liter)}</td><td>${esc(d.reference)}</td><td class="small muted">${esc(d.created_by)}</td>
      ${isMgr() ? `<td class="act"><button class="ghost" data-act="edit-delivery" data-id="${d.id}">Edit</button><button class="ghost danger" data-act="del-delivery" data-id="${d.id}">Delete</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="9" class="empty">No delivery yet.</td></tr>'}</tbody>
    ${rows.length ? `<tfoot><tr><td colspan="3">Total</td><td class="num">${fmt(L)}</td><td class="num">${L ? '$' + fmt(U / L, 3) : ''}</td><td class="num">${usd(U)}</td><td colspan="${isMgr() ? 3 : 2}"></td></tr></tfoot>` : ''}</table></div></div>`;
  };
  function deliveryForm(d) {
    const c = S.c;
    openForm({ title: d ? 'Edit delivery' : 'Add diesel delivery', fields: [
      { name: 'date', label: 'Date', type: 'date', value: d ? d.date : today(), required: true },
      { name: 'tank_id', label: 'Tank', type: 'select', options: c.tanks.map((t) => [t.id, t.name]), value: d ? d.tank_id : S.f.tank || (c.tanks[0] && c.tanks[0].id), required: true },
      { name: 'liters', label: 'Litres delivered', type: 'number', value: d && d.liters, required: true },
      { name: 'price_per_liter', label: 'Price per litre (USD)', type: 'number', value: d && d.price_per_liter },
      { name: 'reference', label: 'Reference / receipt', value: d && d.reference },
    ], onSubmit: (v) => (d ? Store.update('deliveries', d.id, v) : Store.insert('deliveries', v)) });
  }

  const SVC = [...Calc.SERVICE_TYPES.map((s) => s.type), 'Other'];
  V.services = () => {
    const c = S.c, f = S.f;
    const rows = S.db.services.filter((s) => !f.gen || s.generator_id === f.gen).sort((a, b) => (a.date < b.date ? 1 : -1));
    return `<div class="head"><h1>Service log</h1><span class="sp"></span><button class="primary noprint" data-act="add-service">+ Add service</button></div>
    <div class="filters"><div><label>Generator</label><select data-f="gen">${opts(c.gens.map((g) => [g.id, g.name]), f.gen, 'All generators')}</select></div></div>
    <div class="card"><div class="tw" style="border-top:0;margin-top:-16px"><table><thead><tr><th>Date</th><th>Generator</th><th>Service</th><th class="num">Hours at service</th><th class="num">Oil added (L)</th><th>Mechanic / notes</th><th class="num">Hours before meter reset</th><th>By</th>${isMgr() ? '<th></th>' : ''}</tr></thead>
    <tbody>${rows.map((s) => `<tr><td>${fdate(s.date)}</td><td>${esc((c.E.get(s.generator_id) || {}).name || '?')}</td><td>${esc(s.service_type)}</td><td class="num">${fmt(s.hours_at_service, 2)}</td><td class="num">${s.oil_added_l == null ? '' : fmt(s.oil_added_l, 1)}</td><td class="wrap">${esc(s.notes)}</td><td class="num">${s.hours_before_reset == null ? '' : fmt(s.hours_before_reset, 2)}</td><td class="small muted">${esc(s.created_by)}</td>
      ${isMgr() ? `<td class="act"><button class="ghost" data-act="edit-service" data-id="${s.id}">Edit</button><button class="ghost danger" data-act="del-service" data-id="${s.id}">Delete</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="9" class="empty">No service yet.</td></tr>'}</tbody></table></div></div>`;
  };
  function serviceForm(s, genId) {
    const c = S.c;
    // Opened from a generator in Health: that generator is chosen, and its last hours meter is shown as a reminder.
    const gen = !s && genId && c.E.get(genId);
    const last = gen && c.rows.find((r) => r.gen.id === gen.id && r.hours != null);
    openForm({ title: s ? 'Edit service' : gen ? `Add service · ${gen.name}` : 'Add service', fields: [
      { name: 'date', label: 'Service date', type: 'date', value: s ? s.date : today(), required: true },
      { name: 'generator_id', label: 'Generator', type: 'select', options: c.gens.map((g) => [g.id, g.name]), value: s ? s.generator_id : gen ? gen.id : S.f.gen || (c.gens[0] && c.gens[0].id), required: true },
      { name: 'service_type', label: 'Service type', type: 'select', options: SVC.map((x) => [x, x]), value: s ? s.service_type : SVC[0], required: true },
      { name: 'hours_at_service', label: 'Hours meter at service', type: 'number', value: s && s.hours_at_service, hint: last ? `Last reading: ${fmt(last.hours, 2)} h on ${fdate(last.date)}. The countdown restarts from the value you type here.` : 'The countdown restarts from this value.' },
      { name: 'oil_added_l', label: 'Oil added (litres)', type: 'number', value: s && s.oil_added_l },
      { name: 'notes', label: 'Mechanic / notes', type: 'textarea', value: s && s.notes },
      { name: 'hours_before_reset', label: 'Extra hours the readings do not show', type: 'number', value: s && s.hours_before_reset, hint: 'Only if the hours meter was reset or replaced after this service: hours run that no reading captured.' },
    ], onSubmit: (v) => (s ? Store.update('services', s.id, v) : Store.insert('services', v)) });
  }

  V.health = () => {
    const hs = S.c.health();
    return `<div class="head"><h1>Generator health</h1><span class="sp"></span><a class="btn" href="#services">Service log</a><button class="primary" data-act="add-service">+ Add service</button></div>
    <p class="muted" style="margin-top:-8px">Hours left before each change. After a change, add it as a service: its countdown starts again.${isMgr() ? ' Generators and sites are added in <a href="#settings">Settings</a>.' : ''}</p>
    <div class="cols">${hs.map((h) => `<div class="card" style="margin:0">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h2 style="margin:0">${esc(h.gen.name)}</h2>${pill(h.overall)}</div>
      ${h.items.map((i) => { const pct = i.remaining == null || !i.interval ? 0 : Math.max(0, Math.min(100, (i.remaining / i.interval) * 100));
        return `<div class="h-item"><div class="top"><b>${i.label}</b>${pill(i.status)}</div><div class="bar"><i class="${i.status.k}" style="width:${i.status.k === 'bad' ? 100 : pct}%"></i></div>
        <div class="small muted">${i.last ? `${i.remaining < 0 ? `<b style="color:var(--bad)">${fmt(-i.remaining, 0)} h overdue</b>` : `${fmt(i.remaining, 0)} h left${i.dueDays != null ? ` (about ${fmt(i.dueDays, 0)} days)` : ''}`} of ${fmt(i.interval)} h · last on ${fdate(i.last.date)}${i.last.hours_at_service != null ? ` at ${fmt(i.last.hours_at_service, 2)} h` : ''}` : `No "${esc(i.type)}" in the service log · every ${fmt(i.interval)} h`}</div></div>`; }).join('')}
      <div style="margin-top:14px;text-align:right"><button data-act="add-service" data-id="${h.gen.id}">+ Add service</button></div>
      </div>`).join('') || '<div class="card empty">No generator yet.</div>'}</div>`;
  };

  V.stock = () => {
    const rows = S.c.stock();
    return `<div class="head"><h1>Stock &amp; reconciliation</h1></div>
    <div class="card"><div class="tw" style="border-top:0;margin-top:-16px"><table><thead><tr><th>Cycle</th><th>Tank</th><th>Period</th><th class="num">Opening stock</th><th class="num">Delivered</th><th class="num">Consumed</th><th class="num">Calculated stock</th><th class="num">Physical check</th><th class="num">Variance</th><th></th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td><b>${esc(r.cycle.code)}</b> <span class="muted small">${esc(r.cycle.status)}</span></td><td>${esc(r.tank.name)}</td><td class="small">${fdate(r.cycle.start_date)} → ${fdate(r.cycle.end_date)}</td><td class="num">${fmt(r.opening)}</td><td class="num">${fmt(r.delivered)}</td><td class="num">${fmt(r.consumed)}</td><td class="num">${fmt(r.calculated)}</td><td class="num">${fmt(r.physical)}</td>
      <td class="num">${r.variance == null ? '–' : `<span class="pill ${Math.abs(r.variance) <= 50 ? 'ok' : r.variance < 0 ? 'bad' : 'warn'}">${r.variance > 0 ? '+' : ''}${fmt(r.variance)}</span>`}</td>
      <td class="act"><button class="ghost" data-act="stock-check" data-id="${r.cycle.id}">Enter check</button>${r.cycle.status === 'Open' ? `<button class="ghost" data-act="close-cycle" data-id="${r.cycle.id}"><b>Close cycle</b></button>` : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">No cycle yet.</td></tr>'}</tbody></table></div></div>
    <p class="muted small">Calculated = opening + delivered − consumed. Opening stock = physical check of the previous cycle (or the value forced on the cycle). Variance = physical check − calculated.</p>`;
  };

  V.report = () => {
    const c = S.c; if (!S.f.rcode || !c.codes.includes(S.f.rcode)) { const cur = c.tanks.map((t) => c.cycleFor(t.id, today())).find(Boolean); S.f.rcode = cur ? cur.code : c.codes[0]; }
    if (!S.f.rcode) return `<div class="head"><h1>Monthly report</h1></div><div class="card empty">No cycle yet.</div>`;
    const r = c.report(S.f.rcode);
    return `<div class="head"><h1>${esc((window.APP_CONFIG || {}).SITE_NAME || '')} · Monthly report</h1><span class="sp"></span>
      <select data-f="rcode" style="width:auto" class="noprint">${opts(c.codes.map((x) => [x, 'Cycle ' + x]), S.f.rcode)}</select><button class="noprint" data-act="print">Print</button></div>
    <div class="grid"><div class="kpi"><span>Total kWh</span><b>${fmt(r.tot.kwh)}</b><em>cycle ${esc(r.code)}${r.tot.kwhEstimated > 0 ? ` · ${fmt(r.tot.kwhEstimated)} estimated` : ''}</em></div>
      <div class="kpi"><span>Total diesel</span><b>${fmt(r.tot.consumed)}</b><em>litres consumed</em></div>
      <div class="kpi"><span>Average efficiency</span><b>${fmt(r.tot.eff, 2)}</b><em>kWh per litre</em></div>
      <div class="kpi"><span>Total fuel cost</span><b>${usd(r.tot.cost)}</b><em>${r.tot.kwh > 0 && r.tot.cost != null ? '$' + fmt(r.tot.cost / r.tot.kwh, 3) + ' per kWh' : ''}</em></div></div>
    <div class="card"><h2>Per site</h2><div class="tw"><table><thead><tr><th>Site</th><th>Period</th><th class="num">kWh</th><th class="num">Hours</th><th class="num">Diesel used (L)</th><th class="num">kWh/L</th><th class="num">Delivered (L)</th><th class="num">Bought</th><th class="num">Avg price / L</th><th class="num">Fuel cost</th></tr></thead>
      <tbody>${r.sites.map((s) => `<tr><td>${esc(s.tank.name)}</td><td class="small">${fdate(s.cycle.start_date)} → ${fdate(s.cycle.end_date)}</td><td class="num">${fmt(s.kwh)}</td><td class="num">${fmt(s.hours, 1)}</td><td class="num">${fmt(s.consumed)}</td><td class="num">${fmt(s.eff, 2)}</td><td class="num">${fmt(s.delivered)}</td><td class="num">${usd(s.deliveredUsd)}</td><td class="num">${s.price == null ? '–' : '$' + fmt(s.price, 3)}</td><td class="num">${usd(s.cost)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h2>Per generator</h2><div class="tw"><table><thead><tr><th>Generator</th><th class="num">Days</th><th class="num">Working hours</th><th class="num">kWh</th><th class="num">Diesel share (L)</th><th class="num">kWh/L</th><th>Status</th><th class="num">Fuel cost</th></tr></thead>
      <tbody>${r.perGen.map((g) => `<tr><td>${esc(g.gen.name)}</td><td class="num">${g.days}</td><td class="num">${fmt(g.hours, 1)}</td><td class="num">${g.kwhEstimated > 0 ? '≈ ' : ''}${fmt(g.kwh)}</td><td class="num">${fmt(g.fuel)}</td><td class="num">${fmt(g.eff, 2)}</td><td>${pill(Calc.effStatus(g.eff))}</td><td class="num">${usd(g.cost)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No readings in this cycle.</td></tr>'}</tbody></table></div></div>${X.reportExtra ? X.reportExtra(r) : ''}`;
  };

  V.settings = () => {
    const c = S.c, tab = S.adminTab;
    const tabs = [['entities', 'Sites & generators'], ['cycles', 'Cycles'], ['users', 'Users & access'], ['import', 'Import / backup'], ['audit', 'Change history']];
    let body = '';
    if (tab === 'entities') body = `<div class="card"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Tanks and generators</h2><span class="sp"></span><button data-act="add-site">+ Site (tank + generators)</button><button data-act="add-tank">+ Tank</button><button class="primary" data-act="add-gen">+ Generator</button></div>
      <div class="tw"><table><thead><tr><th>Name</th><th>Type</th><th>Linked tank</th><th class="num">Capacity</th><th class="num">Oil (h)</th><th class="num">Marwaha (h)</th><th class="num">Sebabet (h)</th><th>Active</th><th></th></tr></thead>
      <tbody>${[...c.tanks, ...c.gens].map((e) => `<tr><td><b>${esc(e.name)}</b></td><td>${e.category === 'tank' ? 'Tank' : 'Generator'}</td><td>${esc((c.E.get(e.linked_tank_id) || {}).name)}</td><td class="num">${e.capacity_kw ? fmt(e.capacity_kw) : e.capacity_l ? fmt(e.capacity_l) + ' L' : ''}</td>
        ${e.category === 'generator' ? `<td class="num">${fmt(e.oil_interval_h)}</td><td class="num">${fmt(e.marwaha_interval_h)}</td><td class="num">${fmt(e.sebabet_interval_h)}</td>` : '<td></td><td></td><td></td>'}
        <td>${e.active === false ? '<span class="pill missing">Off</span>' : '<span class="pill ok">Yes</span>'}</td><td class="act"><button class="ghost" data-act="edit-entity" data-id="${e.id}">Edit</button><button class="ghost danger" data-act="del-entity" data-id="${e.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="9" class="empty">Nothing yet.</td></tr>'}</tbody></table></div></div>${X.faults ? X.faults() : ''}`;
    if (tab === 'cycles') body = `<div class="card"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Cycles</h2><span class="sp"></span><button class="primary" data-act="add-cycle">+ New cycle</button></div>
      <div class="tw"><table><thead><tr><th>Cycle</th><th>Tank</th><th>Month</th><th>Start</th><th>End</th><th>Status</th><th></th></tr></thead>
      <tbody>${[...c.cycles].reverse().map((x) => `<tr><td><b>${esc(x.code)}</b></td><td>${esc((c.E.get(x.tank_id) || {}).name)}</td><td>${esc(x.month)} ${esc(x.year)}</td><td>${fdate(x.start_date)}</td><td>${fdate(x.end_date)}</td><td><span class="pill ${x.status === 'Open' ? 'ok' : 'missing'}">${esc(x.status)}</span></td>
        <td class="act"><button class="ghost" data-act="edit-cycle" data-id="${x.id}">Edit</button><button class="ghost danger" data-act="del-cycle" data-id="${x.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">No cycle yet.</td></tr>'}</tbody></table></div></div>`;
    if (tab === 'users') body = `<div class="card"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Who can sign in</h2><span class="sp"></span><button class="primary" data-act="add-user">+ Add person</button></div>
      <p class="small muted">A person signs in with their email and password. Employee: can add readings, deliveries and services, and see everything except Stock, Monthly report and Settings. Manager: everything, including corrections. Monitor: only the phone view (the numbers of the day), and cannot add or change anything.</p>
      <div class="tw"><table><thead><tr><th>Email</th><th>Name</th><th>Access</th><th></th></tr></thead>
      <tbody>${S.db.profiles.map((p) => `<tr><td>${esc(p.email)}</td><td>${esc(p.full_name)}</td><td><span class="pill ${p.role === 'manager' ? 'warn' : 'ok'}" style="text-transform:capitalize">${esc(p.role)}</span></td>
        <td class="act">${p.email === S.me.email ? '<span class="small muted">you</span>' : `<button class="ghost" data-act="edit-user" data-id="${esc(p.email)}">Edit</button><button class="ghost danger" data-act="del-user" data-id="${esc(p.email)}">Remove</button>`}</td></tr>`).join('')}</tbody></table></div></div>`;
    if (tab === 'import') {
      const p = S.pendingImport;
      body = `<div class="card"><h2>Import from the Google Sheet</h2>
        <p class="small muted">In Google Sheets: File → Download → Microsoft Excel (.xlsx). Then choose that file here. The import <b>replaces</b> all sites, cycles, readings, deliveries and services (not the user list).</p>
        <input type="file" accept=".xlsx,.json" data-import>
        <p class="small muted">You can also choose a backup file (.json) made with the button below, to restore it.</p>
        ${p ? `<div style="margin-top:14px"><b>Found in ${esc(p.name)}:</b>
          <ul>${['entities', 'cycles', 'generator_readings', 'tank_readings', 'deliveries', 'services'].map((t) => `<li>${(p.data[t] || []).length} ${t.replace('_', ' ')}</li>`).join('')}</ul>
          ${p.warnings.length ? `<div class="demo-bar">${p.warnings.map(esc).join('<br>')}</div>` : ''}
          ${p.errors.length ? `<div class="demo-bar err-bar"><b>This file cannot be imported yet. Fix these in the sheet and download it again:</b><br>${p.errors.slice(0, 20).map(esc).join('<br>')}${p.errors.length > 20 ? `<br>… and ${p.errors.length - 20} more` : ''}</div>`
            : '<button class="primary" data-act="do-import">Replace all data with this file</button><div class="small muted" style="margin-top:6px">A backup of the current data is downloaded first. The import is all-or-nothing.</div>'}</div>` : ''}</div>
      <div class="card"><h2>Backup</h2><p class="small muted">Downloads everything in one file. Keep a copy from time to time.</p><button data-act="backup">Download backup</button>
        ${!Store.live ? ' <button class="danger" data-act="reset-demo">Reset demo data</button>' : ''}</div>`;
    }
    if (X.adminTab) body = X.adminTab(tab) || body;
    return `<div class="head"><h1>Settings</h1></div><div class="tabs">${tabs.map(([id, l]) => `<button data-act="tab" data-id="${id}" class="${id === tab ? 'on' : ''}">${l}</button>`).join('')}</div>${body}`;
  };

  function entityForm(e, category) {
    const c = S.c, cat = e ? e.category : category;
    const fields = [{ name: 'name', label: 'Name', value: e && e.name, required: true }];
    if (cat === 'generator') fields.push(
      { name: 'linked_tank_id', label: 'Linked tank', type: 'select', options: c.tanks.map((t) => [t.id, t.name]), value: e ? e.linked_tank_id : c.tanks[0] && c.tanks[0].id, required: true },
      { name: 'capacity_kw', label: 'Capacity in kVA (as on its plate)', type: 'number', value: e && e.capacity_kw, hint: 'Used to spot impossible kWh values.' },
      { name: 'oil_interval_h', label: 'Oil change every (hours)', type: 'number', value: e ? e.oil_interval_h : 300, required: true },
      { name: 'marwaha_interval_h', label: 'Marwaha change every (hours)', type: 'number', value: e ? e.marwaha_interval_h : 5000, required: true },
      { name: 'sebabet_interval_h', label: 'Sebabet replacement every (hours)', type: 'number', value: e ? e.sebabet_interval_h : 5000, required: true });
    if (cat === 'tank') fields.push(
      { name: 'capacity_l', label: 'Tank size (litres)', type: 'number', value: e && e.capacity_l, hint: 'Used for the gauge on the dashboard.' },
      { name: 'reorder_level_l', label: 'Order diesel when below (litres)', type: 'number', value: e && e.reorder_level_l });
    if (cat === 'generator' && !e) fields.push(
      { name: 'start_hours', label: 'Hours meter today', type: 'number', hint: 'What its hours meter shows now. Work is counted from this value.' },
      { name: 'start_kwh', label: 'kWh meter today', type: 'number', hint: 'What its kWh meter shows now.' });
    fields.push({ name: 'active', label: 'Active', type: 'select', options: [['yes', 'Yes'], ['no', 'No (hidden from daily entry)']], value: e && e.active === false ? 'no' : 'yes', required: true });
    openForm({ title: (e ? 'Edit ' : 'Add ') + (cat === 'tank' ? 'tank' : 'generator'), fields, note: e || cat !== 'generator' ? '' : 'It appears in Daily entry, Health and the reports as soon as you save.',
      onSubmit: async (v) => {
        v.active = v.active === 'yes';
        const { start_hours: sh, start_kwh: sk, ...row } = v;
        const same = S.db.entities.find((x) => x.id !== (e && e.id) && String(x.name).trim().toLowerCase() === String(row.name).trim().toLowerCase());
        if (same) throw new Error(`"${same.name}" already exists. Choose another name.`);
        if (e) return Store.update('entities', e.id, row);
        const [made] = await Store.insert('entities', { category: cat, linked_tank_id: null, ...row });
        // Starting meter values: saved as its first reading, so the first day of work is counted.
        if (cat === 'generator' && (sh != null || sk != null)) {
          try { await Store.insert('generator_readings', { date: today(), generator_id: made.id, tank_id: row.linked_tank_id, hours_reading: sh, kwh_reading: sk, notes: 'Starting meter values' }); }
          catch (er) { await refresh(); throw new Error(`The generator was added, but its starting meter values were not saved (${er.message || er}). Enter them in Daily entry.`); }
        }
      } });
  }
  // A new site in one step: its tank, the running cycle and its generators.
  function siteForm() {
    const now = new Date();
    const open = [...S.db.cycles].filter((x) => x.status === 'Open' && !x.end_date).sort((a, b) => (a.start_date < b.start_date ? 1 : -1))[0];
    const code = open ? open.code : `${now.getMonth() + 1}_${String(now.getFullYear()).slice(2)}`;
    openForm({ title: 'Add site', note: `Creates the tank, puts it in cycle ${code} from today, and adds its generators. Everything can be changed later in Settings.`, fields: [
      { name: 'name', label: 'Tank name', required: true, hint: 'The site and its tank, for example "Jounieh - Khezen".' },
      { name: 'capacity_l', label: 'Tank size (litres)', type: 'number', hint: 'Used for the gauge on the dashboard.' },
      { name: 'reorder_level_l', label: 'Order diesel when below (litres)', type: 'number' },
      { name: 'level', label: 'Diesel in the tank today (litres)', type: 'number', hint: 'Consumption is counted from this level.' },
      { name: 'gens', label: 'Generators, one per line', type: 'textarea', hint: 'Name, then its capacity in kVA if you know it. For example: Jounieh - G1, 500' },
    ], onSubmit: async (v) => {
      const taken = (n) => S.db.entities.find((x) => String(x.name).trim().toLowerCase() === n.toLowerCase());
      if (taken(v.name)) throw new Error(`"${taken(v.name).name}" already exists. Choose another name.`);
      const gens = [];
      for (const line of String(v.gens || '').split('\n').map((l) => l.trim()).filter(Boolean)) {
        const m = line.match(/^(.*?)[,;]\s*([^,;]*)$/), name = (m ? m[1] : line).trim(), cap = m && m[2].trim() ? parseNum(m[2]) : null;
        if (!name) throw new Error(`A generator line has no name: "${line}".`);
        if (cap && (cap.bad || cap.value == null)) throw new Error(`"${m[2]}" is not a number (capacity of ${name}).`);
        if (taken(name) || name.toLowerCase() === v.name.toLowerCase() || gens.some((g) => g.name.toLowerCase() === name.toLowerCase())) throw new Error(`"${name}" is used twice or already exists. Choose another name.`);
        gens.push({ name, capacity_kw: cap ? cap.value : null });
      }
      const [tank] = await Store.insert('entities', { category: 'tank', linked_tank_id: null, name: v.name, capacity_l: v.capacity_l, reorder_level_l: v.reorder_level_l, active: true });
      try {
        await Store.insert('cycles', { tank_id: tank.id, code, month: open ? open.month : now.toLocaleString('en-US', { month: 'long' }), year: open ? open.year : now.getFullYear(), start_date: today(), end_date: null, status: 'Open', opening_stock: v.level, physical_check: null });
        if (v.level != null) await Store.insert('tank_readings', { date: today(), tank_id: tank.id, diesel_level: v.level });
        if (gens.length) await Store.insert('entities', gens.map((g) => ({ category: 'generator', linked_tank_id: tank.id, oil_interval_h: 300, marwaha_interval_h: 5000, sebabet_interval_h: 5000, active: true, ...g })));
      } catch (er) { await refresh(); throw new Error(`The tank "${v.name}" was created, but the rest was not finished (${er.message || er}). Complete it in Settings → Sites & generators.`); }
    } });
  }
  function cycleForm(x) {
    const c = S.c, now = new Date();
    const tankOpts = c.tanks.map((t) => [t.id, t.name]);
    openForm({ title: x ? 'Edit cycle' : 'New cycle', note: x ? '' : 'Choose "All sites" to create the same cycle for every tank.', fields: [
      { name: 'tank_id', label: 'Tank', type: 'select', options: x ? tankOpts : [['*', 'All sites'], ...tankOpts], value: x ? x.tank_id : '*', required: true },
      { name: 'code', label: 'Cycle ID (month_year)', value: x ? x.code : `${now.getMonth() + 1}_${String(now.getFullYear()).slice(2)}`, required: true },
      { name: 'month', label: 'Month', value: x ? x.month : now.toLocaleString('en-US', { month: 'long' }) },
      { name: 'year', label: 'Year', type: 'number', value: x ? x.year : now.getFullYear() },
      { name: 'start_date', label: 'Start date', type: 'date', value: x ? x.start_date : today(), required: true },
      { name: 'end_date', label: 'End date', type: 'date', value: x && x.end_date, hint: 'Leave empty while the cycle is running.' },
      { name: 'status', label: 'Status', type: 'select', options: [['Open', 'Open'], ['Closed', 'Closed']], value: x ? x.status : 'Open', required: true },
      { name: 'opening_stock', label: 'Opening stock (litres), optional', type: 'number', value: x && x.opening_stock, hint: 'Empty = physical check of the previous cycle.' },
    ], onSubmit: (v) => {
      if (v.end_date && v.end_date < v.start_date) throw new Error('End date is before start date.');
      for (const id of v.tank_id === '*' ? c.tanks.map((t) => t.id) : [v.tank_id]) {
        const clash = S.db.cycles.find((cy) => cy.tank_id === id && (!x || cy.id !== x.id) && Calc.overlap(cy, v));
        if (clash) throw new Error(`These dates overlap cycle ${clash.code} of ${c.E.get(id).name} (${fdate(clash.start_date)} → ${clash.end_date ? fdate(clash.end_date) : 'still open'}).${clash.end_date ? '' : ' Close it first: Stock → Close cycle.'}`);
      }
      if (x) return Store.update('cycles', x.id, v);
      const ids = v.tank_id === '*' ? c.tanks.map((t) => t.id) : [v.tank_id];
      return Store.insert('cycles', ids.map((id) => ({ ...v, tank_id: id, physical_check: null })));
    } });
  }
  function userForm(p) {
    openForm({ title: p ? 'Edit access' : 'Add person', fields: [
      { name: 'email', label: 'Google email', type: 'email', value: p && p.email, required: true, disabled: !!p },
      { name: 'full_name', label: 'Name', value: p && p.full_name },
      { name: 'role', label: 'Access', type: 'select', options: [['employee', 'Employee'], ['monitor', 'Monitor (phone view only)'], ['manager', 'Manager']], value: p ? p.role : 'employee', required: true },
    ], onSubmit: (v) => (p ? Store.update('profiles', p.email, v) : Store.insert('profiles', { ...v, email: v.email.toLowerCase() })) });
  }

  // ---- Actions ---------------------------------------------------------------
  const find = (t, id) => S.db[t].find((x) => x.id === id);
  const A = {
    'go-entry': (id) => { S.entry = { date: today(), tank: id, seen: today() }; },
    'save-entry': saveEntry,
    'edit-entry': (id) => { S.entry.edit = id || null; render(); },
    more: () => { S.f.limit = (S.f.limit || 150) + 300; render(); },
    print: () => window.print(),
    tab: (id) => { S.adminTab = id; render(); },
    'add-delivery': () => deliveryForm(), 'edit-delivery': (id) => deliveryForm(find('deliveries', id)), 'del-delivery': (id) => del('deliveries', id, 'delivery'),
    'add-service': (id) => serviceForm(null, id), 'edit-service': (id) => serviceForm(find('services', id)), 'del-service': (id) => del('services', id, 'service'),
    'del-day-off': (id) => del('days_off', id, 'day off'),
    'edit-reading': (id) => { const r = find('generator_readings', id); openForm({ title: `Edit reading · ${S.c.E.get(r.generator_id).name} · ${fdate(r.date)}`, fields: [
      { name: 'date', label: 'Date', type: 'date', value: r.date, required: true },
      { name: 'hours_reading', label: 'Hours meter', type: 'number', value: r.hours_reading }, { name: 'kwh_reading', label: 'kWh meter', type: 'number', value: r.kwh_reading },
      { name: 'notes', label: 'Notes', value: r.notes }], note: 'To correct the tank level, open Daily entry on that date.', onSubmit: (v) => Store.update('generator_readings', id, v) }); },
    'del-reading': (id) => del('generator_readings', id, 'reading'),
    'stock-check': (id) => { const x = find('cycles', id); openForm({ title: `Physical check · ${x.code} · ${S.c.E.get(x.tank_id).name}`, fields: [
      { name: 'physical_check', label: 'Measured stock at the end of the cycle (litres)', type: 'number', value: x.physical_check }], onSubmit: (v) => Store.update('cycles', id, v) }); },
    'add-site': () => siteForm(), 'add-tank': () => entityForm(null, 'tank'), 'add-gen': () => entityForm(null, 'generator'), 'edit-entity': (id) => entityForm(find('entities', id)), 'del-entity': (id) => del('entities', id, 'item'),
    'add-cycle': () => cycleForm(), 'edit-cycle': (id) => cycleForm(find('cycles', id)), 'del-cycle': (id) => del('cycles', id, 'cycle'),
    'add-user': () => userForm(), 'edit-user': (id) => userForm(S.db.profiles.find((p) => p.email === id)), 'del-user': (id) => del('profiles', id, 'person'),
    'do-import': async () => {
      if (!confirm('This replaces ALL current sites, cycles, readings, deliveries and services with the content of the file. Continue?')) return;
      if (S.db.generator_readings.length) A.backup(); // safety copy of what is about to be replaced
      toast('Importing… please wait');
      try { await Importer.save(S.pendingImport.data); S.pendingImport = null; await refresh(); toast('Import done'); } catch (e) { await refresh(); toast('Import refused, nothing was changed: ' + e.message, true); }
    },
    backup: () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(S.db, null, 1)], { type: 'application/json' }));
      a.download = `generators-backup-${today()}.json`; a.click(); URL.revokeObjectURL(a.href);
    },
    'reset-demo': async () => { if (confirm('Reset the demo to its sample data?')) { Store.resetDemo(); await refresh(); } },
    'sign-out': async () => { await Store.signOut(); location.reload(); },
  };

  // ---- Shell -----------------------------------------------------------------
  function route() {
    let id = location.hash.slice(1) || 'dashboard';
    if (id === 'admin') id = 'settings'; // its former name: old links and bookmarks still open it
    const n = NAV.find((x) => x.id === id);
    return n && (!n.mgr || isMgr()) ? id : 'dashboard';
  }
  // In employee view (see Store): a yellow line at the bottom of every page says so, and is the way back.
  function viewBar() {
    if (!S.me.viewUntil) return '';
    const end = Store.employeeViewEnd();
    const ends = new Date(S.me.viewUntil).toLocaleTimeString('en-GB', { timeZone: 'Asia/Beirut', hour: '2-digit', minute: '2-digit' });
    return `<div class="view-bar" role="status"><span><b>Employee view</b> until ${esc(ends)}. What you save is real.</span>${end ? `<a href="${esc(end)}">Switch back</a>` : ''}</div>`;
  }
  function render() {
    const r = route(), cfg = window.APP_CONFIG || {};
    const nav = NAV.filter((n) => !n.card && (!n.mgr || isMgr()));
    const here = NAV.find((n) => n.id === r), up = here.card ? NAV.find((n) => n.id === (here.back || 'dashboard')) : null;
    // Back to the portal and its list of apps. Only when this site is opened through the portal.
    const portalHome = Store.portal() ? Store.portal().url + '/' : null;
    // The company on the first line, this app on the second: the same in every app.
    const brand = `<a class="as-brand" href="#dashboard"><img class="as-brand-mark" src="icons/logo.png" alt="" width="38" height="36"><span class="as-brand-text"><b>${esc(cfg.SITE_NAME || 'Aoun Station')}</b><small>Generators</small></span></a>`;
    $('#app').innerHTML = `<div class="shell${S.me.viewUntil ? ' in-view' : ''}">
      <header class="as-topbar">${brand}<button class="as-menu-button" type="button" data-menu aria-label="Open the menu">${ico('menu')}</button></header>
      <button class="as-scrim" type="button" data-menu aria-label="Close the menu"></button>
      <nav class="side as-side as-drawer">${brand}
      <div class="as-nav">${nav.map((n, i) => `${n.mgr && !nav[i - 1].mgr ? '<p class="as-nav-group">Manager</p>' : ''}<a href="#${n.id}" class="as-nav-link${n.id === r ? ' is-active' : ''}"${n.id === r ? ' aria-current="page"' : ''}>${ico(n.icon)}<span>${n.label}</span>${n.badge ? n.badge() : ''}</a>`).join('')}</div>
      <div class="who as-side-foot"><div class="as-who"><b title="${esc(S.me.email)}">${esc(S.me.name)}</b><span>${esc(S.me.role)}</span></div>
        ${isMgr() ? `<a class="as-nav-link" href="daily/index.html">${ico('phone')}<span>Phone view</span></a>` : ''}
        ${portalHome ? `<a class="as-nav-link" href="${esc(portalHome)}">${ico('apps')}<span>All apps</span></a>` : ''}
        <button class="as-nav-link" type="button" data-theme>${ico(isDark() ? 'sun' : 'moon')}<span>${isDark() ? 'Light mode' : 'Dark mode'}</span></button>
        ${S.me.demo ? `<select data-demo-role aria-label="Demo access level">${opts([['manager', 'View as manager'], ['monitor', 'View as monitor'], ['employee', 'View as employee']], S.me.role)}</select>` : `<button class="as-nav-link" data-act="sign-out">${ico('out')}<span>Sign out</span></button>`}</div>
    </nav><main>${S.me.demo ? '<div class="demo-bar"><b>Demo mode.</b> Data stays in this browser only. Switch between employee and manager in the menu. Connect the database (README) to go live.</div>' : ''}${up ? `<a class="back noprint" href="#${up.id}">‹ ${up.label}</a>` : ''}${V[r]()}</main>${viewBar()}</div>`;
    document.querySelectorAll('[data-prev]').forEach(updateDiff);
    if (X.afterRender) X.afterRender();
  }
  let seen = ''; // the data as last shown, to tell when someone else changed something
  async function refresh() { S.db = await Store.loadAll(); seen = JSON.stringify(S.db); S.c = Calc.build(S.db); render(); }
  // What other people enter shows up without reloading the page: checked every minute and when coming back
  // to the tab. The screen is only redrawn when something changed, and never while a form is open or a
  // field is being filled (what is typed in Daily entry is kept anyway).
  let checking = false;
  async function autoRefresh() {
    const idle = () => !document.hidden && !$('#dlg').open && !/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
    if (!S.db || checking || !idle()) return;
    checking = true;
    try {
      // The owner may have switched to employee view or back meanwhile, in another tab, or the view ended by itself.
      // No answer about the view (the connection dropped) changes nothing: only an answer does.
      const asked = S.me.mayView ? await Store.session() : null;
      const me = asked && asked.mayView ? asked : S.me;
      const db = await Store.loadAll(), now = JSON.stringify(db);
      if ((now === seen && me.viewUntil === S.me.viewUntil) || !idle()) return;
      const tw = $('main .tw'), left = tw ? tw.scrollLeft : 0;
      S.me = me; S.db = db; seen = now; S.c = Calc.build(db); render();
      if (left && $('main .tw')) $('main .tw').scrollLeft = left;
    } catch (e) { /* no connection right now: the next check tries again */ } finally { checking = false; }
  }

  function renderLogin(msg) {
    const to = Store.portalLogin();
    if (to) { location.assign(to); return; } // on the company domain the portal signs people in
    $('#app').innerHTML = `<div class="login"><form class="card" id="lf"><div class="mark"><img src="icons/logo.png" alt="" width="44" height="42"><div><h1>${esc((window.APP_CONFIG || {}).SITE_NAME || 'Aoun Station')}</h1><p>Generators</p></div></div>
      <div><label for="em">Email</label><input id="em" type="email" autocomplete="username" required></div>
      <div><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"></div>
      <button class="primary" type="submit">Sign in</button><hr>
      <button type="button" id="ml">Email me a sign-in link instead</button><div class="err">${esc(msg || '')}</div></form></div>`;
    const fail = (e) => { $('#lf .err').textContent = e.message; };
    $('#lf').onsubmit = (ev) => { ev.preventDefault(); if (!$('#pw').value) return fail(new Error('Type your password, or use the sign-in link.')); Store.signInPassword($('#em').value.trim(), $('#pw').value).then(() => location.reload()).catch(fail); };
    $('#ml').onclick = () => { const v = $('#em').value.trim(); if (!v) return fail(new Error('Type your email first.')); Store.signInEmail(v).then(() => toast('Check your inbox for the sign-in link.')).catch(fail); };
  }
  function renderDenied() {
    $('#app').innerHTML = `<div class="login"><div class="card"><h1>No access</h1><p style="margin:0"><b>${esc(S.me.email)}</b> is not on the access list. Ask the manager to add this email in Settings → Users &amp; access.</p><button id="so">Sign out</button></div></div>`;
    $('#so').onclick = A['sign-out'];
  }

  document.addEventListener('click', (ev) => {
    // Phone: the button of the top bar opens the menu; the veil, or picking a page, closes it.
    if (ev.target.closest('[data-menu]')) { document.body.classList.toggle('as-menu-open'); return; }
    if (ev.target.closest('[data-theme]')) { switchTheme(); render(); return; }
    if (ev.target.closest('.as-side a')) document.body.classList.remove('as-menu-open');
    // A dashboard card opens its page, unless a link or a button inside it was the target.
    const go = ev.target.closest('[data-go]');
    if (go && !ev.target.closest('a, button') && !String(getSelection())) { location.hash = '#' + go.dataset.go; return; }
    const el = ev.target.closest('[data-act]'); if (!el) return;
    const fn = A[el.dataset.act]; if (fn) fn(el.dataset.id);
  });
  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (el.dataset.f) { S.f[el.dataset.f] = el.value || null; if (el.dataset.f === 'tank') S.f.gen = null; S.f.limit = null; render(); }
    else if (el.dataset.entry) { S.entry[el.dataset.entry] = el.value; render(); }
    else if (el.hasAttribute('data-demo-role')) { Store.setDemoRole(el.value); S.me = await Store.session(); if (isMon()) location.replace('daily/index.html'); else render(); }
    else if (el.hasAttribute('data-import') && el.files[0]) {
      toast('Reading the file…');
      try { const res = await Importer.parse(el.files[0]); S.pendingImport = { name: el.files[0].name, ...res }; render(); } catch (e) { toast('Could not read this file: ' + e.message, true); }
    }
  });
  document.addEventListener('input', (ev) => {
    const d = ev.target.dataset; if (!d) return;
    if (d.e) S.draft[`${S.entry.date}|${S.entry.tank}|${d.e}`] = ev.target.value; // typed values survive a re-render
    if (d.prev !== undefined) updateDiff(ev.target);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.db && route() === 'entry' && S.entry.seen !== today()) render(); });
  window.addEventListener('hashchange', () => { if (S.db) render(); });

  async function boot() {
    try {
      await Store.init();
      S.me = await Store.session();
      if (!S.me) return renderLogin();
      if (!S.me.role) return renderDenied();
      // A monitor only has the phone view (daily/): whatever address or link brought them here, they are sent there.
      // A manager opens here, and reaches the phone view from the menu.
      if (isMon()) return location.replace('daily/index.html');
      // Tell the portal this person has the app open: now, every minute, and when they come back to it.
      Store.ping();
      setInterval(Store.ping, 60000);
      document.addEventListener('visibilitychange', Store.ping);
      await refresh();
      TeamAlert.start();
      setInterval(autoRefresh, 60000);
      document.addEventListener('visibilitychange', autoRefresh);
    } catch (e) { $('#app').innerHTML = `<p class="boot">Could not start: ${esc(e.message || e)}</p>`; }
  }
  window.App = { S, V, A, X, NAV, parseNum, $, esc, fmt, usd, fdate, today, isMgr, isMon, pill, opts, toast, openForm, del, find, refresh, autoRefresh, render, boot };
})();
