/**
 * POST /api/admin/code — код-агент (аналог Codex / Claude Code) поверх репозитория.
 *
 * Один вызов модели: кандидаты файлов подбираются по пересечению слов задачи и путей,
 * содержимое вкладывается в промпт, модель возвращает полные новые версии файлов.
 * Поэтому работает и на бесплатном провайдере.
 *
 * Тело: { task, apply?: boolean, files?: string[] }
 */
import { exec, now } from '../../lib/turso.js';
import { allowCors, readBody, adminOk, fail } from '../../lib/guard.js';
import { ask, extractJson } from '../../lib/models.js';

const REPO = process.env.GITHUB_REPO || 'GrapeGG-developer/grapescript-hub';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const TOKEN = process.env.GITHUB_TOKEN || '';
const API = 'https://api.github.com';
const TEXT_EXT = /\.(js|mjs|json|html|css|java|md|py|sh|yml|yaml)$/i;

async function gh(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'grapescript-code-agent',
      ...(opts.headers || {})
    }
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || `GitHub ${res.status}`);
  return json;
}

const words = (s) => String(s || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];

function score(path, taskWords) {
  const p = path.toLowerCase();
  let n = 0;
  for (const w of taskWords) if (p.includes(w)) n += 3;
  if (/readme|roadmap|changelog/i.test(p)) n += 1;
  return n;
}

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');
  if (!TOKEN) return fail(res, 500, 'GITHUB_TOKEN не задан');
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const task = String(b.task || '').trim();
  if (task.length < 6) return fail(res, 400, 'опиши задачу подробнее');

  try {
    const tree = (await gh(`/repos/${REPO}/git/trees/${BRANCH}?recursive=1`)).tree || [];
    const paths = tree.filter((t) => t.type === 'blob' && TEXT_EXT.test(t.path) && !t.path.includes('docs/apk/')).map((t) => t.path);

    const tw = words(task);
    let chosen = Array.isArray(b.files) && b.files.length
      ? b.files.filter((f) => paths.includes(f))
      : paths.map((p) => ({ p, s: score(p, tw) })).sort((a, b2) => b2.s - a.s).slice(0, 4).map((x) => x.p);
    if (!chosen.length) return fail(res, 422, 'не нашёл подходящих файлов');

    const fileData = [];
    for (const path of chosen.slice(0, 3)) {
      const c = await gh(`/repos/${REPO}/contents/${path}?ref=${BRANCH}`);
      fileData.push({ path, sha: c.sha, text: Buffer.from(c.content || '', 'base64').toString('utf8') });
    }

    const prompt =
      `Задача: ${task}\n\nФайлы:\n`
      + fileData.map((f, i) => `--- ФАЙЛ ${i + 1}: ${f.path} ---\n${f.text.slice(0, 7000)}`).join('\n\n')
      + '\n\nВерни строго JSON: {"plan":"кратко что делаешь","changes":[{"path":"путь","content":"ПОЛНОЕ новое содержимое"}]}. '
      + 'Меняй только то, что нужно для задачи. Если файл менять не нужно — не включай его. '
      + 'Содержимое должно быть рабочим и полным, без markdown-обёрток.';

    const sys = 'Ты старший инженер GrapeScript. Отвечаешь ТОЛЬКО валидным JSON, без пояснений и без markdown.';
    let raw = await ask(prompt, { system: sys, temperature: 0.2, maxTokens: 1900 });
    let parsed = extractJson(raw);

    // мягкий разбор: модель иногда отдаёт "new_content" или массив вместо {changes:[…]}
    const normalize = (obj) => {
      if (!obj) return null;
      if (Array.isArray(obj)) return { plan: '', changes: obj };
      if (Array.isArray(obj.changes)) return { plan: obj.plan || '', changes: obj.changes };
      if (Array.isArray(obj.files)) return { plan: obj.plan || '', changes: obj.files };
      if (obj.path && (obj.content || obj.new_content)) {
        return { plan: obj.plan || '', changes: [{ path: obj.path, content: obj.content || obj.new_content }] };
      }
      return null;
    };
    parsed = normalize(parsed);

    if (!parsed || !parsed.changes?.length) {
      // один повтор с предельно простым заданием
      raw = await ask(
        `Верни ТОЛЬКО JSON вида {"plan":"...","changes":[{"path":"${fileData[0].path}","content":"полный новый текст файла"}]}. `
        + `Задача: ${task}. Файл: ${fileData[0].path}. Текущий текст:\n${fileData[0].text.slice(0, 4000)}`,
        { system: sys, temperature: 0.1, maxTokens: 1900 }
      );
      parsed = normalize(extractJson(raw));
    }
    if (!parsed || !parsed.changes?.length) {
      return fail(res, 422, 'модель не вернула JSON с изменениями. Попробуй короче задачу или добавь свой ключ провайдера. Сырой ответ: '
        + String(raw).slice(0, 200));
    }

    const allowed = new Set(fileData.map((f) => f.path));
    const changes = parsed.changes
      .filter((c) => c && allowed.has(c.path) && typeof c.content === 'string' && c.content.trim().length > 20)
      .slice(0, 3)
      .map((c) => {
        const before = fileData.find((f) => f.path === c.path);
        return {
          path: c.path,
          sha: before?.sha,
          before: before ? before.text.slice(0, 300) : '',
          after: c.content.slice(0, 900),
          _full: c.content
        };
      });
    if (!changes.length) return fail(res, 422, 'модель вернула пустые изменения');

    const commits = [];
    if (b.apply) {
      for (const c of changes) {
        const out = await gh(`/repos/${REPO}/contents/${c.path}`, {
          method: 'PUT',
          body: JSON.stringify({
            message: `code-agent: ${task.slice(0, 60)}`,
            branch: BRANCH,
            content: Buffer.from(c._full, 'utf8').toString('base64'),
            sha: c.sha
          })
        });
        commits.push({ path: c.path, sha: out.commit.sha, url: out.commit.html_url });
      }
      await exec('INSERT INTO content_log (ts, actor, kind, summary, source) VALUES (?,?,?,?,?)',
        [now(), 'code-agent', 'code', task.slice(0, 200), 'github']);
    }

    return res.status(200).json({
      ok: true,
      plan: parsed.plan || '',
      candidates: fileData.map((f) => f.path),
      files: changes.map(({ _full, ...c }) => c),
      applied: Boolean(b.apply),
      commits
    });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
