-- Everyone who watches gets a row in `users`, so their lists, positions, history and
-- preferences are kept apart by the same keys as before. `account_id` says whose keys,
-- add-ons and password they share. The row that was here first has none: it is the main
-- profile, and everything watched so far stays with it.
ALTER TABLE users ADD COLUMN account_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE users ADD COLUMN color TEXT NOT NULL DEFAULT 'slate';
CREATE INDEX users_account ON users(account_id);

-- Who is watching on this device. NULL until somebody was chosen.
ALTER TABLE sessions ADD COLUMN profile_id TEXT REFERENCES users(id) ON DELETE SET NULL;
