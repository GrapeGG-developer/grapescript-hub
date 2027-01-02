#!/usr/bin/env python3
"""Собирает app/assets/content.json из server/github_apps.json.

Данные о версиях/размерах/пакетах берутся из настоящих APK (tools/axml.py),
а названия, описания и теги — из таблицы CURATED ниже.

    python3 tools/import_from_github.py    # обновить список релизов
    python3 tools/make_catalog.py          # пересобрать content.json
"""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER = "GrapeGG-developer"
MIRROR_REPO = "grapescript-hub"          # публичное зеркало для приватных APK
MIRROR_TAG = "v1.3.0"          # приватные зеркала остаются здесь
HUB_TAG = "v1.9.0"              # актуальный релиз хаба (переопределяется из server/update.json)


def _hub_meta():
    """Версия хаба и размер APK — из манифеста обновлений, а не из константы."""
    for rel in ("server/update.json", "hub/update.json"):
        path = os.path.join(ROOT, rel)
        if not os.path.exists(path):
            continue
        try:
            u = json.load(open(path))
        except Exception:
            continue
        ver = str(u.get("versionName") or "").strip()
        if not ver:
            continue
        size_kb = round((u.get("sizeBytes") or 0) / 1024) or 154
        return ver, "v" + ver, size_kb
    return "1.9.0", HUB_TAG, 154

SDK_TO_ANDROID = {21: "5.0", 22: "5.1", 23: "6.0", 24: "7.0", 25: "7.1",
                  26: "8.0", 27: "8.1", 28: "9", 29: "10", 30: "11",
                  31: "12", 32: "12L", 33: "13", 34: "14", 35: "15", 36: "16"}

# пакет → как показывать в каталоге
CURATED = {
    "lol.purple.samsa": dict(
        name="Самса", glyph="СМ", tint="#FFB35C", featured=True, badge="Хит",
        tags=["Игра", "3D"],
        desc="3D-игра про оборону от треугольного нашествия. Родной Android, без рекламных вставок.",
        highlights=["Три уровня сложности и волны врагов", "Обновляется через релизы GitHub",
                    "Ставится и обновляется прямо из хаба"]),
    "net.grapegg.gscript": dict(
        name="RoboBattle", glyph="RB", tint="#7C4DFF", featured=True,
        tags=["Игра", "Экшн"],
        desc="Бои роботов на Android. Крупная сборка с графикой и звуком, релизы выходят регулярно.",
        highlights=["Версии 1.x–3.x в открытом доступе", "Хаб подхватывает новую сборку сам",
                    "Установка в один тап"]),
    "gpr.greentune.unblock": dict(
        name="Glyde", glyph="GL", tint="#38E8A6", featured=True,
        tags=["Сеть", "Приватность"],
        desc="Открытое приложение против DPI-замедлений: без root и без VPN-серверов. Разработчик — GREENTUNE.",
        highlights=["Не требует root", "Свои списки обхода", "Обновления с GitHub"]),
    "com.gsynk.app.debug": dict(
        name="GSYNK", glyph="GS", tint="#5AB0FF", featured=True,
        tags=["Инструменты", "Автоматизация"],
        desc="Мультитул: яркость и громкость по расписанию, постоянный островок, NFC-связка (HCE), "
             "мини-игры, задачи со звонком и озвучкой, OTA-обновления.",
        highlights=["Профили для HyperOS и MIUI", "NFC-эмуляция через HCE", "Debug-сборка для тестов"]),
    "com.gauto.app.debug": dict(
        name="GAUTO", glyph="GA", tint="#FF7A59",
        tags=["Инструменты", "Автоматизация"],
        desc="Автоматизация личной жизни: правила, блокировки приложений, чёрно-белый экран, "
             "привычки, режим фокуса и OTA-обновления.",
        highlights=["Правила «если — то» по событиям системы", "Режим фокуса и ч/б экран",
                    "Debug-сборка для тестов"]),
    "lol.purple.highlight": dict(
        name="Highlight", glyph="HL", tint="#A66BFF",
        tags=["Кастомизация"],
        desc="Динамический островок в стиле Liquid Glass для Poco X8 Pro Max: живые уведомления у камеры.",
        highlights=["Стеклянная анимация", "Работает без root", "Свои пресеты островка"]),
    "com.grapescript.portalui.debug": dict(
        name="Portal UI", glyph="PU", tint="#9B8CFF",
        tags=["Лаунчер", "Оболочка"],
        desc="Футуристический лаунчер-оболочка на Kotlin + Jetpack Compose: плитки с изменяемым "
             "размером и OTA-обновления из GitHub.",
        highlights=["Плитки произвольного размера", "Compose-анимации", "OTA-апдейтер внутри"]),
    "grp.gs.glink": dict(
        name="GLINK", glyph="GK", tint="#4FD1C5",
        tags=["Сервисы"],
        desc="Связка сервисов экосистемы в одном окне: быстрые переходы и единый вход.",
        highlights=["Один вход на все сервисы", "Лёгкая сборка — 7 МБ", "Обновления с GitHub"]),
    "gpr.greentune.air.sample": dict(
        name="Air Sample", glyph="AS", tint="#67E8F9",
        tags=["Демо", "UI-кит"],
        desc="Демо дизайн-системы Air: стекло, свет и движение для Jetpack Compose — та база, "
             "на которой сделан Glyde.",
        highlights=["Живые примеры компонентов", "Compose-исходники", "MIT-подобная лицензия"]),
    "grp.grapescript.arena": dict(
        name="Arena", glyph="AR", tint="#8B5CF6", android_min=24,
        tags=["Клиент"],
        desc="Быстрый доступ к Arena.ai с сохранением сессий и аккаунтов — как в браузере, но приложением.",
        highlights=["Сессии сохраняются", "Сборка под Android и Windows", "Приватный репозиторий — зеркало в хабе"]),
    "grp.grapescript.eclipse": dict(
        name="Eclipse", glyph="EC", tint="#C084FC", android_min=24,
        tags=["Клиент"],
        desc="Второй клиент Arena: тёмная оболочка, несколько профилей и быстрый переключатель сессий.",
        highlights=["Несколько аккаунтов сразу", "Сборки для Windows и Android", "Приватный репозиторий — зеркало в хабе"]),
    "lol.purple.hub": dict(
        name="Purple Hub", glyph="PH", tint="#A855F7", android_min=24,
        tags=["Хаб"],
        desc="Хаб софта и сайтов компании Purple — предшественник этого приложения.",
        highlights=["Каталог ссылок компании", "Лёгкая сборка", "Приватный репозиторий — зеркало в хабе"]),
}


