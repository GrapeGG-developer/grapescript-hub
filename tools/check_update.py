#!/usr/bin/env python3
"""Проверяет сервер обновлений точно так же, как это делает приложение.

    python3 tools/check_update.py --manifest http://127.0.0.1:8080/update.json \
                                  --current-version-code 1

Шаги: скачать манифест -> сравнить versionCode -> разрешить относительный apkUrl
-> скачать APK -> сверить sha256 -> проверить, что это валидный APK с нужной версией.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

SDK = os.environ.get("ANDROID_HOME", os.path.expanduser("~/.local/android-sdk"))
AAPT2 = os.path.join(SDK, "build-tools", "34.0.0", "aapt2")


def get(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "GrapeScriptHub/1.0 (Android)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--current-version-code", type=int, default=1)
    ap.add_argument("--keep", action="store_true", help="не удалять скачанный APK")
    a = ap.parse_args()

    print(f"1) манифест: {a.manifest}")
    try:
        m = json.loads(get(a.manifest).decode("utf-8"))
    except Exception as e:
        print(f"   ✗ не удалось получить/разобрать манифест: {e}")
        return 1
    for k in ("versionCode", "versionName", "apkUrl"):
        if k not in m:
            print(f"   ✗ в манифесте нет поля {k}")
            return 1
    print(f"   версия {m['versionName']} (code {m['versionCode']}), sha256: {str(m.get('sha256'))[:16]}…")

    if m["versionCode"] <= a.current_version_code:
        print("2) обновление не требуется — у клиента такая же или новее версия")
        return 0

    url = urllib.parse.urljoin(a.manifest, m["apkUrl"])
    print(f"2) есть обновление. apkUrl -> {url}")

    print("3) скачиваем APK…")
    try:
        data = get(url, timeout=180)
    except Exception as e:
        print(f"   ✗ ошибка загрузки: {e}")
        return 1
    print(f"   получено {len(data)} байт ({len(data)/1048576:.2f} МБ)")

    if m.get("sha256"):
        actual = hashlib.sha256(data).hexdigest()
        if actual.lower() != str(m["sha256"]).lower():
            print(f"   ✗ sha256 не совпал:\n     ожидали {m['sha256']}\n     получили {actual}")
            return 1
        print("4) sha256 совпал ✓")
    else:
        print("4) sha256 в манифесте не указан — пропускаем проверку (не рекомендуется)")

    fd, path = tempfile.mkstemp(suffix=".apk")
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    try:
        if os.path.exists(AAPT2):
            out = subprocess.run([AAPT2, "dump", "badging", path],
                                 capture_output=True, text=True).stdout
            first = [l for l in out.splitlines() if l.startswith("package:")]
            if first:
                line = first[0]
                print("5) badging:", line[:110])
                if f"versionCode='{m['versionCode']}'" not in line:
                    print("   ✗ versionCode в APK не совпадает с манифестом")
                    return 1
                print("   ✓ APK валиден, versionCode совпадает")
        else:
            print("5) aapt2 не найден — пропускаем проверку badging")
    finally:
        if a.keep:
            print("   APK сохранён:", path)
        else:
            os.unlink(path)

    print("\n✅ Сервер обновлений настроен корректно")
    return 0


if __name__ == "__main__":
    sys.exit(main())
