/**
 * База знаний семейства: POST { modelId, url | text, title }.
 * URL скачивается и чистится от разметки; текст сохраняется как есть (до 60 КБ).
 * GET ?modelId=… — список кусков.
 */
import { all, exec, now } from '../../lib/turso.js';
import { allowCors, readBody, adminOk, fail } from '../../lib/guard.js';
import { fetchPage } from '../../lib/models.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');

  try {
    if (req.method === 'GET') {
      const id = String(req.query?.modelId || '');
      const rows = await all(
        'SELECT id, title, source, created, LENGTH(text) AS size FROM knowledge WHERE model_id = ? ORDER BY id DESC LIMIT 100',
        [id]
      );
      return res.status(200).json({ ok: true, items: rows });
    }
    if (req.method !== 'POST') return fail(res, 405, 'GET или POST');

    const b = readBody(req);
    const modelId = String(b.modelId || '');
    if (!modelId) return fail(res, 400, 'нужен modelId');

    let text = String(b.text || '');
    let source = 'text';
    if (b.url) {
      text = await fetchPage(String(b.url));
      source = String(b.url);
    }
    if (!text.trim()) return fail(res, 400, 'пустой текст');
    text = text.slice(0, 60000);

    await exec('INSERT INTO knowledge (model_id, title, source, text, created) VALUES (?,?,?,?,?)',
      [modelId, String(b.title || source).slice(0, 120), source.slice(0, 300), text, now()]);
    return res.status(200).json({ ok: true, chars: text.length, source });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
