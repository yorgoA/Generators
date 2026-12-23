const { enter, rpc, body } = require('../../_lib/portal');

//   PATCH   { role?, password? }: change the role, set a new password, or both
//   DELETE  remove the account (it can no longer sign in; what it recorded stays)
module.exports = async (req, res) => {
  const token = enter(req, res);
  if (!token) return;
  const id = String(req.query.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Unknown account.' });

  if (req.method === 'PATCH') {
    const b = body(req);
    if (!b) return res.status(400).json({ error: 'The request could not be read.' });
    if (b.role !== undefined && typeof b.role !== 'string') return res.status(400).json({ error: 'Unknown role.' });
    if (b.password !== undefined && typeof b.password !== 'string') return res.status(400).json({ error: 'The password could not be read.' });
    const r = await rpc(token, 'portal_account_change', { p_id: id, p_role: b.role === undefined ? null : b.role, p_password: b.password === undefined ? null : b.password });
    return res.status(r.status).json(r.status === 200 ? { ok: true } : r.body);
  }

  if (req.method === 'DELETE') {
    const r = await rpc(token, 'portal_account_remove', { p_id: id });
    return res.status(r.status).json(r.status === 200 ? { ok: true } : r.body);
  }

  res.status(405).json({ error: 'Not supported.' });
};
