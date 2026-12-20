import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

import { defaultVoiceSettings, encodeWav, synthesize, transcribe, voiceSettingsSchema } from '../src/voice'

describe('local voice', () => {
  beforeEach(() => invoke.mockReset())

  it('starts disabled and validates persisted settings', () => {
    expect(defaultVoiceSettings.enabled).toBe(false)
    expect(defaultVoiceSettings.speakReplies).toBe(false)
    expect(voiceSettingsSchema.safeParse({ ...defaultVoiceSettings, enabled: 'true' }).success).toBe(false)
  })

  it('produces mono 16 kHz PCM for Whisper', () => {
    const wav = encodeWav(new Float32Array([-1, 0, 0.5, 1]), 32000)
    const view = new DataView(wav.buffer)
    expect(new TextDecoder().decode(wav.slice(0, 12))).toBe('RIFF(\0\0\0WAVE')
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(40, true)).toBe(4)
    expect(view.getInt16(44, true)).toBe(-32768)
    expect(view.getInt16(46, true)).toBe(16383)
    expect(() => encodeWav(new Float32Array(2), 8000)).toThrow('sample rate')
  })

  it('requires configured models and sends local audio and text to the native commands', async () => {
    await expect(transcribe(defaultVoiceSettings, new Uint8Array([1]), 'job')).rejects.toThrow('Configure Whisper')
    await expect(synthesize(defaultVoiceSettings, 'hello', 'job')).rejects.toThrow('Configure Piper')
    const settings = { ...defaultVoiceSettings, whisperExecutable: 'whisper', whisperModel: 'model', piperExecutable: 'piper', piperModel: 'voice' }
    invoke.mockResolvedValueOnce('hello').mockResolvedValueOnce(new ArrayBuffer(4))
    await expect(transcribe(settings, new Uint8Array([1, 2]), 'job')).resolves.toBe('hello')
    await synthesize(settings, 'hello', 'job')
    expect(invoke).toHaveBeenNthCalledWith(1, 'transcribe_voice', { executable: 'whisper', model: 'model', audio: [1, 2], jobId: 'job' })
    expect(invoke).toHaveBeenNthCalledWith(2, 'synthesize_voice', { executable: 'piper', model: 'voice', text: 'hello', jobId: 'job' })
  })
})
