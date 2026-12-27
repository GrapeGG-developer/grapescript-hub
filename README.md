# GrapeScript Hub + плагин GSP

Экосистема GrapeScript для Android: единый центр всех продуктов компании (Android и ПК),
лента новостей, установка и обновление приложений прямо из хаба — **плюс обязательный
плагин GSP**, который проверяет подпись, хранит активацию и собирает минимальный журнал событий.

| Файл | Что это |
|---|---|
| **`release/GrapeScript-ecosystem-1.3.0.zip`** | **начни отсюда**: оба APK + `INSTALL.txt` |
| `release/GrapeScriptHub-1.3.0.apk` | хаб (132 КБ, Android 7.0+) |
| `release/GrapeScriptGSP-1.0.0.apk` | плагин GSP (95 КБ) — без него хаб заблокирован |
| `release/GrapeScriptHub-1.4.0.apk` | версия для проверки автообновления (лежит на тестовом сервере) |
| `screens/` | 13 скриншотов всех экранов, включая гейт GSP |
| `server/` | готовый к хостингу набор: `content.json`, `update.json`, `hot.json`, `www/`, APK |
| `vercel/` | бэкенд: активация, приём событий, remote config + статика хаба |
| `preview/` | UI в браузере с мок-мостом (`python3 -m http.server 8000 -d preview`) |

---

## 1. Установка (порядок важен)

```bash
# 1) плагин
adb install -r release/GrapeScriptGSP-1.0.0.apk
# 2) активировать в приложении GSP кодом:  GRAPE-2026
# 3) хаб
adb install -r release/GrapeScriptHub-1.3.0.apk
```

Подробности и типовые проблемы — в `release/INSTALL.txt`. Коротко: хаб проверяет три условия —
плагин установлен, его сертификат совпадает с сертификатом GrapeScript, активация есть.
Если хоть одно не выполнено, вместо каталога показывается экран блокировки с диагностикой.

> **APK скачался как `.bin`?** Переименуйте в `.apk` (браузер не знает этот MIME) или используйте zip из `release/`.

---

## 2. Что умеет хаб

- **Каталог всей экосистемы**: Android-приложения и программы для ПК (Windows/macOS/Linux) из одного JSON.
- **«Установлен / обновить»** — хаб читает `PackageManager` и показывает, какие продукты уже стоят и где версия устарела.
- **Установка и обновление APK прямо из хаба**: скачивание с прогрессом → проверка SHA-256 → системный установщик.
- **Самообновление хаба** по манифесту `update.json` (свой сервер, GitHub Releases, Vercel — что угодно).
- **Новости** с офлайн-кэшем, читалка, поиск по каталогу, теги, избранное.
- **Тёмная и светлая темы**, «Поделиться», карточки продуктов, дорожная карта, о компании.
- **Гейт GSP** с человеческой диагностикой (что именно не так: не установлен / чужая подпись / не активирован).
- **Хот-релоад UI** для разработки: правки `index.html`/`style.css`/`app.js` в репозитории подхватываются за ~6 секунд.
- Всё это — без Gradle, AndroidX и сторонних библиотек. 132 КБ.

---

## 3. Архитектура

