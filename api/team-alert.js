const { rpc, body } = require('./_lib/portal');
const { tell } = require('./_lib/alerts');

// "Send alert" on the Checks page: a manager tells the team that a service is overdue.
//   POST { title, body }, with the person's own session in "Authorization: Bearer <token>"
// The database checks that they are a manager and keeps the alert (send_team_alert in
// supabase/schema.sql): every open screen then shows it (js/team-alert.js). After that the phones
// registered in the portal get it. Answers { ok, phones }: how many phones got it, or null when
// the phones could not be told (the open screens still show the alert).
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Not supported.' });
  const token = (/^Bearer (\S+)$/.exec(req.headers.authorization || '') || [])[1];
  if (!token) return res.status(401).json({ error: 'Not signed in.' });
  const b = body(req);
  if (!b || typeof b.title !== 'string' || typeof b.body !== 'string') return res.status(400).json({ error: 'The request could not be read.' });

  let saved;
  try { saved = await rpc(token, 'send_team_alert', { p_title: b.title, p_body: b.body }); }
  catch (e) { return res.status(502).json({ error: 'The database did not answer. Try again.' }); }
  if (saved.status !== 200) return res.status(saved.status).json(saved.body);

  let phones = null;
  try { phones = await tell({ title: saved.body.title, body: saved.body.body, page: 'health' }); }
  catch (e) { console.error('team alert:', e); }
  res.status(200).json({ ok: true, phones });
};
