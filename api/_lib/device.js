// One check by the person's own device, after the password (Face ID, fingerprint, or the
// computer's PIN). The portal asks for it once for all the apps; each app checks the device's
// answer by itself. This file is this app's side of it; the routes are in api/portal/device, the
// tables and the refusal are in supabase/schema.sql ("The device check"). The fuel station and
// Electricity have the same file (device-check.ts): a change to how the answers are checked goes
// in all of them, and in the portal (src/lib/sso.ts there).
//
// How one answer serves every app without the apps talking to each other:
//   1. the portal asks each app for a one-time number (newNumber), for the session it has there;
//   2. it mixes the numbers into ONE question (questionOf) and the device signs it once;
//   3. it sends the signed answer and the list of numbers to each app. Each app works the
//      question out again from the list, checks that its own number is in it (takeNumber: for
//      this session, not used before, not older than two minutes), and checks the signature
//      against the key it keeps for that person.
// A session that passed is written in portal_device_sessions; when the switch is on "required",
// app_role() in the database gives no role to the others, so they read and write nothing.
//
// A device set up before this app had the check (or before the person had an account here) is
// taken on at its first answer: the portal passes along the public half of its key, which
// another app gave it, and the answer proves the device holds the other half. That is accepted
// exactly when a new device would be (see canSetUp), so it opens nothing more than a set-up does.
//
// The check itself is the web standard behind Face ID sign-in (WebAuthn), done by a library.
// The tables are closed to every browser: this file uses the database's SECRET key
// (SUPABASE_SECRET_KEY, the one the notifications already use).

const { createHash, randomBytes } = require('crypto');
const { PORTAL_ORIGIN, SUPABASE_URL, SUPABASE_KEY } = require('./portal');

// The site the devices are set up for: the portal's own name, so one set-up serves every app.
const PORTAL_HOST = new URL(PORTAL_ORIGIN).hostname;
const NUMBER_LASTS_MS = 2 * 60000;
const MOST_DEVICES = 8;
const NUMBER = /^[A-Za-z0-9_-]{40,100}$/;

// A reason written for the person (the routes show it); any other error stays inside.
class Problem extends Error {}

// One call to the database with the secret key. `what` is said to the person when it fails.
async function table(method, query, what, body, prefer) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Problem(what);
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${query}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: prefer || 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Problem(what);
  return r.status === 204 ? [] : r.json().catch(() => []);
}
const is = (v) => `eq.${encodeURIComponent(v)}`;
const now = () => encodeURIComponent(new Date().toISOString());

/**
 * The person making the request and the session they make it with; null when nobody is signed in.
 * Supabase itself says whether the token is good; the session's id is then read from that token.
 *
 * It does not ask whether the session passed the check: these routes are how it passes. Nor
 * whether the person is on this app's list: second_step_missing() wants the check from every
 * sign-in, so every sign-in must be able to pass it. What the person may then do here is for the
 * database to say.
 */
async function caller(token) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const user = await r.json().catch(() => null);
  let claims;
  try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!user || !user.id || claims.sub !== user.id || typeof claims.session_id !== 'string' || !claims.session_id) return null;
  return { userId: user.id, sessionId: claims.session_id };
}

/**
 * Where the person stands:
 *   mode       the switch: "off", "invite" (people are offered to set up) or "required"
 *   required   this account must pass when the switch is on "required": everyone here
 *   passed     this session passed the check
 *   unblocked  a manager unblocked this person: the password alone is enough for now
 *   keys       the devices set up for this person; publicKey is the public half of the device's key
 *   canSetUp   a new device would be accepted from this session now
 */
async function deviceState(who) {
  const what = 'The device check could not be read.';
  const [mode, keys, session, pass] = await Promise.all([
    deviceMode(),
    table('GET', `portal_device_keys?select=credential_id,transports,public_key&user_id=${is(who.userId)}&order=created_at`, what),
    table('GET', `portal_device_sessions?select=session_id&session_id=${is(who.sessionId)}&user_id=${is(who.userId)}`, what),
    table('GET', `portal_device_passes?select=valid_until&user_id=${is(who.userId)}&valid_until=gt.${now()}`, what),
  ]);
  const passed = session.length > 0, unblocked = pass.length > 0;
  return {
    mode, required: true, passed, unblocked,
    keys: keys.map((k) => ({ id: k.credential_id, transports: k.transports || [], publicKey: k.public_key })),
    // The first device, a device added from a session that passed, or after a manager's "Unblock".
    canSetUp: keys.length < MOST_DEVICES && (keys.length === 0 || passed || unblocked),
  };
}

