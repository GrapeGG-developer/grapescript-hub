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
