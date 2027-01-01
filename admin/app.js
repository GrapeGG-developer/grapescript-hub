/* GSP Admin — пульт GrapeScript.
   Без фреймворков: состояние + рендер строк, события через делегирование. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (name) => `<svg><use href="#i-${name}"/></svg>`;
  const plural = (n, forms) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  };
  const nf = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

  const state = {
    tab: 'dash',
    devices: [],
    events: [],
    flags: {},
    models: [],
    knowledge: {},
    content: null,
    dirty: false,
    screen: { name: 'root', param: null },
    loadedAt: 0
  };

  const store = {
    get: (k, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
  };

  // В браузере — тот же origin; в APK адрес подставляет оболочка (window.__API_BASE__).
  const apiBase = () => (store.get('apiBase') || window.__API_BASE__ || 'https://grapescript-control.vercel.app').replace(/\/+$/, '');
  const adminKey = () => store.get('adminKey') || '';
  const contentUrl = () => store.get('contentUrl') ||
    'https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/hub/content.json';

  // ------------------------------------------------------------- сеть

  async function api(path, opts = {}) {
    const res = await fetch(apiBase() + path, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(adminKey() ? { 'x-admin-key': adminKey() } : {}),
        ...(opts.headers || {})
      }
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  }

  function toast(msg, ms = 2600) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  async function loadDevices() {
    try {
      const d = await api('/api/admin/devices');
      state.devices = d.devices || [];
      state.events = d.events || [];
      state.loadedAt = Date.now();
    } catch (e) {
      state.devices = [];
      state.error = e.message;
    }
  }

  async function loadFlags() {
    try {
      const d = await api('/api/admin/flags');
      state.flags = d.flags || {};
    } catch (e) { state.flags = {}; }
  }

  async function loadModels() {
    try {
      const d = await api('/api/admin/models');
      state.models = d.models || [];
    } catch (e) { state.models = []; state.modelsError = e.message; }
  }

  async function loadContent() {
    try {
      const res = await fetch(contentUrl() + '?t=' + Date.now());
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.content = await res.json();
    } catch (e) {
      try {
        const local = await fetch('content.json?t=' + Date.now());
        state.content = local.ok ? await local.json() : null;
        if (state.content) state.contentOffline = true;
      } catch { state.content = null; }
    }
  }

  // ---------------------------------------------------------- экраны

  const TITLES = {
    root: ['Устройства', 'GSP под контролем'],
    device: ['Устройство', ''],
    newsEdit: ['Новость', 'редактор'],
    appEdit: ['Проект', 'редактор'],
    releaseNew: ['Релиз', 'выпуск']
  };

  function screenHead(title, sub) {
    return `<h1>${esc(title)}</h1><p class="lead">${esc(sub)}</p>`;
  }

  function ago(ts) {
    if (!ts) return '—';
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 90) return 'только что';
    if (s < 3600) return `${Math.round(s / 60)} мин назад`;
    if (s < 86400) return `${Math.round(s / 3600)} ч назад`;
    return `${Math.round(s / 86400)} дн назад`;
  }

  // --- пульт

  function pvDash() {
    const d = state.devices;
    const online = d.filter((x) => x.online).length;
    const apps = d.reduce((n, x) => n + (x.apps?.length || 0), 0);
    const pending = d.reduce((n, x) => n + (x.pending || 0), 0);

    return `
    ${screenHead('Пульт', state.error ? `Нет связи с API: ${state.error}` : `Обновлено ${ago(state.loadedAt)}${apiBase() ? ' · ' + apiBase().replace(/^https?:\/\//, '') : ''}`)}
    <div class="tiles">
      <div class="tile wide">
        <div class="g">${ico('devices')}</div>
        <div><div class="n">${d.length} ${plural(d.length, ['устройство','устройства','устройств'])} · ${online} онлайн</div>
          <div class="s">${apps} установленных приложений экосистемы · ${pending} команд в очереди</div></div>
      </div>
      <div class="tile" data-act="broadcast-toast"><div class="g">${ico('bolt')}</div>
        <div class="n">Всем тост</div><div class="s">сообщение на все GSP</div></div>
      <div class="tile" data-act="broadcast-sync"><div class="g">${ico('refresh')}</div>
        <div class="n">Синхронизация</div><div class="s">заставить хабы обновить контент</div></div>
    </div>
    <p class="lead" style="margin:16px 2px 8px">Устройства</p>
    ${d.length ? `<div class="tiles">${d.map((x) => `
      <div class="tile ${x.online ? '' : 'off'}" data-act="device" data-id="${esc(x.id)}">
        <span class="dot"></span>
        <div class="g">${esc((x.model || 'GS').slice(0, 2).toUpperCase())}</div>
        <div class="n">${esc(x.label || x.model || 'Без имени')}</div>
        <div class="s">${esc(x.gsp_version || 'GSP ?')} · ${x.battery}%${x.charging ? ' ⚡' : ''}<br>${ago(x.last_seen)}</div>
      </div>`).join('')}</div>`
      : `<div class="card empty">Пока ни одного устройства.<br>Поставь GSP 1.1.0 — он сам появится здесь.</div>`}
    ${state.events.length ? `
      <p class="lead" style="margin:16px 2px 8px">Последние события</p>
      <div class="card">${state.events.slice(0, 8).map((e) => `
        <div class="row"><b>${esc(e.event)}</b>
          <span class="right">${ago(e.ts)}</span></div>`).join('')}</div>` : ''}`;
  }

  // --- устройство

  function pvDevice(id) {
    const d = state.devices.find((x) => x.id === id);
    if (!d) return screenHead('Устройство', 'не найдено') + `<button class="btn ghost block" data-act="back">Назад</button>`;
    const cmds = [
      ['ping', 'Пинг', {}],
      ['sync_content', 'Синхронизировать контент', {}],
      ['reload_ui', 'Перезагрузить интерфейс', {}]
    ];
    return `
    <button class="icon-btn" data-act="back" style="margin:2px 0 10px">${ico('back')}</button>
    ${screenHead(d.label || d.model || 'Устройство', `${d.model || ''} · Android ${d.android || '?'} · ${d.online ? 'онлайн' : 'офлайн'}`)}
    <div class="card">
      <div class="row"><b>Заряд</b><span class="right">${d.battery}%${d.charging ? ' · заряжается' : ''}</span></div>
      <div class="row"><b>GSP</b><span class="right">${esc(d.gsp_version || '—')}</span></div>
      <div class="row"><b>Последний контакт</b><span class="right">${ago(d.last_seen)}</span></div>
      <div class="row"><b>IP</b><span class="right mono">${esc(d.ip || '—')}</span></div>
      <div class="row"><b>Статус</b><span class="right">${d.blocked ? '<span class="chip bad">отключено</span>' : '<span class="chip ok">активно</span>'}</span></div>
    </div>

    <div class="card">
      <b style="font-size:13px">Приложения на устройстве (${d.apps?.length || 0})</b>
      ${(d.apps || []).slice(0, 12).map((a) => `
        <div class="row"><b class="mono">${esc(a.package)}</b><span class="right">${esc(a.version)}</span></div>`).join('') ||
        '<div class="empty">данных пока нет — придут с диагностикой</div>'}
    </div>

    <div class="card">
      <b style="font-size:13px">Быстрые команды</b>
      <div class="btn-row">
        ${cmds.map(([kind, label]) => `<button class="btn ghost" data-act="cmd" data-kind="${kind}" data-id="${esc(d.id)}">${esc(label)}</button>`).join('')}
        <button class="btn ghost" data-act="cmd-toast" data-id="${esc(d.id)}">Тост…</button>
        <button class="btn ghost" data-act="cmd-url" data-id="${esc(d.id)}">Открыть URL…</button>
        <button class="btn ghost" data-act="cmd-install" data-id="${esc(d.id)}">Установить APK…</button>
      </div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn ${d.blocked ? '' : 'bad'}" data-act="cmd" data-kind="${d.blocked ? 'unblock' : 'block'}" data-id="${esc(d.id)}">
          ${d.blocked ? 'Разблокировать' : 'Отключить устройство'}</button>
        <button class="btn bad" data-act="danger" data-kind="wipe_config" data-id="${esc(d.id)}">Сбросить конфиг</button>
      </div>
    </div>`;
  }

  // --- контент

  function pvContent() {
    const c = state.content;
    if (!c) return screenHead('Контент', 'не удалось загрузить content.json') +
      `<button class="btn ghost block" data-act="reload-content">Попробовать снова</button>`;
    const news = c.news || [];
    const releases = c.releases || [];
    const apps = [...(c.android || []), ...(c.desktop || [])];
    return `
    ${screenHead('Контент', `${news.length} новостей · ${releases.length} версий · ${apps.length} проектов${state.contentOffline ? ' · встроенная копия' : ''}`)}
    <div class="tiles">
      <div class="tile" data-act="new-news"><div class="g">${ico('plus')}</div><div class="n">Новость</div><div class="s">заголовок, текст, тег</div></div>
      <div class="tile" data-act="new-release"><div class="g">${ico('upload')}</div><div class="n">Релиз</div><div class="s">тег, файлы, заметки</div></div>
      <div class="tile wide" data-act="publish"><div class="g">${ico('send')}</div>
        <div><div class="n">Опубликовать изменения${state.dirty ? ' · есть правки' : ''}</div>
          <div class="s">коммит в GitHub, при ошибке — черновик в базе</div></div></div>
    </div>

    <p class="lead" style="margin:16px 2px 8px">Новости</p>
    <div class="card">${news.length ? news.map((n, i) => `
      <div class="row">
        <div><b>${esc(n.title)}</b><span>${esc(n.date || '')} · ${esc(n.tag || '')}</span></div>
        <span class="right"><button class="icon-btn" data-act="edit-news" data-i="${i}">${ico('edit')}</button>
          <button class="icon-btn" data-act="del-news" data-i="${i}">${ico('trash')}</button></span>
      </div>`).join('') : '<div class="empty">пока пусто</div>'}</div>

    <p class="lead" style="margin:16px 2px 8px">Проекты в каталоге</p>
    <div class="card">${apps.slice(0, 10).map((a) => `
      <div class="row">
        <div><b>${esc(a.name)}</b><span>${esc(a.version || '')} · ${esc(a.packageName || a.kind || 'проект')}</span></div>
        <span class="right"><button class="icon-btn" data-act="edit-app" data-id="${esc(a.id)}">${ico('edit')}</button></span>
      </div>`).join('')}
      ${apps.length > 10 ? `<div class="row"><span>и ещё ${apps.length - 10}…</span></div>` : ''}</div>`;
  }

  function sheetForm(title, fields, onSave, extra = '') {
    const body = fields.map((f) => {
      const val = esc(f.value ?? '');
      if (f.type === 'area') return `<label>${esc(f.label)}</label><textarea name="${f.name}" placeholder="${esc(f.ph || '')}">${val}</textarea>`;
      if (f.type === 'select') return `<label>${esc(f.label)}</label><select name="${f.name}">${f.options.map((o) =>
        `<option value="${esc(o)}"${o === f.value ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
      return `<label>${esc(f.label)}</label><input name="${f.name}" value="${val}" placeholder="${esc(f.ph || '')}">`;
    }).join('');
    openSheet(`
      <div class="sheet-title">${esc(title)}</div>
      <form id="f">${body}${extra}
        <div class="btn-row" style="margin-top:16px">
          <button class="btn" type="submit">Сохранить</button>
          <button class="btn ghost" type="button" data-act="close-sheet">Отмена</button>
        </div>
      </form>`);
    $('#f').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(ev.target).entries());
      onSave(data);
      closeSheet();
    });
  }

  function pvNewsEdit(i) {
    const n = (state.content?.news || [])[i] || {};
    setTimeout(() => sheetForm(i >= 0 ? 'Правка новости' : 'Новая новость', [
      { name: 'title', label: 'Заголовок', value: n.title || '', ph: 'Что случилось' },
      { name: 'lead', label: 'Лид', value: n.lead || '', ph: 'Одно предложение для плитки' },
      { name: 'body', label: 'Текст', type: 'area', value: n.body || '', ph: 'Абзацы через пустую строку' },
      { name: 'tag', label: 'Тег', value: n.tag || 'Новости', ph: 'Обновление' },
      { name: 'date', label: 'Дата', value: n.date || new Date().toISOString().slice(0, 10) },
      { name: 'accent', label: 'Акцент', value: n.accent || '#a78bfa', ph: '#a78bfa' },
      { name: 'image', label: 'Картинка (URL)', value: n.image || '', ph: 'необязательно' }
    ], (d) => {
      const c = state.content;
      const item = {
        id: n.id || 'news-' + Date.now().toString(36),
        date: d.date, tag: d.tag, title: d.title, lead: d.lead,
        accent: d.accent, body: d.body, ...(d.image ? { image: d.image } : {})
      };
      if (i >= 0) c.news[i] = item; else (c.news ||= []).unshift(item);
      state.dirty = true;
      toast(i >= 0 ? 'Новость изменена — не забудь опубликовать' : 'Новость добавлена');
      render();
    }), 30);
  }

  function pvAppEdit(id) {
    const c = state.content;
    const all = [...(c?.android || []), ...(c?.desktop || [])];
    const a = all.find((x) => x.id === id) || {};
    setTimeout(() => sheetForm('Правка проекта: ' + (a.name || ''), [
      { name: 'name', label: 'Название', value: a.name || '' },
      { name: 'version', label: 'Версия', value: a.version || '' },
      { name: 'desc', label: 'Описание', type: 'area', value: a.desc || '' },
      { name: 'tags', label: 'Теги через запятую', value: (a.tags || []).join(', ') },
      { name: 'url', label: 'Ссылка на APK или сайт', value: a.url || '' },
      { name: 'badge', label: 'Бейдж', value: a.badge || '', ph: 'необязательно' }
    ], (d) => {
      const list = (c.android || []).some((x) => x.id === id) ? c.android : c.desktop;
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) {
        list[i] = { ...list[i], ...d, tags: d.tags.split(',').map((s) => s.trim()).filter(Boolean) };
        state.dirty = true;
        toast('Проект обновлён');
        render();
      }
    }), 30);
  }

  function pvReleaseNew() {
    setTimeout(() => sheetForm('Выпуск релиза', [
      { name: 'tag', label: 'Тег', value: 'v' + (state.content?.releases?.[0]?.version || '2.0.0').replace(/^v/, ''), ph: 'v2.0.0' },
      { name: 'name', label: 'Название', value: 'GrapeScript Hub', ph: 'как назвать релиз' },
      { name: 'notes', label: 'Что нового', type: 'area', ph: 'по пункту на строку' },
      { name: 'assetName', label: 'Имя файла', value: 'GrapeScriptHub-2.0.0.apk' },
      { name: 'assetUrl', label: 'URL файла для загрузки', ph: 'https://…/GrapeScriptHub-2.0.0.apk' }
    ], async (d) => {
      const assets = d.assetUrl ? [{ name: d.assetName, url: d.assetUrl }] : [];
      toast('Выпускаю релиз…', 6000);
      try {
        const r = await api('/api/admin/release', {
          method: 'POST',
          body: JSON.stringify({ tag: d.tag, name: d.name, notes: d.notes, assets })
        });
        toast(`Релиз ${r.tag} готов: ${(r.uploaded || []).join(', ') || 'без файлов'}`);
      } catch (e) { toast('Ошибка: ' + e.message, 5000); }
    }), 30);
  }

  // --- модели

  function pvModels() {
    const list = state.models;
    return `
    ${screenHead('Модели', `${list.length} семейств · обучаются знаниями и промптом${state.modelsError ? ' · ' + state.modelsError : ''}`)}
    <div class="tiles">
      <div class="tile" data-act="new-model"><div class="g">${ico('plus')}</div>
        <div class="n">Новое семейство</div><div class="s">имя, логотип, характер</div></div>
      <div class="tile" data-act="provider"><div class="g">${ico('bolt')}</div>
        <div class="n">Провайдер</div><div class="s">ключ и адрес модели</div></div>
    </div>
    ${list.length ? list.map((m) => `
      <div class="card" style="margin-top:12px">
        <div style="display:flex;gap:12px;align-items:center">
          <div class="g" style="width:44px;height:44px;border-radius:13px;display:grid;place-items:center;
            font-weight:800;font-size:13px;color:#170a33;background:linear-gradient(150deg,${esc(m.color || '#a78bfa')},#6d4bd8)">${esc(m.glyph || 'AI')}</div>
          <div style="flex:1">
            <b style="font-size:15px">${esc(m.name)}</b>
            <div class="lead" style="margin:2px 0 0">${esc(m.family || '')} · ${esc(m.backend || '')}</div>
          </div>
          <button class="chip ${m.published ? 'ok' : ''}" data-act="model-publish" data-id="${esc(m.id)}" data-on="${m.published ? 1 : 0}">
            ${m.published ? 'в эфире' : 'черновик'}</button>
        </div>
        <div class="lead" style="margin:10px 0 0">${esc(m.tagline || '—')}</div>
        <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
          <span class="chip acc">${m.knowledge || 0} ${plural(m.knowledge || 0, ['знание','знания','знаний'])}</span>
          <span class="chip">${m.tools ? 'сеть' : 'офлайн'}</span>
          <span class="chip">t° ${m.temperature}</span>
        </div>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn ghost" data-act="edit-model" data-id="${esc(m.id)}">Править</button>
          <button class="btn ghost" data-act="model-knowledge" data-id="${esc(m.id)}">Знания</button>
          <button class="btn ghost" data-act="model-test" data-id="${esc(m.id)}">Проверить</button>
          <button class="btn bad" data-act="del-model" data-id="${esc(m.id)}">Удалить</button>
        </div>
      </div>`).join('') : `<div class="card empty">Моделей пока нет. Создай первое семейство — оно сразу появится в хабе в разделе «Эксперименты».</div>`}`;
  }

  function modelForm(m = {}) {
    sheetForm(m.id ? 'Правка семейства' : 'Новое семейство', [
      { name: 'name', label: 'Название', value: m.name || '', ph: 'Grape One' },
      { name: 'family', label: 'Семейство', value: m.family || 'Grape Core' },
      { name: 'glyph', label: 'Логотип (2 буквы)', value: m.glyph || 'G1' },
      { name: 'color', label: 'Цвет', value: m.color || '#a78bfa' },
      { name: 'tagline', label: 'Подпись', value: m.tagline || '', ph: 'чем она особенная' },
      { name: 'system_prompt', label: 'Характер и правила', type: 'area', value: m.system_prompt || '',
        ph: 'Ты — … Отвечай … Никогда не …' },
      { name: 'backend', label: 'Модель-основа', value: m.backend || '' , ph: 'пусто = из настроек провайдера' },
      { name: 'temperature', label: 'Температура', value: String(m.temperature ?? 0.7) },
      { name: 'max_tokens', label: 'Лимит ответа (токены)', value: String(m.max_tokens ?? 700) },
      { name: 'tools', label: 'Доступ в интернет', type: 'select', value: m.tools ? 'да' : 'нет', options: ['да', 'нет'] },
      { name: 'published', label: 'Публикация', type: 'select', value: m.published ? 'да' : 'нет', options: ['нет', 'да'] }
    ], async (d) => {
      try {
        await api('/api/admin/models', {
          method: 'POST',
          body: JSON.stringify({
            id: m.id, name: d.name, family: d.family, glyph: d.glyph, color: d.color,
            tagline: d.tagline, system_prompt: d.system_prompt, backend: d.backend,
            temperature: Number(d.temperature), max_tokens: Number(d.max_tokens),
            tools: d.tools === 'да', published: d.published === 'да'
          })
        });
        await loadModels();
        toast('Семейство сохранено');
        render();
      } catch (e) { toast('Ошибка: ' + e.message, 4500); }
    });
  }

  // --- матрица приложений

  function pvApps() {
    const d = state.devices;
    const pkgs = new Map();
    for (const dev of d) for (const a of dev.apps || []) {
      if (!pkgs.has(a.package)) pkgs.set(a.package, { package: a.package, versions: {} });
      pkgs.get(a.package).versions[dev.id] = a.version;
    }
    const rows = [...pkgs.values()].sort((a, b) => a.package.localeCompare(b.package));
    return `
    ${screenHead('Приложения', `пакет × устройство · ${rows.length} пакетов на ${d.length} устройствах`)}
    ${rows.length ? `<div class="card" style="overflow-x:auto">
      <table class="matrix">
        <tr><th>Пакет</th>${d.map((x) => `<th>${esc((x.label || x.model || 'dev').slice(0, 10))}</th>`).join('')}</tr>
        ${rows.map((r) => `<tr><td class="mono">${esc(r.package.replace(/^(com|grp|net|gpr|lol)\./, ''))}</td>
          ${d.map((x) => {
            const v = r.versions[x.id];
            return `<td class="${v ? 'v' : 'none'}">${v ? esc(v) : '—'}</td>`;
          }).join('')}</tr>`).join('')}
      </table></div>`
      : `<div class="card empty">Данных пока нет: устройства пришлют список пакетов после первой диагностики.</div>`}
    <div class="card">
      <b style="font-size:13px">Массовые действия</b>
      <div class="btn-row">
        <button class="btn ghost" data-act="broadcast-sync">Синхронизировать контент</button>
        <button class="btn ghost" data-act="broadcast-toast">Тост всем</button>
      </div>
    </div>`;
  }

  // --- флаги

  function pvFlags() {
    const f = state.flags;
    const rows = [
      ['killSwitch', 'Стоп-кран', 'блокирует хаб и GSP целиком', 'bool'],
      ['desktopTab', 'Раздел ПК', 'показывать проекты для ПК', 'bool'],
      ['localStats', 'Локальная аналитика', 'счётчики на устройстве', 'bool'],
      ['notice', 'Объявление', 'показывается вместо каталога при стоп-кране', 'text'],
      ['hub_min_code', 'Минимальная версия хаба', 'code, ниже — экран «обновиться»', 'text']
    ];
    return `
    ${screenHead('Флаги', 'меняются без релиза — приложение читает их при запуске')}
    <div class="card">
      ${rows.map(([key, title, hint, type]) => {
        const val = f[key] ?? '';
        if (type === 'bool') {
          const on = val === 'true' || val === '1';
          return `<div class="row"><div><b>${esc(title)}</b><span>${esc(hint)}</span></div>
            <span class="right"><button class="chip ${on ? 'ok' : ''}" data-act="flag-toggle" data-key="${key}" data-on="${on}">
              ${on ? 'включено' : 'выключено'}</button></span></div>`;
        }
        return `<div class="row"><div><b>${esc(title)}</b><span>${esc(hint)}</span></div>
          <span class="right"><button class="chip" data-act="flag-set" data-key="${key}">${esc(val || 'задать')}</button></span></div>`;
      }).join('')}
    </div>
    <p class="lead">Флаги из базы: <span class="mono">${esc(Object.keys(f).join(', ') || 'пусто')}</span></p>`;
  }

  // --- настройки

  function pvSettings() {
    const ok = !state.error;
    return `
    ${screenHead('Настройки', 'адрес пульта и доступ')}
    <div class="card">
      <label>Адрес API</label>
      <input id="set-api" value="${esc(apiBase())}" placeholder="https://grapescript-hub.vercel.app">
      <label>Ключ админа (ADMIN_KEY)</label>
      <input id="set-key" value="${esc(adminKey())}" placeholder="пусто = без ключа">
      <label>Адрес content.json</label>
      <input id="set-content" value="${esc(contentUrl())}">
      <div class="btn-row" style="margin-top:14px">
        <button class="btn" data-act="save-settings">Сохранить</button>
        <button class="btn ghost" data-act="refresh">Проверить связь</button>
      </div>
    </div>
    ${window.Native ? `<div class="card">
      <b style="font-size:13px">GSP на этом телефоне</b>
      <p class="lead" id="gsp-state">проверяю…</p>
      <div class="btn-row">
        <button class="btn" data-act="open-gsp">Открыть настройки GSP</button>
      </div>
    </div>` : ''}
    <div class="card">
      <div class="row"><b>Связь с пультом</b><span class="right">${ok ? '<span class="chip ok">ок</span>' : '<span class="chip bad">нет</span>'}</span></div>
      <div class="row"><b>Устройств в базе</b><span class="right">${state.devices.length}</span></div>
      <div class="row"><b>Провайдер моделей</b><span class="right">${state.flags.provider_base ? '<span class="chip ok">настроен</span>' : '<span class="chip warn">нет ключа</span>'}</span></div>
      <div class="row"><b>Флагов</b><span class="right">${Object.keys(state.flags).length}</span></div>
    </div>
    <p class="lead">Команды выполняются в приложении GSP на телефоне. Опасные действия требуют подтверждения словом.</p>`;
  }

  // ------------------------------------------------------------ рендер

  function render() {
    const v = $('#view');
    const s = state.screen;
    let html = '';
    if (s.name === 'device') html = pvDevice(s.param);
    else if (state.tab === 'dash') html = pvDash();
    else if (state.tab === 'content') html = pvContent();
    else if (state.tab === 'models') html = pvModels();
    else if (state.tab === 'apps') html = pvApps();
    else if (state.tab === 'flags') html = pvFlags();
    else html = pvSettings();
    v.innerHTML = html;
    if (window.Native && state.tab === 'settings') {
      setTimeout(() => {
        const el = $('#gsp-state');
        if (!el) return;
        try {
          const st = JSON.parse(window.Native.gspStatus() || '{}');
          el.textContent = st.installed ? `установлен · v${st.version}` : 'не установлен';
        } catch { el.textContent = 'статус неизвестен'; }
      }, 60);
    }
    $('#topSub').textContent = { dash: 'пульт экосистемы', content: 'визуальный редактор', models: 'фабрика моделей', apps: 'матрица пакетов', flags: 'переключатели', settings: 'адрес и доступ' }[state.tab] || '';
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === state.tab));
  }

  // ------------------------------------------------------------ шиты

  function openSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#sheet').hidden = false;
  }
  function closeSheet() { $('#sheet').hidden = true; }

  function askDanger(title, hint, onConfirm) {
    openSheet(`
      <div class="sheet-title">${esc(title)}</div>
      <p class="lead">${esc(hint)}</p>
      <label>Впиши слово УДАЛИТЬ</label>
      <input id="dang">
      <div class="btn-row" style="margin-top:14px">
        <button class="btn bad" data-act="danger-go">Подтвердить</button>
        <button class="btn ghost" data-act="close-sheet">Отмена</button>
      </div>`);
    askDanger._cb = onConfirm;
  }

  async function sendCommand(deviceId, kind, payload) {
    try {
      const r = await api('/api/admin/command', {
        method: 'POST',
        body: JSON.stringify({ deviceId, kind, payload })
      });
      toast(`Команда ${kind} поставлена (${r.queued})`);
      loadDevices().then(render);
    } catch (e) { toast('Ошибка: ' + e.message, 4200); }
  }

  // ---------------------------------------------------------- события

  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act],[data-tab]');
    if (!el) return;
    const act = el.dataset.act;

    if (el.dataset.tab) {
      state.tab = el.dataset.tab;
      state.screen = { name: 'root', param: null };
      if (state.tab === 'content' && !state.content) await loadContent();
      if (state.tab === 'flags') await loadFlags();
      if (state.tab === 'models') await loadModels();
      render();
      return;
    }

    switch (act) {
      case 'new-model': modelForm(); break;
      case 'edit-model': modelForm(state.models.find((m) => m.id === el.dataset.id) || {}); break;
      case 'model-publish': {
        const m = state.models.find((x) => x.id === el.dataset.id);
        if (!m) break;
        try {
          await api('/api/admin/models', { method: 'POST', body: JSON.stringify({ ...m, published: !m.published }) });
          await loadModels(); toast(m.published ? 'Снято с эфира' : 'Опубликовано'); render();
        } catch (e) { toast('Ошибка: ' + e.message); }
        break;
      }
      case 'del-model': {
        try {
          await api('/api/admin/models', { method: 'POST', body: JSON.stringify({ delete: el.dataset.id }) });
          await loadModels(); toast('Удалено'); render();
        } catch (e) { toast('Ошибка: ' + e.message); }
        break;
      }
      case 'model-knowledge': {
        const id = el.dataset.id;
        openSheet(`<div class="sheet-title">База знаний</div>
          <p class="lead">Текст или ссылка — модель будет опираться на это в ответах.</p>
          <label>Заголовок</label><input id="kn-title" placeholder="О компании">
          <label>Текст</label><textarea id="kn-text" placeholder="вставь текст"></textarea>
          <label>…или ссылка</label><input id="kn-url" placeholder="https://…">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="kn-add" data-id="${esc(id)}">Добавить</button>
            <button class="btn ghost" data-act="close-sheet">Закрыть</button>
          </div>
          <div id="kn-list" class="lead" style="margin-top:14px">загружаю…</div>`);
        api(`/api/admin/knowledge?modelId=${encodeURIComponent(id)}`).then((d) => {
          const box = $('#kn-list');
          if (box) box.innerHTML = (d.items || []).length
            ? d.items.map((k) => `<div class="row"><b>${esc(k.title)}</b><span class="right">${k.size} симв.</span></div>`).join('')
            : 'пока пусто';
        }).catch((e) => { const box = $('#kn-list'); if (box) box.textContent = 'ошибка: ' + e.message; });
        break;
      }
      case 'kn-add': {
        const body = {
          modelId: el.dataset.id,
          title: $('#kn-title')?.value || '',
          text: $('#kn-text')?.value || '',
          url: $('#kn-url')?.value || ''
        };
        try {
          const r = await api('/api/admin/knowledge', { method: 'POST', body: JSON.stringify(body) });
          toast(`Добавлено: ${r.chars} символов`);
          await loadModels();
          closeSheet(); render();
        } catch (e) { toast('Ошибка: ' + e.message, 4500); }
        break;
      }
      case 'model-test': {
        openSheet(`<div class="sheet-title">Проверка модели</div>
          <input id="mt-q" placeholder="спроси что-нибудь">
          <div class="btn-row" style="margin-top:12px">
            <button class="btn" data-act="model-test-go" data-id="${esc(el.dataset.id)}">Спросить</button>
            <button class="btn ghost" data-act="close-sheet">Закрыть</button></div>
          <div id="mt-out" class="lead" style="margin-top:14px"></div>`);
        break;
      }
      case 'model-test-go': {
        const out = $('#mt-out');
        const q = $('#mt-q')?.value || 'привет';
        if (out) out.textContent = 'думаю…';
        try {
          const r = await api('/api/chat', {
            method: 'POST',
            body: JSON.stringify({ modelId: el.dataset.id, messages: [{ role: 'user', content: q }], session: 'admin-test' })
          });
          if (out) out.textContent = r.answer;
        } catch (e) {
          if (out) out.textContent = 'Ошибка: ' + e.message;
        }
        break;
      }
      case 'provider': {
        openSheet(`<div class="sheet-title">Провайдер модели</div>
          <p class="lead">Любой OpenAI-совместимый адрес: OpenRouter, Groq, OpenAI, свой сервер.</p>
          <label>Адрес API</label><input id="pv-base" value="${esc(state.flags.provider_base || '')}" placeholder="https://openrouter.ai/api/v1">
          <label>Ключ</label><input id="pv-key" value="${esc(state.flags.provider_key || '')}" placeholder="sk-…">
          <label>Модель по умолчанию</label><input id="pv-model" value="${esc(state.flags.provider_model || '')}" placeholder="openai/gpt-4o-mini">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="provider-save">Сохранить</button>
            <button class="btn ghost" data-act="close-sheet">Отмена</button></div>`);
        break;
      }
      case 'provider-save': {
        try {
          await api('/api/admin/flags', {
            method: 'POST',
            body: JSON.stringify({ flags: {
              provider_base: $('#pv-base')?.value || '',
              provider_key: $('#pv-key')?.value || '',
              provider_model: $('#pv-model')?.value || ''
            } })
          });
          await loadFlags(); closeSheet(); toast('Провайдер сохранён'); render();
        } catch (e) { toast('Ошибка: ' + e.message); }
        break;
      }
      case 'refresh':
        await Promise.all([loadDevices(), loadFlags()]);
        toast('Обновлено');
        render();
        break;
      case 'back':
        state.screen = { name: 'root', param: null };
        render();
        break;
      case 'device':
        state.screen = { name: 'device', param: el.dataset.id };
        render();
        break;
      case 'cmd':
        await sendCommand(el.dataset.id, el.dataset.kind, {});
        break;
      case 'cmd-toast':
        openSheet(`<div class="sheet-title">Тост на устройство</div>
          <input id="tt" placeholder="текст сообщения">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="cmd-toast-go" data-id="${esc(el.dataset.id)}">Отправить</button>
            <button class="btn ghost" data-act="close-sheet">Отмена</button></div>`);
        break;
      case 'cmd-toast-go':
        await sendCommand(el.dataset.id, 'toast', { text: $('#tt')?.value || 'GrapeScript' });
        closeSheet();
        break;
      case 'cmd-url':
        openSheet(`<div class="sheet-title">Открыть ссылку</div>
          <input id="uu" placeholder="https://">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="cmd-url-go" data-id="${esc(el.dataset.id)}">Открыть</button>
            <button class="btn ghost" data-act="close-sheet">Отмена</button></div>`);
        break;
      case 'cmd-url-go':
        await sendCommand(el.dataset.id, 'open_url', { url: $('#uu')?.value || '' });
        closeSheet();
        break;
      case 'cmd-install':
        openSheet(`<div class="sheet-title">Установить APK</div>
          <input id="ai" placeholder="https://…/app.apk">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="cmd-install-go" data-id="${esc(el.dataset.id)}">Передать телефону</button>
            <button class="btn ghost" data-act="close-sheet">Отмена</button></div>`);
        break;
      case 'cmd-install-go':
        await sendCommand(el.dataset.id, 'install_apk', { url: $('#ai')?.value || '' });
        closeSheet();
        break;
      case 'danger':
        askDanger('Опасная команда', `Команда «${el.dataset.kind}» необратима на устройстве.`, async () => {
          await sendCommand(el.dataset.id, el.dataset.kind, {});
        });
        break;
      case 'danger-go':
        if (($('#dang')?.value || '').trim().toUpperCase() === 'УДАЛИТЬ') {
          const cb = askDanger._cb; closeSheet(); await cb?.();
        } else toast('Слово не совпало — отменено');
        break;
      case 'broadcast-toast':
        openSheet(`<div class="sheet-title">Тост всем устройствам</div>
          <input id="bt" placeholder="текст">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="broadcast-toast-go">Отправить всем</button>
            <button class="btn ghost" data-act="close-sheet">Отмена</button></div>`);
        break;
      case 'broadcast-toast-go':
        try {
          const r = await api('/api/admin/command', { method: 'POST', body: JSON.stringify({ all: true, kind: 'toast', payload: { text: $('#bt')?.value || '' } }) });
          toast(`Отправлено на ${r.queued} устройств`);
        } catch (e) { toast('Ошибка: ' + e.message); }
        closeSheet();
        break;
      case 'broadcast-sync':
        try {
          const r = await api('/api/admin/command', { method: 'POST', body: JSON.stringify({ all: true, kind: 'sync_content', payload: {} }) });
          toast(`Синхронизация отправлена на ${r.queued}`);
        } catch (e) { toast('Ошибка: ' + e.message); }
        break;
      case 'close-sheet': closeSheet(); break;
      case 'new-news': pvNewsEdit(-1); break;
      case 'edit-news': pvNewsEdit(Number(el.dataset.i)); break;
      case 'del-news': {
        const i = Number(el.dataset.i);
        const c = state.content;
        if (c?.news?.[i]) {
          c.news.splice(i, 1);
          state.dirty = true;
          toast('Удалено — опубликуй, чтобы применить');
          render();
        }
        break;
      }
      case 'edit-app': pvAppEdit(el.dataset.id); break;
      case 'new-release': pvReleaseNew(); break;
      case 'reload-content': await loadContent(); render(); break;
      case 'publish': {
        if (!state.content) return toast('Нечего публиковать');
        toast('Публикую…', 6000);
        try {
          const r = await api('/api/admin/publish', {
            method: 'POST',
            body: JSON.stringify({ content: state.content, path: 'hub/content.json', kind: 'content', message: 'admin: правка контента из GSP Admin' })
          });
          state.dirty = false;
          toast(r.where === 'github' ? `Опубликовано: ${r.commit.slice(0, 7)}` : 'Сохранено черновиком: ' + (r.note || ''));
          render();
        } catch (e) { toast('Ошибка публикации: ' + e.message, 5000); }
        break;
      }
      case 'flag-toggle': {
        const key = el.dataset.key;
        const next = el.dataset.on === 'true' ? 'false' : 'true';
        try {
          await api('/api/admin/flags', { method: 'POST', body: JSON.stringify({ flags: { [key]: next } }) });
          await loadFlags();
          toast(`${key} → ${next}`);
          render();
        } catch (e) { toast('Ошибка: ' + e.message); }
        break;
      }
      case 'flag-set': {
        const key = el.dataset.key;
        openSheet(`<div class="sheet-title">${esc(key)}</div>
          <input id="fv" value="${esc(state.flags[key] || '')}">
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" data-act="flag-set-go" data-key="${esc(key)}">Сохранить</button>
            <button class="btn ghost" data-act="close-sheet">Отмена</button></div>`);
        break;
      }
      case 'flag-set-go':
        try {
          await api('/api/admin/flags', { method: 'POST', body: JSON.stringify({ flags: { [el.dataset.key]: $('#fv')?.value || '' } }) });
          await loadFlags();
          closeSheet();
          render();
        } catch (e) { toast('Ошибка: ' + e.message); }
        break;
      case 'open-gsp':
        try { window.Native.openGsp(); } catch (e) { toast('Нет доступа к GSP'); }
        break;
      case 'save-settings':
        store.set('apiBase', $('#set-api')?.value.trim() || '');
        store.set('adminKey', $('#set-key')?.value.trim() || '');
        store.set('contentUrl', $('#set-content')?.value.trim() || '');
        toast('Сохранено');
        await Promise.all([loadDevices(), loadFlags()]);
        render();
        break;
      default: break;
    }
  });

  $('#sheet').addEventListener('click', (ev) => { if (ev.target.id === 'sheet') closeSheet(); });

  // ------------------------------------------------------------- старт

  (async function boot() {
    // в APK адрес пульта знает нативная часть
    try {
      if (window.Native && !store.get('apiBase') && window.Native.apiBase) {
        const base = window.Native.apiBase();
        if (base) store.set('apiBase', base);
      }
    } catch {}
    render();
    await Promise.all([loadDevices(), loadFlags()]);
    if (!state.content) await loadContent();
    await loadModels();
    render();
    setInterval(() => { if (state.tab === 'dash') loadDevices().then(render); }, 60000);
  })();

  window.AdminUI = {
    refresh: () => Promise.all([loadDevices(), loadFlags()]).then(render),
    back: () => { if (!state.screen || state.screen.name === 'root') return false; state.screen = { name: 'root', param: null }; render(); return true; }
  };
})();
