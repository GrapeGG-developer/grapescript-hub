#!/usr/bin/env python3
"""Собирает update.json для сервера обновлений.

Пример:
    python3 tools/make_manifest.py build/GrapeScriptHub-1.1.0.apk 2 1.1.0 \
        --changelog "Что-то новое" "Что-то исправлено" -o server/update.json
"""
import argparse
import hashlib
import json
import os
import sys


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("apk")
    p.add_argument("version_code", type=int)
    p.add_argument("version_name")
    p.add_argument("--changelog", nargs="*", default=[])
    p.add_argument("--mandatory", action="store_true")
    p.add_argument("--apk-url", default=None, help="по умолчанию — имя файла (относительный путь)")
    p.add_argument("-o", "--out", default="server/update.json")
    a = p.parse_args()

    if not os.path.isfile(a.apk):
        print(f"нет файла {a.apk}", file=sys.stderr)
        return 1

    size = os.path.getsize(a.apk)
    manifest = {
        "versionCode": a.version_code,
        "versionName": a.version_name,
        "apkUrl": a.apk_url or os.path.basename(a.apk),
        "sha256": sha256(a.apk),
        "sizeBytes": size,
        "size": f"{size / 1048576:.1f} МБ".replace(".", ","),
        "mandatory": bool(a.mandatory),
        "changelog": a.changelog,
    }
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"✅ {a.out}\n{json.dumps(manifest, ensure_ascii=False, indent=2)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
