/**
 * POST /api/admin/release — выпуск релиза из админки.
 *
 * Тело: { tag, name, notes, assets: [{ name, url }], draft? }
 *   assets — список файлов: сервер сам скачивает их по url и заливает в релиз.
 *   Так можно «перевыпустить» APK, не таская 80 МБ через телефон.
 *
 * Ответ: { ok, tag, id, html_url, uploaded: [имена] }
 */
import { exec, now } from '../../lib/turso.js';
import { readBody, allowCors, adminOk, fail } from '../../lib/guard.js';

const REPO = process.env.GITHUB_REPO || 'GrapeGG-developer/grapescript-hub';
const TOKEN = process.env.GITHUB_TOKEN || '';
const API = 'https://api.github.com';

async function gh(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'grapescript-admin',
      ...(opts.headers || {})
    }
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 400) }; }
  if (!res.ok) throw new Error(json.message || `GitHub ${res.status}`);
  return json;
}

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');
  if (req.method !== 'POST') return fail(res, 405, 'только POST');
  if (!TOKEN) return fail(res, 500, 'GITHUB_TOKEN не задан в окружении Vercel');

  const b = readBody(req);
  const tag = String(b.tag || '').trim();
  if (!/^[A-Za-z0-9._-]{2,60}$/.test(tag)) return fail(res, 400, 'некорректный tag');
  const name = String(b.name || tag).slice(0, 120);
  const notes = String(b.notes || '').slice(0, 8000);

  try {
    let rel;
    try {
      rel = await gh(`/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`);
    } catch (e) {
      if (!/Not Found/i.test(e.message)) throw e;
      rel = await gh(`/repos/${REPO}/releases`, {
        method: 'POST',
        body: JSON.stringify({ tag_name: tag, name, body: notes, draft: Boolean(b.draft), prerelease: false })
      });
    }

    const uploaded = [];
    for (const a of (Array.isArray(b.assets) ? b.assets : [])) {
      const fileName = String(a.name || '').slice(0, 120);
      if (!fileName || !a.url) continue;
      const already = (rel.assets || []).some((x) => x.name === fileName);
      if (already) { uploaded.push(`${fileName} (уже был)`); continue; }

      const src = await fetch(a.url, { redirect: 'follow' });
      if (!src.ok) throw new Error(`не скачался ${fileName}: HTTP ${src.status}`);
      const buf = Buffer.from(await src.arrayBuffer());
      if (buf.length > 1900 * 1024 * 1024) throw new Error(`${fileName} больше 1.9 ГБ`);

      const up = await fetch(
        `https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(fileName)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${TOKEN}`,
            'Content-Type': 'application/octet-stream',
            Accept: 'application/vnd.github+json',
            'User-Agent': 'grapescript-admin'
          },
          body: buf
        }
      );
      if (!up.ok) {
        const t = await up.text();
        throw new Error(`загрузка ${fileName}: ${t.slice(0, 200)}`);
      }
      uploaded.push(fileName);
      rel = await gh(`/repos/${REPO}/releases/${rel.id}`);
    }

    await exec('INSERT INTO content_log (ts, actor, kind, summary, source) VALUES (?,?,?,?,?)',
      [now(), 'admin', 'release', `${tag}: ${uploaded.join(', ') || 'без файлов'}`, 'github']);

    return res.status(200).json({
      ok: true, tag, id: rel.id, html_url: rel.html_url, uploaded,
      assets: (rel.assets || []).map((x) => ({ name: x.name, size: x.size, url: x.browser_download_url }))
    });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
