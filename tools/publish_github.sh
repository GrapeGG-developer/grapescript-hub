#!/usr/bin/env bash
# Публикация веб-слоя в GitHub — это включает хот-релоад на телефоне.
#
# Запускать ВНУТРИ клонированного репозитория (в его корне или подпапке):
#   cd ~/grapescript-hub-repo
#   GH_REPO=user/repo ../grapescript-hub/tools/publish_github.sh
#
# Никакой токен в скрипт не вписывается: используется обычный git/gh,
# уже авторизованный на твоей машине.
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${TARGET:-hub}"        # подпапка репозитория, куда кладём хаб
BRANCH="${BRANCH:-main}"

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || {
  echo "!! Запустите скрипт внутри клонированного git-репозитория"; exit 1;
}

echo "==> 1/3 копируем веб-слой в $TARGET/"
mkdir -p "$TARGET/www"
cp -f "$SRC/app/assets/www/"* "$TARGET/www/"
cp -f "$SRC/app/assets/content.json" "$TARGET/content.json"
cp -f "$SRC/app/assets/www/index.html" "$TARGET/www/index.html"

echo "==> 2/3 поднимаем uiVersion (иначе приложение не увидит изменений)"
python3 "$SRC/tools/bump_hot.py" --path "$TARGET/hot.json"

echo "==> 3/3 коммит и пуш"
git add "$TARGET"
git commit -m "hub ui: hot reload $(date -u +%Y-%m-%dT%H:%MZ)" || echo "   изменений нет"
git pull --rebase origin "$BRANCH" || true
git push origin "$BRANCH"

echo
echo "✅ Опубликовано. Телефон подхватит изменения в течение ~6 секунд,"
echo "   если в настройках хаба включён хот-релоад и указан адрес:"
echo "   https://raw.githubusercontent.com/${GH_REPO:-<user>/<repo>}/$BRANCH/$TARGET/hot.json"
