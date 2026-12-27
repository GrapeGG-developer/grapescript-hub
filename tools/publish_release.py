#!/usr/bin/env python3
"""Публикует релиз на GitHub и загружает в него файлы.

    python3 tools/publish_release.py v1.3.0 "Hub 1.3.0" \
        release/GrapeScriptHub-1.3.0.apk release/GrapeScriptGSP-1.0.0.apk mirror/*.apk

Существующий релиз переиспользуется, уже загруженные ассеты не перезаливаются.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

OWNER = "GrapeGG-developer"
REPO = "grapescript-hub"
TOKEN = open(os.path.expanduser("~/.gh_token")).read().strip()
H = {"Authorization": f"Bearer {TOKEN}", "Accept": "application/vnd.github+json",
     "User-Agent": "grapescript-agent"}


def api(path, method="GET", body=None, ctype="application/json"):
    data = None
    if body is not None:
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
    req = urllib.request.Request("https://api.github.com" + path, data=data,
                                 method=method, headers={**H, "Content-Type": ctype})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        return {"__error": e.code, "detail": e.read()[:300].decode("utf-8", "replace")}


def get_or_create(tag, name, notes):
    rel = api(f"/repos/{OWNER}/{REPO}/releases/tags/{tag}")
    if "__error" not in rel:
        print(f"релиз {tag} уже есть (id {rel['id']})")
        return rel
    rel = api(f"/repos/{OWNER}/{REPO}/releases", "POST",
              {"tag_name": tag, "name": name, "body": notes, "draft": False,
               "prerelease": False})
    if "__error" in rel:
        print("!! не удалось создать релиз:", rel)
        sys.exit(1)
    print(f"создан релиз {tag} (id {rel['id']})")
    return rel


def upload(rel, path):
    name = os.path.basename(path)
    if any(a["name"] == name for a in rel.get("assets", [])):
        print(f"  = {name} уже загружен")
        return
    size = os.path.getsize(path)
    url = rel["upload_url"].split("{")[0] + f"?name={urllib.parse.quote(name)}"
    req = urllib.request.Request(url, data=open(path, "rb").read(), method="POST",
                                 headers={**H, "Content-Type": "application/vnd.android.package-archive"})
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            a = json.load(r)
            print(f"  + {name}  {size/1024/1024:.1f} МБ  → {a['browser_download_url']}")
    except urllib.error.HTTPError as e:
        print(f"  !! {name}: HTTP {e.code} {e.read()[:200].decode('utf-8','replace')}")


if __name__ == "__main__":
    tag, name = sys.argv[1], sys.argv[2]
    files = sys.argv[3:]
    body = os.environ.get("RELEASE_NOTES", f"Сборка {name}")
    rel = get_or_create(tag, name, body)
    for f in files:
        upload(rel, f)
