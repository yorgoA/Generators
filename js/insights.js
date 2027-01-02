// Dashboard, data checks, problem reports, cycle closing, change history, exports.
(function () {
  const { S, V, A, X, NAV, $, esc, fmt, usd, fdate, today, isMgr, pill, opts, toast, openForm, refresh, render } = App;
  const { addDays } = Calc;
  const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

  // ---- Issues (computed once per data load) -----------------------------------
  let memo = { c: null, list: null };
  function issues() {
    if (memo.c !== S.c) memo = { c: S.c, list: S.c.checks(today()) };
    return memo.list;
  }
  const openFlags = () => S.db.flags.filter((f) => f.status === 'open').sort((a, b) => ((a.created_at || '') < (b.created_at || '') ? 1 : -1));
  // What still asks for an answer: every line of the last 30 days that was not marked as normal. The number in the
  // menu is the number of lines the Checks page opens on.
  const pending = () => issues().filter((i) => i.review !== 'normal' && i.date >= addDays(today(), -30));
  const recentBad = () => pending().length + openFlags().length;
  // The manager's answer to a line, and the buttons to give it.
  const answer = (i) => (i.review === 'normal' ? '<span class="pill ok">Normal</span>' : i.review === 'edit' ? '<span class="pill bad">Needs edit</span>' : '');
  const LABEL = { normal: 'Normal', edit: 'Needs edit' };
  // The button of the answer already given edits its note; the other one changes the answer.
  const answerBtns = (i) => (!isMgr() ? '' : `${i.type === 'Service overdue' && i.review !== 'normal' ? `<button data-act="send-alert" data-id="${esc(i.key)}">Send alert</button>` : ''}${canBreak(i) ? `<button data-act="fault-from-check" data-id="${esc(i.key)}">Meter broken</button>` : ''}${['normal', 'edit'].map((v) => `<button data-act="check-${v}" data-id="${esc(i.key)}">${i.review !== v ? LABEL[v] : i.reviewNote ? 'Edit note' : 'Add note'}</button>`).join('')}${i.review ? `<button class="ghost" data-act="check-undo" data-id="${esc(i.key)}">Undo</button>` : ''}`);
  // The manager's own words on the answer: why it is normal, or what has to be corrected. Shown under the line.
  const noteOf = (i) => (i.review && i.reviewNote ? `<br><span class="small rvnote">Note: ${esc(i.reviewNote)}${i.reviewBy ? ` <span class="muted">· ${esc(i.reviewBy)}</span>` : ''}</span>` : '');
  const save = (i, verdict, note) => (i.reviewId ? Store.update('check_reviews', i.reviewId, { verdict, note }) : Store.insert('check_reviews', { key: i.key, verdict, note }));
  async function review(key, verdict) {
    const i = issues().find((x) => x.key === key);
    if (!i || !isMgr()) return;
    if (verdict) { // a note written for one answer is not carried over to the other
      const same = i.review === verdict, title = verdict === 'normal' ? 'Mark as normal' : 'Mark as needing an edit';
      openForm({ title: same ? 'Note on this line' : title, note: `${fdate(i.date)} · ${i.type} · ${i.who}. ${i.msg}`, submitLabel: same ? 'Save' : title, fields: [
        { name: 'note', label: 'Note (optional)', type: 'textarea', value: same ? i.reviewNote : null, hint: verdict === 'normal' ? 'Why it is normal, for whoever reads this later. Example: meter replaced on that day.' : 'What has to be corrected, or what to check first. Example: ask for the real kWh value.' },
      ], onSubmit: (v) => save(i, verdict, v.note) });
      return;
    }
    try { await Store.remove('check_reviews', i.reviewId); await refresh(); toast('Answer removed'); } catch (e) { await refresh(); toast(e.message, true); }
  }
  A['check-normal'] = (key) => review(key, 'normal');
  A['check-edit'] = (key) => review(key, 'edit');
  A['check-undo'] = (key) => review(key, null);

  // ---- Tell the team that a service is overdue -----------------------------------
  // Everyone who has Generators open sees it (js/team-alert.js); registered phones get it too.
  A['send-alert'] = (key) => {
    const i = issues().find((x) => x.key === key);
    if (!i || !isMgr()) return;
    openForm({ title: 'Send an alert to the team', note: 'Everyone who has Generators open sees it, and everyone who turned notifications on gets it on their phone or computer, even with Generators closed.', submitLabel: 'Send alert', fields: [
      { name: 'body', label: 'Message', type: 'textarea', value: `${i.who}: ${i.msg.replace(': ', ' ')}`, hint: '300 characters at most.' },
    ], onSubmit: (v) => {
      if (!v.body || v.body.length > 300) throw new Error(v.body ? 'The message is too long: 300 characters at most.' : 'Write a message.');
      return Store.sendTeamAlert(i.type, v.body);
    }, done: (phones) => { TeamAlert.look(); return `Alert sent${phones == null ? ', but the phones could not be told' : phones ? `, also to ${phones} phone${phones > 1 ? 's' : ''}` : ''}`; } });
  };

  // ---- Broken kWh meters ---------------------------------------------------------
  // A meter that shows nonsense until somebody repairs it. The manager says it once, with the first
  // wrong day; every day until the repair is then estimated from the hours run, and stops coming
  // up in Checks. What was typed stays as it is.
  const KWH_KINDS = ['Impossible jump', 'Meter went down', 'Too many kWh', 'kWh without hours', 'Efficiency'];
  const rowOf = (i) => S.c.rows.find((r) => r.date === i.date && r.gen.name === i.who);
  function canBreak(i) {
    if (!isMgr() || !KWH_KINDS.includes(i.type) || /\|Hours$/.test(i.key)) return false;
    const r = rowOf(i);
    return !!r && !r.kBroken;
  }
  const overlaps = (a, b) => a.start_date < (b.repaired_on || '9999') && b.start_date < (a.repaired_on || '9999');
  function faultForm(f, preset = {}) {
    const c = S.c, gid = f ? f.generator_id : preset.generator_id || (c.gens[0] && c.gens[0].id), kw = gid && c.usualKw.get(gid);
    openForm({ title: f ? 'Broken kWh meter' : 'Mark a kWh meter as broken', submitLabel: f ? 'Save' : 'Mark as broken',
      note: `From the first wrong day until the repair, the kWh typed are kept but not used. Each day the site is counted at ${Calc.SITE_KWH_PER_L} kWh per litre of diesel burned; what the working meters measured is taken off and the rest goes to the broken ones, by hours run. The employee keeps entering what the meter shows.`,
      fields: [
        { name: 'generator_id', label: 'Generator', type: 'select', options: c.gens.map((g) => [g.id, g.name]), value: gid, required: true },
        { name: 'start_date', label: 'First day with a wrong value', type: 'date', value: f ? f.start_date : preset.start_date || today(), required: true },
        { name: 'repaired_on', label: 'Repaired on', type: 'date', value: f && f.repaired_on, hint: 'The first day the meter shows a right value again. Leave empty while it is still broken.' },
        { name: 'usual_kw', label: 'Usual output in kW (optional)', type: 'number', value: f && f.usual_kw, hint: `Only used on a day without a tank level, where the diesel burned is not known: hours run × this figure. Leave empty to use the generator's own usual output${kw ? ` (about ${fmt(kw)} kW for ${c.E.get(gid).name})` : ''}.` },
        { name: 'note', label: 'Note (optional)', type: 'textarea', value: f && f.note },
      ],
      onSubmit: (v) => {
        if (v.repaired_on && v.repaired_on <= v.start_date) throw new Error('The repair date must be after the first wrong day.');
        if (v.usual_kw != null && !(v.usual_kw > 0)) throw new Error('The usual output must be above 0.');
        if ((S.db.meter_faults || []).some((o) => o.generator_id === v.generator_id && (!f || o.id !== f.id) && overlaps(o, v))) throw new Error('This generator already has a broken period on these days: edit that one instead.');
        return f ? Store.update('meter_faults', f.id, v) : Store.insert('meter_faults', v);
      } });
  }
  const fault = (id) => (S.db.meter_faults || []).find((f) => f.id === id);
  A['add-fault'] = () => faultForm();
  A['edit-fault'] = (id) => faultForm(fault(id));
  A['del-fault'] = (id) => App.del('meter_faults', id, 'broken period');
  A['repair-fault'] = (id) => { const f = fault(id); openForm({ title: `Meter repaired · ${(S.c.E.get(f.generator_id) || {}).name}`, submitLabel: 'Mark as repaired',
    note: 'From that day on the kWh typed are used again. That day itself is still estimated: its value is where counting starts again.',
    fields: [{ name: 'repaired_on', label: 'First day the meter shows a right value again', type: 'date', value: today(), required: true }],
    onSubmit: (v) => { if (v.repaired_on <= f.start_date) throw new Error('The repair date must be after the first wrong day.'); return Store.update('meter_faults', id, v); } }); };
  // From a line of Checks: the generator is known, and the first wrong day is the start of the run of values set aside.
  A['fault-from-check'] = (key) => {
    const i = issues().find((x) => x.key === key), r = i && rowOf(i);
    if (!r) return;
    const rs = S.c.rows.filter((x) => x.gen.id === r.gen.id).sort((a, b) => (a.date < b.date ? -1 : 1));
    let n = rs.indexOf(r);
    while (r.oddK && n > 0 && rs[n - 1].oddK) n--;
    faultForm(null, { generator_id: r.gen.id, start_date: rs[n].date });
  };
  X.faults = () => {
    const c = S.c, list = [...(S.db.meter_faults || [])].sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
    const line = (f) => {
      const rs = c.rows.filter((r) => r.kBroken && r.kBroken.id === f.id), kw = Number(f.usual_kw) || c.usualKw.get(f.generator_id);
      const kwh = rs.reduce((n, r) => n + (r.kEstimated ? r.workK : 0), 0);
      return `<tr><td><b>${esc((c.E.get(f.generator_id) || {}).name)}</b></td><td>${fdate(f.start_date)}</td><td>${f.repaired_on ? fdate(f.repaired_on) : '<span class="pill warn">Still broken</span>'}</td>
        <td>${Calc.SITE_KWH_PER_L} kWh per litre <span class="small muted">· without a tank level: ${kw ? `${fmt(kw)} kW ${f.usual_kw ? 'typed' : 'usual'}` : 'no usual kW yet'}</span></td>
        <td class="num">${rs.length ? `≈ ${fmt(kwh)} kWh <span class="small muted">· ${rs.length} reading${rs.length > 1 ? 's' : ''}</span>` : '–'}</td><td class="small">${esc(f.note)}</td>
        <td class="act">${f.repaired_on ? '' : `<button data-act="repair-fault" data-id="${f.id}">Mark as repaired</button>`}<button class="ghost" data-act="edit-fault" data-id="${f.id}">Edit</button><button class="ghost danger" data-act="del-fault" data-id="${f.id}">Delete</button></td></tr>`;
    };
    return `<div class="card"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Broken kWh meters</h2><span class="sp"></span><button class="primary" data-act="add-fault">+ Meter broken</button></div>
      <p class="small muted">When a kWh meter shows wrong values until it is repaired, mark it here once. Every day from the first wrong one until the repair is then estimated from the diesel: the site is counted at ${Calc.SITE_KWH_PER_L} kWh per litre burned (1,000 L make ${fmt(Calc.SITE_KWH_PER_L * 1000)} kWh), the working meters keep what they measured, and the rest is shared between the broken ones by hours run. The values typed are kept and those days leave Checks. Deleting a line brings the typed values back into the calculation.</p>
      <div class="tw"><table><thead><tr><th>Generator</th><th>Broken since</th><th>Repaired on</th><th>Estimated with</th><th class="num">Estimated so far</th><th>Note</th><th></th></tr></thead>
      <tbody>${list.map(line).join('') || '<tr><td colspan="7" class="empty">No meter marked as broken.</td></tr>'}</tbody></table></div></div>`;
  };

  NAV.splice(NAV.findIndex((n) => n.id === 'stock'), 0, { id: 'checks', label: 'Checks', mgr: true, icon: 'check', badge: () => { const n = recentBad(); return n ? `<span class="badge">${n}</span>` : ''; } });

  // ---- Dashboard ---------------------------------------------------------------
  V.dashboard = () => {
    const c = S.c, t = today();
    const cur = c.tanks.map((tk) => c.cycleFor(tk.id, t)).find(Boolean);
    const code = cur ? cur.code : c.codes[0];
    const rep = code ? c.report(code) : null;
    const tanks = c.tankStatus(t);
    const health = c.health(), parts = health.flatMap((h) => h.items.map((i) => ({ h, i })));
    const count = (k) => parts.filter((x) => x.i.status.k === k).length;
    const next = parts.filter((x) => x.i.remaining != null && x.i.remaining >= 0).sort((x, y) => x.i.remaining - y.i.remaining)[0];
    const left = (i) => (i.remaining == null ? 'No service yet' : i.remaining < 0 ? `${fmt(-i.remaining)} h late` : `${fmt(i.remaining)} h left`);
    const todo = c.tanks.filter((tk) => tk.active !== false).map((tk) => {
      const gens = c.gens.filter((g) => g.linked_tank_id === tk.id && g.active !== false).map((g) => ({ g, r: S.db.generator_readings.find((r) => r.date === t && r.generator_id === g.id) }));
      return { tk, gens, done: gens.filter((x) => x.r).length, total: gens.length, level: S.db.tank_readings.find((r) => r.date === t && r.tank_id === tk.id) };
    });
    // While a site is not complete for today the card sits alone above Maintenance, so it cannot be missed.
    // Once every site is done it goes back beside Deliveries.
    const isDone = (x) => x.done >= x.total && x.total && x.level;
    const waiting = todo.filter((x) => !isDone(x)).length;
    const dels = [...S.db.deliveries].sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
    const open = (id, label) => `<a class="open noprint" href="#${id}">${label} ›</a>`;
    const readings = `<div class="card go${waiting ? ' todo' : ''}" data-go="readings"><div class="rowsb"><h2 style="margin:0">Today's readings${waiting ? ` <span class="pill warn">${waiting} of ${todo.length} site${todo.length > 1 ? 's' : ''} to complete</span>` : ''}</h2>${open('readings', 'Open Readings')}</div><ul class="alerts">${todo.map((x) => `<li><span><b>${esc(x.tk.name)}</b>
        <span class="small muted lines">Tank: ${x.level ? fmt(x.level.diesel_level) + ' L' : 'not entered'}${x.gens.map(({ g, r }) => `<br>${esc(g.name)}: ${r ? `${fmt(r.hours_reading, 2)} h · ${fmt(r.kwh_reading, 1)} kWh` : 'not entered'}`).join('')}</span></span>
        ${isDone(x) ? '<span class="pill ok">Done</span>' : `<a href="#entry" data-act="go-entry" data-id="${x.tk.id}"><span class="pill ${x.done || x.level ? 'warn' : 'missing'}">${x.done}/${x.total} entered · enter now</span></a>`}</li>`).join('') || '<li class="muted">No site yet.</li>'}</ul></div>`;
    const lastDate = c.tankDays[0] && c.tankDays[0].date;
    const win = lastDate ? c.tankDays.filter((d) => d.date > addDays(lastDate, -30)) : [];
    const series = (f) => c.tanks.map((tk) => ({ name: tk.name, pts: win.filter((d) => d.tank.id === tk.id).map((d) => ({ x: d.date, y: f(d) })) })).filter((s) => s.pts.length);
    const bad = isMgr() ? pending() : [];
    const byType = {};
    for (const i of bad) byType[i.type] = (byType[i.type] || 0) + 1;

    return `<div class="head"><h1>Dashboard</h1><span class="muted">${fdate(t)}</span></div>
    ${rep ? `<div class="grid">
      <div class="kpi"><span>Energy, cycle ${esc(code)}</span><b>${fmt(rep.tot.kwh)}</b><em>kWh produced</em></div>
      <div class="kpi"><span>Diesel consumed</span><b>${fmt(rep.tot.consumed)}</b><em>litres · ${fmt(rep.tot.delivered)} L delivered</em></div>
      <div class="kpi"><span>Efficiency</span><b>${fmt(rep.tot.eff, 2)}</b><em>kWh per litre ${pill(Calc.effStatus(rep.tot.eff))}</em></div>
      <div class="kpi"><span>Fuel cost</span><b>${usd(rep.tot.cost)}</b><em>${rep.tot.kwh > 0 && rep.tot.cost != null ? '$' + fmt(rep.tot.cost / rep.tot.kwh, 3) + ' per kWh' : rep.tot.cost == null ? 'no delivery price yet' : ''}</em></div></div>`
      : `<div class="card empty">No cycle yet. ${isMgr() ? 'Create one in Settings, or import your Excel file there.' : ''}</div>`}
    <div class="cols" style="margin-bottom:16px">${tanks.map((x) => `<div class="card" style="margin:0">
      <div class="rowsb"><h2 style="margin:0">${esc(x.tank.name)}</h2>${pill(x.status)}</div>
      ${x.level == null ? '<p class="muted">No tank level entered yet.</p>' : `<div class="big">${x.estimated ? '≈ ' : ''}${fmt(x.level)} <small>litres${x.capacity ? ' of ' + fmt(x.capacity) : ''}</small></div>
      ${x.pct != null ? `<div class="bar tall"><i class="${x.status.k}" style="width:${x.pct}%"></i>${x.reorder && x.capacity ? `<u style="left:${Math.min(100, (x.reorder / x.capacity) * 100)}%" title="Order level"></u>` : ''}</div>` : ''}
      <div class="small muted">${x.perDay ? `About ${fmt(x.perDay)} L per day lately · <b>${fmt(x.daysLeft, 1)} days left</b> (empty around ${fdate(x.emptyOn)})` : 'Not enough history for a forecast'} · ${x.estimated ? `estimated from ${fmt(x.measured)} L measured on ${fdate(x.lastDate)}${x.elapsed ? ` (${x.elapsed} day${x.elapsed > 1 ? 's' : ''} ago)` : ''}${x.pending ? `, plus ${fmt(x.pending)} L delivered since` : ''}` : `measured ${fdate(x.lastDate)}`}${!x.capacity && isMgr() ? ' · set the tank size in Settings for a gauge' : ''}</div>`}</div>`).join('')}</div>
    ${waiting ? readings : ''}
    <div class="card go" data-go="health"><div class="rowsb"><h2 style="margin:0">Maintenance</h2>${open('health', 'Open Health')}</div>
      <p class="small muted" style="margin:4px 0 0">${!parts.length ? 'No generator yet.' : [count('bad') && `<b style="color:var(--bad)">${count('bad')} late</b>`, count('warn') && `<b style="color:var(--warn)">${count('warn')} due soon</b>`, count('missing') && `${count('missing')} with no service yet`].filter(Boolean).join(' · ') || 'Everything is up to date.'}${next ? ` · Next: ${esc(next.h.gen.name)}, ${next.i.label} in ${fmt(next.i.remaining)} h${next.i.dueDays != null ? ` (about ${fmt(next.i.dueDays)} days)` : ''}` : ''}</p>
      <div class="maint">${health.map((h) => `<div class="m-gen"><div class="rowsb"><b>${esc(h.gen.name)}</b>${pill(h.overall)}</div>
        ${h.items.map((i) => `<div class="m-it"><span>${i.label}</span><div class="bar"><i class="${i.status.k}" style="width:${i.status.k === 'bad' ? 100 : i.remaining == null || !i.interval ? 0 : Math.max(0, Math.min(100, (i.remaining / i.interval) * 100))}%"></i></div><b class="${i.status.k}">${left(i)}</b></div>`).join('')}</div>`).join('')}</div></div>
    <div class="cols">
      ${waiting ? '' : readings}
      <div class="card go" data-go="deliveries"><div class="rowsb"><h2 style="margin:0">Deliveries</h2>${open('deliveries', 'Open Deliveries')}</div>
        <p class="small muted" style="margin:4px 0 0">${rep ? `${fmt(rep.tot.delivered)} L delivered in cycle ${esc(code)}` : ''}${dels[0] ? `${rep ? ' · ' : ''}last one ${fdate(dels[0].date)}` : ''}</p>
        <ul class="alerts">${dels.slice(0, 4).map((d) => `<li><span>${fdate(d.date)} · ${esc((c.E.get(d.tank_id) || {}).name || '?')}</span><b class="num">${fmt(d.liters)} L</b></li>`).join('') || '<li class="muted">No delivery yet.</li>'}</ul>
        <p style="margin:10px 0 0"><button data-act="add-delivery">+ Add delivery</button></p></div>
      ${isMgr() ? `<div class="card go" data-go="checks"><div class="rowsb"><h2 style="margin:0">Data checks, last 30 days</h2>${open('checks', 'Open Checks')}</div><ul class="alerts">${Object.entries(byType).map(([k, n]) => `<li><span>${esc(k)}</span><span class="pill ${bad.find((i) => i.type === k).sev}">${n}</span></li>`).join('') || '<li class="muted">Nothing to check.</li>'}
          ${openFlags().length ? `<li><span>Problems reported by the team</span><span class="pill bad">${openFlags().length}</span></li>` : ''}</ul></div>` : ''}
    </div>
    <div class="cols">
      <div class="card"><h2>Energy per day (kWh), last 30 days</h2>${Charts.line(series((d) => d.kwh), { title: 'kWh per day' })}</div>
      <div class="card"><h2>Efficiency (kWh per litre)</h2>${Charts.line(series((d) => (d.consumed > 0 && d.kwh > 0 ? d.kwh / d.consumed : null)), { band: [3.4, 4.5], min: 2, fmt: (v) => v.toFixed(2), title: 'kWh per litre' })}<div class="small muted">Green band = optimal (3.4 to 4.5).</div></div>
    </div>
    <div class="card"><h2>Last days per site</h2><div class="tw"><table><thead><tr><th>Date</th><th>Site</th><th>Cycle</th><th class="num">kWh</th><th class="num">Hours</th><th class="num">Diesel used (L)</th><th class="num">Delivered (L)</th><th class="num">Tank level (L)</th><th class="num">kWh/L</th></tr></thead>
      <tbody>${c.tankDays.slice(0, 10).map((d) => `<tr><td>${fdate(d.date)}</td><td>${esc(d.tank.name)}</td><td>${esc(d.cycle ? d.cycle.code : '–')}</td><td class="num">${fmt(d.kwh, 1)}</td><td class="num">${fmt(d.hours, 2)}</td><td class="num">${fmt(d.consumed)}</td><td class="num">${d.delivered ? fmt(d.delivered) : ''}</td><td class="num">${fmt(d.level)}</td><td class="num">${d.consumed > 0 ? fmt(d.kwh / d.consumed, 2) : '–'}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">No readings yet.</td></tr>'}</tbody></table></div></div>`;
  };

  // ---- Checks (manager) ---------------------------------------------------------
  // The lines the filters of the page keep: the screen shows them, the export sends them all.
  function checkList() {
    const f = S.f, period = f.cperiod || '30', state = f.cstate || 'open';
    let list = issues().filter((i) => period === 'all' || i.date >= addDays(today(), -Number(period)));
    list = list.filter((i) => (state === 'open' ? i.review !== 'normal' : state === 'new' ? !i.review : state === 'all' || i.review === state));
    const types = [...new Set(list.map((i) => i.type))].sort();
    if (f.ctype && !types.includes(f.ctype)) f.ctype = null;
    if (f.ctype) list = list.filter((i) => i.type === f.ctype);
    if (f.csev) list = list.filter((i) => i.sev === f.csev);
    return { list, types, period, state };
  }
  // What was typed on the day of a line, next to the reading before it: what somebody needs to say what the right value is.
  function entered(i) {
    const num = (v) => (v == null ? '' : String(Number(v)));
    const last = (rs) => rs.filter((r) => r.date < i.date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const gen = S.c.gens.find((g) => g.name === i.who);
    const gr = gen ? S.db.generator_readings.filter((r) => r.generator_id === gen.id) : [];
    const g = gr.find((r) => r.date === i.date), gp = gen && last(gr);
    // A value set aside is compared with the last reading that was kept, which can be days back: that is the one to show.
    const row = g && S.c.rows.find((r) => r.id === g.id);
    const cmp = (odd, field) => (odd ? [num((Number(g[field]) - odd.delta).toFixed(2)), fdate(addDays(i.date, -odd.days))] : gp ? [num(gp[field]), fdate(gp.date)] : ['', '']);
    const tr = i.tankId ? S.db.tank_readings.filter((r) => r.tank_id === i.tankId) : [];
    const t = tr.find((r) => r.date === i.date), tp = last(tr);
    const del = S.db.deliveries.filter((d) => d.tank_id === i.tankId && d.date === i.date);
    return [g ? num(g.hours_reading) : '', ...cmp(row && row.oddH, 'hours_reading'), g ? num(g.kwh_reading) : '', ...cmp(row && row.oddK, 'kwh_reading'),
      t ? num(t.diesel_level) : '', tp ? num(tp.diesel_level) : '', tp ? fdate(tp.date) : '',
      del.length ? num(del.reduce((n, d) => n + Number(d.liters), 0)) : '', del.map((d) => (d.price_per_liter == null ? 'no price' : num(d.price_per_liter))).join(' / '),
      (g && g.created_by) || (t && t.created_by) || ''];
  }
  const CHECK_COLS = ['Date', 'Severity', 'Kind', 'Where', 'What', 'Answer', 'Note', 'Hours meter entered', 'Hours meter it is compared with', 'Date of that hours reading', 'kWh meter entered', 'kWh meter it is compared with', 'Date of that kWh reading',
    'Tank level entered (L)', 'Tank level, reading before (L)', 'Date of the level before', 'Delivered that day (L)', 'Price per litre', 'Entered by', 'Fix'];
  const checkRows = () => checkList().list.map((i) => [fdate(i.date), i.sev === 'bad' ? 'To fix' : 'To look at', i.type, i.who || '', i.msg, LABEL[i.review] || '', i.reviewNote || '', ...entered(i), '']);

  V.checks = () => {
    const f = S.f, { list, types, period, state } = checkList();
    const flags = openFlags(), shown = list.slice(0, 300);
    return `<div class="head"><h1>Checks</h1></div>
    <p class="muted" style="margin-top:-8px">Everything that looks wrong or is missing, found automatically. Fix the entry (Readings → Edit, or the day in Daily entry) and the line disappears. If a line is not a mistake, answer <b>Normal</b>: it leaves the list and stops counting. <b>Needs edit</b> keeps it here, marked, until the entry is corrected.</p>
    ${flags.length ? `<div class="card"><h2>Reported by the team</h2><ul class="alerts">${flags.map((x) => `<li><span><b>${esc((S.c.E.get(x.entity_id) || {}).name || 'General')}</b>${x.date ? ' · ' + fdate(x.date) : ''}<br>${esc(x.message)}<br><span class="small muted">by ${esc(x.created_by)}</span></span>
      <button data-act="resolve-flag" data-id="${x.id}">Mark as solved</button></li>`).join('')}</ul></div>` : ''}
    <div class="filters">
      <div><label>Period</label><select data-f="cperiod">${opts([['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'Everything']], period)}</select></div>
      <div><label>Kind</label><select data-f="ctype">${opts(types.map((x) => [x, x]), f.ctype, 'All kinds')}</select></div>
      <div><label>Severity</label><select data-f="csev">${opts([['bad', 'To fix'], ['warn', 'To look at']], f.csev, 'All')}</select></div>
      <div><label>Answer</label><select data-f="cstate">${opts([['open', 'Still open'], ['new', 'Not answered yet'], ['edit', 'Needs edit'], ['normal', 'Marked as normal'], ['all', 'Everything']], state)}</select></div>
    </div>
    <div class="card"><div class="tw" style="border-top:0;margin-top:-16px"><table><thead><tr><th>Date</th><th>Severity</th><th>Kind</th><th>Where</th><th>What</th><th></th></tr></thead>
      <tbody>${shown.map((i) => `<tr${i.review === 'normal' ? ' class="reviewed"' : ''}><td>${fdate(i.date)}</td><td>${answer(i) || `<span class="pill ${i.sev}">${i.sev === 'bad' ? 'To fix' : 'To look at'}</span>`}</td><td>${esc(i.type)}</td><td>${esc(i.who)}</td><td class="wrap">${esc(i.msg)}${noteOf(i)}</td>
        <td class="act"><span class="rv">${i.tankId ? `<button class="ghost" data-act="open-day" data-id="${i.date}|${i.tankId}">Open day</button>` : ''}${answerBtns(i)}</span></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No problem found for this filter.</td></tr>'}</tbody></table></div></div>
    ${list.length > shown.length ? `<p class="muted small">Showing the first ${shown.length} of ${list.length}. Narrow the filter to see the rest.</p>` : ''}`;
  };

  // ---- Daily entry extras ---------------------------------------------------------
  X.entryStrip = () => {
    const st = S.entry, c = S.c, t = today();
    const gens = c.gens.filter((g) => g.linked_tank_id === st.tank && g.active !== false);
    const end = st.date > addDays(t, -7) ? t : addDays(st.date, 7);
    const first = [...S.db.tank_readings.filter((r) => r.tank_id === st.tank), ...S.db.generator_readings.filter((r) => gens.some((g) => g.id === r.generator_id))]
      .reduce((m, r) => (!m || r.date < m ? r.date : m), null);
    let cells = '';
    for (let n = -13; n <= 0; n++) {
      const d = addDays(end, n);
      const done = gens.filter((g) => S.db.generator_readings.some((r) => r.date === d && r.generator_id === g.id)).length;
      const lvl = S.db.tank_readings.some((r) => r.date === d && r.tank_id === st.tank);
      // A day before the site's first reading is not a missed day: the site was not followed yet.
      const k = done >= gens.length && lvl && gens.length ? 'ok' : done || lvl ? 'warn' : d === t ? 'todo' : c.isOff(st.tank, d) ? 'off' : !first || d < first ? 'none' : 'bad';
      cells += `<button class="day ${k}${d === st.date ? ' sel' : ''}" data-act="pick-day" data-id="${d}" title="${fdate(d)}: ${k === 'ok' ? 'complete' : k === 'warn' ? 'incomplete' : k === 'none' ? 'before the first reading' : k === 'off' ? 'day off' : 'nothing entered'}"><small>${WD[new Date(d + 'T00:00:00Z').getUTCDay()]}</small>${+d.slice(8)}</button>`;
    }
    return `<div class="strip"><button data-act="day-step" data-id="-1" aria-label="Previous day">‹</button>${cells}<button data-act="day-step" data-id="1" aria-label="Next day"${st.date >= t ? ' disabled' : ''}>›</button></div>
      <div class="small muted" style="margin:-8px 0 14px"><span class="dot ok"></span> complete <span class="dot warn"></span> incomplete <span class="dot bad"></span> nothing entered <span class="dot off"></span> day off</div>`;
  };
  // The checks of the day on screen, with the same answers as on the Checks page.
  X.entryChecks = () => {
    const st = S.entry, list = issues().filter((i) => i.date === st.date && i.tankId === st.tank);
    if (!list.length) return '';
    return `<div class="card"><h2>Checks for this day</h2><ul class="alerts daychecks">${list.map((i) => `<li${i.review === 'normal' ? ' class="reviewed"' : ''}><span>${answer(i) || `<span class="pill ${i.sev}">${i.sev === 'bad' ? 'To fix' : 'To look at'}</span>`} <b>${esc(i.type)}</b> · ${esc(i.who)}<br><span class="small">${esc(i.msg)}</span>${noteOf(i)}</span><span class="rv">${answerBtns(i)}</span></li>`).join('')}</ul>
      ${isMgr() ? '<p class="small muted" style="margin:8px 0 0">Normal: not a mistake, the line stops counting. Needs edit: it stays in Checks until the value is corrected with Edit below.</p>' : ''}</div>`;
  };
  A['pick-day'] = (d) => { S.entry.date = d; render(); };
  // A day when nobody took the readings: marked once for every site that has nothing that day, so it stops counting as missed.
  A['add-day-off'] = async (d) => {
    const c = S.c;
    const none = (tk) => !S.db.tank_readings.some((r) => r.date === d && r.tank_id === tk.id) && !S.db.generator_readings.some((r) => r.date === d && (c.E.get(r.generator_id) || {}).linked_tank_id === tk.id);
    const sites = c.tanks.filter((tk) => tk.active !== false && none(tk) && !c.isOff(tk.id, d));
    if (!sites.length) return;
    if (!confirm(`No reading was taken on ${fdate(d)} at:\n\n• ${sites.map((tk) => tk.name).join('\n• ')}\n\nMark it as a day off? Only a manager can undo this.`)) return;
    try {
      await Store.insert('days_off', sites.map((tk) => ({ date: d, tank_id: tk.id })));
      S.entry.date = today();
      await refresh(); toast(`${fdate(d)} marked as a day off.`);
    } catch (e) { await refresh(); toast(e.message, true); }
  };
  A['day-step'] = (n) => { const d = addDays(S.entry.date, Number(n)); if (d <= today()) { S.entry.date = d; render(); } };
  A['open-day'] = (id) => { const [date, tank] = id.split('|'); S.entry = { date, tank, seen: today() }; location.hash = '#entry'; render(); };

  // ---- Problem reports ---------------------------------------------------------------
  A.flag = () => {
    const c = S.c;
    openForm({ title: 'Report a problem', note: 'Use this when a saved value is wrong or something looks unusual. The manager is notified and can correct it.', submitLabel: 'Send', fields: [
      { name: 'date', label: 'Day concerned', type: 'date', value: S.entry.date || today() },
      { name: 'entity_id', label: 'Generator or tank', type: 'select', options: [...c.tanks, ...c.gens].map((e) => [e.id, e.name]), value: null },
      { name: 'message', label: 'What is wrong?', type: 'textarea', required: true },
    ], onSubmit: (v) => Store.insert('flags', { ...v, status: 'open', resolved_by: null }) });
  };
  A['resolve-flag'] = async (id) => {
    try { await Store.update('flags', id, { status: 'resolved', resolved_by: S.me.email }); await refresh(); toast('Marked as solved'); } catch (e) { toast(e.message, true); }
  };

  // ---- Close a cycle ---------------------------------------------------------------
  function nextCode(code) {
    const m = /^(\d{1,2})_(\d{2})$/.exec(code);
    if (!m) return code + '_next';
    return +m[1] >= 12 ? `1_${String(+m[2] + 1).padStart(2, '0')}` : `${+m[1] + 1}_${m[2]}`;
  }
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  A['close-cycle'] = (id) => {
    const x = S.db.cycles.find((cy) => cy.id === id), tank = S.c.E.get(x.tank_id);
    const lastLevel = S.c.tankDays.find((d) => d.tank.id === x.tank_id);
    openForm({ title: `Close cycle ${x.code} · ${tank.name}`, submitLabel: 'Close cycle', fields: [
      { name: 'end_date', label: 'Last day of the cycle', type: 'date', value: x.end_date || today(), required: true },
      { name: 'physical_check', label: 'Physical check: measured stock (litres)', type: 'number', value: x.physical_check, hint: lastLevel ? `Last tank level entered: ${fmt(lastLevel.level)} L on ${fdate(lastLevel.date)}` : '' },
      { name: 'next', label: 'Open the next cycle the day after?', type: 'select', options: [['yes', 'Yes'], ['no', 'No']], value: 'yes', required: true },
      { name: 'next_code', label: 'Next cycle ID', value: nextCode(x.code) },
    ], onSubmit: async (v) => {
      if (v.end_date < x.start_date) throw new Error('The last day is before the start of the cycle.');
      if (v.next === 'yes') {
        if (!v.next_code) throw new Error('Give an ID for the next cycle.');
        if (S.db.cycles.some((cy) => cy.tank_id === x.tank_id && cy.code === v.next_code)) throw new Error(`Cycle ${v.next_code} already exists for this tank.`);
      }
      const clash = S.db.cycles.find((cy) => cy.tank_id === x.tank_id && cy.id !== x.id && Calc.overlap(cy, { start_date: x.start_date, end_date: v.end_date }));
      if (clash) throw new Error(`This would overlap cycle ${clash.code} (starts ${fdate(clash.start_date)}).`);
      await Store.update('cycles', id, { end_date: v.end_date, physical_check: v.physical_check, status: 'Closed' });
      if (v.next === 'yes') {
        const m = /^(\d{1,2})_(\d{2})$/.exec(v.next_code);
        const undo = { end_date: x.end_date, physical_check: x.physical_check, status: x.status };
        await Store.insert('cycles', { tank_id: x.tank_id, code: v.next_code, month: m ? MONTHS[+m[1] - 1] || null : null, year: m ? 2000 + +m[2] : null, start_date: addDays(v.end_date, 1), end_date: null, status: 'Open', opening_stock: null, physical_check: null })
          .catch(async (e) => { await Store.update('cycles', id, undo).catch(() => {}); throw new Error(`The next cycle could not be created, so nothing was changed. ${e.message}`); });
      }
    } });
  };

  // ---- Monthly report extras -------------------------------------------------------
  X.reportExtra = () => {
    const cmp = S.c.cycleCompare().sort((a, b) => ((a.start || '') < (b.start || '') ? -1 : 1)).slice(-12);
    const r = S.c.report(S.f.rcode);
    const est = r.tot.kwhEstimated > 0 ? `<div class="demo-bar">${fmt(r.tot.kwhEstimated)} kWh of this cycle are estimated (marked ≈): on those days a kWh meter value was impossible, so the energy is worked out from the hours run, or the meter was marked as broken, so it is worked out from the diesel burned. See Checks for the days concerned.</div>` : '';
    const note = est + (r.tot.unpricedL > 0 || r.tot.costPartial ? `<div class="demo-bar">${r.tot.costPartial ? 'Fuel cost is incomplete: a site has no delivery price yet. ' : ''}${r.tot.unpricedL > 0 ? `${fmt(r.tot.unpricedL)} L were delivered without a price in this cycle: they are left out of the average price. Add the prices in Deliveries.` : ''}</div>` : '');
    if (cmp.length < 2) return note;
    const delta = (cur, prev, lowerIsBetter) => { if (!prev || !cur) return ''; const p = ((cur - prev) / prev) * 100; if (!isFinite(p) || Math.abs(p) < 0.5) return ''; const good = lowerIsBetter ? p < 0 : p > 0; return ` <span class="delta ${good ? 'up' : 'down'}">${p > 0 ? '+' : ''}${p.toFixed(0)}%</span>`; };
    return `${note}<div class="card"><h2>Cycle by cycle</h2>${Charts.bars(cmp.map((x) => ({ label: x.code, values: [x.kwh, x.consumed] })), ['kWh produced', 'Diesel consumed (L)'], { title: 'Cycles' })}
      <div class="tw" style="margin-top:14px"><table><thead><tr><th>Cycle</th><th class="num">kWh</th><th class="num">Diesel used (L)</th><th class="num">kWh/L</th><th class="num">Delivered (L)</th><th class="num">Fuel cost</th><th class="num">Cost per kWh</th></tr></thead>
      <tbody>${cmp.map((x, i) => { const p = cmp[i - 1]; return `<tr><td><b>${esc(x.code)}</b></td><td class="num">${fmt(x.kwh)}${delta(x.kwh, p && p.kwh)}</td><td class="num">${fmt(x.consumed)}${delta(x.consumed, p && p.consumed, true)}</td><td class="num">${fmt(x.eff, 2)}${delta(x.eff, p && p.eff)}</td><td class="num">${fmt(x.delivered)}</td><td class="num">${usd(x.cost)}</td><td class="num">${x.costPerKwh == null ? '–' : '$' + fmt(x.costPerKwh, 3)}${delta(x.costPerKwh, p && p.costPerKwh, true)}</td></tr>`; }).reverse().join('')}</tbody></table></div>
      <p class="small muted">Percentages compare with the cycle before.</p></div>`;
  };

  // ---- Change history (Settings tab) ---------------------------------------------------
  const TLABEL = { generator_readings: 'Reading', tank_readings: 'Tank level', deliveries: 'Delivery', services: 'Service', cycles: 'Cycle', entities: 'Site / generator', profiles: 'Access', flags: 'Problem report', days_off: 'Day off', check_reviews: 'Check answer', meter_faults: 'Broken meter' };
  X.adminTab = (tab) => {
    if (tab !== 'audit') return null;
    const E = S.c.E, skip = new Set(['created_at', 'id']);
    const name = (d) => (d ? [(E.get(d.generator_id) || E.get(d.tank_id) || {}).name || d.name || d.email || d.code || (d.key && d.key.split('|').filter(Boolean).join(' · ')), d.date && fdate(d.date)].filter(Boolean).join(' · ') : '');
    const show = (v) => (v == null || v === '' ? 'empty' : String(v));
    const rows = [...S.db.audit_log].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 300);
    return `<div class="card"><h2>Change history</h2><p class="small muted">Every correction and deletion is recorded automatically and cannot be edited. New entries are not listed here: each one already shows who entered it.</p>
      <div class="tw"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What</th><th>Change</th></tr></thead>
      <tbody>${rows.map((r) => {
        const o = r.old_data || {}, n = r.new_data;
        const diff = n ? Object.keys(n).filter((k) => !skip.has(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])).map((k) => `${esc(k.replace(/_/g, ' '))}: ${esc(show(o[k]))} → <b>${esc(show(n[k]))}</b>`).join('<br>') : Object.keys(o).filter((k) => !skip.has(k) && !/_id$|created_by/.test(k) && o[k] != null).map((k) => `${esc(k.replace(/_/g, ' '))}: ${esc(show(o[k]))}`).join(', ');
        return `<tr><td>${esc(new Date(r.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</td><td class="small">${esc(r.actor)}</td><td><span class="pill ${r.action === 'delete' ? 'bad' : 'warn'}">${r.action === 'delete' ? 'Deleted' : 'Changed'}</span></td><td>${esc(TLABEL[r.table_name] || r.table_name)}<br><span class="small muted">${esc(name(o))}</span></td><td class="small">${diff}</td></tr>`;
      }).join('') || '<tr><td colspan="5" class="empty">No correction or deletion yet.</td></tr>'}</tbody></table></div></div>`;
  };

  // ---- Export any screen's tables to CSV (opens in Excel) ---------------------------
  A.csv = () => {
    const route = location.hash.slice(1) || 'dashboard';
    if (route === 'readings') { S.f.limit = 1e9; render(); }
    // Cells are separated by tabs and the file is written in UTF-16: the one form Excel splits into columns whatever the
    // computer's region. With commas, an Excel set to a region that writes 1,5 for 1.5 puts the whole line in one cell.
    const q = (v) => (/["\n\t]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
    const safe = (v) => (/^[=+\-@\t]/.test(v) ? "'" + v : v); // never let a cell run as a formula in Excel
    const lines = [];
    // Checks: every line of the filter (not only the 300 on screen), the values typed that day, and an empty Fix column to fill.
    if (route === 'checks') [CHECK_COLS, ...checkRows()].forEach((r) => lines.push(r.map((v, n) => q(n > 6 && n < 19 && /^-?[\d.]+$/.test(v) ? v : safe(v))).join('\t')));
    else document.querySelectorAll('main table').forEach((tb, n, all) => {
      if (all.length > 1) { const h = tb.closest('.card') && tb.closest('.card').querySelector('h2'); lines.push('', q(h ? h.textContent : 'Table ' + (n + 1))); }
      tb.querySelectorAll('tr').forEach((tr) => {
        const cells = [...tr.children].filter((td) => !td.classList.contains('act') && !(td.tagName === 'TH' && !td.textContent.trim() && td === tr.lastElementChild));
        lines.push(cells.map((td) => { let v = td.textContent.replace(/\s+/g, ' ').trim(); if (td.classList.contains('num')) v = v.replace(/[$,≈]/g, '').replace(/ [+-]\d+%$/, '').replace(/^–$/, ''); else v = safe(v); return q(v); }).join('\t'));
      });
    });
    const a = document.createElement('a');
    const text = '\ufeff' + lines.join('\r\n'), u16 = new Uint8Array(text.length * 2);
    for (let n = 0; n < text.length; n++) { const c = text.charCodeAt(n); u16[2 * n] = c & 255; u16[2 * n + 1] = c >> 8; }
    a.href = URL.createObjectURL(new Blob([u16], { type: 'text/csv;charset=utf-16le' }));
    a.download = `generators-${route}-${today()}.csv`; a.click(); URL.revokeObjectURL(a.href);
    toast('CSV downloaded');
  };
  X.afterRender = () => {
    const head = $('main .head');
    if (!head || !$('main table') || $('[data-act="csv"]', head)) return;
    if (!$('.sp', head)) head.insertAdjacentHTML('beforeend', '<span class="sp"></span>');
    $('.sp', head).insertAdjacentHTML('afterend', '<button class="noprint" data-act="csv">Export CSV</button>');
  };
  const csvButton = X.afterRender;
  X.afterRender = () => { csvButton(); const sel = $('.strip .sel'); if (sel) sel.scrollIntoView({ inline: 'center', block: 'nearest' }); };
})();
