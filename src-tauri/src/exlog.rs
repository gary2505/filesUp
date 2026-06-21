use std::fs::{create_dir_all, read_to_string, remove_file, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use tauri::{command, AppHandle};

/// Get the multi-OS compatible log directory path
fn get_log_dir(_app_handle: &AppHandle) -> Result<PathBuf, String> {
    let dir = dirs::config_dir()
        .map(|mut p| { p.push("filesUP"); p })
        .ok_or_else(|| "Cannot resolve config dir".to_string())?;

    let log_dir = dir.join("logs");

    // Create the logs directory if it doesn't exist
    create_dir_all(&log_dir).map_err(|e| format!("Could not create logs directory: {}", e))?;

    Ok(log_dir)
}

/// Get the full path for a specific log file
fn get_log_file_path(app_handle: &AppHandle, log_type: &str) -> Result<PathBuf, String> {
    let log_dir = get_log_dir(app_handle)?;
    let filename = match log_type {
        "exception" => "exception_log.txt",
        _ => "app_log.txt",
    };
    Ok(log_dir.join(filename))
}

#[command]
pub fn append_to_ex_log(
    app_handle: AppHandle,
    message: String,
    type_: String,
) -> Result<(), String> {
    // Also log to Tauri plugin log system
    match type_.as_str() {
        "exception" => log::error!("[Frontend Exception] {}", message),
        _ => { /* log::info!("[Frontend Log] {}", message); */ }
    }

    let log_file_path = get_log_file_path(&app_handle, &type_)?;

    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_file_path)
        .map_err(|e| format!("Failed to open log file: {}", e))?;

    let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
    let log_entry = format!("[{}] {}", timestamp, message);

    writeln!(file, "{}", log_entry).map_err(|e| format!("Failed to write to log file: {}", e))?;

    Ok(())
}

#[command]
pub fn read_ex_log(app_handle: AppHandle, type_: String) -> Result<String, String> {
    let log_file_path = get_log_file_path(&app_handle, &type_)?;

    match read_to_string(&log_file_path) {
        Ok(content) => Ok(content),
        Err(e) => {
            if e.kind() == std::io::ErrorKind::NotFound {
                Ok(String::new()) // Return empty string if file doesn't exist yet
            } else {
                Err(format!("Failed to read log file: {}", e))
            }
        }
    }
}

#[command]
pub fn clear_ex_log(app_handle: AppHandle, type_: String) -> Result<(), String> {
    let log_file_path = get_log_file_path(&app_handle, &type_)?;

    match remove_file(&log_file_path) {
        Ok(_) => Ok(()),
        Err(e) => {
            if e.kind() == std::io::ErrorKind::NotFound {
                Ok(()) // File doesn't exist, so it's already "cleared"
            } else {
                Err(format!("Failed to clear log file: {}", e))
            }
        }
    }
}

/// Get the current log directory path (useful for debugging or showing to user)
#[command]
pub fn get_log_directory_path(app_handle: AppHandle) -> Result<String, String> {
    let log_dir = get_log_dir(&app_handle)?;
    Ok(log_dir.to_string_lossy().to_string())
}
