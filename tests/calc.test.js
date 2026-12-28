// Checks the calculations against rows taken from the original Google Sheet.
// Usage: node tests/calc.test.js
const fs = require('fs'), path = require('path');
global.window = {};
eval(fs.readFileSync(path.join(__dirname, '../js/calc.js'), 'utf8'));
const Calc = window.Calc;
let failed = 0, n = 0;
const near = (name, got, want, tol = 0.001) => { n++; const ok = got != null && Math.abs(got - want) <= tol; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${got}${ok ? '' : ' (expected ' + want + ')'}`); };
const is = (name, got, want) => { n++; const ok = got === want; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${got}${ok ? '' : ' (expected ' + want + ')'}`); };

const T1 = 't1', T2 = 't2';
const gen = (id, name, tank, cap) => ({ id, name, category: 'generator', linked_tank_id: tank, capacity_kw: cap, oil_interval_h: 300, marwaha_interval_h: 730, sebabet_interval_h: 1000, active: true });
const db = {
  entities: [{ id: T1, name: 'Mrah Ghanem - Khezen', category: 'tank', capacity_l: 12000, reorder_level_l: 2500 }, { id: T2, name: 'Printania - Khezen', category: 'tank' },
    gen('a', 'Mrah Ghanem - 450', T1, 450), gen('b', 'Mrah Ghanem - 600', T1, 600), gen('g1', 'Printania - G1', T2, 600), gen('g2', 'Printania - G2', T2, 500), gen('g3', 'Printania - G3', T2, 600)],
  cycles: [{ id: 'c1', tank_id: T1, code: '3_26', start_date: '2026-02-27', end_date: '2026-03-31', status: 'Closed', physical_check: 4000 },
    { id: 'c2', tank_id: T2, code: '3_26', start_date: '2026-02-28', end_date: '2026-03-31', status: 'Closed' },
    { id: 'c0', tank_id: T2, code: '2_26', start_date: '2026-02-01', end_date: '2026-02-27', status: 'Closed' }],
  tank_readings: [], generator_readings: [], deliveries: [], services: [], flags: [],
};
const lvl = (date, tank, v) => db.tank_readings.push({ id: date + tank, date, tank_id: tank, diesel_level: v });
const rd = (date, g, h, k) => db.generator_readings.push({ id: date + g, date, generator_id: g, hours_reading: h, kwh_reading: k });
// day before (meters = sheet reading minus sheet "working" value)
lvl('2026-02-26', T1, 5712); lvl('2026-02-26', T2, 7450);
rd('2026-02-26', 'a', 35369.18, 6217936.6); rd('2026-02-26', 'b', 9375.76, 1554799);
rd('2026-02-26', 'g1', 1667.59, 1608215.8); rd('2026-02-26', 'g2', 1979.6, 26056342.2); rd('2026-02-26', 'g3', 1713.96, 351868.9);
// 27 and 28 Feb 2026, exactly as in Generator_Consumption
lvl('2026-02-27', T1, 5568); lvl('2026-02-27', T2, 7000);
rd('2026-02-27', 'a', 35371.42, 6218377.6); rd('2026-02-27', 'b', 9376.36, 1554799);
rd('2026-02-27', 'g1', 1667.92, 1608215.8); rd('2026-02-27', 'g2', 1983.22, 26056603.2); rd('2026-02-27', 'g3', 1717.57, 352629.9);
lvl('2026-02-28', T1, 5248); lvl('2026-02-28', T2, 6150);
rd('2026-02-28', 'a', 35374.48, 6218815.3); rd('2026-02-28', 'b', 9379.48, 1555562.3);
rd('2026-02-28', 'g1', 1668.14, 1608240.6); rd('2026-02-28', 'g2', 1990.53, 26058203); rd('2026-02-28', 'g3', 1724.6, 353975.1);
// 2 Mar: delivery of 4000 L, level rises; 3 Mar: hours meter of "b" replaced (goes down)
db.deliveries.push({ id: 'd1', date: '2026-03-02', tank_id: T1, liters: 4000, price_per_liter: 0.735 });
lvl('2026-03-02', T1, 8288); rd('2026-03-02', 'a', 35391, 6221204.4); rd('2026-03-02', 'b', 9379.48, 1555562.3);
lvl('2026-03-03', T1, 8000); rd('2026-03-03', 'a', 35395, 6221900); rd('2026-03-03', 'b', 12, 1555562.3);
db.services.push({ id: 's1', date: '2026-02-20', generator_id: 'a', service_type: 'Oil Change', hours_at_service: 35263 });

