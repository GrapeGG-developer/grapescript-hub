/**
 * Общий движок моделей GrapeScript.
 *
 * Бэкенд — GitHub Models (OpenAI-совместимый), работает на нашем GITHUB_TOKEN.
 * Поверх него: системный промпт семейства, подмешивание знаний (RAG по ключевым словам)
 * и агентные инструменты (чтение страниц в интернете).
 */
import { all, exec, now } from './turso.js';

const MODELS_API = 'https://models.github.ai/inference/chat/completions';
const TOKEN = process.env.GITHUB_TOKEN || '';

/**
 * Провайдер по умолчанию: любой OpenAI-совместимый (OpenRouter, Groq, OpenAI, локальный).
 * Настраивается в GSP Admin → Модели → Провайдер, значения лежат в таблице flags:
 *   provider_base, provider_key, provider_model
 * Если ничего не задано — пробуем GitHub Models с нашим PAT.
 */
async function provider() {
  let flags = {};
  try {
    const rows = await all('SELECT key, value FROM flags');
    flags = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  } catch { /* таблицы может не быть */ }
  const base = (flags.provider_base || process.env.PROVIDER_BASE || '').replace(/\/+$/, '');
  const key = flags.provider_key || process.env.PROVIDER_KEY || TOKEN;
  const model = flags.provider_model || process.env.PROVIDER_MODEL || '';
  if (base) return { base, key, model, kind: 'custom' };
  return { base: 'https://models.github.ai/inference', key, model, kind: 'github' };
}
const MAX_KNOWLEDGE_CHARS = 4000;
const MAX_HISTORY = 12;

export const DEFAULT_BACKEND = 'openai/gpt-4o-mini';

export function modelsReady() {
  return Boolean(TOKEN || process.env.PROVIDER_KEY);
}

/* -------------------------------------------------------------- знания */

const STOP = new Set(['и', 'в', 'на', 'с', 'не', 'что', 'как', 'это', 'для', 'по', 'из', 'или',
  'the', 'a', 'an', 'of', 'to', 'and', 'is', 'are', 'in', 'on']);

function words(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

/** Простейший RAG: выбираем куски знаний, пересекающиеся с вопросом по словам. */
export async function pickKnowledge(modelId, question, limit = 3) {
  const rows = await all(
    'SELECT title, text FROM knowledge WHERE model_id = ? ORDER BY id DESC LIMIT 200',
    [modelId]
  );
  if (!rows.length) return [];
  const q = new Set(words(question));
  return rows
    .map((r) => {
      const w = words(r.title + ' ' + r.text);
      let hits = 0;
      for (const x of w) if (q.has(x)) hits++;
      return { ...r, score: hits / Math.sqrt(w.length + 1) };
    })
    .sort((a, b) => b.score - a.score)
    .filter((r) => r.score > 0)
    .slice(0, limit);
}

/* -------------------------------------------------------------- поиск */

/** Достаёт читаемый текст со страницы: без скриптов, стилей и тегов. */
export async function fetchPage(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error('нужен http(s)-адрес');
  const res = await fetch(url, {
    headers: { 'User-Agent': 'GrapeScriptBot/1.0 (+https://grapegg-developer.github.io/grapescript-hub/)' },
    redirect: 'follow'
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  const raw = await res.text();
  if (type.includes('json')) return raw.slice(0, 20000);
  const text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 20000);
}

/* --------------------------------------------------------------- чат */

const TOOL_SPEC = [{
  type: 'function',
  function: {
    name: 'read_page',
    description: 'Прочитать страницу в интернете по URL и вернуть текст. Используй, когда пользователь просит актуальные данные, документацию, новости.',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'полный адрес, начиная с https://' } },
      required: ['url']
    }
  }
}];

