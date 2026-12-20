CREATE TABLE conversations (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX messages_conversation ON messages(conversation_id);
CREATE TRIGGER delete_conversation_messages AFTER DELETE ON conversations
BEGIN
  DELETE FROM messages WHERE conversation_id = OLD.id;
END;
CREATE TABLE memories (
  id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL,
  normalized TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('saved', 'pending')),
  source_title TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
