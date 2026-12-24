type MemoryJob = (signal: AbortSignal, beginCommit: () => boolean) => Promise<void>

export class MemoryQueue {
  private readonly jobs: MemoryJob[] = []
  private current: { controller: AbortController; retry: boolean; committing: boolean } | undefined
  private paused = false
  private disposed = false
  private running = false
  private readonly onChange: (count: number) => void
  private readonly onError: (error: unknown) => void

  constructor(onChange: (count: number) => void, onError: (error: unknown) => void) {
    this.onChange = onChange
    this.onError = onError
  }

  enqueue(job: MemoryJob): void {
    if (this.disposed) throw new Error('Memory queue is closed.')
    this.jobs.push(job)
    this.onChange(this.jobs.length + (this.current ? 1 : 0))
    this.schedule()
  }

  pause(): void {
    this.paused = true
    if (this.current && !this.current.committing) {
      this.current.retry = true
      this.current.controller.abort()
    }
  }

  resume(): void {
    if (this.disposed) return
    this.paused = false
    this.schedule()
  }

  dispose(): void {
    this.disposed = true
    this.jobs.length = 0
    this.current?.controller.abort()
  }

  private schedule(): void {
    if (this.running || this.paused || this.disposed || !this.jobs.length) return
    this.running = true
    void Promise.resolve().then(() => this.drain())
  }

  private async drain(): Promise<void> {
    try {
      while (!this.paused && !this.disposed && this.jobs.length) {
        const job = this.jobs.shift()!
        const current = { controller: new AbortController(), retry: false, committing: false }
        this.current = current
        try {
          await job(current.controller.signal, () => {
            if (current.controller.signal.aborted) return false
            current.committing = true
            return true
          })
        } catch (error) {
          if (!current.controller.signal.aborted) this.onError(error)
        } finally {
          this.current = undefined
          if (!this.disposed && current.retry) this.jobs.unshift(job)
          else if (!this.disposed) this.onChange(this.jobs.length)
        }
      }
    } finally {
      this.running = false
      this.schedule()
    }
  }
}
