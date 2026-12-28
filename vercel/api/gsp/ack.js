/** POST /api/gsp/ack — подтверждение выполнения команды. */
import { exec, now } from '../../lib/turso.js';
import { readBody, allowCors, fail } from '../../lib/guard.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  if (!b.cmdId) return fail(res, 400, 'нужен cmdId');
  try {
    await exec(
      `UPDATE commands SET status = ?, finished = ?, result = ? WHERE id = ?`,
      [b.ok === false ? 'failed' : 'done', now(), String(b.result || '').slice(0, 2000), b.cmdId]
    );
    return res.status(200).json({ ok: true });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