def releases_from_changelog():
    """CHANGELOG.md → content.releases (единый источник правды о версиях)."""
    path = os.path.join(ROOT, "CHANGELOG.md")
    if not os.path.exists(path):
        return []
    out, cur = [], None
    for line in open(path, encoding="utf-8"):
        line = line.rstrip()
        m = re.match(r"^##\s+([0-9][^\s]*)", line)
        if m:
            if cur:
                out.append(cur)
            rest = line[3:].strip()
            date = rest.split("—", 1)[1].strip() if "—" in rest else ""
            cur = {"version": m.group(1), "date": date, "items": []}
        elif cur is not None and line.startswith(("- ", "* ")):
            item = line[2:].replace("**", "").replace("`", "").strip()
            cur["items"].append(item)
        elif cur is not None and line.strip() and cur["items"] and line.startswith("  "):
            # перенесённая строка из CHANGELOG — приклеиваем к предыдущему пункту
            cur["items"][-1] = cur["items"][-1].rstrip() + " " + line.strip().replace("`", "")
    if cur:
        out.append(cur)
    return [r for r in out if r["items"]]


def android_ver(sdk):
    if not sdk:
        return "—"
    best = max((k for k in SDK_TO_ANDROID if k <= sdk), default=None)
    return SDK_TO_ANDROID.get(best, "—")


def human_size(kb):
    return f"{kb/1024:.1f} МБ".replace(".", ",") if kb >= 1024 else f"{kb} КБ"


