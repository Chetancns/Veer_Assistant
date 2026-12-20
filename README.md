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

Enter the absolute paths for both executables and models in Settings, enable microphone input, and save. Optionally enable automatic spoken replies. Press **Listen** to request microphone permission and start recording; **Stop & transcribe** ends recording and places the transcript in the composer for review. Recording automatically stops after 30 seconds. **Cancel** stops recording or transcription, and **Stop speech** stops Piper or playback. Voice does not listen continuously or send a transcript automatically.

Whisper uses a temporary WAV file in the operating system's temporary directory, removed after transcription or cancellation. A crash or forced termination may leave it behind; temporary files and storage are not encrypted by the app. Piper audio is held in memory. Transcripts are saved as conversation history only when sent. Configured executables run locally with the current user's permissions: use trusted, offline tools and models. Windows microphone permissions must allow the app.

## Assistant settings

Open **Settings** to choose the assistant's name, subtitle, personality, response style, humor, and verbosity. Enable proactive suggestions if you want relevant suggestions or follow-up questions within replies. This does not start conversations, schedule tasks, or perform actions on its own. Save to apply changes to new replies; **Reset to defaults** updates the form and takes effect when saved.

Settings are stored locally in the same unencrypted database as conversations. They guide the selected model, but local models may not follow every preference consistently. If saved settings are invalid, the app reports the problem and uses defaults until valid settings are saved.

## Using memory

- New messages are saved locally. When automatic memory is on, a local model proposes facts in the background after each completed response, including coding preferences; you can continue chatting while checks are queued. Memories appear after their checks finish and may not be available to an immediately following reply. Ollama may still queue requests or respond more slowly while sharing local resources. Pausing automatic memory affects new messages; already queued checks continue. Closing the app cancels unfinished checks, which are not resumed automatically.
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
