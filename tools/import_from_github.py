#!/usr/bin/env python3
"""Собирает каталог приложений из GitHub-релизов GrapeScript.

Для каждого репозитория берёт самый свежий релиз, выбирает release-сборку
(не debug), читает packageName/versionCode из APK по HTTP Range и схлопывает
дубликаты по packageName. Результат — server/github_apps.json.

    python3 tools/import_from_github.py
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from axml import badge_url  # noqa: E402

OWNER = "GrapeGG-developer"
def _token():
    """Токен: env GH_PAT / GH_TOKEN → файл ~/.gh_token → пусто (публичные запросы)."""
    for env in ("GH_PAT", "GH_TOKEN", "GITHUB_TOKEN"):
        if os.environ.get(env):
            return os.environ[env].strip()
    try:
        return open(os.path.expanduser("~/.gh_token")).read().strip()
    except FileNotFoundError:
        return ""


TOKEN = _token()
EXCLUDE = {"grapescript-hub"}      # наш же репозиторий раздачи
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "server", "github_apps.json")
OUT_WEB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                       "server", "github_web.json")

# Репозитории без APK: веб-проекты, ПК-утилиты, библиотеки.
# Попадают в каталог как «проекты» со ссылкой на сайт/репозиторий.
SKIP_WEB = {"MainWorkpace", "Versions", "Api", "Logo", ".github"}
LANG_PLATFORM = {
    "HTML": "web", "JavaScript": "web", "TypeScript": "web",
    "C#": "desktop", "Rust": "desktop", "Python": "desktop", "Java": "android",
    "Kotlin": "android",
}


def api(path):
    req = urllib.request.Request(
        "https://api.github.com" + path,
        headers={"Accept": "application/vnd.github+json",
                 "User-Agent": "grapescript-agent"})
    if TOKEN:
        req.add_header("Authorization", f"Bearer {TOKEN}")
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.load(r)


def is_debug(name):
    return bool(re.search(r"debug|beta|exp|test", name, re.I))


def pick(assets):
    """Лучший APK в релизе: release-сборка, максимальный размер."""
    apks = [a for a in assets if a["name"].lower().endswith(".apk")]
    apks.sort(key=lambda a: (is_debug(a["name"]), -a["size"]))
    return apks[0] if apks else None


def collect():
    repos = [r for r in api(f"/user/repos?per_page=100&sort=updated&affiliation=owner")
             if not r["archived"] and r["name"] not in EXCLUDE]
    cands = []
    for r in repos:
        try:
            rels = api(f"/repos/{OWNER}/{r['name']}/releases?per_page=10")
        except urllib.error.HTTPError:
            continue
        for rel in rels:
            a = pick(rel.get("assets", []))
            if a:
                cands.append({
                    "repo": r["name"],
                    "repo_desc": (r.get("description") or "").strip(),
                    "topics": r.get("topics", []),
                    "private": r["private"],
                    "tag": rel.get("tag_name"),
                    "published": rel.get("published_at") or rel.get("created_at"),
                    "asset_id": a["id"],
                    "asset": a["name"],
                    "size_kb": round(a["size"] / 1024),
                    "url": a["browser_download_url"],
                    "api_url": a["url"],
                })
                break          # по репозиторию — только самый свежий релиз
    return cands


def badge(c):
    src = c["api_url"] if c["private"] else c["url"]
    info = badge_url(src, TOKEN if c["private"] else None)
    c.update({k: info.get(k) for k in ("package", "versionCode", "versionName",
                                      "label", "minSdk", "targetSdk")})
    c["error"] = info.get("error")
    return c


def collect_web(repos_with_apk):
    """Проекты без APK: платформа по языку, ссылка на GitHub Pages или репозиторий."""
    out = []
    for r in repos_with_apk:
        name = r["name"]
        if name in EXCLUDE or name in SKIP_WEB:
            continue
        try:
            pages = api(f"/repos/{OWNER}/{name}/pages")
            site = pages.get("html_url") or ""
        except urllib.error.HTTPError:
            site = ""
        lang = (r.get("language") or "").strip()
        platform = LANG_PLATFORM.get(lang, "desktop")
        out.append({
            "id": re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-"),
            "repo": name,
            "name": name,
            "desc": (r.get("description") or "").strip(),
            "platform": platform,
            "language": lang,
            "stars": r.get("stargazers_count", 0),
            "pushed": (r.get("pushed_at") or "")[:10],
            "site": site,
            "url": site or f"https://github.com/{OWNER}/{name}",
            "kind": "web" if platform == "web" else "project",
        })
    out.sort(key=lambda x: x["pushed"], reverse=True)
    return out


def main():
    print("→ опрашиваю релизы…")
    cands = collect()
    print(f"  репозиториев с APK: {len(cands)}")
    print("→ читаю манифесты (Range-запросы)…")
    with ThreadPoolExecutor(max_workers=6) as ex:
        rows = list(ex.map(badge, cands))

    ok = [r for r in rows if r.get("package")]
    bad = [r for r in rows if not r.get("package")]
    print(f"  прочитано: {len(ok)}, ошибок: {len(bad)}")
    for r in bad:
        print("   ! ", r["repo"], r["asset"], "→", (r.get("error") or "нет манифеста")[:60])

    # дубликаты по packageName: оставляем старший versionCode
    best = {}
    for r in ok:
        p = r["package"]
        if p not in best or (r.get("versionCode") or 0) > (best[p].get("versionCode") or 0):
            best[p] = r
    apps = sorted(best.values(), key=lambda r: r["repo"].lower())
    print(f"  уникальных приложений: {len(apps)}")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump({"owner": OWNER, "generatedAt": None, "apps": apps},
              open(OUT, "w"), ensure_ascii=False, indent=2)

    # всё, что не попало в APK-каталог — как проекты
    repos = [r for r in api("/user/repos?per_page=100&affiliation=owner") if not r["archived"]]
    with_apk_names = {a["repo"] for a in apps}
    web = collect_web([r for r in repos if r["name"] not in with_apk_names])
    json.dump({"owner": OWNER, "generatedAt": None, "projects": web},
              open(OUT_WEB, "w"), ensure_ascii=False, indent=2)
    print(f"  проектов без APK: {len(web)} → {OUT_WEB}")
    print(f"→ {OUT}")

    print(f"\n{'пакет':<34}{'версия':<16}{'vC':>5}{'МБ':>7}  репозиторий")
    print("-" * 88)
    for a in apps:
        print(f"{a['package'][:33]:<34}{str(a.get('versionName'))[:15]:<16}"
              f"{a.get('versionCode') or 0:>5}{a['size_kb']/1024:>7.1f}  {a['repo']}")


if __name__ == "__main__":
    main()
