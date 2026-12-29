-- Engine configurations. They hold choices only: keys and add-on links stay
-- encrypted in `providers`, and `data` refers to those rows by id.
CREATE TABLE engine_configs (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX engine_one_active ON engine_configs(user_id) WHERE active = 1;

-- Earlier copies, so that a change can be taken back.
CREATE TABLE engine_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  config_id TEXT NOT NULL,
  data TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id, config_id) REFERENCES engine_configs(user_id, id) ON DELETE CASCADE
);
CREATE INDEX engine_versions_recent ON engine_versions(user_id, config_id, id DESC);

-- From here on, `enabled`, `priority` and `timeout_ms` in `providers` are only
-- read once, to build the first configuration.
