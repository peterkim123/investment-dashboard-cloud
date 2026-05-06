const { checkAuth, handleCors } = require('../lib/auth');
const edgar = require('../lib/edgar');

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const symbol = String(req.query?.symbol || '').trim();
    const lookbackDays = parseInt(req.query?.lookbackDays || '90', 10) || 90;
    const max = parseInt(req.query?.max || '25', 10) || 25;
    if (!symbol) return res.status(400).json({ error: 'symbol query param required' });
    const out = await edgar.getRecentFilings(symbol, lookbackDays, max);
    return res.status(200).json(out);
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e), filings: [] });
  }
};
