const { checkAuth, handleCors } = require('../lib/auth');
const { loadState, tryUpdate } = require('../lib/store');

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    if (req.method === 'GET') {
      const state = await loadState();
      return res.status(200).json(state);
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      const body = req.body || {};
      const baseVersion = typeof body.baseVersion === 'number' ? body.baseVersion : null;
      const positions = Array.isArray(body.positions) ? body.positions : null;
      if (positions === null) return res.status(400).json({ error: 'positions array required' });

      const valid = positions.every(
        (p) =>
          p &&
          typeof p.symbol === 'string' &&
          typeof p.shares === 'number' &&
          typeof p.avgCost === 'number' &&
          typeof p.purchaseDate === 'string',
      );
      if (!valid) return res.status(400).json({ error: 'invalid position object shape' });

      const result = await tryUpdate(baseVersion, positions);
      if (!result.ok && result.conflict) {
        return res.status(409).json({ error: 'version conflict', current: result.current });
      }
      return res.status(200).json(result.current);
    }
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    console.error('positions handler error:', e);
    return res.status(500).json({ error: String(e?.message || e) });
  }
};
