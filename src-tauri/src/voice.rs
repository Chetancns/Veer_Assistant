use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_FILE: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub struct VoiceJobs(Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>);

struct Job {
  id: String,
  jobs: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
  cancelled: Arc<AtomicBool>,
}

impl Job {
  fn new(jobs: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>, id: String) -> Result<Self, String> {
    if id.len() != 36 || !id.chars().all(|character| character.is_ascii_hexdigit() || character == '-') {
      return Err("Invalid voice job identifier.".into());
    }
    let cancelled = jobs.lock().map_err(|error| error.to_string())?.entry(id.clone())
      .or_insert_with(|| Arc::new(AtomicBool::new(false))).clone();
    Ok(Self { id, jobs, cancelled })
  }
}

impl Drop for Job {
  fn drop(&mut self) {
    match self.jobs.lock() {
      Ok(mut jobs) => { jobs.remove(&self.id); }
      Err(error) => log::error!("Could not clear voice job: {error}"),
    }
  }
}

#[tauri::command]
pub fn cancel_voice(jobs: tauri::State<'_, VoiceJobs>, job_id: String) -> Result<(), String> {
  if job_id.len() != 36 || !job_id.chars().all(|character| character.is_ascii_hexdigit() || character == '-') {
    return Err("Invalid voice job identifier.".into());
  }
  let mut jobs = jobs.0.lock().map_err(|error| error.to_string())?;
  if jobs.len() >= 256 && !jobs.contains_key(&job_id) { return Err("Too many voice jobs.".into()); }
  jobs.entry(job_id).or_insert_with(|| Arc::new(AtomicBool::new(false))).store(true, Ordering::SeqCst);
  Ok(())
}

struct TemporaryAudio(PathBuf);

impl Drop for TemporaryAudio {
  fn drop(&mut self) {
    if let Err(error) = fs::remove_file(&self.0) {
      log::warn!("Could not remove temporary voice audio: {error}");
    }
  }
}

fn local_file(path: &str, description: &str) -> Result<(), String> {
  let path = Path::new(path);
  if !path.is_absolute() || !path.is_file() {
    return Err(format!("{description} must be an existing absolute file path."));
  }
  Ok(())
}

fn temporary_audio(audio: &[u8]) -> Result<TemporaryAudio, String> {
  let timestamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|error| error.to_string())?.as_nanos();
  let path = std::env::temp_dir().join(format!(
    "veer-voice-{}-{timestamp}-{}.wav",
    std::process::id(), NEXT_FILE.fetch_add(1, Ordering::Relaxed)
  ));
  let mut file = OpenOptions::new().write(true).create_new(true).open(&path)
    .map_err(|error| format!("Could not create temporary recording: {error}"))?;
  let temporary = TemporaryAudio(path);
  file.write_all(audio).map_err(|error| format!("Could not write temporary recording: {error}"))?;
  Ok(temporary)
}

fn configure_command(command: &mut Command) {
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x08000000);
  }
}

fn failure(name: &str, output: &std::process::Output) -> String {
  let detail = String::from_utf8_lossy(&output.stderr);
  let detail: String = detail.chars().rev().take(1000).collect::<String>().chars().rev().collect();
  format!("{name} failed ({}): {}", output.status, detail.trim())
}

