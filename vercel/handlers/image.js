/**
 * POST /api/image — генерация картинки по тексту.
 * Тело: { prompt, width?, height?, model? }
 * Ответ: { ok, url, prompt, width, height }
 *
 * Работает через бесплатный Pollinations (без ключа). Если в flags задан
 * provider_image_key — можно переключить на свой сервис, но по умолчанию этот.
 */
import { exec, now } from '../lib/turso.js';
import { allowCors, readBody, fail } from '../lib/guard.js';

const check = (v, min, max, def) => Math.max(min, Math.min(max, Number(v) || def));

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const prompt = String(b.prompt || '').trim();
  if (prompt.length < 3) return fail(res, 400, 'нужен текст запроса');

  const width = check(b.width, 256, 1280, 512);
  const height = check(b.height, 256, 1280, 512);
  const seed = Number(b.seed) || Math.floor(Math.random() * 1e6);
  const model = String(b.model || 'flux').slice(0, 30);

  // стиль GrapeScript по умолчанию — тёмное метро с фиолетовым акцентом
  const style = b.raw ? '' : ', dark metro ui aesthetic, violet accent, glass, high detail';
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt + style)}`
    + `?width=${width}&height=${height}&seed=${seed}&nologo=true&model=${encodeURIComponent(model)}`;

  try {
    await exec('INSERT INTO events (ts, device_id, event, payload) VALUES (?,?,?,?)',
      [now(), 'pult', 'image_generated', JSON.stringify({ prompt: prompt.slice(0, 300), width, height })]);
  } catch { /* журнал не критичен */ }

  return res.status(200).json({ ok: true, url, prompt, width, height, seed, model });
}
