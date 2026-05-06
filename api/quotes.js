const { checkAuth, handleCors } = require('../lib/auth');
const yahoo = require('../lib/yahoo');

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const symbolsRaw = req.query?.symbols ?? '';
    const symbols = String(symbolsRaw)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (symbols.length === 0) return res.status(400).json({ error: 'symbols query param required' });
    const results = await yahoo.getQuotes(symbols);
    return res.status(200).json({ results });
  } catch (e) {
    return res.status(500).json({ error: String(e?.message || e) });
  }
};
