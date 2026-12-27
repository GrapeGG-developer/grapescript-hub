#!/usr/bin/env bash
# Сборка плагина GSP (com.grapescript.gsp).
# Подписывается тем же keystore, что и хаб — иначе проверка подписи не пройдёт.
set -euo pipefail
cd "$(dirname "$0")"
APP_DIR=app-gsp \
APP_PKG=com.grapescript.gsp \
OUT_NAME=GrapeScriptGSP \
VERSION_CODE="${VERSION_CODE:-1}" \
VERSION_NAME="${VERSION_NAME:-1.0.0}" \
./build.sh
