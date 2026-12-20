import { describe, expect, it, vi } from 'vitest'
import { MemoryQueue } from '../src/memory-queue'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe('background memory queue', () => {
  it('returns immediately and processes multiple checks in order', async () => {
    const first = deferred()
    const counts: number[] = []
    const events: string[] = []
    const queue = new MemoryQueue((count) => counts.push(count), (error) => { throw error })
    expect(queue.enqueue(async () => { events.push('first'); await first.promise; events.push('first done') })).toBeUndefined()
    queue.enqueue(async () => { events.push('second') })
    expect(counts).toEqual([1, 2])
    await vi.waitFor(() => expect(events).toEqual(['first']))
    first.resolve()
    await vi.waitFor(() => expect(events).toEqual(['first', 'first done', 'second']))
    await vi.waitFor(() => expect(counts.at(-1)).toBe(0))
  })

  it('reports a failed check and still processes the next one', async () => {
    const errors: unknown[] = []
    const events: string[] = []
    const queue = new MemoryQueue(() => {}, (error) => errors.push(error))
    const failure = new Error('Memory server unavailable')
    queue.enqueue(async () => { throw failure })
    queue.enqueue(async () => { events.push('next') })
    await vi.waitFor(() => expect(events).toEqual(['next']))
    expect(errors).toEqual([failure])
  })

  it('aborts running checks and skips queued checks on disposal', async () => {
    const started = deferred()
    const finished = deferred()
    const next = vi.fn()
    const onError = vi.fn()
    const onChange = vi.fn()
    const queue = new MemoryQueue(onChange, onError)
    queue.enqueue(async (signal) => {
      started.resolve()
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      expect(signal.aborted).toBe(true)
      finished.resolve()
    })
    queue.enqueue(next)
    await started.promise
    queue.dispose()
    await finished.promise
    await vi.waitFor(() => expect(next).not.toHaveBeenCalled())
    expect(onError).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(() => queue.enqueue(next)).toThrow('closed')
  })
})
