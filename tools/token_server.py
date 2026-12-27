#!/usr/bin/env python3
"""Мини-сайт для ввода GitHub-токена.

POST /save  -> проверяет токен в api.github.com/user и пишет ~/.gh_token (chmod 600).
Токен никогда не отдаётся обратно в браузер и не попадает в логи — только маска.
Запуск:  python3 tools/token_server.py        (порт 8099, слушает 0.0.0.0)
"""
import html
import json
import os
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

TOKEN_FILE = os.path.expanduser(os.environ.get("GH_TOKEN_FILE", "~/.gh_token"))
PORT = int(os.environ.get("PORT", "8099"))
ENTRY_KEY = os.environ.get("TOKEN_KEY", "").strip()   # необязательный пароль на форму


def save_token(tok: str) -> None:
    fd = os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(tok.strip() + "\n")
    os.chmod(TOKEN_FILE, 0o600)


def mask(tok: str) -> str:
    tok = tok.strip()
    return f"{tok[:4]}…{tok[-4:]}" if len(tok) > 12 else "•" * len(tok)


def stored_masked() -> str:
    try:
        with open(TOKEN_FILE) as f:
            tok = f.read().strip()
        return mask(tok) if tok else ""
    except FileNotFoundError:
        return ""


def validate(tok: str):
    req = urllib.request.Request(
        "https://api.github.com/user",
        headers={
            "Authorization": f"Bearer {tok}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "grapescript-hub-token-ui",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as r:
        body = json.load(r)
        scopes = r.headers.get("x-oauth-scopes", "")
    return body, scopes


CSS = """
:root{--bg:#0B0912;--card:#171029;--line:rgba(167,139,250,.18);--grape:#8B5CF6;--grape2:#A66BFF;
--mint:#38E8A6;--amber:#FFB35C;--txt:#EFE9FF;--dim:#9C93B8}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
background:radial-gradient(120% 80% at 50% -10%,#241645 0%,#0B0912 55%,#08060E 100%);
color:var(--txt);font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:520px;background:linear-gradient(180deg,rgba(35,25,58,.92),rgba(20,14,36,.96));
border:1px solid var(--line);border-radius:22px;padding:26px 22px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:6px}
.dot{width:34px;height:34px;border-radius:11px;background:linear-gradient(145deg,#A66BFF,#6D28D9);
display:grid;place-items:center;font-weight:800;font-size:17px;color:#fff}
h1{font-size:21px;margin:0;letter-spacing:-.2px}
.sub{color:var(--dim);font-size:13.5px;margin:2px 0 20px}
label{display:block;font-size:12.5px;text-transform:uppercase;letter-spacing:.09em;color:var(--dim);margin:0 0 7px}
input{width:100%;padding:14px 15px;border-radius:14px;border:1px solid var(--line);
background:rgba(11,9,18,.75);color:var(--txt);font:15px ui-monospace,SFMono-Regular,Menlo,monospace;outline:none}
input:focus{border-color:var(--grape2);box-shadow:0 0 0 3px rgba(139,92,246,.22)}
input::placeholder{color:#5C5578}
button{width:100%;margin-top:16px;padding:15px;border:0;border-radius:14px;cursor:pointer;
background:linear-gradient(135deg,#A66BFF,#7C3AED);color:#fff;font-size:15.5px;font-weight:700;
letter-spacing:.2px;box-shadow:0 10px 26px rgba(124,58,237,.35)}
button:active{transform:translateY(1px)}
.hint{margin-top:14px;font-size:12.5px;color:var(--dim);line-height:1.5}
.hint a{color:var(--grape2);text-decoration:none}
.pill{display:inline-flex;align-items:center;gap:7px;margin-top:18px;padding:8px 13px;border-radius:999px;
font-size:12.5px;font-weight:600;border:1px solid var(--line);background:rgba(56,232,166,.08);color:var(--mint)}
.pill.warn{background:rgba(255,179,92,.09);color:var(--amber);border-color:rgba(255,179,92,.3)}
.pill.bad{background:rgba(255,99,132,.1);color:#FF6384;border-color:rgba(255,99,132,.32)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.kv{margin-top:18px;border-top:1px solid var(--line);padding-top:14px;font-size:13.5px}
.kv div{display:flex;justify-content:space-between;gap:12px;padding:5px 0;color:var(--dim)}
.kv b{color:var(--txt);font-weight:600}
.err{margin-top:14px;padding:12px 14px;border-radius:12px;background:rgba(255,99,132,.1);
border:1px solid rgba(255,99,132,.3);color:#FFB3C6;font-size:13.5px}
ol{padding-left:20px;font-size:13.5px;color:var(--dim);line-height:1.6}
ol b{color:var(--txt)}
"""


def page(inner: str) -> bytes:
    return f"""<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GitHub — подключение</title><style>{CSS}</style></head>
<body><div class="card">
<div class="brand"><div class="dot">G</div><h1>GrapeScript · GitHub</h1></div>
{inner}
</div></body></html>""".encode()


def form_page(msg: str = "") -> bytes:
    cur = stored_masked()
    status = (
        f'<div class="pill">● токен уже сохранён · <span class="mono">{html.escape(cur)}</span></div>'
        if cur
        else '<div class="pill warn">● токен не сохранён</div>'
    )
    key_field = (
        '<label for="k">Пароль формы</label>'
        '<input id="k" name="k" type="password" placeholder="задан в TOKEN_KEY" autocomplete="off">'
        if ENTRY_KEY
        else ""
    )
    return page(
        f"""<div class="sub">Вставь fine-grained PAT — он попадёт в <span class="mono">~/.gh_token</span>
(права 600, вне git-репозитория) и станет переменной <span class="mono">GH_TOKEN</span>.</div>
<label for="t">GitHub token</label>
<input id="t" name="t" type="password" placeholder="github_pat_… или ghp_…"
       autocomplete="off" spellcheck="false">
{key_field}
<button id="go" type="button">Сохранить и проверить</button>
<div id="live" class="err" style="display:none"></div>
{status}
<div class="hint">{msg}</div>
<script>
(function () {{
  var btn = document.getElementById('go');
  var box = document.getElementById('live');
  function say(text, ok) {{
    box.style.display = 'block';
    box.textContent = text;
    box.style.background = ok ? 'rgba(56,232,166,.1)' : 'rgba(255,99,132,.1)';
    box.style.borderColor = ok ? 'rgba(56,232,166,.3)' : 'rgba(255,99,132,.3)';
    box.style.color = ok ? '#38E8A6' : '#FFB3C6';
  }}
  btn.addEventListener('click', function () {{
    var t = document.getElementById('t');
    var k = document.getElementById('k');
    if (!t || !t.value.trim()) {{ say('Вставь токен в поле выше.'); t && t.focus(); return; }}
    btn.disabled = true; btn.textContent = 'Проверяю на github.com…';
    var body = new URLSearchParams();
    body.set('t', t.value.trim());
    if (k) body.set('k', k.value);
    fetch('save', {{ method: 'POST', body: body, mode: 'cors' }})
      .then(function (r) {{ return r.text().then(function (h) {{ return [r.status, h]; }}); }})
      .then(function (res) {{
        var code = res[0], htmlText = res[1];
        if (code === 200) {{
          document.open(); document.write(htmlText); document.close();
        }} else {{
          var open = '<div class="err">', i1 = htmlText.indexOf(open), i2 = htmlText.indexOf("</div>", i1 >= 0 ? i1 : 0);
          var m = i1 >= 0 && i2 > i1 ? [null, htmlText.slice(i1 + open.length, i2)] : null;
          say(m ? m[1] : 'Не сохранил — код ' + code);
          btn.disabled = false; btn.textContent = 'Сохранить и проверить';
        }}
      }})
      .catch(function (e) {{ say('Нет связи со страницей: ' + e.message); btn.disabled = false;
        btn.textContent = 'Сохранить и проверить'; }});
  }});
}})();
</script>
<div class="hint">
Какой токен нужен: <b>Fine-grained</b>, Repository access → выбери свои репозитории,
Repository permissions → <span class="mono">Contents: Read and write</span>
(для релизов ещё <span class="mono">Metadata: Read</span>). Срок — 7–30 дней.<br>
Создать: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">
github.com/settings/personal-access-tokens/new</a>
</div>"""
    )


def ok_page(user: dict, scopes: str, masked: str) -> bytes:
    login = html.escape(user.get("login", "?"))
    name = html.escape(user.get("name") or "")
    repos = user.get("public_repos", 0)
    kind = "fine-grained" if not scopes else "classic"
    return page(
        f"""<h1 style="margin-top:6px">Токен работает</h1>
<div class="sub">Сохранён в <span class="mono">~/.gh_token</span>. В браузер больше не вернётся.</div>
<div class="kv">
  <div><span>Аккаунт</span><b>{login}{f" · {name}" if name else ""}</b></div>
  <div><span>Тип токена</span><b>{kind}</b></div>
  <div><span>Скоупы</span><b class="mono">{html.escape(scopes) if scopes else "по репозиториям"}</b></div>
  <div><span>Публичных репозиториев</span><b>{repos}</b></div>
  <div><span>Маска</span><b class="mono">{html.escape(masked)}</b></div>
</div>
<div class="pill">● готово — можно закрывать вкладку</div>
<div class="hint">Дальше напиши в чат: «токен на месте, покажи мои репозитории».</div>
<div class="hint">Отозвать: <a href="https://github.com/settings/tokens" target="_blank" rel="noopener">
github.com/settings/tokens</a>. Файл удаляется командой <span class="mono">rm ~/.gh_token</span>.</div>"""
    )


def err_page(msg: str, code: int) -> bytes:
    return page(
        f"""<h1 style="margin-top:6px">Не сохранил</h1>
<div class="err">{html.escape(msg)}</div>
<div class="hint">Токен не записан — старый (если был) остался нетронутым.</div>
<div class="hint"><a href="/">← попробовать снова</a></div>"""
    )


class H(BaseHTTPRequestHandler):
    server_version = "GS-TokenUI/1.1"
    protocol_version = "HTTP/1.1"

    def _send(self, body: bytes, code: int = 200, ctype: str = "text/html; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        # без X-Frame-Options: превью открывается в iframe с другим origin
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()

    def do_GET(self):
        if self.path == "/status":
            body = json.dumps({"saved": bool(stored_masked()), "masked": stored_masked(),
                               "path": TOKEN_FILE}).encode()
            return self._send(body, 200, "application/json")
        if self.path in ("/", "/index.html"):
            return self._send(form_page())
        self._send(b"not found", 404, "text/plain; charset=utf-8")

    def do_POST(self):
        if self.path != "/save":
            return self._send(b"not found", 404, "text/plain")
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(min(length, 8192)).decode("utf-8", "replace")
        data = parse_qs(raw)
        tok = (data.get("t") or [""])[0].strip()
        if ENTRY_KEY and (data.get("k") or [""])[0] != ENTRY_KEY:
            return self._send(err_page("Неверный пароль формы.", 403), 403)
        if not tok or len(tok) < 20:
            return self._send(err_page("Пусто или слишком коротко — это не похоже на токен.", 400), 400)
        try:
            user, scopes = validate(tok)
        except urllib.error.HTTPError as e:
            reason = {401: "GitHub ответил 401: токен неверный или отозван.",
                      403: "GitHub ответил 403: нет доступа или исчерпан лимит."}.get(
                          e.code, f"GitHub ответил {e.code}.")
            return self._send(err_page(reason, 400), 400)
        except Exception as e:  # сеть
            return self._send(err_page(f"Нет связи с api.github.com: {e}", 502), 502)
        save_token(tok)
        print(f"[token-ui] сохранён токен {mask(tok)} для @{user.get('login')}", flush=True)
        self._send(ok_page(user, scopes or "", mask(tok)))


if __name__ == "__main__":
    if not os.path.exists(TOKEN_FILE):
        open(TOKEN_FILE, "w").close()
        os.chmod(TOKEN_FILE, 0o600)
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), H)
    print(f"[token-ui] http://0.0.0.0:{PORT}  → файл {TOKEN_FILE}", flush=True)
    srv.serve_forever()