const c = Calc.build(db);
const row = (d, g) => c.rows.find((r) => r.date === d && r.gen.id === g);
console.log('-- Same numbers as the sheet (27-28 Feb 2026)');
near('27 Feb 450: working hours', row('2026-02-27', 'a').workH, 2.24);
near('27 Feb 450: diesel share (sheet: 135)', row('2026-02-27', 'a').fuel, 135);
near('27 Feb 600 idle: 0.6 h x 15 L (sheet: 9)', row('2026-02-27', 'b').fuel, 9);
near('27 Feb 450: efficiency (sheet: 3.2667)', row('2026-02-27', 'a').eff, 3.266667);
is('27 Feb 450: status', row('2026-02-27', 'a').status.t, 'Low load / efficiency');
near('27 Feb G1 idle (sheet: 4.95)', row('2026-02-27', 'g1').fuel, 4.95);
near('27 Feb G2 share (sheet: 113.6576)', row('2026-02-27', 'g2').fuel, 113.6575832, 0.0001);
near('27 Feb G3 share (sheet: 331.3924)', row('2026-02-27', 'g3').fuel, 331.3924168, 0.0001);
near('27 Feb G2 efficiency (sheet: 2.2964)', row('2026-02-27', 'g2').eff, 2.296371194, 0.00001);
is('27 Feb G2: status', row('2026-02-27', 'g2').status.t, 'Check system');
near('28 Feb 450 share (sheet: 116.6228)', row('2026-02-28', 'a').fuel, 116.6228143, 0.0001);
near('28 Feb 600 share (sheet: 203.3772)', row('2026-02-28', 'b').fuel, 203.3771857, 0.0001);
near('28 Feb Mrah efficiency (sheet: 3.7531)', row('2026-02-28', 'a').eff, 3.753125, 0.00001);
near('28 Feb G1 share (sheet: 7.0981)', row('2026-02-28', 'g1').fuel, 7.098121086, 0.0001);
near('28 Feb Printania efficiency (sheet: 3.4939)', row('2026-02-28', 'g3').eff, 3.493882353, 0.00001);
is('28 Feb: status', row('2026-02-28', 'g3').status.t, 'Optimal');
is('Cycle found from the date (27 Feb, Mrah)', row('2026-02-27', 'a').cycle.code, '3_26');
is('Cycle found from the date (27 Feb, Printania)', row('2026-02-27', 'g1').cycle.code, '2_26');
console.log('-- Corrected behaviour');
near('Delivery day: consumed = 5248 + 4000 - 8288', row('2026-03-02', 'a').tankDay.consumed, 960);
is('Meter lower than before: set aside until the next reading', row('2026-03-03', 'b').oddH.odd, 'down');
near('Meter replaced: no negative hours', row('2026-03-03', 'b').workH, 0);
const st = c.stock().find((s) => s.cycle.id === 'c1');
near('Stock: consumed counted once per tank (144+320+960+288)', st.consumed, 1712);
near('Stock: delivered', st.delivered, 4000);
near('Stock: opening = level before the cycle', st.opening, 5712);
near('Stock: calculated = opening + delivered - consumed', st.calculated, 8000);
near('Stock: variance = physical - calculated', st.variance, -4000);
const h = c.health().find((x) => x.gen.id === 'a');
near('Oil: 300 h minus (current meter 35395 - meter at service 35263)', h.items[0].remaining, 300 - (35395 - 35263), 0.01);
is('Oil status', h.items[0].status.t, 'OK');
is('Marwaha with no service', h.items[1].status.t, 'Missing data');
is('Health summary', h.overall.t, 'Data required');
const rep = c.report('3_26');
near('Report: fuel cost uses the delivery price', rep.sites.find((s) => s.tank.id === T1).price, 0.735);
const ch = c.checks('2026-03-04');
is('Check: meter going down is listed', ch.some((x) => x.type === 'Meter went down' && x.who === 'Mrah Ghanem - 600'), true);
is('Check: a Sunday (1 Mar) is a day off, not a missing day', ch.some((x) => x.type === 'Missing day' && x.date === '2026-03-01'), false);
is('Check: missing weekday (2 Mar) is listed', ch.some((x) => x.type === 'Missing day' && x.date === '2026-03-02' && x.who === 'Printania - Khezen'), true);
const down = ch.find((x) => x.type === 'Meter went down' && x.who === 'Mrah Ghanem - 600');
db.check_reviews = [{ id: 'rv1', key: down.key, verdict: 'normal', created_by: 'boss' }];
const ch2 = Calc.build(db).checks('2026-03-04');
is('Check answered "normal": still listed, marked', ch2.find((x) => x.key === down.key).review, 'normal');
is('Check answered "normal": the other lines are untouched', ch2.filter((x) => x.review).length, 1);
is('Check keys are unique', new Set(ch2.map((x) => x.key)).size, ch2.length);
db.tank_readings.push({ id: 'x', date: '2026-03-04', tank_id: T1, diesel_level: 9500 });
is('Check: level rising without delivery is listed', Calc.build(db).checks('2026-03-05').some((x) => x.type === 'Tank level rose'), true);
const ts = c.tankStatus('2026-03-03').find((x) => x.tank.id === T1);
near('Tank outlook: level', ts.level, 8000);
is('Tank outlook: days left is computed', ts.daysLeft > 0, true);

