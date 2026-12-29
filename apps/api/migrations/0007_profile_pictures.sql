-- A small square JPEG for a profile, as base64. The browser cuts it to size before it is
-- sent. In a table of its own, so that listing profiles does not read the pictures.
CREATE TABLE profile_pictures (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
