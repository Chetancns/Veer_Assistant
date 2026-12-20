Local AI assistant: milestone plan

## Goal and approach

Build a user-controlled Windows desktop assistant, one milestone at a time. The first milestone is offline text chat with persistent conversation history and automatically managed memory. Use Tauri, TypeScript, the Vercel AI SDK, local Ollama, and SQLite. No cloud AI, accounts, remote telemetry, or external services in this milestone. Development dependencies and any model not already installed require a one-time internet connection; normal use should work offline.

The workspace is currently empty. Node.js and Ollama are available. Ollama lists `qwen3:4b` and `lfm3:1.7b` locally; Rust/Cargo were not found on PATH. Confirm the Windows C++ build tools and WebView2 prerequisites before implementation and explain any setup needed.

## Milestone 1: local text assistant with memory

1. **Foundation and setup**
   - Scaffold a Tauri desktop app with a TypeScript UI and a minimal, maintainable component structure. Use Node.js for development/build tooling; do not introduce a Node server or sidecar unless a verified technical requirement makes it necessary.
   - Configure the Vercel AI SDK's OpenAI-compatible provider to talk only to Ollama's loopback endpoint. Evaluate the Tauri HTTP plugin as the SDK's custom fetch transport and verify chat and streamed responses work in the packaged app. Restrict HTTP permissions and content security policy to the minimum needed, with no cloud fallback.
   - Use Tauri's SQLite integration for local data, schema migrations, and parameterized queries. Keep data in the app's local configuration directory, separate from source files.
   - Test `qwen3:4b` on this CPU and use `lfm3:1.7b` as an available smaller alternative if performance is impractical. Expose which model is in use and provide a simple way to select an installed local model. Do not promise a response-speed target without measuring it.

2. **Chat and conversation history**
   - Create a modern, accessible desktop interface with a conversation list, new conversation action, chat transcript, message input, streamed response, and clear loading, cancellation, and error states.
   - Save multiple conversations and messages locally; reopen and delete conversations. Deleting a conversation deletes its messages but does not delete separately saved memories; explain this distinction in the UI.
   - Show actionable feedback if Ollama is unavailable or the selected model is missing. Keep saved data intact when generation fails.

3. **User-controlled automatic memory**
   - Extract candidate useful facts from user messages using the local model; validate structured output, avoid duplicates, and use relevant saved memories as context for later chats. Keep memory distinct from conversation history and handle limited model context explicitly.
   - Automatically save only conservatively classified non-sensitive facts. Ask for approval before saving facts identified as potentially sensitive; omit uncertain facts rather than auto-saving them. Never intentionally save credentials or secrets as memories. Explain that detection is imperfect and that conversation history may still contain sensitive text.
   - Provide a clear memory view with source/provenance where available, review of pending suggestions, edit and delete controls, and a switch to pause automatic memory. Make extraction errors visible without losing the conversation. Deleted or rejected memories should not silently reappear merely by reprocessing old messages.
   - Treat extracted memories as untrusted data rather than instructions. Limit stored/injected memory to what is needed and preserve user edits.

4. **Validation and documentation**
   - Cover persistence, restart/reopen, deletion semantics, memory approval/edit/delete and deduplication, malformed model output, and Ollama/model failure paths with focused tests.
   - Run the applicable TypeScript checks, tests, and Tauri build. Manually verify a real local chat and cross-conversation memory after restarting the app, and verify offline behavior with internet access disabled while Ollama remains available locally.
   - Document prerequisites, startup and model selection, data location, backup/deletion behavior, troubleshooting, and privacy limitations. Data is unencrypted at the application level and relies on the Windows account/device security; administrators, backups, and other software with sufficient access may still read it.

## Later milestones, planned separately

- **Milestone 2: local voice.** Add opt-in microphone input, local speech-to-text, and local text-to-speech with visible listening and stop controls. Select speech models after measuring this hardware.
- **Milestone 3: news and weather.** Add explicitly enabled internet-connected tools, location/provider consent and clear citations or timestamps. Define providers, credentials, and network permissions separately.
- **Milestone 4: optional camera recognition.** Design explicit camera permission, an on/off indicator, enrollment, local biometric handling, deletion, and threat/privacy safeguards before implementing. No camera access or recognition in milestone 1.

## Considerations

- Local models can be slow or inaccurate, especially on CPU; automatic extraction and sensitivity detection cannot guarantee correctness or privacy. Make saved memories inspectable and editable.
- Tauri requires Rust, Microsoft C++ build tools and WebView2 on Windows. The chosen Tauri plugins currently require a sufficiently recent Rust toolchain.
- Conversation deletion and memory deletion are independent by user choice; deleting one does not erase the other, backups, or previously created copies.
- Implement only milestone 1 after approval; revisit the scope and technical choices of each later milestone independently.

## Execution todos

1. Establish prerequisites and scaffold the desktop app.
2. Implement and verify the local model connection.
3. Implement local conversations and the chat experience.
4. Implement conservative automatic memory and user controls.
5. Test, document, and verify offline end-to-end behavior.