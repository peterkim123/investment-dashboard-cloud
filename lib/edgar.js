const UA = 'Investment Dashboard personal use peter_kim@utexas.edu';

async function fetchJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`EDGAR HTTP ${r.status} on ${url}`);
  return r.json();
}

let tickerMap = null;
let tickerMapAt = 0;
const TICKER_TTL_MS = 24 * 60 * 60 * 1000;

async function getTickerMap() {
  if (tickerMap && Date.now() - tickerMapAt < TICKER_TTL_MS) return tickerMap;
  const raw = await fetchJSON('https://www.sec.gov/files/company_tickers.json');
  const map = {};
  for (const k of Object.keys(raw)) {
    const e = raw[k];
    map[String(e.ticker).toUpperCase()] = {
      cik: String(e.cik_str).padStart(10, '0'),
      name: e.title,
    };
  }
  tickerMap = map;
  tickerMapAt = Date.now();
  return map;
}

const TRACKED_FORMS = new Set([
  '10-K', '10-K/A', '10-Q', '10-Q/A', '8-K', '8-K/A',
  'DEF 14A', 'DEFA14A', 'PRE 14A', 'S-1', 'S-1/A', 'S-3',
  '20-F', '6-K', '4', 'SC 13D', 'SC 13G', '13F-HR',
]);

async function getRecentFilings(ticker, lookbackDays = 90, maxResults = 25) {
  const map = await getTickerMap();
  const entry = map[ticker.toUpperCase()];
  if (!entry) return { ok: false, error: `No CIK found for ${ticker}`, filings: [] };
  const sub = await fetchJSON(`https://data.sec.gov/submissions/CIK${entry.cik}.json`);
  const recent = sub?.filings?.recent;
  if (!recent) return { ok: true, filings: [], cik: entry.cik, name: entry.name };

  const cutoff = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
  const filings = [];
  for (let i = 0; i < recent.accessionNumber.length; i++) {
    const form = recent.form[i];
    if (!TRACKED_FORMS.has(form)) continue;
    const filed = new Date(recent.filingDate[i]);
    if (filed < cutoff) continue;
    const accession = recent.accessionNumber[i];
    const accessionNoDash = accession.replace(/-/g, '');
    const primaryDoc = recent.primaryDocument[i];
    filings.push({
      form,
      filingDate: recent.filingDate[i],
      reportDate: recent.reportDate[i] || null,
      accession,
      description: recent.primaryDocDescription[i] || '',
      url: `https://www.sec.gov/Archives/edgar/data/${parseInt(entry.cik, 10)}/${accessionNoDash}/${primaryDoc}`,
    });
    if (filings.length >= maxResults) break;
  }
  return { ok: true, filings, cik: entry.cik, name: entry.name };
}

module.exports = { getRecentFilings };
