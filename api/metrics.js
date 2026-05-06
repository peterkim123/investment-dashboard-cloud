const { checkAuth, handleCors } = require('../lib/auth');
const yahoo = require('../lib/yahoo');
const metrics = require('../lib/metrics');

const RF = 0.043;

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const symbol = String(req.query?.symbol || '').trim();
    const purchaseDate = String(req.query?.purchaseDate || '').trim();
    if (!symbol || !purchaseDate) return res.status(400).json({ error: 'symbol and purchaseDate required' });

    const now = new Date();
    const purchase = new Date(purchaseDate);
    const oneYearAgo = new Date(now.getTime() - 366 * 24 * 60 * 60 * 1000);
    const earliest = purchase < oneYearAgo ? purchase : oneYearAgo;
    const sinceCutoff = purchase > new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
      ? new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
      : purchase;

    const [stockHist, benchHist] = await Promise.all([
      yahoo.getDailyHistorySince(symbol, earliest),
      yahoo.getDailyHistorySince('SPY', earliest),
    ]);

    const stockSince = stockHist.filter((r) => new Date(r.date) >= sinceCutoff);
    const benchSince = benchHist.filter((r) => new Date(r.date) >= sinceCutoff);
    const stock1Y = stockHist.filter((r) => new Date(r.date) >= oneYearAgo);
    const bench1Y = benchHist.filter((r) => new Date(r.date) >= oneYearAgo);

    return res.status(200).json({
      ok: true,
      sincePurchase: metrics.computeForSeries(stockSince, benchSince, RF),
      trailing1Y: metrics.computeForSeries(stock1Y, bench1Y, RF),
      riskFreeRate: RF,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
};
