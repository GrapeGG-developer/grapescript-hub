/**
 * Локальный сервер пульта для разработки и скриншотов.
 * Поднимает те же обработчики, что Vercel, но на одном порту — с живой Turso.
 *
 *   node tools/dev_api.mjs          # порт 8100
 *   PORT=9000 node tools/dev_api.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const here = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.dirname(here);

// креды: env → ~/.turso.json
if (!process.env.TURSO_DB_URL) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.turso.json'), 'utf8'));
    process.env.TURSO_DB_URL = cfg.url;
    process.env.TURSO_TOKEN = cfg.token;
  } catch { /* пусто */ }
}
if (!process.env.GITHUB_TOKEN) {
  try { process.env.GITHUB_TOKEN = fs.readFileSync(path.join(process.env.HOME, '.gh_token'), 'utf8').trim(); } catch {}
}
process.env.ADMIN_KEY = process.env.ADMIN_KEY || '';

const ROUTES = {
  '/api/config': '../vercel/handlers/config.js',
  '/api/models': '../vercel/handlers/models.js',
  '/api/chat': '../vercel/handlers/chat.js',
  '/api/gsp/heartbeat': '../vercel/handlers/gsp/heartbeat.js',
  '/api/gsp/ack': '../vercel/handlers/gsp/ack.js',
  '/api/gsp/event': '../vercel/handlers/gsp/event.js',
  '/api/gsp/diag': '../vercel/handlers/gsp/diag.js',
  '/api/admin/devices': '../vercel/handlers/admin/devices.js',
  '/api/admin/command': '../vercel/handlers/admin/command.js',
  '/api/admin/flags': '../vercel/handlers/admin/flags.js',
  '/api/admin/knowledge': '../vercel/handlers/admin/knowledge.js',
  '/api/admin/models': '../vercel/handlers/admin/models.js',
  '/api/admin/publish': '../vercel/handlers/admin/publish.js',
  '/api/admin/release': '../vercel/handlers/admin/release.js'
};

const handlers = {};
for (const [route, file] of Object.entries(ROUTES)) {
  handlers[route] = (await import(path.join(here, file))).default;
}

const STATIC = {
  '/': ['admin/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['admin/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['admin/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['admin/style.css', 'text/css; charset=utf-8']
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://local');
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(obj));
  };

  // упрощённый res для хендлеров
  const shim = {
    status(c) { res.statusCode = c; return shim; },
    json(o) { json(res.statusCode || 200, o); return shim; },
    setHeader(k, v) { res.setHeader(k, v); },
    end() { res.end(); return shim; }
  };

  if (handlers[u.pathname]) {
    let body = '';
    for await (const chunk of req) body += chunk;
    const reqShim = {
      method: req.method,
      headers: req.headers,
      body: body ? (() => { try { return JSON.parse(body); } catch { return body; } })() : {}
    };
    try { await handlers[u.pathname](reqShim, shim); }
    catch (e) { json(500, { ok: false, error: e.message }); }
    return;
  }

  if (STATIC[u.pathname]) {
    const [file, type] = STATIC[u.pathname];
    try {
      const data = fs.readFileSync(path.join(root, file));
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(data);
    } catch {
      json(404, { ok: false, error: 'нет ' + file });
    }
    return;
  }
  json(404, { ok: false, error: 'неизвестный путь ' + u.pathname });
});

const port = Number(process.env.PORT || 8100);
server.listen(port, '0.0.0.0', () => console.log(`пульт (dev): http://127.0.0.1:${port}`));
