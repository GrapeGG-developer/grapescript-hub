/** GET|POST /api/admin/flags — серверные переключатели функций (таблица flags). */
import { all, exec } from '../../lib/turso.js';
import { readBody, allowCors, adminOk, fail } from '../../lib/guard.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');

  try {
    if (req.method === 'GET') {
      const rows = await all('SELECT key, value FROM flags ORDER BY key');
      return res.status(200).json({ ok: true, flags: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
    }
    if (req.method !== 'POST') return fail(res, 405, 'GET или POST');
    const b = readBody(req);
    const entries = Object.entries(b.flags || {});
    if (!entries.length) return fail(res, 400, 'нужен объект flags');
    for (const [k, v] of entries) {
      await exec(
        `INSERT INTO flags (key, value) VALUES (?,?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [String(k).slice(0, 60), typeof v === 'string' ? v : JSON.stringify(v)]
      );
    }
    return res.status(200).json({ ok: true, updated: entries.length });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
