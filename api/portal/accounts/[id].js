const { enter, rpc, body } = require('../../_lib/portal');
const { Problem, caller, resetAccountDevices, unblockAccount } = require('../../_lib/device');

//   PATCH   { role?, password? }: change the role, set a new password, or both
//           { secondStep }: the device check (api/_lib/device.js). "unblock" lets the person in with
//           the password alone until midnight; "reset" forgets their devices
//   DELETE  remove the account (it can no longer sign in; what it recorded stays)
module.exports = async (req, res) => {
  const token = enter(req, res);
  if (!token) return;
  const id = String(req.query.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Unknown account.' });

  if (req.method === 'PATCH') {
    const b = body(req);
    if (!b) return res.status(400).json({ error: 'The request could not be read.' });
    if (b.secondStep !== undefined) {
      if (b.secondStep !== 'unblock' && b.secondStep !== 'reset') return res.status(400).json({ error: 'The request could not be read.' });
      const may = await rpc(token, 'portal_manager'); // a manager, whose own session is not refused
      if (may.status !== 200) return res.status(403).json(may.body);
      try {
        const who = await caller(token);
        if (!who) return res.status(401).json({ error: 'Not signed in.' });
        await (b.secondStep === 'unblock' ? unblockAccount(id, who.userId) : resetAccountDevices(id));
        return res.status(200).json({ ok: true });
      } catch (e) { return res.status(400).json({ error: e instanceof Problem ? e.message : 'The account was not changed.' }); }
    }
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
