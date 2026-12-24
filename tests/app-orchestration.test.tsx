// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  listModels: vi.fn(),
  streamReply: vi.fn(),
  extractMemories: vi.fn(),
  useVoice: vi.fn(),
  useWake: vi.fn(),
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
  isAutostartEnabled: vi.fn(),
  enableAutostart: vi.fn(),
  disableAutostart: vi.fn(),
  voice: {
    capturePhase: 'idle',
    speechPhase: 'idle',
    cancelCapture: vi.fn(),
    stopSpeech: vi.fn(),
    startRecording: vi.fn(),
    finishRecording: vi.fn(),
    startSpeech: vi.fn(),
    pushSpeech: vi.fn(),
    finishSpeech: vi.fn(),
  },
  transcript: undefined as ((text: string, autoSend: boolean) => void) | undefined,
  wake: undefined as (() => void) | undefined,
}))
vi.mock('../src/database', () => ({ Store: { open: mocks.open } }))
vi.mock('../src/local-ai', () => ({ listModels: mocks.listModels, streamReply: mocks.streamReply, extractMemories: mocks.extractMemories }))
vi.mock('../src/use-voice', () => ({ useVoice: mocks.useVoice }))
vi.mock('../src/use-wake', () => ({ useWake: mocks.useWake }))
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: mocks.isPermissionGranted,
  requestPermission: mocks.requestPermission,
  sendNotification: mocks.sendNotification,
}))
vi.mock('@tauri-apps/plugin-autostart', () => ({
  isEnabled: mocks.isAutostartEnabled,
  enable: mocks.enableAutostart,
  disable: mocks.disableAutostart,
}))

import App from '../src/App'
import { defaultVoiceSettings } from '../src/voice'

let values: Record<string, string>
let store: {
  conversations: ReturnType<typeof vi.fn>
  memories: ReturnType<typeof vi.fn>
  setting: ReturnType<typeof vi.fn>
  notes: ReturnType<typeof vi.fn>
  reminders: ReturnType<typeof vi.fn>
  createConversation: ReturnType<typeof vi.fn>
  addMessage: ReturnType<typeof vi.fn>
  addNote: ReturnType<typeof vi.fn>
}

beforeEach(() => {
  vi.clearAllMocks()
  values = { automatic_memory: 'false' }
  store = {
    conversations: vi.fn().mockResolvedValue([]),
    memories: vi.fn().mockResolvedValue([]),
    setting: vi.fn(async (key: string) => values[key]),
    notes: vi.fn().mockResolvedValue([]),
    reminders: vi.fn().mockResolvedValue([]),
    createConversation: vi.fn().mockResolvedValue({ id: 'conversation', title: 'New conversation', updated_at: 'now' }),
    addMessage: vi.fn(async (conversation_id: string, role: string, content: string) => ({ id: crypto.randomUUID(), conversation_id, role, content, created_at: 'now' })),
    addNote: vi.fn().mockResolvedValue(undefined),
  }
  mocks.open.mockResolvedValue(store)
  mocks.listModels.mockResolvedValue(['local'])
  mocks.useVoice.mockImplementation((_settings, onTranscript) => { mocks.transcript = onTranscript; return mocks.voice })
  mocks.useWake.mockImplementation((_settings, _suspended, _speaking, onWake) => { mocks.wake = onWake; return 'off' })
  mocks.isAutostartEnabled.mockResolvedValue(false)
  mocks.isPermissionGranted.mockResolvedValue(true)
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => cleanup())

describe('assistant orchestration', () => {
  it('streams speech before generation completes and saves the final reply', async () => {
    let finish!: (value: { text: string; incomplete: boolean }) => void
    let onText!: (text: string) => void
    mocks.streamReply.mockImplementation((_model, _messages, _memories, _settings, _signal, callback) => {
      onText = callback
      return new Promise((resolve) => { finish = resolve })
    })
    render(<App />)
    const composer = await screen.findByLabelText('Your message')
    await waitFor(() => expect((screen.getByLabelText('Local model') as HTMLSelectElement).value).toBe('local'))
    fireEvent.change(composer, { target: { value: 'Hello' } })
    fireEvent.click(screen.getByLabelText('Send message'))
    await waitFor(() => expect(mocks.streamReply).toHaveBeenCalledOnce())
    act(() => onText('Hello there. '))
    expect(mocks.voice.pushSpeech).toHaveBeenCalledWith('Hello there. ')
    expect(mocks.voice.finishSpeech).not.toHaveBeenCalled()
    await act(async () => finish({ text: 'Hello there.', incomplete: false }))
    await waitFor(() => expect(store.addMessage).toHaveBeenCalledWith('conversation', 'assistant', 'Hello there.'))
    expect(mocks.voice.finishSpeech).toHaveBeenCalledOnce()
  })

  it('loads voice settings even when assistant personalization was never saved', async () => {
    values.voice_settings = JSON.stringify({ ...defaultVoiceSettings, enabled: true, whisperExecutable: 'whisper', whisperModel: 'model' })
    render(<App />)
    await waitFor(() => expect(mocks.useVoice).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, whisperExecutable: 'whisper' }), expect.any(Function), expect.any(Function), expect.any(Function), expect.any(Function)))
  })

  it('executes an enabled note skill without an installed chat model', async () => {
    values.local_skills = 'true'
    mocks.listModels.mockResolvedValue([])
    render(<App />)
    const composer = await screen.findByLabelText('Your message')
    await waitFor(() => expect(mocks.listModels).toHaveBeenCalled())
    fireEvent.change(composer, { target: { value: 'make a note: buy milk' } })
    await waitFor(() => expect((screen.getByLabelText('Send message') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByLabelText('Send message'))
    await waitFor(() => expect(store.addNote).toHaveBeenCalledWith('buy milk'))
    await waitFor(() => expect(screen.getByText('Note saved locally.')).toBeTruthy())
    expect(mocks.streamReply).not.toHaveBeenCalled()
  })

  it('routes an automatically submitted voice transcript to an enabled skill', async () => {
    values.local_skills = 'true'
    mocks.listModels.mockResolvedValue([])
    render(<App />)
    await screen.findByLabelText('Your message')
    await waitFor(() => expect(mocks.listModels).toHaveBeenCalled())
    await act(async () => mocks.transcript?.('make a note: buy milk', true))
    await waitFor(() => expect(store.addNote).toHaveBeenCalledWith('buy milk'))
    expect(mocks.streamReply).not.toHaveBeenCalled()
  })

  it('starts an automatic voice capture after the wake word', async () => {
    render(<App />)
    await screen.findByLabelText('Your message')
    await act(async () => mocks.wake?.())
    expect(mocks.voice.stopSpeech).toHaveBeenCalled()
    expect(mocks.voice.startRecording).toHaveBeenCalledWith({ automaticEnd: true, autoSend: true })
  })
})
