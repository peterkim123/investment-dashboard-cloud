const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json,*/*' } });
  if (r.status === 404) throw new Error('Symbol not found');
  if (r.status === 429) throw new Error('Rate limited by Yahoo, try again in a minute');
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`Yahoo HTTP ${r.status}: ${t.slice(0, 120)}`);
  }
  return r.json();
}

function rangeToParams(range) {
  switch (range) {
    case '1W': return { range: '5d', interval: '30m' };
    case '1M': return { range: '1mo', interval: '1d' };
    case '3M': return { range: '3mo', interval: '1d' };
    case '6M': return { range: '6mo', interval: '1d' };
    case '1Y': return { range: '1y', interval: '1d' };
    case '5Y': return { range: '5y', interval: '1wk' };
    default:   return { range: '1y', interval: '1d' };
  }
}

async function chart(symbol, params) {
  const sym = encodeURIComponent(symbol.toUpperCase());
  const qs = new URLSearchParams(params).toString();
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?${qs}&includePrePost=false`;
  const j = await fetchJSON(url);
  const r = j?.chart?.result?.[0];
  if (!r) {
    const err = j?.chart?.error?.description || 'No data';
    throw new Error(err);
  }
  return r;
}

async function getQuote(symbol) {
  const r = await chart(symbol, { range: '5d', interval: '1d' });
  const meta = r.meta || {};
  const closes = r.indicators?.quote?.[0]?.close || [];
  const lastClose = [...closes].reverse().find((c) => c != null);
  const price = meta.regularMarketPrice ?? lastClose;
  const prev = meta.chartPreviousClose ?? meta.previousClose ?? lastClose;
  if (price == null) throw new Error('No price returned');
  const change = price - prev;
  const changePct = prev > 0 ? (change / prev) * 100 : null;
  return {
    symbol: meta.symbol || symbol.toUpperCase(),
    regularMarketPrice: price,
    regularMarketChange: change,
    regularMarketChangePercent: changePct,
    regularMarketDayHigh: meta.regularMarketDayHigh ?? null,
    regularMarketDayLow: meta.regularMarketDayLow ?? null,
    regularMarketOpen: meta.regularMarketOpen ?? null,
    regularMarketPreviousClose: prev,
    regularMarketTime: meta.regularMarketTime ?? null,
    longName: meta.longName || null,
    shortName: meta.shortName || meta.longName || null,
    currency: meta.currency || 'USD',
    exchange: meta.exchangeName || null,
  };
}

async function getQuotes(symbols) {
  if (!symbols || symbols.length === 0) return [];
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const results = await Promise.allSettled(unique.map((s) => getQuote(s)));
  return results.map((r, i) => ({
    symbol: unique[i],
    ok: r.status === 'fulfilled',
    quote: r.status === 'fulfilled' ? r.value : null,
    error: r.status === 'rejected' ? String(r.reason?.message || r.reason) : null,
  }));
}

async function getHistorical(symbol, range) {
  const params = rangeToParams(range);
  const r = await chart(symbol, params);
  const ts = r.timestamp || [];
  const closes = r.indicators?.quote?.[0]?.close || [];
  const adj = r.indicators?.adjclose?.[0]?.adjclose || [];
  const rows = [];
  for (let i = 0; i < ts.length; i++) {
    if (closes[i] == null) continue;
    rows.push({
      date: new Date(ts[i] * 1000).toISOString(),
      close: closes[i],
      adjclose: adj[i] ?? closes[i],
    });
  }
  return rows;
}

async function getDailyHistorySince(symbol, periodStart) {
  const ms = Date.now() - new Date(periodStart).getTime();
  const days = ms / 86400000;
  let range = '1Y';
  if (days > 365) range = '5Y';
  else if (days > 180) range = '1Y';
  else if (days > 90) range = '6M';
  else if (days > 31) range = '3M';
  else range = '1M';
  const rows = await getHistorical(symbol, range);
  const cutoff = new Date(periodStart).getTime();
  return rows.filter((r) => new Date(r.date).getTime() >= cutoff);
}

async function search(query) {
  if (!query || query.trim().length < 1) return [];
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query.trim())}&quotesCount=10&newsCount=0`;
  const j = await fetchJSON(url);
  return (j.quotes || [])
    .filter((q) => q.symbol && (q.quoteType === 'EQUITY' || q.quoteType === 'ETF'))
    .map((q) => ({
      symbol: q.symbol,
      name: q.shortname || q.longname || '',
      exchange: q.exchange || '',
      type: q.quoteType,
    }));
}

async function getNews(symbol, limit = 10) {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=0&newsCount=${limit}`;
  const j = await fetchJSON(url);
  return (j.news || []).slice(0, limit).map((n) => ({
    title: n.title,
    publisher: n.publisher,
    link: n.link,
    providerPublishTime: n.providerPublishTime,
    thumbnail: n.thumbnail?.resolutions?.[0]?.url || null,
    relatedTickers: n.relatedTickers || [],
  }));
}

module.exports = {
  getQuote,
  getQuotes,
  getHistorical,
  getDailyHistorySince,
  search,
  getNews,
};
