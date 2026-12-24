import { describe, expect, it } from 'vitest'
import { SpeechEndpoint } from '../src/speech-endpoint'

describe('speech endpoint detection', () => {
  it('ends only after speech followed by enough silence', () => {
    const endpoint = new SpeechEndpoint(16000)
    const silence = new Float32Array(1600)
    const speech = new Float32Array(1600).fill(0.1)
    for (let index = 0; index < 20; index++) expect(endpoint.push(silence)).toBe(false)
    expect(endpoint.push(speech)).toBe(false)
    expect(endpoint.push(speech)).toBe(false)
    for (let index = 0; index < 11; index++) expect(endpoint.push(silence)).toBe(false)
    expect(endpoint.push(silence)).toBe(true)
  })

  it('does not treat a short noise as speech', () => {
    const endpoint = new SpeechEndpoint(16000)
    expect(endpoint.push(new Float32Array(1600).fill(0.1))).toBe(false)
    for (let index = 0; index < 20; index++) expect(endpoint.push(new Float32Array(1600))).toBe(false)
  })
})
