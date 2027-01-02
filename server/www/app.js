/* ============================================================
   GrapeScript Hub — application layer (no frameworks, no CDN)
   Talks to Android only through window.HubNative.
   ============================================================ */
(function () {
  'use strict';

  const N = window.HubNative;
  const view = document.getElementById('view');
  const sheetRoot = document.getElementById('sheet');
  const toastEl = document.getElementById('toast');

  const S = {
    content: { company: {}, android: [], desktop: [], news: [], roadmap: [] },
    source: 'bundled',
    env: {},
    tab: 'home',
    stack: [],
    appsTab: 'android',
    query: '',
    tag: null,
    theme: 'aero',
    favorites: new Set(),
    update: null,
    gsp: {},
    installed: {},
    onlyUpdates: false,
    qHistory: [],
    chatMsgs: [],
    chatModel: null,
    voiceOn: false,
    sessionId: '',
    images: [],
    research: null,
    neuro: null,
    callLog: '',
    hot: {},
    gh: {},
    ghPriv: false,
    gated: false,
    dl: null,
    pendingApk: null,
    syncedAt: 0
  };

  /* ------------------------------------------------------- tiny helpers */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const ico = (name, cls) => `<svg class="i ${cls || ''}"><use href="#i-${name}"/></svg>`;
  const bold = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const arr = (x) => (Array.isArray(x) ? x : []);

  /** Разбивает текст новости на абзацы и пункты списка (• …). */
  function articleBlocks(body) {
    const out = [];
    let para = [];
    const flush = () => {
      if (para.length) { out.push({ type: 'p', text: para.join(' ') }); para = []; }
    };
    String(body || '').split('\n').forEach((raw) => {
      const line = raw.trim();
      if (!line) { flush(); return; }
      if (/^[•\-–—]\s+/.test(line)) {
        flush();
        out.push({ type: 'b', text: line.replace(/^[•\-–—]\s+/, '') });
      } else {
        para.push(line);
      }
    });
    flush();
    return out;
  }

  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  function fmtDate(iso) {
    if (!iso) return '';
    const p = String(iso).slice(0, 10).split('-');
    if (p.length !== 3) return String(iso);
    const m = MONTHS[parseInt(p[1], 10) - 1] || '';
    return `${parseInt(p[2], 10)} ${m} ${p[0]}`;
  }

  function fmtSize(bytes) {
    if (!bytes) return '';
    const mb = bytes / 1048576;
    return mb >= 1 ? mb.toFixed(1).replace('.', ',') + ' МБ'
      : Math.max(1, Math.round(bytes / 1024)) + ' КБ';
  }

  /** Активен ли GSP: установлен + наша подпись + активирован. */
  function gspOk() {
    const g = S.gsp || {};
    return !!(g.installed && g.signatureOk && g.activated);
  }

  /** Почему GSP не принят — человеческим языком. */
  function gspReason() {
    const g = S.gsp || {};
    if (!g.installed) return 'Плагин GSP не установлен на этом устройстве.';
    if (!g.signatureOk) return 'Подпись плагина не совпадает с подписью GrapeScript — установлен чужой APK.';
    if (!g.activated) return 'Плагин установлен, но не активирован: введите код в приложении GSP.';
    return '';
  }

  /** Флаги из content.json (поле flags) — включение функций без релиза. */
  function flags() {
    return Object.assign({
      desktopTab: true,
      whatsNew: true,
      notice: '',
      minHubVersionCode: 0,
      killSwitch: false,
      openAccess: true            // всё открыто для всех пользователей
    }, S.content.flags || {});
  }

  /** Доступ без GSP: по умолчанию открыт всем. Выключается флагом openAccess:false. */
  function openAccess() {
    let local = '';
    try { local = N.getPref('open_access', '') || ''; } catch (e) {}
    if (local === '1') return true;
    return flags().openAccess !== false;
  }

  /** Блокировка по remote config: kill switch или слишком старый хаб. */
  function blockedByConfig() {
    const f = flags();
    const code = Number(S.env.versionCode || 0);
    if (f.killSwitch) return 'off';
    return '';
  }

  function pvBlocked(kind) {
    const f = flags();
    const n = esc(f.notice || 'Работы на стороне сервера. Вернись чуть позже.');
    const head = kind === 'old' ? 'Нужно обновить хаб' : 'Сервис временно приостановлен';
    const sub = kind === 'old'
      ? `Текущая версия ${esc(S.env.versionName || '')} устарела. Требуется code ${esc(String(f.minHubVersionCode))} или новее.`
      : n;
    return `
    <div class="gate">
      <div class="gate-card">
        <div class="gate-ico">${ico('shield')}</div>
        <h2>${head}</h2>
        <p class="gate-hint">${sub}</p>
        <div class="gate-actions">
          ${S.env.updateUrl ? `<button class="btn btn-primary btn-block" data-action="check-update">${ico('download')} Скачать обновление</button>` : ''}
          <button class="btn btn-ghost btn-block" data-action="go:settings">Настройки</button>
        </div>
      </div>
    </div>`;
  }

  function cmpVer(a, b) {
    const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  /** Минимальная телеметрия: событие уходит в журнал GSP (если он активен). */
  function logEvent(name, props) {
    try { statsBump(name); } catch (e) {}
    try {
      const payload = Object.assign({ event: name }, props || {});
      N.gspEvent(JSON.stringify(payload));
    } catch (e) {}
  }

  function gspNow() {
    try { S.gsp = JSON.parse(N.gspStatus() || '{}'); } catch (e) { S.gsp = {}; }
    S.gated = !openAccess() && !gspOk();
  }

  function gspApkUrl() {
    let url = '';
    try { url = N.getPref('gsp_apk_url', '') || ''; } catch (e) {}
    return absUrl(url || (S.content.gsp || {}).apkUrl || '');
  }

  function refreshInstalledNoRender() {
    const pkgs = arr(S.content.android).map((a) => a.packageName).filter(Boolean);
    if (!pkgs.length) return;
    try { S.installed = JSON.parse(N.installedVersions(JSON.stringify(pkgs)) || '{}'); }
    catch (e) { S.installed = {}; }
  }

  function refreshInstalled() {
    const pkgs = arr(S.content.android).map((a) => a.packageName).filter(Boolean);
    if (!pkgs.length) return;
    try {
      S.installed = JSON.parse(N.installedVersions(JSON.stringify(pkgs)) || '{}');
    } catch (e) { S.installed = {}; }
    render();
  }

  function tile(tint, glyph, size) {
    const c = /^#[0-9a-f]{6}$/i.test(tint || '') ? tint : '#8B5CF6';
    const box = size
      ? `width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.3)}px;font-size:${Math.round(size * 0.29)}px;`
      : '';
    return `<div class="tile" style="${box}background:linear-gradient(150deg,${c},${c}66);box-shadow:0 12px 24px -14px ${c}">
      ${esc(glyph || 'GS')}</div>`;
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { toastEl.hidden = true; }, 2600);
  }

  /* ------------------------------------------------------- bridge plumbing */

  const pending = new Map();

  function httpGet(url) {
    return fetchNative(url, 'GET', '');
  }

  /** Запрос через нативный мост (без CORS, с настоящим статусом). */
  function fetchNative(url, method, body) {
    return new Promise((resolve) => {
      if (!url) return resolve([0, 'пустой адрес']);
      const id = 'r' + Math.random().toString(36).slice(2, 9);
      const timer = setTimeout(() => { if (pending.delete(id)) resolve([0, 'таймаут сети']); }, 30000);
      pending.set(id, (status, text) => { clearTimeout(timer); resolve([status, text]); });
      try {
        if (N.httpRequest) N.httpRequest(id, url, method || 'GET', body || '');
        else N.httpGet(id, url);
      } catch (e) { clearTimeout(timer); resolve([0, 'мост недоступен']); }
    });
  }

  function humanNetError(status, text, url) {
    const tail = String(url || '').split('/').slice(-2).join('/');
    if (status === 404) return `404 · файла ${tail} нет на сервере`;
    if (status === 403) return `403 · доступ к ${tail} закрыт`;
    if (status === 429) return '429 · сервер просит паузу, попробуй через минуту';
    if (status >= 500) return `${status} · сервер ответил ошибкой, попробуй ещё раз`;
    if (!status) return `нет связи (${text || 'сеть недоступна'})`;
    return `HTTP ${status} · ${tail}`;
  }

  /** Универсальный запрос: сначала нативный мост, затем обычный fetch; 2 попытки. */
  async function netText(url, opts) {
    const o = opts || {};
    const method = (o.method || 'GET').toUpperCase();
    const body = o.body || '';
    let last = 'сеть недоступна';
    for (let attempt = 0; attempt < 2; attempt++) {
      // 1) мост (работает даже там, где WebView режет запросы)
      try {
        if (N && N.httpRequest) {
          const [status, text] = await fetchNative(url, method, body);
          if (status >= 200 && status < 300) return text;
          last = humanNetError(status, text, url);
          if (status === 404 || status === 403) break;
        }
      } catch (e) { last = e.message || last; }
      // 2) fetch
      try {
        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: method === 'GET' || method === 'HEAD' ? undefined : body
        });
        const text = await res.text();
        if (res.ok) return text;
        last = humanNetError(res.status, text, url);
        if (res.status === 404 || res.status === 403) break;
      } catch (e) {
        last = 'нет связи: ' + (e.message || 'запрос не прошёл');
      }
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
    throw new Error(last);
  }

  async function netJson(url, opts) {
    const text = await netText(url, opts);
    try { return JSON.parse(text); } catch (e) { throw new Error('сервер ответил не JSON (' + text.slice(0, 60) + ')'); }
  }

  /** Бинарная загрузка (веса .bin) — через fetch с прогрессом и понятной ошибкой. */
  async function fetchBinary(url) {
    let res;
    try {
      res = await fetch(url, { cache: 'no-store' });
    } catch (e) {
      throw new Error('нет связи с GitHub — проверь интернет и попробуй снова');
    }
    if (!res.ok) throw new Error(humanNetError(res.status, '', url));
    return res.arrayBuffer();
  }

  /** Относительные ссылки из контента превращаем в абсолютные от адреса content.json. */
  function absUrl(u) {
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    const base = String((S.env && S.env.contentUrl) || '').replace(/[^/]*$/, '');
    if (!base) return u;
    return base + u.replace(/^\.?\/?/, '');
  }

  function setSpinning(on) {
    const b = document.querySelector('.icon-btn[data-action="refresh"]');
    if (b) b.classList.toggle('spin', !!on);
  }

  window.HubCB = {
    onHttp(id, status, body) {
      const cb = pending.get(id);
      if (cb) { pending.delete(id); cb(status, body); }
    },

    onUpdateCheck(json) {
      setSpinning(false);
      let d = {};
      try { d = JSON.parse(json); } catch (e) { d = { ok: false, reason: 'bad json' }; }
      handleUpdateCheck(d);
    },

    onUpdateProgress(pct, done, total) {
      const bar = document.getElementById('upBar');
      const pctEl = document.getElementById('upPct');
      const sizeEl = document.getElementById('upSize');
      if (bar) bar.style.width = (pct >= 0 ? pct : 40) + '%';
      if (pctEl) pctEl.textContent = pct >= 0 ? pct + '%' : '…';
      if (sizeEl) sizeEl.textContent = fmtSize(done) + (total > 0 ? ' / ' + fmtSize(total) : '');
    },

    onUpdateReady(name) {
      S.pendingApk = name;
      openSheet(sheetInstaller(name));
      N.vibrate(30);
    },

    onUpdateError(msg) {
      closeSheet();
      S.dl = null;
      toast(msg === 'cancelled' ? 'Загрузка отменена' : 'Ошибка загрузки: ' + msg);
    },

    onInstallBlocked(name) {
      openSheet(sheetNeedPermission(name));
    },

    onInstallLaunched() {
      toast('Подтвердите установку в системном окне');
    },

    onGhCode(json) {
      let d = {};
      try { d = JSON.parse(json); } catch (e) {}
      openSheet(sheetGhCode(d));
    },

    onGhDone(json) {
      let d = {};
      try { d = JSON.parse(json); } catch (e) {}
      closeSheet();
      S.gh = JSON.parse(N.ghStatus());
      S.ghPriv = !!S.gh.privateAccess;
      toast('GitHub подключён' + (d.login ? ': @' + d.login : ''));
      logEvent('screen', { github: 'connected' });
      render();
    },

    onGhError(json) {
      let d = {};
      try { d = JSON.parse(json); } catch (e) {}
      closeSheet();
      toast('GitHub: ' + (d.reason || 'не удалось войти'));
    },

    onGhSignedOut() {
      S.gh = JSON.parse(N.ghStatus());
      render();
    },

    onHotCheck(json) {
      let d = {};
      try { d = JSON.parse(json); } catch (e) {}
      if (!d.ok) { toast('hot.json недоступен: ' + (d.reason || '')); return; }
      S.hot = JSON.parse(N.hotStatus());
      toast(d.updated ? 'UI обновлён до версии ' + d.uiVersion : 'UI уже актуален (v' + d.uiVersion + ')');
      render();
    },

    onHotReload(ver) {
      toast('Горячее обновление UI → v' + ver);
      try { S.hot = JSON.parse(N.hotStatus()); } catch (e) {}
    },

    async onSpeech(text) {
      const t = String(text || '').trim();
      if (!t) { toast('Не расслышал'); return; }
      const input = document.getElementById('chatInput');
      if (input) input.value = t;
      if (!S.chatModel) { toast('Сначала выбери модель: Эксперименты → Чат'); return; }
      S.callLog = 'ты: ' + t;
      if (S.voiceOn) {
        const log = document.getElementById('callLog');
        if (log) log.textContent = 'думаю…';
      }
      await chatSend();
      if (S.voiceOn) {
        const last = (S.chatMsgs || []).filter((m) => m.role === 'assistant').pop();
        S.callLog = 'ты: ' + t + '\n\n' + (last?.content || '');
        const log = document.getElementById('callLog');
        if (log) log.textContent = S.callLog;
        try { N.speak(last?.content || ''); } catch (e) {}
      }
    },

    onDownloads(json) {
      renderDownloads(json);
    }
  };

  /* ------------------------------------------------------- theme */

  function applyTheme(mode) {
    S.theme = ['light', 'dark', 'aero', 'metro'].includes(mode) ? mode : 'metro';
    document.body.setAttribute('data-theme', S.theme);
    localStorage.setItem('theme', S.theme);
    const btn = document.getElementById('themeBtn');
    if (btn) btn.innerHTML = ico(S.theme === 'metro' || S.theme === 'dark' ? 'sun' : 'moon');
    try { N.setTheme(S.theme); } catch (e) {}
  }

  /* ------------------------------------------------------- favorites */

  function loadFavs() {
    try { S.favorites = new Set(JSON.parse(localStorage.getItem('favs') || '[]')); }
    catch (e) { S.favorites = new Set(); }
  }
  function saveFavs() {
    try { localStorage.setItem('favs', JSON.stringify([...S.favorites])); } catch (e) {}
  }
  function toggleFav(id) {
    if (S.favorites.has(id)) { S.favorites.delete(id); toast('Убрано из избранного'); }
    else { S.favorites.add(id); toast('Добавлено в избранное'); N.vibrate(15); }
    saveFavs();
    render();
  }

  /* ------------------------------------------------------- content */

  function normalize(c) {
    return {
      schema: c.schema || 1,
      company: c.company || {},
      android: arr(c.android),
      desktop: arr(c.desktop),
      news: arr(c.news),
      roadmap: arr(c.roadmap),
      releases: arr(c.releases),
      gsp: c.gsp || {},
      flags: c.flags || {}
    };
  }

  function initContent() {
    let cached = null, bundled = null;
    try { const s = N.cachedContent(); if (s) cached = JSON.parse(s); } catch (e) {}
    try { bundled = JSON.parse(N.bundledContent()); } catch (e) {}
    const chosen = cached || bundled || {};
    S.content = normalize(chosen);
    S.source = cached ? 'cache' : 'bundled';
    S.syncedAt = S.env.cachedAt || 0;
  }

  async function fetchContent(manual) {
    const url = S.env.contentUrl;
    if (!url) {
      if (manual) toast('Адрес контента не задан — в настройках можно указать свой');
      return false;
    }
    setSpinning(true);
    const [status, body] = await httpGet(url);
    setSpinning(false);
    if (status === 200) {
      try {
        const parsed = JSON.parse(body);
        if (!parsed || (!parsed.company && !parsed.news && !parsed.android)) throw new Error('bad shape');
        S.content = normalize(parsed);
        S.source = 'remote';
        S.syncedAt = Date.now();
        N.cacheContent(body);
        render();
        if (manual) toast('Контент обновлён с сервера');
        markNewsSeen();
        return true;
      } catch (e) {
        if (manual) toast('Сервер вернул некорректный JSON');
      }
    } else if (manual) {
      toast('Не удалось загрузить контент (' + status + ')');
    }
    return false;
  }

  function markNewsSeen() {
    const dot = document.getElementById('newsDot');
    if (dot) dot.hidden = true;
    try { localStorage.setItem('newsSeen', String(Date.now())); } catch (e) {}
  }

  function checkNewsDot() {
    const dot = document.getElementById('newsDot');
    if (!dot) return;
    let seen = 0;
    try { seen = parseInt(localStorage.getItem('newsSeen') || '0', 10); } catch (e) {}
    const newest = arr(S.content.news)[0];
    const newestTime = newest && newest.date ? Date.parse(newest.date) : 0;
    dot.hidden = !(newestTime > seen && S.tab !== 'news');
  }

  /* ------------------------------------------------------- update flow */

  function handleUpdateCheck(d) {
    if (!d.ok) {
      if (d.reason === 'no-url') return;   // silently ignore when not configured
      return;
    }
    if (d.update) {
      S.update = d.update;
      const dot = document.getElementById('moreDot');
      if (dot) dot.hidden = false;
      render();
      if (S.update.mandatory) openSheet(sheetUpdate());
    } else {
      S.update = null;
      const dot = document.getElementById('moreDot');
      if (dot) dot.hidden = true;
      if (!S.silentUpdate) toast('Установлена последняя версия ' + ((d.current || {}).versionName || ''));
    }
    S.silentUpdate = false;
  }

  function checkUpdate(silent) {
    if (!S.env.updateUrl) {
      if (!silent) toast('Манифест обновлений не задан в настройках');
      return;
    }
    S.silentUpdate = !!silent;
    if (!silent) setSpinning(true);
    try { N.checkUpdate(); } catch (e) { setSpinning(false); }
  }

  function startDownload(apkUrl, sha, fileName, kind) {
    apkUrl = absUrl(apkUrl);
    if (!apkUrl) { toast('Не задан адрес APK'); return; }
    if (!N.canInstall()) {
      openSheet(sheetNeedPermission(fileName));
      try { N.openInstallSettings(); } catch (e) {}
      return;
    }
    S.dl = { kind: kind || 'hub', name: fileName, url: apkUrl };
    logEvent('download_start', { kind: kind || 'hub', url: apkUrl });
    openSheet(sheetProgress(kind === 'app' ? 'Загрузка приложения' : 'Загрузка обновления'));
    try { N.downloadUpdate(apkUrl, sha || '', fileName || ''); }
    catch (e) { toast('Не удалось начать загрузку'); }
  }

  /* ------------------------------------------------------- router */

  function go(name, params) {
    S.stack.push({ name, params: params || {} });
    render();
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  function goTab(name) {
    logEvent('screen', { tab: name });
    S.tab = name;
    S.stack = [];
    S.tag = null;
    S.query = '';
    if (name === 'news') markNewsSeen();
    render();
    window.scrollTo(0, 0);
  }

  function back() {
    if (!sheetRoot.hidden) { closeSheet(); return true; }
    if (S.stack.length) { S.stack.pop(); render(); return true; }
    return false;
  }

  const routes = {
    home: () => pvHome(),
    apps: () => pvApps(),
    news: () => pvNews(),
    more: () => pvMore(),
    app: (p) => pvApp(p.id),
    article: (p) => pvArticle(p.id),
    about: () => pvAbout(),
    roadmap: () => pvRoadmap(),
    updates: () => pvUpdates(),
    whatsnew: () => pvWhatsNew(),
    installed: () => pvInstalled(),
    experiments: () => pvExperiments(),
    microlm: () => pvMicrolm(),
    chatmodels: () => pvChatModels(),
    chat: () => pvChat(),
    images: () => pvImages(),
    research: () => pvResearch(),
    call: () => pvCall(),
    neuro: () => pvNeuro(),
    analytics: () => pvAnalytics(),
    settings: () => pvSettings(),
    devgate: () => pvDevGate()
  };

  function render() {
    const cfgBlock = blockedByConfig();
    if (cfgBlock && !(S.stack.length && S.stack[S.stack.length - 1].name === 'settings')) {
      document.body.classList.remove('gated');
      view.innerHTML = pvBlocked(cfgBlock);
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('is-active'));
      return;
    }
    if (S.gated) {
      const gateTop = S.stack.length ? S.stack[S.stack.length - 1] : null;
      const gateView = gateTop && gateTop.name === 'devgate';
      document.body.classList.add('gated');
      view.innerHTML = gateView ? pvDevGate() : pvGate();
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('is-active'));
      return;
    }
    document.body.classList.remove('gated');
    const top = S.stack.length ? S.stack[S.stack.length - 1] : { name: S.tab, params: {} };
    const fn = routes[top.name] || routes.home;
    const out = fn(top.params);
    if (out && typeof out.then === 'function') {
      view.innerHTML = `<div class="empty">${ico('sparkle')}<p style="margin-top:10px">Загружаю…</p></div>`;
      out.then((real) => { if (view.isConnected) view.innerHTML = real + offlineNote(); })
         .catch((e) => { view.innerHTML = `<div class="empty">${ico('alert')}<p style="margin-top:10px">${esc(e.message)}</p></div>`; });
    } else {
      view.innerHTML = out + offlineNote();
    }
    document.querySelectorAll('.tab').forEach((t) => {
      const name = (t.dataset.action || '').replace('tab:', '');
      t.classList.toggle('is-active', name === S.tab && S.stack.length === 0);
    });
    checkNewsDot();
    if (S.update) {
      const dot = document.getElementById('moreDot');
      if (dot) dot.hidden = false;
    }
  }

  function offlineNote() {
    const label = S.source === 'remote' ? 'данные с сервера'
      : S.source === 'cache' ? 'офлайн-кэш' : 'встроенный контент';
    const when = S.syncedAt ? ' · ' + fmtDate(new Date(S.syncedAt).toISOString()) : '';
    return `<div class="offline-note">${ico('shield')} ${esc(label + when)} · v${esc(S.env.versionName || '')}</div>`;
  }

  /* ------------------------------------------------------- views */

  function updateBanner() {
    if (!S.update) return '';
    const v = S.update.versionName || '';
    return `<button class="banner" data-action="open-update">
      <span class="i" style="color:var(--mint)">${ico('download')}</span>
      <span class="b-txt"><b>Доступно обновление ${esc(v)}</b>
      <span>Нажмите, чтобы посмотреть, что нового</span></span>
      ${ico('chevron', 'chev')}
    </button>`;
  }

  function appMeta(a, maxTags) {
    const bits = [];
    if (a.version) bits.push(`<span class="chip">v${esc(a.version)}</span>`);
    if (a.size) bits.push(`<span class="chip">${esc(a.size)}</span>`);
    arr(a.tags).slice(0, maxTags || 3).forEach((t) => bits.push(`<span class="chip grape">${esc(t)}</span>`));
    return bits.join('');
  }

  function installedChip(a) {
    const v = a.packageName ? S.installed[a.packageName] : null;
    if (!v) return '';
    if (a.version && cmpVer(v, a.version) < 0) {
      return `<span class="chip amber">обновить · ${esc(v)}</span>`;
    }
    return `<span class="chip mint">установлен · ${esc(v)}</span>`;
  }

  function appRow(a, kind) {
    const fav = S.favorites.has(a.id);
    return `<div class="app-row" data-action="open-app" data-id="${esc(a.id)}" data-kind="${kind}">
      ${tile(a.tint, a.glyph)}
      <div>
        <h3>${esc(a.name)}</h3>
        <div class="meta">${installedChip(a)}${appMeta(a, 1)}</div>
        <p class="desc">${esc(a.desc)}</p>
      </div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:6px">
        <button class="icon-btn" style="width:32px;height:32px;border-radius:10px"
          data-action="fav" data-id="${esc(a.id)}" aria-label="Избранное">
          <svg class="i" style="width:16px;height:16px;${fav ? 'fill:var(--pink);stroke:var(--pink)' : ''}">
            <use href="#i-heart"/></svg>
        </button>
        <span class="chev">${ico('chevron')}</span>
      </div>
    </div>`;
  }

  function featCard(a, kind) {
    const c = /^#[0-9a-f]{6}$/i.test(a.tint || '') ? a.tint : '#8B5CF6';
    return `<button class="feat" data-action="open-app" data-id="${esc(a.id)}" data-kind="${kind}">
      <span class="glow" style="background:${c}"></span>
      ${tile(a.tint, a.glyph)}
      <h3>${esc(a.name)}</h3>
      <p>${esc(a.desc)}</p>
      <div class="feat-foot">
        <span class="chip">v${esc(a.version || '1.0')}</span>
        <span class="chev">${ico('chevron')}</span>
      </div>
    </button>`;
  }

  function newsCard(n, compact) {
    const accent = /^#[0-9a-f]{6}$/i.test(n.accent || '') ? n.accent : '#8B5CF6';
    return `<div class="card news-card" data-action="open-news" data-id="${esc(n.id)}">
      <span class="accent" style="background:${accent}"></span>
      <div class="n-meta">
        <span>${esc(fmtDate(n.date))}</span>
        ${n.tag ? `<span class="chip">${esc(n.tag)}</span>` : ''}
      </div>
      <h3>${esc(n.title)}</h3>
      <p>${esc(n.lead || '')}</p>
    </div>`;
  }

  /* --------------------------------------------------- home */

  function gateDiagnostics() {
    const g = S.gsp || {};
    const row = (label, ok, value) => `<div class="diag">
      <span class="dot ${ok ? 'ok' : 'bad'}"></span>
      <span class="d-label">${esc(label)}</span>
      <span class="d-val">${esc(value)}</span></div>`;
    return `<div class="diag-box">
      ${row('Плагин установлен', !!g.installed, g.installed ? 'v' + (g.versionName || '') : 'нет')}
      ${row('Подпись GrapeScript', !!g.signatureOk, g.signatureOk ? 'совпадает' : 'не проверена')}
      ${row('Активация', !!g.activated, g.activated ? (g.code || 'активна') : 'нет')}
      ${g.events ? row('Событий в буфере', true, String(g.events)) : ''}
    </div>`;
  }

  function pvGate() {
    const g = S.content.gsp || {};
    return `
    <div class="gate">
      <div class="gate-ico">${ico('shield')}</div>
      <h1>Нужен плагин GSP</h1>
      <p class="gate-sub">${esc(g.pitch || 'GrapeScript Hub работает только вместе с системным плагином GSP.')}</p>
      ${gateDiagnostics()}
      <p class="gate-reason">${esc(gspReason())}</p>
      <div class="gate-actions">
        ${gspApkUrl() && !g.installed ? `<button class="btn btn-primary btn-block" data-action="gsp-install">
          ${ico('download')} Установить GSP</button>` : ''}
        ${g.installed ? `<button class="btn btn-mint btn-block" data-action="gsp-open">
          ${ico('check')} ${g.activated ? 'Открыть GSP' : 'Ввести код активации'}</button>` : ''}
        <button class="btn btn-ghost btn-block" data-action="gsp-refresh">
          ${ico('refresh')} Проверить снова</button>
        <button class="btn btn-ghost btn-block" data-action="go:devgate">
          ${ico('settings')} Источники и дев-режим</button>
      </div>
      ${!g.installed && !gspApkUrl() ? `<p class="gate-hint">Ссылку на APK плагина можно указать в «Источники и дев-режим» — тогда кнопка установки появится здесь.</p>` : ''}
      ${g.codeHint ? `<p class="gate-hint">${esc(g.codeHint)}</p>` : ''}
      <p class="gate-foot">v${esc(S.env.versionName || '')} · ${esc(S.env.packageName || '')}</p>
    </div>`;
  }

  /** Настройки источников доступны даже при заблокированном хабе. */
  function pvDevGate() {
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Источники</h1>
    </div>
    <div class="card">
      <div class="field" style="margin-top:0">
        <label>Адрес контента (content.json)</label>
        <input id="inContent" type="url" inputmode="url" placeholder="https://.../content.json"
          value="${esc(S.env.contentUrl || '')}">
      </div>
      <div class="field">
        <label>Манифест обновлений (update.json)</label>
        <input id="inUpdate" type="url" inputmode="url" placeholder="https://.../update.json"
          value="${esc(S.env.updateUrl || '')}">
      </div>
      <div class="field">
        <label>Ссылка на APK плагина GSP</label>
        <input id="inGsp" type="url" inputmode="url" placeholder="https://.../GrapeScriptGSP.apk"
          value="${esc((S.content.gsp || {}).apkUrl || '')}">
        <div class="hint">После сохранения адрес подхватится из контента или можно скачать отсюда.</div>
      </div>
      <button class="btn btn-primary btn-block" style="margin-top:14px" data-action="save-sources">
        ${ico('check')} Сохранить</button>
      <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="gsp-refresh">
        ${ico('refresh')} Проверить плагин</button>
    </div>`;
  }

  function pvHome() {
    const c = S.content;
    const co = c.company || {};
    const featured = [
      ...arr(c.android).filter((a) => a.featured).map((a) => ({ a, kind: 'android' })),
      ...arr(c.desktop).filter((a) => a.featured).map((a) => ({ a, kind: 'desktop' }))
    ];
    const news = arr(c.news).slice(0, 3);
    const stats = arr(co.stats);
    const principles = arr(co.principles).slice(0, 2);

    return `
    ${updateBanner()}
    <section class="hero">
      <span class="hero-badge">${ico('sparkle')} Hub ${esc(S.env.versionName || '1.0')}</span>
      <h1>${esc(co.name || 'GrapeScript')}<br><em>${esc(co.tagline || 'Софт, который делает мир лучше')}</em></h1>
      <p class="hero-sub">${esc(co.short || '')}</p>
      <div class="hero-actions">
        <button class="btn btn-primary" data-action="tab:apps">${ico('grid')} Все программы</button>
        <button class="btn btn-ghost" data-action="tab:news">${ico('news')} Новости</button>
      </div>
      ${stats.length ? `<div class="stats">${stats.slice(0, 4).map((s) => `
        <div class="stat"><b>${esc(s.value)}</b><span>${esc(s.label)}</span></div>`).join('')}</div>` : ''}
    </section>

    ${featured.length ? `
    <section class="sec">
      <div class="sec-head"><h2>Избранное в экосистеме</h2>
        <button data-action="tab:apps">все ${ico('chevron')}</button></div>
      <div class="strip">${featured.map((f) => featCard(f.a, f.kind)).join('')}</div>
    </section>` : ''}

    ${news.length ? `
    <section class="sec">
      <div class="sec-head"><h2>Что нового</h2>
        <button data-action="tab:news">все новости ${ico('chevron')}</button></div>
      <div class="list">${news.map((n) => newsCard(n)).join('')}</div>
    </section>` : ''}

    ${principles.length ? `
    <section class="sec">
      <div class="sec-head"><h2>Как мы работаем</h2>
        <button data-action="go:about">о компании ${ico('chevron')}</button></div>
      <div class="principles">${principles.map((p) => `
        <div class="principle"><b>${esc(p.title)}</b><p>${esc(p.text)}</p></div>`).join('')}</div>
    </section>` : ''}

    <section class="sec">
      <div class="card" style="display:flex;align-items:center;gap:14px">
        <span class="r-ico" style="width:44px;height:44px;border-radius:14px;background:rgba(139,92,246,.18);color:var(--grape-2);display:grid;place-items:center">${ico('rocket')}</span>
        <div style="flex:1">
          <b style="font-size:14.5px">Планы на дорожную карту</b>
          <p style="font-size:12px;color:var(--muted);margin-top:3px">Что мы делаем в следующие два квартала</p>
        </div>
        <button class="icon-btn" data-action="go:roadmap">${ico('chevron')}</button>
      </div>
    </section>`;
  }

  /* --------------------------------------------------- apps */

  function allApps(kind) {
    return kind === 'desktop' ? arr(S.content.desktop) : arr(S.content.android);
  }

  function tagsFor(kind) {
    const set = [];
    allApps(kind).forEach((a) => arr(a.tags).forEach((t) => { if (!set.includes(t)) set.push(t); }));
    return set;
  }

  function filteredApps() {
    let list = allApps(S.appsTab);
    if (S.onlyUpdates) {
      const out = new Set(outdatedApps().map((a) => a.id));
      list = list.filter((a) => out.has(a.id));
    }
    if (S.tag) list = list.filter((a) => arr(a.tags).includes(S.tag));
    if (S.query) {
      const q = S.query.toLowerCase();
      list = list.filter((a) => (a.name + ' ' + (a.desc || '') + ' ' + arr(a.tags).join(' '))
        .toLowerCase().includes(q));
    }
    return list;
  }

  function appListHtml() {
    const list = filteredApps();
    if (!list.length) {
      return `<div class="empty">${ico('search')}<p style="margin-top:10px">Ничего не найдено</p></div>`;
    }
    return `<div class="list">${list.map((a) => appRow(a, S.appsTab)).join('')}</div>`;
  }

  function qHistory() {
    try { return JSON.parse(localStorage.getItem('qHistory') || '[]'); } catch (e) { return []; }
  }

  function rememberQuery(q) {
    const v = String(q || '').trim();
    if (v.length < 2) return;
    const list = qHistory().filter((x) => x.toLowerCase() !== v.toLowerCase());
    list.unshift(v);
    localStorage.setItem('qHistory', JSON.stringify(list.slice(0, 6)));
  }

  function historyHtml() {
    const h = qHistory();
    if (!h.length || S.query) return '';
    return `<div class="filter-row" style="margin-top:-4px">
      ${h.map((q) => `<button class="chip" data-action="use-q" data-q="${esc(q)}">${ico('search')} ${esc(q)}</button>`).join('')}
      <button class="chip" data-action="clear-history">${ico('close')} очистить</button>
    </div>`;
  }

  function appsPaneHtml() {
    const tags = tagsFor(S.appsTab);
    return `
    <div class="segmented">
      <button class="${S.appsTab === 'android' ? 'on' : ''}" data-action="seg" data-kind="android">
        ${ico('android')} Android</button>
      ${flags().desktopTab ? `<button class="${S.appsTab === 'desktop' ? 'on' : ''}" data-action="seg" data-kind="desktop">
        ${ico('monitor')} Для ПК</button>` : ''}
    </div>
    ${tags.length ? `<div class="filter-row">
      <button class="chip ${!S.tag && !S.onlyUpdates ? 'on' : ''}" data-action="tag" data-tag="">Все</button>
      ${outdatedApps().length ? `<button class="chip ${S.onlyUpdates ? 'on' : ''}" data-action="only-updates">
        ${ico('refresh')} обновления · ${outdatedApps().length}</button>` : ''}
      ${tags.map((t) => `<button class="chip ${S.tag === t ? 'on' : ''}" data-action="tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}
    </div>` : ''}
    ${historyHtml()}
    <div id="appList">${appListHtml()}</div>`;
  }

  function pvApps() {
    return `
    <div class="sec-head" style="margin-top:4px"><h1 style="font-size:22px;font-weight:780">Программы</h1>
      <span class="chip mint">${allApps('android').length} Android · ${allApps('desktop').length} ПК</span></div>
    ${outdatedApps().length ? `<button class="btn btn-mint btn-block" style="margin-bottom:12px"
        data-action="check-app-updates">${ico('refresh')} Обновить приложения · ${outdatedApps().length}</button>` : ''}
    <div class="search">
      ${ico('search')}
      <input id="q" type="search" placeholder="Поиск по каталогу" value="${esc(S.query)}" autocomplete="off">
      ${S.query ? `<button data-action="clear-q">${ico('close')}</button>` : ''}
    </div>
    <div id="appsPane">${appsPaneHtml()}</div>`;
  }

  function refreshAppsPane(keepFocus) {
    const pane = document.getElementById('appsPane');
    if (!pane) return;
    pane.innerHTML = appsPaneHtml();
    if (keepFocus) {
      const i = document.getElementById('q');
      if (i) { i.focus(); const v = i.value; i.value = ''; i.value = v; }
    }
  }

  /* --------------------------------------------------- app detail */

  function findApp(id) {
    const all = [...arr(S.content.android), ...arr(S.content.desktop)];
    return all.find((a) => a.id === id);
  }

  function isAndroid(id) { return arr(S.content.android).some((a) => a.id === id); }

  function pvApp(id) {
    const a = findApp(id);
    if (!a) return `<div class="empty">Программа не найдена</div>`;
    const android = isAndroid(id);
    const fav = S.favorites.has(a.id);
    const url = a.url || '';
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>${esc(a.name)}</h1>
    </div>
    <div class="card">
      <div class="app-hero">
        ${tile(a.tint, a.glyph, 66)}
        <div>
          <h2>${esc(a.name)}</h2>
          <div class="meta">${appMeta(a)}</div>
        </div>
      </div>
      <div class="kv">
        <div><span>Версия</span><b>${esc(a.version || '—')}</b></div>
        <div><span>${android ? 'Мин. Android' : 'Платформы'}</span><b>${esc(android ? (a.minAndroid || '—') : (a.os || '—'))}</b></div>
        <div><span>Размер</span><b>${esc(a.size || '—')}</b></div>
        <div><span>Тип</span><b>${android ? 'Android APK' : 'Desktop'}</b></div>
      </div>
      <p style="margin-top:14px;font-size:13.5px;color:var(--muted);line-height:1.6">${esc(a.desc)}</p>
      ${arr(a.highlights).length ? `<ul class="bullets">${arr(a.highlights).map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
      <div style="display:flex;gap:10px;margin-top:18px">
        ${url ? `<button class="btn ${android ? 'btn-primary' : 'btn-mint'}" style="flex:1" data-action="install" data-id="${esc(a.id)}">
          ${ico(android ? 'download' : 'external')} ${android ? 'Скачать APK' : 'Скачать'}</button>` : ''}
        <button class="btn btn-ghost" data-action="fav" data-id="${esc(a.id)}"
          style="${fav ? 'color:var(--pink);border-color:rgba(255,122,182,.4)' : ''}">${ico('heart')}</button>
        <button class="btn btn-ghost" data-action="share-app" data-id="${esc(a.id)}">${ico('share')}</button>
      </div>
      ${!url ? `<p class="hint" style="margin-top:10px;font-size:11.5px;color:var(--dim)">Ссылка на файл появится в content.json (поле url).</p>` : ''}
    </div>`;
  }

  /* --------------------------------------------------- news */

  function pvNews() {
    const news = arr(S.content.news);
    if (!news.length) return `<div class="empty">Новостей пока нет</div>`;
    return `
    <div class="sec-head" style="margin-top:4px"><h1 style="font-size:22px;font-weight:780">Новости</h1>
      <span class="chip">${news.length}</span></div>
    <div class="list">${news.map((n) => newsCard(n)).join('')}</div>`;
  }

  function pvArticle(id) {
    const n = arr(S.content.news).find((x) => x.id === id);
    if (!n) return `<div class="empty">Новость не найдена</div>`;
    const blocks = articleBlocks(n.body || n.lead || '');
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1 style="font-size:15px;font-weight:650;color:var(--muted)">Новости</h1>
      <button class="icon-btn" style="margin-left:auto" data-action="share-news" data-id="${esc(n.id)}">${ico('share')}</button>
    </div>
    <article class="article">
      <h1>${esc(n.title)}</h1>
      <div class="a-meta"><span>${esc(fmtDate(n.date))}</span>
        ${n.tag ? `<span class="chip grape">${esc(n.tag)}</span>` : ''}</div>
      <div class="article-body">${blocks.map((b) => (
        b.type === 'b' ? `<p class="bullet">${bold(b.text)}</p>` : `<p>${bold(b.text)}</p>`
      )).join('')}</div>
    </article>`;
  }

  /* --------------------------------------------------- more / about / roadmap / updates */

  function pvMore() {
    const co = S.content.company || {};
    return `
    <div class="sec-head" style="margin-top:4px"><h1 style="font-size:22px;font-weight:780">Ещё</h1></div>
    <div class="card">
      <button class="row" data-action="go:about">
        <span class="r-ico">${ico('info')}</span>
        <span class="r-txt"><b>О компании</b><span>${esc(co.tagline || '')}</span></span>
        ${ico('chevron', 'chev')}
      </button>
      <button class="row" data-action="go:roadmap">
        <span class="r-ico">${ico('rocket')}</span>
        <span class="r-txt"><b>Дорожная карта</b><span>Планы на ближайшие кварталы</span></span>
        ${ico('chevron', 'chev')}
      </button>
      <button class="row" data-action="go:experiments">
        <span class="r-ico">${ico('sparkle')}</span>
        <span class="r-txt"><b>Эксперименты</b><span>Микро-ЛМ, чат с моделями, голос</span></span>
        ${ico('chevron', 'chev')}
      </button>
      <button class="row" data-action="go:installed">
        <span class="r-ico">${ico('android')}</span>
        <span class="r-txt"><b>Установлено</b><span>${installedApps().length ? 'Из экосистемы: ' + installedApps().length : 'Приложения из каталога на устройстве'}</span></span>
        ${ico('chevron', 'chev')}
      </button>
      <button class="row" data-action="go:updates">
        <span class="r-ico">${ico('download')}</span>
        <span class="r-txt"><b>Обновления</b><span>${S.update ? 'Доступна версия ' + esc(S.update.versionName) : 'Проверить версию хаба'}</span></span>
        ${S.update ? '<span class="chip mint">new</span>' : ico('chevron', 'chev')}
      </button>
      <button class="row" data-action="go:settings">
        <span class="r-ico">${ico('settings')}</span>
        <span class="r-txt"><b>Настройки</b><span>Тема, адреса контента и обновлений</span></span>
        ${ico('chevron', 'chev')}
      </button>
      <button class="row" data-action="share-hub">
        <span class="r-ico">${ico('share')}</span>
        <span class="r-txt"><b>Поделиться хабом</b><span>Режим амбассадора</span></span>
        ${ico('chevron', 'chev')}
      </button>
    </div>`;
  }

  function pvAbout() {
    const co = S.content.company || {};
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>О компании</h1>
    </div>
    <div class="hero" style="padding:20px">
      <span class="hero-badge">${ico('sparkle')} с ${esc(co.founded || '2024')}</span>
      <h1 style="font-size:24px">${esc(co.name || 'GrapeScript')}</h1>
      <p class="hero-sub">${esc(co.tagline || '')}</p>
      ${arr(co.stats).length ? `<div class="stats">${arr(co.stats).map((s) => `
        <div class="stat"><b>${esc(s.value)}</b><span>${esc(s.label)}</span></div>`).join('')}</div>` : ''}
    </div>
    <section class="sec">
      <div class="sec-head"><h2>Миссия</h2></div>
      <div class="card"><p style="font-size:13.5px;line-height:1.65;color:var(--muted)">${esc(co.mission || '')}</p></div>
    </section>
    <section class="sec">
      <div class="sec-head"><h2>Принципы</h2></div>
      <div class="principles">${arr(co.principles).map((p) => `
        <div class="principle"><b>${esc(p.title)}</b><p>${esc(p.text)}</p></div>`).join('')}</div>
    </section>
    <section class="sec">
      <div class="sec-head"><h2>Связаться</h2></div>
      <div class="card">
        ${arr(co.links).map((l) => `
          <button class="link-row" data-action="open-url" data-url="${esc(l.url)}">
            <span class="r-ico">${ico(l.icon || 'globe')}</span>
            <span class="r-txt"><b>${esc(l.label)}</b><span>${esc(String(l.url).replace(/^mailto:/, ''))}</span></span>
            ${ico('external', 'chev')}
          </button>`).join('')}
        <p style="margin-top:12px;font-size:11.5px;color:var(--dim)">${esc(co.city || '')} · ${esc(co.email || '')}</p>
      </div>
    </section>`;
  }

  function pvRoadmap() {
    const r = arr(S.content.roadmap);
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Дорожная карта</h1>
    </div>
    <div class="card"><div class="timeline">
      ${r.map((t) => `<div class="tl"><span>${esc(t.period)}</span><b>${esc(t.title)}</b><p>${esc(t.text)}</p></div>`).join('')}
    </div></div>`;
  }

  /* ------------------------------------------- что нового / обновления приложений */

  function outdatedApps() {
    return arr(S.content.android).filter((a) => {
      const v = a.packageName ? S.installed[a.packageName] : null;
      return !!(v && a.version && cmpVer(v, a.version) < 0);
    });
  }

  function pvWhatsNew() {
    const releases = arr(S.content.releases);
    if (!releases.length) {
      return `<div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
        <h1>Что нового</h1></div><div class="empty">Список изменений появится в content.json (поле releases).</div>`;
    }
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Что нового</h1>
    </div>
    <p style="font-size:13px;color:var(--muted);margin:-6px 0 14px">История версий хаба — что реально менялось.</p>
    ${releases.map((r, i) => `
      <div class="card" style="margin-top:${i ? '10px' : '0'}">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <b style="font-size:16px">v${esc(r.version)}</b>
          ${i === 0 ? '<span class="chip mint">текущая</span>' : ''}
          <span style="margin-left:auto;font-size:11.5px;color:var(--dim)">${esc(r.date || '')}</span>
        </div>
        <ul class="bullets" style="margin-top:10px">${arr(r.items).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      </div>`).join('')}`;
  }

  function installedApps() {
    return arr(S.content.android).filter((a) => a.packageName && S.installed[a.packageName]);
  }

  function pvInstalled() {
    const list = installedApps();
    if (!list.length) {
      return `<div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
        <h1>Установлено</h1></div>
        <div class="empty">${ico('android')}<p style="margin-top:10px">Ничего из экосистемы не установлено</p></div>`;
    }
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Установлено</h1>
    </div>
    <p style="font-size:13px;color:var(--muted);margin:-6px 0 14px">
      Найдено ${list.length} ${list.length === 1 ? 'приложение' : 'приложений'} из каталога на этом устройстве.</p>
    ${list.map((a) => {
      const v = S.installed[a.packageName];
      const stale = a.version && cmpVer(v, a.version) < 0;
      return `<div class="card" style="margin-top:10px">
        <div class="app-hero" style="padding:0">
          ${tile(a.tint, a.glyph, 54)}
          <div style="flex:1">
            <h2 style="font-size:16px">${esc(a.name)}</h2>
            <div class="meta"><span class="chip ${stale ? 'amber' : 'mint'}">${esc(v)}</span>
              ${stale ? `<span class="chip">в каталоге ${esc(a.version)}</span>` : ''}</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn btn-ghost" style="flex:1 1 110px" data-action="launch-app" data-pkg="${esc(a.packageName)}">Открыть</button>
          ${stale ? `<button class="btn btn-primary" style="flex:1 1 110px" data-action="install" data-id="${esc(a.id)}">Обновить</button>` : ''}
          <button class="btn btn-ghost" style="flex:0 0 auto" data-action="uninstall-app" data-pkg="${esc(a.packageName)}">${ico('close')}</button>
        </div>
      </div>`;
    }).join('')}`;
  }

  /* ------------------------------------------- аналитика на устройстве */

  const STAT_KEYS = ['app_open', 'download_start', 'install_launch', 'gate_shown', 'app_updates_check', 'screen'];

  function statsLocal() {
    try { return JSON.parse(localStorage.getItem('localStats') || '{}'); } catch (e) { return {}; }
  }

  function statsBump(name) {
    if (!flags().localStats) return;
    const st = statsLocal();
    st[name] = (st[name] || 0) + 1;
    st.__since = st.__since || Date.now();
    localStorage.setItem('localStats', JSON.stringify(st));
  }


  /* ============================================================
     ЭКСПЕРИМЕНТЫ
     • Микро-ЛМ — настоящая модель, которая обучается на телефоне
       (n-граммы с откатом), сохраняется в память и работает без сети.
     • Чат с семействами моделей компании — через пульт GrapeScript.
     • Голосовой режим — микрофон и синтез речи на устройстве.
     ============================================================ */

  const API_BASE = 'https://grapescript-control.vercel.app';

  /* ------------------------------------------------ микро-модель */

  const MicroLM = {
    data: null,
    ORDER: 3,
    CAP: 400000,

    empty() { return { n: {}, total: 0, vocab: 0, chars: 0, trained: 0 }; },

    load() {
      if (this.data) return this.data;
      try { this.data = JSON.parse(localStorage.getItem('microModel') || 'null'); } catch (e) { this.data = null; }
      if (!this.data || !this.data.n) this.data = this.empty();
      return this.data;
    },

    save() {
      try { localStorage.setItem('microModel', JSON.stringify(this.data)); }
      catch (e) { toast('Не хватило места: модель упрощена'); }
    },

    /** Кормим текст: строим таблицу «контекст → следующее слово». */
    train(text) {
      const d = this.load();
      const src = String(text || '').slice(0, this.CAP);
      const tokens = src.toLowerCase()
        .replace(/[«»"'`]/g, '')
        .split(/\s+/)
        .filter(Boolean);
      for (let i = 0; i < tokens.length; i++) {
        for (let k = 1; k <= this.ORDER; k++) {
          if (i - k < 0) continue;
          const ctx = tokens.slice(i - k, i).join(' ');
          const w = tokens[i];
          const bucket = d.n[ctx] || (d.n[ctx] = {});
          bucket[w] = (bucket[w] || 0) + 1;
        }
        d.total++;
      }
      d.chars += src.length;
      d.trained = Date.now();
      d.vocab = Object.keys(d.n).length;
      this.data = d;
      this.save();
      return { tokens: tokens.length, contexts: d.vocab };
    },

    /** Продолжение текста: длинный контекст пробуем первым, потом короче. */
    generate(prompt, count = 40, temp = 0.8) {
      const d = this.load();
      const words = String(prompt || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
      if (!words.length) words.push('grape');
      const out = [...words];
      for (let i = 0; i < count; i++) {
        let bucket = null;
        for (let k = this.ORDER; k >= 1 && !bucket; k--) {
          if (out.length < k) continue;
          bucket = d.n[out.slice(-k).join(' ')];
        }
        if (!bucket) break;
        const entries = Object.entries(bucket);
        // температура: чем выше, тем ровнее распределение
        const weights = entries.map(([, c]) => Math.pow(c, 1 / Math.max(0.15, temp)));
        const sum = weights.reduce((a, b) => a + b, 0);
        let r = Math.random() * sum;
        let pick = entries[entries.length - 1][0];
        for (let j = 0; j < entries.length; j++) {
          r -= weights[j];
          if (r <= 0) { pick = entries[j][0]; break; }
        }
        out.push(pick);
      }
      return out.join(' ');
    },

    stats() {
      const d = this.load();
      return {
        words: d.total || 0,
        contexts: d.vocab || 0,
        chars: d.chars || 0,
        kb: Math.round(JSON.stringify(d.n || {}).length / 1024),
        trained: d.trained || 0
      };
    },

    reset() {
      this.data = this.empty();
      localStorage.removeItem('microModel');
    }
  };

  /* ------------------------------------------------------ экраны */

  function pvExperiments() {
    const st = MicroLM.stats();
    const hasModel = st.words > 0;
    return `
    <div class="sec-head" style="margin-top:4px">
      <h1 style="font-size:22px;font-weight:780">Эксперименты</h1>
      <span class="chip">лаборатория</span>
    </div>
    <p class="hint" style="margin:-6px 2px 14px">
      Всё, что здесь есть, работает по-настоящему. Микро-ЛМ учится на этом телефоне,
      чат — на моделях компании.</p>

    <div class="card" data-action="go:microlm" style="cursor:pointer">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('code')}</span>
        <span class="r-txt"><b>Микро-ЛМ</b>
          <span>${hasModel ? `обучена: ${st.words} слов · ${st.contexts} контекстов` : 'обучи свою модель на телефоне'}</span></span>
        ${ico('chevron', 'chev')}
      </div>
    </div>

    <div class="card" data-action="go:chatmodels" style="cursor:pointer">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('chat')}</span>
        <span class="r-txt"><b>Чат с моделями</b>
          <span>семейства GrapeScript · интернет и агентные инструменты</span></span>
        ${ico('chevron', 'chev')}
      </div>
    </div>

    <div class="card" data-action="go:neuro" style="cursor:pointer">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('bolt')}</span>
        <span class="r-txt"><b>Нейро-ЛМ</b><span>нейросеть обучается градиентами на телефоне</span></span>
        ${ico('chevron', 'chev')}
      </div>
    </div>

    <div class="card" data-action="go:images" style="cursor:pointer">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('sparkle')}</span>
        <span class="r-txt"><b>Картинки</b><span>генерация по тексту, без ключей</span></span>
        ${ico('chevron', 'chev')}
      </div>
    </div>

    <div class="card" data-action="go:research" style="cursor:pointer">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('globe')}</span>
        <span class="r-txt"><b>Исследователь</b><span>сам читает источники и отвечает со сносками</span></span>
        ${ico('chevron', 'chev')}
      </div>
    </div>

    <div class="card" data-action="go:call" style="cursor:pointer">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('chat')}</span>
        <span class="r-txt"><b>Звонок с моделью</b><span>говори голосом, ответ звучит вслух</span></span>
        ${ico('chevron', 'chev')}
      </div>
    </div>

    <div class="card">
      <div class="row" style="border-bottom:0">
        <span class="r-ico">${ico('sparkle')}</span>
        <span class="r-txt"><b>Голосовой режим</b>
          <span>говори в микрофон, ответ прозвучит вслух</span></span>
        <button class="btn btn-sm btn-primary" data-action="voice-demo">Проверить</button>
      </div>
    </div>

    <div class="hint" style="margin-top:14px">
      Обучение больших моделей (веса) требует отдельного движка — здесь учатся знания,
      промпт и микро-модель. Дальше: адаптеры на устройстве.</div>`;
  }

  function pvMicrolm() {
    const st = MicroLM.stats();
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Микро-ЛМ</h1>
    </div>
    <p class="hint" style="margin:-6px 2px 14px">
      Модель на n-граммах учится прямо на телефоне, без сервера и без сети.
      Чем больше текста — тем связнее ответы.</p>

    <div class="card">
      <div class="stats" style="display:flex;gap:10px">
        <div class="stat" style="flex:1"><b>${st.words}</b><span>слов</span></div>
        <div class="stat" style="flex:1"><b>${st.contexts}</b><span>контекстов</span></div>
        <div class="stat" style="flex:1"><b>${st.kb} КБ</b><span>в памяти</span></div>
      </div>
      ${st.trained ? `<div class="hint" style="margin-top:10px">Обучена ${new Date(st.trained).toLocaleString('ru-RU')}</div>` : ''}
    </div>

    <div class="field">
      <textarea id="microTrain" placeholder="Вставь текст: статью, переписку, документацию — всё, чему должна научиться модель"
        style="min-height:120px"></textarea>
    </div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn btn-primary" style="flex:1" data-action="micro-train">Обучить на тексте</button>
      <button class="btn btn-ghost" data-action="micro-github">Взять из репозитория</button>
    </div>

    <div class="field" style="margin-top:18px">
      <input id="microPrompt" placeholder="Начало фразы, например: grapescript" value="grapescript">
    </div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn btn-mint" style="flex:1" data-action="micro-gen" ${st.words ? '' : 'disabled'}>Сгенерировать</button>
      <button class="btn btn-ghost" data-action="micro-reset">Сброс</button>
    </div>
    <div id="microOut" class="card" style="margin-top:12px;display:none"></div>`;
  }

  async function apiCall(path, opts) {
    const o = opts || {};
    const url = API_BASE + path;
    try {
      return await netJson(url, { method: o.method || 'GET', body: o.body || '' });
    } catch (e) {
      // запасной адрес: то же API на GitHub Pages (только чтение)
      throw new Error(e.message || 'пульт недоступен');
    }
  }

  async function pvChatModels() {
    let models = [];
    let err = '';
    try { models = (await apiCall('/api/models')).models || []; }
    catch (e) { err = e.message; }
    if (err) {
      return `<div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
        <h1>Чат с моделями</h1></div>
        <div class="empty">${ico('alert')}<p style="margin-top:10px">Пульт недоступен: ${esc(err)}</p></div>`;
    }
    if (!models.length) {
      return `<div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
        <h1>Чат с моделями</h1></div>
        <div class="empty">${ico('chat')}<p style="margin-top:10px">
          Моделей пока нет. Владелец создаёт семейства в GSP Admin → Модели.</p></div>`;
    }
    return `
    <div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Чат с моделями</h1></div>
    <p class="hint" style="margin:-6px 2px 14px">Все модели компании открыты — выбирай и общайся.</p>
    <div class="list">
      ${models.map((m) => `<button class="app-row" data-action="chat-open" data-id="${esc(m.id)}">
        ${tile(m.color || '#a78bfa', m.glyph || 'AI', 46)}
        <div class="r-txt" style="flex:1">
          <h3>${esc(m.name)}</h3>
          <p>${esc(m.tagline || m.family || '')}</p>
        </div>
        ${m.internet ? '<span class="chip mint">сеть</span>' : ''}
      </button>`).join('')}
    </div>`;
  }

  function pvChat() {
    const m = S.chatModel;
    if (!m) return pvChatModels();
    const msgs = S.chatMsgs || [];
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>${esc(m.name)}</h1>
      <button class="icon-btn" data-action="chat-voice" title="Голос">${ico('chat')}</button>
    </div>
    <div id="chatLog" style="display:flex;flex-direction:column;gap:10px;margin-bottom:96px">
      ${msgs.length ? msgs.map((x) => `
        <div class="card" style="align-self:${x.role === 'user' ? 'flex-end' : 'flex-start'};
             max-width:88%;background:${x.role === 'user' ? 'rgba(167,139,250,.18)' : ''}">
          <div style="font-size:13.5px;line-height:1.5;white-space:pre-wrap">${esc(x.content)}</div>
        </div>`).join('') : `<div class="empty">${ico('chat')}<p style="margin-top:10px">
          Спроси что-нибудь — модель ответит и при необходимости сходит в интернет.</p></div>`}
    </div>
    <div style="position:fixed;left:12px;right:12px;bottom:86px;display:flex;gap:8px">
      <input id="chatInput" placeholder="Сообщение…" style="flex:1">
      <button class="btn btn-primary" data-action="chat-send">→</button>
    </div>`;
  }

  /* ----------------------------------------------------- действия */

  async function chatSend() {
    const input = document.getElementById('chatInput');
    const text = (input?.value || '').trim();
    if (!text || !S.chatModel) return;
    input.value = '';
    S.chatMsgs = S.chatMsgs || [];
    S.chatMsgs.push({ role: 'user', content: text });
    S.chatMsgs.push({ role: 'assistant', content: '…' });
    render();
    try {
      const r = await apiCall('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          modelId: S.chatModel.id,
          session: S.sessionId,
          messages: S.chatMsgs.filter((x) => x.content !== '…')
        })
      });
      S.chatMsgs[S.chatMsgs.length - 1] = { role: 'assistant', content: r.answer };
      if (r.usedTools?.length) toast('Модель читала: ' + r.usedTools.join(', '), 4000);
      try { if (S.voiceOn && N.speak) N.speak(r.answer); } catch (e) {}
    } catch (e) {
      S.chatMsgs[S.chatMsgs.length - 1] = {
        role: 'assistant',
        content: 'Не получилось: ' + e.message
      };
    }
    render();
    const log = document.getElementById('chatLog');
    if (log) log.scrollTop = log.scrollHeight;
  }


  /* ============================================================
     ЭКСПЕРИМЕНТЫ 2.0
     Картинки, исследователь, звонок и нейросеть, которая реально
     обучается градиентами на этом телефоне.
     ============================================================ */

  /* ---------------- нейросеть: char-MLP с обратным распространением */

  /* ------------------------------------------------------------ Нейро-ЛМ
     Настоящая языковая модель на символах: контекст 6 → 32 tanh → softmax.
     Обучение — обратное распространение с Adam, проход по всему тексту.
     Ничего не имитируется: веса реально меняются, ошибка реально падает. */
  const Neuro = {
    ctx: 6,
    hidden: 32,
    vocab: [],
    index: {},
    text: '',
    W1: null, b1: null, W2: null, b2: null,
    m: {}, v: {},
    t: 0,
    epoch: 0,
    loss: 0,
    best: Infinity,
    steps: 0,
    history: [],
    running: false,
    x: null,

    params() {
      return this.W1 ? this.W1.length + this.b1.length + this.W2.length + this.b2.length : 0;
    },

    build(text) {
      this.text = String(text || '').replace(/\r\n?/g, '\n').slice(0, 200000);
      const chars = Array.from(new Set(this.text.split(''))).sort();
      this.vocab = chars;
      this.index = {};
      chars.forEach((c, i) => { this.index[c] = i; });
      const V = Math.max(2, chars.length);
      const H = this.hidden;
      const C = this.ctx;
      this.W1 = new Float32Array(C * V * H);
      this.b1 = new Float32Array(H);
      this.W2 = new Float32Array(H * V);
      this.b2 = new Float32Array(V);
      const s1 = Math.sqrt(2 / (C * V));
      const s2 = Math.sqrt(1 / H);
      for (let i = 0; i < this.W1.length; i++) this.W1[i] = (Math.random() * 2 - 1) * s1;
      for (let i = 0; i < this.W2.length; i++) this.W2[i] = (Math.random() * 2 - 1) * s2;
      this.m = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.v = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.x = new Int32Array(C);
      this.t = 0;
      this.epoch = 0;
      this.loss = 0;
      this.best = Infinity;
      this.steps = 0;
      this.history = [];
      return { vocab: V, params: this.params() };
    },

    halted: false,

    /** Один пример: контекст из pos символов → символ pos+ctx. Обновляет веса (Adam). */
    learn(pos, lr = 0.01) {
      const { ctx, hidden: H, index, text, x } = this;
      const V = this.vocab.length;
      const tIdx = index[text[pos + ctx]];
      if (tIdx === undefined) return null;
      for (let c = 0; c < ctx; c++) x[c] = index[text[pos + c]] ?? 0;

      const h = new Float32Array(H);
      for (let i = 0; i < H; i++) h[i] = this.b1[i];
      for (let c = 0; c < ctx; c++) {
        const off = (c * V + x[c]) * H;
        for (let i = 0; i < H; i++) h[i] += this.W1[off + i];
      }
      for (let i = 0; i < H; i++) h[i] = Math.tanh(h[i]);

      const logits = new Float32Array(V);
      for (let v = 0; v < V; v++) logits[v] = this.b2[v];
      for (let i = 0; i < H; i++) {
        const hv = h[i];
        if (!hv) continue;
        const off = i * V;
        for (let v = 0; v < V; v++) logits[v] += this.W2[off + v] * hv;
      }
      let max = -Infinity;
      for (let v = 0; v < V; v++) if (logits[v] > max) max = logits[v];
      let sum = 0;
      const p = new Float32Array(V);
      for (let v = 0; v < V; v++) { p[v] = Math.exp(logits[v] - max); sum += p[v]; }
      if (!(sum > 0) || !isFinite(sum)) return null;
      for (let v = 0; v < V; v++) p[v] /= sum;
      const loss = -Math.log(Math.max(p[tIdx], 1e-9));
      if (!isFinite(loss)) return null;

      // градиент softmax + кросс-энтропия
      p[tIdx] -= 1;
      this.t++;
      const b1 = 0.9, b2 = 0.999, eps = 1e-8;
      const corr = Math.sqrt(1 - Math.pow(b2, this.t)) / (1 - Math.pow(b1, this.t));
      const M = this.m, Vv = this.v;
      const upd = (W, Mm, Vv2, i, g) => {
        if (g > 1) g = 1; else if (g < -1) g = -1;
        Mm[i] = b1 * Mm[i] + (1 - b1) * g;
        Vv2[i] = b2 * Vv2[i] + (1 - b2) * g * g;
        W[i] -= lr * corr * Mm[i] / (Math.sqrt(Vv2[i]) + eps);
      };

      // скрытый слой
      const dh = new Float32Array(H);
      for (let i = 0; i < H; i++) {
        const off = i * V;
        let g = 0;
        for (let v = 0; v < V; v++) {
          const d = p[v];
          if (!d) continue;
          g += this.W2[off + v] * d;
          upd(this.W2, M.W2, Vv.W2, off + v, d * h[i]);
        }
        dh[i] = g * (1 - h[i] * h[i]);
      }
      for (let v = 0; v < V; v++) upd(this.b2, M.b2, Vv.b2, v, p[v]);
      for (let i = 0; i < H; i++) {
        const d = dh[i];
        if (!d || !isFinite(d)) continue;
        upd(this.b1, M.b1, Vv.b1, i, d);
        for (let c = 0; c < ctx; c++) upd(this.W1, M.W1, Vv.W1, (c * V + x[c]) * H + i, d);
      }
      this.loss = loss;
      this.steps++;
      return loss;
    },

    /** Обучение: epochs проходов по тексту, с уступками браузеру между порциями. */
    async train(text, epochs, onTick) {
      if (!this.W1 || text !== this.text) this.build(text);
      const N = this.text.length - this.ctx - 1;
      if (N < 32) { onTick && onTick(0, 1, 1, 0, 'текст слишком короткий'); return { steps: 0, loss: 1, epochs: 0 }; }
      this.running = true;
      this.halted = false;
      const total = epochs * N;
      let done = 0;
      const chunk = 400;
      for (let e = 0; e < epochs && this.running; e++) {
        let sum = 0, cnt = 0;
        for (let pos = 0; pos < N; pos += chunk) {
          for (let k = pos; k < Math.min(N, pos + chunk); k++) {
            const l = this.learn(k, 0.01);
            if (l !== null) { sum += l; cnt++; }
          }
          done += Math.min(chunk, N - pos);
          if (this.loss > 0 && this.loss < this.best) this.best = this.loss;
          onTick && onTick(done, total, this.loss, this.epoch, `${this.running ? 'обучаю' : 'остановлено'} · эпоха ${e + 1}/${epochs} · ошибка ${(sum / Math.max(1, cnt)).toFixed(3)}`);
          await new Promise((r) => setTimeout(r, 0));
          if (!this.running) break;
        }
        this.epoch++;
        const mean = sum / Math.max(1, cnt);
        this.history.push(mean);
        if (this.history.length > 40) this.history.shift();
        this.loss = mean;
        if (mean < this.best) this.best = mean;
        if (!isFinite(mean)) { this.build(this.text); break; }
      }
      this.running = false;
      return { steps: this.steps, loss: this.loss, epochs: this.epoch };
    },

    stop() { this.running = false; this.halted = true; },

    peek(pos) {
      const { ctx, hidden: H, index } = this;
      const V = this.vocab.length;
      const x = new Int32Array(ctx);
      for (let c = 0; c < ctx; c++) x[c] = index[pos[c]] ?? 0;
      const h = new Float32Array(H);
      for (let i = 0; i < H; i++) h[i] = this.b1[i];
      for (let c = 0; c < ctx; c++) {
        const off = (c * V + x[c]) * H;
        for (let i = 0; i < H; i++) h[i] += this.W1[off + i];
      }
      for (let i = 0; i < H; i++) h[i] = Math.tanh(h[i]);
      const logits = new Float32Array(V);
      for (let v = 0; v < V; v++) logits[v] = this.b2[v];
      for (let i = 0; i < H; i++) {
        const hv = h[i];
        if (!hv) continue;
        const off = i * V;
        for (let v = 0; v < V; v++) logits[v] += this.W2[off + v] * hv;
      }
      return logits;
    },

    generate(seed, count = 120, temp = 0.75) {
      const { ctx, vocab: chars, index } = this;
      if (!this.W1 || !chars.length) return '';
      let out = String(seed || chars[0]);
      if (!out.length) out = chars[0];
      while (out.length < ctx) out = out[0] + out;
      for (let n = 0; n < count; n++) {
        const win = out.slice(-ctx).split('');
        const logits = this.peek(win);
        const V = chars.length;
        // top-k = 8, чтобы не было мусора, и температура
        const T = Math.max(0.15, temp);
        const idx = Array.from({ length: V }, (_, v) => v).sort((a, b) => logits[b] - logits[a]).slice(0, Math.min(8, V));
        let mx = -Infinity;
        for (const v of idx) if (logits[v] > mx) mx = logits[v];
        let sum = 0;
        const pr = idx.map((v) => { const e = Math.exp((logits[v] - mx) / T); sum += e; return e; });
        let r = Math.random() * sum;
        let chosen = idx[idx.length - 1];
        for (let i = 0; i < idx.length; i++) { r -= pr[i]; if (r <= 0) { chosen = idx[i]; break; } }
        out += chars[chosen] ?? ' ';
      }
      return out;
    },

    /** Установка готовых весов из файла: манифест + сырые fp32. */
    install(buffer, meta) {
      const C = meta.arch.ctx;
      const H = meta.arch.hidden;
      const V = meta.arch.vocab;
      const vocab = meta.vocabChars || '';
      const need = (C * V * H + H + H * V + V) * 4;
      if (buffer.byteLength !== need) throw new Error(`ожидалось ${need} байт, пришло ${buffer.byteLength}`);
      const f = new Float32Array(buffer);
      let o = 0;
      const take = (n) => { const a = f.subarray(o, o + n); o += n; return new Float32Array(a); };
      this.ctx = C;
      this.hidden = H;
      this.vocab = vocab.split('');
      this.index = {};
      this.vocab.forEach((c, i) => { this.index[c] = i; });
      this.W1 = take(C * V * H);
      this.b1 = take(H);
      this.W2 = take(H * V);
      this.b2 = take(V);
      this.m = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.v = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.x = new Int32Array(C);
      this.t = 0;
      this.epoch = 0;
      this.steps = meta.steps || 0;
      this.loss = meta.loss || 0;
      this.history = [];
      this.text = '';
      return { params: this.params(), vocab: V, ctx: C, hidden: H };
    },

    /** Скачивание текущих весов как .bin (fp32, как в манифесте). */
    toBuffer() {
      if (!this.W1) return null;
      const parts = [this.W1, this.b1, this.W2, this.b2];
      const size = parts.reduce((n, a) => n + a.byteLength, 0);
      const out = new Uint8Array(size);
      let o = 0;
      for (const a of parts) { out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o); o += a.byteLength; }
      return out.buffer;
    },

    /** Веса в localStorage: <32 символа> не нужны — всё честно, base64 по Float32. */
    save() {
      if (!this.W1) return false;
      const b64 = (a) => {
        const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
        let s = '';
        for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
        return btoa(s);
      };
      const pack = { ctx: this.ctx, hidden: this.hidden, vocab: this.vocab.join(''), epoch: this.epoch, loss: this.loss, steps: this.steps,
        W1: b64(this.W1), b1: b64(this.b1), W2: b64(this.W2), b2: b64(this.b2) };
      try { localStorage.setItem('neuro-weights', JSON.stringify(pack)); return true; } catch (e) { return false; }
    },

    load() {
      let pack;
      try { pack = JSON.parse(localStorage.getItem('neuro-weights') || 'null'); } catch (e) { pack = null; }
      if (!pack || !pack.W1) return false;
      const unb = (s) => {
        const bin = atob(s);
        const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new Float32Array(u.buffer);
      };
      this.ctx = pack.ctx || this.ctx;
      this.hidden = pack.hidden || this.hidden;
      this.vocab = pack.vocab.split('');
      this.index = {};
      this.vocab.forEach((c, i) => { this.index[c] = i; });
      this.W1 = unb(pack.W1); this.b1 = unb(pack.b1); this.W2 = unb(pack.W2); this.b2 = unb(pack.b2);
      const V = this.vocab.length, H = this.hidden;
      this.m = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.v = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.x = new Int32Array(this.ctx);
      this.epoch = pack.epoch || 0;
      this.loss = pack.loss || 0;
      this.steps = pack.steps || 0;
      this.t = 0;
      this.text = this.text || '';
      return true;
    }
  };

  /* ------------------------------------------------------- картинки */

  function pvImages() {
    const g = S.images || [];
    return `
    <div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Картинки</h1></div>
    <p class="hint" style="margin:-6px 2px 12px">Генерация по тексту, без ключей. Стиль GrapeScript подставляется сам.</p>
    <div class="field">
      <textarea id="imgPrompt" placeholder="фиолетовый виноград в стиле метро, неон, стекло" style="min-height:76px"></textarea>
    </div>
    <button class="btn btn-primary btn-block" style="margin-top:10px" data-action="img-gen">Сгенерировать</button>
    <div id="imgOut" style="margin-top:14px"></div>
    ${g.length ? `<div class="sec-head" style="margin-top:18px"><h2 style="font-size:15px">Недавние</h2></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        ${g.slice(0, 6).map((x) => `<img src="${esc(x.url)}" style="width:100%;border-radius:14px" alt="${esc(x.prompt)}">`).join('')}
      </div>` : ''}`;
  }

  /* -------------------------------------------------- исследователь */

  function pvResearch() {
    const last = S.research;
    return `
    <div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Исследователь</h1></div>
    <p class="hint" style="margin:-6px 2px 12px">
      Сам собирает источники (Википедия и указанные ссылки), читает их и отвечает со сносками.</p>
    <div class="field"><input id="rsQuestion" placeholder="Что нужно выяснить?"></div>
    <button class="btn btn-primary btn-block" style="margin-top:10px" data-action="rs-go">Исследовать</button>
    ${last ? `<div class="card" style="margin-top:14px">
      <div style="font-size:13.5px;line-height:1.6;white-space:pre-wrap">${esc(last.answer)}</div>
      <div class="hint" style="margin-top:12px">Источники:</div>
      ${(last.sources || []).map((s2, i) => `<div class="hint" style="margin-top:4px">[${i + 1}] ${esc(s2.title || s2.url)} · ${s2.chars} симв.</div>`).join('')}
    </div>` : ''}`;
  }

  /* ------------------------------------------------------- звонок */

  function pvCall() {
    const m = S.chatModel;
    return `
    <div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Звонок</h1></div>
    <div class="card" style="text-align:center;padding:26px 16px">
      <div class="tile" style="width:76px;height:76px;border-radius:24px;margin:0 auto;font-size:22px;
        display:grid;place-items:center;background:linear-gradient(150deg,#a78bfa,#6d4bd8);color:#170a33;font-weight:800">
        ${esc((m?.name || 'AI').slice(0, 2).toUpperCase())}</div>
      <h2 style="font-size:18px;margin-top:12px">${esc(m?.name || 'Выбери модель в чате')}</h2>
      <p class="hint">Нажми «Говорить», задай вопрос голосом — ответ прозвучит вслух.</p>
      <button class="btn btn-primary btn-block" style="margin-top:16px" data-action="call-talk">
        ${ico('chat')} Говорить</button>
      <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="call-hangup">Завершить</button>
    </div>
    <div id="callLog" class="hint" style="margin-top:12px">${esc(S.callLog || '')}</div>`;
  }

  /* ------------------------------------------------------- нейро */

  function sparkline(hist) {
    if (!hist || hist.length < 2) return '';
    const w = 260, h = 44;
    const max = Math.max(...hist), min = Math.min(...hist);
    const span = Math.max(1e-6, max - min);
    const pts = hist.map((v, i) => `${(i / (hist.length - 1)) * w},${h - ((v - min) / span) * (h - 6) - 3}`).join(' ');
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:44px;margin-top:8px">
      <polyline points="${pts}" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linejoin="round"/>
    </svg>`;
  }

  function pvNeuro() {
    const st = S.neuro || {};
    const hist = Neuro.history || [];
    const ppl = st.loss > 0 ? Math.exp(st.loss).toFixed(1) : '—';
    return `
    <div class="page-head"><button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Нейро-ЛМ</h1></div>
    <p class="hint" style="margin:-6px 2px 12px">
      Настоящая языковая модель: 6 символов контекста → 32 нейрона (tanh) → буквы.
      Обучение — обратное распространение с Adam, считается прямо на этом телефоне.
      Веса можно сохранить в память устройства.</p>

    <div class="card">
      <div class="stats" style="display:flex;gap:10px">
        <div class="stat" style="flex:1"><b>${st.epoch || 0}</b><span>эпох</span></div>
        <div class="stat" style="flex:1"><b>${st.loss > 0 ? (st.loss < 0.01 ? st.loss.toFixed(4) : st.loss.toFixed(3)) : '—'}</b><span>ошибка</span></div>
        <div class="stat" style="flex:1"><b>${ppl}</b><span>перплексия</span></div>
        <div class="stat" style="flex:1"><b>${(Neuro.params() / 1000).toFixed(0)}k</b><span>весов</span></div>
      </div>
      <div class="bar" style="margin-top:12px"><i style="width:${Math.min(100, Math.round((st.progress || 0) * 100))}%"></i></div>
      <div class="hint" id="neuroStatus" style="margin-top:8px">${esc(st.status || 'готова к обучению')}</div>
      <div id="neuroChart">${sparkline(hist)}</div>
    </div>

    <div class="field" style="margin-top:14px">
      <textarea id="neuroText" style="min-height:110px"
        placeholder="Текст для обучения — чем больше, тем связнее речь. Нажми «Из репозитория», чтобы взять историю проекта.">${esc(st.text || '')}</textarea>
    </div>
    <div class="btn-row" style="margin-top:10px">
      <button class="btn btn-primary" style="flex:2 1 60%" data-action="neuro-train">Обучить (3 эпохи)</button>
      <button class="btn btn-ghost" data-action="neuro-stop">Стоп</button>
    </div>
    <div class="btn-row" style="margin-top:8px">
      <button class="btn btn-ghost" data-action="neuro-sample">Из репозитория</button>
      <button class="btn btn-ghost" data-action="neuro-save">Сохранить веса</button>
      <button class="btn btn-ghost" data-action="neuro-load">Загрузить</button>
      <button class="btn btn-ghost" data-action="neuro-download">Скачать .bin</button>
    </div>

    <div class="sec-head" style="margin-top:18px"><h2 style="font-size:15px">Готовые большие веса</h2></div>
    <p class="hint" style="margin:-4px 2px 8px">Обучены на корпусе проекта на сервере. Скачиваются один раз и работают без сети.</p>
    <div class="btn-row">
      <button class="btn btn-mint" data-action="neuro-fetch:ru">RU · 686 тыс</button>
      <button class="btn btn-mint" data-action="neuro-fetch:xl">XL · 1,55 млн</button>
      <button class="btn btn-mint" data-action="neuro-fetch:xxl">XXL · 4,56 млн</button>
    </div>

    <div class="sec-head" style="margin-top:18px"><h2 style="font-size:15px">Продолжить текст</h2></div>
    <div class="field"><input id="neuroSeed" value="${esc(st.seed || 'нейросеть')}" placeholder="начало текста"></div>
    <div class="field" style="margin-top:8px">
      <label class="hint">Температура: <b id="neuroTempVal">${(st.temp || 0.75).toFixed(2)}</b> (ниже — точнее, выше — смелее)</label>
      <input id="neuroTemp" type="range" min="0.2" max="1.4" step="0.05" value="${st.temp || 0.75}"
        oninput="document.getElementById('neuroTempVal').textContent=Number(this.value).toFixed(2)">
    </div>
    <button class="btn btn-mint btn-block" style="margin-top:10px" data-action="neuro-gen">Продолжить текст</button>
    <div id="neuroOut" class="card" style="margin-top:12px;display:none"></div>`;
  }

  function pvAnalytics() {
    const st = statsLocal();
    const since = st.__since ? new Date(st.__since).toLocaleDateString('ru-RU') : '—';
    const rows = STAT_KEYS
      .map((k) => ({ k, v: st[k] || 0 }))
      .filter((r) => r.v > 0)
      .sort((a, b) => b.v - a.v);
    const max = rows.length ? rows[0].v : 1;
    const label = {
      app_open: 'Открытий хаба', download_start: 'Начатых загрузок', install_launch: 'Установок запущено',
      gate_shown: 'Показов блокировки GSP', app_updates_check: 'Проверок обновлений', screen: 'Переходов по экранам'
    };
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Аналитика</h1>
    </div>
    <p style="font-size:13px;color:var(--muted);margin:-6px 0 14px">
      Считается только на этом устройстве, никуда не отправляется. С ${esc(since)}.</p>
    <div class="card">
      ${rows.length ? rows.map((r) => `
        <div style="margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px">
            <span>${esc(label[r.k] || r.k)}</span><b>${r.v}</b>
          </div>
          <div style="height:8px;border-radius:6px;background:rgba(30,155,216,.14);overflow:hidden">
            <div style="height:100%;width:${Math.max(6, Math.round(r.v * 100 / max))}%;
              background:linear-gradient(90deg,#8ee1ff,#1e93d2);border-radius:6px"></div>
          </div>
        </div>`).join('') : '<div class="empty">Пока нет данных</div>'}
    </div>
    <button class="btn btn-ghost btn-block" style="margin-top:12px" data-action="reset-stats">Сбросить счётчики</button>`;
  }

  function sheetAppUpdates(list) {
    if (!list.length) {
      toast('Все приложения из каталога обновлены');
      return;
    }
    openSheet(`
      <h2 class="sheet-title">Есть обновления · ${list.length}</h2>
      <p class="sheet-sub">Версии в каталоге новее установленных на этом устройстве.</p>
      ${list.map((a) => `
        <button class="link-row" data-action="install" data-id="${esc(a.id)}">
          <span class="r-ico" style="background:linear-gradient(150deg,${esc(a.tint)},${esc(a.tint)}66);color:#fff">${esc(a.glyph)}</span>
          <span class="r-txt"><b>${esc(a.name)}</b>
            <span>${esc(S.installed[a.packageName] || '')} → ${esc(a.version)} · ${esc(a.size || '')}</span></span>
          ${ico('download', 'chev')}
        </button>`).join('')}
      <div class="s-actions" style="margin-top:14px">
        <button class="btn btn-ghost" data-action="close-sheet">Закрыть</button>
      </div>`);
  }

  function pvUpdates() {
    const cur = 'v' + (S.env.versionName || '1.0.0') + ' · code ' + (S.env.versionCode || 1);
    const u = S.update;
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Обновления</h1>
    </div>
    <div class="card">
      <div style="display:flex;align-items:center;gap:12px">
        <span class="r-ico" style="width:44px;height:44px;border-radius:14px;background:rgba(139,92,246,.18);color:var(--grape-2);display:grid;place-items:center">${ico('download')}</span>
        <div style="flex:1">
          <b style="font-size:14.5px">GrapeScript Hub</b>
          <p style="font-size:12px;color:var(--dim);margin-top:2px">${esc(cur)}</p>
        </div>
        ${u ? '<span class="chip mint">есть обновление</span>' : '<span class="chip">актуально</span>'}
      </div>
      ${u ? `
        <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line)">
          <div style="display:flex;justify-content:space-between;align-items:baseline">
            <b style="font-size:14px">Версия ${esc(u.versionName)}</b>
            <span class="chip">${esc(u.size || '')}</span>
          </div>
          ${arr(u.changelog).length ? `<ul class="changelog">${arr(u.changelog).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
          <button class="btn btn-primary btn-block" style="margin-top:16px" data-action="download-hub">
            ${ico('download')} Скачать и установить</button>
        </div>` : ''}
      <button class="btn btn-ghost btn-block" style="margin-top:12px" data-action="check-update">
        ${ico('refresh')} Проверить обновления</button>
    </div>
    ${S.pendingApk ? `<div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Файл готов к установке</b>
      <p style="font-size:11.5px;color:var(--dim);margin-top:3px">${esc(S.pendingApk)}</p>
      <button class="btn btn-mint btn-block" style="margin-top:12px" data-action="install-pending">
        ${ico('check')} Установить сейчас</button>
    </div>` : ''}
    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Манифест обновлений</b>
      <p style="font-size:11.5px;color:var(--dim);margin-top:4px;word-break:break-all">${esc(S.env.updateUrl || 'не задан — укажите адрес в настройках')}</p>
      <p style="font-size:11.5px;color:var(--dim);margin-top:8px;line-height:1.5">
        Хаб скачивает JSON с полями versionCode, versionName, apkUrl, sha256 и предлагает установку.
        Подойдёт GitHub Releases, свой сервер или любой статический хостинг.</p>
    </div>`;
  }

  function pvSettings() {
    const canInstall = (() => { try { return N.canInstall(); } catch (e) { return true; } })();
    return `
    <div class="page-head">
      <button class="back-btn" data-action="back">${ico('back')}</button>
      <h1>Настройки</h1>
    </div>

    <div class="card">
      <div class="field" style="margin-top:0">
        <label>Тема</label>
        <div class="segmented" style="margin:8px 0 0">
          <button class="${S.theme === 'aero' ? 'on' : ''}" data-action="set-theme" data-mode="aero">${ico('globe')} Aero</button>
          <button class="${S.theme === 'dark' ? 'on' : ''}" data-action="set-theme" data-mode="dark">${ico('moon')} Тёмная</button>
          <button class="${S.theme === 'light' ? 'on' : ''}" data-action="set-theme" data-mode="light">${ico('sun')} Светлая</button>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Версии и обновления</b>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <button class="btn btn-ghost" style="flex:1 1 150px" data-action="whatsnew">${ico('sparkle')} Что нового</button>
        <button class="btn btn-ghost" style="flex:1 1 150px" data-action="check-app-updates">${ico('refresh')} Приложения</button>
        <button class="btn btn-ghost" style="flex:1 1 150px" data-action="analytics">${ico('chart')} Аналитика</button>
      </div>
      <div class="hint" style="margin-top:10px">
        Флаги сервера: ПК-раздел ${flags().desktopTab ? 'вкл' : 'выкл'} ·
        мин. версия ${flags().minHubVersionCode || 'нет'} ·
        стоп-кран ${flags().killSwitch ? 'включён' : 'выключен'}
      </div>
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Источники данных</b>
      <div class="field">
        <label>Адрес контента (content.json)</label>
        <input id="inContent" type="url" inputmode="url" placeholder="https://ваш-сайт/hub/content.json"
          value="${esc(S.env.contentUrl || '')}">
        <div class="hint">Каталог, новости и тексты. Пусто — используется встроенный контент из APK.</div>
      </div>
      <div class="field">
        <label>Манифест обновлений (update.json)</label>
        <input id="inUpdate" type="url" inputmode="url" placeholder="https://ваш-сайт/hub/update.json"
          value="${esc(S.env.updateUrl || '')}">
        <div class="hint">Проверяется при запуске и по кнопке «Обновления».</div>
      </div>
      <button class="btn btn-primary btn-block" style="margin-top:14px" data-action="save-sources">
        ${ico('check')} Сохранить и синхронизировать</button>
      <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="sync-content">
        ${ico('refresh')} Обновить контент сейчас</button>
    </div>

    <div class="card" style="margin-top:10px">
      <button class="row" style="border-bottom:0" data-action="${canInstall ? 'go:updates' : 'install-perm'}">
        <span class="r-ico" style="${canInstall ? '' : 'background:rgba(255,179,92,.16);color:var(--amber)'}">
          ${ico(canInstall ? 'shield' : 'alert')}</span>
        <span class="r-txt"><b>${canInstall ? 'Установка разрешена' : 'Разрешите установку'}</b>
          <span>${canInstall ? 'Хаб может устанавливать свои обновления' : 'Android требует подтверждение источника'}</span></span>
        ${ico('chevron', 'chev')}
      </button>
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Скачанные файлы</b>
      <div id="dlList" style="margin-top:8px"><p style="font-size:12px;color:var(--dim)">Загрузка списка…</p></div>
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Доступ к функциям</b>
      <div class="hint" style="margin-top:4px">
        ${openAccess()
          ? 'Открыт для всех: каталог, установка, обновления, эксперименты, чат, картинки, исследователь, звонок и модели работают без плагина GSP.'
          : 'Включён режим «только с GSP». Нажми кнопку, чтобы открыть всё.'}
      </div>
      <button class="btn ${openAccess() ? 'btn-ghost' : 'btn-primary'} btn-block" style="margin-top:8px"
        data-action="toggle-access">${openAccess() ? 'Оставить открытым для всех' : 'Открыть все функции для всех'}</button>
    </div>

    <div class="card">
      <b style="font-size:13.5px">Плагин GSP</b>
      <div style="margin-top:10px">${gateDiagnostics()}</div>
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="btn btn-ghost btn-sm" style="flex:1" data-action="gsp-refresh">
          ${ico('refresh')} Обновить статус</button>
        <button class="btn btn-primary btn-sm" style="flex:1" data-action="gsp-open">
          ${ico('shield')} Открыть GSP</button>
      </div>
      <p class="hint" style="margin-top:10px">Без активного GSP хаб блокируется: плагин проверяет подпись,
        хранит активацию и собирает минимальный журнал событий.</p>
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Хот-релоад UI <span class="chip">dev</span></b>
      <p class="hint" style="margin-top:6px">Правки <code>index.html</code>, <code>style.css</code> и
        <code>app.js</code> в репозитории подхватываются каждые 6 секунд — без пересборки APK.
        Java-код так не обновляется, для него есть обычное самообновление.</p>
      <div class="segmented" style="margin:10px 0 0">
        <button class="${S.hot.enabled ? 'on' : ''}" data-action="hot-toggle" data-on="1">${ico('refresh')} Включён</button>
        <button class="${!S.hot.enabled ? 'on' : ''}" data-action="hot-toggle" data-on="0">Выключен</button>
      </div>
      <div class="field">
        <label>hot.json</label>
        <input id="inHot" type="url" inputmode="url"
          placeholder="https://raw.githubusercontent.com/<user>/<repo>/main/hub/hot.json"
          value="${esc(S.hot.url || '')}">
        <div class="hint">Формат: {"uiVersion": 3, "baseUrl": "https://.../hub/www/"}</div>
      </div>
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="btn btn-ghost btn-sm" style="flex:1" data-action="hot-save">${ico('check')} Сохранить</button>
        <button class="btn btn-ghost btn-sm" style="flex:1" data-action="hot-check">${ico('download')} Проверить</button>
        <button class="btn btn-ghost btn-sm" data-action="hot-clear">${ico('trash')}</button>
      </div>
      <p class="hint" style="margin-top:8px">Кэш hot-файлов: ${esc(String(S.hot.files || 0))} · версия UI: ${esc(String(S.hot.uiVersion || 0))}</p>
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">GitHub</b>
      ${S.gh.connected ? `
        <div style="display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap">
          <span class="chip mint">@${esc(S.gh.login || 'connected')}</span>
          <span class="chip">${S.gh.privateAccess ? 'публичное + приватные' : 'только публичное'}</span>
        </div>
        <p class="hint" style="margin-top:8px">Токен зашифрован ключом Android Keystore и лежит только на устройстве.
          Он используется для content.json, hot.json и update.json на github.com / raw.githubusercontent.com.</p>
        <button class="btn btn-ghost btn-block" style="margin-top:12px" data-action="gh-out">
          ${ico('close')} Отключить GitHub</button>
      ` : `
        <p class="hint" style="margin-top:6px">Вход по Device Flow: код подтверждается на github.com.
          Client secret не нужен, токен в APK и репозиторий не попадает.</p>
        <div class="field">
          <label>OAuth App client_id</label>
          <input id="inGhId" type="text" autocapitalize="off" spellcheck="false"
            placeholder="Iv1.0123456789abcdef" value="${esc(S.gh.clientId || '')}">
          <div class="hint">GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.
            Callback URL не обязателен, включите Device flow.</div>
        </div>
        <div class="segmented" style="margin-top:10px">
          <button class="${!S.ghPriv ? 'on' : ''}" data-action="gh-priv" data-on="0">Только публичное</button>
          <button class="${S.ghPriv ? 'on' : ''}" data-action="gh-priv" data-on="1">+ приватные (repo)</button>
        </div>
        <button class="btn btn-primary btn-block" style="margin-top:12px" data-action="gh-auth">
          ${ico('code')} Подключить GitHub</button>
      `}
    </div>

    <div class="card" style="margin-top:10px">
      <b style="font-size:13.5px">Приложение</b>
      <div class="kv" style="margin-top:10px">
        <div><span>Версия</span><b>${esc(S.env.versionName || '')}</b></div>
        <div><span>Код</span><b>${esc(S.env.versionCode || '')}</b></div>
        <div><span>Пакет</span><b style="font-size:11px">${esc(S.env.packageName || '')}</b></div>
        <div><span>Android</span><b>SDK ${esc(S.env.sdk || '')}</b></div>
      </div>
      <button class="btn btn-ghost btn-block" style="margin-top:12px" data-action="clear-cache">
        ${ico('trash')} Очистить кэш контента</button>
      <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="exit">
        ${ico('close')} Закрыть хаб</button>
    </div>`;
  }

  function renderDownloads(json) {
    const host = document.getElementById('dlList');
    if (!host) return;
    let list = [];
    try { list = JSON.parse(json) || []; } catch (e) {}
    if (!list.length) {
      host.innerHTML = `<p style="font-size:12px;color:var(--dim)">Пока ничего не скачивали</p>`;
      return;
    }
    host.innerHTML = list.map((f) => `<div class="row" style="border-bottom:1px solid var(--line)">
      <span class="r-ico" style="background:rgba(56,232,166,.14);color:var(--mint)">${ico('download')}</span>
      <span class="r-txt"><b style="font-size:12.5px">${esc(f.name)}</b><span>${esc(fmtSize(f.size))}</span></span>
      <button class="icon-btn" data-action="open-dl" data-name="${esc(f.name)}">${ico('check')}</button>
      <button class="icon-btn" data-action="del-dl" data-name="${esc(f.name)}">${ico('trash')}</button>
    </div>`).join('');
  }

  /* ------------------------------------------------------- sheets */

  function hideToast() {
    clearTimeout(toast._t);
    toastEl.hidden = true;
  }

  function openSheet(html) {
    hideToast();
    sheetRoot.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
    sheetRoot.hidden = false;
  }

  function closeSheet() {
    sheetRoot.hidden = true;
    sheetRoot.innerHTML = '';
  }

  function sheetUpdate() {
    const u = S.update || {};
    return `
      <h2>Доступна версия ${esc(u.versionName || '')}</h2>
      <p class="s-sub">${esc(u.publishedAt ? fmtDate(u.publishedAt) + ' · ' : '')}${esc(u.size || '')}</p>
      ${arr(u.changelog).length ? `<ul class="changelog">${arr(u.changelog).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      <div class="s-actions">
        <button class="btn btn-ghost" data-action="close-sheet">Позже</button>
        <button class="btn btn-primary" data-action="download-hub">${ico('download')} Обновить</button>
      </div>`;
  }

  function sheetNeedPermission(fileName) {
    return `
      <h2>Нужно разрешение</h2>
      <p class="s-sub">Чтобы установить обновление, Android просит разрешить установку из этого источника.
        Откройте настройки и включите «Разрешить установку неизвестных приложений» для GrapeScript Hub.</p>
      <div class="s-actions">
        <button class="btn btn-ghost" data-action="close-sheet">Закрыть</button>
        <button class="btn btn-primary" data-action="install-perm">${ico('settings')} Открыть настройки</button>
      </div>`;
  }

  function sheetProgress(title) {
    return `
      <h2>${esc(title)}</h2>
      <p class="s-sub">Файл скачивается напрямую с сервера компании.</p>
      <div class="progress">
        <div class="bar"><i id="upBar"></i></div>
        <div class="p-meta"><span id="upPct">0%</span><span id="upSize"></span></div>
      </div>
      <div class="s-actions">
        <button class="btn btn-ghost" data-action="cancel-dl">Отменить</button>
      </div>`;
  }

  function sheetInstaller(name) {
    return `
      <h2>Готово к установке</h2>
      <p class="s-sub">Файл ${esc(name || '')} скачан и проверен. Осталось подтвердить установку в системном окне.</p>
      <div class="s-actions">
        <button class="btn btn-ghost" data-action="close-sheet">Позже</button>
        <button class="btn btn-mint" data-action="install-pending">${ico('check')} Установить</button>
      </div>`;
  }

  function sheetGhCode(d) {
    return `
      <h2>Подтвердите вход в GitHub</h2>
      <p class="s-sub">Откройте github.com/login/device и введите код. Ждём подтверждения…</p>
      <div style="margin:18px 0;text-align:center">
        <div style="display:inline-block;font-family:ui-monospace,Menlo,monospace;font-size:28px;
          letter-spacing:4px;font-weight:700;padding:14px 20px;border-radius:16px;
          border:1px dashed rgba(139,92,246,.55);background:rgba(139,92,246,.12)">
          ${esc(d.userCode || '----')}</div>
      </div>
      <div class="s-actions">
        <button class="btn btn-ghost" data-action="close-sheet">Отмена</button>
        <button class="btn btn-primary" data-action="open-url" data-url="${esc(d.uri || 'https://github.com/login/device')}">
          ${ico('external')} Открыть GitHub</button>
      </div>`;
  }

  function sheetError(title, text) {
    return `<h2>${esc(title)}</h2><p class="s-sub">${esc(text)}</p>
      <div class="s-actions"><button class="btn btn-ghost" data-action="close-sheet">Понятно</button></div>`;
  }

  /* ------------------------------------------------------- actions */

  function shareApp(id) {
    const a = findApp(id);
    if (!a) return;
    const co = S.content.company || {};
    const text = `${a.name} — ${a.desc}\n\n${co.name || 'GrapeScript'} · ${co.tagline || ''}\n${a.url || co.links && (arr(co.links)[0] || {}).url || ''}`;
    try { N.share(text, a.name); } catch (e) { toast('Не удалось поделиться'); }
  }

  function shareNews(id) {
    const n = arr(S.content.news).find((x) => x.id === id);
    if (!n) return;
    try { N.share(`${n.title}\n\n${n.lead || ''}`, 'GrapeScript'); } catch (e) {}
  }

  function shareHub() {
    const co = S.content.company || {};
    const link = (arr(co.links)[0] || {}).url || 'https://grapescript.com';
    try { N.share(`${co.name || 'GrapeScript'} Hub — все программы компании в одном приложении.\n${co.tagline || ''}\n${link}`, 'GrapeScript Hub'); }
    catch (e) {}
  }

  function installApp(id) {
    const a = findApp(id);
    if (!a) return;
    if (!a.url) { toast('Ссылка на файл не задана'); return; }
    if (isAndroid(id)) {
      const tail = String(a.url).split('/').pop().split('?')[0];
      const fileName = /\.apk$/i.test(tail) ? tail : (a.id + '-' + (a.version || '1') + '.apk');
      startDownload(a.url, a.sha256 || '', fileName, 'app');
    } else {
      try { N.openUrl(a.url); } catch (e) { toast('Не удалось открыть ссылку'); }
    }
  }

  function downloadHub() {
    const u = S.update;
    if (!u) { toast('Обновлений нет'); return; }
    const tail = String(u.apkUrl || '').split('/').pop().split('?')[0];
    const fileName = /\.apk$/i.test(tail) ? tail : 'grapescript-hub-' + (u.versionName || 'update') + '.apk';
    startDownload(absUrl(u.apkUrl), u.sha256 || '', fileName, 'hub');
  }

  /* ------------------------------------------------------- events */

  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const id = el.dataset.id;

    switch (action) {
      case 'tab:home': case 'tab:apps': case 'tab:news': case 'tab:more':
        ev.preventDefault(); goTab(action.split(':')[1]); break;

      case 'go:about': case 'go:roadmap': case 'go:updates': case 'go:settings':
      case 'go:installed': case 'go:whatsnew': case 'go:analytics': case 'go:devgate':
      case 'go:experiments': case 'go:microlm': case 'go:chatmodels':
      case 'go:images': case 'go:research': case 'go:call': case 'go:neuro':
        go(action.split(':')[1]); break;

      case 'back': back(); break;
      case 'theme': applyTheme(S.theme === 'metro' ? 'aero' : (S.theme === 'aero' ? 'light' : 'metro')); break;
      case 'set-theme': applyTheme(el.dataset.mode); render(); break;

      case 'refresh':
        fetchContent(true).then(() => checkUpdate(false));
        break;

      case 'open-app': go('app', { id: id }); break;
      case 'open-news': go('article', { id: id }); break;
      case 'fav': toggleFav(id); break;

      case 'install': installApp(id); break;
      case 'share-app': shareApp(id); break;
      case 'share-news': shareNews(id); break;
      case 'share-hub': shareHub(); break;

      case 'seg':
        S.appsTab = el.dataset.kind; S.tag = null; refreshAppsPane(false); break;
      case 'tag':
        S.tag = el.dataset.tag || null; refreshAppsPane(false); break;
      case 'clear-q':
        S.query = ''; { const i = document.getElementById('q'); if (i) i.value = ''; } refreshAppsPane(true); break;

      case 'open-update': openSheet(sheetUpdate()); break;
      case 'check-update': checkUpdate(false); break;
      case 'download-hub': downloadHub(); break;
      case 'install-pending':
        if (S.pendingApk) { logEvent('install_launch', { file: S.pendingApk }); try { N.installApk(S.pendingApk); } catch (e) { toast('Не удалось открыть установщик'); } }
        break;
      case 'cancel-dl': try { N.cancelDownload(); } catch (e) {} closeSheet(); break;

      case 'install-perm': try { N.openInstallSettings(); } catch (e) {} break;
      case 'save-sources': {
        const c = (document.getElementById('inContent') || {}).value || '';
        const u = (document.getElementById('inUpdate') || {}).value || '';
        const gspInput = document.getElementById('inGsp');
        if (gspInput) N.setPref('gsp_apk_url', gspInput.value.trim());
        N.setPref('content_url', c.trim());
        N.setPref('update_url', u.trim());
        S.env.contentUrl = c.trim();
        S.env.updateUrl = u.trim();
        toast('Сохранено');
        if (S.env.contentUrl) fetchContent(true);
        if (S.env.updateUrl) setTimeout(() => checkUpdate(false), 700);
        break;
      }
      case 'sync-content': fetchContent(true); break;
      case 'gsp-refresh':
        gspNow();
        toast(gspOk() ? 'GSP активен' : 'GSP не активен');
        render();
        break;
      case 'gsp-open':
        if (!N.openGsp()) toast('Плагин GSP не найден — сначала установите его');
        break;
      case 'gsp-install': {
        const url = gspApkUrl();
        if (!url) { toast('Ссылка на APK плагина не задана'); break; }
        const tail = url.split('/').pop().split('?')[0];
        startDownload(url, '', /apk$/i.test(tail) ? tail : 'GrapeScriptGSP.apk', 'gsp');
        break;
      }
      case 'gh-auth': {
        const input = document.getElementById('inGhId');
        const id = input ? input.value.trim() : '';
        if (!id) { toast('Сначала вставьте client_id OAuth App'); break; }
        N.ghSetClientId(id, !!S.ghPriv);
        S.gh = JSON.parse(N.ghStatus());
        toast('Запрашиваем код у GitHub…');
        N.ghStartAuth();
        break;
      }
      case 'gh-priv':
        S.ghPriv = el.dataset.on === '1';
        render();
        break;
      case 'gh-out':
        N.ghSignOut();
        S.gh = JSON.parse(N.ghStatus());
        toast('GitHub отключён');
        render();
        break;
      case 'hot-toggle': {
        const on = el.dataset.on === '1';
        const input = document.getElementById('inHot');
        N.hotSet(on, input ? input.value.trim() : (S.hot.url || ''));
        S.hot = JSON.parse(N.hotStatus());
        toast(on ? 'Хот-релоад включён' : 'Хот-релоад выключен');
        render();
        break;
      }
      case 'hot-save': {
        const input = document.getElementById('inHot');
        N.hotSet(!!S.hot.enabled, input ? input.value.trim() : '');
        S.hot = JSON.parse(N.hotStatus());
        toast('Адрес hot.json сохранён');
        render();
        break;
      }
      case 'hot-check':
        toast('Проверяем hot.json…');
        try { N.hotCheckNow(); } catch (e) { toast('Не удалось проверить'); }
        break;
      case 'hot-clear':
        try { N.hotClear(); } catch (e) {}
        S.hot = JSON.parse(N.hotStatus());
        toast('Кэш hot-файлов очищен');
        render();
        break;
      case 'clear-cache':
        try { N.clearCache(); } catch (e) {}
        S.source = 'bundled'; initContent(); render(); toast('Кэш очищен'); break;
      case 'exit': try { N.exitApp(); } catch (e) {} break;

      case 'whatsnew': go('whatsnew'); break;
      case 'img-gen': {
        const prompt = document.getElementById('imgPrompt')?.value || '';
        if (prompt.trim().length < 3) { toast('Опиши картинку'); break; }
        const out = document.getElementById('imgOut');
        if (out) out.innerHTML = '<div class="hint">Рисую…</div>';
        try {
          const r = await apiCall('/api/image', { method: 'POST', body: JSON.stringify({ prompt }) });
          (S.images = S.images || []).unshift({ url: r.url, prompt: r.prompt });
          if (out) out.innerHTML = `<img src="${esc(r.url)}" style="width:100%;border-radius:16px" alt="${esc(r.prompt)}">
            <div class="hint" style="margin-top:8px">${esc(r.prompt)} · ${r.width}×${r.height}</div>`;
        } catch (e) {
          if (out) out.innerHTML = `<div class="hint">Не вышло: ${esc(e.message)}</div>`;
        }
        break;
      }
      case 'rs-go': {
        const q = document.getElementById('rsQuestion')?.value || '';
        if (q.trim().length < 5) { toast('Напиши вопрос'); break; }
        toast('Собираю источники и читаю…', 6000);
        try {
          S.research = await apiCall('/api/research', { method: 'POST', body: JSON.stringify({ question: q }) });
          render();
        } catch (e) { toast('Ошибка: ' + e.message, 5000); }
        break;
      }
      case 'call-talk':
        if (!S.chatModel) { toast('Сначала выбери модель: Эксперименты → Чат'); go('chatmodels'); break; }
        S.voiceOn = true;
        S.callLog = 'слушаю…';
        try { N.listen(); } catch (e) { toast('Нет распознавания речи на устройстве'); }
        break;
      case 'call-hangup':
        S.voiceOn = false;
        try { N.shutUp(); } catch (e) {}
        toast('Звонок завершён');
        go('experiments');
        break;
      case 'neuro-train': {
        const text = document.getElementById('neuroText')?.value || '';
        if (text.length < 500) { toast('Нужно хотя бы 500 символов текста'); break; }
        S.neuro = { ...(S.neuro || {}), text, steps: 0, loss: 0, progress: 0, epoch: 0, status: 'строю словарь…' };
        const st0 = document.getElementById('neuroStatus');
        if (st0) st0.textContent = S.neuro.status;
        const budget = text.length > 20000 ? 2 : 3;   // на длинном тексте хватает двух эпох
        const r = await Neuro.train(text, budget, (done, total, loss, epoch, label) => {
          S.neuro.progress = done / Math.max(1, total);
          S.neuro.loss = loss; S.neuro.epoch = epoch; S.neuro.steps = Neuro.steps;
          S.neuro.status = label;
          const el = document.getElementById('neuroStatus');
          if (el) el.textContent = label;
          const bar = document.querySelector('.bar i');
          if (bar) bar.style.width = Math.round(S.neuro.progress * 100) + '%';
        });
        S.neuro = { ...S.neuro, steps: r.steps, loss: r.loss, epoch: r.epochs, progress: 1,
          status: `готово: ${r.epochs} эпох · ${r.steps} обновлений весов · ошибка ${r.loss.toFixed(3)} (перплексия ${Math.exp(r.loss).toFixed(1)})` };
        Neuro.save();
        render();
        toast('Модель обучена и сохранена на устройстве');
        break;
      }
      case 'neuro-stop':
        Neuro.stop();
        toast('Обучение остановлено');
        break;
      case 'neuro-sample': {
        toast('Беру текст из репозитория…', 4000);
        const urls = [
          'https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/CHANGELOG.md',
          'https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/ROADMAP.md'
        ];
        let acc = '';
        for (const u of urls) {
          try { acc += (await netText(u)) + '\n'; } catch (e) { /* второй источник попробуем ниже */ }
        }
        if (!acc) { toast('Не удалось скачать тексты'); break; }
        const ta = document.getElementById('neuroText');
        if (ta) ta.value = acc.slice(0, 30000);
        S.neuro = { ...(S.neuro || {}), text: acc.slice(0, 30000) };
        toast(`Загружено ${acc.length} символов — жми «Обучить»`);
        break;
      }
      case 'neuro-gen': {
        if (!Neuro.W1) { toast('Сначала обучи модель'); break; }
        const seed = document.getElementById('neuroSeed')?.value || 'нейросеть';
        const temp = Number(document.getElementById('neuroTemp')?.value || 0.75);
        S.neuro = { ...(S.neuro || {}), seed, temp };
        const t0 = performance.now();
        const out = Neuro.generate(seed, 160, temp);
        const ms = Math.round(performance.now() - t0);
        const box = document.getElementById('neuroOut');
        if (box) {
          box.style.display = 'block';
          box.innerHTML = `<div style="font-size:13px;line-height:1.6;white-space:pre-wrap;font-family:ui-monospace,monospace">${esc(out)}</div>
            <div class="hint" style="margin-top:10px">${out.length} символов · ${ms} мс · температура ${temp.toFixed(2)} · сгенерировано нейросетью на этом устройстве</div>`;
        }
        break;
      }
      case 'toggle-access': {
        const f = Object.assign({}, S.content.flags || {});
        f.openAccess = true;
        S.content.flags = f;
        try { N.setPref('open_access', '1'); } catch (e) {}
        gspNow();
        render();
        toast('Все функции открыты для всех');
        break;
      }
      case 'neuro-download': {
        const buf = Neuro.toBuffer();
        if (!buf) { toast('Сначала обучи модель'); break; }
        const meta = { arch: { type: 'char-mlp', ctx: Neuro.ctx, hidden: Neuro.hidden, vocab: Neuro.vocab.length },
          vocabChars: Neuro.vocab.join(''), params: Neuro.params(), steps: Neuro.steps, loss: Neuro.loss,
          layout: ['W1 ctx*V*H', 'b1 H', 'W2 H*V', 'b2 V'], bytes: buf.byteLength };
        const a1 = document.createElement('a');
        a1.href = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }));
        a1.download = `neuro-${Neuro.params()}.bin`; a1.click();
        const a2 = document.createElement('a');
        a2.href = URL.createObjectURL(new Blob([JSON.stringify({ ...meta, binUrl: a1.download }, null, 2)], { type: 'application/json' }));
        a2.download = `neuro-${Neuro.params()}.json`; a2.click();
        toast(`Скачано: ${(buf.byteLength / 1048576).toFixed(2)} МБ весов`);
        break;
      }
      case 'neuro-fetch:ru':
      case 'neuro-fetch:xl':
      case 'neuro-fetch:xxl': {
        const which = (ev.target.closest('[data-action]')?.dataset.action || '').split(':')[1] || 'xl';
        const base = 'https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/weights/';
        const prefix = which === 'xxl' ? 'neuro-xxl' : which === 'ru' ? 'neuro-ru-xl' : 'neuro-xl';
        S.neuro = { ...(S.neuro || {}), status: `качаю ${prefix.toUpperCase()}…`, progress: 0 };
        const st = document.getElementById('neuroStatus');
        if (st) st.textContent = S.neuro.status;
        try {
          const meta = await netJson(base + prefix + '.json');
          if (st) st.textContent = `весов ${(meta.bytes / 1048576).toFixed(1)} МБ, качаю…`;
          const bin = await fetchBinary(base + prefix + '.bin');
          const info = Neuro.install(bin, meta);
          S.neuro = { ...(S.neuro || {}), steps: meta.steps, loss: meta.loss, epoch: 0, progress: 1,
            status: `загружено ${prefix.toUpperCase()}: ${(info.params / 1000000).toFixed(2)} млн весов, контекст ${info.ctx}, ошибка ${meta.loss} (перплексия ${meta.perplexity})` };
          const samples = (meta.samples || [])[0];
          render();
          toast('Большие веса на устройстве — можно продолжать текст');
          if (samples) {
            const box = document.getElementById('neuroOut');
            if (box) { box.style.display = 'block'; box.innerHTML = `<div class="hint">пример с сервера:</div><div style="font-size:13px;white-space:pre-wrap;font-family:ui-monospace,monospace">${esc(samples.text)}</div>`; }
          }
        } catch (e) {
          S.neuro = { ...(S.neuro || {}), status: 'не удалось скачать: ' + e.message };
          render();
          toast('Не удалось скачать веса: ' + e.message, 5000);
        }
        break;
      }
      case 'neuro-save':
        toast(Neuro.save() ? 'Веса сохранены в память устройства' : 'Сначала обучи модель');
        break;
      case 'neuro-load': {
        const ok = Neuro.load();
        if (!ok) { toast('Сохранённых весов нет'); break; }
        S.neuro = { ...(S.neuro || {}), steps: Neuro.steps, loss: Neuro.loss, epoch: Neuro.epoch, progress: 1,
          status: `загружено с устройства: ${Neuro.steps} обновлений, ошибка ${Neuro.loss.toFixed(3)}` };
        render();
        toast('Веса загружены');
        break;
      }
      case 'micro-train': {
        const t = document.getElementById('microTrain')?.value || '';
        if (t.trim().length < 40) { toast('Нужно хотя бы 40 символов текста'); break; }
        const r = MicroLM.train(t);
        toast(`Обучено: ${r.tokens} слов, ${r.contexts} контекстов`);
        render();
        break;
      }
      case 'micro-github': {
        toast('Беру текст из репозитория…', 4000);
        netText('https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/CHANGELOG.md')
          .then((t) => t)
          .then((t) => { const res = MicroLM.train(t); toast(`Обучено на CHANGELOG: ${res.tokens} слов`); render(); })
          .catch(() => toast('Не удалось скачать'));
        break;
      }
      case 'micro-gen': {
        const p = document.getElementById('microPrompt')?.value || 'grapescript';
        const out = MicroLM.generate(p, 45, 0.8);
        const box = document.getElementById('microOut');
        if (box) {
          box.style.display = 'block';
          box.innerHTML = `<div style="font-size:13.5px;line-height:1.6">${esc(out)}</div>
            <div class="hint" style="margin-top:10px">сгенерировано на телефоне, без сети</div>`;
        }
        break;
      }
      case 'micro-reset': MicroLM.reset(); toast('Модель сброшена'); render(); break;
      case 'chat-open': {
        S.chatModel = { id: el.dataset.id, name: el.querySelector('h3')?.textContent || 'Модель' };
        S.chatMsgs = [];
        S.sessionId = S.sessionId || ('s-' + Math.random().toString(36).slice(2, 10));
        go('chat');
        break;
      }
      case 'chat-send': chatSend(); break;
      case 'chat-voice': {
        S.voiceOn = !S.voiceOn;
        toast(S.voiceOn ? 'Голос включён: ответы будут звучать' : 'Голос выключен');
        break;
      }
      case 'voice-demo':
        try { N.speak('Голосовой режим GrapeScript работает. Так модель будет отвечать вслух.'); }
        catch (e) { toast('На этом устройстве нет синтеза речи'); }
        break;
      case 'analytics': go('analytics'); break;
      case 'reset-stats': localStorage.removeItem('localStats'); toast('Счётчики сброшены'); render(); break;
      case 'only-updates': S.onlyUpdates = !S.onlyUpdates; render(); break;
      case 'use-q': {
        const q = el.dataset.q || '';
        S.query = q;
        const i = document.getElementById('q');
        if (i) i.value = q;
        render();
        break;
      }
      case 'clear-history': localStorage.removeItem('qHistory'); toast('История поиска очищена'); render(); break;
      case 'launch-app': {
        const pkg = el.dataset.pkg || '';
        let ok = false;
        try { ok = N.openPackage(pkg); } catch (e) {}
        if (!ok) toast('Не удалось открыть приложение');
        break;
      }
      case 'uninstall-app': {
        const pkg = el.dataset.pkg || '';
        try { N.uninstallPackage(pkg); } catch (e) { toast('Система не дала удалить'); }
        break;
      }
      case 'check-app-updates': {
        refreshInstalledNoRender();
        sheetAppUpdates(outdatedApps());
        logEvent('app_updates_check', { outdated: outdatedApps().length });
        break;
      }
      case 'open-url': try { N.openUrl(el.dataset.url || ''); } catch (e) {} break;
      case 'close-sheet': closeSheet(); break;

      case 'open-dl': try { N.installApk(el.dataset.name); } catch (e) {} break;
      case 'del-dl':
        try { N.deleteDownload(el.dataset.name); } catch (e) {}
        setTimeout(() => { try { N.listDownloads(); } catch (e) {} }, 120); break;
    }
  });

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t && t.id === 'q') { rememberQuery(t.value); refreshAppsPane(false); }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target && ev.target.id === 'q') {
      rememberQuery(ev.target.value);
      ev.target.blur();
      refreshAppsPane(false);
    }
  });

  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t && t.id === 'q') {
      S.query = t.value;
      const list = document.getElementById('appList');
      if (list) list.innerHTML = appListHtml();
    }
  });

  sheetRoot.addEventListener('click', (ev) => {
    if (ev.target === sheetRoot) closeSheet();
  });

  /* ------------------------------------------------------- back hook */

  window.HubUI = {
    back() {
      return back() ? 'true' : 'false';
    },
    refresh() { fetchContent(true); }
  };

  /* ------------------------------------------------------- boot */

  function boot() {
    try { S.env = JSON.parse(N.env()); } catch (e) { S.env = {}; }
    // один раз мигрируем на новую тему: у старых установок в prefs/localStorage
    // лежит 'dark', и это не выбор пользователя, а значение по умолчанию.
    if (localStorage.getItem('uiThemeRev') !== '3') {
      localStorage.setItem('theme', 'metro');
      localStorage.setItem('uiThemeRev', '3');
      try { N.setTheme('metro'); } catch (e) {}
    }
    applyTheme(localStorage.getItem('theme') || 'metro');
    loadFavs();
    initContent();
    try { S.hot = JSON.parse(N.hotStatus() || '{}'); } catch (e) { S.hot = {}; }
    try {
      S.gh = JSON.parse(N.ghStatus() || '{}');
      S.ghPriv = !!S.gh.privateAccess;
    } catch (e) { S.gh = {}; }
    gspNow();
    render();
    if (S.gated) logEvent('gate_shown', { reason: gspReason() });
    else { logEvent('app_open', { v: S.env.versionName }); refreshInstalled(); }
    if (S.env.contentUrl) setTimeout(() => fetchContent(false), 400);
    setTimeout(() => checkUpdate(true), 1800);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        const wasGated = S.gated;
        gspNow();
        if (wasGated !== S.gated) { render(); if (!S.gated) refreshInstalled(); }
        try {
          const fresh = JSON.parse(N.env());
          if (fresh.versionCode !== S.env.versionCode) {
            S.env = fresh;
            S.update = null;
            toast('Хаб обновлён до ' + fresh.versionName);
            render();
          }
        } catch (e) {}
      }
    });
  }

  boot();
})();
