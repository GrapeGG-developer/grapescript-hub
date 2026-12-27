/**
 * POST /api/activate — проверка кода активации GSP.
 *
 * Тело: { "code": "GRAPE-2026", "deviceId": "..." }
 * Ответ: { "ok": true, "license": "<HMAC-токен>", "plan": "ecosystem" }
 *
 * Список действующих кодов задаётся переменной окружения GSP_CODES
 * (через запятую), секрет для токена — GSP_SECRET. Ничего не хранится
 * на сервере: лицензия = HMAC(code + deviceId), проверяемая офлайн.
 */
import crypto from 'node:crypto';

const DEMO = 'GRAPE-2026';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method not allowed' });
  }

  const body = typeof req.body === 'object' && req.body ? req.body : {};
  const code = String(body.code || '').trim().toUpperCase();
  const deviceId = String(body.deviceId || '').slice(0, 64);

  const codes = new Set(
    (process.env.GSP_CODES || DEMO).split(',').map((c) => c.trim().toUpperCase()).filter(Boolean)
  );

  if (!/^[A-Z0-9]{4,6}-[A-Z0-9]{4,6}$/.test(code)) {
    return res.status(400).json({ ok: false, error: 'bad code format' });
  }
  if (!codes.has(code)) {
    return res.status(403).json({ ok: false, error: 'unknown code' });
  }

  const secret = process.env.GSP_SECRET || 'change-me-in-vercel-env';
  const license = crypto.createHmac('sha256', secret).update(`${code}:${deviceId}`).digest('hex');

  return res.status(200).json({
    ok: true,
    license,
    plan: 'ecosystem',
    code: code.slice(0, 4) + '-****',
    features: { catalog_prefetch: true, update_all: true }
  });
}
