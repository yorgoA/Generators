// What the four routes of api/portal/device share.
const { enter } = require('./portal');
const { Problem, caller } = require('./device');

/** The person signed in (whether or not their session passed the check yet), or null when the refusal is already sent. */
async function enterDevice(req, res, method) {
  const token = enter(req, res);
  if (!token) return null;
  if (req.method !== method) { res.status(405).json({ error: 'Not supported.' }); return null; }
  let who = null;
  try { who = await caller(token); } catch (e) { res.status(500).json({ error: 'The device check could not be read.' }); return null; }
  if (!who) res.status(401).json({ error: 'Not signed in.' });
  return who;
}

/** Sends what `work` gives. `outcome` turns a reason (or null) into it. */
async function answer(res, work) {
  try {
    const out = await work();
    res.status(out.error ? 400 : 200).json(out);
  } catch (e) {
    if (!(e instanceof Problem)) console.error('device check:', e);
    res.status(500).json({ error: e instanceof Problem ? e.message : 'The device check failed. Try again.' });
  }
}
const outcome = (refused) => (refused ? { error: refused } : { ok: true });

module.exports = { enterDevice, answer, outcome };
