# VEER

A Windows desktop assistant with local Ollama chat, opt-in local voice, conversation history, and user-controlled memory. Online news and weather and camera recognition are not included.

## Requirements

- Windows, Node.js, Rust, Microsoft C++ build tools, and Microsoft Edge WebView2. See the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows).
- [Ollama](https://ollama.com/) running on `127.0.0.1:11434`, with a locally installed model. The app prefers `lfm3:1.7b` if present; select another installed model in the top bar. Models need to fit available memory and may respond slowly on CPU.
- An internet connection for the initial development dependencies and any model downloads. Normal chat uses the local Ollama endpoint.

### Disable Ollama cloud features

The app sends requests only to the loopback Ollama endpoint, disables HTTP redirects, and filters model names marked as cloud. **Ollama is a separate program** and can itself use cloud features, so configure it for local-only operation before using private data. Follow [Ollama's local-only instructions](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features): set `disable_ollama_cloud` in its `server.json` or set `OLLAMA_NO_CLOUD=1`, then restart Ollama. Do not select or create aliases for cloud-backed models. The app cannot verify the server's configuration.

Ollama normally binds to localhost; ensure your Ollama server is not exposed to the network. The app does not download models, send telemetry, use Vercel's cloud, or contact news or weather providers.

## Run from source

After installing the prerequisites, open PowerShell in this directory:

```powershell
npm install
npm run tauri dev
```

For a release executable:

```powershell
npm run tauri build -- --no-bundle
```

The executable is written under `src-tauri\target\release`. Keep Ollama running separately. If no model is displayed, start Ollama, install a local model using Ollama, then use the refresh button in the app. If the local model cannot answer or memory extraction fails, the app displays an error and preserves the conversation.

Chat requests ask Ollama to disable model reasoning so the output budget is available for the answer. Long responses that reach the model's output limit are continued automatically up to two times. If the answer still cannot finish or generation fails, the app keeps any partial response and marks it incomplete. Continuation is best-effort and may repeat or omit text depending on the local model.

Assistant replies render Markdown, including code blocks, lists, and tables; user messages remain plain text. For privacy, model-generated links are shown as text and images are not loaded automatically. Conversation history remains stored as the original text.

## Local voice

Voice is off until enabled in **Settings**. Install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and a GGML Whisper model, plus [Piper](https://github.com/OHF-Voice/piper1-gpl) and an ONNX voice and its matching `.onnx.json` configuration. Download the models separately and review their licenses. For a pip-installed Piper, enter its virtual environment's `Scripts\python.exe` (or `Scripts\piper.exe`); otherwise enter the standalone Piper executable.

Enter the absolute paths for both executables and models in Settings, enable microphone input, and save. In a new setup, spoken replies are selected by default and require Piper; uncheck the option if you only want microphone input. Existing saved preferences are preserved. Press **Listen** to request microphone permission and start recording; **Stop & transcribe** ends recording and places the transcript in the composer for review. Recording automatically stops after 30 seconds. Settings can instead stop recording after a speech pause and automatically send the transcript; when a draft or response is already in progress, the transcript is left for review. Pause detection is based on microphone volume and may be unreliable in noise. **Cancel** stops recording or transcription, and **Stop speech** stops Piper or playback.

When automatic spoken replies are enabled, VEER starts speaking completed sentences while the rest of the reply is still being generated, and prepares the next sentence while the current one plays. Code blocks and inline code are omitted from speech; the complete response remains visible as text. Stop speech clears queued audio, and stopping generation also stops speech. Speech speed depends on the local model, Piper, and your hardware.

Whisper uses a temporary WAV file in the operating system's temporary directory, removed after transcription or cancellation. A crash or forced termination may leave it behind; temporary files and storage are not encrypted by the app. Piper audio is held in memory. Transcripts are saved as conversation history only when sent. Configured executables run locally with the current user's permissions: use trusted, offline tools and models. Windows microphone permissions must allow the app.

### Optional wake word

Wake-word listening is off by default. It uses [openWakeWord](https://github.com/dscripka/openWakeWord) locally and requires a separately installed Python environment and ONNX model. Its code is Apache-2.0; its included pretrained models are CC BY-NC-SA 4.0, so review their terms before using them. To try the English “hey jarvis” model, run these one-time setup commands from the repository directory:

```powershell
py -m venv "$env:LOCALAPPDATA\VEER\wake"
& "$env:LOCALAPPDATA\VEER\wake\Scripts\python.exe" -m pip install -r wake-requirements.txt
& "$env:LOCALAPPDATA\VEER\wake\Scripts\python.exe" -c "import openwakeword.utils; openwakeword.utils.download_models(['hey_jarvis'])"
```

In Settings, enter the virtual environment's `Scripts\python.exe` and its `Lib\site-packages\openwakeword\resources\models\hey_jarvis_v0.1.onnx`, enable voice and wake-word listening, and save. The first launch may take time while the local engine loads. The sidebar indicates when the microphone is listening and offers **Pause wake word**. After the wake phrase, pause briefly, then speak; VEER stops after silence and sends the transcript automatically unless there is a draft or response in progress.

Wake-word listening while minimized and launching VEER at Windows sign-in are separate opt-in settings. Closing VEER stops listening; startup does not keep it running after exit. The microphone is processed locally and wake audio is not saved by VEER. Detection can be wrong, especially in noise. A wake phrase can interrupt speech when the microphone reports echo cancellation; otherwise interruption is disabled during playback. Echo cancellation is imperfect: headphones reduce accidental self-activation, and the stop button remains available. Review automatic actions and pause listening when privacy or false activations are a concern.

## Local skills

Open **Skills** and enable local skills to run explicit requests automatically. The supported forms are `make a note: buy milk`, `show my notes`, `remind me in 5 minutes to stretch`, and `set a timer for 5 minutes`. Use numeric seconds, minutes, hours, or days; durations range from one second to 365 days. Other wording is not guaranteed to run a skill. Notes and reminders can be deleted in Skills.

Reminders and timers are stored locally and checked approximately every five seconds while VEER is running, including after sleep or restart. If VEER is closed at the due time, it checks overdue reminders when reopened; it cannot notify while closed. Previously scheduled reminders remain active if skill execution is disabled. VEER requests Windows notification permission when creating a reminder. If permission is denied or later revoked, due reminders remain visible in Skills. Notifications do not contain the reminder text. Notification delivery depends on Windows, and an app crash at the time of notification can prevent delivery. Windows notifications may require an installed app; the development executable may show a different application name or icon.

## Assistant settings

Open **Settings** to choose the assistant's name, subtitle, personality, response style, humor, and verbosity. Enable proactive suggestions if you want relevant suggestions or follow-up questions within replies. This does not start conversations, schedule tasks, or perform actions on its own. Save to apply changes to new replies; **Reset to defaults** updates the form and takes effect when saved.

Settings are stored locally in the same unencrypted database as conversations. They guide the selected model, but local models may not follow every preference consistently. If saved settings are invalid, the app reports the problem and uses defaults until valid settings are saved.

Settings also offers optional local latency measurements for transcription, first text, first audio, response completion, and memory-queue delay. It displays the latest 50 timings per category, with sample counts, median, and p95. Timings are kept in memory only, cleared when disabled or when VEER closes, and contain no message text. Compare the same hardware and models under similar cold/warm conditions; results vary with contention.

## Using memory

- New messages are saved locally. When automatic memory is on, a local model proposes facts in the background after each completed response, including coding preferences; you can continue chatting while checks are queued. Starting another message pauses pending checks and interrupts an extraction in progress, retrying it after the foreground reply; a memory save already in progress finishes. Memories may not be available to an immediately following reply, and Ollama may still take time to stop interrupted work. Pausing automatic memory affects new messages; already queued checks continue. Closing the app cancels unfinished checks, which are not resumed automatically.
- The app auto-saves only conservatively classified preference or hobby statements grounded in the user's text. It can recognize some first-person typos and restore certain technology-name punctuation to the original wording. Potentially sensitive facts are placed in the review list; uncertain facts and detected secrets are omitted. These improvements do not scan previous conversations.
- Open **Memory** to pause automatic memory, review suggestions, or edit and delete saved facts. Pending suggestions do not prevent new memories from being saved; the sidebar shows both saved and review counts. Saved facts can be supplied as context in future conversations; pending facts are not.
- Detection and the model are imperfect: sensitive information can be misclassified, facts may be missed, and model-generated answers can be wrong. Inspect your memories and avoid sharing secrets.
- Deleting a conversation deletes its messages but **does not delete memories** derived from it. Delete those separately in Memory. A memory's source label retains the date of the conversation, not its text.
- Conversation history is separate from extracted memory and may contain sensitive information even if automatic memory is paused or a suggestion is rejected.

## Local data and privacy

The SQLite database is `assistant.db` in the Tauri application configuration directory, typically `%APPDATA%\com.localassistant.desktop`. It is **not encrypted by the app**. Windows account permissions help restrict access, but administrators, other software with sufficient access, backups, and device compromise can expose it. Back up or delete the database only when the app is closed, and consider any SQLite sidecar files and backup copies as well. Deletion in the app does not remove existing backups or guarantee secure erasure.

Local models and conversation history have practical limits. The assistant passes a bounded recent transcript and selected memories to the model, so it may not recall every earlier detail. Memory extraction is intentionally conservative and may skip valid facts.

Memory selection uses meaningful shared words, so unrelated memories are not added to ordinary replies when no words match. Explicit broad recall questions such as “What do you remember about me?” can include up to eight saved memories. This is not semantic search: a question about “sports” may not match a memory about cricket. A recent message can still be available through the conversation context before its background memory check finishes. Synthetic retrieval cases are in `tests\fixtures\memory-evaluation.json`.

## Verification

```powershell
npm run test
npm run lint
npm run build
```

`npm run test` uses Node's built-in SQLite module, which may display an experimental-feature warning in Node 22.
