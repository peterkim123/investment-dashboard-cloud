const { checkAuth, handleCors } = require('../lib/auth');
const yahoo = require('../lib/yahoo');

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const symbol = String(req.query?.symbol || '').trim();
    const range = String(req.query?.range || '1Y').trim();
    if (!symbol) return res.status(400).json({ error: 'symbol query param required' });
    const rows = await yahoo.getHistorical(symbol, range);
    return res.status(200).json({ ok: true, rows });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e), rows: [] });
  }
};