```
┌─────────────────────────── GrapeScript Hub (com.grapescript.hub) ───────────────────────────┐
│  MainActivity        WebView c виртуальным origin https://hub.grapescript.local             │
│  ├─ shouldInterceptRequest → files/hot/* (хот-релоад) → иначе assets/www/*                  │
│  ├─ HotReload        поллинг hot.json каждые 6 с, swap файлов, web.reload()                 │
│  └─ NativeBridge     единственный мост JS ↔ Android                                         │
│       ├─ GspClient   проверка пакета + подписи + ContentProvider                            │
│       ├─ UpdateManager  HTTP, скачивание, SHA-256                                           │
│       └─ ApkProvider    content:// для системного установщика                              │
└────────────────────────────────────────────────────────────────────────────────────────────┘
                                   │ content:// …gsp.provider/status
                                   │ content:// …gsp.provider/events
┌────────────────────────── GrapeScript GSP (com.grapescript.gsp) ────────────────────────────┐
│  MainActivity   активация кодом, статус, журнал событий                                     │
│  GspProvider    export + readPermission/writePermission (protectionLevel = signature)       │
│  GspStore       активация, deviceId, ring-буфер событий (512 КБ), remote config             │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Почему подпись — это важно.** `PackageManager` отдаёт сертификат плагина; хаб сравнивает его
SHA-256 со своим. Провайдер дополнительно защищён permission уровня `signature`. Итог: подделать
GSP нельзя даже установив APK с тем же именем пакета — Android просто не пустит к данным,
а хаб покажет «Подпись не совпадает».

**Чего Android не разрешает.** Приложение не может молча обновить само себя: нужны
`REQUEST_INSTALL_PACKAGES`, разрешение пользователя и подтверждение в системном окне. Хаб делает
максимум возможного и открывает установщик сразу после проверки SHA-256. Полностью бесшовные
обновления — только Google Play, MDM/device-owner или системная подпись.

**Хот-релоад не может менять Java.** Меняются только веб-слой и контент. Для нативного кода —
пересборка APK и обычное обновление.

---

## 4. Структура проекта

```
app/                      хаб
  src/com/grapescript/hub/
    MainActivity.java     WebView, виртуальный origin, поллинг хот-релоада, системные панели
    NativeBridge.java     мост JS ↔ Android (сеть, GSP, установка APK, share, hot reload)
    GspClient.java        проверка пакета/подписи/активации + проксирование событий
    HotReload.java        hot.json, скачивание www, приоритет над assets
    UpdateManager.java    HTTP, download с прогрессом, SHA-256
    ApkProvider.java      ContentProvider для установщика
    Prefs.java            настройки и кэш
  assets/content.json     весь контент компании
  assets/www/             UI: index.html, style.css, app.js (без CDN)
app-gsp/                  плагин GSP (отдельное приложение)
  src/com/grapescript/gsp/{MainActivity,GspProvider,GspStore}.java
tools/
  sync_site.py            собирает server/ и vercel/public/hub/ из исходников
  bump_hot.py             поднимает uiVersion → запускает хот-релоад
  publish_github.sh       публикует веб-слой в репозиторий (для хот-релоада)
  make_manifest.py        update.json с sha256 и changelog
  check_update.py         проверяет сервер обновлений как приложение
  make_preview.py         preview/ с мок-мостом
  screenshot.py           скриншоты + проверка ошибок JS
vercel/                   api/{activate,events,config}.js + public/hub/
build.sh                  сборка любого APK (APP_DIR/APP_PKG/OUT_NAME)
build-gsp.sh              сборка плагина
setup_sdk.sh              установка минимального Android SDK
```

---

## 5. Сборка

```bash
./setup_sdk.sh                                  # один раз: build-tools 34 + platform 34
./build-gsp.sh                                  # плагин  → release/GrapeScriptGSP-1.0.0.apk
VERSION_CODE=2 VERSION_NAME=1.1.0 ./build.sh    # хаб     → release/GrapeScriptHub-1.3.0.apk

