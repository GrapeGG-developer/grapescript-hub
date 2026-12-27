#!/usr/bin/env bash
# Подключение GitHub без обращения к самому токену в коде.
#   source tools/gh.sh && gh_api /user
GH_TOKEN_FILE="${GH_TOKEN_FILE:-$HOME/.gh_token}"
if [[ -s "$GH_TOKEN_FILE" ]]; then
  GH_TOKEN="$(tr -d '\r\n' < "$GH_TOKEN_FILE")"
  export GH_TOKEN GITHUB_TOKEN="$GH_TOKEN"
fi

# gh_api <path> [метод] [json]
gh_api() {
  local path="$1" method="${2:-GET}" data="${3:-}"
  local args=(-sS -X "$method" -H "Authorization: Bearer ${GH_TOKEN}"
              -H "Accept: application/vnd.github+json"
              -H "X-GitHub-Api-Version: 2022-11-28"
              -H "User-Agent: grapescript-agent")
  [[ -n "$data" ]] && args+=(-H "Content-Type: application/json" -d "$data")
  curl "${args[@]}" "https://api.github.com${path}"
}

gh_have_token() { [[ -n "${GH_TOKEN:-}" ]]; }
