#!/usr/bin/env bash
# ============================================================
#  Универсальная сборка Android APK без Gradle.
#  aapt2 -> javac -> d8 -> zipalign -> apksigner
#
#  ./build.sh                  # хаб (app/), 1.0.0
#  ./build-gsp.sh              # плагин GSP (app-gsp/), 1.0.0
#  VERSION_CODE=2 VERSION_NAME=1.1.0 ./build.sh
#  CONTENT_URL=... UPDATE_URL=... HOT_URL=... ./build.sh
# ============================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

APP_DIR="${APP_DIR:-app}"
PKG="${APP_PKG:-com.grapescript.hub}"
OUT_NAME="${OUT_NAME:-GrapeScriptHub}"

SDK="${ANDROID_HOME:-$HOME/.local/android-sdk}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"

VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-1.0.0}"
CONTENT_URL="${CONTENT_URL:-}"
UPDATE_URL="${UPDATE_URL:-}"
HOT_URL="${HOT_URL:-}"
OUT="$ROOT/build/$OUT_NAME"
KEYSTORE="$ROOT/keystore/grapescript.jks"
KS_PASS="${KS_PASS:-grapescript}"
KS_ALIAS="${KS_ALIAS:-grapescript}"

for f in "$BT/aapt2" "$PLATFORM"; do
  [ -e "$f" ] || { echo "!! Не найдено: $f"; echo "   Запустите ./setup_sdk.sh"; exit 1; }
done

echo "==> [$OUT_NAME] 1/7 очистка"
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/gen-config/$PKG" "$OUT/classes" "$OUT/dex"

echo "==> [$OUT_NAME] 2/7 Config.java"
if [ "$PKG" = "com.grapescript.hub" ]; then
cat > "$OUT/gen-config/$PKG/Config.java" <<EOF
package $PKG;

/** Сгенерировано build.sh — не редактировать вручную. */
final class Config {
    static final String CONTENT_URL = "$CONTENT_URL";
    static final String UPDATE_URL = "$UPDATE_URL";
    static final String HOT_URL = "$HOT_URL";
    private Config() {}
}
EOF
else
  rmdir "$OUT/gen-config/$PKG"; rmdir "$OUT/gen-config" 2>/dev/null || true
fi

echo "==> [$OUT_NAME] 3/7 aapt2"
"$BT/aapt2" compile --dir "$APP_DIR/res" -o "$OUT/res.zip"
ASSETS_ARG=()
[ -d "$APP_DIR/assets" ] && ASSETS_ARG=(-A "$APP_DIR/assets")
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$PLATFORM" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  -R "$OUT/res.zip" \
  "${ASSETS_ARG[@]}" \
  --java "$OUT/gen" \
  --auto-add-overlay \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME"

echo "==> [$OUT_NAME] 4/7 javac"
SRC_DIRS=("$APP_DIR/src" "$OUT/gen")
[ -d "$OUT/gen-config" ] && SRC_DIRS+=("$OUT/gen-config")
find "${SRC_DIRS[@]}" -name '*.java' > "$OUT/sources.txt"
javac -source 11 -target 11 -classpath "$PLATFORM" -encoding UTF-8 -nowarn \
  -d "$OUT/classes" @"$OUT/sources.txt"

echo "==> [$OUT_NAME] 5/7 d8"
"$BT/d8" --release --min-api 24 --lib "$PLATFORM" --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')
[ -f "$OUT/dex/classes.dex" ] || { echo "!! d8 не создал classes.dex"; exit 1; }
( cd "$OUT/dex" && zip -q -u "$OUT/base.apk" classes.dex )

echo "==> [$OUT_NAME] 6/7 zipalign"
"$BT/zipalign" -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"

echo "==> [$OUT_NAME] 7/7 apksigner"
if [ ! -f "$KEYSTORE" ]; then
  echo "    создаём keystore: $KEYSTORE"
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -alias "$KS_ALIAS" -keyalg RSA -keysize 2048 -validity 10950 \
    -dname "CN=GrapeScript, OU=Hub, O=GrapeScript, L=Amsterdam, C=NL" >/dev/null 2>&1
fi

RELEASE="$ROOT/release"
mkdir -p "$RELEASE"
APK="$RELEASE/$OUT_NAME-$VERSION_NAME.apk"
"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-key-alias "$KS_ALIAS" \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --min-sdk-version 24 --v1-signing-enabled true --v2-signing-enabled true \
  --out "$APK" "$OUT/aligned.apk"
rm -f "$APK.idsig"

echo "✅ $APK  ($(du -h "$APK" | cut -f1), v$VERSION_NAME code $VERSION_CODE)"
echo "   sha256: $(sha256sum "$APK" | cut -d' ' -f1)"
