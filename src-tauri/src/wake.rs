use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::Emitter;

struct Session {
  id: String,
  child: Arc<Mutex<Child>>,
  stdin: Arc<Mutex<ChildStdin>>,
  cancelled: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct WakeState(Arc<Mutex<Option<Session>>>);

#[derive(Clone, serde::Serialize)]
struct WakeEvent {
  id: String,
  event: &'static str,
  detail: String,
}

fn validate_id(id: &str) -> Result<(), String> {
  if id.len() != 36 || !id.chars().all(|character| character.is_ascii_hexdigit() || character == '-') {
    return Err("Invalid wake-word session identifier.".into());
  }
  Ok(())
}

#[tauri::command]
pub fn start_wake(app: tauri::AppHandle, state: tauri::State<'_, WakeState>, id: String, executable: String, model: String) -> Result<(), String> {
  validate_id(&id)?;
  for (path, label) in [(&executable, "Python executable"), (&model, "Wake-word model")] {
    if !Path::new(path).is_absolute() || !Path::new(path).is_file() {
      return Err(format!("{label} must be an existing absolute file path."));
    }
  }
  if !model.to_ascii_lowercase().ends_with(".onnx") {
    return Err("The wake-word model must be an ONNX file.".into());
  }
  let mut current = state.0.lock().map_err(|error| error.to_string())?;
  if current.is_some() { return Err("Wake-word listening is already running.".into()); }
  let mut command = Command::new(executable);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x08000000);
  }
  let mut child = command.args(["-u", "-c", include_str!("wake_helper.py"), &model])
    .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
    .spawn().map_err(|error| format!("Could not start the wake-word engine: {error}"))?;
  let stdin = child.stdin.take().ok_or("Could not open wake-word input.")?;
  let stdout = child.stdout.take().ok_or("Could not read wake-word output.")?;
  let stderr = child.stderr.take().ok_or("Could not read wake-word errors.")?;
  let child = Arc::new(Mutex::new(child));
  let cancelled = Arc::new(AtomicBool::new(false));
  *current = Some(Session { id: id.clone(), child: child.clone(), stdin: Arc::new(Mutex::new(stdin)), cancelled: cancelled.clone() });
  drop(current);
  let sessions = state.0.clone();
  thread::spawn(move || {
    let errors = thread::spawn(move || {
      let mut bytes = Vec::new();
      let _ = stderr.take(16_384).read_to_end(&mut bytes);
      String::from_utf8_lossy(&bytes).into_owned()
    });
    for line in BufReader::new(stdout).lines() {
      match line {
        Ok(line) if line == "READY" || line == "WAKE" => {
          let event = if line == "READY" { "ready" } else { "wake" };
          if let Err(error) = app.emit("wake-word", WakeEvent { id: id.clone(), event, detail: String::new() }) {
            log::error!("Could not emit wake-word event: {error}");
          }
        }
        Ok(_) => {}
        Err(error) => { log::error!("Could not read wake-word output: {error}"); break; }
      }
    }
    let status = loop {
      match child.lock().map_err(|error| error.to_string()).and_then(|mut process| process.try_wait().map_err(|error| error.to_string())) {
        Ok(Some(status)) => break Ok(status),
        Ok(None) => thread::sleep(Duration::from_millis(25)),
        Err(error) => break Err(error),
      }
    };
    let detail = errors.join().unwrap_or_else(|_| "Could not read wake-word engine errors.".into());
    if let Ok(mut current) = sessions.lock() {
      if current.as_ref().is_some_and(|session| session.id == id) { *current = None; }
    }
    if !cancelled.load(Ordering::SeqCst) {
      let message = format!("Wake-word engine stopped ({status:?}). {}", detail.trim());
      if let Err(error) = app.emit("wake-word", WakeEvent { id, event: "error", detail: message }) {
        log::error!("Could not emit wake-word failure: {error}");
      }
    }
  });
  Ok(())
}

#[tauri::command]
pub async fn feed_wake(state: tauri::State<'_, WakeState>, id: String, audio: Vec<u8>) -> Result<(), String> {
  validate_id(&id)?;
  if audio.is_empty() || audio.len() > 16_000 || audio.len() % 2 != 0 { return Err("Invalid wake-word audio.".into()); }
  let stdin = {
    let current = state.0.lock().map_err(|error| error.to_string())?;
    let session = current.as_ref().filter(|session| session.id == id).ok_or("Wake-word session is not running.")?;
    session.stdin.clone()
  };
  tauri::async_runtime::spawn_blocking(move || {
    stdin.lock().map_err(|error| error.to_string())?.write_all(&audio)
      .map_err(|error| format!("Could not send microphone audio to wake-word engine: {error}"))
  }).await.map_err(|error| format!("Wake-word audio task failed: {error}"))?
}

fn stop_session(session: Session) -> Result<(), String> {
  session.cancelled.store(true, Ordering::SeqCst);
  let mut child = session.child.lock().map_err(|error| error.to_string())?;
  if child.try_wait().map_err(|error| error.to_string())?.is_none() {
    child.kill().map_err(|error| format!("Could not stop wake-word engine: {error}"))?;
  }
  Ok(())
}

#[tauri::command]
pub fn stop_wake(state: tauri::State<'_, WakeState>, id: String) -> Result<(), String> {
  validate_id(&id)?;
  let session = {
    let mut current = state.0.lock().map_err(|error| error.to_string())?;
    if current.as_ref().is_some_and(|session| session.id == id) { current.take() } else { None }
  };
  if let Some(session) = session { stop_session(session)?; }
  Ok(())
}

pub fn stop_all(state: &WakeState) {
  let session = match state.0.lock() {
    Ok(mut current) => current.take(),
    Err(error) => { log::error!("Could not access wake-word session: {error}"); None }
  };
  if let Some(session) = session {
    if let Err(error) = stop_session(session) { log::error!("{error}"); }
  }
}
