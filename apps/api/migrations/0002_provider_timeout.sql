-- Lets the owner give one slow provider more time, or cut it short. NULL means the default.
ALTER TABLE providers ADD COLUMN timeout_ms INTEGER;
