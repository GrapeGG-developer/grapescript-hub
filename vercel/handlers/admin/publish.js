/**
 * POST /api/admin/publish — публикация изменений контента.
 *
 * Гибрид по умолчанию: сначала пробуем закоммитить в GitHub (мгновенно появляется
 * во всех хабах через hot-reload), при отсутствии токена — сохраняем черновик в Turso.
 *
 * Тело: { path?, content, message?, kind?, commit?: true|false }
 *    path    — по умолчанию hub/content.json
 *    commit  — false = только черновик в БД, не трогать репозиторий
 * Ответ: { ok, where: 'github' | 'db', commit?: sha, draftId? }
 */
import { exec, now } from '../../lib/turso.js';
import { readBody, allowCors, adminOk, fail } from '../../lib/guard.js';

const REPO = process.env.GITHUB_REPO || 'GrapeGG-developer/grapescript-hub';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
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
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || `GitHub ${res.status}`);
  return json;
}

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  if (!b.content) return fail(res, 400, 'нужен content');
  const path = String(b.path || 'hub/content.json');
  const message = String(b.message || `admin: правка ${path}`).slice(0, 200);
  const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content, null, 2);

  if (Buffer.byteLength(text) > 900 * 1024) return fail(res, 413, 'слишком большой файл (>900 КБ)');
  if (path.endsWith('.json')) {
    try { JSON.parse(text); } catch (e) { return fail(res, 400, `невалидный JSON: ${e.message}`); }
  }

  try {
    if (TOKEN && b.commit !== false) {
      let sha;
      try {
        const cur = await gh(`/repos/${REPO}/contents/${path}?ref=${BRANCH}`);
        sha = cur.sha;
      } catch (e) {
        if (!/Not Found/i.test(e.message)) throw e;
      }
      const out = await gh(`/repos/${REPO}/contents/${path}`, {
        method: 'PUT',
        body: JSON.stringify({
          message,
          branch: BRANCH,
          content: Buffer.from(text, 'utf8').toString('base64'),
          ...(sha ? { sha } : {})
        })
      });
      await exec('INSERT INTO content_log (ts, actor, kind, summary, source) VALUES (?,?,?,?,?)',
        [now(), 'admin', String(b.kind || 'content'), message, 'github']);
      return res.status(200).json({ ok: true, where: 'github', commit: out.commit.sha, url: out.commit.html_url });
    }

    await exec('INSERT INTO content_log (ts, actor, kind, summary, source) VALUES (?,?,?,?,?)',
      [now(), 'admin', String(b.kind || 'draft'), message, 'db']);
    return res.status(200).json({
      ok: true, where: 'db',
      note: TOKEN ? 'черновик: commit:false' : 'черновик: GITHUB_TOKEN не задан в окружении Vercel'
    });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
