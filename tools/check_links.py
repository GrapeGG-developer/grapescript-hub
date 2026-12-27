#!/usr/bin/env python3
"""Проверяет, что каждый APK из каталога реально скачивается.

Делает Range-запрос на 1 байт: 200/206 = живой файл, 404 = ссылка умерла.
Печатает отчёт и возвращает код 1, если что-то сломано.

    python3 tools/check_links.py
    python3 tools/check_links.py --content hub/content.json
"""
import argparse
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def probe(url, timeout=45):
    out = subprocess.run(
        ["curl", "-sL", "--max-time", str(timeout), "-r", "0-0", "-o", "/dev/null",
         "-w", "%{http_code}|%{content_type}|%{size_download}", url],
        capture_output=True, text=True).stdout.strip()
    code, _, _ = (out.split("|") + ["", "", ""])[:3]
    return code


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--content", default=os.path.join(ROOT, "hub", "content.json"))
    a = ap.parse_args()

    data = json.load(open(a.content, encoding="utf-8"))
    apps = data.get("android", [])
    bad = []
    for i, app in enumerate(apps, 1):
        url = app.get("url") or ""
        if not url:
            print(f"  {i:>2}. {app['name']:<22} — ссылка не задана")
            bad.append((app["name"], "нет ссылки"))
            continue
        code = probe(url)
        mark = "✓" if code in ("200", "206") else "✗"
        print(f"  {mark} {app['name']:<22} {app.get('version',''):<16} HTTP {code}")
        if code not in ("200", "206"):
            bad.append((app["name"], f"HTTP {code}"))

    print()
    if bad:
        print(f"СЛОМАНО: {len(bad)} из {len(apps)}")
        for n, why in bad:
            print(f"  · {n}: {why}")
        return 1
    print(f"Все {len(apps)} ссылок живые")
    return 0


if __name__ == "__main__":
    sys.exit(main())