// ---- Imperfect real-world data (cases found in review) ----------------------
console.log('-- Imperfect data');
const mk = () => ({ entities: [{ id: 'T', name: 'Tank', category: 'tank' }, { id: 'T9', name: 'Other tank', category: 'tank' }, gen('A', 'Gen A', 'T', 500), gen('B', 'Gen B', 'T', 500)],
  cycles: [{ id: 'k', tank_id: 'T', code: '3_26', start_date: '2026-03-01', end_date: '2026-03-31', status: 'Closed' }], tank_readings: [], generator_readings: [], deliveries: [], services: [], flags: [] });
const L = (d, date, v, tank = 'T') => d.tank_readings.push({ id: 'l' + date + tank, date, tank_id: tank, diesel_level: v });
const R = (d, date, g, h, k, extra = {}) => d.generator_readings.push({ id: 'r' + date + g, date, generator_id: g, hours_reading: h, kwh_reading: k, ...extra });
let d, x;

// Service done before the reading history starts: the meter decides, not the sum of readings
d = mk(); R(d, '2026-03-01', 'A', 1400, 0); R(d, '2026-03-02', 'A', 1410, 3000);
d.services.push({ id: 's', date: '2026-01-10', generator_id: 'A', service_type: 'Oil Change', hours_at_service: 1000 });
x = Calc.build(d).health().find((q) => q.gen.id === 'A').items[0];
near('Old service: 300 - (1410 - 1000) = 110 h overdue', x.remaining, -110); is('Old service: status', x.status.t, 'Expired');

// Service on the same day as a reading: hours run after it that day still count
d = mk(); R(d, '2026-03-01', 'A', 100, 0); R(d, '2026-03-02', 'A', 110, 3000); R(d, '2026-03-03', 'A', 120, 6000);
d.services.push({ id: 's', date: '2026-03-02', generator_id: 'A', service_type: 'Oil Change', hours_at_service: 104 });
near('Same-day service: used = 120 - 104', Calc.build(d).health().find((q) => q.gen.id === 'A').items[0].used, 16);

// Meter replaced after the service: fall back to adding up daily hours, plus the declared extra
d = mk(); R(d, '2026-03-01', 'A', 5000, 0); R(d, '2026-03-02', 'A', 5020, 1); R(d, '2026-03-03', 'A', 3, 2); R(d, '2026-03-04', 'A', 8, 3);
d.services.push({ id: 's', date: '2026-03-01', generator_id: 'A', service_type: 'Oil Change', hours_at_service: 5000, hours_before_reset: 30 });
x = Calc.build(d).health().find((q) => q.gen.id === 'A').items[0];
is('Meter replaced: uses the daily sum', x.method, 'sum'); near('Meter replaced: 20 + 0 + 5 + 30 extra', x.used, 55);

// A day with generator meters but no tank level is not lost
d = mk(); L(d, '2026-03-01', 10000); L(d, '2026-03-03', 8000);
R(d, '2026-03-01', 'A', 100, 1000); R(d, '2026-03-02', 'A', 110, 4400); R(d, '2026-03-03', 'A', 120, 7800);
x = Calc.build(d);
near('Gap day: kWh of both days counted', x.report('3_26').sites[0].kwh, 6800);
near('Gap day: efficiency 6800 / 2000', x.report('3_26').sites[0].eff, 3.4);
near('Gap day: 2 Mar gets half the diesel', x.rows.find((q) => q.date === '2026-03-02').fuel, 1000);
is('Gap day: listed in checks', x.checks('2026-03-10').some((q) => q.type === 'No tank level' && q.date === '2026-03-02'), true);