# адреса по умолчанию (иначе задаются в настройках приложения):
CONTENT_URL=https://site/hub/content.json \
UPDATE_URL=https://site/hub/update.json \
HOT_URL=https://raw.githubusercontent.com/user/repo/main/hub/hot.json \
VERSION_CODE=2 VERSION_NAME=1.1.0 ./build.sh
```

Оба APK **обязаны** подписываться одним keystore — иначе проверка подписи в GSP не пройдёт.
Сейчас используется dev-ключ `keystore/grapescript.jks` (пароль `grapescript`), в git он не попадает.

Проверка UI без телефона:

```bash
python3 tools/make_preview.py && python3 -m http.server 8000 -d preview
python3 tools/screenshot.py        # 13 скриншотов + отчёт об ошибках JS
```

---

## 6. Контент: `app/assets/content.json`

| Поле | Назначение |
|---|---|
| `company` | название, tagline, миссия, принципы, статистика, контакты |
| `android[]` | продукты Android: `id, name, desc, version, size, minAndroid, packageName, glyph, tint, tags, featured, url, highlights[]` |
| `desktop[]` | программы ПК: то же + `os` вместо `minAndroid` |
| `news[]` | новости: `id, date, tag, title, lead, body, accent` |
| `roadmap[]` | дорожная карта |
| `gsp` | `required, versionCode, versionName, apkUrl, codeHint, pitch` — параметры плагина |

`packageName` включает проверку «установлено / обновить». `url` у Android-продукта — прямая
ссылка на APK (абсолютная или относительная к `contentUrl`). `body` новости: пустая строка —
абзац, строка с `•` — пункт списка, `**жирный**` работает.

> Внутри сейчас **демонстрационное наполнение** (Grape Notes, Grape Studio, новости про «1% выручки»).
> Замените на реальные данные компании, прежде чем раздавать APK.

---

## 7. Обновления

```bash
VERSION_CODE=3 VERSION_NAME=1.2.0 ./build.sh
cp release/GrapeScriptHub-1.4.0.apk server/
python3 tools/make_manifest.py release/GrapeScriptHub-1.4.0.apk 3 1.2.0 \
  --changelog "Что нового" "Что исправлено" -o server/update.json
python3 tools/check_update.py --manifest http://127.0.0.1:8080/update.json --current-version-code 2
```

`update.json`: `versionCode`, `versionName`, `apkUrl` (можно относительный), `sha256`, `size`,
`mandatory`, `changelog[]`. Хаб сравнивает `versionCode`, качает, сверяет SHA-256, открывает установщик.

---

## 8. Плагин GSP

**Контракт провайдера** (`content://com.grapescript.gsp.provider`):

| URI | Операция | Что отдаёт |
|---|---|---|
| `/status` | query | `activated, code(маскированный), activated_at, version_code, version_name, events, device_id, config` |
| `/events` | insert (`json`) | дописывает событие в ring-буфер плагина |

**Активация.** Код формата `XXXX-XXXX` (демо: `GRAPE-2026`) вводится **только в приложении GSP**.
Хаб не умеет активировать — он лишь читает статус, поэтому «взломать» активацию из хаба нельзя.

**Телеметрия — минимум, с запасом под апгрейд.** Сейчас журнал пишется локально в плагин:
`app_open, screen, gate_shown, download_start, install_launch, gsp_activated, gsp_deactivated,
hot_reload`. Дальше — отправка батчем на `/api/events` (Vercel), фильтрация по белому списку,
без персональных данных. Включение/отключение — флаг в настройках, политику конфиденциальности
для маркета придётся написать: «без аналитики» здесь уже неверно.

**Что добавить дальше** (задел заложен): удалённая блокировка по deviceId, feature flags из
`/api/config`, принудительное обновление, журнал «кто и когда устанавливал».

---

## 9. Хот-релоад (GitHub)

Схема: правишь `index.html`/`style.css`/`app.js` → `tools/bump_hot.py` → пуш → приложение
через ~6 секунд скачивает новые файлы в `files/hot/` и перезагружает WebView.

```bash
# 1. включить в приложении: Настройки → Хот-релоад → Включён
#    и указать адрес:
#    https://raw.githubusercontent.com/<user>/<repo>/main/hub/hot.json
# 2. публиковать правки (внутри клона репозитория):
cd ~/repo-grapescript && GH_REPO=user/repo ~/grapescript-hub/tools/publish_github.sh
```

`hot.json`:

```json
{ "uiVersion": 3, "enabled": true, "baseUrl": "./www/", "files": ["index.html", "style.css", "app.js"] }
```

Для локальной разработки тот же механизм работает через Wi-Fi:
`python3 -m http.server 8080 -d server` → в настройках `http://<ip>:8080/hot.json`.

Приоритет отдачи: `files/hot/*` → `assets/www/*`. Очистить кэш — кнопка в настройках.
Если хот-релоад выключен, приложение всегда использует встроенные ассеты.

---

