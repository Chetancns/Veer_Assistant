import { useEffect, useRef, useState } from 'react'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { disable as disableAutostart, enable as enableAutostart, isEnabled as isAutostartEnabled } from '@tauri-apps/plugin-autostart'
import { ArrowUp, Brain, Check, ChevronDown, CircleHelp, ClipboardList, Database, Edit3, LoaderCircle, LockKeyhole, MessageSquare, Mic, Plus, RefreshCw, Settings, ShieldCheck, Square, Trash2, Volume2, X } from 'lucide-react'
import { assistantSettingsSchema, defaultAssistantSettings } from './assistant-settings'
import type { AssistantSettings } from './assistant-settings'
import { Store } from './database'
import type { Conversation, Memory, Message, SkillNote, SkillReminder } from './database'
import { extractMemories, listModels, streamReply } from './local-ai'
import { MemoryQueue } from './memory-queue'
import { MarkdownMessage } from './MarkdownMessage'
import { defaultVoiceSettings, voiceSettingsSchema } from './voice'
import type { VoiceSettings } from './voice'
import { useVoice } from './use-voice'
import { useWake } from './use-wake'
import { parseSkillCommand } from './skills'
import { addMeasurement, summarizeMeasurements } from './performance'
import type { Measurements, MetricName } from './performance'
import './App.css'