// kWh meter left empty: unknown, not "idle at 15 L/h"
d = mk(); L(d, '2026-03-01', 10000); L(d, '2026-03-02', 9000);
R(d, '2026-03-01', 'A', 100, 1000); R(d, '2026-03-01', 'B', 100, 1000); R(d, '2026-03-02', 'A', 110, null); R(d, '2026-03-02', 'B', 110, 4400);
x = Calc.build(d);
is('Empty kWh: no diesel share invented', x.rows.find((q) => q.date === '2026-03-02' && q.gen.id === 'A').fuel, null);
near('Empty kWh: the other generator is not penalised by 150 L', x.rows.find((q) => q.date === '2026-03-02' && q.gen.id === 'B').fuel, 1000);
is('Empty kWh: listed in checks', x.checks('2026-03-10').some((q) => q.type === 'Meter missing'), true);

// Forecast: weekly readings give litres per calendar day; an old reading is aged
d = mk(); L(d, '2026-03-01', 20000); L(d, '2026-03-08', 13000); L(d, '2026-03-15', 6000);
x = Calc.build(d).tankStatus('2026-03-15')[1];
near('Weekly readings: 1000 L per day, not 1750', x.perDay, 1000); near('Weekly readings: 6 days left', x.daysLeft, 6);
x = Calc.build(d).tankStatus('2026-03-19')[1];
near('Old reading: level aged by 4 days', x.level, 2000); near('Old reading: 2 days left', x.daysLeft, 2); is('Old reading: marked as stale', x.stale, true);
d.deliveries.push({ id: 'p', date: '2026-03-17', tank_id: 'T', liters: 5000, price_per_liter: 1 });
near('Delivery after the last reading is added to the estimate', Calc.build(d).tankStatus('2026-03-19')[1].level, 7000);

// Overlapping cycles are reported
d = mk(); d.cycles.push({ id: 'k2', tank_id: 'T', code: '4_26', start_date: '2026-03-20', end_date: null, status: 'Open' }); R(d, '2026-03-25', 'A', 1, 1);
is('Overlapping cycles: listed in checks', Calc.build(d).checks('2026-04-01').some((q) => q.type === 'Cycles overlap'), true);

// Unpriced delivery does not halve the price; no price at all gives no cost rather than $0
d = mk(); L(d, '2026-03-01', 1000); L(d, '2026-03-05', 9000); L(d, '2026-03-06', 8000);
d.deliveries.push({ id: 'p1', date: '2026-03-03', tank_id: 'T', liters: 5000, price_per_liter: 1 }, { id: 'p2', date: '2026-03-04', tank_id: 'T', liters: 5000, price_per_liter: null });
near('Unpriced delivery: average price stays 1.00', Calc.build(d).report('3_26').sites[0].price, 1);
d.deliveries[0].price_per_liter = null;
is('No price at all: cost is unknown, not 0', Calc.build(d).report('3_26').sites[0].cost, null);

