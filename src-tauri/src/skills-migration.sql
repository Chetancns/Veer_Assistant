CREATE TABLE skill_notes (
  id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE skill_reminders (
  id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL,
  due_at TEXT NOT NULL,
  notified_at TEXT
);
CREATE INDEX skill_reminders_due ON skill_reminders(notified_at, due_at);