type View = 'chat' | 'memory' | 'settings' | 'skills'
type Notice = { kind: 'error' | 'info'; text: string }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function App() {
  const [store, setStore] = useState<Store>()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedId, setSelectedId] = useState<string>()
  const [messages, setMessages] = useState<Message[]>([])
  const [memories, setMemories] = useState<Memory[]>([])
  const [skillsEnabled, setSkillsEnabled] = useState(false)
  const [notes, setNotes] = useState<SkillNote[]>([])
  const [reminders, setReminders] = useState<SkillReminder[]>([])
  const [reminderTime, setReminderTime] = useState(() => Date.now())
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState('')
  const [autoMemory, setAutoMemory] = useState(true)
  const [assistantSettings, setAssistantSettings] = useState<AssistantSettings>(defaultAssistantSettings)
  const [settingsDraft, setSettingsDraft] = useState<AssistantSettings>(defaultAssistantSettings)
  const [savingSettings, setSavingSettings] = useState(false)
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(defaultVoiceSettings)
  const [voiceDraft, setVoiceDraft] = useState<VoiceSettings>(defaultVoiceSettings)
  const [savingVoice, setSavingVoice] = useState(false)
  const [autostart, setAutostart] = useState<boolean>()
  const [savingAutostart, setSavingAutostart] = useState(false)
  const [metricsEnabled, setMetricsEnabled] = useState(false)
  const [measurements, setMeasurements] = useState<Measurements>({})
  const [view, setView] = useState<View>('chat')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('')
  const [streamed, setStreamed] = useState('')
  const [notice, setNotice] = useState<Notice>()
  const [memoryChecks, setMemoryChecks] = useState(0)
  const [editId, setEditId] = useState<string>()
  const [editText, setEditText] = useState('')
  const [deleteId, setDeleteId] = useState<string>()
  const controller = useRef<AbortController | null>(null)
  const createdConversation = useRef<string | undefined>(undefined)
  const wakeNavigation = useRef(false)
  const savedVoiceSettings = useRef(false)
  const speechDefaultApplied = useRef(false)
  const turnStarted = useRef<number | undefined>(undefined)
  const firstTextAt = useRef<number | undefined>(undefined)
  const metricsEnabledRef = useRef(false)
  const memoryQueue = useRef<MemoryQueue | null>(null)
  const memoryRefreshVersion = useRef(0)
  const transcriptEnd = useRef<HTMLDivElement>(null)
  const voice = useVoice(voiceSettings, (text, autoSend) => {
    if (autoSend && !busy && !controller.current && !input.trim()) {
      setInput(text)
      void sendMessage(text)
    } else {
      setInput((current) => current ? `${current.trimEnd()} ${text}` : text)
      if (autoSend) setNotice({ kind: 'info', text: 'Review the transcript before sending; a draft or response is already in progress.' })
    }
  }, (text) => setNotice({ kind: 'error', text }), (milliseconds) => recordMetric('transcription', milliseconds), (now) => {
    if (turnStarted.current !== undefined) recordMetric('first-speech', now - turnStarted.current)
    if (firstTextAt.current !== undefined) recordMetric('text-to-speech', now - firstTextAt.current)
  })
  const wakeStatus = useWake(voiceSettings, voice.capturePhase !== 'idle', voice.speechPhase === 'playing', () => {
    controller.current?.abort()
    voice.stopSpeech()
    if (view !== 'chat') { wakeNavigation.current = true; setView('chat') }
    void voice.startRecording({ automaticEnd: true, autoSend: true })
  }, (text) => setNotice({ kind: 'error', text }))
  const { cancelCapture, stopSpeech } = voice

  useEffect(() => {
    let active = true
    const queue = new MemoryQueue(setMemoryChecks, (error) => {
      setNotice({ kind: 'error', text: `Your conversation was saved, but memory extraction failed: ${messageOf(error)}` })
    })
    memoryQueue.current = queue
    async function initialize() {
      try {
        const db = await Store.open()
        const [savedConversations, savedMemories, savedModel, savedAuto, savedAssistant, savedVoice, savedSkills, savedMetrics] = await Promise.all([
          db.conversations(), db.memories(), db.setting('model'), db.setting('automatic_memory'), db.setting('assistant_settings'), db.setting('voice_settings'), db.setting('local_skills'), db.setting('latency_metrics'),
        ])
        if (!active) return
        setStore(db)
        setConversations(savedConversations)
        setMemories(savedMemories)
        setAutoMemory(savedAuto !== 'false')
        setSkillsEnabled(savedSkills === 'true')
        metricsEnabledRef.current = savedMetrics === 'true'
        setMetricsEnabled(metricsEnabledRef.current)
        let settingsError = ''
        if (savedAssistant !== undefined) {
          try {
            const settings = assistantSettingsSchema.parse(JSON.parse(savedAssistant))
            setAssistantSettings(settings)
            setSettingsDraft(settings)
          } catch (error) {
            settingsError = `Could not load assistant settings; defaults are in use. Open Settings to save valid settings. ${messageOf(error)}`
            setNotice({ kind: 'error', text: settingsError })
          }
        }
        if (savedVoice !== undefined) {
          savedVoiceSettings.current = true
          try {
            const settings = voiceSettingsSchema.parse(JSON.parse(savedVoice))
            setVoiceSettings(settings)
            setVoiceDraft(settings)
          } catch (error) {
            settingsError += ` Could not load voice settings; voice is off. ${messageOf(error)}`
            setNotice({ kind: 'error', text: settingsError.trim() })
          }
        }
        try {
          const available = await listModels()
          if (!active) return
          setModels(available)
          setModel(savedModel && available.includes(savedModel) ? savedModel : available.includes('lfm3:1.7b') ? 'lfm3:1.7b' : available[0] ?? '')
          if (!available.length) setNotice({ kind: 'error', text: `${settingsError} No local models found. Install a local model in Ollama, then refresh.`.trim() })
        } catch (error) {
          if (active) setNotice({ kind: 'error', text: `${settingsError} Cannot reach local Ollama. Start Ollama and refresh. ${messageOf(error)}`.trim() })
        }
      } catch (error) {
        if (active) setNotice({ kind: 'error', text: `Could not open local storage: ${messageOf(error)}` })
      }
    }
    void initialize()
    return () => {
      active = false
      controller.current?.abort()
      queue.dispose()
      if (memoryQueue.current === queue) memoryQueue.current = null
    }
  }, [])

  useEffect(() => {
    let active = true
    void isAutostartEnabled().then((enabled) => { if (active) setAutostart(enabled) }).catch((error: unknown) => {
      if (active) setNotice({ kind: 'error', text: `Could not check Windows startup setting: ${messageOf(error)}` })
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!store) return
    let active = true
    let checking = false
    let permissionWarning = false
    async function checkReminders() {
      if (checking) return
      checking = true
      try {
        const [nextNotes, nextReminders] = await Promise.all([store!.notes(), store!.reminders()])
        if (!active) return
        setNotes(nextNotes)
        setReminders(nextReminders)
        const now = new Date()
        setReminderTime(now.getTime())
        const due = nextReminders.filter((reminder) => !reminder.notified_at && Date.parse(reminder.due_at) <= now.getTime())
        if (!due.length) return
        if (!await isPermissionGranted()) {
          if (!permissionWarning && active) {
            permissionWarning = true
            setNotice({ kind: 'error', text: 'A reminder is due, but notification permission is unavailable. Open Skills to view it.' })
          }
          return
        }
        permissionWarning = false
        for (const reminder of due) {
          if (!active) return
          const claimedAt = new Date().toISOString()
          if (!await store!.claimReminder(reminder.id, claimedAt)) continue
          try {
            sendNotification({ title: 'VEER reminder', body: 'A reminder is due. Open VEER to view it.' })
          } catch (error) {
            await store!.releaseReminder(reminder.id, claimedAt)
            throw error
          }
        }
        if (active) setReminders(await store!.reminders())
      } catch (error) {
        if (active) setNotice({ kind: 'error', text: `Could not check local skills: ${messageOf(error)}` })
      } finally {
        checking = false
      }
    }
    void checkReminders()
    const timer = setInterval(() => void checkReminders(), 5000)
    return () => { active = false; clearInterval(timer) }
  }, [store])

  useEffect(() => { transcriptEnd.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, streamed])
  useEffect(() => { document.title = assistantSettings.name }, [assistantSettings.name])
  useEffect(() => {
    if (wakeNavigation.current && view === 'chat') { wakeNavigation.current = false; return }
    cancelCapture()
    stopSpeech()
  }, [view, cancelCapture, stopSpeech])
  useEffect(() => {
    if (createdConversation.current === selectedId && selectedId) {
      createdConversation.current = undefined
      return
    }
    cancelCapture()
    stopSpeech()
  }, [selectedId, cancelCapture, stopSpeech])

  async function refreshMemories(db: Store) {
    const version = ++memoryRefreshVersion.current
    const updated = await db.memories()
    if (version === memoryRefreshVersion.current) setMemories(updated)
  }

  function recordMetric(name: MetricName, milliseconds: number) {
    if (metricsEnabledRef.current) setMeasurements((current) => addMeasurement(current, name, milliseconds))
  }

  async function refreshModels() {
    try {
      const available = await listModels()
      setModels(available)
      setModel((previous) => available.includes(previous) ? previous : available.includes('lfm3:1.7b') ? 'lfm3:1.7b' : available[0] ?? '')
      setNotice(available.length ? { kind: 'info', text: 'Local models refreshed.' } : { kind: 'error', text: 'No local models found in Ollama.' })
    } catch (error) {
      setNotice({ kind: 'error', text: `Cannot reach local Ollama. Start Ollama and try again. ${messageOf(error)}` })
    }
  }

  async function selectConversation(id: string) {
    if (!store || busy) return
    try {
      setMessages(await store.messages(id))
      setSelectedId(id)
      setView('chat')
      setDeleteId(undefined)
    } catch (error) { setNotice({ kind: 'error', text: `Could not open conversation: ${messageOf(error)}` }) }
  }

  async function deleteConversation(id: string) {
    if (!store || busy) return
    try {
      await store.deleteConversation(id)
      setConversations(await store.conversations())
      if (selectedId === id) { setSelectedId(undefined); setMessages([]) }
      setDeleteId(undefined)
      setNotice({ kind: 'info', text: 'Conversation deleted. Saved memories were kept separately.' })
    } catch (error) { setNotice({ kind: 'error', text: `Could not delete conversation: ${messageOf(error)}` }) }
  }

  async function sendMessage(transcript?: string) {
    const text = (transcript ?? input).trim()
    if (!store || !text || busy || controller.current) return
    if (text.length > 3000) {
      setNotice({ kind: 'error', text: 'Your message is longer than 3,000 characters. Edit it before sending.' })
      return
    }
    const skill = skillsEnabled ? parseSkillCommand(text) : null
    if (!skill && (!model || !models.includes(model))) {
      setNotice({ kind: 'error', text: 'Select an installed local model before sending a message.' })
      return
    }
    voice.stopSpeech()
    memoryQueue.current?.pause()
    const started = performance.now()
    turnStarted.current = started
    firstTextAt.current = undefined
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setNotice(undefined)
    setStreamed('')
    let partial = ''
    let committedAction: string | undefined
    let conversationId = selectedId
    try {
      if (!conversationId) {
        const conversation = await store.createConversation()
        conversationId = conversation.id
        createdConversation.current = conversationId
        setSelectedId(conversationId)
      }
      const userMessage = await store.addMessage(conversationId, 'user', text)
      setInput('')
      const currentMessages = [...messages, userMessage]
      setMessages(currentMessages)
      setConversations(await store.conversations())
      setPhase(skill ? 'Running local skill' : 'Thinking locally')
      voice.startSpeech()
      let reply: { text: string; incomplete: boolean }
      if (skill) {
        let answer: string
        abort.signal.throwIfAborted()
        if (skill.kind === 'invalid') answer = skill.message
        else if (skill.kind === 'add-note') {
          await store.addNote(skill.text)
          committedAction = 'The note was saved'
          setNotes(await store.notes())
          answer = 'Note saved locally.'
        } else if (skill.kind === 'list-notes') {
          const items = await store.notes()
          answer = items.length ? `Your notes:\n${items.map((item) => `- ${item.text}`).join('\n')}` : 'You have no notes.'
        } else {
          const permitted = await isPermissionGranted() || await requestPermission() === 'granted'
          if (!permitted) throw new Error('Notification permission is required for reminders and timers.')
          abort.signal.throwIfAborted()
          const due = new Date(Date.now() + skill.seconds * 1000)
          await store.addReminder(skill.text, due.toISOString())
          committedAction = 'The reminder was saved'
          setReminders(await store.reminders())
          answer = `Reminder set for ${due.toLocaleString()}. VEER must be running to notify you.`
        }
        reply = { text: answer, incomplete: false }
        voice.pushSpeech(answer)
      } else {
        reply = await streamReply(model, currentMessages, memories, assistantSettings, abort.signal, (chunk) => {
          if (!partial && chunk) {
            firstTextAt.current = performance.now()
            recordMetric('first-text', firstTextAt.current - started)
          }
          voice.pushSpeech(chunk.slice(partial.length))
          partial = chunk
          setStreamed(chunk)
        })
      }
      recordMetric('response', performance.now() - started)
      voice.finishSpeech()
      const answer = await store.addMessage(conversationId, 'assistant', reply.incomplete ? `${reply.text}\n\n[Incomplete: response reached the continuation limit.]` : reply.text)
      partial = ''
      setMessages((current) => [...current, answer])
      setStreamed('')
      setConversations(await store.conversations())
      if (reply.incomplete) setNotice({ kind: 'info', text: 'The response reached the continuation limit and may be incomplete.' })
      if (autoMemory && !skill) {
        const queue = memoryQueue.current
        if (!queue) setNotice({ kind: 'error', text: 'Your conversation was saved, but memory checking is unavailable.' })
        else {
          const queuedAt = performance.now()
          let measured = false
          queue.enqueue(async (signal, beginCommit) => {
            if (!measured) { measured = true; recordMetric('memory-delay', performance.now() - queuedAt) }
            const candidates = await extractMemories(model, text, signal)
            if (!beginCommit()) return
            const sourceTitle = `Conversation on ${new Date(userMessage.created_at).toLocaleDateString()}`
            await store.addMemoryCandidates(candidates, text, sourceTitle)
            if (!signal.aborted) await refreshMemories(store)
          })
        }
      }
    } catch (error) {
      voice.stopSpeech()
      if (abort.signal.aborted) {
        if (partial && conversationId) {
          try {
            const stopped = await store.addMessage(conversationId, 'assistant', `${partial}\n\n[Stopped]`)
            setMessages((current) => [...current, stopped])
          } catch (saveError) { setNotice({ kind: 'error', text: `Could not save the stopped response: ${messageOf(saveError)}` }) }
        } else setNotice({ kind: 'info', text: 'Generation stopped. Your message remains saved.' })
      } else {
        if (partial && conversationId) {
          try {
            const incomplete = await store.addMessage(conversationId, 'assistant', `${partial}\n\n[Incomplete: generation failed.]`)
            setMessages((current) => [...current, incomplete])
          } catch (saveError) {
            setNotice({ kind: 'error', text: `Could not save the incomplete response: ${messageOf(saveError)}. Generation error: ${messageOf(error)}` })
            return
          }
        }
        setNotice({ kind: 'error', text: `${committedAction ? `${committedAction}, but the response could not be completed` : skill ? 'Local skill failed' : 'Could not get a response from local Ollama'}: ${messageOf(error)}` })
      }
    } finally {
      memoryQueue.current?.resume()
      setStreamed('')
      setPhase('')
      setBusy(false)
      controller.current = null
    }
  }

  async function changeModel(next: string) {
    if (!store) return
    try { await store.setSetting('model', next); setModel(next) }
    catch (error) { setNotice({ kind: 'error', text: `Could not save model selection: ${messageOf(error)}` }) }
  }

  async function changeSkills(enabled: boolean) {
    if (!store) return
    try { await store.setSetting('local_skills', String(enabled)); setSkillsEnabled(enabled) }
    catch (error) { setNotice({ kind: 'error', text: `Could not save skill setting: ${messageOf(error)}` }) }
  }

  async function pauseWake() {
    if (!store) return
    const updated = { ...voiceSettings, wakeEnabled: false }
    setVoiceSettings(updated)
    setVoiceDraft((draft) => ({ ...draft, wakeEnabled: false }))
    try { await store.setSetting('voice_settings', JSON.stringify(updated)) }
    catch (error) { setNotice({ kind: 'error', text: `Wake-word listening is paused, but the setting could not be saved: ${messageOf(error)}` }) }
  }

  async function changeAutostart(enabled: boolean) {
    if (savingAutostart) return
    setSavingAutostart(true)
    try {
      if (enabled) await enableAutostart()
      else await disableAutostart()
      setAutostart(await isAutostartEnabled())
    } catch (error) {
      setNotice({ kind: 'error', text: `Could not change Windows startup setting: ${messageOf(error)}` })
    } finally { setSavingAutostart(false) }
  }

  async function changeMetrics(enabled: boolean) {
    if (!store) return
    try {
      await store.setSetting('latency_metrics', String(enabled))
      metricsEnabledRef.current = enabled
      setMetricsEnabled(enabled)
      if (!enabled) setMeasurements({})
    } catch (error) { setNotice({ kind: 'error', text: `Could not save latency setting: ${messageOf(error)}` }) }
  }

  async function removeSkillItem(kind: 'note' | 'reminder', id: string) {
    if (!store) return
    try {
      if (kind === 'note') { await store.deleteNote(id); setNotes(await store.notes()) }
      else { await store.deleteReminder(id); setReminders(await store.reminders()) }
    } catch (error) { setNotice({ kind: 'error', text: `Could not remove ${kind}: ${messageOf(error)}` }) }
  }

  async function changeAutomaticMemory(enabled: boolean) {
    if (!store) return
    try { await store.setSetting('automatic_memory', String(enabled)); setAutoMemory(enabled) }
    catch (error) { setNotice({ kind: 'error', text: `Could not save memory setting: ${messageOf(error)}` }) }
  }

  async function saveAssistantSettings() {
    if (!store || busy || savingSettings) return
    const result = assistantSettingsSchema.safeParse(settingsDraft)
    if (!result.success) {
      setNotice({ kind: 'error', text: `Could not save assistant settings: ${result.error.issues[0]?.message ?? result.error.message}` })
      return
    }
    setSavingSettings(true)
    try {
      await store.setSetting('assistant_settings', JSON.stringify(result.data))
      setAssistantSettings(result.data)
      setSettingsDraft(result.data)
      setNotice({ kind: 'info', text: 'Assistant settings saved. They apply to new replies.' })
    } catch (error) {
      setNotice({ kind: 'error', text: `Could not save assistant settings: ${messageOf(error)}` })
    } finally { setSavingSettings(false) }
  }

  async function saveVoiceSettings() {
    if (!store || busy || savingVoice) return
    const result = voiceSettingsSchema.safeParse(voiceDraft)
    if (!result.success) {
      setNotice({ kind: 'error', text: `Could not save voice settings: ${result.error.message}` })
      return
    }
    if (result.data.enabled && (!result.data.whisperExecutable || !result.data.whisperModel)) {
      setNotice({ kind: 'error', text: 'Configure the Whisper executable and model before enabling voice.' })
      return
    }
    if (result.data.enabled && result.data.speakReplies && (!result.data.piperExecutable || !result.data.piperModel)) {
      setNotice({ kind: 'error', text: 'Configure the Piper executable and voice model before enabling spoken replies.' })
      return
    }
    if (result.data.enabled && result.data.wakeEnabled && (!result.data.wakePython || !result.data.wakeModel)) {
      setNotice({ kind: 'error', text: 'Configure the wake-word Python executable and ONNX model before enabling wake-word listening.' })
      return
    }
    setSavingVoice(true)
    try {
      await store.setSetting('voice_settings', JSON.stringify(result.data))
      savedVoiceSettings.current = true
      voice.cancelCapture()
      voice.stopSpeech()
      setVoiceSettings(result.data)
      setVoiceDraft(result.data)
      setNotice({ kind: 'info', text: 'Voice settings saved.' })
    } catch (error) {
      setNotice({ kind: 'error', text: `Could not save voice settings: ${messageOf(error)}` })
    } finally { setSavingVoice(false) }
  }

  async function updateMemory(memory: Memory, action: 'save' | 'delete') {
    if (!store || busy) return
    try {
      if (action === 'delete') await store.deleteMemory(memory.id)
      else {
        const value = editId === memory.id ? editText.trim() : memory.text
        if (!value) throw new Error('Memory cannot be empty.')
        await store.updateMemory(memory.id, value, 'saved')
      }
      await refreshMemories(store)
      setEditId(undefined)
    } catch (error) { setNotice({ kind: 'error', text: `Could not update memory: ${messageOf(error)}` }) }
  }

  const selected = conversations.find((item) => item.id === selectedId)
  const pending = memories.filter((memory) => memory.status === 'pending')
  const saved = memories.filter((memory) => memory.status === 'saved')

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-icon"><Brain size={21} /></div><div><strong>{assistantSettings.name}</strong><span>{assistantSettings.subtitle}</span></div></div>
        <button className="new-chat" disabled={busy || !store} onClick={() => { setSelectedId(undefined); setMessages([]); setView('chat'); setDeleteId(undefined) }}><Plus size={18} /> New conversation</button>
        <div className="section-label">YOUR SPACE</div>
        <button className={`side-link ${view === 'chat' ? 'active' : ''}`} onClick={() => setView('chat')}><MessageSquare size={17} /> Conversations <span>{conversations.length}</span></button>
        <button className={`side-link ${view === 'memory' ? 'active' : ''}`} onClick={() => setView('memory')}><Brain size={17} /> Memory <span>{pending.length > 0 ? `${saved.length} saved, ${pending.length} to review` : saved.length}</span></button>
        <button className={`side-link ${view === 'skills' ? 'active' : ''}`} onClick={() => setView('skills')}><ClipboardList size={17} /> Skills <span>{reminders.filter((item) => !item.notified_at).length}</span></button>
        <button className={`side-link ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')}><Settings size={17} /> Settings</button>
        <div className="section-label history-label">RECENT CONVERSATIONS</div>
        <div className="conversation-list">
          {conversations.length === 0 && <p className="empty-sidebar">Your conversations will appear here.</p>}
          {conversations.map((conversation) => <div className={`conversation-row ${selectedId === conversation.id && view === 'chat' ? 'selected' : ''}`} key={conversation.id}>
            <button disabled={busy} className="conversation-name" onClick={() => void selectConversation(conversation.id)} title={conversation.title}><MessageSquare size={15} /><span>{conversation.title}</span></button>
            {deleteId === conversation.id ? <><button className="icon-button danger" title="Confirm deletion" aria-label={`Confirm deleting ${conversation.title}`} onClick={() => void deleteConversation(conversation.id)}><Check size={15} /></button><button className="icon-button" title="Cancel deletion" aria-label="Cancel deletion" onClick={() => setDeleteId(undefined)}><X size={15} /></button></> : <button disabled={busy} className="icon-button delete-chat" title="Delete conversation" aria-label={`Delete ${conversation.title}`} onClick={() => setDeleteId(conversation.id)}><Trash2 size={15} /></button>}
          </div>)}
        </div>
        <div className="sidebar-footer"><ShieldCheck size={18} /><div><strong>{wakeStatus === 'listening' ? 'Microphone listening' : wakeStatus === 'starting' ? 'Starting wake word' : wakeStatus === 'error' ? 'Wake word stopped' : 'Local connection'}</strong><span>{wakeStatus === 'listening' ? 'Wake-word detection is active.' : 'Disable Ollama cloud for offline use.'}</span>{voiceSettings.enabled && voiceSettings.wakeEnabled && <button className="voice-button" type="button" onClick={() => void pauseWake()}>Pause wake word</button>}</div></div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div><div className="eyebrow">{view === 'chat' ? 'YOUR ASSISTANT' : 'YOUR PERSONALIZATION'}</div><h1>{view === 'chat' ? selected?.title ?? 'New conversation' : view === 'memory' ? 'Memory' : view === 'skills' ? 'Skills' : 'Settings'}</h1></div>
          <div className="top-actions">
            <div className="model-select"><span className="online-dot" /><select aria-label="Local model" value={model} disabled={busy || models.length === 0} onChange={(event) => void changeModel(event.target.value)}>{models.length === 0 && <option value="">No model available</option>}{models.map((name) => <option key={name} value={name}>{name}</option>)}</select><ChevronDown size={14} /></div>
            <button className="icon-button refresh" disabled={busy} title="Refresh local models" aria-label="Refresh local models" onClick={() => void refreshModels()}><RefreshCw size={17} /></button>
          </div>
        </header>
        {notice && <div className={`notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}><span>{notice.text}</span><button className="icon-button" aria-label="Dismiss message" onClick={() => setNotice(undefined)}><X size={16} /></button></div>}
        {view === 'chat' ? <div className="chat-layout">
          <div className="transcript" aria-live="polite">
            {messages.length === 0 && !streamed ? <div className="welcome"><div className="welcome-icon"><Brain size={32} /></div><div className="pill"><span className="online-dot" /> LOCAL &amp; PERSONAL</div><h2>How can I help you today?</h2><p>A little help, whenever you need it. Messages are stored here and sent to your local Ollama server.</p><div className="suggestions"><button onClick={() => setInput('Help me plan my day.')}>Help me plan my day <span>↗</span></button><button onClick={() => setInput('Explain something new to me.')}>Explain something new <span>↗</span></button></div></div> : <div className="message-list">
              {messages.map((message) => <div className={`message ${message.role}`} key={message.id}><div className="avatar">{message.role === 'assistant' ? <Brain size={16} /> : 'Y'}</div><div className="message-body"><div className="message-author">{message.role === 'assistant' ? assistantSettings.name : 'You'}</div><div className="message-text">{message.role === 'assistant' ? <MarkdownMessage text={message.content} /> : message.content}</div></div></div>)}
              {(streamed || (busy && phase === 'Thinking locally')) && <div className="message assistant"><div className="avatar"><Brain size={16} /></div><div className="message-body"><div className="message-author">{assistantSettings.name}</div><div className="message-text">{streamed ? <MarkdownMessage text={streamed} /> : <span className="working"><LoaderCircle size={16} /> Thinking locally…</span>}</div></div></div>}
            </div>}
            <div ref={transcriptEnd} />
          </div>
          <div className="composer-wrap"><div className="composer"><textarea aria-label="Your message" placeholder="Ask anything..." value={input} maxLength={3000} disabled={busy || !store} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (voice.capturePhase === 'idle') void sendMessage() } }} rows={2} /><div className="composer-bottom"><span role="status"><LockKeyhole size={13} /> {voice.capturePhase === 'requesting' ? 'Waiting for microphone permission' : voice.capturePhase === 'listening' ? 'Listening locally (30 second limit)' : voice.capturePhase === 'transcribing' ? 'Transcribing locally' : voice.speechPhase === 'preparing' ? 'Preparing speech locally' : voice.speechPhase === 'playing' ? 'Speaking' : busy ? phase : memoryChecks ? 'Checking memories in the background' : 'Only on your device'}</span><div className="voice-actions">
            {voice.speechPhase !== 'idle' && <button className="voice-button" type="button" onClick={voice.stopSpeech}><Volume2 size={16} /> Stop speech</button>}
            {voiceSettings.enabled && (voice.capturePhase === 'listening'
              ? <><button className="voice-button listening" type="button" onClick={() => void voice.finishRecording()}><Square size={14} fill="currentColor" /> Stop &amp; transcribe</button><button className="voice-button" type="button" onClick={voice.cancelCapture}>Cancel</button></>
              : voice.capturePhase !== 'idle'
                ? <button className="voice-button" type="button" onClick={voice.cancelCapture}>Cancel {voice.capturePhase === 'transcribing' ? 'transcription' : 'microphone'}</button>
                : <button className="voice-button" type="button" disabled={busy || !store} onClick={() => void voice.startRecording()}><Mic size={16} /> Listen</button>)}
            {busy ? <button className="send-button stop" title="Stop" aria-label="Stop generation" onClick={() => { controller.current?.abort(); voice.stopSpeech() }}><Square size={16} fill="currentColor" /></button> : <button className="send-button" disabled={!input.trim() || (!model && !(skillsEnabled && parseSkillCommand(input))) || !store || voice.capturePhase !== 'idle'} aria-label="Send message" onClick={() => void sendMessage()}><ArrowUp size={20} /></button>}
          </div></div></div><p className="disclaimer">AI can make mistakes. Check important information. Shift + Enter for a new line.</p></div>
        </div> : view === 'memory' ? <div className="memory-page">
          <div className="memory-intro"><div className="memory-intro-icon"><Brain size={24} /></div><div><h2>A little more personal</h2><p>Useful details help your assistant respond with you in mind. You’re always in control.</p></div></div>
          <div className="setting-card"><div><strong>Automatic memory</strong><p>Look for useful facts in new messages and save non-sensitive preferences. Checks already queued finish after pausing.</p></div><label className="switch"><input type="checkbox" checked={autoMemory} disabled={!store || busy} onChange={(event) => void changeAutomaticMemory(event.target.checked)} /><span /><span className="sr-only">Automatic memory</span></label></div>
          <div className="privacy-note"><CircleHelp size={17} /><span>Detection is imperfect. Potentially sensitive facts are reviewed when detected; uncertain facts are omitted. Chat history can still contain sensitive information. Local data is not encrypted by this app.</span></div>
          {pending.length > 0 && <MemorySection title="Needs your review" subtitle="Potentially sensitive details are not used until you approve them." items={pending} disabled={busy} editId={editId} editText={editText} setEditText={setEditText} startEdit={(item) => { setEditId(item.id); setEditText(item.text) }} cancelEdit={() => setEditId(undefined)} update={updateMemory} />}
          <MemorySection title="Saved memories" subtitle="Edit or remove anything your assistant remembers." items={saved} disabled={busy} editId={editId} editText={editText} setEditText={setEditText} startEdit={(item) => { setEditId(item.id); setEditText(item.text) }} cancelEdit={() => setEditId(undefined)} update={updateMemory} />
          <div className="storage-note"><Database size={16} /> Memories and conversation history are stored separately. Deleting a conversation does not delete memories.</div>
        </div> : view === 'skills' ? <div className="memory-page">
          <div className="memory-intro"><div className="memory-intro-icon"><ClipboardList size={24} /></div><div><h2>Local skills</h2><p>Notes, reminders, and timers stay on this device.</p></div></div>
          <div className="setting-card"><div><strong>Enable local skills</strong><p>Recognized requests run automatically. Existing reminders remain active when this is off.</p></div><label className="switch"><input type="checkbox" checked={skillsEnabled} disabled={!store || busy} onChange={(event) => void changeSkills(event.target.checked)} /><span /><span className="sr-only">Enable local skills</span></label></div>
          <p className="privacy-note">Try “make a note: buy milk”, “show my notes”, “remind me in 5 minutes to stretch”, or “set a timer for 5 minutes”. VEER must be running to notify you; missed reminders appear after reopening. Notification permission is required.</p>
          <section className="memory-section"><div className="section-heading"><h3>Notes <span>{notes.length}</span></h3></div><div className="memory-list">
            {notes.map((item) => <div className="memory-item" key={item.id}><div className="memory-content"><p>{item.text}</p></div><button className="icon-button" aria-label="Delete note" onClick={() => void removeSkillItem('note', item.id)}><Trash2 size={16} /></button></div>)}
            {!notes.length && <div className="empty-memory">No notes yet.</div>}
          </div></section>
          <section className="memory-section"><div className="section-heading"><h3>Reminders and timers <span>{reminders.length}</span></h3></div><div className="memory-list">
            {reminders.map((item) => <div className="memory-item" key={item.id}><div className="memory-content"><p>{item.text}</p><span>{new Date(item.due_at).toLocaleString()}{item.notified_at ? ' · Notification requested' : Date.parse(item.due_at) <= reminderTime ? ' · Due' : ' · Scheduled'}</span></div><button className="icon-button" aria-label="Delete reminder" onClick={() => void removeSkillItem('reminder', item.id)}><Trash2 size={16} /></button></div>)}
            {!reminders.length && <div className="empty-memory">No reminders yet.</div>}
          </div></section>
        </div> : <div className="memory-page">
          <div className="memory-intro"><div className="memory-intro-icon"><Settings size={24} /></div><div><h2>Make your assistant yours</h2><p>Choose its name and how it responds. Changes apply to new replies.</p></div></div>
          <form className="assistant-settings" onSubmit={(event) => { event.preventDefault(); void saveAssistantSettings() }}>
            <label>Name<input value={settingsDraft.name} maxLength={40} required disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, name: event.target.value })} /></label>
            <label>Subtitle<input value={settingsDraft.subtitle} maxLength={80} required disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, subtitle: event.target.value })} /></label>
            <label>Personality<select value={settingsDraft.personality} disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, personality: assistantSettingsSchema.shape.personality.parse(event.target.value) })}><option value="friendly">Friendly</option><option value="witty">Witty</option><option value="calm">Calm</option><option value="professional">Professional</option></select></label>
            <label>Response style<select value={settingsDraft.responseStyle} disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, responseStyle: assistantSettingsSchema.shape.responseStyle.parse(event.target.value) })}><option value="conversational">Conversational</option><option value="direct">Direct</option><option value="formal">Formal</option></select></label>
            <label>Humor<select value={settingsDraft.humor} disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, humor: assistantSettingsSchema.shape.humor.parse(event.target.value) })}><option value="off">Off</option><option value="occasional">Occasional</option><option value="frequent">Frequent</option></select></label>
            <label>Verbosity<select value={settingsDraft.verbosity} disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, verbosity: assistantSettingsSchema.shape.verbosity.parse(event.target.value) })}><option value="concise">Concise</option><option value="balanced">Balanced</option><option value="detailed">Detailed</option></select></label>
            <label className="proactive-setting"><input type="checkbox" checked={settingsDraft.proactive} disabled={!store || busy || savingSettings} onChange={(event) => setSettingsDraft({ ...settingsDraft, proactive: event.target.checked })} /><span>Offer relevant suggestions and follow-up questions in replies</span></label>
            <p>Suggestions are limited to replies; the assistant does not initiate conversations or take actions on its own.</p>
            <div className="settings-actions"><button type="submit" disabled={!store || busy || savingSettings}>Save settings</button><button type="button" disabled={!store || busy || savingSettings} onClick={() => setSettingsDraft(defaultAssistantSettings)}>Reset to defaults</button></div>
          </form>
          <div className="voice-settings-heading"><h3>Local voice</h3><p>Voice is off by default. Recordings are transcribed locally and added to your message for review.</p></div>
          <form className="assistant-settings" onSubmit={(event) => { event.preventDefault(); void saveVoiceSettings() }}>
            <label className="proactive-setting"><input type="checkbox" checked={voiceDraft.enabled} disabled={!store || busy || savingVoice} onChange={(event) => {
              const enabled = event.target.checked
              const enableSpeech = enabled && !savedVoiceSettings.current && !speechDefaultApplied.current
              if (enableSpeech) speechDefaultApplied.current = true
              setVoiceDraft({ ...voiceDraft, enabled, speakReplies: enableSpeech || voiceDraft.speakReplies })
            }} /><span>Enable microphone input</span></label>
            <label className="proactive-setting"><input type="checkbox" checked={voiceDraft.automaticEnd} disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, automaticEnd: event.target.checked })} /><span>Automatically stop recording after speech</span></label>
            <label className="proactive-setting"><input type="checkbox" checked={voiceDraft.autoSend} disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, autoSend: event.target.checked })} /><span>Automatically send voice transcripts when the composer is empty</span></label>
            <label className="proactive-setting"><input type="checkbox" checked={voiceDraft.wakeEnabled} disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, wakeEnabled: event.target.checked })} /><span>Listen locally for the configured wake word</span></label>
            <label className="proactive-setting"><input type="checkbox" checked={voiceDraft.wakeBackground} disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, wakeBackground: event.target.checked })} /><span>Keep listening when VEER is minimized</span></label>
            <label className="proactive-setting"><input type="checkbox" checked={autostart ?? false} disabled={autostart === undefined || savingAutostart} onChange={(event) => void changeAutostart(event.target.checked)} /><span>Start VEER when I sign in to Windows</span></label>
            <label>Wake-word Python executable<input value={voiceDraft.wakePython} placeholder="C:\path\to\python.exe" disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, wakePython: event.target.value })} /></label>
            <label>Wake-word ONNX model<input value={voiceDraft.wakeModel} placeholder="C:\path\to\wake-word.onnx" disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, wakeModel: event.target.value })} /></label>
            <label>Whisper executable<input value={voiceDraft.whisperExecutable} placeholder="C:\path\to\whisper-cli.exe" disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, whisperExecutable: event.target.value })} /></label>
            <label>Whisper model<input value={voiceDraft.whisperModel} placeholder="C:\path\to\ggml-base.en.bin" disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, whisperModel: event.target.value })} /></label>
            <label className="proactive-setting"><input type="checkbox" checked={voiceDraft.speakReplies} disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, speakReplies: event.target.checked })} /><span>Automatically speak replies with Piper when voice is enabled</span></label>
            <label>Piper executable<input value={voiceDraft.piperExecutable} placeholder="C:\path\to\piper.exe" disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, piperExecutable: event.target.value })} /></label>
            <label>Piper voice model<input value={voiceDraft.piperModel} placeholder="C:\path\to\voice.onnx" disabled={!store || busy || savingVoice} onChange={(event) => setVoiceDraft({ ...voiceDraft, piperModel: event.target.value })} /></label>
            <p>Use trusted local executables and models. Microphone permission is requested when you start recording or enable wake-word listening.</p>
            <div className="settings-actions"><button type="submit" disabled={!store || busy || savingVoice}>Save voice settings</button></div>
          </form>
          <div className="voice-settings-heading"><h3>Local latency measurements</h3><p>Optional timing only; no message text is collected. Measurements stay in memory until VEER closes.</p></div>
          <div className="setting-card"><div><strong>Measure response latency</strong><p>Shows the latest 50 timings per category, in milliseconds.</p></div><label className="switch"><input type="checkbox" checked={metricsEnabled} disabled={!store || busy} onChange={(event) => void changeMetrics(event.target.checked)} /><span /><span className="sr-only">Measure response latency</span></label></div>
          {metricsEnabled && <div className="memory-list">{([
            ['transcription', 'End of recording to transcript'],
            ['first-text', 'Send to first text'],
            ['first-speech', 'Send to first audio'],
            ['text-to-speech', 'First text to first audio'],
            ['response', 'Send to response completion'],
            ['memory-delay', 'Memory queue delay'],
          ] as [MetricName, string][]).map(([name, label]) => {
            const summary = summarizeMeasurements(measurements[name] ?? [])
            return <div className="memory-item" key={name}><div className="memory-content"><p>{label}</p><span>{summary ? `${summary.count} samples · median ${Math.round(summary.median)} ms · p95 ${Math.round(summary.p95)} ms` : 'No samples yet'}</span></div></div>
          })}</div>}
        </div>}
      </main>
    </div>
  )
}

