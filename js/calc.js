// All the numbers the Google Sheet used to compute with formulas.
// Pure functions: raw tables in, computed rows out.
window.Calc = (function () {
  const IDLE_RATE = 15; // litres per hour for a generator running with no load
  const SITE_KWH_PER_L = 3.5; // what a litre of diesel gives at a site: 1,000 L make 3,500 kWh. Used when a kWh meter is broken
  const ALERT_SERVICE_H = 24; // a phone notification when a service is this close, in hours of running
  const ALERT_DIESEL_L = 1000; // and when a tank holds less than this
  const SERVICE_TYPES = [
    { type: 'Oil Change', key: 'oil', label: 'Oil', field: 'oil_interval_h' },
    { type: 'Marwaha Change', key: 'marwaha', label: 'Marwaha', field: 'marwaha_interval_h' },
    { type: 'Sebabet Replacement', key: 'sebabet', label: 'Sebabet', field: 'sebabet_interval_h' },
  ];

  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created_at || '') < (b.created_at || '') ? -1 : 1);
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  const sum = (arr, f) => arr.reduce((s, x) => s + (Number(typeof f === 'function' ? f(x) : x[f]) || 0), 0);
  const overlap = (a, b) => a.start_date <= (b.end_date || '9999') && b.start_date <= (a.end_date || '9999');

  function effStatus(e) {
    if (e == null || e === 0) return null;
    if (e > 4.5) return { k: 'bad', t: 'Meter error' };
    if (e >= 3.4) return { k: 'ok', t: 'Optimal' };
    if (e >= 3) return { k: 'warn', t: 'Low load / efficiency' };
    if (e > 0) return { k: 'bad', t: 'Check system' };
    return { k: 'bad', t: 'Error' };
  }

  function build(db) {
    const E = new Map(db.entities.map((e) => [e.id, e]));
    const tanks = db.entities.filter((e) => e.category === 'tank').sort((a, b) => a.name.localeCompare(b.name));
    const gens = db.entities.filter((e) => e.category === 'generator').sort((a, b) => a.name.localeCompare(b.name));
    const cycles = [...db.cycles].sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
    const offDays = new Set((db.days_off || []).map((d) => d.tank_id + '|' + d.date)); // days when no reading was taken, on purpose
    const isOff = (tankId, date) => isSunday(date) || // every Sunday is a day off, nothing to mark
       offDays.has(tankId + '|' + date);
    const cycleFor = (tankId, date) =>
      cycles.find((c) => c.tank_id === tankId && c.start_date <= date && (!c.end_date || c.end_date >= date)) || null;

    // ---- Tank, reading by reading -------------------------------------------
    // consumed = previous level + deliveries in between - this level.
    // A delivery dated on a reading day normally counts before that reading, but the
    // truck may have come after it: the delivery then belongs to the next interval.
    // "Before or after" is chosen for all of a tank's deliveries together, so that no
    // interval goes negative and each one stays as close as possible to what the tank
    // usually burns per day. Two late trucks in a row are then both seen.
    const tankDays = [];
    const daysOfTank = new Map(); // tank id -> days, oldest first
    for (const t of tanks) {
      const rs = db.tank_readings.filter((r) => r.tank_id === t.id && r.diesel_level != null).sort(byDate);
      const before = new Array(rs.length).fill(0), same = new Array(rs.length).fill(0);
      let pending = 0; // delivered after the last reading
      for (const d of db.deliveries) {
        if (d.tank_id !== t.id) continue;
        const i = rs.findIndex((r) => r.date >= d.date);
        if (i === -1) pending += Number(d.liters) || 0;
        else if (rs[i].date === d.date) same[i] += Number(d.liters) || 0;
        else before[i] += Number(d.liters) || 0;
      }
      const n = rs.length, L = rs.map((r) => Number(r.diesel_level));
      const span = (i) => dayDiff(rs[i - 1].date, rs[i].date);
      // Usual litres per day around reading i: median of the 7 nearest earlier intervals
      // that no same-day delivery touches (later ones when there is none earlier).
      const clean = [];
      for (let i = 1; i < n; i++) {
        const used = L[i - 1] + before[i] - L[i];
        if (!same[i] && !same[i - 1] && used > 0 && span(i) > 0) clean.push({ i, rate: used / span(i) });
      }
      const rateAt = (i) => {
        let near = clean.filter((c) => c.i < i).slice(-7);
        if (!near.length) near = clean.slice(0, 7);
        const v = near.map((c) => c.rate).sort((a, b) => a - b);
        return v.length ? v[v.length >> 1] : null;
      };
      // late[i] = 1 when the delivery of reading day i came after the reading.
      // cost[i][x]: best total up to interval i, with late[i] = x.
      const used = (i, xp, x) => L[i - 1] + before[i] + (xp ? same[i - 1] : 0) + (x ? 0 : same[i]) - L[i];
      const late = new Array(n).fill(0), from = [];
      let cost = [0, Infinity];
      for (let i = 1; i < n; i++) {
        const rate = rateAt(i), next = [Infinity, Infinity], back = [0, 0];
        for (let x = 0; x <= (same[i] > 0 ? 1 : 0); x++) for (let xp = 0; xp <= 1; xp++) {
          if (cost[xp] === Infinity) continue;
          const u = used(i, xp, x);
          let c = cost[xp] + (u < 0 ? 1e9 - u : rate != null ? Math.abs(u - rate * span(i)) : 0) + (x ? 1e-6 : 0); // a tie counts it before
          // Latest reading, no history to compare with: a level that did not rise means the truck came after.
          if (rate == null && i === n - 1 && !x && same[i] > 0 && L[i] <= L[i - 1]) c += 1e-3;
          if (c < next[x]) { next[x] = c; back[x] = xp; }
        }
        cost = next; from[i] = back;
      }
      if (n > 1) { let x = cost[1] < cost[0] ? 1 : 0; for (let i = n - 1; i >= 1; i--) { late[i] = x; x = from[i][x]; } }
      const days = [];
      for (let i = 0; i < n; i++) {
        const r = rs[i], prev = rs[i - 1];
        const delivered = prev ? before[i] + (late[i - 1] ? same[i - 1] : 0) + (late[i] ? 0 : same[i]) : 0;
        const day = { id: r.id, date: r.date, tank: t, cycle: cycleFor(t.id, r.date), level: L[i],
          delivered, shifted: !!late[i],
          consumed: prev ? L[i - 1] + delivered - L[i] : null,
          days: prev ? span(i) : null, kwh: 0, hours: 0, raw: r };
        days.push(day); tankDays.push(day);
      }
      if (n) days[n - 1].pending = pending + (late[n - 1] ? same[n - 1] : 0);
      daysOfTank.set(t.id, days);
    }

    // ---- Generator rows: working hours / kWh = this meter - previous meter ------
    const rows = [];
    const rowsOfGen = new Map(); // generator id -> rows, oldest first
    const usualKw = new Map(); // generator id -> its usual output in kW, or null while it has too few good readings
    for (const g of gens) {
      const rs = db.generator_readings.filter((r) => r.generator_id === g.id).sort(byDate);
      // A meter only goes up, and only as fast as the machine allows. A value that breaks
      // this is set aside: if the next reading fits the last good one it was a typing
      // mistake and is skipped; if the next reading fits the odd one, the meter itself
      // changed (replaced, reset, jumped) and counting restarts from there.
      const meter = (bound, tol) => {
        let good = null, pend = null;
        const step = (v, date) => {
          if (v == null) return { work: 0, unknown: true };
          if (!good) { good = { v, date }; return { work: 0, days: null }; }
          const days = Math.max(1, dayDiff(good.date, date)), d = v - good.v;
          if (d >= 0 && d <= bound(days)) { good = { v, date }; pend = null; return { work: d, days }; }
          if (d < 0 && d >= -tol) return { work: 0, days }; // a hair lower: reading noise, the meter did not move
          if (pend) {
            const d2 = v - pend.v, days2 = Math.max(1, dayDiff(pend.date, date));
            if (d2 >= 0 && d2 <= bound(days2)) { const reset = pend.v < good.v; good = { v, date }; pend = null; return { work: d2, days: days2, reset, rebased: true }; }
          }
          pend = { v, date };
          return { work: 0, unknown: true, odd: d < 0 ? 'down' : 'jump', delta: d, days };
        };
        step.restart = (v, date) => { good = { v, date }; pend = null; }; // counting starts again from this value
        return step;
      };
      const stepH = meter((days) => 24 * days + 1, 1);
      const stepK = meter((days) => (g.capacity_kw ? g.capacity_kw * 1.1 * 24 * days : Infinity), 5);
      const mine = [];
      let waiting = []; // rows whose kWh value was set aside, until we know what it was
      // A kWh meter marked as broken (Settings): from the first broken day until the repair, what it
      // shows is kept but not used, and the energy is estimated from the hours run. The first
      // reading from the repair day on is where counting starts again, so that day is estimated too.
      const faults = (db.meter_faults || []).filter((f) => f.generator_id === g.id);
      const faultOn = (date) => faults.find((f) => f.start_date <= date && (!f.repaired_on || date < f.repaired_on)) || null;
      let fault = null; // the broken period we are in, or just came out of without a new starting value yet
      for (const r of rs) {
        const h = r.hours_reading == null ? null : Number(r.hours_reading);
        const k = r.kwh_reading == null ? null : Number(r.kwh_reading);
        const H = stepH(h, r.date), now = faultOn(r.date), broken = now || fault;
        if (now) fault = now;
        else if (fault && k != null) { stepK.restart(k, r.date); fault = null; }
        if (broken) waiting = []; // what was set aside before is not explained by a reading after the repair
        const K = broken ? { work: 0, unknown: true } : stepK(k, r.date);
        const workH = H.work, workK = K.work, resetH = !!H.reset, resetK = !!K.reset;
        const gapDays = H.days || K.days || null;
        const tankId = r.tank_id || g.linked_tank_id; // the tank it was feeding from on that day
        const row = {
          id: r.id, date: r.date, gen: g, tank: E.get(tankId) || null, cycle: tankId ? cycleFor(tankId, r.date) : null,
          hours: h, kwh: k, workH, workK, resetH, resetK, gapDays, kDays: K.days || null, hDays: H.days || null, kUnknown: !!K.unknown, hUnknown: !!H.unknown, oddH: H.odd ? H : null, oddK: K.odd ? K : null,
          kBroken: broken || null, notes: r.notes, by: r.created_by, fuel: null, eff: null, status: null, tankDay: null, spread: false, raw: r,
        };
        rows.push(row); mine.push(row);
        if (K.odd) waiting.push(row);
        else if (!K.unknown && K.days != null) {
          // The next good reading continues from the last good one: the odd values were typing
          // mistakes, and this reading already holds the energy of those days.
          if (!K.rebased) for (const w of waiting) w.kBridged = true;
          waiting = [];
        }
      }
      // A day whose kWh value could not be used, while the hours meter shows the generator ran:
      // its energy is estimated from its hours and its own usual output, so that it still gets
      // its share of the diesel. Marked as estimated everywhere. For a meter marked as broken this
      // is only what is used while the diesel of the day is not known (see fromDiesel below).
      const usual = mine.filter((r) => !r.kUnknown && r.workK > 0 && r.workH > 1).map((r) => r.workK / r.workH).sort((a, b) => a - b);
      const kw = usual.length >= 5 ? usual[Math.floor(usual.length / 2)] : null;
      for (const r of mine) {
        const use = (r.kBroken && Number(r.kBroken.usual_kw)) || kw; // a broken period can give its own figure
        if (r.kBroken && !r.hUnknown && r.workH <= 0.5) r.kUnknown = false; // it did not run: no energy, nothing to estimate
        else if (use && !r.hUnknown && r.workH > 0.5 && (r.kBroken || (r.oddK && !r.kBridged))) { r.workK = r.workH * use; r.kEstimated = true; r.kUnknown = false; r.usualKw = use; }
      }
      rowsOfGen.set(g.id, mine); usualKw.set(g.id, kw);
    }

    // ---- Share each tank interval's consumption between its generators ---------
    // An interval runs from one tank level to the next, so a day without a tank level
    // is not lost: its kWh and hours are counted with the next level entered.
    // Idle generators (no kWh) get 15 L/h; the rest is split by kWh produced.
    // A kWh reading that comes after days without a usable one holds the energy of all
    // those days: it is spread evenly over them, so each tank interval it covers gets
    // its part and gives the generator its share of that interval's diesel.
    for (const t of tanks) {
      const days = daysOfTank.get(t.id) || [];
      const mine = rows.filter((r) => r.tank && r.tank.id === t.id).sort(byDate);
      const groups = days.map(() => []), parts = days.map(() => []);
      // A generator whose kWh meter is marked as broken, in an interval whose diesel is known: its
      // energy comes from the diesel, not from its hours alone. The site made 3.5 kWh per litre
      // burned; what the working meters measured is taken off, and the rest is shared between
      // the generators with a broken meter by the hours each one ran.
      const fromDiesel = (r, j) => !!r.kBroken && !r.hUnknown && r.workH > 0.5 && j > 0 && days[j].consumed > 0;
      let p = 0;
      days.forEach((day, j) => {
        while (p < mine.length && mine[p].date <= day.date) groups[j].push(mine[p++]);
        day.kwh = 0; day.kwhEst = 0; day.hours = sum(groups[j], 'workH');
      });
      days.forEach((day, j) => {
        for (const r of groups[j]) {
          r.tankDay = day; r.spread = r.date !== day.date;
          if (fromDiesel(r, j)) continue; // counted below, once the measured kWh of the interval are known
          if (!(r.workK > 0)) continue;
          const span = Math.max(1, (r.kEstimated ? r.hDays : r.kDays) || 1), start = addDays(r.date, -span);
          r.kSpan = 0;
          for (let i = j; i >= 0; i--) {
            const lo = i > 0 ? days[i - 1].date : null, from = lo && lo > start ? lo : start;
            const ov = dayDiff(from, i === j ? r.date : days[i].date);
            if (ov > 0) {
              const k = (r.workK * ov) / span;
              parts[i].push({ r, k }); r.kSpan++;
              days[i].kwh += k; if (r.kEstimated) days[i].kwhEst += k;
            }
            if (!lo || lo <= start) break;
          }
        }
      });
      days.forEach((day, i) => {
        if (i === 0 || day.consumed == null || day.consumed <= 0) return;
        const idle = groups[i].filter((r) => !r.kUnknown && r.workK <= 0);
        const remaining = Math.max(0, day.consumed - sum(idle, (r) => r.workH * IDLE_RATE));
        const broken = groups[i].filter((r) => fromDiesel(r, i));
        if (broken.length) {
          const rest = Math.max(0, remaining * SITE_KWH_PER_L - sum(parts[i], 'k')), h = sum(broken, 'workH');
          for (const r of broken) {
            const k = (rest * r.workH) / h;
            r.workK = k; r.kEstimated = true; r.kFromDiesel = true; r.kUnknown = false; r.kSpan = 1; r.fuel = 0;
            if (k > 0) { parts[i].push({ r, k }); day.kwh += k; day.kwhEst += k; }
          }
        }
        const workKwh = sum(parts[i], 'k');
        for (const r of idle) r.fuel = r.workH > 0 ? r.workH * IDLE_RATE : 0;
        for (const { r, k } of parts[i]) {
          r.fuel = (r.fuel || 0) + (k / workKwh) * remaining;
          r.kFuelled = (r.kFuelled || 0) + k; // the part of its kWh that falls in an interval with a known consumption
        }
      });
      for (const r of mine) if (r.workK > 0 && r.fuel != null) {
        r.eff = r.fuel > 0 ? r.kFuelled / r.fuel : null;
        r.status = effStatus(r.eff);
      }
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.gen.name.localeCompare(b.gen.name)));
    tankDays.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.tank.name.localeCompare(b.tank.name)));

    // ---- Stock & reconciliation, one line per cycle and tank --------------------
    function stock() {
      const out = [];
      for (const t of tanks) {
        let prevCycle = null;
        const asc = db.tank_readings.filter((r) => r.tank_id === t.id).sort(byDate);
        for (const c of cycles.filter((x) => x.tank_id === t.id)) {
          const inC = (d) => d >= c.start_date && (!c.end_date || d <= c.end_date);
          let opening, after = null; // `after`: deliveries up to this date are already inside the opening level
          if (c.opening_stock != null) opening = Number(c.opening_stock);
          else if (prevCycle && prevCycle.physical_check != null) opening = Number(prevCycle.physical_check);
          else {
            const before = asc.filter((r) => r.date < c.start_date).pop();
            const first = before || asc.find((r) => inC(r.date));
            opening = first ? Number(first.diesel_level) : 0;
            if (!before && first) after = first.date;
          }
          const delivered = sum(db.deliveries.filter((d) => d.tank_id === t.id && inC(d.date) && (after == null || d.date > after)), 'liters');
          const consumed = sum(tankDays.filter((d) => d.tank.id === t.id && inC(d.date) && d.consumed != null), 'consumed');
          const calculated = opening + delivered - consumed;
          const physical = c.physical_check == null ? null : Number(c.physical_check);
          out.push({ cycle: c, tank: t, opening, delivered, consumed, calculated, physical, variance: physical == null ? null : physical - calculated });
          prevCycle = c;
        }
      }
      return out.sort((a, b) => (a.cycle.start_date < b.cycle.start_date ? 1 : a.cycle.start_date > b.cycle.start_date ? -1 : a.tank.name.localeCompare(b.tank.name)));
    }

    // ---- Maintenance countdowns per generator ------------------------------------
    // Hours used since a service = current meter - meter at the service. Only when the
    // meter was reset since (or the service has no meter value) do we fall back to
    // adding up the daily working hours after the service date.
    function health() {
      return gens.filter((g) => g.active !== false).map((g) => {
        const mine = rowsOfGen.get(g.id) || [];
        const withH = mine.filter((r) => r.hours != null);
        const cur = withH[withH.length - 1] || null;
        const since = cur ? addDays(cur.date, -14) : null;
        const pace = cur ? sum(mine.filter((r) => r.date > since), 'workH') / 14 : 0; // hours per day lately
        const items = SERVICE_TYPES.map((st) => {
          const interval = Number(g[st.field]) || 0;
          const svc = db.services.filter((s) => s.generator_id === g.id && s.service_type === st.type)
            .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (Number(b.hours_at_service) || 0) - (Number(a.hours_at_service) || 0)))[0];
          if (!svc) return { ...st, interval, last: null, remaining: null, status: { k: 'missing', t: 'Missing data' } };
          const at = svc.hours_at_service == null ? null : Number(svc.hours_at_service);
          const resetSince = mine.some((r) => r.date > svc.date && r.resetH) || (cur && at != null && cur.hours < at);
          let used, method;
          if (at != null && cur && !resetSince) { used = cur.hours - at; method = 'meter'; }
          else { used = sum(mine.filter((r) => r.date > svc.date), 'workH') + (Number(svc.hours_before_reset) || 0); method = 'sum'; }
          const remaining = interval - used;
          const status = remaining < 0 ? { k: 'bad', t: 'Expired' } : remaining < 30 ? { k: 'warn', t: 'Due soon' } : { k: 'ok', t: 'OK' };
          return { ...st, interval, last: svc, used, method, remaining, status, dueDays: remaining > 0 && pace > 0 ? remaining / pace : null };
        });
        const overall = items.some((i) => i.status.k === 'missing') ? { k: 'missing', t: 'Data required' }
          : items.every((i) => i.status.k === 'ok') ? { k: 'ok', t: 'Good condition' } : { k: 'bad', t: 'Action required' };
        return { gen: g, items, overall, pace };
      });
    }

    // ---- Monthly report for one cycle code (e.g. 3_26), all sites -----------------
    function report(code) {
      const cs = cycles.filter((c) => c.code === code);
      const sites = cs.map((c) => {
        const t = E.get(c.tank_id);
        const inC = (d) => d >= c.start_date && (!c.end_date || d <= c.end_date);
        const dels = db.deliveries.filter((d) => d.tank_id === c.tank_id && inC(d.date));
        const priced = dels.filter((d) => d.price_per_liter != null);
        const delivered = sum(dels, 'liters'), pricedL = sum(priced, 'liters');
        const deliveredUsd = sum(priced, (d) => d.liters * d.price_per_liter);
        let price = pricedL > 0 ? deliveredUsd / pricedL : null; // unpriced deliveries do not pull the average down
        if (price == null) {
          const last = db.deliveries.filter((d) => d.tank_id === c.tank_id && d.price_per_liter != null && d.date <= (c.end_date || '9999')).sort(byDate).pop();
          price = last ? Number(last.price_per_liter) : null;
        }
        const days = tankDays.filter((d) => d.tank.id === c.tank_id && inC(d.date));
        const measured = days.filter((d) => d.consumed != null);
        const consumed = sum(measured, 'consumed'), kwh = sum(days, 'kwh');
        return { cycle: c, tank: t, delivered, deliveredUsd, unpricedL: delivered - pricedL, price, consumed, kwh, kwhEstimated: sum(days, (d) => d.kwhEst || 0), kwhMeasured: sum(measured, 'kwh'), hours: sum(days, 'hours'),
          cost: price == null ? null : consumed * price, eff: consumed > 0 ? sum(measured, 'kwh') / consumed : null };
      });
      const priceOf = new Map(sites.map((s) => [s.tank.id, s.price]));
      const perGen = gens.map((g) => {
        const rs = rows.filter((r) => r.gen.id === g.id && r.cycle && r.cycle.code === code);
        const kwh = sum(rs, 'workK'), fuel = sum(rs, 'fuel'), kwhFuelled = sum(rs.filter((r) => r.fuel != null), (r) => (r.kFuelled != null ? r.kFuelled : r.workK));
        const price = rs.length && rs[0].tank ? priceOf.get(rs[0].tank.id) : null;
        return { gen: g, days: rs.length, hours: sum(rs, 'workH'), kwh, kwhEstimated: sum(rs.filter((r) => r.kEstimated), 'workK'), fuel, eff: fuel > 0 ? kwhFuelled / fuel : null, cost: price == null ? null : fuel * price };
      }).filter((x) => x.days > 0);
      const tot = { kwh: sum(sites, 'kwh'), kwhEstimated: sum(sites, 'kwhEstimated'), consumed: sum(sites, 'consumed'), delivered: sum(sites, 'delivered'), deliveredUsd: sum(sites, 'deliveredUsd'), unpricedL: sum(sites, 'unpricedL'),
        cost: sites.some((s) => s.cost != null) ? sum(sites, 'cost') : null, costPartial: sites.some((s) => s.cost == null && s.consumed > 0) };
      tot.eff = tot.consumed > 0 ? sum(sites, 'kwhMeasured') / tot.consumed : null;
      return { code, sites, perGen, tot };
    }

    const codes = [...new Set(cycles.map((c) => c.code))].sort((a, b) => {
      const [am, ay] = a.split('_').map(Number), [bm, by] = b.split('_').map(Number);
      return by - ay || bm - am;
    });

    // ---- Tank outlook: how many days of diesel are left at the recent pace ---------
    function tankStatus(today) {
      return tanks.filter((t) => t.active !== false).map((t) => {
        const days = daysOfTank.get(t.id) || []; // oldest first
        const last = days[days.length - 1];
        if (!last) return { tank: t, level: null, status: { k: 'missing', t: 'No reading yet' } };
        const from = addDays(last.date, -14);
        const recent = days.filter((d) => d.date > from && d.consumed != null);
        const span = sum(recent, 'days'), used = sum(recent, 'consumed');
        const perDay = span > 0 && used > 0 ? used / span : null; // litres per calendar day, whatever the reading rhythm
        const elapsed = today ? Math.max(0, dayDiff(last.date, today)) : 0;
        const measured = last.level, pending = last.pending || 0;
        const level = Math.max(0, measured + pending - (perDay || 0) * elapsed); // estimated now
        const daysLeft = perDay ? level / perDay : null;
        const stale = elapsed > 2;
        const reorder = t.reorder_level_l == null ? null : Number(t.reorder_level_l);
        const status = reorder != null && level <= reorder ? { k: 'bad', t: 'Order diesel now' }
          : daysLeft != null && daysLeft < 3 ? { k: 'bad', t: 'Almost empty' }
          : daysLeft != null && daysLeft < 7 ? { k: 'warn', t: 'Order soon' }
          : stale ? { k: 'warn', t: 'Level not up to date' } : { k: 'ok', t: 'OK' };
        return { tank: t, level, measured, pending, estimated: elapsed > 0 || pending > 0, stale, elapsed, lastDate: last.date, perDay, daysLeft,
          emptyOn: daysLeft != null ? addDays(today || last.date, Math.floor(daysLeft)) : null,
          capacity: t.capacity_l ? Number(t.capacity_l) : null, reorder, pct: t.capacity_l ? Math.max(0, Math.min(100, (level / t.capacity_l) * 100)) : null, status };
      });
    }

    // ---- Data checks: everything that looks wrong or is missing --------------------
    function checks(today) {
      const out = [];
      // A manager can say of a line "this is normal" (it then stops counting) or "needs edit" (it stays, marked).
      // The answer is kept under the line's key: what, when, where. It never changes how a reading is counted.
      const seen = new Map((db.check_reviews || []).map((r) => [r.key, r]));
      const add = (sev, type, date, who, msg, tankId, extra) => {
        const key = [type, type === 'Service overdue' ? '' : date, who, extra || ''].join('|'), rv = seen.get(key);
        out.push({ sev, type, date, who, msg, tankId, key, review: rv ? rv.verdict : null, reviewId: rv ? rv.id : null, reviewBy: rv ? rv.created_by : null, reviewNote: rv ? rv.note || null : null });
      };
      for (const r of rows) {
        const tk = r.tank && r.tank.id;
        if (!r.cycle) add('bad', 'No cycle', r.date, r.gen.name, 'No cycle covers this date. Create or extend the cycle in Settings.', tk);
        for (const [o, name, val, unit] of [[r.oddH, 'Hours', r.hours, 'h'], [r.oddK, 'kWh', r.kwh, 'kWh']]) {
          if (!o) continue;
          if (o.odd === 'down') add('bad', 'Meter went down', r.date, r.gen.name, `${name} meter reads ${val}, lower than the reading before. Typing mistake, or meter reset/replaced? This reading is not counted.`, tk, name);
          else add('bad', 'Impossible jump', r.date, r.gen.name, `${name} meter went up by ${Math.round(o.delta).toLocaleString('en-US')} ${unit} in ${o.days} day(s): more than is possible. Typing mistake? This reading is not counted.${name === 'kWh' && r.kEstimated ? ` Its energy is estimated from the hours run (${r.workH.toFixed(1)} h at its usual ${Math.round(r.usualKw)} kW).` : ''}`, tk, name);
        }
        if (r.resetH || r.resetK) add('warn', 'Meter restarted', r.date, r.gen.name, `${r.resetH ? 'Hours' : 'kWh'} meter continues from a lower value: counted as a replaced or reset meter.`, tk);
        if (r.gapDays && r.workH > 24 * r.gapDays + 0.5) add('bad', 'Too many hours', r.date, r.gen.name, `${r.workH.toFixed(1)} working hours in ${r.gapDays} day(s): more than the time elapsed.`, tk);
        if (r.gen.capacity_kw && r.workH > 0.5 && r.workK > r.gen.capacity_kw * r.workH * 1.1) add('bad', 'Too many kWh', r.date, r.gen.name, `${Math.round(r.workK)} kWh in ${r.workH.toFixed(1)} h is above the generator capacity (${r.gen.capacity_kw}).`, tk);
        if (r.workK > 0 && r.workH === 0 && r.gapDays && !r.hUnknown) add('warn', 'kWh without hours', r.date, r.gen.name, 'kWh were produced but the hours meter did not move.', tk);
        if (r.kBroken && r.kUnknown) add('warn', 'Meter broken', r.date, r.gen.name, `kWh meter is marked as broken, but its energy cannot be estimated: ${r.hUnknown ? 'the hours meter has no usable value that day' : 'no tank level gives the diesel used, and this generator has too few good readings to know its usual output. Enter the tank level, or a usual kW on the broken meter in Settings'}. It gets no diesel share that day.`, tk);
        else if ((r.kUnknown && !r.oddK) || (r.hUnknown && !r.oddH)) add('warn', 'Meter missing', r.date, r.gen.name, `${r.kUnknown ? 'kWh' : 'Hours'} meter was not entered${r.kUnknown ? ': this generator gets no diesel share that day' : ''}.`, tk);
        if (r.tank && !r.tankDay) add('warn', 'No tank level', r.date, r.gen.name, 'Generator meters entered, but no tank level on or after that day: diesel cannot be worked out yet.', tk);
        else if (r.spread) add('warn', 'No tank level', r.date, r.gen.name, `No tank level that day: its diesel is worked out with the level of ${r.tankDay.date}.`, tk);
        if (r.status && r.status.k === 'bad') add('warn', 'Efficiency', r.date, r.gen.name, `${r.eff.toFixed(2)} kWh per litre: ${r.status.t.toLowerCase()}.`, tk);
      }
      for (const d of tankDays) {
        if (d.consumed != null && d.consumed < 0) add('bad', 'Tank level rose', d.date, d.tank.name, `Level went up by ${Math.round(-d.consumed)} L more than the deliveries recorded. Missing delivery, or wrong level?`, d.tank.id);
        if (d.tank.capacity_l && d.level > d.tank.capacity_l) add('bad', 'Level above tank size', d.date, d.tank.name, `${d.level} L entered, but the tank holds ${d.tank.capacity_l} L.`, d.tank.id);
      }
      for (const d of db.deliveries) if (!cycleFor(d.tank_id, d.date)) add('bad', 'No cycle', d.date, (E.get(d.tank_id) || {}).name, 'Delivery outside any cycle.', d.tank_id, 'delivery');
      for (const d of db.deliveries) if (d.price_per_liter == null) add('warn', 'No price', d.date, (E.get(d.tank_id) || {}).name, `Delivery of ${d.liters} L has no price: it is left out of the average price.`, d.tank_id);
      for (let i = 0; i < cycles.length; i++) for (let j = i + 1; j < cycles.length; j++) {
        const a = cycles[i], b = cycles[j];
        if (a.tank_id === b.tank_id && overlap(a, b)) add('bad', 'Cycles overlap', b.start_date, (E.get(a.tank_id) || {}).name, `Cycles ${a.code} and ${b.code} cover the same days: the days in common are counted in ${a.code} only. Fix the dates in Settings.`, a.tank_id, `${a.code}/${b.code}`);
      }
      // days with nothing entered, over the last 30 days
      for (const t of tanks.filter((x) => x.active !== false)) {
        const have = new Set(rows.filter((r) => r.tank && r.tank.id === t.id).map((r) => r.date));
        const first = [...have].sort()[0];
        if (!first) continue;
        for (let d = addDays(today, -30); d < today; d = addDays(d, 1)) if (d > first && !have.has(d) && !isOff(t.id, d)) add('warn', 'Missing day', d, t.name, 'No reading entered for this day.', t.id);
      }
      for (const h of health()) for (const i of h.items) if (i.status.k === 'bad') add('bad', 'Service overdue', today, h.gen.name, `${i.label}: ${Math.round(-i.remaining)} h overdue.`, h.gen.linked_tank_id, i.label);
      for (const c of cycles) if (c.status === 'Closed' && c.physical_check == null && c.end_date && c.end_date > addDays(today, -120)) add('warn', 'No physical check', c.end_date, (E.get(c.tank_id) || {}).name, `Cycle ${c.code} is closed without a physical stock check.`, c.tank_id, c.code);
      return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    }

    // ---- What is worth a notification on a phone (api/cron/alerts.js) -----------------
    // A service is announced twice at most: when it is close, and once it is late. A service
    // that was never entered in the service log has no countdown, so it says nothing until
    // one is entered. Each line has a `key` that stays the same from day to day.
    function alerts(today) {
      const out = [], n = (v) => Math.round(v).toLocaleString('en-US');
      for (const h of health()) for (const i of h.items) {
        if (i.status.k === 'missing' || !(i.interval > 0)) continue;
        const key = `service|${h.gen.id}|${i.key}|`;
        if (i.remaining < 0) out.push({ key: key + 'overdue', page: 'health', title: `${i.type} overdue`, body: `${h.gen.name}: ${n(Math.max(1, -i.remaining))} h past the ${n(i.interval)} h interval.` });
        else if (i.remaining <= ALERT_SERVICE_H) {
          const days = i.dueDays == null ? '' : i.dueDays < 1.5 ? ' (about 1 day)' : ` (about ${Math.round(i.dueDays)} days)`;
          out.push({ key: key + 'soon', page: 'health', title: `${i.type} due`, body: `${h.gen.name}: ${n(i.remaining)} h of running left${days}.` });
        }
      }
      for (const t of tankStatus(today)) {
        if (t.level == null || t.level >= ALERT_DIESEL_L) continue;
        out.push({ key: `tank|${t.tank.id}|low`, page: 'dashboard', title: 'Diesel low', body: `${t.tank.name}: ${t.estimated ? 'about ' : ''}${n(t.level)} L left, under ${n(ALERT_DIESEL_L)} L.` });
      }
      return out;
    }

    // ---- One line per cycle, to compare months ---------------------------------------
    function cycleCompare() {
      return codes.map((code) => { const r = report(code); return { code, ...r.tot, costPerKwh: r.tot.kwh > 0 && r.tot.cost != null ? r.tot.cost / r.tot.kwh : null, start: r.sites.map((s) => s.cycle.start_date).sort()[0] }; });
    }

    return { E, tanks, gens, cycles, codes, cycleFor, isOff, usualKw, rows, tankDays, stock, health, report, tankStatus, checks, cycleCompare, alerts };
  }

  const isSunday = (date) => new Date(date + 'T00:00:00Z').getUTCDay() === 0;
  return { build, effStatus, isSunday, addDays, dayDiff, overlap, SERVICE_TYPES, IDLE_RATE, SITE_KWH_PER_L };
})();
