// Checks the notification run (api/_lib/alerts.js) with a pretend database and pretend phones.
// Usage: node tests/alerts.test.js
process.env.SUPABASE_SECRET_KEY = 'test'; process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub'; process.env.VAPID_PRIVATE_KEY = 'priv';
const { run, tell, plan, today } = require('../api/_lib/alerts');
let failed = 0, n = 0;
const is = (name, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${JSON.stringify(got)}${ok ? '' : ' (expected ' + JSON.stringify(want) + ')'}`); };

const tables = (level, services) => ({
  entities: [{ id: 'T', name: 'Tank', category: 'tank' }, { id: 'G', name: 'Gen', category: 'generator', linked_tank_id: 'T', oil_interval_h: 300, marwaha_interval_h: 5000, sebabet_interval_h: 1000, active: true }],
  cycles: [{ id: 'c', tank_id: 'T', code: '5_26', start_date: '2026-05-01', end_date: null }],
  tank_readings: [{ id: 'l1', date: '2026-05-01', tank_id: 'T', diesel_level: 5000 }, { id: 'l2', date: '2026-05-02', tank_id: 'T', diesel_level: level }],
  generator_readings: [{ id: 'r1', date: '2026-05-01', generator_id: 'G', hours_reading: 1000, kwh_reading: 0 }, { id: 'r2', date: '2026-05-02', generator_id: 'G', hours_reading: 1020, kwh_reading: 100 }],
  deliveries: [], services, days_off: [],
  profiles: [{ email: 'boss@x.com', role: 'manager' }, { email: 'mon@x.com', role: 'monitor' }, { email: 'emp@x.com', role: 'employee' }],
  push_subscriptions: [{ endpoint: 'https://p/boss', email: 'boss@x.com', p256dh: 'k', auth: 'a' }, { endpoint: 'https://p/emp', email: 'emp@x.com', p256dh: 'k', auth: 'a' }, { endpoint: 'https://p/old', email: 'mon@x.com', p256dh: 'k', auth: 'a' }],
  alerts_sent: [],
});
// A pretend database that answers the few calls the run makes.
const fake = (t) => async (url, o) => {
  const u = new URL(url), name = u.pathname.split('/').pop(), q = u.searchParams;
  if (o.method === 'GET') {
    let rows = t[name]; if (q.get('role')) rows = rows.filter((r) => q.get('role').slice(4, -1).split(',').includes(r.role));
    return { ok: true, json: async () => rows.slice(+q.get('offset'), +q.get('offset') + +q.get('limit')) };
  }
  if (o.method === 'POST') t[name].push(JSON.parse(o.body));
  if (o.method === 'DELETE') { const [col, v] = [...q.entries()][0]; t[name] = t[name].filter((r) => 'eq.' + r[col] !== v); }
  return { ok: true, json: async () => null, text: async () => '' };
};
const phone = (log) => ({ setVapidDetails() {}, async sendNotification(sub, body) { if (sub.endpoint.endsWith('/old')) throw Object.assign(new Error('gone'), { statusCode: 410 }); log.push(sub.endpoint + ' ' + JSON.parse(body).title + ' ' + JSON.parse(body).url); } });
const oil = (at) => ({ id: 's' + at, date: '2026-05-01', generator_id: 'G', service_type: 'Oil Change', hours_at_service: at });
const now = new Date('2026-05-02T10:00:00Z');

(async () => {
  is('plan: new and over', plan([{ key: 'a' }, { key: 'b' }], ['b', 'c']), { send: [{ key: 'a' }], forget: ['c'] });
  is('today is the date in Lebanon', today(new Date('2026-05-02T22:30:00Z')), '2026-05-03');

  let t = tables(900, [oil(740)]), log = [];
  let out = await run({ dry: true, deps: { fetch: fake(t), webpush: phone(log), now } });
  is('dry run: says what it would send', out.new, ['Oil Change due - Gen: 20 h of running left (about 14 days).', 'Diesel low - Tank: 900 L left, under 1,000 L.']);
  is('dry run: sends and saves nothing', [log.length, t.alerts_sent.length], [0, 0]);

  out = await run({ deps: { fetch: fake(t), webpush: phone(log), now } });
  is('first look: the manager phone gets both, the employee phone nothing', log, ['https://p/boss Oil Change due https://generators.station-aoun.com/#health', 'https://p/boss Diesel low https://generators.station-aoun.com/#dashboard']);
  is('first look: both remembered', t.alerts_sent.map((r) => r.key), ['service|G|oil|soon', 'tank|T|low']);
  is('first look: the phone that is gone is forgotten', t.push_subscriptions.map((s) => s.endpoint), ['https://p/boss', 'https://p/emp']);
  is('first look: result', [out.ok, out.sent, out.phones], [true, 2, 1]);

  log = []; await run({ deps: { fetch: fake(t), webpush: phone(log), now } });
  is('second look, nothing changed: silent', log, []);

  // The tank is filled, and the oil is now late.
  t.tank_readings[1].diesel_level = 4000; t.services = [oil(710)];
  log = []; await run({ deps: { fetch: fake(t), webpush: phone(log), now } });
  is('oil now late: said once more, as late', log, ['https://p/boss Oil Change overdue https://generators.station-aoun.com/#health']);
  is('tank filled: forgotten, so it can be said again', t.alerts_sent.map((r) => r.key), ['service|G|oil|overdue']);

  // Nobody turned notifications on yet: nothing is marked as said.
  t = tables(900, []); t.push_subscriptions = []; log = [];
  out = await run({ deps: { fetch: fake(t), webpush: phone(log), now } });
  is('no phone yet: nothing marked as said', [out.sent, out.phones, t.alerts_sent.length], [0, 0, 0]);

  // An alert sent by hand: everyone's phones, employees included, nothing remembered as said.
  t = tables(4000, []); log = [];
  const hand = { title: 'Service overdue', body: 'Gen: 25 h overdue.', page: 'health' };
  is('sent by hand: how many phones got it', await tell(hand, { fetch: fake(t), webpush: phone(log) }), 2);
  is('sent by hand: the employee phone too', log, ['https://p/boss Service overdue https://generators.station-aoun.com/#health', 'https://p/emp Service overdue https://generators.station-aoun.com/#health']);
  is('sent by hand: the phone that is gone is forgotten', [t.push_subscriptions.map((s) => s.endpoint), t.alerts_sent.length], [['https://p/boss', 'https://p/emp'], 0]);

  // The route (api/team-alert.js): the database decides who may send.
  const route = require('../api/team-alert');
  const call = async (req, db) => {
    global.fetch = db; const out = {};
    await route({ method: 'POST', headers: { authorization: 'Bearer tok' }, body: { title: 'a', body: 'b' }, ...req }, { setHeader() {}, status(s) { out.status = s; return this; }, json(b) { out.body = b; } });
    return [out.status, out.body];
  };
  is('route: no session', await call({ headers: {} }), [401, { error: 'Not signed in.' }]);
  is('route: not a manager', await call({}, async () => ({ ok: false, status: 403, json: async () => ({ code: '42501', message: 'Only a manager can send an alert.' }) })), [403, { error: 'Only a manager can send an alert.' }]);
  is('route: saved, but the phones cannot be told', await call({}, async (url) => (url.includes('/rpc/') ? { ok: true, json: async () => ({ id: '1', title: 'a', body: 'b' }) } : { ok: false, status: 500, text: async () => 'down' })), [200, { ok: true, phones: null }]);

  console.log(`\n${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