## 10. Бэкенд на Vercel

```bash
cd vercel
npx vercel            # первый деплой
npx vercel --prod
```

Переменные окружения (Project → Settings → Environment Variables):

| Переменная | Зачем |
|---|---|
| `GSP_CODES` | действующие коды активации через запятую (по умолчанию `GRAPE-2026`) |
| `GSP_SECRET` | секрет для HMAC-лицензии (обязательно поменять) |
| `EVENTS_WEBHOOK_URL` | куда пересылать события (n8n / свой API / Slack) |
| `UPSTASH_REDIS_REST_URL` + `..._TOKEN` | хранилище событий (опционально) |
| `KILL_SWITCH=1` | аварийная блокировка через `/api/config` |
| `MIN_GSP_VERSION_CODE` | минимальная версия плагина |

Эндпоинты: `POST /api/activate`, `POST /api/events`, `GET /api/config`.
Статика хаба: `/hub/content.json`, `/hub/update.json`, `/hub/hot.json`, `/hub/www/*`.

Без хранилища события попадают в Vercel Logs — этого достаточно на старте, но не для отчётов.

---

## 11. GitHub: что нужно от тебя

1. **Логин и имя репозитория** (например `grapeuser/grapescript-hub`).
2. **Публичный** репозиторий (рекомендую) — тогда хот-релоад и `content.json` читаются
   без токена. Приватный потребует токен внутри APK — так делать нельзя.
3. **Токен не присылай в чат.** Если он уже засветился — отзови его:
   GitHub → Settings → Developer settings → Personal access tokens → Revoke.
   Для пуша из CI нужен fine-grained token с правом `Contents: Read` на один репозиторий,
   и он живёт только в GitHub Secrets (`GH_TOKEN`).

Workflow `.github/workflows/release.yml`: на тег `v1.3.0` собирает APK без Gradle, публикует
в Releases, генерирует `update.json` с правильным `apkUrl` и выкладывает `content.json` +
`update.json` на GitHub Pages. Секреты: `KEYSTORE_B64`, `KS_PASS`; переменные: `CONTENT_URL`,
`UPDATE_URL`.

Рекомендуемая структура репозитория:

```
grapescript-hub/
├── hub/            content.json, update.json, hot.json, www/
├── releases/       (или GitHub Releases — предпочтительнее)
└── docs/           (GitHub Pages)
```

---

## 11.1. GitHub OAuth в приложении (Device Flow)

Приложение умеет входить в GitHub само — без `client_secret` и без вшитых секретов.

1. Создай OAuth App: GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.
   Callback URL не обязателен (device flow его не использует), включи **Device flow**.
2. Скопируй **client_id** (`Iv1.…`) — это публичный идентификатор, его можно хранить в APK.
3. В хабе: Ещё → Настройки → **GitHub** → вставь client_id → выбери доступ
   («только публичное» = scope `read:user`, «+ приватные» = `repo`) → «Подключить GitHub».
4. Хаб покажет код вида `A1B2-C3D4` и кнопку «Открыть GitHub» — подтверди вход в браузере.
   Приложение дождётся подтверждения в фоне и сохранит токен.

**Как хранится токен.** AES-GCM, ключ создаётся в Android Keystore с `setUserAuthenticationRequired(false)`
и не покидает защищённое хранилище устройства. Шифртекст лежит в приватных prefs приложения и
удаляется кнопкой «Отключить GitHub» вместе с ключом Keystore. В APK, репозиторий и логи токен не попадает.

**Где применяется.** Только для хостов `github.com` / `*.githubusercontent.com`: `content.json`,
`hot.json`, `update.json`. Остальные запросы токен не получают.

**Отзыв доступа.** GitHub → Settings → Applications → Authorized OAuth Apps → Revoke,
плюс «Отключить GitHub» в приложении.

### Почему я не храню твой токен за тебя

Просьба «подключи меня и сохрани токен где-нибудь, чтобы доступ был всегда» — плохая идея по трём причинам:
файлы воркспейса персистятся и попадают в снапшоты; токен в APK читается любым, кто распакует архив;
токен, отправленный в чат, уже считается утёкшим. Правильные варианты:

