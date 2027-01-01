/**
 * Единая точка входа API пульта (gateway).
 *
 * Vercel на Hobby разрешает не больше 12 serverless-функций, поэтому все
 * обработчики живут в vercel/handlers/** и вызываются отсюда по пути.
 *
 *   /api/config            → handlers/config.js
 *   /api/gsp/heartbeat     → handlers/gsp/heartbeat.js
 *   /api/admin/devices     → handlers/admin/devices.js
 */
import { allowCors } from '../lib/guard.js';

import activate from '../handlers/activate.js';
import config from '../handlers/config.js';
import events from '../handlers/events.js';
import chat from '../handlers/chat.js';
import models from '../handlers/models.js';
import gspHeartbeat from '../handlers/gsp/heartbeat.js';
import gspAck from '../handlers/gsp/ack.js';
import gspEvent from '../handlers/gsp/event.js';
import gspDiag from '../handlers/gsp/diag.js';
import adminDevices from '../handlers/admin/devices.js';
import adminCommand from '../handlers/admin/command.js';
import adminFlags from '../handlers/admin/flags.js';
import adminKnowledge from '../handlers/admin/knowledge.js';
import adminModels from '../handlers/admin/models.js';
import adminPublish from '../handlers/admin/publish.js';
import adminRelease from '../handlers/admin/release.js';
import adminCode from '../handlers/admin/code.js';
import adminDistill from '../handlers/admin/distill.js';
import image from '../handlers/image.js';
import research from '../handlers/research.js';

const ROUTES = {
  'activate': activate,
  'config': config,
  'events': events,
  'chat': chat,
  'models': models,
  'gsp/heartbeat': gspHeartbeat,
  'gsp/ack': gspAck,
  'gsp/event': gspEvent,
  'gsp/diag': gspDiag,
  'admin/devices': adminDevices,
  'admin/command': adminCommand,
  'admin/flags': adminFlags,
  'admin/knowledge': adminKnowledge,
  'admin/models': adminModels,
  'admin/publish': adminPublish,
  'admin/release': adminRelease,
  'admin/code': adminCode,
  'admin/distill': adminDistill,
  'image': image,
  'research': research
};

export default async function handler(req, res) {
  allowCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  // vercel.json переписывает /api/<путь> → /api/gateway?p=<путь>
  const raw = req.query?.p ?? req.query?.route;
  const key = (Array.isArray(raw) ? raw.join('/') : String(raw || ''))
    .replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.js$/, '');
  const fn = ROUTES[key];

  if (!fn) {
    return res.status(404).json({
      ok: false,
      error: `нет маршрута /api/${key}`,
      available: Object.keys(ROUTES).sort()
    });
  }
  try {
    return await fn(req, res);
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
