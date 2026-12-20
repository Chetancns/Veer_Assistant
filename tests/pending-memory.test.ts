import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import Database from '@tauri-apps/plugin-sql'
import { describe, expect, it, vi } from 'vitest'
import { Store } from '../src/database'

describe('memory extraction with pending review', () => {
  it('saves later preferences while retaining the pending memory', async () => {
    const sqlite = new DatabaseSync(':memory:')
    try {
      sqlite.exec(readFileSync('src-tauri/src/migration.sql', 'utf8'))
      const adapter = new Database('sqlite:test.db')
      vi.spyOn(adapter, 'execute').mockImplementation(async (query, values = []) => {
        const bindings = Object.fromEntries(values.map((value, index) => {
          if (typeof value === 'string' || typeof value === 'number' || value === null) return [`$${index + 1}`, value]
          throw new Error('Unsupported test parameter')
        }))
        const result = sqlite.prepare(query).run(bindings)
        return { rowsAffected: Number(result.changes) }
      })
      vi.spyOn(adapter, 'select').mockImplementation(async <T>(query: string) => sqlite.prepare(query).all() as T)
      const store = new Store(adapter)

      const name = 'My name is Sam'
      await store.addMemoryCandidates([{ text: name, category: 'other', sensitivity: 'sensitive' }], name, 'Test')
      const coding = 'I like to code in .NET and Node.js'
      await store.addMemoryCandidates([{ text: coding, category: 'preference', sensitivity: 'non_sensitive' }], coding, 'Test')
      const cricket = 'I like cricket'
      await store.addMemoryCandidates([{ text: cricket, category: 'hobby', sensitivity: 'non_sensitive' }], cricket, 'Test')
      await store.addMemoryCandidates([{ text: name, category: 'preference', sensitivity: 'non_sensitive' }], name, 'Test')

      const memories = await store.memories()
      expect(memories).toHaveLength(3)
      expect(memories).toEqual(expect.arrayContaining([
        expect.objectContaining({ text: name, status: 'pending' }),
        expect.objectContaining({ text: coding, status: 'saved' }),
        expect.objectContaining({ text: cricket, status: 'saved' }),
      ]))
      const removed = memories.find((item) => item.text === cricket)
      if (!removed) throw new Error('Saved memory missing')
      await store.deleteMemory(removed.id)
      expect(await store.memories()).not.toContainEqual(expect.objectContaining({ text: cricket }))
    } finally {
      sqlite.close()
    }
  })
})
