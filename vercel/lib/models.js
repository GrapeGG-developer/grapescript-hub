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
/** Путь к chat-completions: у разных провайдеров он разный. */
function endpointOf(base) {
  const b = String(base || '').replace(/\/+$/, '');
  if (b.endsWith('/openai')) return b;                    // pollinations
  if (b.endsWith('/chat/completions')) return b;
  return b + '/chat/completions';
}

/** Бесплатный провайдер без ключа — чтобы всё работало из коробки. */
const FREE_BASE = 'https://text.pollinations.ai/openai';
const FREE_MODEL = 'openai-fast';

async function provider() {
  let flags = {};
  try {
    const rows = await all('SELECT key, value FROM flags');
    flags = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  } catch { /* таблицы может не быть */ }
  const base = (flags.provider_base || process.env.PROVIDER_BASE || '').replace(/\/+$/, '');
  const key = flags.provider_key || process.env.PROVIDER_KEY || '';
  const model = flags.provider_model || process.env.PROVIDER_MODEL || '';
  if (base) return { base, key, model, kind: 'custom' };
  // ключа нет — бесплатный провайдер (лимит: 1 ответ в 45 секунд на сеть)
  return { base: FREE_BASE, key: '', model: model || FREE_MODEL, kind: 'free' };
}
const MAX_KNOWLEDGE_CHARS = 4000;
const MAX_HISTORY = 12;

export const DEFAULT_BACKEND = 'openai/gpt-4o-mini';

export function modelsReady() {
  return true; // бесплатный провайдер доступен всегда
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
  if (p.model) payload.model = p.model;

  const res = await fetch(endpointOf(p.base), {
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

  if (json && (json.error?.code === 'FREE_LIMIT' || res.status === 429)) {
    throw new Error('бесплатный провайдер просит паузу: 1 ответ в 45 секунд. Подожди или добавь свой ключ в «Провайдер».');
  }

  if (!json) {
    // GitHub Models без права «Models» отвечает 200 и текстом OK — это не ответ модели
    throw new Error(`провайдер вернул не JSON (HTTP ${res.status}): ${text.slice(0, 140)}`);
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

  const prov = await provider();
  const toolsAllowed = Boolean(model.tools) && prov.kind === 'custom';

  const base = {
    model: model.backend || prov.model || DEFAULT_BACKEND,
    temperature: Number(model.temperature ?? 0.7),
    max_tokens: Math.min(Number(model.max_tokens ?? 700), 2000)
  };

  let answer = '';
  let toolCalls = 0;
  const usedTools = [];

  // до трёх шагов агентного цикла: модель может попросить страницу, мы её отдаём
  for (let step = 0; step < 3; step++) {
    const payload = { ...base, messages };
    if (toolsAllowed && toolCalls < 3) payload.tools = TOOL_SPEC;

    const json = await callBackend(payload);
    const msg = json.choices?.[0]?.message || {};
    if (msg.content) answer = String(msg.content);

    const calls = msg.tool_calls || [];
    if (!calls.length || !toolsAllowed || toolCalls >= 3) break;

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


/** Запрос «в один ход»: используется агентами кода, поиска и дистилляции. */
export async function ask(prompt, { system = '', temperature = 0.3, maxTokens = 900 } = {}) {
  const json = await callBackend({
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      { role: 'user', content: String(prompt).slice(0, 12000) }
    ],
    temperature,
    max_tokens: Math.min(maxTokens, 2000)
  });
  const msg = json.choices?.[0]?.message || {};
  return String(msg.content || '').trim();
}

/** Вытащить JSON из ответа модели, даже если он в ```json-блоке или с текстом вокруг. */
export function extractJson(text) {
  const raw = String(text || '');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const first = candidate.indexOf('{');
  const firstArr = candidate.indexOf('[');
  const start = firstArr >= 0 && (first < 0 || firstArr < first) ? firstArr : first;
  if (start < 0) return null;
  const opener = candidate[start];
  const closer = opener === '[' ? ']' : '}';
  let depth = 0;
  for (let i = start; i < candidate.length; i++) {
    if (candidate[i] === opener) depth++;
    else if (candidate[i] === closer) {
      depth--;
      if (!depth) {
        try { return JSON.parse(candidate.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}
