// Reads the Google Sheet downloaded as Excel (.xlsx) and turns its tabs into
// rows for the database. Nothing is saved here: see Settings > Import.
window.Importer = (function () {
  const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';

  const txt = (v) => (v == null ? '' : String(v).trim());
  function num(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : null;
  }
  function date(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') { // spreadsheet serial day
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return d.toISOString().slice(0, 10);
    }
    const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // m/d/yyyy, or d/m/yyyy when the first number cannot be a month
    if (m) { const [mo, da] = +m[1] > 12 ? [m[2], m[1]] : [m[1], m[2]]; return `${m[3]}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`; }
    const iso = String(v).trim().match(/^\d{4}-\d{2}-\d{2}/);
    return iso ? iso[0] : null;
  }

  async function parse(file) {
    if (/\.json$/i.test(file.name)) { // a backup made by this site
      const d = JSON.parse(await file.text());
      if (!d.entities || !d.generator_readings) throw new Error('This is not a backup file from this site.');
      const data = {};
      for (const t of ['entities', 'cycles', 'tank_readings', 'generator_readings', 'deliveries', 'services', 'flags', 'days_off', 'check_reviews', 'meter_faults']) data[t] = d[t] || [];
      remapIds(data);
      return { data, warnings: ['Backup file: it restores sites, cycles, readings, deliveries, services and problem reports as saved.'], errors: validate(data) };
    }
    if (!window.XLSX) await Store.loadScript(XLSX_URL);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const warnings = [];
    const sheet = (name) => {
      const ws = wb.Sheets[name];
      if (!ws) { warnings.push(`Tab "${name}" not found in the file.`); return []; }
      return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }).slice(1);
    };

    // Entity_Master + maintenance intervals from Generator_Health
    const intervals = new Map();
    for (const r of sheet('Generator_Health')) if (txt(r[0])) intervals.set(txt(r[0]), { oil: num(r[1]), marwaha: num(r[5]), sebabet: num(r[9]) });
    const entities = [];
    const idOf = new Map();
    const master = sheet('Entity_Master').filter((r) => txt(r[0]));
    for (const r of master) {
      const name = txt(r[0]);
      if (idOf.has(name)) continue;
      const isTank = /tank|stock/i.test(txt(r[1]));
      const iv = intervals.get(name) || {};
      const e = { id: Store.uuid(), name, category: isTank ? 'tank' : 'generator', linked_tank_id: null, capacity_kw: num(r[4]), active: true,
        oil_interval_h: iv.oil || 300, marwaha_interval_h: iv.marwaha || 730, sebabet_interval_h: iv.sebabet || 1000 };
      entities.push(e); idOf.set(name, e.id);
    }
    for (const r of master) {
      const e = entities.find((x) => x.name === txt(r[0]));
      if (e.category === 'generator') {
        e.linked_tank_id = idOf.get(txt(r[2])) || null;
        if (!e.linked_tank_id) warnings.push(`Generator "${e.name}" has no valid linked tank.`);
      }
    }
    const tankOfGen = new Map(entities.filter((e) => e.category === 'generator').map((e) => [e.id, e.linked_tank_id]));
    const unknown = new Set();
    const idFor = (name, what) => { const id = idOf.get(txt(name)); if (!id && txt(name)) unknown.add(`${what}: ${txt(name)}`); return id; };

    // Cycles (+ physical check from Stock&Reconciliation)
    const cycles = [];
    const seenCycle = new Set();
    for (const r of sheet('Cycles')) {
      const tank = idFor(r[0], 'Cycles'), code = txt(r[1]), start = date(r[4]);
      if (!tank || !code || !start || seenCycle.has(tank + code)) continue;
      seenCycle.add(tank + code);
      cycles.push({ id: Store.uuid(), tank_id: tank, code, month: txt(r[2]) || null, year: num(r[3]), start_date: start, end_date: date(r[5]),
        status: /closed/i.test(txt(r[6])) ? 'Closed' : 'Open', opening_stock: null, physical_check: null });
    }
    for (const r of sheet('Stock&Reconciliation')) {
      const c = cycles.find((x) => x.code === txt(r[0]) && x.tank_id === idOf.get(txt(r[1])));
      if (c && num(r[6]) != null) c.physical_check = num(r[6]);
    }

    // Generator_Consumption -> generator readings + one tank level per day
    const genMap = new Map(), tankMap = new Map();
    let dupes = 0;
    for (const r of sheet('Generator_Consumption')) {
      const d = date(r[0]), gen = idFor(r[2], 'Generator_Consumption');
      if (!d || !gen) continue;
      const hours = num(r[4]), kwh = num(r[6]), level = num(r[8]);
      if (hours == null && kwh == null && level == null) continue;
      if (genMap.has(d + gen)) dupes++;
      if (hours != null || kwh != null) genMap.set(d + gen, { id: Store.uuid(), date: d, generator_id: gen, tank_id: tankOfGen.get(gen) || null, hours_reading: hours, kwh_reading: kwh, notes: txt(r[13]) || null, created_by: 'import' });
      const tank = tankOfGen.get(gen);
      if (tank && level != null && !tankMap.has(d + tank)) tankMap.set(d + tank, { id: Store.uuid(), date: d, tank_id: tank, diesel_level: level, created_by: 'import' });
    }
    if (dupes) warnings.push(`${dupes} duplicate reading(s) (same generator, same day): the last one was kept.`);

    const deliveries = [];
    for (const r of sheet('Deliveries Diesel')) {
      const d = date(r[0]), tank = idFor(r[2], 'Deliveries'), liters = num(r[3]);
      if (!d || !tank || liters == null) continue;
      const ref = txt(r[6]);
      deliveries.push({ id: Store.uuid(), date: d, tank_id: tank, liters, price_per_liter: num(r[4]), reference: ref && ref !== '0' ? ref : null, created_by: 'import' });
    }

    const services = [];
    for (const r of sheet('Service_Log')) {
      const d = date(r[0]), gen = idFor(r[1], 'Service_Log'), type = txt(r[2]);
      if (!d || !gen || !type) continue;
      const oilRaw = r[4], oil = typeof oilRaw === 'number' ? oilRaw : null; // this column sometimes holds a note
      const notes = [oil == null ? txt(oilRaw) : '', txt(r[5])].filter(Boolean).join(' - ') || null;
      services.push({ id: Store.uuid(), date: d, generator_id: gen, service_type: type, hours_at_service: num(r[3]), oil_added_l: oil, notes, hours_before_reset: num(r[10]), created_by: 'import' });
    }

    if (unknown.size) warnings.push('Rows skipped because the name is not in Entity_Master: ' + [...unknown].join('; '));
    const data = { entities, cycles, tank_readings: [...tankMap.values()], generator_readings: [...genMap.values()], deliveries, services, flags: [] };
    return { data, warnings, errors: validate(data) };
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const REFS = ['linked_tank_id', 'tank_id', 'generator_id', 'entity_id'];
  // Backups made in demo mode carry short ids: give every row a real id, keeping the links.
  function remapIds(data) {
    const map = new Map();
    const fresh = (id) => { if (id == null || UUID.test(id)) return id; if (!map.has(id)) map.set(id, Store.uuid()); return map.get(id); };
    for (const t of Object.keys(data)) for (const r of data[t]) { r.id = r.id == null ? Store.uuid() : fresh(String(r.id)); for (const k of REFS) if (r[k] != null) r[k] = fresh(String(r[k])); }
  }

  // Everything the database would refuse, found before anything is touched.
  function validate(data) {
    const errs = [];
    const realDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
    const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const ents = new Map(data.entities.map((e) => [e.id, e]));
    const nm = (id) => (ents.get(id) || {}).name || 'unknown';
    const okDate = (d, what) => { if (!realDate(d)) { errs.push(`${what}: "${d}" is not a valid date.`); return false; } if (d > tomorrow) { errs.push(`${what}: ${d} is in the future.`); return false; } return true; };
    const pos = (v) => v == null || (typeof v === 'number' && isFinite(v) && v >= 0);
    const names = new Set();
    for (const e of data.entities) {
      if (!e.name || names.has(e.name)) errs.push(`Entity_Master: name "${e.name || ''}" is empty or used twice.`);
      names.add(e.name);
      if (e.category !== 'tank' && e.category !== 'generator') errs.push(`Entity_Master: "${e.name}" is neither a tank nor a generator.`);
      if (e.linked_tank_id && !ents.has(e.linked_tank_id)) errs.push(`Entity_Master: "${e.name}" is linked to a tank that does not exist.`);
    }
    const seenC = new Set();
    for (const c of data.cycles) {
      const what = `Cycle ${c.code} (${nm(c.tank_id)})`;
      if (!ents.has(c.tank_id)) errs.push(`${what}: unknown tank.`);
      if (!realDate(c.start_date)) errs.push(`${what}: start date "${c.start_date}" is not valid.`);
      if (c.end_date != null && !realDate(c.end_date)) errs.push(`${what}: end date "${c.end_date}" is not valid.`);
      else if (c.end_date && c.end_date < c.start_date) errs.push(`${what}: the end date is before the start date.`);
      if (seenC.has(c.tank_id + '|' + c.code)) errs.push(`${what}: this cycle ID is used twice for the same tank.`);
      seenC.add(c.tank_id + '|' + c.code);
    }
    for (let i = 0; i < data.cycles.length; i++) for (let j = i + 1; j < data.cycles.length; j++) {
      const a = data.cycles[i], b = data.cycles[j];
      if (a.tank_id === b.tank_id && realDate(a.start_date) && realDate(b.start_date) && Calc.overlap(a, b)) errs.push(`Cycles ${a.code} and ${b.code} of ${nm(a.tank_id)} cover the same days (${a.start_date} to ${a.end_date || 'open'} and ${b.start_date} to ${b.end_date || 'open'}).`);
    }
    const seenR = new Set();
    for (const r of data.generator_readings) {
      const what = `Reading of ${nm(r.generator_id)} on ${r.date}`;
      if (!ents.has(r.generator_id)) errs.push(`${what}: unknown generator.`);
      okDate(r.date, what);
      if (!pos(r.hours_reading) || !pos(r.kwh_reading)) errs.push(`${what}: a meter value is negative or not a number.`);
      if (r.hours_reading == null && r.kwh_reading == null) errs.push(`${what}: both meters are empty.`);
      if (seenR.has(r.date + r.generator_id)) errs.push(`${what}: entered twice.`);
      seenR.add(r.date + r.generator_id);
    }
    const seenT = new Set();
    for (const r of data.tank_readings) {
      const what = `Tank level of ${nm(r.tank_id)} on ${r.date}`;
      if (!ents.has(r.tank_id)) errs.push(`${what}: unknown tank.`);
      okDate(r.date, what);
      if (r.diesel_level == null || !pos(r.diesel_level)) errs.push(`${what}: the level is negative or not a number.`);
      if (seenT.has(r.date + r.tank_id)) errs.push(`${what}: entered twice.`);
      seenT.add(r.date + r.tank_id);
    }
    for (const d of data.deliveries) {
      const what = `Delivery to ${nm(d.tank_id)} on ${d.date}`;
      if (!ents.has(d.tank_id)) errs.push(`${what}: unknown tank.`);
      okDate(d.date, what);
      if (!(typeof d.liters === 'number' && d.liters > 0)) errs.push(`${what}: litres must be more than 0 (found ${d.liters}).`);
      if (!pos(d.price_per_liter)) errs.push(`${what}: the price is negative or not a number.`);
    }
    for (const s of data.services) {
      const what = `Service of ${nm(s.generator_id)} on ${s.date}`;
      if (!ents.has(s.generator_id)) errs.push(`${what}: unknown generator.`);
      okDate(s.date, what);
      if (!s.service_type) errs.push(`${what}: no service type.`);
    }
    for (const t of Object.keys(data)) for (const r of data[t]) if (!UUID.test(r.id)) { errs.push(`${t}: a row has an invalid id.`); break; }
    return errs;
  }

  async function save(data) {
    const errs = validate(data);
    if (errs.length) throw new Error(errs[0]);
    await Store.replaceAll(data);
  }

  return { parse, save, validate };
})();
