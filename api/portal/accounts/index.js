const { ROLES, MIN_PASSWORD, enter, rpc, body } = require('../../_lib/portal');
const { deviceMode, devicesByAccount } = require('../../_lib/device');

//   GET   the accounts, and what the manager may do with them. With the device check (the person's
//         own phone or computer answers after the password, api/_lib/device.js): `deviceCheck` is
//         the switch, and each account says how many devices it has set up and until when it is unblocked
//   POST  add an account: { name, email, role, password }
// One account: see [id].js.
module.exports = async (req, res) => {
  const token = enter(req, res);
  if (!token) return;

  if (req.method === 'GET') {
    const r = await rpc(token, 'portal_accounts');
    if (r.status !== 200) return res.status(r.status).json(r.body);
    // A database that does not have the device check yet: then nothing is said of it.
    const [mode, devicesOf] = await Promise.all([deviceMode(), devicesByAccount()]).catch(() => []);
    return res.status(200).json({
      roles: ROLES, allRoles: ROLES, minPassword: MIN_PASSWORD, canRemove: true, me: r.body.me,
      ...(devicesOf ? { deviceCheck: { mode } } : {}),
      accounts: r.body.accounts.map((a) => (devicesOf ? { ...a, ...devicesOf(a.id) } : a)),
    });
  }

  if (req.method === 'POST') {
    const b = body(req);
    if (!b) return res.status(400).json({ error: 'The request could not be read.' });
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    if (!name || !email) return res.status(400).json({ error: 'A name and an email are needed.' });
    if (!ROLES.some((role) => role.value === b.role)) return res.status(400).json({ error: 'Choose the kind of account.' });
    if (typeof b.password !== 'string') return res.status(400).json({ error: 'The password could not be read.' });
    const r = await rpc(token, 'portal_account_add', { p_name: name, p_email: email, p_role: b.role, p_password: b.password });
    return res.status(r.status).json(r.status === 200 ? { ok: true } : r.body);
  }

  res.status(405).json({ error: 'Not supported.' });
};
