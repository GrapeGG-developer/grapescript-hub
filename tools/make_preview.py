#!/usr/bin/env python3
"""Собирает статическое превью веб-слоя хаба (для отладки в браузере).

Подменяет window.HubNative заглушкой, поэтому UI можно смотреть и скриншотить
без Android. APK при этом использует настоящий мост (NativeBridge.java).
"""
import json
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "app", "assets", "www")
CONTENT = os.path.join(ROOT, "app", "assets", "content.json")
OUT = os.path.join(ROOT, "preview")

MOCK = """/* Мок Android-моста — только для превью в браузере. */
(function () {
  const CONTENT = __CONTENT__;
  const store = {
    get(k, d) { const v = localStorage.getItem('p:' + k); return v === null ? d : v; },
    set(k, v) { localStorage.setItem('p:' + k, v); }
  };
  window.HubNative = {
    env() {
      return JSON.stringify({
        versionName: '1.8.0', versionCode: 11, packageName: 'com.grapescript.hub',
        sdk: 34, device: 'Web preview',
        contentUrl: store.get('content_url', ''), updateUrl: store.get('update_url', ''),
        theme: store.get('theme', 'aero'), canInstall: true, cachedAt: 0
      });
    },
    bundledContent() { return JSON.stringify(CONTENT); },
    cachedContent() { return ''; },
    cacheContent() {}, clearCache() {},
    getPref(k, d) { return store.get(k, d); },
    setPref(k, v) { store.set(k, v); },
    httpGet(id, url) {
      fetch(url).then(r => r.text()).then(t =>
        window.HubCB && HubCB.onHttp(id, 200, t)
      ).catch(e => window.HubCB && HubCB.onHttp(id, 0, String(e)));
    },
    openPackage(p) { return true; },
    uninstallPackage(p) { return true; },
    gspStatus() {
      const q = location.search;
      const installed = q.indexOf('gsp=none') < 0;
      const activated = installed && q.indexOf('gsp=off') < 0;
      return JSON.stringify({
        installed: installed, signatureOk: installed, activated: activated,
        versionName: '1.0.0', versionCode: 1,
        code: activated ? 'GRAPE-****' : '', events: activated ? 14 : 0,
        config: '{"features":{"update_all":true}}'
      });
    },
    gspEvent(json) { return true; },
    openGsp() { alert('Здесь откроется приложение GrapeScript GSP (только на устройстве)'); return true; },
    installedVersions() { return JSON.stringify({ 'lol.purple.highlight': '2.1.0.0', 'grp.gs.glink': '3.3.20.0.0.0' }); },
    ghStatus() { return JSON.stringify({ connected: false, login: '', clientId: '', privateAccess: false }); },
    ghSetClientId() {}, ghSignOut() { window.HubCB && HubCB.onGhSignedOut(); },
    ghStartAuth() { window.HubCB && HubCB.onGhCode(JSON.stringify({ userCode: 'A1B2-C3D4', uri: 'https://github.com/login/device' })); },
    hotStatus() { return JSON.stringify({ enabled: store.get('hot', '0') === '1', url: store.get('hot_url', ''), uiVersion: 0, files: 0 }); },
    hotSet(on, url) { store.set('hot', on ? '1' : '0'); store.set('hot_url', url || ''); },
    hotClear() { store.set('hot', '0'); },
    hotCheckNow() { window.HubCB && HubCB.onHotCheck(JSON.stringify({ ok: true, updated: false, uiVersion: 0 })); },
    reloadUi() {},
    checkUpdate() { window.HubCB && HubCB.onUpdateCheck(JSON.stringify({ ok: false, reason: 'no-url' })); },
    downloadUpdate() {}, cancelDownload() {},
    canInstall() { return true; }, openInstallSettings() {}, installApk() {},
    listDownloads() { window.HubCB && HubCB.onDownloads('[]'); }, deleteDownload() {},
    openUrl(u) { window.open(u, '_blank', 'noopener'); },
    share() { alert('Поделиться (в приложении откроется системный диалог)'); },
    toast() {}, vibrate() {}, setTheme() {}, exitApp() {}, newId() { return 'x'; }
  };
})();
"""


def main() -> None:
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    shutil.copytree(SRC, OUT)

    with open(CONTENT, encoding="utf-8") as f:
        content = json.load(f)

    with open(os.path.join(OUT, "mock.js"), "w", encoding="utf-8") as f:
        f.write(MOCK.replace("__CONTENT__", json.dumps(content, ensure_ascii=False)))

    index = os.path.join(OUT, "index.html")
    with open(index, encoding="utf-8") as f:
        html = f.read()
    html = html.replace('<script src="app.js"></script>',
                        '<script src="mock.js"></script>\n<script src="app.js"></script>')
    with open(index, "w", encoding="utf-8") as f:
        f.write(html)

    shutil.copy(CONTENT, os.path.join(OUT, "content.json"))
    print("✅ preview готов:", OUT)


if __name__ == "__main__":
    main()
