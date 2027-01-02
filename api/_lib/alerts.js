// Notifications on a phone: a service that is close or late, a tank that is nearly empty.
// What is worth saying is decided by Calc.alerts() (js/calc.js), the same code as the site.
// This file reads the data, remembers what was already said, and sends.
//
// Set up once (Vercel > the project > Settings > Environment Variables):
//   SUPABASE_SECRET_KEY            the database's SECRET key (Supabase > Project Settings > API keys);
//                                  the device check uses it too (device.js)
//   CRON_SECRET                    any long random text: Vercel sends it with each scheduled call
//   NEXT_PUBLIC_VAPID_PUBLIC_KEY   the same two keys as the portal and Station Mezout: a phone
//   VAPID_PRIVATE_KEY              registered in the portal only listens to that pair
//   VAPID_SUBJECT                  optional: "mailto:someone@example.com"
// Without them nothing is sent and nothing fails.

const fs = require('fs'), path = require('path');

const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://wjjqcvhxvtapneayeihq.supabase.co').replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || 'https://generators.station-aoun.com').replace(/\/+$/, '');
const TABLES = ['entities', 'cycles', 'tank_readings', 'generator_readings', 'deliveries', 'services', 'days_off'];
const PAGE = 1000;

function loadCalc() {
  const window = {};
  new Function('window', fs.readFileSync(path.join(__dirname, '../../js/calc.js'), 'utf8'))(window);
  return window.Calc;
}

// Today's date where the generators are.
const today = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut' }).format(now);

function database(key, fetcher = fetch) {
  const call = async (method, query, body, prefer) => {
    const r = await fetcher(`${SUPABASE_URL}/rest/v1/${query}`, {
      method,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(`${method} ${query.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return method === 'GET' ? r.json() : null;
  };
  return {
    // Every row of a table, a page at a time (the database gives 1,000 rows at most per call).
    async all(table, order, filter = '') {
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const page = await call('GET', `${table}?select=*${filter}&order=${order}&limit=${PAGE}&offset=${from}`);
        rows.push(...page);
        if (page.length < PAGE) return rows;
      }
    },
    add: (table, row) => call('POST', table, row, 'resolution=ignore-duplicates,return=minimal'),
    remove: (table, column, value) => call('DELETE', `${table}?${column}=eq.${encodeURIComponent(value)}`),
  };
}

// What to do with today's alerts, given what was already said.
//   send:   new since the last look
//   forget: said before and over now (service done, tank filled): can be said again next time
function plan(active, sentKeys) {
  const now = new Set(active.map((a) => a.key)), before = new Set(sentKeys);
  return { send: active.filter((a) => !before.has(a.key)), forget: sentKeys.filter((k) => !now.has(k)) };
}

// The sender of phone notifications, or null when its two keys are not set.
function sender(deps = {}) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY, privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  const webpush = deps.webpush || require('web-push');
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:station@example.com', publicKey, privateKey);
  return webpush;
}

// The phones of the people who have one of these roles today: a phone whose owner lost it gets nothing.
async function phonesOf(db, roles) {
  const [people, subs] = await Promise.all([db.all('profiles', 'email', `&role=in.(${roles})`), db.all('push_subscriptions', 'endpoint')]);
  const allowed = new Set(people.map((p) => p.email));
  return subs.filter((s) => allowed.has(s.email));
}

// Sends one notification to every phone; answers how many got it. A phone that removed the app
// or switched notifications off is added to `gone`, any other failure to `errors`.
async function push(webpush, phones, a, gone, errors) {
  const note = JSON.stringify({ title: a.title, body: a.body, url: `${SITE_URL}/#${a.page}` });
  const reached = await Promise.all(phones.filter((s) => !gone.has(s.endpoint)).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, note, { TTL: 12 * 60 * 60 });
      return true;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) gone.add(s.endpoint);
      else errors.push(e && e.message ? e.message : String(e));
      return false;
    }
  }));
  return reached.filter(Boolean).length;
}
const forgetPhones = async (db, gone) => { for (const endpoint of gone) await db.remove('push_subscriptions', 'endpoint', endpoint); };

// An alert a manager sends by hand (api/team-alert.js), to everyone's phones, employees included. Answers how many
// got it; null when notifications are not set up, or failed on every phone.
async function tell(alert, deps = {}) {
  const key = process.env.SUPABASE_SECRET_KEY, webpush = key && sender(deps);
  if (!webpush) return null;
  const db = database(key, deps.fetch), gone = new Set(), errors = [];
  const reached = await push(webpush, await phonesOf(db, 'employee,manager,monitor'), alert, gone, errors);
  if (errors.length) console.error('team alert:', [...new Set(errors)].join(' · '));
  await forgetPhones(db, gone);
  return !reached && errors.length ? null : reached;
}

/**
 * One look. `dry` says what it would do, without sending or saving anything.
 * `deps` is only for the tests: { fetch, webpush, now }.
 */
async function run({ dry = false, deps = {} } = {}) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return { ok: false, error: 'SUPABASE_SECRET_KEY is not set.' };
  const db = database(key, deps.fetch);

  const data = { flags: [], check_reviews: [] };
  await Promise.all(TABLES.map(async (t) => { data[t] = await db.all(t, 'id'); }));
  const active = loadCalc().build(data).alerts(today(deps.now));
  const sent = (await db.all('alerts_sent', 'key')).map((r) => r.key);
  const todo = plan(active, sent);
  const summary = { ok: true, active: active.length, new: todo.send.map((a) => `${a.title} - ${a.body}`), over: todo.forget.length };
  if (dry) return { ...summary, dry: true };

  for (const k of todo.forget) await db.remove('alerts_sent', 'key', k);
  if (!todo.send.length) return { ...summary, sent: 0 };

  const webpush = sender(deps);
  if (!webpush) return { ...summary, sent: 0, notifications: 'not set up' };
  const phones = await phonesOf(db, 'manager,monitor');
  // Nobody to tell yet: nothing is marked as said, so the first phone turned on hears about it.
  if (!phones.length) return { ...summary, sent: 0, phones: 0 };

  const gone = new Set(), errors = [];
  let sentCount = 0;
  for (const a of todo.send) {
    const reached = await push(webpush, phones, a, gone, errors);
    // Said to at least one phone: not said again. Otherwise it is tried again at the next look.
    if (reached) { await db.add('alerts_sent', { key: a.key }); sentCount++; }
  }
  await forgetPhones(db, gone);
  return { ...summary, ok: errors.length === 0, sent: sentCount, phones: phones.length - gone.size, ...(errors.length ? { error: [...new Set(errors)].join(' · ') } : {}) };
}

module.exports = { run, tell, plan, today };
