use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::AppHandle;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PinnedItem {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub locked: bool,
    #[serde(default = "default_checked")]
    pub checked: bool,
}

// Default value for checked field - defaults to true (visible)
fn default_checked() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PinnedListV1 {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub items: Vec<PinnedItem>,
}

// Default version
fn default_version() -> u32 {
    1
}

fn get_pinned_file_path(_app_handle: &AppHandle, os_key: &str) -> Result<PathBuf, String> {
    let dir = dirs::config_dir()
        .map(|mut p| { p.push("filesUP"); p })
        .ok_or_else(|| "Cannot resolve config dir".to_string())?;
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    let filename = format!("pinned_{}.json", os_key);
    Ok(dir.join(filename))
}

fn defaults_json() -> String {
    // Load OS-specific defaults from embedded template files
    match std::env::consts::OS {
        "windows" => include_str!("../templates/pinned_windows.json").to_string(),
        "macos" => include_str!("../templates/pinned_macos.json").to_string(),
        _ => include_str!("../templates/pinned_linux.json").to_string(), // Default to Linux for other Unix-like systems
    }
}

fn expand_home_token(path: &str) -> Result<String, String> {
    if path.contains("${HOME}") {
        match dirs::home_dir() {
            Some(home) => {
                let expanded = path.replace("${HOME}", &home.to_string_lossy());
                // Normalize path separators for the current OS
                let normalized = if cfg!(windows) {
                    expanded.replace('/', "\\")
                } else {
                    expanded.replace('\\', "/")
                };
                Ok(normalized)
            }
            None => Err("Unable to determine home directory".to_string()),
        }
    } else {
        // Still normalize separators for consistency
        let normalized = if cfg!(windows) {
            path.replace('/', "\\")
        } else {
            path.replace('\\', "/")
        };
        Ok(normalized)
    }
}

fn enforce_rules(list: &mut PinnedListV1) {
    // Remove duplicates by path (case-insensitive on Windows)
    let is_windows = std::env::consts::OS == "windows";
    let mut seen_paths = std::collections::HashSet::new();

    list.items.retain(|item| {
        let normalized = if is_windows {
            item.path.to_lowercase().replace('\\', "/")
        } else {
            item.path.replace('\\', "/")
        };

        let normalized = if normalized.len() > 1 && normalized.ends_with('/') {
            &normalized[..normalized.len() - 1]
        } else {
            &normalized
        };

        seen_paths.insert(normalized.to_string())
    });

    // Locked items must be checked
    for item in &mut list.items {
        if item.locked {
            item.checked = true;
        }
    }
}

#[tauri::command]
pub async fn load_pinned_list(
    app_handle: AppHandle,
    os_key: String,
) -> Result<PinnedListV1, String> {
    let file_path = get_pinned_file_path(&app_handle, &os_key)?;

    let content = match fs::read_to_string(&file_path) {
        Ok(content) => content,
        Err(_) => {
            // File doesn't exist, create it with defaults
            let defaults = defaults_json();
            if let Some(parent) = file_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(&file_path, &defaults);
            defaults
        }
    };

    let mut parsed: PinnedListV1 = serde_json::from_str(&content)
        .unwrap_or_else(|_| serde_json::from_str(&defaults_json()).unwrap());

    // Enforce business rules
    enforce_rules(&mut parsed);

    // Expand ${HOME} tokens in paths
    for item in &mut parsed.items {
        match expand_home_token(&item.path) {
            Ok(expanded) => item.path = expanded,
            Err(_) => {
                // Keep original path if expansion fails
            }
        }
    }

    Ok(parsed)
}

#[tauri::command]
pub async fn save_pinned_list(
    app_handle: AppHandle,
    os_key: String,
    mut list: PinnedListV1,
    _is_windows: bool, // For consistency with frontend
) -> Result<(), String> {
    let file_path = get_pinned_file_path(&app_handle, &os_key)?;

    // Enforce business rules before saving
    enforce_rules(&mut list);

    // Serialize and save atomically
    let json = serde_json::to_string_pretty(&list)
        .map_err(|e| format!("Failed to serialize pinned list: {}", e))?;

    // Atomic write using temp file
    let temp_path = file_path.with_extension("tmp");
    fs::write(&temp_path, json).map_err(|e| format!("Failed to write temp file: {}", e))?;

    fs::rename(&temp_path, &file_path).map_err(|e| format!("Failed to move temp file: {}", e))?;

    Ok(())
}

#[tauri::command]
pub async fn validate_pinned_path(path: String) -> Result<bool, String> {
    let expanded = expand_home_token(&path)?;

    if !std::path::Path::new(&expanded).exists() {
        return Err("Folder not found".to_string());
    }

    if !std::path::Path::new(&expanded).is_dir() {
        return Err("This is not a folder".to_string());
    }

    Ok(true)
}
