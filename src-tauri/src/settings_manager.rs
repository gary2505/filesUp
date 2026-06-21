/*
 * FILE: src-tauri/src/settings_manager.rs
 * USED BY: lib.rs (registered as Tauri commands)
 * PURPOSE: Generic per-module settings + session persistence.
 *          Each module gets its own {module}-settings.json and {module}-session.json
 *          in %APPDATA%\filesUP (same folder as settings.json, via dirs::config_dir()+filesUP).
 * TRIGGER: Frontend calls load_module_settings / save_module_settings / load_module_session / save_module_session
 * EVENT FLOW: Frontend invoke → resolve path → read/write JSON file → return Value or ()
 * FUNCTIONS: load_module_settings, save_module_settings, reset_module_settings,
 *            load_module_session, save_module_session
 * CRITICAL: Atomic write via temp+rename. Path is always app_config_dir/{module}-{type}.json.
 */

use serde_json::Value;
use std::{fs, io::Write, path::PathBuf};

// 🔍 SEARCH: "module-settings-path" - resolve {module}-settings.json under %APPDATA%\filesUP (same as settings.json)
fn module_path(module: &str, kind: &str) -> Result<PathBuf, String> {
    let dir = dirs::config_dir()
        .map(|mut p| { p.push("filesUP"); p })
        .ok_or_else(|| "Cannot resolve config dir".to_string())?;
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(dir.join(format!("{}-{}.json", module, kind)))
}

fn read_json_or_null(path: &PathBuf) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(Value::Null)
}

fn write_json(path: &PathBuf, data: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    // 🔍 SEARCH: "atomic-write-tmp-rename" - safe write: write temp then rename
    let temp = path.with_extension("tmp");
    let mut f = fs::File::create(&temp).map_err(|e| e.to_string())?;
    f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&temp, path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn load_module_settings(module: String) -> Result<Value, String> {
    // 🔍 SEARCH: "load-module-settings" - read {module}-settings.json, return null if missing
    let path = module_path(&module, "settings")?;
    Ok(read_json_or_null(&path))
}

#[tauri::command]
pub fn save_module_settings(module: String, data: Value) -> Result<(), String> {
    // 🔍 SEARCH: "save-module-settings" - write {module}-settings.json atomically
    let path = module_path(&module, "settings")?;
    write_json(&path, &data)
}

#[tauri::command]
pub fn reset_module_settings(module: String) -> Result<(), String> {
    // 🔍 SEARCH: "reset-module-settings" - delete {module}-settings.json (defaults take over on next load)
    let path = module_path(&module, "settings")?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn load_module_session(module: String) -> Result<Value, String> {
    // 🔍 SEARCH: "load-module-session" - read {module}-session.json, return null if missing
    let path = module_path(&module, "session")?;
    Ok(read_json_or_null(&path))
}

// 🔍 SEARCH: "reset-all-module-data" - delete ALL module settings+session files for FULL RESET
// CRITICAL for next agent:
// 1) Preserves settings.json (handled by legacy_reset_settings which keeps theme/language)
// 2) Deletes known module files: drawing, pdf, preview, core, db1hub, popular-font-family
// 3) Also deletes userIcons.json and pinned_windows.json (standalone files)
#[tauri::command]
pub fn reset_all_module_data() -> Result<(), String> {
    let modules = [
        ("drawing", "settings"),
        ("pdf", "session"),
        ("preview", "session"),
        ("core", "session"),
        ("core", "settings"),
        ("db1hub", "session"),
        ("db1hub", "settings"),
        ("popular-font-family", "settings"),
    ];
    for (module, kind) in &modules {
        if let Ok(path) = module_path(module, kind) {
            if path.exists() {
                let _ = fs::remove_file(&path); // best-effort
            }
        }
    }
    // Also remove standalone files that live in the same dir
    let standalone = ["userIcons.json", "userIcons.json.backup", "pinned_windows.json", "folder_stats_cache_v2.json"];
    if let Some(dir) = dirs::config_dir().map(|mut p| { p.push("filesUP"); p }) {
        for name in &standalone {
            let path = dir.join(name);
            if path.exists() {
                let _ = fs::remove_file(&path);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn save_module_session(module: String, data: Value) -> Result<(), String> {
    // 🔍 SEARCH: "save-module-session" - write {module}-session.json atomically
    let path = module_path(&module, "session")?;
    write_json(&path, &data)
}