/** The switch. */
async function deviceMode() {
  const rows = await table('GET', 'portal_device_switch?select=mode', 'The device check could not be read.');
  return rows.length ? rows[0].mode : 'off';
}

/** A one-time number for this session: the app's part of the question the device will answer. */
async function newNumber(who, purpose) {
  const what = 'The device check could not start.';
  // One number at a time per session and purpose; and the expired ones of anyone go while here.
  await table('DELETE', `portal_device_nonces?expires_at=lt.${now()}`, what);
  await table('DELETE', `portal_device_nonces?session_id=${is(who.sessionId)}&purpose=${is(purpose)}`, what);
  const nonce = randomBytes(32).toString('base64url');
  await table('POST', 'portal_device_nonces', what, {
    nonce, user_id: who.userId, session_id: who.sessionId, purpose, expires_at: new Date(Date.now() + NUMBER_LASTS_MS).toISOString(),
  });
  return nonce;
}

/** What the portal sends with an answer: the one-time numbers of every app, this app's included. Null = not that. */
function readNumbers(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null;
  if (!value.every((part) => typeof part === 'string' && NUMBER.test(part))) return null;
  return new Set(value).size === value.length ? value : null;
}

/** The single question the device answers: every app's number, in a fixed order, hashed. */
const questionOf = (numbers) => createHash('sha256').update([...numbers].sort().join('.')).digest('base64url');

/** Takes this session's number out of the list, once. False when none of them is ours and still good. */
async function takeNumber(who, purpose, numbers) {
  const taken = await table('DELETE', `portal_device_nonces?nonce=in.(${numbers.join(',')})&user_id=${is(who.userId)}&session_id=${is(who.sessionId)}&purpose=${is(purpose)}&expires_at=gt.${now()}&select=nonce`, 'The device check could not be read.');
  return taken.length === 1;
}

