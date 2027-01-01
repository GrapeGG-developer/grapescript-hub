/** Проверка модельной фабрики: создание семейства, знания, чат, инструменты. */
import models from '../vercel/handlers/admin/models.js';
import knowledge from '../vercel/handlers/admin/knowledge.js';
import chatApi from '../vercel/handlers/chat.js';
import publicModels from '../vercel/handlers/models.js';

const mk = (m, b = {}) => ({ method: m, body: b, headers: { 'content-type': 'application/json' }, query: {} });
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(p) { this.p = p; return this; }, setHeader() {}, end() { return this; } });
const call = async (fn, m, b) => { const r = res(); await fn(mk(m, b), r); return { code: r.code, ...(r.p || {}) }; };
const log = (n, ok, extra = '') => console.log(`${ok ? '✓' : '✗'} ${n}${extra ? ' — ' + extra : ''}`);

let r = await call(models, 'POST', {
  name: 'Grape One', family: 'Grape Core', glyph: 'G1', color: '#a78bfa',
  tagline: 'Домашняя модель GrapeScript',
  system_prompt: 'Ты — Grape One, ассистент экосистемы GrapeScript. Отвечай по-русски, коротко.',
  tools: true, published: true, temperature: 0.5
});
log('создано семейство', r.code === 200 && r.ok, r.model?.id);
const id = r.model?.id;

r = await call(publicModels, 'GET');
log('опубликованная модель видна в хабе', r.models?.some((m) => m.id === id), `всего: ${r.models?.length}`);

r = await call(knowledge, 'POST', {
  modelId: id, title: 'О компании',
  text: 'GrapeScript — компания, основанная в ноябре 2025. Делает приложения без трекеров. 1% выручки идёт в образование. Хаб — центр экосистемы, GSP — обязательный плагин.'
});
log('знания загружены', r.code === 200 && r.ok, `${r.chars} символов`);

r = await call(knowledge, 'POST', { modelId: id, title: 'ROADMAP', url: 'https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/ROADMAP.md' });
log('знания подхвачены из интернета', r.code === 200 && r.ok, r.source || r.error);

r = await call(chatApi, 'POST', { modelId: id, messages: [{ role: 'user', content: 'Когда основана GrapeScript и что такое GSP? Одним абзацем.' }], session: 'test' });
log('чат отвечает', r.code === 200 && r.ok && r.answer?.length > 40, (r.answer || r.error || '').slice(0, 140).replace(/\n/g, ' '));
console.log('   знания в контексте:', r.knowledge);

r = await call(chatApi, 'POST', { modelId: id, messages: [{ role: 'user', content: 'Прочитай страницу https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/CHANGELOG.md и скажи, какая последняя версия хаба. Только версия.' }], session: 'test' });
log('агент сходил в интернет', r.ok && (r.usedTools?.length > 0), `инструменты: ${(r.usedTools || []).join(', ') || 'нет'}`);
console.log('   ответ:', (r.answer || '').slice(0, 160).replace(/\n/g, ' '));

r = await call(chatApi, 'POST', { modelId: 'нет-такой', messages: [{ role: 'user', content: 'привет' }] });
log('неопубликованная модель не отвечает', r.code === 404);
