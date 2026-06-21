/*
 * ====================================================================
 * FilesUP - Settings Management (New System)
 * ====================================================================
 *
 * PURPOSE: Modern settings management with validation and type safety
 * USED BY:
 *   - Frontend settings panels and configuration UI
 *   - Application startup for loading user preferences
 *   - Settings modal and preference dialogs
 *
 * TRIGGER: Frontend calls get_settings(), save_settings(), reset_settings()
 *
 * EVENT FLOW:
 * 1. App startup → get_settings() loads user preferences
 * 2. User changes settings → save_settings() persists to disk
 * 3. Reset option → reset_settings() restores defaults
 *
 * FUNCTIONS:
 * - get_settings(): Load current settings from file or defaults
 * - save_settings(): Persist settings to user data directory
 * - reset_settings(): Reset to default values
 * - get_settings_path_cmd(): Get path to settings file
 *
 * SETTINGS MANAGED:
 * ✅ confirm_delete_files: Confirmation dialogs
 * ✅ show_hidden_files: Hidden file visibility
 * ✅ show_system_files: System file visibility
 * ✅ active_tab_id: Last active tab state
 * ✅ And more user preferences
 *
 * STATUS: ✅ ACTIVE (Modern system - preferred)
 * DUPLICATIONS: ❌ Supersedes legacy settings functions in basic.rs
 * ISSUES: None - This is the correct modern implementation
 *
 * NOTE: This replaced the old read_settings/write_settings functions
 * ====================================================================
 */

use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::PathBuf};

fn default_confirm_delete_files() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct SystemSettings {
    pub show_status_bar_metrics: bool,
    pub cpu_mem_interval_ms: u64,
    pub disk_check_interval_sec: u64,
    pub disk_warn_threshold_percent: u8,
    pub cpu_warn_threshold_percent: u8,
    pub ram_warn_threshold_percent: u8,
}

