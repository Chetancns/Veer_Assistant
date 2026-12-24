export class SpeechEndpoint {
  private heard = false
  private speechSamples = 0
  private silenceSamples = 0

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate
  }

  private readonly sampleRate: number

  push(samples: Float32Array): boolean {
    let energy = 0
    for (const sample of samples) energy += sample * sample
    const speaking = samples.length > 0 && Math.sqrt(energy / samples.length) >= 0.015
    if (speaking) {
      this.speechSamples += samples.length
      this.silenceSamples = 0
      if (this.speechSamples >= this.sampleRate * 0.15) this.heard = true
    } else {
      if (!this.heard) this.speechSamples = 0
      else this.silenceSamples += samples.length
    }
    return this.heard && this.silenceSamples >= this.sampleRate * 1.2
  }
}
