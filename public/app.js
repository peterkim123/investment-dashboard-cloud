'use strict';

const LS_URL = 'idash:serverUrl';
const LS_TOKEN = 'idash:token';

const fmtUSD = (v, signed = false) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  return signed && v > 0 ? '+' + s : s;
};
const fmtPct = (v, signed = true) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = (v * 100).toFixed(2) + '%';
  return signed && v > 0 ? '+' + s : s;
};
const fmtNum = (v, dp = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(dp));
const signClass = (v) => (v == null || !Number.isFinite(v) || v === 0 ? 'dim' : v > 0 ? 'gain' : 'loss');

const MIN_IRR_DAYS = 14;

function daysBetween(d1, d2) {
  return (new Date(d2).getTime() - new Date(d1).getTime()) / 86400000;
}

function simpleAnnualReturn(initialCost, currentValue, days) {
  if (!(initialCost > 0) || !(currentValue > 0) || !(days >= MIN_IRR_DAYS)) return null;
  return Math.pow(currentValue / initialCost, 365.25 / days) - 1;
}

function npv(rate, flows) {
  if (rate <= -0.999999) return null;
  const t0 = flows[0].date.getTime();
  let v = 0;
  for (const f of flows) {
    const years = (f.date.getTime() - t0) / (365.25 * 86400000);
    v += f.amount / Math.pow(1 + rate, years);
  }
  return v;
}

function dnpv(rate, flows) {
  const t0 = flows[0].date.getTime();
  let d = 0;
  for (const f of flows) {
    const years = (f.date.getTime() - t0) / (365.25 * 86400000);
    d += -years * f.amount / Math.pow(1 + rate, years + 1);
  }
  return d;
}

function irr(flows, guess = 0.1) {
  if (!flows || flows.length < 2) return null;
  const sorted = [...flows].sort((a, b) => a.date - b.date);
  if (!sorted.some((f) => f.amount > 0) || !sorted.some((f) => f.amount < 0)) return null;
  let r = guess;
  for (let i = 0; i < 100; i++) {
    const v = npv(r, sorted);
    if (v == null) break;
    if (Math.abs(v) < 1e-7) return r;
    const d = dnpv(r, sorted);
    if (!Number.isFinite(d) || d === 0) break;
    const next = r - v / d;
    if (!Number.isFinite(next) || next <= -0.999) break;
    if (Math.abs(next - r) < 1e-7) return next;
    r = next;
  }
  return null;
}

function portfolioIRR() {
  const flows = [];
  let totalCurrent = 0;
  let earliestPurchase = null;
  for (const p of positions) {
    const q = quotes[p.symbol];
    if (!q || !Number.isFinite(q.regularMarketPrice)) continue;
    const buyDate = new Date(p.purchaseDate);
    if (!earliestPurchase || buyDate < earliestPurchase) earliestPurchase = buyDate;
    flows.push({ date: buyDate, amount: -p.shares * p.avgCost });
    totalCurrent += p.shares * q.regularMarketPrice;
  }
  if (flows.length === 0 || !earliestPurchase) return null;
  const days = daysBetween(earliestPurchase, new Date());
  if (days < MIN_IRR_DAYS) return null;
  flows.push({ date: new Date(), amount: totalCurrent });
  return irr(flows);
}

let serverUrl = (localStorage.getItem(LS_URL) || '').replace(/\/$/, '');
let token = localStorage.getItem(LS_TOKEN) || '';

let positions = [];
let serverVersion = 0;
let quotes = {};
let metricsCache = {};
let pollTimer = null;
let lastBenchmark1Y = null;
let selected = null;
let busy = false;

const $ = (id) => document.getElementById(id);

document.addEventListener('DOMContentLoaded', boot);

function boot() {
  bindEvents();
  if (!serverUrl || !token) {
    $('welcome').classList.remove('hidden');
    return;
  }
  fullRefresh().then(() => startPoll());
}

