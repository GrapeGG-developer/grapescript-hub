#!/usr/bin/env python3
"""Собирает «сайт» экосистемы из исходников: server/ (локальный тест) и
vercel/public/hub/ (прод).

- content.json с относительной ссылкой на APK плагина GSP
- update.json для хаба (если уже есть — не трогаем)
- hot.json + www/ для хот-релоада UI
"""
import json
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW = os.path.join(ROOT, "app", "assets", "www")
CONTENT = os.path.join(ROOT, "app", "assets", "content.json")
RELEASE = os.path.join(ROOT, "release")
TARGETS = [
    os.path.join(ROOT, "server"),
    os.path.join(ROOT, "vercel", "public", "hub"),
]


def gsp_apk_name() -> str:
    if not os.path.isdir(RELEASE):
        return ""
    found = [f for f in os.listdir(RELEASE)
             if f.startswith("GrapeScriptGSP-") and f.endswith(".apk")]
    if not found:
        return ""

    def key(name):
        ver = name[len("GrapeScriptGSP-"):-len(".apk")]
        parts = []
        for chunk in ver.split("."):
            parts.append(int(chunk) if chunk.isdigit() else 0)
        return parts

    return sorted(found, key=key)[-1]


def main() -> None:
    with open(CONTENT, encoding="utf-8") as f:
        content = json.load(f)

    apk = gsp_apk_name()
    if apk:
        content.setdefault("gsp", {})["apkUrl"] = apk

    for target in TARGETS:
        os.makedirs(target, exist_ok=True)

        with open(os.path.join(target, "content.json"), "w", encoding="utf-8") as f:
            json.dump(content, f, ensure_ascii=False, indent=2)

        # веб-слой для хот-релоада
        www_dst = os.path.join(target, "www")
        if os.path.isdir(www_dst):
            shutil.rmtree(www_dst)
        shutil.copytree(WWW, www_dst)

        hot_path = os.path.join(target, "hot.json")
        version = 1
        if os.path.exists(hot_path):
            try:
                with open(hot_path, encoding="utf-8") as f:
                    version = int(json.load(f).get("uiVersion", 1))
            except Exception:
                version = 1
        with open(hot_path, "w", encoding="utf-8") as f:
            json.dump({
                "uiVersion": version,
                "enabled": True,
                "baseUrl": "./www/",
                "files": ["index.html", "style.css", "app.js"],
            }, f, ensure_ascii=False, indent=2)

        if not os.path.exists(os.path.join(target, "update.json")):
            with open(os.path.join(target, "update.json"), "w", encoding="utf-8") as f:
                json.dump({"versionCode": 1, "versionName": "1.0.0",
                           "apkUrl": "", "sha256": "", "changelog": []}, f, indent=2)

        print("→", os.path.relpath(target, ROOT))

    if apk:
        for target in TARGETS:
            shutil.copy(os.path.join(RELEASE, apk), os.path.join(target, apk))
            hub = [f for f in os.listdir(RELEASE)
                   if f.startswith("GrapeScriptHub-") and f.endswith(".apk")]
            for h in hub:
                shutil.copy(os.path.join(RELEASE, h), os.path.join(target, h))
        print("скопированы APK:", apk)

    print("✅ сайт собран")


if __name__ == "__main__":
    main()
