#!/usr/bin/env python3
"""Единый цикл обновления сайта и каталога — то, что запускает бот каждый час.

  1. опрашивает релизы GitHub (import_from_github.py)
  2. пересобирает content.json (make_catalog.py)
  3. раскладывает сайт (sync_site.py)
  4. копирует www/ и content.json в hub/ (публикация через raw.github)
  5. если www изменился — поднимает uiVersion в hot.json (это «пуск» хот-релоада)
  6. проверяет, что все ссылки на APK живые (check_links.py)

    python3 tools/refresh.py            # полный цикл
    python3 tools/refresh.py --no-net   # без обращения к GitHub (только раскладка)
"""
import argparse
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable


def run(cmd, quiet=False):
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    if not quiet:
        out = (r.stdout or "").strip()
        if out:
            print(out[-1500:])
        if r.returncode != 0:
            print((r.stderr or "").strip()[-800:], file=sys.stderr)
    return r.returncode == 0


def copy_site():
    import shutil
    shutil.copy2(os.path.join(ROOT, "server", "content.json"),
                 os.path.join(ROOT, "hub", "content.json"))
    src = os.path.join(ROOT, "server", "www")
    dst = os.path.join(ROOT, "hub", "www")
    os.makedirs(dst, exist_ok=True)
    for f in ("index.html", "style.css", "app.js"):
        p = os.path.join(src, f)
        if os.path.exists(p):
            shutil.copy2(p, os.path.join(dst, f))


def www_changed():
    """Сравнивает hub/www с последним коммитом."""
    r = subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "hub/www"], cwd=ROOT)
    return r.returncode != 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-net", action="store_true")
    a = ap.parse_args()

    if not a.no_net:
        print("→ релизы GitHub")
        if not run([PY, "tools/import_from_github.py"], quiet=True):
            print("  ! не удалось опросить релизы — работаю с прошлым снимком")

    print("→ каталог")
    run([PY, "tools/make_catalog.py"])

    print("→ сайт")
    run([PY, "tools/sync_site.py"], quiet=True)
    copy_site()

    if www_changed():
        print("→ www изменился: поднимаю uiVersion (клиенты подхватят за ~6 с)")
        run([PY, "tools/bump_hot.py", "--path", "hub/hot.json"], quiet=True)
    else:
        print("→ www не менялся, uiVersion не трогаю")

    print("→ проверка ссылок")
    ok = run([PY, "tools/check_links.py"])
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
