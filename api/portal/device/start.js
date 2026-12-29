const { enterDevice, answer } = require('../../_lib/device-route');
const { newNumber } = require('../../_lib/device');
const { body } = require('../../_lib/portal');

// A one-time number for the session of the person signed in: this app's part of the question the
// device will answer (see index.js and api/_lib/device.js). Good for two minutes, for one try.
module.exports = async (req, res) => {
  const who = await enterDevice(req, res, 'POST');
  if (!who) return;
  const { purpose } = body(req) || {};
  if (purpose !== 'setup' && purpose !== 'confirm') return res.status(400).json({ error: 'The request could not be read.' });
  await answer(res, async () => ({ number: await newNumber(who, purpose) }));
};
