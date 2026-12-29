const { enterDevice, answer, outcome } = require('../../_lib/device-route');
const { confirmDevice, readKnownElsewhere, readNumbers } = require('../../_lib/device');
const { body } = require('../../_lib/portal');

// Checks the answer of a device the person signed in set up before; when it is right, their
// session has passed (see index.js and api/_lib/device.js). `key` comes along for a device set up
// in another app that this app does not know yet.
module.exports = async (req, res) => {
  const who = await enterDevice(req, res, 'POST');
  if (!who) return;
  const { response, numbers, key } = body(req) || {};
  const list = readNumbers(numbers);
  if (!list || typeof response !== 'object' || response === null) return res.status(400).json({ error: 'The request could not be read.' });
  await answer(res, async () => outcome(await confirmDevice(who, response, list, readKnownElsewhere(key))));
};
