function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

function checkAuth(req) {
  const expected = process.env.OWNER_TOKEN;
  if (!expected) return { ok: false, status: 500, error: 'Server: OWNER_TOKEN env var not set' };
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return { ok: false, status: 401, error: 'Missing bearer token' };
  if (!timingSafeEqual(m[1].trim(), expected.trim())) {
    return { ok: false, status: 403, error: 'Invalid token' };
  }
  return { ok: true };
}

function handleCors(req, res) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

module.exports = { checkAuth, handleCors };
