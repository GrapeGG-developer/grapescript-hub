#!/usr/bin/env bash
# Ставит минимальный Android SDK (cmdline-tools + build-tools + platform 34)
# в ~/.local/android-sdk. Нужен JDK 11+ и ~600 МБ диска.
set -euo pipefail
SDK="${ANDROID_HOME:-$HOME/.local/android-sdk}"
URL="https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"

if [ -x "$SDK/build-tools/34.0.0/aapt2" ]; then
  echo "SDK уже на месте: $SDK"
  exit 0
fi

echo "==> Скачиваем cmdline-tools"
mkdir -p "$SDK/cmdline-tools"
tmp="$(mktemp -d)"
curl -fsSL -o "$tmp/clt.zip" "$URL"
unzip -q "$tmp/clt.zip" -d "$tmp/x"
mv "$tmp/x/cmdline-tools" "$SDK/cmdline-tools/latest"
rm -rf "$tmp"

SM="$SDK/cmdline-tools/latest/bin/sdkmanager"
echo "==> Лицензии"
yes | "$SM" --sdk_root="$SDK" --licenses >/dev/null 2>&1 || true

echo "==> Пакеты"
"$SM" --sdk_root="$SDK" "platform-tools" "platforms;android-34" "build-tools;34.0.0" >/dev/null

echo "✅ SDK готов: $SDK"