// Truck arrives after that day's reading
d = mk(); L(d, '2026-03-01', 5000); L(d, '2026-03-02', 4500); L(d, '2026-03-03', 9000);
d.deliveries.push({ id: 'p', date: '2026-03-02', tank_id: 'T', liters: 5000, price_per_liter: 1 });
x = Calc.build(d);
near('Late truck: day of delivery 500 L, not 5500', x.tankDays.find((q) => q.date === '2026-03-02').consumed, 500);
near('Late truck: next day 500 L, not -4500', x.tankDays.find((q) => q.date === '2026-03-03').consumed, 500);
// Truck before the reading stays as it was
d = mk(); L(d, '2026-03-01', 5000); L(d, '2026-03-02', 9500); L(d, '2026-03-03', 9000);
d.deliveries.push({ id: 'p', date: '2026-03-02', tank_id: 'T', liters: 5000, price_per_liter: 1 });
near('Truck before the reading: 500 L', Calc.build(d).tankDays.find((q) => q.date === '2026-03-02').consumed, 500);
// Truck after the reading on the LATEST day: no next reading yet to settle it
d = mk(); L(d, '2026-03-01', 5000); L(d, '2026-03-02', 4800); L(d, '2026-03-03', 4600);
d.deliveries.push({ id: 'p', date: '2026-03-03', tank_id: 'T', liters: 500, price_per_liter: 1 });
x = Calc.build(d);
near('Late truck today: 200 L used, not 700', x.tankDays.find((q) => q.date === '2026-03-03').consumed, 200);
near('Late truck today: the 500 L wait for the next reading', x.tankDays.find((q) => q.date === '2026-03-03').pending, 500);
L(d, '2026-03-04', 4900);
x = Calc.build(d);
near('Late truck today, next day read: still 200 L', x.tankDays.find((q) => q.date === '2026-03-03').consumed, 200);
near('Late truck today, next day read: 200 L', x.tankDays.find((q) => q.date === '2026-03-04').consumed, 200);
// Truck before the reading on the latest day stays as it was
d = mk(); L(d, '2026-03-01', 5000); L(d, '2026-03-02', 4800); L(d, '2026-03-03', 5100);
d.deliveries.push({ id: 'p', date: '2026-03-03', tank_id: 'T', liters: 500, price_per_liter: 1 });
near('Truck before the reading today: 200 L', Calc.build(d).tankDays.find((q) => q.date === '2026-03-03').consumed, 200);
// Truck after the reading on a PAST day, when the next day burns more than the delivery:
// both readings are possible, the usual consumption decides
d = mk(); L(d, '2026-03-01', 9000); L(d, '2026-03-02', 8200); L(d, '2026-03-03', 7400); L(d, '2026-03-04', 7100); L(d, '2026-03-05', 6300);
d.deliveries.push({ id: 'p', date: '2026-03-03', tank_id: 'T', liters: 500, price_per_liter: 1 });
x = Calc.build(d);
near('Late truck, past day: 800 L used, not 1300', x.tankDays.find((q) => q.date === '2026-03-03').consumed, 800);
near('Late truck, past day: next day 800 L, not 300', x.tankDays.find((q) => q.date === '2026-03-04').consumed, 800);
near('Late truck, past day: stock unchanged', x.stock()[0].calculated, 6300);
// Same delivery before the reading: nothing moves
d = mk(); L(d, '2026-03-01', 9000); L(d, '2026-03-02', 8200); L(d, '2026-03-03', 7900); L(d, '2026-03-04', 7100); L(d, '2026-03-05', 6300);
d.deliveries.push({ id: 'p', date: '2026-03-03', tank_id: 'T', liters: 500, price_per_liter: 1 });
x = Calc.build(d);
near('Truck before the reading, past day: 800 L', x.tankDays.find((q) => q.date === '2026-03-03').consumed, 800);
near('Truck before the reading, past day: next day 800 L', x.tankDays.find((q) => q.date === '2026-03-04').consumed, 800);
// Two late trucks in a row, the second after a day off (Mrah Ghanem, 19 and 21 Dec 2026)
d = mk(); L(d, '2026-03-12', 4588); L(d, '2026-03-13', 3614); L(d, '2026-03-14', 2640); L(d, '2026-03-16', 2299); L(d, '2026-03-17', 4881); L(d, '2026-03-18', 3947);
d.deliveries.push({ id: 'p', date: '2026-03-14', tank_id: 'T', liters: 1500, price_per_liter: 1 }, { id: 'q', date: '2026-03-16', tank_id: 'T', liters: 3610, price_per_liter: 1 });
x = Calc.build(d);
near('Two late trucks: first day 974 L, not 2474', x.tankDays.find((q) => q.date === '2026-03-14').consumed, 974);
near('Two late trucks: two days after 1841 L, not 341', x.tankDays.find((q) => q.date === '2026-03-16').consumed, 1841);
near('Two late trucks: then 1028 L', x.tankDays.find((q) => q.date === '2026-03-17').consumed, 1028);

// A generator not read one day: its next kWh reading holds two days and is spread over them
d = mk(); ['01', '02', '03', '04', '05'].forEach((dd, i) => { L(d, '2026-03-' + dd, 10000 - 1000 * i); R(d, '2026-03-' + dd, 'A', 10 * i, 2000 * i); if (dd !== '03') R(d, '2026-03-' + dd, 'B', 10 * i, 1500 * i); });
x = Calc.build(d);
const rowOf = (g, date) => x.rows.find((r) => r.gen.id === g && r.date === date);
near('Skipped day: the generator that was read gets its share only, not the whole tank', rowOf('A', '2026-03-03').fuel, 571.43, 0.01);
near('Skipped day: its kWh/L stays 3.5, not 2.0', rowOf('A', '2026-03-03').eff, 3.5);
near('Skipped day: next reading takes the diesel of both days', rowOf('B', '2026-03-04').fuel, 857.14, 0.01);
near('Skipped day: next reading 3.5 kWh/L, not 5.0', rowOf('B', '2026-03-04').eff, 3.5);
near('Skipped day: the other generator the day after, 3.5 too', rowOf('A', '2026-03-04').eff, 3.5);
near('Skipped day: kWh of the tank day include the spread part', x.tankDays.find((q) => q.date === '2026-03-03').kwh, 3500);
near('Skipped day: all the diesel is shared', x.rows.reduce((t, r) => t + (r.fuel || 0), 0), 4000);
// The only generator of the tank not read one day: that day's diesel is no longer left to nobody
d = mk(); ['01', '02', '03', '04', '05'].forEach((dd, i) => { L(d, '2026-03-' + dd, 10000 - 1000 * i); if (dd !== '03') R(d, '2026-03-' + dd, 'A', 10 * i, 3500 * i); });
x = Calc.build(d);
near('Skipped day, one generator: 2000 L for the two days', x.rows.find((r) => r.date === '2026-03-04').fuel, 2000);
near('Skipped day, one generator: 3.5 kWh/L, not 7.0', x.rows.find((r) => r.date === '2026-03-04').eff, 3.5);
near('Skipped day, one generator: the day without reading shows its kWh', x.tankDays.find((q) => q.date === '2026-03-03').kwh, 3500);

