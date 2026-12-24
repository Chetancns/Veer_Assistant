// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  isMinimized: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ isMinimized: mocks.isMinimized }) }))

import { useWake } from '../src/use-wake'
import { defaultVoiceSettings } from '../src/voice'

type Handler = (event: { payload: { id: string; event: string; detail: string } }) => void

const settings = { ...defaultVoiceSettings, enabled: true, wakeEnabled: true, wakeBackground: true, wakePython: 'python', wakeModel: 'wake.onnx' }
let handler: Handler
let sessionId: string
let stopTrack: ReturnType<typeof vi.fn>
let unlisten: ReturnType<typeof vi.fn>
let echoCancellation: boolean
let processor: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; onaudioprocess: ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null }

beforeEach(() => {
  vi.clearAllMocks()
  echoCancellation = true
  stopTrack = vi.fn()
  unlisten = vi.fn()
  processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null }
  mocks.isMinimized.mockResolvedValue(false)
  mocks.listen.mockImplementation(async (_name: string, callback: Handler) => { handler = callback; return unlisten })
  mocks.invoke.mockImplementation(async (command: string, args: { id: string }) => {
    if (command === 'start_wake') sessionId = args.id
  })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => ({
    getTracks: () => [{ stop: stopTrack }],
    getAudioTracks: () => [{ getSettings: () => ({ echoCancellation }) }],
  })) } })
  class MockAudioContext {
    sampleRate = 48000
    state = 'running'
    destination = {}
    createMediaStreamSource() { return { connect: vi.fn() } }
    createScriptProcessor() { return processor }
    createGain() { return { gain: { value: 1 }, connect: vi.fn() } }
    async resume() {}
    async close() { this.state = 'closed' }
  }
  vi.stubGlobal('AudioContext', MockAudioContext)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function ready() {
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('start_wake', expect.anything()))
  await act(async () => handler({ payload: { id: sessionId, event: 'ready', detail: '' } }))
}

describe('wake-word listening', () => {
  it('does not access the microphone when disabled', () => {
    renderHook(() => useWake(defaultVoiceSettings, false, false, vi.fn(), vi.fn()))
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
  })

  it('releases the microphone and engine before handling a wake event', async () => {
    const wake = vi.fn()
    const { result } = renderHook(() => useWake(settings, false, false, wake, vi.fn()))
    await ready()
    await waitFor(() => expect(result.current).toBe('listening'))
    await act(async () => handler({ payload: { id: sessionId, event: 'wake', detail: '' } }))
    await waitFor(() => expect(wake).toHaveBeenCalledOnce())
    expect(stopTrack).toHaveBeenCalledOnce()
    expect(unlisten).toHaveBeenCalledOnce()
    expect(mocks.invoke).toHaveBeenCalledWith('stop_wake', { id: sessionId })
  })

  it('streams bounded microphone PCM to the local engine', async () => {
    renderHook(() => useWake(settings, false, false, vi.fn(), vi.fn()))
    await ready()
    await act(async () => processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096) } }))
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('feed_wake', {
      id: sessionId, audio: expect.arrayContaining([0]),
    }))
    const feed = mocks.invoke.mock.calls.find(([command]) => command === 'feed_wake')
    expect(feed?.[1].audio.length).toBeLessThan(16000)
  })

  it('does not interrupt speech without confirmed echo cancellation', async () => {
    echoCancellation = false
    const wake = vi.fn()
    const error = vi.fn()
    renderHook(() => useWake(settings, false, true, wake, error))
    await ready()
    await act(async () => handler({ payload: { id: sessionId, event: 'wake', detail: '' } }))
    expect(wake).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('echo cancellation'))
    expect(stopTrack).not.toHaveBeenCalled()
  })

  it('does not start while minimized unless background listening is enabled', async () => {
    mocks.isMinimized.mockResolvedValue(true)
    renderHook(() => useWake({ ...settings, wakeBackground: false }, false, false, vi.fn(), vi.fn()))
    await waitFor(() => expect(mocks.isMinimized).toHaveBeenCalled())
    expect(mocks.invoke).not.toHaveBeenCalledWith('start_wake', expect.anything())
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
  })

  it('surfaces a wake engine failure and stops listening', async () => {
    const error = vi.fn()
    const { result } = renderHook(() => useWake(settings, false, false, vi.fn(), error))
    await ready()
    await act(async () => handler({ payload: { id: sessionId, event: 'error', detail: 'Model missing' } }))
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Model missing'))
    expect(result.current).toBe('error')
    expect(stopTrack).toHaveBeenCalledOnce()
  })

  it('stops an engine that finishes starting after the hook is removed', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    mocks.invoke.mockImplementation((command: string, args: { id: string }) => {
      if (command === 'start_wake') { sessionId = args.id; return pending }
      return Promise.resolve()
    })
    const { unmount } = renderHook(() => useWake(settings, false, false, vi.fn(), vi.fn()))
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('start_wake', expect.anything()))
    unmount()
    await act(async () => finish())
    await waitFor(() => expect(mocks.invoke.mock.calls.filter(([command]) => command === 'stop_wake')).toHaveLength(2))
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
  })
})