def make_entry(app, hub_version, gsp_version):
    pkg = app["package"]
    meta = CURATED.get(pkg, {})
    name = meta.get("name") or (app.get("label") or app["repo"])
    app_id = re.sub(r"[^a-z0-9]+", "-", pkg.lower()).strip("-")
    min_sdk = app.get("minSdk") or meta.get("android_min") or 0
    private = bool(app.get("private"))
    size_txt = human_size(app["size_kb"])

    if private:
        file_name = f"{re.sub(r'[^A-Za-z0-9._-]+', '-', name)}-{app['versionName']}.apk"
        url = (f"https://github.com/{OWNER}/{MIRROR_REPO}/releases/download/"
               f"{MIRROR_TAG}/{file_name}")
    else:
        url = app["url"]

    entry = {
        "id": app_id,
        "name": name,
        "desc": meta.get("desc") or app.get("repo_desc") or "Приложение GrapeScript для Android.",
        "version": str(app.get("versionName") or ""),
        "size": size_txt,
        "minAndroid": android_ver(min_sdk),
        "glyph": meta.get("glyph") or name[:2].upper(),
        "tint": meta.get("tint") or "#8B5CF6",
        "tags": meta.get("tags", ["Приложение"]),
        "url": url,
        "highlights": meta.get("highlights", [
            f"Версия {app.get('versionName')} · {size_txt} · Android {android_ver(min_sdk)}+",
            "Скачивается напрямую из GitHub-релиза",
            "Хаб проверит наличие обновлений сам",
        ]),
        "packageName": pkg,
        "versionCode": app.get("versionCode") or 0,
        "source": f"https://github.com/{OWNER}/{app['repo']}",
        "updatedAt": (app.get("published") or "")[:10],
    }
    if meta.get("featured"):
        entry["featured"] = True
    if meta.get("badge"):
        entry["badge"] = meta["badge"]
    if private:
        entry["badge"] = "Зеркало"
        entry["private_source"] = True
    return entry


