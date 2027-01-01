/**
 * POST /api/chat — разговор с опубликованной моделью GrapeScript.
 * Тело: { modelId, messages:[{role,content}], session? }
 * Ответ: { ok, answer, tools, knowledge }
 */
import { one, exec, now } from '../lib/turso.js';
import { allowCors, readBody, fail } from '../lib/guard.js';
import { chat } from '../lib/models.js';

const HITS = new Map();
function limited(ip) {
  const t = now();
  const windowMs = 60_000;
  const max = 20;
  const rec = HITS.get(ip) || { n: 0, t };
  if (t - rec.t > windowMs) { rec.n = 0; rec.t = t; }
  rec.n++;
  HITS.set(ip, rec);
  return rec.n > max;
}

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const ip = (req.headers['x-forwarded-for'] || 'local').split(',')[0].trim();
  if (limited(ip)) return fail(res, 429, 'слишком много запросов, подожди минуту');

  const b = readBody(req);
  const modelId = String(b.modelId || '');
  const messages = Array.isArray(b.messages) ? b.messages : [];
  if (!modelId) return fail(res, 400, 'нужен modelId');
  if (!messages.length) return fail(res, 400, 'нужна история сообщений');

  try {
    const model = await one('SELECT * FROM models WHERE id = ? AND published = 1', [modelId]);
    if (!model) return fail(res, 404, 'модель не найдена или не опубликована');

    const out = await chat(model, messages, String(b.session || ip));
    await exec('UPDATE models SET updated = ? WHERE id = ?', [now(), modelId]);
    return res.status(200).json({ ok: true, ...out });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
