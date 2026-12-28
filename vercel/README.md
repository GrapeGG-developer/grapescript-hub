# Пульт GrapeScript — контрольная плоскость

Устройства с GSP стучатся сюда раз в 15 минут, GSP Admin читает и командует.
База — Turso (`grapescript`), функции — Vercel (Node, без зависимостей).

## Эндпоинты

| Метод | Путь | Кто | Что делает |
|---|---|---|---|
| POST | `/api/gsp/heartbeat` | устройство | «я жив» + получает очередь команд |
| POST | `/api/gsp/ack` | устройство | подтверждение выполнения |
| POST | `/api/gsp/event` | устройство | события, установки, метрики |
| POST | `/api/gsp/diag` | устройство | пакеты, заряд, сеть, разрешения |
| GET | `/api/admin/devices` | админ | все устройства, приложения, события |
| POST | `/api/admin/command` | админ | команда одному или всем |
| GET/POST | `/api/admin/flags` | админ | переключатели функций |
| POST | `/api/admin/publish` | админ | публикация контента: GitHub → фолбэк в базу |
| GET | `/api/config` | все | флаги + версии, читает таблицу `flags` |

Команды: `toast`, `open_url`, `install_apk`, `uninstall`, `sync_content`,
`reload_ui`, `set_flags`, `block`, `unblock`, `wipe_config`, `ping`.

## Переменные окружения Vercel

```
TURSO_DB_URL   = https://grapescript-grapegg-developer.aws-eu-central-1.turso.io
TURSO_TOKEN    = <токен базы, не платформенный>
GITHUB_TOKEN   = <PAT с правом contents:write на grapescript-hub>
GITHUB_REPO    = GrapeGG-developer/grapescript-hub
ADMIN_KEY      = <пароль пульта; пусто = без ключа>
```

`ADMIN_KEY` пустой = пульт открыт всем, у кого есть адрес. Ставь пароль,
если приложение будет стоять не только у тебя.

## Схема базы

`vercel/db/schema.sql` — таблицы `devices`, `commands`, `telemetry`, `events`,
`installs`, `content_log`, `flags`. Применена к базе `grapescript`.

## Проверка без деплоя

```bash
TURSO_DB_URL=... TURSO_TOKEN=... node tools/control_test.mjs
```

Скрипт регистрирует тестовое устройство, ставит команду, забирает её,
подтверждает, читает список устройств и пишет черновик публикации.