def main():
    apps = json.load(open(os.path.join(ROOT, "server", "github_apps.json")))["apps"]
    content_path = os.path.join(ROOT, "app", "assets", "content.json")
    content = json.load(open(content_path))
    content.setdefault("flags", {})["openAccess"] = True   # все функции открыты всем

    ver = {4: "1.3.0", 5: "1.4.0"}
    hub_version, hub_tag, hub_kb = _hub_meta()
    gsp_version = "1.1.1"

    existing = {a["id"]: a for a in content["android"]}
    hub = existing.get("hub") or {}
    gsp = existing.get("gsp-plugin") or {}

    hub.update({
        "id": "hub", "name": "GrapeScript Hub", "version": hub_version,
        "size": human_size(hub_kb), "minAndroid": "7.0", "glyph": "GS", "tint": "#8B5CF6",
        "tags": ["Хаб", "Обновления"], "featured": True, "badge": "Это приложение",
        "packageName": "com.grapescript.hub",
        "desc": "Единый центр экосистемы: новости компании, каталог Android-приложений и программ "
                "для ПК, установка и обновления в один тап.",
        "highlights": ["Каталог всех продуктов GrapeScript в одном месте",
                       "Самообновление без маркетов", "Офлайн-кэш новостей и каталога"],
        "url": (f"https://github.com/{OWNER}/{MIRROR_REPO}/releases/download/"
                f"{hub_tag}/GrapeScriptHub-{hub_version}.apk"),
    })
    gsp.update({
        "id": "gsp-plugin", "name": "GSP — плагин GrapeScript", "version": gsp_version,
        "size": human_size(97), "minAndroid": "7.0", "glyph": "GP", "tint": "#38E8A6",
        "tags": ["Плагин", "Обязательно"], "featured": True, "badge": "Обязательный плагин",
        "packageName": "com.grapescript.gsp",
        "desc": "Служба экосистемы: улучшения, минимальная аналитика и контроль версий. "
                "Без активного GSP хаб заблокирован.",
        "highlights": ["Невидим в лаунчере — запуск из хаба", "Проверка подписи и активация",
                       "Агент управления: команды с пульта GSP Admin"],
        "url": (f"https://github.com/{OWNER}/{MIRROR_REPO}/releases/download/"
                f"gsp-v{gsp_version}/GrapeScriptGSP-{gsp_version}.apk"),
    })

    # GSP Admin — отдельное приложение-пульт (только для владельца экосистемы)
    admin = {
        "id": "gsp-admin", "name": "GSP Admin", "version": "1.1.1",
        "size": human_size(42), "minAndroid": "8.0", "glyph": "AD", "tint": "#A78BFA",
        "tags": ["Пульт", "Только для владельца"], "featured": True, "badge": "Пульт экосистемы",
        "packageName": "com.grapescript.admin",
        "desc": "Полный контроль: устройства с GSP, команды в реальном времени, "
                "визуальный редактор новостей и проектов, выпуск релизов и флаги без пересборки.",
        "highlights": ["Фабрика моделей: семейства, знания, публикация",
                       "Устройства, заряд, приложения, матрица пакетов",
                       "Команды: тост, ссылка, APK, синхронизация, отключение",
                       "Редактор контента и публикация одним нажатием",
                       "Флаги сервера: стоп-кран, минимальные версии, объявления"],
        "url": (f"https://github.com/{OWNER}/{MIRROR_REPO}/releases/download/"
                f"admin-v1.1.1/GrapeScriptAdmin-1.1.1.apk"),
    }

    catalog = [e for e in (hub, gsp, admin) if e]
    entries = [make_entry(a, hub_version, gsp_version) for a in apps]
    entries.sort(key=lambda e: (0 if e.get("featured") else 1, e["name"].lower()))
    catalog += entries

    web_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "server", "github_web.json")
    if os.path.exists(web_path):
        projects = json.load(open(web_path)).get("projects", [])
        desktop_ids = {e.get("id") for e in content.get("desktop", [])}
        for pr in projects:
            if pr["id"] in desktop_ids:
                continue
            content.setdefault("desktop", []).append({
                "id": pr["id"], "name": pr["name"], "version": pr.get("language") or "—",
                "size": "—", "minAndroid": "—",
                "glyph": "".join(w[0] for w in pr["name"].split()[:2]).upper()[:2] or "GS",
                "tint": "#7C6BF0", "tags": ["Проект", "Веб" if pr["kind"] == "web" else "ПК"],
                "desc": pr["desc"] or "Проект GrapeScript без APK-сборки.",
                "highlights": [f"Язык: {pr.get('language') or '—'}",
                               f"Обновлён: {pr.get('pushed') or '—'}"],
                "url": pr["url"], "webUrl": pr["url"], "kind": pr["kind"],
                "packageName": "", "external": True,
            })
        print(f"   проектов из репозиториев: {len(projects)}")

    content["releases"] = releases_from_changelog()
    content["android"] = catalog
    # бейдж версии в hero — всегда актуальный
    co = content.setdefault("company", {})
    for k, v in list(co.items()):
        if isinstance(v, str) and v.upper().startswith("HUB "):
            co[k] = f"HUB {hub_version}"
    # живые цифры: считаем по факту каталога, а не «14» из старого текста
    total_apps = len(catalog) + len(content.get("desktop", []))
    stats = (content.get("company") or {}).get("stats") or []
    if stats:
        stats[0] = {"value": str(total_apps), "label": "проектов"}
        stats[1] = {"value": str(len(catalog)) + "+" + str(len(content.get("desktop", []))),
                    "label": "Android + ПК/веб"}
        content.setdefault("company", {})["stats"] = stats
    content["updatedAt"] = "2026-12-27"
    news = content.get("news", [])
    if not any(n["id"] == "catalog-live" for n in news):
        news.insert(0, {
            "id": "catalog-live", "date": "2026-12-27", "tag": "Каталог",
            "title": f"Каталог наполнен: {len(entries)} реальных приложений из GitHub",
            "lead": f"Хаб читает релизы напрямую: пакет, версию, размер и минимальный Android "
                    f"мы берём из самих APK, поэтому каталог не расходится с тем, что лежит на GitHub.",
            "accent": "#38E8A6",
            "body": "Раньше каталог был демонстрационным. Теперь каждое приложение — это настоящий "
                    "релиз из репозитория компании: имя пакета, versionCode, versionName, размер и "
                    "minSdk вытащены из бинарного AndroidManifest.xml, а ссылка ведёт на файл в "
                    "релизе.\n\nЧто это даёт: хаб видит установленную версию по packageName и "
                    "предлагает обновиться, только если на GitHub действительно новее. Никаких "
                    "ручных таблиц версий, которые устаревают через день.",
        })
    content["news"] = news

    print(f"   версий в «Что нового»: {len(content['releases'])}")
    json.dump(content, open(content_path, "w"), ensure_ascii=False, indent=2)
    print(f"✅ content.json: {len(catalog)} записей в каталоге "
          f"({len(entries)} из GitHub + hub + GSP)")
    for e in catalog:
        print(f"   {e['name']:<24}{e['version']:<16}{e['size']:<10}"
              f"Android {e['minAndroid']:<5}{e['packageName']}")


if __name__ == "__main__":
    main()