impl Default for SystemSettings {
    fn default() -> Self {
        Self {
            show_status_bar_metrics: true,
            cpu_mem_interval_ms: 1000,
            disk_check_interval_sec: 60,
            disk_warn_threshold_percent: 95,
            cpu_warn_threshold_percent: 90,
            ram_warn_threshold_percent: 90,
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Settings {
    #[serde(default = "default_confirm_delete_files")]
    pub confirm_delete_files: bool,
    pub show_hidden_files: bool,
    pub show_file_extensions: bool,
    pub show_alternate_data_streams: bool,
    pub show_system_files: bool,
    pub active_tab_id: String,
    pub theme: String,
    pub font_family: String,
    pub language: String,
    pub auto_save: bool,
    pub sidebar_width: u32,
    pub panel_layout: String,
    pub toolbar_position: String,
    pub sidebar_position: String,
    pub show_status_bar: bool,
    pub show_tab_bar_when_only_one_tab: bool,
    pub remember_panel_sizes_per_tab: bool,
    pub show_bookmarks_bar: bool,
    pub sort_by: String,
    pub sort_order: String,
    pub font_size: String,
    pub icon_size: String,
    pub icon_style: String,
    pub folder_icon_color: String,
    pub file_icon_color: String,
    pub row_style: String,
    pub show_icons: bool,
    pub confirm_copy: bool,
    pub confirm_move: bool,
    pub confirm_rename: bool,
    pub double_click_empty_goes_parent: bool,
    pub show_moved_notification: bool,
    pub show_copied_notification: bool,
    pub play_sound_on_error: bool,
    pub auto_refresh: bool,
    pub check_updates: bool,
    pub toast_position: String,
    pub toast_duration_seconds: u32,
    pub toast_color_mode: String,
    pub toast_show_progress_bar: bool,
    pub toast_show_delete_forever: bool,
    pub toast_show_undo_button: bool,
    pub show_row_inline_actions: bool,
    pub smart_primary_row_action: bool,
    pub show_delete_snackbar: bool,
    pub show_copy_paste_snackbar: bool,
    pub show_cut_paste_snackbar: bool,
    pub snackbar_duration: u32,
    pub toast_default_style: String,
    pub show_paste_rename_dialog: bool,
    pub paste_rename_pattern: String,
    pub show_hidden_folders: bool,
    pub show_protected_system_folders: bool,
    pub show_dot_folders: bool,
    pub open_folders_with: String,
    pub open_folders_in_new_tab: bool,
    pub auto_sanitize_names: bool,
    pub enable_custom_icons: bool,
    pub prefer_thumbnails: bool,
    pub show_thumbnails_list_view: bool,
    pub show_thumbnails_details_view: bool,
    pub hide_backup_files: bool,
    pub hide_temporary_files: bool,
    pub hide_os_metadata_files: bool,
    pub hide_version_control_folders: bool,
    pub use_os_icons: bool,
    pub telemetry_enabled: bool,
    pub system_debug_level: u8,
    pub date_format: String,
    pub start_behavior: String,
    pub launch_at_startup: bool,
    pub new_tab_behavior: String,
    pub crash_report_level: String,
    #[serde(default = "default_is_smart_deleting")]
    pub is_smart_deleting: bool,
    #[serde(default = "default_compare_new_color")]
    pub compare_new_color: String,
    #[serde(default = "default_compare_missing_color")]
    pub compare_missing_color: String,
    #[serde(default = "default_compare_modified_color")]
    pub compare_modified_color: String,
    #[serde(default = "default_compare_error_color")]
    pub compare_error_color: String,
    #[serde(default)]
    pub compare_high_contrast: bool,
    #[serde(default)]
    pub clipboard_update_on_unselect: String,
    pub system: SystemSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            confirm_delete_files: default_confirm_delete_files(),
            show_hidden_files: false,
            show_file_extensions: true,
            show_alternate_data_streams: false,
            show_system_files: false,
            active_tab_id: "1".to_string(),
            theme: "light".to_string(),
            font_family: "system-ui".to_string(),
            language: "en".to_string(),
            auto_save: true,
            sidebar_width: 250,
            panel_layout: "treeLeftPreviewRight".to_string(),
            toolbar_position: "left".to_string(),
            sidebar_position: "left".to_string(),
            show_status_bar: true,
            show_tab_bar_when_only_one_tab: false,
            remember_panel_sizes_per_tab: true,
            show_bookmarks_bar: true,
            sort_by: "name".to_string(),
            sort_order: "asc".to_string(),
            font_size: "medium".to_string(),
            icon_size: "medium".to_string(),
            icon_style: "filled".to_string(),
            folder_icon_color: "".to_string(),
            file_icon_color: "".to_string(),
            row_style: "zebra".to_string(),
            show_icons: true,
            confirm_copy: false,
            confirm_move: true,
            confirm_rename: false,
            double_click_empty_goes_parent: true,
            show_moved_notification: true,
            show_copied_notification: true,
            play_sound_on_error: false,
            auto_refresh: true,
            check_updates: true,
            toast_position: "center".to_string(),
            toast_duration_seconds: 6,
            toast_color_mode: "manual".to_string(),
            toast_show_progress_bar: true,
            toast_show_delete_forever: true,
            toast_show_undo_button: true,
            show_row_inline_actions: true,
            smart_primary_row_action: true,
            show_delete_snackbar: true,
            show_copy_paste_snackbar: true,
            show_cut_paste_snackbar: true,
            snackbar_duration: 3,
            toast_default_style: "warning".to_string(),
            show_paste_rename_dialog: true,
            paste_rename_pattern: "os-default".to_string(),
            show_hidden_folders: false,
            show_protected_system_folders: false,
            show_dot_folders: false,
            open_folders_with: "double-click".to_string(),
            open_folders_in_new_tab: false,
            auto_sanitize_names: true,
            enable_custom_icons: false,
            prefer_thumbnails: false,
            show_thumbnails_list_view: true,
            show_thumbnails_details_view: true,
            hide_backup_files: true,
            hide_temporary_files: true,
            hide_os_metadata_files: true,
            hide_version_control_folders: true,
            use_os_icons: false,
            telemetry_enabled: true,
            system_debug_level: 3,
            date_format: "YYYY-MM-DD".to_string(),
            start_behavior: "lastSession".to_string(),
            launch_at_startup: false,
            new_tab_behavior: "home".to_string(),
            crash_report_level: "crashOnly".to_string(),
            is_smart_deleting: default_is_smart_deleting(),
            compare_new_color: "#10b981".to_string(),
            compare_missing_color: "#6b7280".to_string(),
            compare_modified_color: "#f59e0b".to_string(),
            compare_error_color: "#ef4444".to_string(),
            compare_high_contrast: true,
            clipboard_update_on_unselect: "ask".to_string(),
            system: SystemSettings::default(),
        }
    }
}

fn default_is_smart_deleting() -> bool {
    true
}

fn default_compare_new_color() -> String {
    "#10b981".to_string()
}

fn default_compare_missing_color() -> String {
    "#6b7280".to_string()
}

fn default_compare_modified_color() -> String {
    "#f59e0b".to_string()
}

fn default_compare_error_color() -> String {
    "#ef4444".to_string()
}

fn settings_path(_app: &tauri::AppHandle) -> tauri::Result<PathBuf> {
    let dir = dirs::config_dir()
        .map(|mut p| { p.push("filesUP"); p })
        .ok_or_else(|| tauri::Error::Io(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "Cannot resolve config dir",
        )))?;
    // Ensure directory exists
    if !dir.exists() {
        fs::create_dir_all(&dir)?;
    }
    Ok(dir.join("settings.json"))
}

