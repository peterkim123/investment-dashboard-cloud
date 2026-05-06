const { checkAuth, handleCors } = require('../lib/auth');
const yahoo = require('../lib/yahoo');

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const q = String(req.query?.q || '').trim();
    if (!q) return res.status(200).json({ results: [] });
    const results = await yahoo.search(q);
    return res.status(200).json({ results });
  } catch (e) {
    return res.status(500).json({ error: String(e?.message || e) });
  }
};
