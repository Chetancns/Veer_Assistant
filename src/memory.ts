
import { z } from 'zod'

export const candidateSchema = z.object({
  facts: z.array(
    z.object({
      text: z.string().trim().min(1).max(240),
      category: z.enum([
        'preference',
        'hobby',
        'interest',
        'project',
        'skill',
        'goal',
        'environment',
        'other',
      ]),
      sensitivity: z.enum([
        'non_sensitive',
        'sensitive',
        'uncertain',
      ]),
    })
  ).max(5),
})

export type Candidate =
  z.infer<typeof candidateSchema>['facts'][number]

export type MemoryDecision = 'save' | 'review' | 'omit'

const secretPattern =
  /\b(passwords?|passcodes?|pins?|secrets?|credentials?|api[\s_-]?keys?|access[\s_-]?tokens?|private[\s_-]?keys?|cvv|social security|ssn|otp|one.time.codes?)\b/i

const sensitivePattern =
  /\b(health|medical|diagnos\w*|disease|medication|religio\w*|politic\w*|sexual\w*|ethnic\w*|race|biometric\w*|financial|bank|income|salary|address|phone|email|birth|age|passport|relationship|employment|employer|immigration|legal|union)\b/i

const autoSaveCategories = new Set([
  'preference',
  'hobby',
  'interest',
  'project',
  'skill',
  'goal',
  'environment',
])

export function normalizeMemory(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase()
}

/**
 * Only accept a candidate when its wording is grounded
 * in the original user message.
 *
 * We deliberately reject paraphrases here.
 */
export function groundMemoryText(
  text: string,
  source: string
): string | null {
  const candidate = text.trim()
  if (!candidate || !source.trim()) return null
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = escaped.replace(/Node\\\.js/gi, 'Node(?:\\.|\\s+)js').replace(/\s+/g, '\\s+')
  const matches = [...source.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${pattern}(?![\\p{L}\\p{N}_])`, 'giu'))]
  if (matches.length !== 1 || matches[0][0].length > 240) return null
  return matches[0][0]
}

export function memoryDecision(
  candidate: Candidate,
  source = ''
): MemoryDecision {
  const text = candidate.text.trim()

  // Never save facts that cannot be traced to the user message.
  if (!groundMemoryText(text, source)) {
    return 'omit'
  }

  // Never intentionally store credentials or secrets.
  if (secretPattern.test(text) || secretPattern.test(source)) {
    return 'omit'
  }

  if (/\?\s*$/.test(source) || /\?/.test(text) || !/^(?:(?:and|but)\s+)?(?:I\b|[Mm]y\b|l\s+(?=like\b))/.test(text)) {
    return 'omit'
  }

  // Uncertain classifications should not be auto-saved.
  if (candidate.sensitivity === 'uncertain') {
    return 'omit'
  }

  // Potentially sensitive information requires user approval.
  if (
    candidate.sensitivity === 'sensitive' ||
    sensitivePattern.test(text) ||
    sensitivePattern.test(source)
  ) {
    return 'review'
  }

  // Only explicitly permitted categories can be auto-saved.
  if (!autoSaveCategories.has(candidate.category)) {
    return 'omit'
  }

  return 'save'
}

export function recentContext<T extends { content: string }>(messages: T[], maxChars = 7000): T[] {
  const result: T[] = []
  let remaining = maxChars
  for (const message of messages.slice(-12).reverse()) {
    if (remaining <= 0) break
    const content = message.content.slice(0, remaining)
    result.unshift({ ...message, content })
    remaining -= content.length
  }
  return result
}

const commonWords = new Set([
  'about', 'and', 'any', 'are', 'can', 'could', 'did', 'does', 'enjoy', 'enjoyed', 'enjoys', 'explain',
  'for', 'had', 'has', 'have', 'help', 'how', 'just', 'know', 'like', 'liked', 'likes', 'love', 'loved', 'loves',
  'please', 'prefer', 'preferred', 'prefers', 'recommend', 'remember', 'said', 'say', 'should', 'some',
  'suggest', 'tell', 'that', 'the', 'these', 'this', 'those', 'told', 'was', 'were', 'what', 'when',
  'where', 'which', 'who', 'why', 'with', 'would', 'you', 'your',
])

function isBroadRecall(query: string): boolean {
  const text = query.toLocaleLowerCase().trim().replace(/\s+/g, ' ')
  return /^(?:(?:what|which) (?:do you (?:know|remember)|have i (?:told|shared with) you) about (?:me|myself)|what have i (?:told|shared with) you|tell me what you (?:know|remember) about (?:me|myself)|(?:show|list)(?: me)? (?:my|the) (?:saved )?memories|what are my (?:saved )?memories)[?.!]*$/u.test(text)
}

export function selectContextMemories<T extends { text: string }>(memories: T[], query: string, limit = 8): T[] {
  if (isBroadRecall(query)) return memories.slice(0, Math.max(0, limit))
  const personalName = /\b(?:my|mine)\b/i.test(query)
  const words = new Set((query.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .filter((word) => !commonWords.has(word) && (word !== 'name' || personalName)))
  return memories
    .map((memory, index) => ({
      memory,
      index,
      score: new Set((memory.text.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
        .filter((word) => words.has(word))).size,
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map(({ memory }) => memory)
}
