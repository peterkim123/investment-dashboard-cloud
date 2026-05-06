const { checkAuth, handleCors } = require('../lib/auth');
const yahoo = require('../lib/yahoo');

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const symbol = String(req.query?.symbol || '').trim();
    const limit = Math.min(parseInt(req.query?.limit || '10', 10) || 10, 50);
    if (!symbol) return res.status(400).json({ error: 'symbol query param required' });
    const news = await yahoo.getNews(symbol, limit);
    return res.status(200).json({ news });
  } catch (e) {
    return res.status(500).json({ error: String(e?.message || e) });
  }
};