async function callBackend(payload) {
  const p = await provider();
  if (!p.key) throw new Error('провайдер не настроен: добавь ключ в GSP Admin → Модели');
  if (p.model && !payload.model) payload.model = p.model;

  const res = await fetch(`${p.base}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${p.key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }

  if (!json) {
    // GitHub Models без права «Models» отвечает 200 и текстом OK — это не ответ модели
    throw new Error(
      p.kind === 'github'
        ? 'провайдер не отвечает: у токена нет доступа к Models. Задай OpenAI-совместимый ключ в Настройках пульта.'
        : `провайдер вернул не JSON (HTTP ${res.status}): ${text.slice(0, 120)}`
    );
  }
  if (!res.ok) throw new Error(json.error?.message || json.message || `модель ответила ${res.status}`);
  return json;
}

/**
 * Один ход диалога.
 * model  — строка из таблицы models
 * history — [{role:'user'|'assistant', content}]
 * session — идентификатор переписки для журнала
 */
export async function chat(model, history, session = '') {
  if (!modelsReady()) throw new Error('провайдер моделей не настроен');

  const last = [...history].reverse().find((m) => m.role === 'user');
  const question = last?.content || '';
  const knowledge = await pickKnowledge(model.id, question);

  const systemParts = [
    model.system_prompt || 'Ты — полезный ассистент экосистемы GrapeScript. Отвечай по-русски, кратко и по делу.',
    model.tools
      ? 'У тебя есть инструмент read_page: если нужны свежие данные из интернета, сначала прочитай нужную страницу, потом отвечай. Не выдумывай факты.'
      : 'Работай только со своими знаниями, без доступа в интернет.'
  ];
  if (knowledge.length) {
    const ctx = knowledge
      .map((k) => `# ${k.title || 'знание'}\n${String(k.text).slice(0, MAX_KNOWLEDGE_CHARS)}`)
      .join('\n\n');
    systemParts.push('Ниже — база знаний семейства. Опирайся на неё, если она относится к вопросу:\n\n' + ctx);
  }

  const messages = [
    { role: 'system', content: systemParts.join('\n\n') },
    ...history.slice(-MAX_HISTORY).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content).slice(0, 4000)
    }))
  ];

  const base = {
    model: model.backend || DEFAULT_BACKEND,
    temperature: Number(model.temperature ?? 0.7),
    max_tokens: Math.min(Number(model.max_tokens ?? 700), 2000)
  };

  let answer = '';
  let toolCalls = 0;
  const usedTools = [];

  // до трёх шагов агентного цикла: модель может попросить страницу, мы её отдаём
  for (let step = 0; step < 3; step++) {
    const payload = { ...base, messages };
    if (model.tools && toolCalls < 3) payload.tools = TOOL_SPEC;

    const json = await callBackend(payload);
    const msg = json.choices?.[0]?.message || {};
    if (msg.content) answer = String(msg.content);

    const calls = msg.tool_calls || [];
    if (!calls.length || !model.tools || toolCalls >= 3) break;

    messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
    for (const call of calls) {
      toolCalls++;
      let result = '';
      try {
        const args = JSON.parse(call.function?.arguments || '{}');
        if (call.function?.name === 'read_page' && args.url) {
          result = await fetchPage(args.url);
          usedTools.push(args.url);
        } else {
          result = 'неизвестный инструмент';
        }
      } catch (e) {
        result = 'ошибка инструмента: ' + e.message;
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: String(result).slice(0, 8000) });
    }
  }

  if (!answer) answer = 'Модель не вернула текст. Попробуй переформулировать.';

  if (session) {
    const ts = now();
    try {
      await exec('INSERT INTO messages (model_id, session, role, content, ts) VALUES (?,?,?,?,?)',
        [model.id, session, 'user', question.slice(0, 4000), ts]);
      await exec('INSERT INTO messages (model_id, session, role, content, ts) VALUES (?,?,?,?,?)',
        [model.id, session, 'assistant', answer.slice(0, 8000), ts]);
    } catch { /* журнал не критичен */ }
  }

  return { answer, usedTools, knowledge: knowledge.map((k) => k.title) };
}