fn run_process(mut command: Command, input: Option<String>, job: &Job) -> Result<std::process::Output, String> {
  if job.cancelled.load(Ordering::SeqCst) { return Err("Voice operation cancelled.".into()); }
  command.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
  let mut child = command.spawn().map_err(|error| format!("Could not start voice engine: {error}"))?;
  let stdout = child.stdout.take().ok_or("Could not read voice engine output.")?;
  let stderr = child.stderr.take().ok_or("Could not read voice engine errors.")?;
  let read_stdout = thread::spawn(move || {
    let mut bytes = Vec::new();
    stdout.take(100_000_001).read_to_end(&mut bytes).map(|_| bytes)
  });
  let read_stderr = thread::spawn(move || {
    let mut bytes = Vec::new();
    stderr.take(1_000_001).read_to_end(&mut bytes).map(|_| bytes)
  });
  let write_input = input.map(|text| {
    let mut stdin = child.stdin.take().expect("piped stdin");
    thread::spawn(move || stdin.write_all(text.as_bytes()))
  });
  let status = loop {
    if job.cancelled.load(Ordering::SeqCst) {
      child.kill().map_err(|error| format!("Could not stop voice engine: {error}"))?;
      child.wait().map_err(|error| format!("Could not wait for voice engine: {error}"))?;
      let _ = read_stdout.join();
      let _ = read_stderr.join();
      if let Some(writer) = write_input { let _ = writer.join(); }
      return Err("Voice operation cancelled.".into());
    }
    match child.try_wait() {
      Ok(Some(status)) => break status,
      Ok(None) => thread::sleep(Duration::from_millis(25)),
      Err(error) => {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("Could not wait for voice engine: {error}"));
      }
    }
  };
  let stdout = read_stdout.join().map_err(|_| "Voice output reader failed.")?.map_err(|error| error.to_string())?;
  let stderr = read_stderr.join().map_err(|_| "Voice error reader failed.")?.map_err(|error| error.to_string())?;
  if let Some(writer) = write_input {
    writer.join().map_err(|_| "Voice input writer failed.")?.map_err(|error| format!("Could not send text to Piper: {error}"))?;
  }
  if stdout.len() > 100_000_000 || stderr.len() > 1_000_000 { return Err("Voice engine output exceeded its limit.".into()); }
  Ok(std::process::Output { status, stdout, stderr })
}

fn pcm_to_wav(pcm: Vec<u8>, sample_rate: u32) -> Result<Vec<u8>, String> {
  if pcm.is_empty() || pcm.len() % 2 != 0 || !(8000..=192000).contains(&sample_rate) || pcm.len() > u32::MAX as usize - 36 {
    return Err("Piper returned invalid audio or sample rate.".into());
  }
  let length = pcm.len() as u32;
  let mut wav = Vec::with_capacity(pcm.len() + 44);
  wav.extend_from_slice(b"RIFF");
  wav.extend_from_slice(&(36 + length).to_le_bytes());
  wav.extend_from_slice(b"WAVEfmt ");
  wav.extend_from_slice(&16_u32.to_le_bytes());
  wav.extend_from_slice(&1_u16.to_le_bytes());
  wav.extend_from_slice(&1_u16.to_le_bytes());
  wav.extend_from_slice(&sample_rate.to_le_bytes());
  wav.extend_from_slice(&(sample_rate * 2).to_le_bytes());
  wav.extend_from_slice(&2_u16.to_le_bytes());
  wav.extend_from_slice(&16_u16.to_le_bytes());
  wav.extend_from_slice(b"data");
  wav.extend_from_slice(&length.to_le_bytes());
  wav.extend_from_slice(&pcm);
  Ok(wav)
}

#[tauri::command]
pub async fn transcribe_voice(jobs: tauri::State<'_, VoiceJobs>, job_id: String, executable: String, model: String, audio: Vec<u8>) -> Result<String, String> {
  let jobs = jobs.0.clone();
  tauri::async_runtime::spawn_blocking(move || transcribe(Job::new(jobs, job_id)?, executable, model, audio))
    .await.map_err(|error| format!("Whisper task failed: {error}"))?
}

fn transcribe(job: Job, executable: String, model: String, audio: Vec<u8>) -> Result<String, String> {
    local_file(&executable, "Whisper executable")?;
    local_file(&model, "Whisper model")?;
    if audio.len() < 46 || audio.len() > 2_000_044 || &audio[..4] != b"RIFF" {
      return Err("Invalid or oversized recording.".into());
    }
    let temporary = temporary_audio(&audio)?;
    let mut command = Command::new(executable);
    configure_command(&mut command);
    command.args(["-m", &model, "-f"]).arg(&temporary.0).args(["-nt", "-np"]);
    let output = run_process(command, None, &job)?;
    if !output.status.success() { return Err(failure("Whisper", &output)); }
    let text = String::from_utf8(output.stdout).map_err(|error| format!("Invalid Whisper output: {error}"))?;
    let text = text.trim();
    if text.is_empty() { return Err("Whisper did not detect any speech. Try again.".into()); }
    Ok(text.to_owned())
}

#[tauri::command]
pub async fn synthesize_voice(jobs: tauri::State<'_, VoiceJobs>, job_id: String, executable: String, model: String, text: String) -> Result<tauri::ipc::Response, String> {
  let jobs = jobs.0.clone();
  tauri::async_runtime::spawn_blocking(move || synthesize(Job::new(jobs, job_id)?, executable, model, text).map(tauri::ipc::Response::new))
    .await.map_err(|error| format!("Piper task failed: {error}"))?
}

