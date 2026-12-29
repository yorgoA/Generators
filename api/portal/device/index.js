const { enterDevice, answer } = require('../../_lib/device-route');
const { deviceState } = require('../../_lib/device');

// The device check: after the password, the person's own phone or computer answers once (Face
// ID, fingerprint, or the computer's PIN). The portal asks for it; this app checks the answer
// by itself. How it works: api/_lib/device.js.
//
//   GET            where the person signed in stands: { mode, required, passed, unblocked, keys, canSetUp }
//   POST start     a one-time number for this session: { purpose: "setup" | "confirm" } -> { number }
//   POST setup     sets up a device: { response, numbers, label }       (start.js, setup.js and
//   POST confirm   checks a device set up before: { response, numbers, key? }        confirm.js)
//
// Only from a page of the portal, with the person's own session. For anyone signed in: these
// doors are how a session passes, so they cannot ask for a session that passed.
module.exports = async (req, res) => {
  const who = await enterDevice(req, res, 'GET');
  if (who) await answer(res, () => deviceState(who));
};
