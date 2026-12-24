import { describe, expect, it, vi } from 'vitest'
import { SpeechQueue } from '../src/speech-queue'
import { SpeechSegmenter } from '../src/speech-segmenter'

describe('streaming speech', () => {
  it('starts the first sentence before the response finishes and plays later chunks in order', async () => {
    let finishFirst!: () => void
    const first = new Promise<void>((resolve) => { finishFirst = resolve })
    const prepare = vi.fn(async (text: string) => text)
    const play = vi.fn().mockReturnValueOnce(first).mockResolvedValue(undefined)
    const idle = vi.fn()
    const queue = new SpeechQueue(prepare, play, idle, vi.fn())
    queue.push('Hello there. ')
    await vi.waitFor(() => expect(play).toHaveBeenCalledWith('Hello there.'))
    queue.push('Here is another sentence. ')
    queue.finish()
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith('Here is another sentence.'))
    expect(play).toHaveBeenCalledTimes(1)
    finishFirst()
    await vi.waitFor(() => expect(idle).toHaveBeenCalledOnce())
    expect(play.mock.calls.map(([text]) => text)).toEqual(['Hello there.', 'Here is another sentence.'])
  })

  it('omits code even when a fence is split across deltas and speaks the final fragment', () => {
    const segmenter = new SpeechSegmenter()
    expect(segmenter.push('Before. `')).toEqual(['Before.'])
    expect(segmenter.push('``js\nsecret code\n``')).toEqual([])
    expect(segmenter.push('` After `inline code` and [link](https://example.com).', true))
      .toEqual(['After and link.'])
  })

  it('clears queued speech when stopped', async () => {
    let finishFirst!: () => void
    const play = vi.fn().mockReturnValue(new Promise<void>((resolve) => { finishFirst = resolve }))
    const queue = new SpeechQueue(async (text) => text, play, vi.fn(), vi.fn())
    queue.push('First sentence. Second sentence. ')
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
    queue.stop()
    finishFirst()
    await Promise.resolve()
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('flushes a complete sentence after a pause but not an unfinished word', async () => {
    vi.useFakeTimers()
    try {
      const play = vi.fn().mockResolvedValue(undefined)
      const queue = new SpeechQueue(async (text) => text, play, vi.fn(), vi.fn())
      queue.push('One sentence.')
      await vi.advanceTimersByTimeAsync(400)
      expect(play).toHaveBeenCalledWith('One sentence.')
      queue.push(' An unfinished wor')
      await vi.advanceTimersByTimeAsync(400)
      expect(play).toHaveBeenCalledTimes(1)
      queue.push('d.')
      queue.finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(play).toHaveBeenLastCalledWith('An unfinished word.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports playback failures without attempting later chunks', async () => {
    const error = vi.fn()
    const play = vi.fn().mockRejectedValue(new Error('Piper failed'))
    const queue = new SpeechQueue(async (text) => text, play, vi.fn(), error)
    queue.push('First sentence. Second sentence. ')
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce())
    expect(play).toHaveBeenCalledTimes(1)
  })
})
