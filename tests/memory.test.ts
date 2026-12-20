import { describe, expect, it } from 'vitest'
import { candidateSchema, groundMemoryText, memoryDecision, normalizeMemory, recentContext, selectContextMemories } from '../src/memory'
import evaluation from './fixtures/memory-evaluation.json'

describe('memory safeguards', () => {
  it('saves ordinary hobbies but asks before recognized sensitive facts', () => {
    expect(memoryDecision({ text: 'I enjoy gardening', category: 'hobby', sensitivity: 'non_sensitive' }, 'I enjoy gardening')).toBe('save')
    expect(memoryDecision({ text: 'I like cricket', category: 'hobby', sensitivity: 'non_sensitive' }, 'I like cricket')).toBe('save')
    expect(memoryDecision({ text: 'I like cricket', category: 'hobby', sensitivity: 'uncertain' }, 'I like cricket')).toBe('omit')
    expect(memoryDecision({ text: 'I have a medical condition', category: 'other', sensitivity: 'sensitive' }, 'I have a medical condition')).toBe('review')
    expect(memoryDecision({ text: 'I enjoy gardening', category: 'hobby', sensitivity: 'non_sensitive' }, 'I enjoy gardening and have a medical condition')).toBe('review')
  })

  it('omits secrets, uncertain facts, and unclassified facts', () => {
    expect(memoryDecision({ text: 'I like short passwords', category: 'preference', sensitivity: 'non_sensitive' }, 'I like short passwords')).toBe('omit')
    expect(memoryDecision({ text: 'My PIN is 1234', category: 'preference', sensitivity: 'non_sensitive' }, 'My PIN is 1234')).toBe('omit')
    expect(memoryDecision({ text: 'I like gardening', category: 'hobby', sensitivity: 'non_sensitive' }, 'My password is secret and I like gardening')).toBe('omit')
    expect(memoryDecision({ text: 'I like music', category: 'preference', sensitivity: 'uncertain' }, 'I like music')).toBe('omit')
    expect(memoryDecision({ text: 'I have a dog', category: 'other', sensitivity: 'non_sensitive' }, 'I have a dog')).toBe('omit')
  })

  it('omits unsupported, impersonal, and question-shaped model output', () => {
    expect(memoryDecision({ text: '2 plus 2 equals 4', category: 'hobby', sensitivity: 'non_sensitive' }, 'What is 2 plus 2?')).toBe('omit')
    expect(memoryDecision({ text: 'I enjoy hiking', category: 'hobby', sensitivity: 'non_sensitive' }, 'I enjoy gardening')).toBe('omit')
    expect(memoryDecision({ text: 'Do I like gardening?', category: 'hobby', sensitivity: 'non_sensitive' }, 'Do I like gardening?')).toBe('omit')
    expect(memoryDecision({ text: 'I like gardening', category: 'hobby', sensitivity: 'non_sensitive' }, 'Do I like gardening?')).toBe('omit')
  })

  it('accepts explicit programming preferences, including a narrow first-person typo', () => {
    const text = 'I like to code in .NET and Node.js'
    const typo = 'l like to code in .net and Node Js'
    expect(memoryDecision({ text, category: 'preference', sensitivity: 'non_sensitive' }, text)).toBe('save')
    expect(memoryDecision({ text: typo, category: 'preference', sensitivity: 'non_sensitive' }, `and ${typo}`)).toBe('save')
    expect(memoryDecision({ text: typo, category: 'preference', sensitivity: 'non_sensitive' }, 'I like to code in .net and Node Js')).toBe('omit')
    expect(memoryDecision({ text: 'l like my password', category: 'preference', sensitivity: 'non_sensitive' }, 'l like my password')).toBe('omit')
    expect(memoryDecision({ text: typo, category: 'preference', sensitivity: 'uncertain' }, typo)).toBe('omit')
    expect(memoryDecision({ text: typo, category: 'preference', sensitivity: 'non_sensitive' }, `${typo}?`)).toBe('omit')
    expect(memoryDecision({ text: 'L like music', category: 'preference', sensitivity: 'non_sensitive' }, 'L like music')).toBe('omit')
  })

  it('grounds dotted technology names without accepting other rewrites or ambiguous matches', () => {
    const candidate = 'l like Node.js'
    expect(groundMemoryText(candidate, 'and l like Node Js')).toBe('l like Node Js')
    expect(groundMemoryText(candidate, 'l like Node Js and l like Node Js')).toBe(candidate)
    expect(groundMemoryText(candidate, 'l love Node Js')).toBe(candidate)
    expect(groundMemoryText(candidate, 'l like Node JsX')).toBe(candidate)
    expect(groundMemoryText(candidate, `l like Node${' '.repeat(240)}Js`)).toBe(candidate)
  })

  it('rejects malformed or oversized model output', () => {
    expect(candidateSchema.safeParse({ facts: [{ text: '', category: 'hobby', sensitivity: 'non_sensitive' }] }).success).toBe(false)
    expect(candidateSchema.safeParse({ facts: [{ text: 'a', category: 'hobby', sensitivity: 'unknown' }] }).success).toBe(false)
    expect(candidateSchema.safeParse({ facts: Array(6).fill({ text: 'a', category: 'hobby', sensitivity: 'non_sensitive' }) }).success).toBe(false)
  })

  it('normalizes duplicates and prefers relevant context within a limit', () => {
    expect(normalizeMemory('  Likes   Jazz ')).toBe(normalizeMemory('likes jazz'))
    const memories = [{ text: 'Likes gardening' }, { text: 'Likes jazz music' }, { text: 'Enjoys hiking' }]
    expect(selectContextMemories(memories, 'Recommend some jazz', 1)).toEqual([{ text: 'Likes jazz music' }])
    expect(selectContextMemories(memories, 'Hello', 2)).toEqual([])
  })

  it.each(evaluation.cases)('selects only available lexical memories for $id', (item) => {
    const saved = evaluation.memories.filter((memory) => memory.status === 'saved' && (!item.available || item.available.includes(memory.id)))
    expect(selectContextMemories(saved, item.query).map((memory) => memory.id).sort()).toEqual([...item.lexical].sort())
  })

  it('handles explicit broad recall while limiting and not exposing names for unrelated questions', () => {
    const memories = [{ text: 'My name is Morgan' }, ...Array.from({ length: 10 }, (_, index) => ({ text: `I like hobby ${index}` }))]
    expect(selectContextMemories(memories, 'What do you know about me?')).toHaveLength(8)
    expect(selectContextMemories(memories, 'List my saved memories', 2)).toEqual(memories.slice(0, 2))
    expect(selectContextMemories(memories, 'What is my name?')).toEqual([memories[0]])
    expect(selectContextMemories(memories, 'What is your name?')).toEqual([])
    expect(selectContextMemories(memories, 'What is the name of the city?')).toEqual([])
    expect(selectContextMemories(memories, 'What do you remember about my hiking?')).toEqual([])
    expect(selectContextMemories(memories, 'What do you remember about me?', 0)).toEqual([])
  })

  it('keeps the newest messages within the context budget', () => {
    const messages = [{ content: 'first' }, { content: 'second' }, { content: 'latest' }]
    expect(recentContext(messages, 10)).toEqual([{ content: 'seco' }, { content: 'latest' }])
  })
})