function bindEvents() {
  document.querySelectorAll('[data-close]').forEach((b) => {
    b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden'));
  });
  $('settings-btn').addEventListener('click', openSettings);
  $('welcome-btn').addEventListener('click', openSettings);
  $('settings-save').addEventListener('click', saveSettings);
  $('refresh-btn').addEventListener('click', fullRefresh);
  $('add-btn').addEventListener('click', openAdd);
  $('add-save').addEventListener('click', saveNewPosition);
  $('d-delete').addEventListener('click', deleteSelected);
  const tickerInput = $('add-ticker');
  let timer;
  tickerInput.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => searchSymbols(normalizeTicker(tickerInput.value)), 200);
  });
  tickerInput.addEventListener('blur', () => setTimeout(() => $('add-suggestions').classList.add('hidden'), 150));
}

function normalizeTicker(raw) {
  return String(raw || '').trim().replace(/^\$+/, '').toUpperCase();
}

function openSettings() {
  $('settings-url').value = serverUrl || '';
  $('settings-token').value = token || '';
  $('settings-modal').classList.remove('hidden');
}

function saveSettings() {
  const url = $('settings-url').value.trim().replace(/\/$/, '');
  const tk = $('settings-token').value.trim();
  if (!url || !tk) return toast('Both fields are required', true);
  serverUrl = url;
  token = tk;
  localStorage.setItem(LS_URL, url);
  localStorage.setItem(LS_TOKEN, tk);
  $('settings-modal').classList.add('hidden');
  $('welcome').classList.add('hidden');
  toast('Saved');
  fullRefresh().then(() => startPoll());
}

async function api(pathAndQuery, opts = {}) {
  if (!serverUrl || !token) throw new Error('Not configured');
  const url = `${serverUrl}${pathAndQuery}`;
  const headers = { Authorization: `Bearer ${token}`, ...(opts.headers || {}) };
  if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    ...opts,
    headers,
    body: opts.body ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, ok: res.ok, data };
}

async function fullRefresh() {
  if (busy) return;
  busy = true;
  try {
    const r = await api('/api/positions');
    if (r.status === 401 || r.status === 403) {
      toast('Auth failed — check token', true);
      $('welcome').classList.remove('hidden');
      return;
    }
    if (!r.ok) {
      toast('Server: ' + (r.data?.error || r.status), true);
      return;
    }
    positions = r.data.positions || [];
    serverVersion = r.data.version || 0;
    if (positions.length > 0) {
      const symbols = positions.map((p) => p.symbol).join(',');
      const qr = await api('/api/quotes?symbols=' + encodeURIComponent(symbols));
      if (qr.ok) {
        quotes = {};
        for (const q of qr.data.results) if (q.ok && q.quote) quotes[q.symbol] = q.quote;
      }
      ensureMetrics();
      ensureBenchmark1Y();
    }
    render();
    $('last-refresh').textContent = '· updated ' + new Date().toLocaleTimeString();
  } catch (e) {
    toast('Refresh failed: ' + e.message, true);
  } finally {
    busy = false;
  }
}

async function ensureMetrics() {
  for (const p of positions) {
    if (!metricsCache[p.symbol]) {
      api(`/api/metrics?symbol=${encodeURIComponent(p.symbol)}&purchaseDate=${encodeURIComponent(p.purchaseDate)}`)
        .then((r) => {
          if (r.ok) {
            metricsCache[p.symbol] = r.data;
            render();
          }
        })
        .catch(() => {});
    }
  }
}

async function ensureBenchmark1Y() {
  if (lastBenchmark1Y != null) return;
  try {
    const r = await api('/api/history?symbol=SPY&range=1Y');
    if (r.ok && r.data.rows?.length >= 2) {
      const closes = r.data.rows.map((x) => x.adjclose ?? x.close);
      lastBenchmark1Y = closes[closes.length - 1] / closes[0] - 1;
    }
  } catch {}
}

function startPoll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (busy) return;
    try {
      const r = await api('/api/positions');
      if (r.ok && (r.data.version || 0) > serverVersion) {
        await fullRefresh();
      }
    } catch {}
  }, 60 * 1000);
}

function render() {
  renderSummary();
  renderPositions();
}