fn read_settings_file(path: &PathBuf) -> Option<Settings> {
    match fs::read_to_string(path) {
        Ok(s) => serde_json::from_str::<Settings>(&s).ok(),
        Err(_) => None,
    }
}

fn write_settings_file(path: &PathBuf, settings: &Settings) -> tauri::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| {
        tauri::Error::Io(std::io::Error::new(
            std::io::ErrorKind::Other,
            format!("serde: {e}"),
        ))
    })?;

    // Atomic write: write to temp file then rename
    let temp_path = path.with_extension("tmp");
    let mut f = fs::File::create(&temp_path)?;
    f.write_all(json.as_bytes())?;
    f.sync_all()?;
    drop(f);

    // Atomic rename
    fs::rename(&temp_path, path)?;
    Ok(())
}

/// Merge loaded JSON with defaults to tolerate missing keys.
fn merge_with_defaults(loaded: Settings) -> Settings {
    // Since we have a complete struct, just return loaded
    // In future versions with optional fields, this is where we'd merge
    loaded
}

#[tauri::command]
pub fn get_settings(app: tauri::AppHandle) -> Result<Settings, String> {
    let path = settings_path(&app).map_err(|e| e.to_string())?;
    let defaults = Settings::default();
    let merged = match read_settings_file(&path) {
        Some(s) => merge_with_defaults(s),
        None => defaults.clone(),
    };

    // If file was missing, persist defaults immediately (self-healing)
    if !path.exists() {
        write_settings_file(&path, &merged).map_err(|e| e.to_string())?;
    }
    Ok(merged)
}

#[tauri::command]
pub fn save_settings(app: tauri::AppHandle, new_settings: Settings) -> Result<Settings, String> {
    let path = settings_path(&app).map_err(|e| e.to_string())?;

    // Validate settings before saving
    if new_settings.sidebar_width < 150 || new_settings.sidebar_width > 500 {
        return Err("Invalid sidebar width: must be between 150-500".to_string());
    }

    if !["xs", "small", "medium", "large", "xl"].contains(&new_settings.font_size.as_str()) {
        return Err("Invalid font size: must be xs, small, medium, large, or xl".to_string());
    }

    if !["1", "2", "3", "4"].contains(&new_settings.active_tab_id.as_str()) {
        return Err("Invalid tab ID: must be 1-4".to_string());
    }

    if !["center", "bottom-right", "top-right"].contains(&new_settings.toast_position.as_str()) {
        return Err("Invalid toast position".to_string());
    }

    if !(1..=10).contains(&new_settings.toast_duration_seconds) {
        return Err("Invalid toast duration: must be 1-10 seconds".to_string());
    }

    if !["accent", "manual"].contains(&new_settings.toast_color_mode.as_str()) {
        return Err("Invalid toast color mode".to_string());
    }

    write_settings_file(&path, &new_settings).map_err(|e| e.to_string())?;
    Ok(new_settings)
}

#[tauri::command]
pub fn reset_settings(app: tauri::AppHandle) -> Result<Settings, String> {
    let path = settings_path(&app).map_err(|e| e.to_string())?;
    let defaults = Settings::default();

    // Create backup before reset
    if path.exists() {
        let backup_path = path.with_extension("bak");
        let _ = fs::copy(&path, &backup_path); // Ignore backup errors
    }

    write_settings_file(&path, &defaults).map_err(|e| e.to_string())?;
    Ok(defaults)
}

#[tauri::command]
pub fn get_settings_path_cmd(app: tauri::AppHandle) -> Result<String, String> {
    let path = settings_path(&app).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}
