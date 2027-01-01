/** GET /api/models — опубликованные семейства моделей (для хаба). */
import { all } from '../lib/turso.js';
import { allowCors, fail } from '../lib/guard.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const rows = await all(
      `SELECT id, slug, name, family, glyph, color, tagline, backend, tools, published
       FROM models WHERE published = 1 ORDER BY updated DESC LIMIT 50`
    );
    return res.status(200).json({
      ok: true,
      models: rows.map((m) => ({
        id: m.id, slug: m.slug, name: m.name, family: m.family,
        glyph: m.glyph, color: m.color, tagline: m.tagline,
        online: true, internet: Boolean(m.tools)
      }))
    });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