// Delivery already inside the first level of the first cycle is not counted twice
d = mk(); L(d, '2026-03-01', 7500); L(d, '2026-03-02', 7000);
d.deliveries.push({ id: 'p', date: '2026-03-01', tank_id: 'T', liters: 5000, price_per_liter: 1 });
near('First-day delivery: calculated stock = last level', Calc.build(d).stock()[0].calculated, 7000);

// Moving a generator to another tank keeps its history where it happened
d = mk(); L(d, '2026-03-01', 10000); L(d, '2026-03-02', 9000);
R(d, '2026-03-01', 'A', 100, 1000, { tank_id: 'T' }); R(d, '2026-03-02', 'A', 110, 4400, { tank_id: 'T' });
d.entities.find((e) => e.id === 'A').linked_tank_id = 'T9';
near('Moved generator: old site keeps its kWh', Calc.build(d).report('3_26').sites[0].kwh, 3400);

// ---- Meter mistakes found in the real sheet ---------------------------------
console.log('-- Meter mistakes');
const kw = (d, id) => Calc.build(d).rows.filter((q) => q.gen.id === id).reduce((t, q) => t + q.workK, 0);
// One extra digit typed, corrected the next day: the bad value is skipped
d = mk(); R(d, '2026-03-01', 'A', 100, 2600000); R(d, '2026-03-02', 'A', 110, 26058203); R(d, '2026-03-03', 'A', 120, 2606000); R(d, '2026-03-04', 'A', 130, 2609000);
near('Extra digit: total kWh is the real 9000', kw(d, 'A'), 9000);
is('Extra digit: listed in checks', Calc.build(d).checks('2026-03-10').some((q) => q.type === 'Impossible jump' && q.date === '2026-03-02'), true);
// 0 typed instead of the meter value
d = mk(); R(d, '2026-03-01', 'A', 100, 1582000); R(d, '2026-03-02', 'A', 110, 0); R(d, '2026-03-03', 'A', 120, 1588000);
near('Zero typed: total kWh is the real 6000', kw(d, 'A'), 6000);
// The meter itself jumps and stays there: the jump is not counted, the following days are
d = mk(); R(d, '2026-03-01', 'A', 100, 1609000); R(d, '2026-03-02', 'A', 110, 1699000); R(d, '2026-03-03', 'A', 120, 1702000);
near('Meter jumped for good: only the 3000 after it counts', kw(d, 'A'), 3000);
// Meter replaced: counting restarts from the new meter
d = mk(); R(d, '2026-03-01', 'A', 9634, 1601000); R(d, '2026-03-02', 'A', 649, 10); R(d, '2026-03-03', 'A', 659, 3010);
x = Calc.build(d);
near('Replaced meter: kWh restart from the new meter', kw(d, 'A'), 3000);
is('Replaced meter: recognised', x.rows.find((q) => q.date === '2026-03-03').resetH, true);
near('Replaced meter: hours counted after it', x.rows.find((q) => q.date === '2026-03-03').workH, 10);
// A Sunday without reading is not a mistake
d = mk(); R(d, '2026-03-01', 'A', 100, 1000); R(d, '2026-03-03', 'A', 140, 14000);
near('Two-day gap: 13000 kWh accepted', kw(d, 'A'), 13000);

