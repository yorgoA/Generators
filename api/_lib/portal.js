// The portal's "Users" page manages the accounts of every app from one place. It calls these
// routes from the manager's browser, with the manager's own session (the cookie shared on the
// company domain). Only pages of the portal may call them.
//
// These functions hold no secret key: they pass the manager's session on to the database, where the
// portal_account_* functions (supabase/schema.sql) check that the caller is a manager and do the work.
// Only the device check uses one (device.js), for its own tables.

const PORTAL_ORIGIN = (process.env.PORTAL_URL || 'https://station-aoun.com').replace(/\/+$/, '');
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://wjjqcvhxvtapneayeihq.supabase.co').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_iSMGS_XcMa4DxY1FHbwu8w_IrVYmz3r'; // public value

const ROLES = [
  { value: 'employee', label: 'Employee' },
  { value: 'monitor', label: 'Monitor (phone view only)' },
  { value: 'manager', label: 'Manager' },
];
const MIN_PASSWORD = 10;

function cors(req, res) {
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');
  const ok = req.headers.origin === PORTAL_ORIGIN;
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', PORTAL_ORIGIN);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  return ok;
}

// The session cookie as @supabase/ssr writes it: sb-<project>-auth-token, possibly cut in
// pieces (.0, .1, ...), holding "base64-" + the session as base64url JSON.
function accessToken(req) {
  const name = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
  const jar = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) jar[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  let raw = jar[name];
  if (raw == null) { raw = ''; for (let i = 0; jar[`${name}.${i}`] != null; i++) raw += jar[`${name}.${i}`]; }
  if (!raw) return null;
  try {
    const text = raw.startsWith('base64-') ? Buffer.from(raw.slice(7), 'base64url').toString('utf8') : raw;
    const session = JSON.parse(text);
    return typeof session.access_token === 'string' ? session.access_token : null;
  } catch (e) { return null; }
}

// Calls one database function as the person signed in. Returns { status, body }.
async function rpc(token, fn, args) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
  });
  const body = await r.json().catch(() => null);
  if (r.ok) return { status: 200, body };
  const denied = r.status === 401 || r.status === 403 || (body && body.code === '42501');
  return { status: denied ? 403 : 400, body: { error: (body && body.message) || 'The request was refused.' } };
}

// Common start of every route: answers the browser's preflight, refuses other sites and
// visitors without a session. Returns the session token, or null when it already answered.
function enter(req, res) {
  const fromPortal = cors(req, res);
  if (req.method === 'OPTIONS') { res.status(fromPortal ? 204 : 403).end(); return null; }
  if (!fromPortal) { res.status(403).json({ error: 'Not allowed from this site.' }); return null; }
  const token = accessToken(req);
  if (!token) { res.status(401).json({ error: 'Not signed in.' }); return null; }
  return token;
}

function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (e) { return null; }
}

module.exports = { ROLES, MIN_PASSWORD, PORTAL_ORIGIN, SUPABASE_URL, SUPABASE_KEY, enter, rpc, body };