function renderSummary() {
  if (positions.length === 0) {
    ['s-value', 's-day', 's-total', 's-vsspy', 's-irr'].forEach((id) => ($(id).textContent = '—'));
    return;
  }
  let value = 0, cost = 0, dayPnl = 0, weightedReturn1Y = 0, coveredValue = 0;
  for (const p of positions) {
    const c = p.shares * p.avgCost;
    cost += c;
    const q = quotes[p.symbol];
    if (!q) { value += c; continue; }
    const v = q.regularMarketPrice * p.shares;
    value += v;
    dayPnl += (q.regularMarketChange || 0) * p.shares;
    coveredValue += v;
    const m1y = metricsCache[p.symbol]?.trailing1Y;
    if (m1y?.stockReturn != null) weightedReturn1Y += m1y.stockReturn * v;
  }
  setColored('s-value', fmtUSD(value), null);
  const totalPnl = value - cost;
  const dayPct = (value - dayPnl) > 0 ? dayPnl / (value - dayPnl) : null;
  const totalPct = cost > 0 ? totalPnl / cost : null;
  setColored('s-day', `${fmtUSD(dayPnl, true)} (${fmtPct(dayPct)})`, dayPnl);
  setColored('s-total', `${fmtUSD(totalPnl, true)} (${fmtPct(totalPct)})`, totalPnl);
  if (coveredValue > 0 && lastBenchmark1Y != null) {
    const portRet1Y = weightedReturn1Y / coveredValue;
    const excess = portRet1Y - lastBenchmark1Y;
    setColored('s-vsspy', fmtPct(excess), excess);
  } else {
    $('s-vsspy').textContent = '—';
  }
  const portIrr = portfolioIRR();
  setColored('s-irr', fmtPct(portIrr), portIrr);
}

function setColored(id, text, signedValue) {
  const el = $(id);
  el.textContent = text;
  el.className = 'sumcard-value ' + (signedValue == null ? '' : signClass(signedValue));
}

function renderPositions() {
  const list = $('positions-list');
  if (positions.length === 0) {
    list.innerHTML = '<li class="empty">No positions yet — tap + Add</li>';
    return;
  }
  list.innerHTML = '';
  for (const p of positions) {
    const q = quotes[p.symbol];
    const last = q?.regularMarketPrice;
    const dayPct = q?.regularMarketChangePercent != null ? q.regularMarketChangePercent / 100 : null;
    const totalChgPct = last != null ? last / p.avgCost - 1 : null;
    const totalPnl = last != null ? (last - p.avgCost) * p.shares : null;
    const value = last != null ? last * p.shares : p.avgCost * p.shares;

    const li = document.createElement('li');
    li.className = 'position';
    li.innerHTML = `
      <div class="pos-symbol"></div>
      <div class="pos-last"></div>
      <div class="pos-name"></div>
      <div class="pos-change"></div>
      <div class="pos-meta">
        <span><b class="m-shares"></b> sh @ <b class="m-cost"></b></span>
        <span>Value: <b class="m-value"></b></span>
        <span class="m-totalpnl-wrap">P&L: <b class="m-totalpnl"></b> <span class="m-totalpct"></span></span>
      </div>
    `;
    li.querySelector('.pos-symbol').textContent = p.symbol;
    li.querySelector('.pos-name').textContent = q?.shortName || q?.longName || '';
    li.querySelector('.pos-last').textContent = fmtUSD(last);
    const change = li.querySelector('.pos-change');
    change.textContent = fmtPct(dayPct);
    change.classList.add(signClass(dayPct));
    li.querySelector('.m-shares').textContent = fmtNum(p.shares, p.shares % 1 === 0 ? 0 : 4);
    li.querySelector('.m-cost').textContent = fmtUSD(p.avgCost);
    li.querySelector('.m-value').textContent = fmtUSD(value);
    const pnlEl = li.querySelector('.m-totalpnl');
    pnlEl.textContent = fmtUSD(totalPnl, true);
    pnlEl.classList.add(signClass(totalPnl));
    const pctEl = li.querySelector('.m-totalpct');
    pctEl.textContent = '(' + fmtPct(totalChgPct) + ')';
    pctEl.classList.add(signClass(totalChgPct));
    li.addEventListener('click', () => openDetail(p.symbol));
    list.appendChild(li);
  }
}

