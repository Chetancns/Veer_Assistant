import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cancelVoice, encodeWav, synthesize, transcribe } from './voice'
import type { VoiceSettings } from './voice'
import { SpeechQueue } from './speech-queue'
import { SpeechEndpoint } from './speech-endpoint'

type Capture = {
  stream: MediaStream
  context: AudioContext
  processor: ScriptProcessorNode
  chunks: Float32Array[]
  count: number
  endpoint?: SpeechEndpoint
  autoSend: boolean
}

export function useVoice(settings: VoiceSettings, onTranscript: (text: string, autoSend: boolean) => void, onError: (message: string) => void, onTranscriptionTime: (milliseconds: number) => void, onSpeechStart: (startedAt: number) => void) {
  const [capturePhase, setCapturePhase] = useState<'idle' | 'requesting' | 'listening' | 'transcribing'>('idle')
  const [speechPhase, setSpeechPhase] = useState<'idle' | 'preparing' | 'playing'>('idle')
  const capture = useRef<Capture | null>(null)
  const captureVersion = useRef(0)
  const speechVersion = useRef(0)
  const player = useRef<{ context: AudioContext; source: AudioBufferSourceNode; resolve: () => void } | null>(null)
  const speechQueue = useRef<SpeechQueue<ArrayBuffer> | null>(null)
  const transcriptionJob = useRef<string | null>(null)
  const synthesisJob = useRef<string | null>(null)
  const mounted = useRef(true)
  const settingsRef = useRef(settings)
  const transcriptRef = useRef(onTranscript)
  const errorRef = useRef(onError)
  const transcriptionTimeRef = useRef(onTranscriptionTime)
  const speechStartRef = useRef(onSpeechStart)
  useLayoutEffect(() => {
    settingsRef.current = settings
    transcriptRef.current = onTranscript
    errorRef.current = onError
    transcriptionTimeRef.current = onTranscriptionTime
    speechStartRef.current = onSpeechStart
  })

  const releaseCapture = useCallback((current: Capture) => {
    current.processor.onaudioprocess = null
    current.processor.disconnect()
    current.stream.getTracks().forEach((track) => track.stop())
    void current.context.close().catch((error: unknown) => console.error('Could not close microphone audio:', error))
  }, [])

  const cancelCapture = useCallback(() => {
    captureVersion.current++
    if (transcriptionJob.current) {
      void cancelVoice(transcriptionJob.current).catch((error: unknown) => errorRef.current(`Could not stop transcription: ${String(error)}`))
      transcriptionJob.current = null
    }
    if (capture.current) releaseCapture(capture.current)
    capture.current = null
    if (mounted.current) setCapturePhase('idle')
  }, [releaseCapture])

  const stopSpeech = useCallback(() => {
    speechVersion.current++
    speechQueue.current?.stop()
    speechQueue.current = null
    if (synthesisJob.current) {
      void cancelVoice(synthesisJob.current).catch((error: unknown) => errorRef.current(`Could not stop speech: ${String(error)}`))
      synthesisJob.current = null
    }
    const current = player.current
    player.current = null
    if (current) {
      current.source.stop()
      current.resolve()
    }
    if (mounted.current) setSpeechPhase('idle')
  }, [])

  const finishRecording = useCallback(async () => {
    const current = capture.current
    if (!current) return
    capture.current = null
    const version = captureVersion.current
    releaseCapture(current)
    setCapturePhase('transcribing')
    const jobId = crypto.randomUUID()
    transcriptionJob.current = jobId
    const started = performance.now()
    try {
      const samples = new Float32Array(current.count)
      let offset = 0
      for (const chunk of current.chunks) { samples.set(chunk, offset); offset += chunk.length }
      if (!samples.length) throw new Error('No microphone audio was recorded.')
      const text = await transcribe(settingsRef.current, encodeWav(samples, current.context.sampleRate), jobId)
      if (mounted.current && version === captureVersion.current) {
        transcriptionTimeRef.current(performance.now() - started)
        transcriptRef.current(text, current.autoSend)
      }
    } catch (error) {
      if (mounted.current && version === captureVersion.current) errorRef.current(`Voice transcription failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (transcriptionJob.current === jobId) transcriptionJob.current = null
      if (mounted.current && version === captureVersion.current) setCapturePhase('idle')
    }
  }, [releaseCapture])

  const startRecording = useCallback(async (options?: { automaticEnd?: boolean; autoSend?: boolean }) => {
    if (!settingsRef.current.enabled) return
    if (!settingsRef.current.whisperExecutable || !settingsRef.current.whisperModel) {
      errorRef.current('Configure Whisper and its model in Settings first.')
      return
    }
    const version = ++captureVersion.current
    setCapturePhase('requesting')
    stopSpeech()
    let stream: MediaStream | undefined
    let context: AudioContext | undefined
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not available in this window.')
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current || version !== captureVersion.current) { stream.getTracks().forEach((track) => track.stop()); return }
      context = new AudioContext()
      const processor = context.createScriptProcessor(4096, 1, 1)
      const source = context.createMediaStreamSource(stream)
      const mute = context.createGain()
      mute.gain.value = 0
      source.connect(processor)
      processor.connect(mute)
      mute.connect(context.destination)
      const current: Capture = {
        stream, context, processor, chunks: [], count: 0,
        endpoint: (options?.automaticEnd ?? settingsRef.current.automaticEnd) ? new SpeechEndpoint(context.sampleRate) : undefined,
        autoSend: options?.autoSend ?? settingsRef.current.autoSend,
      }
      capture.current = current
      processor.onaudioprocess = (event) => {
        const remaining = Math.max(0, Math.floor(context!.sampleRate * 30) - current.count)
        const chunk = event.inputBuffer.getChannelData(0).slice(0, remaining)
        if (chunk.length) { current.chunks.push(chunk); current.count += chunk.length }
        if (remaining <= event.inputBuffer.length || current.endpoint?.push(chunk)) void finishRecording()
      }
      await context.resume()
      if (version === captureVersion.current && mounted.current) setCapturePhase('listening')
    } catch (error) {
      const current = capture.current
      if (current && current.stream === stream) { releaseCapture(current); capture.current = null }
      else {
        stream?.getTracks().forEach((track) => track.stop())
        if (context) void context.close().catch((closeError: unknown) => console.error('Could not close microphone audio:', closeError))
      }
      if (mounted.current && version === captureVersion.current) {
        setCapturePhase('idle')
        errorRef.current(`Could not access the microphone: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }, [finishRecording, releaseCapture, stopSpeech])

  const startSpeech = useCallback(() => {
    stopSpeech()
    if (!settingsRef.current.enabled || !settingsRef.current.speakReplies) return
    const version = speechVersion.current
    let started = false
    const queue = new SpeechQueue<ArrayBuffer>(async (text) => {
      if (!player.current) setSpeechPhase('preparing')
      const jobId = crypto.randomUUID()
      synthesisJob.current = jobId
      try {
        return await synthesize(settingsRef.current, text, jobId)
      } finally {
        if (synthesisJob.current === jobId) synthesisJob.current = null
      }
    }, async (audio) => {
      if (!mounted.current || version !== speechVersion.current) return
      const context = new AudioContext()
      try {
        const decoded = await context.decodeAudioData(audio)
        if (!mounted.current || version !== speechVersion.current) return
        const source = context.createBufferSource()
        source.buffer = decoded
        source.connect(context.destination)
        await context.resume()
        if (!mounted.current || version !== speechVersion.current) return
        await new Promise<void>((resolve) => {
          source.onended = () => resolve()
          source.start()
          if (!started) { started = true; speechStartRef.current(performance.now()) }
          player.current = { source, context, resolve }
          setSpeechPhase('playing')
        })
      } finally {
        if (player.current?.context === context) player.current = null
        if (context.state !== 'closed') await context.close()
      }
    }, () => {
      if (speechQueue.current === queue) {
        speechQueue.current = null
        setSpeechPhase('idle')
      }
    }, (error) => {
      if (mounted.current && version === speechVersion.current) {
        stopSpeech()
        errorRef.current(`Could not speak the reply: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    speechQueue.current = queue
  }, [stopSpeech])

  const pushSpeech = useCallback((delta: string) => speechQueue.current?.push(delta), [])
  const finishSpeech = useCallback(() => speechQueue.current?.finish(), [])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; cancelCapture(); stopSpeech() }
  }, [cancelCapture, stopSpeech])

  return { capturePhase, speechPhase, startRecording, finishRecording, cancelCapture, startSpeech, pushSpeech, finishSpeech, stopSpeech }
}
