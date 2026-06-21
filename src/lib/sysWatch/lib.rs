// src-tauri/src/lib.rs
mod registry;

pub fn run() {
  tauri::Builder::default()
    .manage(registry::api::RegistryOpState::default())
    .invoke_handler(tauri::generate_handler![
      registry::api::registry_snapshot,
      registry::api::registry_diff,
      registry::api::registry_apply_cleanup,
      registry::api::registry_undo_cleanup,
      registry::api::registry_cancel_op
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
