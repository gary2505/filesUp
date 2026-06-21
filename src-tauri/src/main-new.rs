// src-tauri/src/main.rs

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod gps_backend;
mod folder_scan;
// mod fs_ops;
// mod delete_ops;
// mod settings;

use gps_backend::{OperationRegistry, OperationSnapshot};
use tauri::State;

#[tauri::command]
fn cancel_file_operation(
    registry: State<'_, OperationRegistry>,
    op_id: String,
) -> Result<(), String> {
    registry.cancel(&op_id);
    Ok(())
}

#[tauri::command]
fn list_active_operations(
    registry: State<'_, OperationRegistry>,
) -> Result<Vec<OperationSnapshot>, String> {
    Ok(registry.list_snapshot())
}

fn main() {
    #[cfg(debug_assertions)]
    {
        env_logger::init();
    }

    tauri::Builder::default()
        .manage(OperationRegistry::default())
        .invoke_handler(tauri::generate_handler![
            cancel_file_operation,
            list_active_operations,
            folder_scan::start_folder_scan,
            // fs_ops::copy_files,
            // fs_ops::delete_files,
            // settings::load_settings,
            // settings::save_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
