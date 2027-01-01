/**
 * CRUD семейств моделей. GET — все (включая черновики), POST — создать/изменить,
 * DELETE-через-POST { delete: id }.
 *
 * Тело создания: { name, family, glyph, color, tagline, system_prompt,
 *                  backend, temperature, max_tokens, tools, published }
 */
import { all, one, exec, now } from '../../lib/turso.js';
import { allowCors, readBody, adminOk, fail } from '../../lib/guard.js';

const slugify = (s) => String(s || 'model')
  .toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'model';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');

  try {
    if (req.method === 'GET') {
      const rows = await all('SELECT * FROM models ORDER BY updated DESC');
      const counts = await all('SELECT model_id, COUNT(*) AS n FROM knowledge GROUP BY model_id');
      const byId = Object.fromEntries(counts.map((c) => [c.model_id, c.n]));
      return res.status(200).json({
        ok: true,
        models: rows.map((m) => ({ ...m, knowledge: byId[m.id] || 0 }))
      });
    }

    if (req.method !== 'POST') return fail(res, 405, 'GET или POST');
    const b = readBody(req);

    if (b.delete) {
      await exec('DELETE FROM models WHERE id = ?', [String(b.delete)]);
      await exec('DELETE FROM knowledge WHERE model_id = ?', [String(b.delete)]);
      return res.status(200).json({ ok: true, deleted: String(b.delete) });
    }

    const name = String(b.name || '').trim();
    if (!name) return fail(res, 400, 'нужно имя модели');
    const ts = now();
    const id = b.id || 'm-' + Math.random().toString(36).slice(2, 10);
    const row = {
      slug: String(b.slug || slugify(name)),
      name,
      family: String(b.family || 'Grape Core'),
      glyph: String(b.glyph || name.slice(0, 2).toUpperCase()),
      color: String(b.color || '#a78bfa'),
      tagline: String(b.tagline || ''),
      system_prompt: String(b.system_prompt || ''),
      backend: String(b.backend || 'openai/gpt-4o-mini'),
      temperature: Number(b.temperature ?? 0.7),
      max_tokens: Math.min(Number(b.max_tokens ?? 700), 2000),
      tools: b.tools ? 1 : 0,
      published: b.published ? 1 : 0
    };

    const exists = await one('SELECT id FROM models WHERE id = ?', [id]);
    if (exists) {
      await exec(
        `UPDATE models SET slug=?, name=?, family=?, glyph=?, color=?, tagline=?, system_prompt=?,
         backend=?, temperature=?, max_tokens=?, tools=?, published=?, updated=? WHERE id=?`,
        [row.slug, row.name, row.family, row.glyph, row.color, row.tagline, row.system_prompt,
          row.backend, row.temperature, row.max_tokens, row.tools, row.published, ts, id]
      );
    } else {
      await exec(
        `INSERT INTO models (id, slug, name, family, glyph, color, tagline, system_prompt, backend,
         temperature, max_tokens, tools, published, owner, created, updated)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, row.slug, row.name, row.family, row.glyph, row.color, row.tagline, row.system_prompt,
          row.backend, row.temperature, row.max_tokens, row.tools, row.published, 'owner', ts, ts]
      );
    }
    return res.status(200).json({ ok: true, model: { id, ...row } });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
