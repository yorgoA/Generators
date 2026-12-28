const { run } = require('../_lib/alerts');

// Looks for something to tell the managers and the monitors on their phones (api/_lib/alerts.js).
// Vercel calls this twice a day (vercel.json: 05:00 and 14:00 UTC, morning and late afternoon
// in Lebanon) with "Authorization: Bearer <CRON_SECRET>"; anything else is refused.
//   ?dry=1   says what it would send, without sending or saving anything
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const dry = new URL(req.url, 'http://x').searchParams.get('dry') === '1';
    const out = await run({ dry });
    res.status(out.ok || out.sent != null ? 200 : 500).json(out);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
