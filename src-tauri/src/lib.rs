use tauri_plugin_sql::{Migration, MigrationKind};
use tauri::Manager;

mod voice;
mod wake;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let migrations = vec![
    Migration {
      version: 1,
      description: "create local assistant storage",
      sql: include_str!("migration.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 2,
      description: "create local skill storage",
      sql: include_str!("skills-migration.sql"),
      kind: MigrationKind::Up,
    },
  ];
  tauri::Builder::default()
    .manage(voice::VoiceJobs::default())
    .manage(wake::WakeState::default())
    .invoke_handler(tauri::generate_handler![voice::transcribe_voice, voice::synthesize_voice, voice::cancel_voice, wake::start_wake, wake::feed_wake, wake::stop_wake])
    .on_window_event(|window, event| {
      if matches!(event, tauri::WindowEvent::Destroyed) {
        wake::stop_all(&window.state::<wake::WakeState>());
      }
    })
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_autostart::Builder::new().build())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_sql::Builder::default().add_migrations("sqlite:assistant.db", migrations).build())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
