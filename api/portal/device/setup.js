const { enterDevice, answer, outcome } = require('../../_lib/device-route');
const { readNumbers, setUpDevice } = require('../../_lib/device');
const { body } = require('../../_lib/portal');

// Sets up a device for the person signed in (see index.js and api/_lib/device.js). Accepted for a
// first device, from a session that already passed, or after a manager's "Unblock"; refused
// otherwise, so a stolen password alone cannot add a device.
module.exports = async (req, res) => {
  const who = await enterDevice(req, res, 'POST');
  if (!who) return;
  const { response, numbers, label } = body(req) || {};
  const list = readNumbers(numbers);
  if (!list || typeof response !== 'object' || response === null) return res.status(400).json({ error: 'The request could not be read.' });
  await answer(res, async () => outcome(await setUpDevice(who, response, list, typeof label === 'string' ? label : '')));
};
