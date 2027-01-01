/**
 * POST /api/admin/distill — «модель делает модель умнее».
 *
 * Тело: { targetModelId, topic, count?, sourceModelId? }
 * Модель генерирует пары вопрос-ответ по теме и они сохраняются как знания
 * целевого семейства. Так слабое семейство получает знания от сильного.
 */
import { one, exec, now } from '../../lib/turso.js';
import { allowCors, readBody, adminOk, fail } from '../../lib/guard.js';
import { ask, extractJson } from '../../lib/models.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const target = String(b.targetModelId || '');
  const topic = String(b.topic || '').trim();
  if (!target || topic.length < 3) return fail(res, 400, 'нужны targetModelId и topic');

  const count = Math.max(3, Math.min(Number(b.count) || 8, 15));

  try {
    const model = await one('SELECT id, name, system_prompt FROM models WHERE id = ?', [target]);
    if (!model) return fail(res, 404, 'модель не найдена');

    const raw = await ask(
      `Тема: «${topic}».\n`
      + `Сгенерируй ${count} пар «вопрос — точный ответ» для обучения ассистента «${model.name}». `
      + 'Ответы должны быть конкретными, по 1–3 предложения, без воды. '
      + 'Верни строго JSON: {"pairs":[{"q":"...","a":"..."}]}',
      { system: 'Ты методист: делаешь обучающие данные высокого качества.', temperature: 0.6, maxTokens: 1800 }
    );
    const parsed = extractJson(raw);
    const pairs = (parsed?.pairs || []).filter((p) => p && p.q && p.a).slice(0, 20);
    if (!pairs.length) return fail(res, 422, 'модель не вернула пары — попробуй ещё раз');

    const ts = now();
    const text = pairs.map((p) => `Вопрос: ${p.q}\nОтвет: ${p.a}`).join('\n\n');
    await exec('INSERT INTO knowledge (model_id, title, source, text, created) VALUES (?,?,?,?,?)',
      [target, `Дистилляция: ${topic}`.slice(0, 120), 'distill', text, ts]);
    await exec('UPDATE models SET updated = ? WHERE id = ?', [ts, target]);

    return res.status(200).json({ ok: true, pairs: pairs.length, chars: text.length, preview: pairs.slice(0, 3) });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
