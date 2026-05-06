const { Redis } = require('@upstash/redis');

let redis = null;
function getRedis() {
  if (redis) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error('Storage not configured (set UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)');
  }
  redis = new Redis({ url, token });
  return redis;
}

const KEY = 'positions:owner';

const EMPTY_STATE = { positions: [], version: 0, updatedAt: null };

async function loadState() {
  const r = getRedis();
  const raw = await r.get(KEY);
  if (!raw) return { ...EMPTY_STATE };
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return { ...EMPTY_STATE }; }
  }
  return raw;
}

async function saveState(state) {
  const r = getRedis();
  await r.set(KEY, JSON.stringify(state));
  return state;
}

async function tryUpdate(baseVersion, positions) {
  const current = await loadState();
  if (typeof baseVersion === 'number' && current.version !== baseVersion) {
    return { ok: false, conflict: true, current };
  }
  const next = {
    positions: Array.isArray(positions) ? positions : [],
    version: (current.version || 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  await saveState(next);
  return { ok: true, current: next };
}

module.exports = { loadState, saveState, tryUpdate };