type MemorySectionProps = {
  title: string; subtitle: string; items: Memory[]; disabled: boolean; editId?: string; editText: string
  setEditText: (text: string) => void; startEdit: (item: Memory) => void; cancelEdit: () => void
  update: (item: Memory, action: 'save' | 'delete') => Promise<void>
}

function MemorySection({ title, subtitle, items, disabled, editId, editText, setEditText, startEdit, cancelEdit, update }: MemorySectionProps) {
  return <section className="memory-section"><div className="section-heading"><div><h3>{title} <span>{items.length}</span></h3><p>{subtitle}</p></div></div>{items.length === 0 ? <div className="empty-memory">No saved memories yet. Share a preference in a conversation to get started.</div> : <div className="memory-list">{items.map((item) => <div className="memory-item" key={item.id}><div className="memory-dot"><Brain size={15} /></div><div className="memory-content">{editId === item.id ? <input aria-label="Edit memory" disabled={disabled} value={editText} maxLength={240} onChange={(event) => setEditText(event.target.value)} /> : <p>{item.text}</p>}<span>From: {item.source_title}</span></div><div className="memory-actions">{editId === item.id ? <><button disabled={disabled} className="icon-button" aria-label="Save edited memory" title="Save" onClick={() => void update(item, 'save')}><Check size={17} /></button><button disabled={disabled} className="icon-button" aria-label="Cancel edit" onClick={cancelEdit}><X size={17} /></button></> : <>{item.status === 'pending' && <button disabled={disabled} className="approve" onClick={() => void update(item, 'save')}>Approve</button>}<button disabled={disabled} className="icon-button" aria-label="Edit memory" title="Edit memory" onClick={() => startEdit(item)}><Edit3 size={16} /></button><button disabled={disabled} className="icon-button" aria-label={item.status === 'pending' ? 'Reject memory' : 'Delete memory'} title={item.status === 'pending' ? 'Reject' : 'Delete'} onClick={() => void update(item, 'delete')}><Trash2 size={16} /></button></>}</div></div>)}</div>}</section>
}

export default App
