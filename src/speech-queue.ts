import { SpeechSegmenter } from './speech-segmenter'

export class SpeechQueue<Audio> {
  private readonly segmenter = new SpeechSegmenter()
  private readonly pending: string[] = []
  private readonly prepared: Audio[] = []
  private pendingLength = 0
  private preparing = false
  private playing = false
  private finished = false
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly prepare: (text: string) => Promise<Audio>
  private readonly play: (audio: Audio) => Promise<void>
  private readonly onIdle: () => void
  private readonly onError: (error: unknown) => void

  constructor(
    prepare: (text: string) => Promise<Audio>,
    play: (audio: Audio) => Promise<void>,
    onIdle: () => void,
    onError: (error: unknown) => void,
  ) {
    this.prepare = prepare
    this.play = play
    this.onIdle = onIdle
    this.onError = onError
  }

  push(delta: string): void {
    if (this.stopped || this.finished) return
    this.enqueue(this.segmenter.push(delta))
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.enqueue(this.segmenter.flushReady()), 400)
  }

  finish(): void {
    if (this.stopped || this.finished) return
    this.finished = true
    if (this.timer) clearTimeout(this.timer)
    this.enqueue(this.segmenter.push('', true))
    this.pump()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.pending.length = 0
    this.prepared.length = 0
    this.pendingLength = 0
  }

  private enqueue(chunks: string[]): void {
    if (this.stopped) return
    for (const chunk of chunks) {
      this.pendingLength += chunk.length
      if (chunk.length > 2000 || this.pendingLength > 12000) {
        this.fail(new Error('Speech stopped because the playback queue became too long.'))
        return
      }
      this.pending.push(chunk)
    }
    this.pump()
  }

  private pump(): void {
    if (this.stopped) return
    if (!this.playing && this.prepared.length) {
      const audio = this.prepared.shift()!
      this.playing = true
      void (async () => { if (!this.stopped) await this.play(audio) })().catch((error: unknown) => this.fail(error)).finally(() => {
        this.playing = false
        this.pump()
      })
    }
    if (!this.preparing && this.pending.length && this.prepared.length < 1) {
      const text = this.pending.shift()!
      this.pendingLength -= text.length
      this.preparing = true
      void (async () => {
        if (this.stopped) return
        const audio = await this.prepare(text)
        if (!this.stopped) this.prepared.push(audio)
      })().catch((error: unknown) => this.fail(error)).finally(() => {
        this.preparing = false
        this.pump()
      })
    }
    if (this.finished && !this.preparing && !this.playing && !this.pending.length && !this.prepared.length) {
      this.stopped = true
      this.onIdle()
    }
  }

  private fail(error: unknown): void {
    if (this.stopped) return
    this.stop()
    this.onError(error)
  }
}
