-- GrapeScript control plane: GSP-устройства, команды, телеметрия, публикации
CREATE TABLE IF NOT EXISTS devices (
  id           TEXT PRIMARY KEY,
  label        TEXT,
  model        TEXT,
  android      TEXT,
  gsp_version  TEXT,
  hub_version  TEXT,
  battery      INTEGER,
  charging     INTEGER DEFAULT 0,
  screen_on    INTEGER DEFAULT 1,
  ip           TEXT,
  last_seen    INTEGER,
  first_seen   INTEGER,
  notes        TEXT,
  blocked      INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS commands (
  id         TEXT PRIMARY KEY,
  device_id  TEXT NOT NULL,
  kind       TEXT NOT NULL,
  payload    TEXT,
  status     TEXT DEFAULT 'queued',
  created    INTEGER,
  delivered  INTEGER,
  finished   INTEGER,
  result     TEXT
);
CREATE INDEX IF NOT EXISTS idx_cmd_device ON commands(device_id, status);

CREATE TABLE IF NOT EXISTS telemetry (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT,
  ts        INTEGER,
  metric    TEXT,
  value     TEXT
);
CREATE INDEX IF NOT EXISTS idx_tel_device ON telemetry(device_id, ts);

CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER,
  device_id TEXT,
  event     TEXT,
  payload   TEXT
);

CREATE TABLE IF NOT EXISTS installs (
  device_id TEXT,
  package   TEXT,
  version   TEXT,
  ts        INTEGER,
  PRIMARY KEY (device_id, package)
);

CREATE TABLE IF NOT EXISTS content_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER,
  actor   TEXT,
  kind    TEXT,
  summary TEXT,
  source  TEXT
);

CREATE TABLE IF NOT EXISTS flags (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- ---------------------------------------------------------------------------
-- Эксперименты: семейства моделей, знания, переписка
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS models (
  id            TEXT PRIMARY KEY,
  slug          TEXT UNIQUE,
  name          TEXT,
  family        TEXT,
  glyph         TEXT,
  color         TEXT,
  tagline       TEXT,
  system_prompt TEXT,
  backend       TEXT DEFAULT 'openai/gpt-4o-mini',
  temperature   REAL DEFAULT 0.7,
  max_tokens    INTEGER DEFAULT 700,
  tools         INTEGER DEFAULT 1,
  published     INTEGER DEFAULT 0,
  owner         TEXT,
  created       INTEGER,
  updated       INTEGER
);

CREATE TABLE IF NOT EXISTS knowledge (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id TEXT,
  title    TEXT,
  source   TEXT,
  text     TEXT,
  created  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_know_model ON knowledge(model_id);

CREATE TABLE IF NOT EXISTS messages (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id TEXT,
  session  TEXT,
  role     TEXT,
  content  TEXT,
  ts       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_msg_session ON messages(session, ts);
