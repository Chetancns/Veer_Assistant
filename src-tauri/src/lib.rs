use tauri_plugin_sql::{Migration, MigrationKind};

mod voice;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let migrations = vec![Migration {
    version: 1,
    description: "create local assistant storage",
    sql: include_str!("migration.sql"),
    kind: MigrationKind::Up,
  }];
  tauri::Builder::default()
    .manage(voice::VoiceJobs::default())
    .invoke_handler(tauri::generate_handler![voice::transcribe_voice, voice::synthesize_voice, voice::cancel_voice])
    .plugin(tauri_plugin_http::init())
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
