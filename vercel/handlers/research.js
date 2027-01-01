/**
 * POST /api/research — агент-исследователь без внешних ключей.
 *
 * Сбор источников детерминированный (Wikipedia API + переданные ссылки + reader),
 * модель вызывается один раз — поэтому работает даже на бесплатном провайдере.
 *
 * Тело: { question, urls?: string[] }
 */
import { allowCors, readBody, fail } from '../lib/guard.js';
import { ask, fetchPage } from '../lib/models.js';

const UA = { 'User-Agent': 'GrapeScriptBot/1.0 (+https://grapegg-developer.github.io/grapescript-hub/)' };

async function wiki(question, lang = 'ru') {
  try {
    const s = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=`
      + encodeURIComponent(question) + '&format=json&srlimit=2', { headers: UA });
    const js = await s.json();
    const titles = (js.query?.search || []).map((x) => x.title).slice(0, 2);
    if (!titles.length) return [];
    const e = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exintro=1`
      + '&format=json&titles=' + encodeURIComponent(titles.join('|')), { headers: UA });
    const ej = await e.json();
    const pages = ej.query?.pages || {};
    return Object.values(pages)
      .filter((p) => p.extract)
      .map((p) => ({
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
        title: p.title,
        text: String(p.extract).slice(0, 4000)
      }));
  } catch { return []; }
}

async function reader(url) {
  try {
    const r = await fetch('https://r.jina.ai/' + url, { headers: UA });
    if (!r.ok) throw new Error(`reader ${r.status}`);
    return (await r.text()).slice(0, 8000);
  } catch (e) {
    try { return await fetchPage(url); } catch { return ''; }
  }
}

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const question = String(b.question || '').trim();
  if (question.length < 5) return fail(res, 400, 'нужен вопрос');

  try {
    const sources = [];
    const extra = Array.isArray(b.urls) ? b.urls.filter((u) => /^https?:\/\//i.test(u)).slice(0, 3) : [];
    for (const u of extra) {
      const text = await reader(u);
      sources.push({ url: u, title: u.split('/').pop().slice(0, 60), text });
    }
    if (!extra.length) {
      sources.push(...await wiki(question, 'ru'));
      if (sources.length < 2) sources.push(...await wiki(question, 'en'));
    }

    const usable = sources.filter((s) => s.text && s.text.length > 120);
    const context = usable.length
      ? usable.map((s, i) => `[${i + 1}] ${s.title || s.url} (${s.url})\n${s.text.slice(0, 5000)}`).join('\n\n---\n\n')
      : 'источники не найдены';

    const answer = await ask(
      `Вопрос: ${question}\n\nИсточники:\n${context}\n\n`
      + 'Ответь по-русски: сначала прямой ответ, затем 2–4 ключевых факта. '
      + 'Ссылайся на номера источников в квадратных скобках. Если источников не хватает — скажи об этом.',
      { system: 'Ты аналитик GrapeScript. Только факты из источников.', temperature: 0.3, maxTokens: 900 }
    );

    return res.status(200).json({
      ok: true,
      answer,
      sources: sources.map((s) => ({ url: s.url, title: s.title, chars: (s.text || '').length }))
    });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