// ---- kWh estimated from hours when the kWh meter cannot be trusted ----------
console.log('-- Estimated kWh');
d = mk(); L(d, '2026-03-01', 20000);
for (let i = 1; i <= 8; i++) { R(d, `2026-03-0${i}`, 'A', 100 + i * 10, 1000 + i * 2000); R(d, `2026-03-0${i}`, 'B', 100 + i * 10, 1000 + i * 2000); } // both run 10 h a day at 200 kW
R(d, '2026-03-09', 'A', 190, 19000); R(d, '2026-03-09', 'B', 190, 500000);   // B's meter jumps for good
R(d, '2026-03-10', 'A', 200, 21000); R(d, '2026-03-10', 'B', 200, 502000);
L(d, '2026-03-08', 13000); L(d, '2026-03-09', 12000); L(d, '2026-03-10', 11000);
x = Calc.build(d);
let rb = x.rows.find((q) => q.date === '2026-03-09' && q.gen.id === 'B');
is('Jump for good: that day is estimated', rb.kEstimated, true);
near('Jump for good: 10 h at its usual 200 kW', rb.workK, 2000);
near('Jump for good: diesel shared fairly (half each)', rb.fuel, 500);
near('Jump for good: the other generator is not overcharged', x.rows.find((q) => q.date === '2026-03-09' && q.gen.id === 'A').eff, 4);
near('Jump for good: report says how much is estimated', x.report('3_26').tot.kwhEstimated, 2000);
// A typing mistake corrected the next day is NOT estimated: the next reading already holds that energy
d = mk(); for (let i = 1; i <= 8; i++) R(d, `2026-03-0${i}`, 'A', 100 + i * 10, 1000 + i * 2000);
R(d, '2026-03-09', 'A', 190, 190000); R(d, '2026-03-10', 'A', 200, 21000);
x = Calc.build(d);
is('Typing mistake: not estimated', !!x.rows.find((q) => q.date === '2026-03-09').kEstimated, false);
near('Typing mistake: total stays the real 18000 (3000 to 21000)', kw(d, 'A'), 18000);

// ---- kWh meter marked as broken from a day until its repair -------------------
console.log('-- Broken kWh meter');
const brokenDb = (fault) => {
  const q = mk();
  for (let i = 1; i <= 5; i++) R(q, `2026-03-0${i}`, 'A', 100 + i * 10, 1000 + i * 2000); // 10 h a day at 200 kW
  R(q, '2026-03-06', 'A', 160, 900000); R(q, '2026-03-07', 'A', 170, 12); R(q, '2026-03-08', 'A', 170, 4000000); // nonsense on the display; it did not run on the 8th
  R(q, '2026-03-09', 'A', 190, 50); R(q, '2026-03-10', 'A', 200, 2050); // repaired on the 9th: a new meter
  q.meter_faults = fault ? [{ id: 'f1', generator_id: 'A', start_date: '2026-03-06', ...fault }] : [];
  return q;
};
d = brokenDb({ repaired_on: '2026-03-09' }); x = Calc.build(d);
const day = (n) => x.rows.find((q) => q.date === `2026-03-${n}` && q.gen.id === 'A');
near('Broken meter: first broken day is 10 h at its usual 200 kW', day('06').workK, 2000);
is('Broken meter: marked as estimated', day('06').kEstimated, true);
near('Broken meter: a day it did not run counts no energy', day('08').workK, 0);
is('Broken meter: and that day is not a missing meter', day('08').kUnknown, false);
near('Broken meter: the repair day is estimated too (20 h since the last hours)', day('09').workK, 4000);
near('Broken meter: the day after the repair is measured again', day('10').workK, 2000);
is('Broken meter: and is not estimated', !!day('10').kEstimated, false);
near('Broken meter: total = 8000 before + 8000 estimated + 2000 after', kw(d, 'A'), 18000);
is('Broken meter: no line left to fix in Checks', x.checks('2026-03-10').filter((q) => /jump|went down|restarted|missing|broken/i.test(q.type)).length, 0);
is('Broken meter: without the period the same days are to fix', Calc.build(brokenDb(null)).checks('2026-03-10').some((q) => q.sev === 'bad' && q.date === '2026-03-06'), true);
d = brokenDb({ repaired_on: null, usual_kw: 200 }); x = Calc.build(d); // only 4 good days are left: the figure is given
near('Still broken: every day since is estimated', kw(d, 'A'), 8000 + 2000 + 2000 + 0 + 4000 + 2000);
is('Still broken: the last day is estimated', x.rows.find((q) => q.date === '2026-03-10').kEstimated, true);
d = brokenDb({ repaired_on: '2026-03-09', usual_kw: 150 });
near('Broken meter: its own usual kW is used when given', Calc.build(d).rows.find((q) => q.date === '2026-03-06').workK, 1500);
d = brokenDb({ repaired_on: null }); d.generator_readings = d.generator_readings.filter((r) => r.date >= '2026-03-04'); x = Calc.build(d);
is('Broken meter: too little history to estimate is said in Checks', x.checks('2026-03-10').some((q) => q.type === 'Meter broken' && q.date === '2026-03-06'), true);
d.meter_faults[0].usual_kw = 200;
is('Broken meter: a usual kW typed by hand settles it', Calc.build(d).checks('2026-03-10').some((q) => q.type === 'Meter broken'), false);