- **для приложения** — device flow выше (токен живёт на телефоне);
- **для CI** — fine-grained token в GitHub Secrets (`GH_TOKEN`), права `Contents: Read` на один репозиторий;
- **для моей работы в сессии** — `gh auth login` на твоей машине и запуск `tools/publish_github.sh`
  локально, либо одноразовый токен в переменной окружения оболочки (не в файле проекта).

## 11.2. Мини-сайт для ввода токена (`tools/token_server.py`)

Локальная страница: вставляешь PAT → он проверяется запросом к `api.github.com/user` →
пишется в `~/.gh_token` с правами `600`, **вне** папки проекта (поэтому не попадает в git даже при `git add .`).
В браузер токен не возвращается — только маска `ghp_…a1b2`.

```bash
python3 tools/token_server.py          # http://0.0.0.0:8111 (порт через PORT=)
source tools/gh.sh && gh_api /user     # токен живёт в переменной GH_TOKEN
```

Агент работает через `$GH_TOKEN`, а не через файл. Подробности и риски — в ответе чата;
файл удаляется командой `rm ~/.gh_token`, токен отзывается на github.com/settings/tokens.

## 11.3. Где всё лежит (настоящие адреса)

Репозиторий: **github.com/GrapeGG-developer/grapescript-hub** (публичный).

| что | адрес |
|---|---|
| каталог и новости | `https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/hub/content.json` |
| манифест обновлений | `https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/hub/update.json` |
| хот-релоад | `https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/hub/hot.json` |
| файлы UI | `https://raw.githubusercontent.com/GrapeGG-developer/grapescript-hub/main/hub/www/` |
| релизы с APK | `https://github.com/GrapeGG-developer/grapescript-hub/releases` |

Каталог наполняется из настоящих релизов аккаунта: 12 приложений + хаб + GSP.
Пакет, `versionCode`, `versionName`, `minSdk` и размер берутся из самих APK
(HTTP Range + разбор бинарного `AndroidManifest.xml`, ~120 КБ трафика на APK).

Обновление каталога:

```bash
python3 tools/import_from_github.py     # опросить релизы, прочитать манифесты APK
python3 tools/make_catalog.py           # пересобрать content.json
python3 tools/sync_site.py              # разложить в server/ и vercel/
cp server/content.json hub/content.json && cp server/www/* hub/www/
git commit -am "catalog" && git push
```

Приватные репозитории (Arena, Eclipse, Purple Hub) раздаются через **зеркало**
в релизе `v1.3.0` — так ссылка остаётся публичной, а исходный репозиторий закрытым.

## 12. Чеклист перед раздачей

- [ ] заменить демо-контент и названия продуктов на реальные;
- [ ] поменять `GRAPE-2026` на настоящие коды активации (`GSP_CODES` на Vercel);
- [ ] собрать **своим** keystore и положить его в секреты CI (оба APK — один ключ!);
- [ ] поднять `versionCode` при каждом релизе;
- [ ] захостить `vercel/` (или `server/`) по HTTPS и прописать адреса в настройках либо при сборке;
- [ ] проверить `tools/check_update.py` и `tools/check_update.py` для GSP-манифеста;
- [ ] написать политику конфиденциальности: приложение собирает события через GSP;
- [ ] решить судьбу жёсткого гейта: для Google Play обязательный внешний плагин —
      рискованный паттерн (политика «minimum functionality»); раздача с сайта безопаснее.

---

## 13. Известные ограничения

- Java-код нельзя обновить хот-релоадом — только сборкой APK.
- Хаб не устанавливает приложения молча: только через системное подтверждение.
- Тестовый сервер песочницы (`python3 -m http.server`) доступен в локальной сети; публичный
  превью-URL закрыт токеном доступа, поэтому зашивать его в APK бессмысленно.
- Дизайн-иконка сгенерирована, шрифты и иконки интерфейса — системные/встроенные: внешних
  зависимостей в APK нет.
