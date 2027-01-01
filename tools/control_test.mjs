/** Сквозной тест пульта: устройство → команда → доставка → подтверждение → публикация. */
import heartbeat from '../vercel/handlers/gsp/heartbeat.js';
import ack from '../vercel/handlers/gsp/ack.js';
import event from '../vercel/handlers/gsp/event.js';
import diag from '../vercel/handlers/gsp/diag.js';
import devices from '../vercel/handlers/admin/devices.js';
import command from '../vercel/handlers/admin/command.js';
import flags from '../vercel/handlers/admin/flags.js';
import publish from '../vercel/handlers/admin/publish.js';

function mkReq(method, body = {}, headers = {}) {
  return { method, body, headers: { 'content-type': 'application/json', ...headers } };
}
function mkRes() {
  const r = {
    code: 200, headers: {}, payload: undefined,
    status(c) { this.code = c; return this; },
    json(p) { this.payload = p; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    end() { return this; }
  };
  return r;
}
const call = async (fn, method, body, headers) => {
  const res = mkRes();
  await fn(mkReq(method, body, headers), res);
  return { code: res.code, body: res.payload };
};

const dev = 'test-device-' + Math.random().toString(36).slice(2, 8);
const log = (name, ok, extra = '') => console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);

let r = await call(heartbeat, 'POST', {
  id: dev, label: 'Pixel 7 · тест', model: 'Pixel 7', android: '15',
  gsp: '2.3.3', hub: '2.0.0', battery: 84, charging: false
});
log('heartbeat регистрирует устройство', r.code === 200 && r.body.ok, `команд: ${r.body.commands?.length ?? '?'}`);

r = await call(diag, 'POST', {
  id: dev, battery: 82, charging: true, android: '15', gsp: '2.3.3',
  metrics: { free_mb: 24500, network: 'wifi' },
  packages: [{ package: 'lol.purple.samsa', version: '1.6.6.17.0' }, { package: 'grp.gs.glink', version: '3.3.20.0.0.0' }]
});
log('diag сохраняет пакеты и метрики', r.code === 200 && r.body.packages === 2);

r = await call(event, 'POST', { deviceId: dev, events: [
  { event: 'app_open', payload: { screen: 'home' } },
  { event: 'install', package: 'lol.purple.highlight', version: '2.3.3.0' }
]});
log('event пишет события и установки', r.code === 200 && r.body.accepted === 2);

r = await call(command, 'POST', { deviceId: dev, kind: 'toast', payload: { text: 'Привет с пульта' } }, { 'x-admin-key': process.env.ADMIN_KEY || '' });
log('command ставит задачу', r.code === 200 && r.body.queued === 1);

r = await call(heartbeat, 'POST', { id: dev, battery: 80 });
const got = r.body.commands?.[0];
log('устройство забирает команду', Boolean(got), got ? `${got.kind}: ${got.payload}` : 'пусто');

r = await call(ack, 'POST', { cmdId: got?.id, ok: true, result: 'показано' });
log('ack закрывает команду', r.code === 200 && r.body.ok);

r = await call(devices, 'GET', {}, { 'x-admin-key': process.env.ADMIN_KEY || '' });
const mine = r.body.devices?.find((d) => d.id === dev);
log('devices видит устройство', Boolean(mine), mine ? `заряд ${mine.battery}%, приложений ${mine.apps.length}` : '');

r = await call(flags, 'POST', { flags: { notice: 'тест', hub_min_code: 9 } }, { 'x-admin-key': process.env.ADMIN_KEY || '' });
log('flags сохраняет переключатели', r.code === 200 && r.body.updated === 2);

r = await call(publish, 'POST', { content: { test: true }, message: 'тест публикации', commit: false }, { 'x-admin-key': process.env.ADMIN_KEY || '' });
log('publish пишет в базу без токена', r.code === 200 && r.body.where === 'db', r.body.note || '');

r = await call(heartbeat, 'POST', { id: dev, blockedByAdmin: true });
log('блокировка устройства отвечает 403', r.code === 403);

console.log(`\nустройство для проверки в админке: ${dev}`);
