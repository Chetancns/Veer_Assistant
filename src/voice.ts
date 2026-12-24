import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'

export const voiceSettingsSchema = z.object({
  enabled: z.boolean(),
  speakReplies: z.boolean(),
  automaticEnd: z.boolean().default(false),
  autoSend: z.boolean().default(false),
  wakeEnabled: z.boolean().default(false),
  wakeBackground: z.boolean().default(false),
  wakePython: z.string().trim().default(''),
  wakeModel: z.string().trim().default(''),
  whisperExecutable: z.string().trim(),
  whisperModel: z.string().trim(),
  piperExecutable: z.string().trim(),
  piperModel: z.string().trim(),
})

export type VoiceSettings = z.infer<typeof voiceSettingsSchema>

export const defaultVoiceSettings: VoiceSettings = {
  enabled: false,
  speakReplies: false,
  automaticEnd: false,
  autoSend: false,
  wakeEnabled: false,
  wakeBackground: false,
  wakePython: '',
  wakeModel: '',
  whisperExecutable: '',
  whisperModel: '',
  piperExecutable: '',
  piperModel: '',
}

export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  if (!Number.isFinite(sampleRate) || sampleRate < 16000) throw new Error('Unsupported microphone sample rate.')
  const count = Math.floor(samples.length * 16000 / sampleRate)
  const buffer = new ArrayBuffer(44 + count * 2)
  const view = new DataView(buffer)
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeText(0, 'RIFF')
  view.setUint32(4, 36 + count * 2, true)
  writeText(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, count * 2, true)
  for (let i = 0; i < count; i++) {
    const position = i * sampleRate / 16000
    const left = Math.floor(position)
    const value = Math.max(-1, Math.min(1, samples[left] * (1 - (position - left)) + samples[Math.min(left + 1, samples.length - 1)] * (position - left)))
    view.setInt16(44 + i * 2, value < 0 ? value * 32768 : value * 32767, true)
  }
  return new Uint8Array(buffer)
}

export async function transcribe(settings: VoiceSettings, audio: Uint8Array, jobId: string): Promise<string> {
  if (!settings.whisperExecutable || !settings.whisperModel) throw new Error('Configure Whisper and its model in Settings first.')
  return invoke<string>('transcribe_voice', {
    executable: settings.whisperExecutable, model: settings.whisperModel, audio: Array.from(audio), jobId,
  })
}

export async function synthesize(settings: VoiceSettings, text: string, jobId: string): Promise<ArrayBuffer> {
  if (!settings.piperExecutable || !settings.piperModel) throw new Error('Configure Piper and its voice model in Settings first.')
  return invoke<ArrayBuffer>('synthesize_voice', { executable: settings.piperExecutable, model: settings.piperModel, text, jobId })
}

export async function cancelVoice(jobId: string): Promise<void> {
  await invoke('cancel_voice', { jobId })
}
