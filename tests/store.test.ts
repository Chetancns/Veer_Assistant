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