// With the diesel of the day known, a broken meter is estimated from it: 3.5 kWh per litre for the site
const dieselDb = (ids) => {
  const q = mk(); L(q, '2026-03-01', 20000);
  for (let i = 1; i <= 3; i++) { R(q, `2026-03-0${i}`, 'A', 100 + i * 10, 1000 + i * 2000); R(q, `2026-03-0${i}`, 'B', 100 + i * 5, 1000 + i * 1000); }
  R(q, '2026-03-04', 'A', 150, 777); R(q, '2026-03-04', 'B', 120, 5000); L(q, '2026-03-02', 19000); L(q, '2026-03-03', 18000); L(q, '2026-03-04', 17000); // A ran 20 h, B 5 h; 1000 L burned
  q.meter_faults = ids.map((g) => ({ id: 'f' + g, generator_id: g, start_date: '2026-03-04' }));
  return q;
};
const on4 = (q, g) => Calc.build(q).rows.find((r) => r.date === '2026-03-04' && r.gen.id === g);
d = dieselDb(['A', 'B']);
near('All meters broken: the site makes 3500 kWh with 1000 L', on4(d, 'A').workK + on4(d, 'B').workK, 3500);
near('All meters broken: shared by hours (20 h of 25)', on4(d, 'A').workK, 2800);
near('All meters broken: diesel shared the same way', on4(d, 'A').fuel, 800);
is('All meters broken: marked as estimated', on4(d, 'B').kEstimated, true);
d = dieselDb(['A']);
near('One meter broken: the working one keeps its 1000 kWh', on4(d, 'B').workK, 1000);
near('One meter broken: it gets the rest of the 3500', on4(d, 'A').workK, 2500);
is('One meter broken: nothing to fix in Checks', Calc.build(d).checks('2026-03-05').filter((q) => q.sev === 'bad').length, 0);
d = dieselDb(['A']); d.generator_readings.find((r) => r.id === 'r2026-03-04B').kwh_reading = 9000; // the working meter alone is above 3.5 kWh per litre
near('One meter broken: never a negative estimate', on4(d, 'A').workK, 0);

// Notifications: a service close or late, a tank under 1,000 L. Nothing for a service never entered.
{
  const g = { id: 'G', name: 'Gen', category: 'generator', linked_tank_id: 'T', oil_interval_h: 300, marwaha_interval_h: 5000, sebabet_interval_h: 1000, active: true };
  const base = (hours, level, services) => ({
    entities: [{ id: 'T', name: 'Tank', category: 'tank', capacity_l: 10000 }, g], cycles: [{ id: 'c', tank_id: 'T', code: '5_26', start_date: '2026-05-01', end_date: null }],
    tank_readings: [{ id: 'l1', date: '2026-05-01', tank_id: 'T', diesel_level: 5000 }, { id: 'l2', date: '2026-05-02', tank_id: 'T', diesel_level: level }],
    generator_readings: [{ id: 'r1', date: '2026-05-01', generator_id: 'G', hours_reading: 1000, kwh_reading: 0 }, { id: 'r2', date: '2026-05-02', generator_id: 'G', hours_reading: hours, kwh_reading: 100 }],
    deliveries: [], services, flags: [], days_off: [],
  });
  const oil = (at) => ({ id: 's' + at, date: '2026-05-01', generator_id: 'G', service_type: 'Oil Change', hours_at_service: at });
  const keys = (d) => Calc.build(d).alerts('2026-05-02').map((a) => a.key).join(',');
  is('Alerts: nothing in the service log, tank full: silent', keys(base(1020, 4800, [])), '');
  is('Alerts: oil 100 h away: silent', keys(base(1020, 4800, [oil(820)])), '');
  is('Alerts: oil 20 h away', keys(base(1020, 4800, [oil(740)])), 'service|G|oil|soon');
  is('Alerts: oil 10 h late', keys(base(1020, 4800, [oil(710)])), 'service|G|oil|overdue');
  is('Alerts: tank under 1,000 L', keys(base(1020, 900, [])), 'tank|T|low');
  is('Alerts: tank at 1,000 L: silent', keys(base(1020, 1000, [])), '');
  const a = Calc.build(base(1020, 900, [oil(740)])).alerts('2026-05-02');
  is('Alerts: oil wording', a[0].title + ' / ' + a[0].body, 'Oil Change due / Gen: 20 h of running left (about 14 days).');
  is('Alerts: tank wording', a[1].title + ' / ' + a[1].body, 'Diesel low / Tank: 900 L left, under 1,000 L.');
}
console.log(`\n${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
