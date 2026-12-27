/**
 * GET /api/config — remote config для GSP и хаба.
 * Здесь же лежит kill-switch: если выкатить {"killSwitch": true},
 * приложение показывает экран блокировки вместо каталога.
 *
 * Значения можно переопределять переменными окружения Vercel без деплоя кода.
 */
export default function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  return res.status(200).json({
    version: 1,
    killSwitch: process.env.KILL_SWITCH === '1',
    minGspVersionCode: Number(process.env.MIN_GSP_VERSION_CODE || 1),
    features: {
      catalog_prefetch: true,
      update_all: true,
      hot_reload: true
    },
    notice: process.env.GLOBAL_NOTICE || ''
  });
}
