-- Every table hangs off users.id, so adding accounts later needs no reshaping.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO users (id, name, created_at) VALUES ('owner', 'Owner', unixepoch() * 1000);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_started_at INTEGER NOT NULL
);

CREATE TABLE preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  tmdb_token_enc TEXT,
  cache_generation INTEGER NOT NULL DEFAULT 0,
  cache_cleared_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE library_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  list TEXT NOT NULL CHECK (list IN ('watchlist', 'favorites')),
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  year INTEGER,
  poster_path TEXT,
  backdrop_path TEXT,
  rating REAL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, list, media_type, tmdb_id)
);
CREATE INDEX library_recent ON library_items(user_id, list, added_at DESC);

-- One row per movie or episode. Movies use season = -1, episode = -1,
-- because season 0 is a real season (specials) and NULLs are distinct in keys.
CREATE TABLE progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id INTEGER NOT NULL,
  season INTEGER NOT NULL DEFAULT -1,
  episode INTEGER NOT NULL DEFAULT -1,
  position REAL NOT NULL,
  duration REAL NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, media_type, tmdb_id, season, episode)
);

-- One row per title: what to offer next. Moves to the next episode when one ends.
CREATE TABLE continue_watching (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id INTEGER NOT NULL,
  season INTEGER NOT NULL DEFAULT -1,
  episode INTEGER NOT NULL DEFAULT -1,
  title TEXT NOT NULL,
  episode_title TEXT,
  year INTEGER,
  poster_path TEXT,
  backdrop_path TEXT,
  position REAL NOT NULL,
  duration REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, media_type, tmdb_id)
);
CREATE INDEX continue_recent ON continue_watching(user_id, updated_at DESC);

-- One row per title or episode per day it was watched.
CREATE TABLE history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id INTEGER NOT NULL,
  season INTEGER NOT NULL DEFAULT -1,
  episode INTEGER NOT NULL DEFAULT -1,
  watched_on TEXT NOT NULL,
  title TEXT NOT NULL,
  episode_title TEXT,
  year INTEGER,
  poster_path TEXT,
  backdrop_path TEXT,
  position REAL NOT NULL,
  duration REAL NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  watched_at INTEGER NOT NULL,
  UNIQUE (user_id, media_type, tmdb_id, season, episode, watched_on)
);
CREATE INDEX history_recent ON history(user_id, watched_at DESC);

CREATE TABLE providers (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 100,
  config TEXT NOT NULL DEFAULT '{}',
  credentials_enc TEXT,
  health_state TEXT NOT NULL DEFAULT 'unknown',
  health_message TEXT,
  health_latency_ms INTEGER,
  health_checked_at INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

-- Public-domain films play without any account, so this provider is there from the start.
INSERT INTO providers (id, user_id, kind, name, priority, created_at)
VALUES ('internet-archive', 'owner', 'internet-archive', 'Internet Archive', 200, unixepoch() * 1000);
