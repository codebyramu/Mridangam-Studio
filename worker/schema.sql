-- Reference schema after all migrations. Apply migrations/ with Wrangler.
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  subscription TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  last_test_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reminder_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  reminders TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);
