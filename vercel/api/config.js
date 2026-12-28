/**
 * GET /api/config — remote config для GSP и хаба.
 * Здесь же лежит kill-switch: если выкатить {"killSwitch": true},
 * приложение показывает экран блокировки вместо каталога.
 *
 * Значения можно переопределять переменными окружения Vercel без деплоя кода.
 */
import { all } from '../lib/turso.js';

async function dbFlags() {
  try {
    const rows = await all('SELECT key, value FROM flags');
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  const flags = await dbFlags();
  return res.status(200).json({
    version: 1,
    killSwitch: process.env.KILL_SWITCH === '1',
    minGspVersionCode: Number(process.env.MIN_GSP_VERSION_CODE || 1),
    features: {
      catalog_prefetch: true,
      update_all: true,
      hot_reload: true
    },
    notice: flags.notice || process.env.GLOBAL_NOTICE || '',
    killSwitch: flags.killSwitch === 'true' || flags.killSwitch === '1' || process.env.KILL_SWITCH === '1',
    controls: {
      hub_min_code: Number(flags.hub_min_code || process.env.MIN_HUB_VERSION_CODE || 0),
      gsp_min_code: Number(flags.gsp_min_code || process.env.MIN_GSP_VERSION_CODE || 1),
      admin_api: '/api/admin',
      devices: '/api/gsp/heartbeat'
    },
    remote: flags
  });
}
