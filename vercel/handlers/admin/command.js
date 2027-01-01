/**
 * POST /api/admin/command — поставить команду устройству или всем сразу.
 * Тело: { deviceId | all: true, kind, payload }
 * kind: toast | open_url | install_apk | uninstall | sync_content | reload_ui |
 *       set_flags | block | unblock | wipe_config | ping
 */
import { exec, one, all, now } from '../../lib/turso.js';
import { readBody, allowCors, adminOk, fail } from '../../lib/guard.js';

const KINDS = new Set(['toast', 'open_url', 'install_apk', 'uninstall', 'sync_content',
  'reload_ui', 'set_flags', 'block', 'unblock', 'wipe_config', 'ping']);

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!adminOk(req)) return fail(res, 401, 'нужен x-admin-key');
  if (req.method !== 'POST') return fail(res, 405, 'только POST');

  const b = readBody(req);
  const kind = String(b.kind || '');
  if (!KINDS.has(kind)) return fail(res, 400, `неизвестная команда: ${kind}`);
  const payload = typeof b.payload === 'string' ? b.payload : JSON.stringify(b.payload || {});

  try {
    let ids = [];
    if (b.all) {
      ids = (await all('SELECT id FROM devices')).map((d) => d.id);
    } else if (b.deviceId) {
      const d = await one('SELECT id FROM devices WHERE id = ?', [b.deviceId]);
      if (!d) return fail(res, 404, 'устройство не найдено');
      ids = [d.id];
    } else {
      return fail(res, 400, 'нужен deviceId или all:true');
    }

    const ts = now();
    for (const id of ids) {
      const id2 = `${kind}-${id.slice(0, 6)}-${ts}-${Math.random().toString(36).slice(2, 6)}`;
      await exec(
        'INSERT INTO commands (id, device_id, kind, payload, status, created) VALUES (?,?,?,?,?,?)',
        [id2, id, kind, payload.slice(0, 4000), 'queued', ts]
      );
      if (kind === 'block') await exec('UPDATE devices SET blocked = 1 WHERE id = ?', [id]);
      if (kind === 'unblock') await exec('UPDATE devices SET blocked = 0 WHERE id = ?', [id]);
    }
    return res.status(200).json({ ok: true, queued: ids.length, devices: ids });
  } catch (e) {
    return fail(res, 500, e.message);
  }
}
