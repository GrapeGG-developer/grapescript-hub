#!/usr/bin/env python3
"""Скриншоты всех экранов хаба в мобильном размере + сбор ошибок JS."""
import os
import sys

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "screens")
URL = "http://127.0.0.1:8099/index.html"

SCREENS = [
    ("01-home", []),
    ("02-apps", [["click", "#tabbar [data-action='tab:apps']"]]),
    ("03-app-detail", [["click", "#tabbar [data-action='tab:apps']"],
                       ["click", "[data-action='open-app']"]]),
    ("04-news", [["click", "#tabbar [data-action='tab:news']"]]),
    ("05-article", [["click", "#tabbar [data-action='tab:news']"],
                    ["click", "[data-action='open-news']"]]),
    ("06-more", [["click", "#tabbar [data-action='tab:more']"]]),
    ("07-about", [["click", "#tabbar [data-action='tab:more']"],
                  ["click", "[data-action='go:about']"]]),
    ("08-settings", [["click", "#tabbar [data-action='tab:more']"],
                     ["click", "[data-action='go:settings']"]]),
    ("09-light", [["click", "[data-action='theme']"]]),
    ("10-gate-gsp", [], "?gsp=off"),
    ("11-gate-missing", [], "?gsp=none"),
    ("12-settings-gsp", [["click", "#tabbar [data-action='tab:more']"],
                         ["click", "[data-action='go:settings']"],
                         ["eval", "window.scrollTo(0, 1150)"]]),
    ("13-settings-hot", [["click", "#tabbar [data-action='tab:more']"],
                         ["click", "[data-action='go:settings']"],
                         ["eval", "window.scrollTo(0, 1900)"]]),
    ("14-settings-github", [["click", "#tabbar [data-action='tab:more']"],
                            ["click", "[data-action='go:settings']"],
                            ["eval", "window.scrollTo(0, 2500)"]]),
    ("20-installed", [["click", "#tabbar [data-action='tab:more']"],
                      ["click", "[data-action='go:installed']"]]),
    ("21-analytics", [["click", "#tabbar [data-action='tab:more']"],
                      ["click", "[data-action='go:settings']"],
                      ["click", "[data-action='analytics']"]]),
    ("22-search-history", [["click", "#tabbar [data-action='tab:apps']"],
                           ["eval", "localStorage.setItem('qHistory', JSON.stringify(['glyde','samsa','highlight']))"],
                           ["eval", "location.reload()"],
                           ["click", "#tabbar [data-action='tab:apps']"]]),
    ("18-whatsnew", [["click", "#tabbar [data-action='tab:more']"],
                     ["click", "[data-action='go:settings']"],
                     ["click", "[data-action='whatsnew']"]]),
    ("19-app-updates", [["click", "#tabbar [data-action='tab:more']"],
                        ["click", "[data-action='go:settings']"],
                        ["click", "[data-action='check-app-updates']"]]),
    ("15-gh-device", [["click", "#tabbar [data-action='tab:more']"],
                      ["click", "[data-action='go:settings']"],
                      ["eval", "document.getElementById('inGhId').value='Iv1.demo123456'"],
                      ["click", "[data-action='gh-auth']"]]),
]


def main() -> int:
    os.makedirs(SHOTS, exist_ok=True)
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 390, "height": 844},
                                device_scale_factor=2, is_mobile=True,
                                has_touch=True)
        page.on("console", lambda m: errors.append(f"[console.{m.type}] {m.text}")
                if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errors.append(f"[pageerror] {e}"))

        for name, steps, *rest in SCREENS:
            suffix = rest[0] if rest else ""
            page.goto(URL + suffix)
            page.evaluate("localStorage.clear()")
            page.reload()
            page.wait_for_timeout(380)
            for step in steps:
                if step[0] == 'click':
                    page.click(step[1])
                elif step[0] == 'eval':
                    page.evaluate(step[1])
                page.wait_for_timeout(340)
            page.screenshot(path=os.path.join(SHOTS, name + ".png"))
            print("снято:", name)

        browser.close()

    if errors:
        print("\n!!! Ошибки JS:")
        for e in errors:
            print("   ", e)
        return 1
    print("\n✅ Ошибок JS нет")
    return 0


if __name__ == "__main__":
    sys.exit(main())
