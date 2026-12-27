#!/usr/bin/env python3
"""Поднимает uiVersion в hot.json — это и есть «пуск» хот-релоада.

Приложение каждые 6 секунд читает hot.json; как только uiVersion стал
больше локального, оно скачивает index.html/style.css/app.js и
перезагружает интерфейс.

    python3 tools/bump_hot.py              # server/hot.json + vercel/public/hub/hot.json
    python3 tools/bump_hot.py --path hub/hot.json
"""
import argparse
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT = [
    os.path.join(ROOT, "server", "hot.json"),
    os.path.join(ROOT, "vercel", "public", "hub", "hot.json"),
]


def bump(path: str) -> int:
    data = {"uiVersion": 0, "enabled": True, "baseUrl": "./www/",
            "files": ["index.html", "style.css", "app.js"]}
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                data.update(json.load(f))
        except Exception:
            pass
    data["uiVersion"] = int(data.get("uiVersion", 0)) + 1
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data["uiVersion"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--path", action="append", help="свой путь к hot.json")
    a = ap.parse_args()
    for p in (a.path or DEFAULT):
        p = p if os.path.isabs(p) else os.path.join(os.getcwd(), p)
        v = bump(p)
        print(f"uiVersion → {v}: {os.path.relpath(p, ROOT)}")


if __name__ == "__main__":
    main()
