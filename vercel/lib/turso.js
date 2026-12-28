/**
 * Turso/libSQL HTTP-клиент без зависимостей.
 * Работает через /v2/pipeline — один POST на запрос, ничего ставить не нужно.
 *
 * Переменные окружения Vercel:
 *   TURSO_DB_URL — https://grapescript-<org>.<region>.turso.io
 *   TURSO_TOKEN  — токен базы (не платформенный!)
 */
const DB_URL = (process.env.TURSO_DB_URL || '').replace(/\/$/, '');
const TOKEN = process.env.TURSO_TOKEN || '';

export function dbReady() {
  return Boolean(DB_URL && TOKEN);
}

function decodeCell(cell) {
  if (!cell || cell.type === 'null') return null;
  switch (cell.type) {
    case 'integer':
    case 'float':
      return Number(cell.value);
    case 'blob':
      return cell.base64 ? Buffer.from(cell.base64, 'base64').toString('utf8') : null;
    default:
      return cell.value;
  }
}

function decodeResult(result) {
  const cols = (result.cols || []).map((c) => c.name);
  const rows = (result.rows || []).map((row) => {
    const obj = {};
    row.forEach((cell, i) => { obj[cols[i]] = decodeCell(cell); });
    return obj;
  });
  return { cols, rows, affected: result.affected_row_count || 0 };
}

/** Выполняет один SQL-запрос. args — позиционные параметры (?, ?, …). */
export async function exec(sql, args = []) {
  if (!dbReady()) throw new Error('Turso не настроен: нет TURSO_DB_URL/TURSO_TOKEN');
  const body = {
    requests: [
      {
        type: 'execute',
        stmt: {
          sql,
          args: args.map((v) => {
            if (v === null || v === undefined) return { type: 'null' };
            if (typeof v === 'number') {
              return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
            }
            return { type: 'text', value: String(v) };
          })
        }
      },
      { type: 'close' }
    ]
  };

  const res = await fetch(`${DB_URL}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const json = await res.json().catch(() => ({}));
  const first = (json.results || [])[0];
  if (!res.ok || !first || first.type === 'error') {
    const msg = first?.error?.message || json?.error || `Turso HTTP ${res.status}`;
    throw new Error(msg);
  }
  return decodeResult(first.response.result);
}

/** Все строки как объекты. */
export async function all(sql, args = []) {
  return (await exec(sql, args)).rows;
}

/** Первая строка или null. */
export async function one(sql, args = []) {
  return (await all(sql, args))[0] || null;
}

/** Пакет запросов одной транзакцией-пайплайном (атомарность на уровне базы не гарантируется). */
export async function batch(list) {
  const out = [];
  for (const { sql, args = [] } of list) out.push(await exec(sql, args));
  return out;
}

export const now = () => Date.now();
