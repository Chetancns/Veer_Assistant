import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cancelVoice, encodeWav, synthesize, transcribe } from './voice'
import type { VoiceSettings } from './voice'

type Capture = {
  stream: MediaStream
  context: AudioContext
  processor: ScriptProcessorNode
  chunks: Float32Array[]
  count: number
}

export function useVoice(settings: VoiceSettings, onTranscript: (text: string) => void, onError: (message: string) => void) {
  const [capturePhase, setCapturePhase] = useState<'idle' | 'requesting' | 'listening' | 'transcribing'>('idle')
  const [speechPhase, setSpeechPhase] = useState<'idle' | 'preparing' | 'playing'>('idle')
  const capture = useRef<Capture | null>(null)
  const captureVersion = useRef(0)
  const speechVersion = useRef(0)
  const player = useRef<{ context: AudioContext; source: AudioBufferSourceNode } | null>(null)
  const transcriptionJob = useRef<string | null>(null)
  const synthesisJob = useRef<string | null>(null)
  const mounted = useRef(true)
  const settingsRef = useRef(settings)
  const transcriptRef = useRef(onTranscript)
  const errorRef = useRef(onError)
  useLayoutEffect(() => {
    settingsRef.current = settings
    transcriptRef.current = onTranscript
    errorRef.current = onError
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
    if (synthesisJob.current) {
      void cancelVoice(synthesisJob.current).catch((error: unknown) => errorRef.current(`Could not stop speech: ${String(error)}`))
      synthesisJob.current = null
    }
    const current = player.current
    player.current = null
    if (current) {
      current.source.stop()
      void current.context.close().catch((error: unknown) => console.error('Could not close speech audio:', error))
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
    try {
      const samples = new Float32Array(current.count)
      let offset = 0
      for (const chunk of current.chunks) { samples.set(chunk, offset); offset += chunk.length }
      if (!samples.length) throw new Error('No microphone audio was recorded.')
      const text = await transcribe(settingsRef.current, encodeWav(samples, current.context.sampleRate), jobId)
      if (mounted.current && version === captureVersion.current) transcriptRef.current(text)
    } catch (error) {
      if (mounted.current && version === captureVersion.current) errorRef.current(`Voice transcription failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (transcriptionJob.current === jobId) transcriptionJob.current = null
      if (mounted.current && version === captureVersion.current) setCapturePhase('idle')
    }
  }, [releaseCapture])

  const startRecording = useCallback(async () => {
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
      const current: Capture = { stream, context, processor, chunks: [], count: 0 }
      capture.current = current
      processor.onaudioprocess = (event) => {
        const remaining = Math.max(0, Math.floor(context!.sampleRate * 30) - current.count)
        const chunk = event.inputBuffer.getChannelData(0).slice(0, remaining)
        if (chunk.length) { current.chunks.push(chunk); current.count += chunk.length }
        if (remaining <= event.inputBuffer.length) void finishRecording()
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

  const speak = useCallback(async (text: string) => {
    if (!settingsRef.current.enabled || !settingsRef.current.speakReplies) return
    stopSpeech()
    const version = speechVersion.current
    setSpeechPhase('preparing')
    let context: AudioContext | undefined
    const jobId = crypto.randomUUID()
    synthesisJob.current = jobId
    try {
      const audio = await synthesize(settingsRef.current, text, jobId)
      if (synthesisJob.current === jobId) synthesisJob.current = null
      if (!mounted.current || version !== speechVersion.current) return
      context = new AudioContext()
      const decoded = await context.decodeAudioData(audio)
      if (!mounted.current || version !== speechVersion.current) { await context.close(); return }
      const source = context.createBufferSource()
      source.buffer = decoded
      source.connect(context.destination)
      source.onended = () => {
        if (player.current?.source !== source) return
        player.current = null
        void context!.close().catch((error: unknown) => console.error('Could not close speech audio:', error))
        if (mounted.current) setSpeechPhase('idle')
      }
      await context.resume()
      if (version !== speechVersion.current) { await context.close(); return }
      source.start()
      player.current = { source, context }
      setSpeechPhase('playing')
    } catch (error) {
      if (context && context.state !== 'closed') await context.close()
      if (player.current?.context === context) player.current = null
      if (mounted.current && version === speechVersion.current) {
        setSpeechPhase('idle')
        errorRef.current(`Could not speak the reply: ${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      if (synthesisJob.current === jobId) synthesisJob.current = null
    }
  }, [stopSpeech])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; cancelCapture(); stopSpeech() }
  }, [cancelCapture, stopSpeech])

  return { capturePhase, speechPhase, startRecording, finishRecording, cancelCapture, speak, stopSpeech }
}
