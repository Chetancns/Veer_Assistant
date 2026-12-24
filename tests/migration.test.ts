import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

describe('local database schema', () => {
  it('deletes conversation messages while preserving independently saved memories', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(readFileSync('src-tauri/src/migration.sql', 'utf8'))
      db.prepare('INSERT INTO conversations VALUES (?, ?, ?)').run('c1', 'Chat', 'now')
      db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?)').run('m1', 'c1', 'user', 'I enjoy gardening', 'now')
      db.prepare('INSERT INTO memories VALUES (?, ?, ?, ?, ?, ?)').run('f1', 'Enjoys gardening', 'enjoys gardening', 'saved', 'Conversation', 'now')
      db.prepare('DELETE FROM conversations WHERE id = ?').run('c1')
      expect(db.prepare('SELECT * FROM messages').all()).toHaveLength(0)
      expect(db.prepare('SELECT * FROM memories').all()).toHaveLength(1)
      expect(() => db.prepare('INSERT INTO memories VALUES (?, ?, ?, ?, ?, ?)').run('f2', 'Enjoys gardening', 'enjoys gardening', 'saved', 'Conversation', 'now')).toThrow()
    } finally { db.close() }
  })

  it('upgrades an existing database with independent local skill storage', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(readFileSync('src-tauri/src/migration.sql', 'utf8'))
      db.prepare('INSERT INTO conversations VALUES (?, ?, ?)').run('c1', 'Chat', 'now')
      db.exec(readFileSync('src-tauri/src/skills-migration.sql', 'utf8'))
      db.prepare('INSERT INTO skill_notes VALUES (?, ?, ?)').run('n1', 'Buy milk', 'now')
      db.prepare('INSERT INTO skill_reminders VALUES (?, ?, ?, NULL)').run('r1', 'Stretch', '2030-01-01T00:00:00.000Z')
      expect(db.prepare('SELECT * FROM conversations').all()).toHaveLength(1)
      expect(db.prepare('SELECT * FROM skill_notes').all()).toHaveLength(1)
      expect(db.prepare('SELECT * FROM skill_reminders').all()).toHaveLength(1)
    } finally { db.close() }
  })
})
