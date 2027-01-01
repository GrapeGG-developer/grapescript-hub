/** POST /api/gsp/event — события и метрики устройства. */
import { exec, now } from '../../lib/turso.js';
import { readBody, allowCors, fail } from '../../lib/guard.js';

const MAX = 100;

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const id = String(b.deviceId || b.id || '').trim();
  if (!id) return fail(res, 400, 'нужен deviceId');

  const events = Array.isArray(b.events) ? b.events.slice(0, MAX) : [];
  const ts = now();
  try {
    for (const e of events) {
      const name = String(e.event || e.name || 'unknown').slice(0, 80);
      const payload = typeof e.payload === 'string' ? e.payload : JSON.stringify(e.payload ?? e.props ?? {});
      await exec('INSERT INTO events (ts, device_id, event, payload) VALUES (?,?,?,?)',
        [e.ts ? Number(e.ts) : ts, id, name, payload.slice(0, 4000)]);
      if (name === 'battery' && e.value !== undefined) {
        await exec('INSERT INTO telemetry (device_id, ts, metric, value) VALUES (?,?,?,?)',
          [id, ts, 'battery', String(e.value)]);
      }
      if (name === 'install' && e.package) {
        await exec(
          `INSERT INTO installs (device_id, package, version, ts) VALUES (?,?,?,?)
           ON CONFLICT(device_id, package) DO UPDATE SET version = ?, ts = ?`,
          [id, String(e.package), String(e.version || ''), ts, String(e.version || ''), ts]
        );
      }
    }
    return res.status(200).json({ ok: true, accepted: events.length });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
