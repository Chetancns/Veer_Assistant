import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import Database from '@tauri-apps/plugin-sql'
import { describe, expect, it, vi } from 'vitest'
import { Store } from '../src/database'

function openTestStore(path: string) {
  const sqlite = new DatabaseSync(path)
  const adapter = new Database('sqlite:test.db')
  const bind = (values: unknown[]) => Object.fromEntries(values.map((value, index) => {
    if (typeof value === 'string' || typeof value === 'number' || value === null) return [`$${index + 1}`, value]
    throw new Error('Unsupported test parameter')
  }))
  vi.spyOn(adapter, 'execute').mockImplementation(async (query, values = []) => {
    const result = sqlite.prepare(query).run(bind(values))
    return { rowsAffected: Number(result.changes) }
  })
  vi.spyOn(adapter, 'select').mockImplementation(async <T>(query: string, values: unknown[] = []) => sqlite.prepare(query).all(bind(values)) as T)
  return { store: new Store(adapter), sqlite }
}

describe('persistent local store', () => {
  it('persists notes and claims each due reminder only once', async () => {
    const db = openTestStore(':memory:')
    try {
      db.sqlite.exec(readFileSync('src-tauri/src/migration.sql', 'utf8'))
      db.sqlite.exec(readFileSync('src-tauri/src/skills-migration.sql', 'utf8'))
      await db.store.addNote('Buy milk')
      await db.store.addReminder('Stretch', '2030-01-01T00:00:00.000Z')
      expect((await db.store.notes()).map((note) => note.text)).toEqual(['Buy milk'])
      const [reminder] = await db.store.reminders()
      expect(await db.store.claimReminder(reminder.id, '2029-01-01T00:00:00.000Z')).toBe(false)
      expect(await db.store.claimReminder(reminder.id, '2030-01-01T00:00:00.000Z')).toBe(true)
      expect(await db.store.claimReminder(reminder.id, '2030-01-02T00:00:00.000Z')).toBe(false)
      await db.store.releaseReminder(reminder.id, '2030-01-01T00:00:00.000Z')
      expect(await db.store.claimReminder(reminder.id, '2030-01-02T00:00:00.000Z')).toBe(true)
      await db.store.deleteReminder(reminder.id)
      expect(await db.store.reminders()).toEqual([])
      const [note] = await db.store.notes()
      await db.store.deleteNote(note.id)
      expect(await db.store.notes()).toEqual([])
    } finally { db.sqlite.close() }
  })

  it('reopens history and memories and keeps memory deletion separate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assistant-test-'))
    const path = join(dir, 'assistant.db')
    let db: ReturnType<typeof openTestStore> | undefined
    try {
      db = openTestStore(path)
      db.sqlite.exec(readFileSync('src-tauri/src/migration.sql', 'utf8'))
      const conversation = await db.store.createConversation()
      await db.store.addMessage(conversation.id, 'user', 'I enjoy gardening.')
      await db.store.addMessage(conversation.id, 'assistant', 'That sounds enjoyable.')
      await db.store.addMemory('I enjoy gardening.', 'saved', 'Conversation')
      await db.store.addMemory('I enjoy gardening.', 'saved', 'Conversation')
      await db.store.addMemory('I have a medical condition.', 'pending', 'Conversation')
      await db.store.setSetting('automatic_memory', 'false')
      db.sqlite.close()
      db = undefined
      db = openTestStore(path)
      expect(await db.store.messages(conversation.id)).toHaveLength(2)
      expect(await db.store.setting('automatic_memory')).toBe('false')
      const memories = await db.store.memories()
      expect(memories).toHaveLength(2)
      const pending = memories.find((memory) => memory.status === 'pending')
      expect(pending).toBeDefined()
      if (!pending) throw new Error('Pending memory missing')
      await db.store.updateMemory(pending.id, 'I have a condition.', 'saved')
      expect((await db.store.memories()).find((memory) => memory.id === pending.id)?.text).toBe('I have a condition.')
      await db.store.deleteConversation(conversation.id)
      expect(await db.store.messages(conversation.id)).toHaveLength(0)
      expect(await db.store.memories()).toHaveLength(2)
      await db.store.deleteMemory(pending.id)
      expect(await db.store.memories()).toHaveLength(1)
    } finally {
      db?.sqlite.close()
      rmSync(path, { force: true })
      rmdirSync(dir)
    }
  })
})
