import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { encodeWav } from './voice'
import type { VoiceSettings } from './voice'

type WakeEvent = { id: string; event: 'ready' | 'wake' | 'error'; detail: string }

export function useWake(settings: VoiceSettings, suspended: boolean, speaking: boolean, onWake: () => void, onError: (message: string) => void) {
  const [status, setStatus] = useState<'off' | 'starting' | 'listening' | 'error'>('off')
  const [minimized, setMinimized] = useState<boolean | undefined>()
  const wakeRef = useRef(onWake)
  const errorRef = useRef(onError)
  const speakingRef = useRef(speaking)
  useLayoutEffect(() => {
    wakeRef.current = onWake
    errorRef.current = onError
    speakingRef.current = speaking
  })

  useEffect(() => {
    if (!settings.wakeEnabled || settings.wakeBackground) return
    let active = true
    let warned = false
    async function check() {
      try {
        const value = await getCurrentWindow().isMinimized()
        warned = false
        if (active) setMinimized(value)
      } catch (error) {
        if (active && !warned) {
          warned = true
          setMinimized(undefined)
          errorRef.current(`Could not check the window state; wake-word listening is paused: ${String(error)}`)
        }
      }
    }
    const onVisibilityChange = () => void check()
    document.addEventListener('visibilitychange', onVisibilityChange)
    void check()
    const timer = setInterval(() => void check(), 2000)
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibilityChange) }
  }, [settings.wakeEnabled, settings.wakeBackground])

  useEffect(() => {
    if (!settings.enabled || !settings.wakeEnabled || suspended || (!settings.wakeBackground && minimized !== false)) {
      return
    }
    let active = true
    let cancelledByReact = false
    let stream: MediaStream | undefined
    let context: AudioContext | undefined
    let processor: ScriptProcessorNode | undefined
    let unlisten: (() => void) | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    let cleanupPromise: Promise<void> | undefined
    let echoCancellation = false
    let warnedEcho = false
    let ready = false
    let queued = 0
    let feed = Promise.resolve()
    const id = crypto.randomUUID()

    function cleanup(): Promise<void> {
      if (cleanupPromise) return cleanupPromise
      if (timeout) clearTimeout(timeout)
      if (processor) { processor.onaudioprocess = null; processor.disconnect() }
      stream?.getTracks().forEach((track) => track.stop())
      unlisten?.()
      cleanupPromise = (async () => {
        const results = await Promise.allSettled([
          invoke('stop_wake', { id }),
          context && context.state !== 'closed' ? context.close() : Promise.resolve(),
        ])
        const failure = results.find((result) => result.status === 'rejected')
        if (failure?.status === 'rejected') throw failure.reason
      })()
      return cleanupPromise
    }

    function fail(error: unknown) {
      if (!active) return
      active = false
      setStatus('error')
      void cleanup().catch((cleanupError: unknown) => console.error('Could not stop wake-word listening:', cleanupError))
      errorRef.current(`Wake-word listening stopped: ${error instanceof Error ? error.message : String(error)}`)
    }

    async function startMicrophone() {
      if (ready || !active) return
      ready = true
      if (timeout) clearTimeout(timeout)
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not available.')
        const nextStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        if (!active) { nextStream.getTracks().forEach((track) => track.stop()); return }
        stream = nextStream
        echoCancellation = stream.getAudioTracks()[0]?.getSettings().echoCancellation === true
        context = new AudioContext()
        const source = context.createMediaStreamSource(stream)
        processor = context.createScriptProcessor(4096, 1, 1)
        const mute = context.createGain()
        mute.gain.value = 0
        source.connect(processor)
        processor.connect(mute)
        mute.connect(context.destination)
        processor.onaudioprocess = (event) => {
          if (!active || !context) return
          if (queued >= 16) { fail(new Error('The wake-word engine could not keep up with microphone audio.')); return }
          let audio: number[]
          try { audio = Array.from(encodeWav(event.inputBuffer.getChannelData(0), context.sampleRate).slice(44)) }
          catch (error) { fail(error); return }
          queued++
          feed = feed.then(async () => { if (active) await invoke('feed_wake', { id, audio }) })
            .catch((error: unknown) => fail(error))
            .finally(() => { queued-- })
        }
        await context.resume()
        if (active) setStatus('listening')
      } catch (error) { fail(error) }
    }

    async function start() {
      setStatus('starting')
      try {
        if (!settings.wakeBackground && await getCurrentWindow().isMinimized()) {
          setMinimized(true)
          return
        }
        if (!active) return
        const removeListener = await listen<WakeEvent>('wake-word', ({ payload }) => {
          if (!active || payload.id !== id) return
          if (payload.event === 'ready') void startMicrophone()
          else if (payload.event === 'error') fail(new Error(payload.detail))
          else if (payload.event === 'wake') {
            if (speakingRef.current && !echoCancellation) {
              if (!warnedEcho) {
                warnedEcho = true
                errorRef.current('Voice interruption is unavailable while speaking because microphone echo cancellation is not confirmed.')
              }
              return
            }
            active = false
            void cleanup().then(() => {
              if (!cancelledByReact) { setStatus('off'); wakeRef.current() }
            }).catch((error: unknown) => {
              if (!cancelledByReact) {
                setStatus('error')
                errorRef.current(`Could not stop wake-word listening: ${String(error)}`)
              }
            })
          }
        })
        if (!active) { removeListener(); return }
        unlisten = removeListener
        timeout = setTimeout(() => fail(new Error('The wake-word engine did not become ready.')), 30000)
        await invoke('start_wake', { id, executable: settings.wakePython, model: settings.wakeModel })
        if (!active) await invoke('stop_wake', { id })
      } catch (error) { fail(error) }
    }
    void start()
    return () => {
      cancelledByReact = true
      active = false
      void cleanup().catch((error: unknown) => console.error('Could not stop wake-word listening:', error))
    }
  }, [settings.enabled, settings.wakeEnabled, settings.wakeBackground, settings.wakePython, settings.wakeModel, suspended, minimized])

  return !settings.enabled || !settings.wakeEnabled || suspended || (!settings.wakeBackground && minimized !== false) ? 'off' : status
}
