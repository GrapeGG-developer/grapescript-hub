/** POST /api/gsp/diag — диагностика устройства: заряд, сеть, пакеты, разрешения. */
import { exec, now } from '../../lib/turso.js';
import { readBody, allowCors, fail } from '../../lib/guard.js';

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const id = String(b.id || '').trim();
  if (!id) return fail(res, 400, 'нужен id');
  const ts = now();
  try {
    await exec(
      `UPDATE devices SET battery = ?, charging = ?, screen_on = ?, android = ?, gsp_version = ?, last_seen = ? WHERE id = ?`,
      [Number(b.battery) || 0, b.charging ? 1 : 0, b.screenOn === false ? 0 : 1,
        b.android || '', b.gsp || '', ts, id]
    );
    for (const [metric, value] of Object.entries(b.metrics || {})) {
      await exec('INSERT INTO telemetry (device_id, ts, metric, value) VALUES (?,?,?,?)',
        [id, ts, String(metric).slice(0, 40), String(value).slice(0, 200)]);
    }
    const pkgs = Array.isArray(b.packages) ? b.packages.slice(0, 200) : [];
    for (const p of pkgs) {
      await exec(
        `INSERT INTO installs (device_id, package, version, ts) VALUES (?,?,?,?)
         ON CONFLICT(device_id, package) DO UPDATE SET version = ?, ts = ?`,
        [id, String(p.package || p.p || ''), String(p.version || p.v || ''), ts,
          String(p.version || p.v || ''), ts]
      );
    }
    return res.status(200).json({ ok: true, packages: pkgs.length });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