fn synthesize(job: Job, executable: String, model: String, text: String) -> Result<Vec<u8>, String> {
    local_file(&executable, "Piper executable")?;
    local_file(&model, "Piper model")?;
    let config_path = format!("{model}.json");
    let config = fs::read(&config_path).map_err(|error| format!("Could not read Piper voice configuration: {error}"))?;
    let config: serde_json::Value = serde_json::from_slice(&config).map_err(|error| format!("Invalid Piper voice configuration: {error}"))?;
    let sample_rate = config.pointer("/audio/sample_rate").and_then(|value| value.as_u64())
      .and_then(|value| u32::try_from(value).ok()).ok_or("Piper voice configuration has no valid sample rate.")?;
    if text.trim().is_empty() || text.len() > 30_000 {
      return Err("Reply is empty or too long for speech.".into());
    }
    let executable_path = Path::new(&executable);
    let venv_python = executable_path.parent().and_then(|scripts| {
      let python = scripts.join("python.exe");
      let venv = scripts.parent()?.join("pyvenv.cfg");
      if executable_path.file_name()?.to_string_lossy().eq_ignore_ascii_case("piper.exe")
        && python.is_file() && venv.is_file() { Some(python) } else { None }
    });
    let program = venv_python.as_deref().unwrap_or(executable_path);
    let mut command = Command::new(program);
    configure_command(&mut command);
    if program.file_name().is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case("python.exe")) {
      command.args(["-m", "piper"]);
    }
    command.args(["-m", &model, "--output-raw"]).env("PYTHONIOENCODING", "utf-8");
    let output = run_process(command, Some(text), &job)?;
    if !output.status.success() { return Err(failure("Piper", &output)); }
    pcm_to_wav(output.stdout, sample_rate)
}

#[cfg(test)]
mod tests {
  use super::{pcm_to_wav, run_process, synthesize, transcribe, Job, VoiceJobs};
  use std::process::Command;
  use std::sync::atomic::Ordering;
  use std::time::{Duration, Instant};

  #[test]
  fn wraps_piper_pcm_in_a_valid_wav() {
    let wav = pcm_to_wav(vec![1, 2, 3, 4], 22050).unwrap();
    assert_eq!(&wav[..4], b"RIFF");
    assert_eq!(u32::from_le_bytes(wav[4..8].try_into().unwrap()), 40);
    assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 22050);
    assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 4);
    assert_eq!(&wav[44..], &[1, 2, 3, 4]);
    assert!(pcm_to_wav(vec![1], 22050).is_err());
    assert!(pcm_to_wav(vec![1, 2], 0).is_err());
  }

  #[test]
  #[ignore = "requires installed local voice engines and test audio"]
  fn runs_installed_local_engines() {
    let variable = |name| std::env::var(name).expect(name);
    let audio = std::fs::read(variable("VEER_TEST_WAV")).unwrap();
    let jobs = VoiceJobs::default();
    let job = || Job::new(jobs.0.clone(), "00000000-0000-4000-8000-000000000000".into()).unwrap();
    let text = transcribe(job(),
      variable("VEER_TEST_WHISPER"), variable("VEER_TEST_WHISPER_MODEL"), audio
    ).unwrap();
    assert!(!text.trim().is_empty());
    let wav = synthesize(job(),
      variable("VEER_TEST_PIPER"), variable("VEER_TEST_PIPER_MODEL"), "Hello, I am VEER.".into()
    ).unwrap();
    assert_eq!(&wav[..4], b"RIFF");
    assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 22050);
    assert!(wav.len() > 44);

    let cancellable = job();
    let cancelled = cancellable.cancelled.clone();
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(300));
      cancelled.store(true, Ordering::SeqCst);
    });
    let mut sleeping = Command::new(variable("VEER_TEST_PYTHON"));
    sleeping.args(["-c", "import time; time.sleep(20)"]);
    let started = Instant::now();
    assert!(run_process(sleeping, None, &cancellable).unwrap_err().contains("cancelled"));
    assert!(started.elapsed() < Duration::from_secs(5));
  }
}
