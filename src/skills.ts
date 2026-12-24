export type SkillCommand =
  | { kind: 'add-note'; text: string }
  | { kind: 'list-notes' }
  | { kind: 'reminder'; text: string; seconds: number }
  | { kind: 'invalid'; message: string }

const duration = '(\\d+)\\s+(seconds?|minutes?|hours?|days?)'
const reminderPattern = new RegExp(`^remind me in ${duration} to\\s+(.+)$`, 'i')
const timerPattern = new RegExp(`^(?:set|start) (?:a )?timer for ${duration}[.!]?$`, 'i')

function secondsFor(amount: string, unit: string): number | undefined {
  const multipliers: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400 }
  const seconds = Number(amount) * multipliers[unit.toLowerCase().replace(/s$/, '')]
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 365 * 86400 ? seconds : undefined
}

export function parseSkillCommand(input: string): SkillCommand | null {
  const text = input.trim()
  if (/^(?:show|list)(?: me)?(?: my)? notes[.!?]?$/i.test(text)) return { kind: 'list-notes' }
  const note = /^(?:make|create|add|take) (?:a )?note(?: that|:)\s*(.+)$/is.exec(text)
  if (note) return note[1].trim() ? { kind: 'add-note', text: note[1].trim() } : { kind: 'invalid', message: 'Tell me what the note should say.' }
  const reminder = reminderPattern.exec(text)
  if (reminder) {
    const seconds = secondsFor(reminder[1], reminder[2])
    if (!reminder[3].trim()) return { kind: 'invalid', message: 'Tell me what I should remind you to do.' }
    return seconds ? { kind: 'reminder', text: reminder[3].trim(), seconds } : { kind: 'invalid', message: 'Choose a duration from one second to 365 days.' }
  }
  const timer = timerPattern.exec(text)
  if (timer) {
    const seconds = secondsFor(timer[1], timer[2])
    return seconds ? { kind: 'reminder', text: 'Timer finished', seconds } : { kind: 'invalid', message: 'Choose a duration from one second to 365 days.' }
  }
  if (/^(?:(?:make|create|add|take) (?:a )?note|remind me in|(?:set|start) (?:a )?timer)\b/i.test(text)) {
    return { kind: 'invalid', message: 'Try “make a note: ...”, “remind me in 5 minutes to ...”, or “set a timer for 5 minutes”.' }
  }
  return null
}