function openDetail(symbol) {
  const p = positions.find((x) => x.symbol === symbol);
  if (!p) return;
  selected = symbol;
  const q = quotes[symbol];
  $('d-symbol').textContent = symbol;
  $('d-name').textContent = q?.longName || q?.shortName || '';
  $('d-last').textContent = fmtUSD(q?.regularMarketPrice);
  const chg = q?.regularMarketChange;
  const chgPct = q?.regularMarketChangePercent != null ? q.regularMarketChangePercent / 100 : null;
  const dch = $('d-change');
  dch.textContent = `${fmtUSD(chg, true)} (${fmtPct(chgPct)})`;
  dch.className = signClass(chg);

  fillMetrics(metricsCache[symbol]);
  $('d-news').innerHTML = '<li class="muted">Loading…</li>';
  $('d-filings').innerHTML = '<li class="muted">Loading…</li>';
  $('detail-modal').classList.remove('hidden');

  api(`/api/news?symbol=${encodeURIComponent(symbol)}&limit=10`).then((r) => {
    const list = $('d-news');
    if (!r.ok || !r.data.news?.length) { list.innerHTML = '<li class="muted">No recent news.</li>'; return; }
    list.innerHTML = '';
    for (const n of r.data.news) {
      const li = document.createElement('li');
      li.className = 'news-item';
      const when = n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toLocaleString() : '—';
      li.innerHTML = `<div class="news-title"></div><div class="news-meta"><span class="news-publisher"></span><span></span></div>`;
      li.querySelector('.news-title').textContent = n.title || '(untitled)';
      li.querySelector('.news-publisher').textContent = n.publisher || '—';
      li.querySelector('.news-meta span:last-child').textContent = when;
      li.addEventListener('click', () => n.link && window.open(n.link, '_blank'));
      list.appendChild(li);
    }
  });

  api(`/api/filings?symbol=${encodeURIComponent(symbol)}&lookbackDays=90&max=25`).then((r) => {
    const list = $('d-filings');
    if (!r.ok || !r.data.ok) { list.innerHTML = `<li class="muted">${r.data?.error || 'Could not load filings.'}</li>`; return; }
    if (!r.data.filings?.length) { list.innerHTML = '<li class="muted">No filings in the last 90 days.</li>'; return; }
    list.innerHTML = '';
    for (const f of r.data.filings) {
      const li = document.createElement('li');
      li.className = 'filing-item';
      li.innerHTML = `<div class="filing-meta"><span class="filing-form"></span><span class="filing-date"></span></div><div class="filing-desc"></div>`;
      li.querySelector('.filing-form').textContent = f.form;
      li.querySelector('.filing-date').textContent = `Filed ${f.filingDate}`;
      li.querySelector('.filing-desc').textContent = f.description || `${f.form} filing`;
      li.addEventListener('click', () => f.url && window.open(f.url, '_blank'));
      list.appendChild(li);
    }
  });

  if (!metricsCache[symbol]) {
    api(`/api/metrics?symbol=${encodeURIComponent(symbol)}&purchaseDate=${encodeURIComponent(p.purchaseDate)}`).then((r) => {
      if (r.ok) {
        metricsCache[symbol] = r.data;
        if (selected === symbol) fillMetrics(r.data);
      }
    });
  }
}

function fillMetrics(m) {
  const sp = m?.sincePurchase || {};
  const y1 = m?.trailing1Y || {};
  setMetric('d-1y-ret', fmtPct(y1.stockReturn), y1.stockReturn);
  setMetric('d-1y-bench', fmtPct(y1.benchReturn), y1.benchReturn);
  setMetric('d-1y-excess', fmtPct(y1.excessReturn), y1.excessReturn);
  $('d-1y-sharpe').textContent = fmtNum(y1.sharpe);
  $('d-1y-beta').textContent = fmtNum(y1.beta);
  setMetric('d-1y-alpha', fmtPct(y1.alpha), y1.alpha);
  setMetric('d-sp-ret', fmtPct(sp.stockReturn), sp.stockReturn);
  setMetric('d-sp-bench', fmtPct(sp.benchReturn), sp.benchReturn);
  setMetric('d-sp-excess', fmtPct(sp.excessReturn), sp.excessReturn);
  $('d-sp-sharpe').textContent = fmtNum(sp.sharpe);
  $('d-sp-beta').textContent = fmtNum(sp.beta);
  setMetric('d-sp-alpha', fmtPct(sp.alpha), sp.alpha);

  const p = positions.find((x) => x.symbol === selected);
  const last = quotes[selected]?.regularMarketPrice;
  const posIrr = p && last != null
    ? simpleAnnualReturn(p.avgCost, last, daysBetween(p.purchaseDate, new Date()))
    : null;
  setMetric('d-sp-irr', fmtPct(posIrr), posIrr);
}

