/** GET /api/admin/devices — все устройства, их приложения и последние события. */
import { all } from '../../lib/turso.js';
import { allowCors, adminOk, fail } from '../../lib/guard.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');
  if (req.method !== 'GET') return fail(res, 405, 'только GET');

  try {
    const devices = await all(
      `SELECT * FROM devices ORDER BY last_seen DESC LIMIT 200`
    );
    const installs = await all('SELECT * FROM installs ORDER BY ts DESC LIMIT 2000');
    const events = await all('SELECT * FROM events ORDER BY id DESC LIMIT 200');
    const pending = await all(
      `SELECT device_id, COUNT(*) AS n FROM commands WHERE status IN ('queued','delivered') GROUP BY device_id`
    );
    const byDevice = {};
    for (const i of installs) (byDevice[i.device_id] ||= []).push(i);
    const pendingBy = Object.fromEntries(pending.map((p) => [p.device_id, p.n]));
    const ts = Date.now();

    return res.status(200).json({
      ok: true,
      count: devices.length,
      online: devices.filter((d) => ts - Number(d.last_seen || 0) < 6 * 3600 * 1000).length,
      devices: devices.map((d) => ({
        ...d,
        online: ts - Number(d.last_seen || 0) < 6 * 3600 * 1000,
        pending: pendingBy[d.id] || 0,
        apps: (byDevice[d.id] || []).map((a) => ({ package: a.package, version: a.version, ts: a.ts }))
      })),
      events
    });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
