/** Общая обвязка для функций: JSON-тело, CORS, ключи. */
export function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

export function allowCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-admin-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

/** Проверка админ-ключа, если он задан в окружении. Пусто = доступ без ключа. */
export function adminOk(req) {
  const need = process.env.ADMIN_KEY || '';
  if (!need) return true;
  const got = req.headers['x-admin-key'] || (req.headers.authorization || '').replace(/^Bearer /, '');
  return got === need;
}

export function fail(res, code, message) {
  return res.status(code).json({ ok: false, error: message });
}
