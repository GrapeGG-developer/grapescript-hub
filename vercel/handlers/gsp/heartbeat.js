/** POST /api/gsp/heartbeat — устройство сообщает о себе. Возвращает список команд. */
import { one, all, exec, now } from '../../lib/turso.js';
import { readBody, allowCors, fail } from '../../lib/guard.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const id = String(b.id || '').trim();
  if (!id) return fail(res, 400, 'нужен id устройства');
  if (b.blockedByAdmin) return fail(res, 403, 'устройство заблокировано');

  const ts = now();
  try {
    const existing = await one('SELECT id, blocked FROM devices WHERE id = ?', [id]);
    if (existing?.blocked) {
      return res.status(200).json({ ok: true, blocked: true, message: 'устройство отключено администратором' });
    }
    await exec(
      `INSERT INTO devices (id,label,model,android,gsp_version,hub_version,battery,charging,screen_on,ip,last_seen,first_seen)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         label=?, model=?, android=?, gsp_version=?, hub_version=?,
         battery=?, charging=?, screen_on=?, ip=?, last_seen=?`,
      [
        id, b.label || '', b.model || '', b.android || '', b.gsp || '', b.hub || '',
        Number(b.battery) || 0, b.charging ? 1 : 0, b.screenOn === false ? 0 : 1,
        (req.headers['x-forwarded-for'] || '').split(',')[0].trim(), ts, ts,
        b.label || '', b.model || '', b.android || '', b.gsp || '', b.hub || '',
        Number(b.battery) || 0, b.charging ? 1 : 0, b.screenOn === false ? 0 : 1,
        (req.headers['x-forwarded-for'] || '').split(',')[0].trim(), ts
      ]
    );

    const cmds = await all(
      `SELECT id, kind, payload FROM commands WHERE device_id = ? AND status = 'queued' ORDER BY created LIMIT 10`,
      [id]
    );
    if (cmds.length) {
      await exec(
        `UPDATE commands SET status = 'delivered', delivered = ? WHERE device_id = ? AND status = 'queued'`,
        [ts, id]
      );
    }
    return res.status(200).json({ ok: true, serverTime: ts, commands: cmds });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