const markPassed = (who) => table('POST', 'portal_device_sessions?on_conflict=session_id', 'The device check could not be saved.',
  { session_id: who.sessionId, user_id: who.userId, confirmed_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');

const TOO_SLOW = 'That took too long. Try again.';
const NOT_ACCEPTED = "The device's answer was not accepted. Try again.";
const ANOTHER = 'This device is set up for another account.';
const NOT_SAVED = 'The device could not be saved.';

/** Sets up a device for the caller. Returns null when it worked, otherwise the reason. */
async function setUpDevice(who, response, numbers, label) {
  const { verifyRegistrationResponse } = require('@simplewebauthn/server');
  const state = await deviceState(who);
  if (!state.canSetUp) {
    return state.keys.length >= MOST_DEVICES
      ? 'This account has too many devices. Ask the owner to reset them.'
      : 'This account already has a device. Confirm with it, or ask the owner to unblock you.';
  }
  if (!(await takeNumber(who, 'setup', numbers))) return TOO_SLOW;

  let credential;
  try {
    const checked = await verifyRegistrationResponse({
      response, expectedChallenge: questionOf(numbers), expectedOrigin: PORTAL_ORIGIN, expectedRPID: PORTAL_HOST, requireUserVerification: true,
    });
    if (!checked.verified) return NOT_ACCEPTED;
    credential = checked.registrationInfo.credential;
  } catch (e) { return NOT_ACCEPTED; }

  const [taken] = await table('GET', `portal_device_keys?select=user_id&credential_id=${is(credential.id)}`, NOT_SAVED);
  if (taken && taken.user_id !== who.userId) return ANOTHER;
  if (!taken) {
    await table('POST', 'portal_device_keys', NOT_SAVED, {
      user_id: who.userId, credential_id: credential.id, public_key: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter, transports: credential.transports || [], label: label.slice(0, 60),
    });
  }
  await markPassed(who);
  return null;
}

/** What the portal passes along about a device this app does not know yet (see the top of the file). */
function readKnownElsewhere(value) {
  if (typeof value !== 'object' || value === null) return null;
  const { publicKey, transports } = value;
  if (typeof publicKey !== 'string' || !/^[A-Za-z0-9_-]{40,2000}$/.test(publicKey)) return null;
  return { publicKey, transports: (Array.isArray(transports) ? transports : []).filter((t) => typeof t === 'string' && /^[a-z-]{1,20}$/.test(t)).slice(0, 8) };
}

/**
 * Checks the answer of a device: one the caller set up here before, or one set up in another app
 * that this app takes on now (`elsewhere`). Returns null when it passed, otherwise the reason.
 */
async function confirmDevice(who, response, numbers, elsewhere) {
  const { verifyAuthenticationResponse } = require('@simplewebauthn/server');
  const credentialId = typeof response.id === 'string' ? response.id : '';
  const [stored] = await table('GET', `portal_device_keys?select=id,user_id,public_key,counter,transports&credential_id=${is(credentialId)}`, 'The device check could not be read.');
  if (stored && stored.user_id !== who.userId) return ANOTHER;
  if (!stored) {
    if (!elsewhere) return 'This device is not set up for this account.';
    // A device new to this app: only when a set-up would be accepted from this session.
    if (!(await deviceState(who)).canSetUp) return 'This device is not set up for this account. Use one that is, or ask the owner to unblock you.';
  }
  if (!(await takeNumber(who, 'confirm', numbers))) return TOO_SLOW;

  const publicKey = stored ? stored.public_key : elsewhere.publicKey;
  const transports = stored ? stored.transports || [] : elsewhere.transports;
  let counter;
  try {
    const checked = await verifyAuthenticationResponse({
      response, expectedChallenge: questionOf(numbers), expectedOrigin: PORTAL_ORIGIN, expectedRPID: PORTAL_HOST, requireUserVerification: true,
      credential: { id: credentialId, publicKey: new Uint8Array(Buffer.from(publicKey, 'base64url')), counter: stored ? Number(stored.counter) : 0, transports },
    });
    if (!checked.verified) return NOT_ACCEPTED;
    counter = checked.authenticationInfo.newCounter;
  } catch (e) { return NOT_ACCEPTED; }

  const at = new Date().toISOString();
  if (stored) await table('PATCH', `portal_device_keys?id=${is(stored.id)}`, NOT_SAVED, { counter, last_used_at: at });
  else await table('POST', 'portal_device_keys', NOT_SAVED, { user_id: who.userId, credential_id: credentialId, public_key: publicKey, counter, transports, label: '', last_used_at: at });
  await markPassed(who);
  return null;
}

// ---- For the portal's Users page (manager only: the routes check) ---------------------------

/** Per account id: how many devices are set up, and until when the person is unblocked (or null). */
async function devicesByAccount() {
  const what = 'The devices could not be read.';
  const [keys, passes] = await Promise.all([
    table('GET', 'portal_device_keys?select=user_id', what),
    table('GET', `portal_device_passes?select=user_id,valid_until&valid_until=gt.${now()}`, what),
  ]);
  return (id) => ({
    devices: keys.filter((k) => k.user_id === id).length,
    unblockedUntil: (passes.find((p) => p.user_id === id) || { valid_until: null }).valid_until,
  });
}

/** Midnight in Lebanon, at the end of the day `at` falls on. Lebanon moves its clocks at midnight: the last step reads the clock again there. */
function endOfDay(at = new Date()) {
  const clock = (t) => {
    const p = {};
    for (const { type, value } of new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Beirut', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(t)) p[type] = Number(value);
    return p;
  };
  const ahead = (t) => { const p = clock(t); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000; };
  const d = clock(at), wall = Date.UTC(d.year, d.month - 1, d.day + 1);
  return new Date(wall - ahead(wall - ahead(wall)));
}

/** "Unblock": until midnight the person gets in with the password alone, and may set up a device again. */
const unblockAccount = (userId, givenBy) => table('POST', 'portal_device_passes?on_conflict=user_id', 'The account was not unblocked.',
  { user_id: userId, valid_until: endOfDay().toISOString(), given_by: givenBy, given_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');

/**
 * "Reset": forgets the person's devices, and the sessions that passed with them (a lost or
 * stolen phone stops counting at once). Their next sign-in sets up a device again.
 */
const resetAccountDevices = (userId) => Promise.all(['portal_device_keys', 'portal_device_sessions', 'portal_device_passes']
  .map((t) => table('DELETE', `${t}?user_id=${is(userId)}`, 'The devices were not reset.')));

module.exports = { Problem, caller, deviceState, deviceMode, newNumber, readNumbers, questionOf, setUpDevice, confirmDevice, readKnownElsewhere, devicesByAccount, endOfDay, unblockAccount, resetAccountDevices };
