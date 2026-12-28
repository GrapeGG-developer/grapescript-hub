/**
 * POST /api/events — приём событий от плагина GSP.
 *
 * Тело: { "deviceId": "...", "version": "1.0.0", "events": [ {...}, {...} ] }
 * Ответ: { "ok": true, "accepted": N }
 *
 * Vercel-функции stateless: чтобы события не терялись, подключите хранилище.
 * Поддерживаемые варианты — в переменных окружения (см. vercel/README.md):
 *   EVENTS_WEBHOOK_URL — переслать батч на любой эндпоинт (Slack, n8n, свой сервер)
 *   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN — записать в Redis-список
 */
const MAX_EVENTS = 200;

async function pushToRedis(payload) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return false;
  try {
    const res = await fetch(`${url}/lpush/gsp:events/${encodeURIComponent(JSON.stringify(payload))}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

async function forward(payload) {
  const hook = process.env.EVENTS_WEBHOOK_URL;
  if (!hook) return false;
  try {
    const res = await fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method not allowed' });
  }

  const body = typeof req.body === 'object' && req.body ? req.body : {};
  const events = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS) : [];
  if (!events.length) return res.status(400).json({ ok: false, error: 'no events' });

  // минимальная валидация: только разрешённые имена событий и никаких персональных данных
  const allowed = new Set([
    'app_open', 'screen', 'gate_shown', 'download_start',
    'install_launch', 'gsp_activated', 'gsp_deactivated', 'hot_reload',
    'app_updates_check', 'whats_new'
  ]);
  const clean = events
    .filter((e) => e && typeof e === 'object' && allowed.has(String(e.event)))
    .slice(0, MAX_EVENTS)
    .map((e) => ({
      event: String(e.event),
      ts: Number(e.ts) || Date.now(),
      device: String(e.device || body.deviceId || '').slice(0, 64),
      props: Object.fromEntries(
        Object.entries(e).filter(([k]) =>
          !['event', 'ts', 'device'].includes(k) &&
          ['string', 'number', 'boolean'].includes(typeof e[k])
        ).slice(0, 10)
      )
    }));

  const payload = {
    receivedAt: new Date().toISOString(),
    version: String(body.version || '').slice(0, 32),
    count: clean.length,
    events: clean
  };

  const stored = await pushToRedis(payload);
  const forwarded = await forward(payload);

  // Vercel Logs — бесплатный «хранилище на первое время»: события видны в dashboard → Logs
  console.log('GSP_EVENTS', JSON.stringify(payload));

  return res.status(200).json({ ok: true, accepted: clean.length, stored, forwarded });
}
