export class MemoryQueue {
  private tail: Promise<void> = Promise.resolve()
  private readonly controllers = new Set<AbortController>()
  private disposed = false
  private readonly onChange: (count: number) => void
  private readonly onError: (error: unknown) => void

  constructor(
    onChange: (count: number) => void,
    onError: (error: unknown) => void,
  ) {
    this.onChange = onChange
    this.onError = onError
  }

  enqueue(job: (signal: AbortSignal) => Promise<void>): void {
    if (this.disposed) throw new Error('Memory queue is closed.')
    const controller = new AbortController()
    this.controllers.add(controller)
    this.onChange(this.controllers.size)
    this.tail = this.tail.then(async () => {
      try {
        if (!controller.signal.aborted) await job(controller.signal)
      } catch (error) {
        if (!controller.signal.aborted) this.onError(error)
      } finally {
        this.controllers.delete(controller)
        if (!this.disposed) this.onChange(this.controllers.size)
      }
    })
  }

  dispose(): void {
    this.disposed = true
    for (const controller of this.controllers) controller.abort()
  }
}