function setMetric(id, text, sv) {
  const el = $(id);
  el.textContent = text;
  el.className = signClass(sv);
}

function openAdd() {
  $('add-ticker').value = '';
  $('add-shares').value = '';
  $('add-cost').value = '';
  $('add-date').value = new Date().toISOString().slice(0, 10);
  $('add-error').classList.add('hidden');
  $('add-suggestions').classList.add('hidden');
  $('add-modal').classList.remove('hidden');
}

async function searchSymbols(query) {
  const box = $('add-suggestions');
  if (!query) { box.classList.add('hidden'); return; }
  const r = await api('/api/search?q=' + encodeURIComponent(query));
  if (!r.ok || !r.data.results?.length) { box.classList.add('hidden'); return; }
  box.innerHTML = '';
  for (const s of r.data.results) {
    const div = document.createElement('div');
    div.className = 'suggestion-item';
    div.innerHTML = '<div class="suggestion-symbol"></div><div class="suggestion-name"></div>';
    div.querySelector('.suggestion-symbol').textContent = s.symbol;
    div.querySelector('.suggestion-name').textContent = s.name;
    div.addEventListener('mousedown', (e) => {
      e.preventDefault();
      $('add-ticker').value = s.symbol;
      box.classList.add('hidden');
      $('add-shares').focus();
    });
    box.appendChild(div);
  }
  box.classList.remove('hidden');
}

async function saveNewPosition() {
  const symbol = normalizeTicker($('add-ticker').value);
  const shares = parseFloat($('add-shares').value);
  const avgCost = parseFloat($('add-cost').value);
  const purchaseDate = $('add-date').value;
  const err = $('add-error');
  err.classList.add('hidden');

  if (!symbol) return showAddError('Ticker required');
  if (!Number.isFinite(shares) || shares <= 0) return showAddError('Shares must be positive');
  if (!Number.isFinite(avgCost) || avgCost <= 0) return showAddError('Avg cost must be positive');
  if (!purchaseDate) return showAddError('Date required');

  const test = await api('/api/quotes?symbols=' + symbol);
  if (!test.ok || !test.data.results?.[0]?.ok) return showAddError(`No quote for "${symbol}"`);

  const idx = positions.findIndex((p) => p.symbol === symbol);
  if (idx >= 0) {
    const old = positions[idx];
    const newShares = old.shares + shares;
    const newCost = (old.shares * old.avgCost + shares * avgCost) / newShares;
    positions[idx] = { ...old, shares: newShares, avgCost: newCost };
  } else {
    positions.push({ symbol, shares, avgCost, purchaseDate, addedAt: Date.now() });
  }
  delete metricsCache[symbol];
  await pushPositions();
  $('add-modal').classList.add('hidden');
  await fullRefresh();
}

async function pushPositions() {
  const r = await api('/api/positions', {
    method: 'PUT',
    body: { positions, baseVersion: serverVersion },
  });
  if (r.status === 409) {
    toast('Updated elsewhere — pulling latest', true);
    if (r.data?.current) {
      positions = r.data.current.positions || [];
      serverVersion = r.data.current.version || 0;
      render();
    }
    return false;
  }
  if (!r.ok) {
    toast('Save failed: ' + (r.data?.error || r.status), true);
    return false;
  }
  serverVersion = r.data.version || serverVersion + 1;
  return true;
}

function showAddError(msg) {
  const e = $('add-error');
  e.textContent = msg;
  e.classList.remove('hidden');
}

async function deleteSelected() {
  if (!selected) return;
  if (!confirm(`Remove ${selected}?`)) return;
  positions = positions.filter((p) => p.symbol !== selected);
  delete metricsCache[selected];
  await pushPositions();
  $('detail-modal').classList.add('hidden');
  selected = null;
  await fullRefresh();
}

let toastTimer = null;
function toast(msg, isError = false) {
  let t = document.querySelector('.toast');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.className = 'toast visible' + (isError ? ' error' : '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast' + (isError ? ' error' : ''); }, 2500);
}
