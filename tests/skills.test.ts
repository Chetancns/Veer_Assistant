import { describe, expect, it } from 'vitest'
import { parseSkillCommand } from '../src/skills'

describe('local skill commands', () => {
  it('recognizes explicit note, reminder, and timer requests', () => {
    expect(parseSkillCommand('make a note: buy milk')).toEqual({ kind: 'add-note', text: 'buy milk' })
    expect(parseSkillCommand('show my notes')).toEqual({ kind: 'list-notes' })
    expect(parseSkillCommand('remind me in 5 minutes to stretch')).toEqual({ kind: 'reminder', seconds: 300, text: 'stretch' })
    expect(parseSkillCommand('set a timer for 2 hours')).toEqual({ kind: 'reminder', seconds: 7200, text: 'Timer finished' })
  })

  it('rejects invalid and ambiguous durations without executing an action', () => {
    expect(parseSkillCommand('set a timer for 0 seconds')).toMatchObject({ kind: 'invalid' })
    expect(parseSkillCommand('set a timer for 366 days')).toMatchObject({ kind: 'invalid' })
    expect(parseSkillCommand('set a timer for five minutes')).toMatchObject({ kind: 'invalid' })
    expect(parseSkillCommand('remind me in 5 minutes to   ')).toMatchObject({ kind: 'invalid' })
  })

  it('does not execute negated or indirect instructions', () => {
    expect(parseSkillCommand('do not set a timer for 5 minutes')).toBeNull()
    expect(parseSkillCommand('explain how to make a note: buy milk')).toBeNull()
  })
})
