import Database from '@tauri-apps/plugin-sql'
import { memoryDecision, normalizeMemory } from './memory'
import type { Candidate } from './memory'

export type Conversation = { id: string; title: string; updated_at: string }
export type Message = { id: string; conversation_id: string; role: 'user' | 'assistant'; content: string; created_at: string }
export type Memory = { id: string; text: string; status: 'saved' | 'pending'; source_title: string; created_at: string }

let openStore: Promise<Store> | undefined

export class Store {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  static async open(): Promise<Store> {
    openStore ??= Database.load('sqlite:assistant.db')
      .then((database) => new Store(database))
      .catch((error: unknown) => { openStore = undefined; throw error })
    return openStore
  }

  async conversations(): Promise<Conversation[]> {
    return this.db.select('SELECT id, title, updated_at FROM conversations ORDER BY updated_at DESC')
  }

  async createConversation(): Promise<Conversation> {
    const conversation = { id: crypto.randomUUID(), title: 'New conversation', updated_at: new Date().toISOString() }
    await this.db.execute('INSERT INTO conversations (id, title, updated_at) VALUES ($1, $2, $3)', [conversation.id, conversation.title, conversation.updated_at])
    return conversation
  }

  async deleteConversation(id: string): Promise<void> {
    await this.db.execute('DELETE FROM conversations WHERE id = $1', [id])
  }

  async messages(conversationId: string): Promise<Message[]> {
    return this.db.select('SELECT id, conversation_id, role, content, created_at FROM messages WHERE conversation_id = $1 ORDER BY rowid', [conversationId])
  }

  async addMessage(conversationId: string, role: Message['role'], content: string): Promise<Message> {
    const message = { id: crypto.randomUUID(), conversation_id: conversationId, role, content, created_at: new Date().toISOString() }
    await this.db.execute('INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES ($1, $2, $3, $4, $5)', [message.id, conversationId, role, content, message.created_at])
    await this.db.execute(
      "UPDATE conversations SET updated_at = $1, title = CASE WHEN title = 'New conversation' AND $2 = 'user' THEN $3 ELSE title END WHERE id = $4",
      [message.created_at, role, content.trim().slice(0, 60), conversationId],
    )
    return message
  }

  async memories(): Promise<Memory[]> {
    return this.db.select('SELECT id, text, status, source_title, created_at FROM memories ORDER BY created_at DESC')
  }

  async addMemory(text: string, status: Memory['status'], sourceTitle: string): Promise<void> {
    await this.db.execute(
      'INSERT INTO memories (id, text, normalized, status, source_title, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT(normalized) DO NOTHING',
      [crypto.randomUUID(), text.trim(), normalizeMemory(text), status, sourceTitle, new Date().toISOString()],
    )
  }

  async addMemoryCandidates(candidates: Candidate[], source: string, sourceTitle: string): Promise<void> {
    for (const candidate of candidates) {
      const decision = memoryDecision(candidate, source)
      if (decision !== 'omit') await this.addMemory(candidate.text, decision === 'save' ? 'saved' : 'pending', sourceTitle)
    }
  }

  async updateMemory(id: string, text: string, status: Memory['status']): Promise<void> {
    await this.db.execute('UPDATE memories SET text = $1, normalized = $2, status = $3 WHERE id = $4', [text.trim(), normalizeMemory(text), status, id])
  }

  async deleteMemory(id: string): Promise<void> {
    await this.db.execute('DELETE FROM memories WHERE id = $1', [id])
  }

  async setting(key: string): Promise<string | undefined> {
    const rows = await this.db.select<{ value: string }[]>('SELECT value FROM settings WHERE key = $1', [key])
    return rows[0]?.value
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.db.execute('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value])
  }
}
