/*
 * ====================================================================
 * FilesUP - Basic Commands & Directory Operations
 * ====================================================================
 *
 * PURPOSE: Basic system commands and directory listing (with date issues)
 * USED BY:
 *   - Most frontend panels: FileViewPanel, NavigableFileViewPanel, MyPCPanel
 *   - FolderTreePanel, MainPanels for directory contents
 *   - Window management operations
 *
 * TRIGGER: Multiple frontend invoke() calls
 *
 * EVENT FLOW:
 * 1. Frontend calls various basic commands
 * 2. Window operations manipulate Tauri windows
 * 3. get_directory_contents() reads filesystem
 * 4. File CRUD operations modify filesystem
 *
 * FUNCTIONS:
 * System: greet(), get_home_dir(), get_pinned_config_path()
 * Window: minimize_window(), maximize_window(), close_window(), is_maximized()
 * Directory: get_directory_contents() ✅ FIXED DATE FORMAT
 * File Ops: read_file_content(), write_file_content(), create_directory()
 * File Management: delete_item(), rename_item(), copy_file()
 *
 * ✅ RESOLVED - DATE FORMAT CONSISTENCY:
 * get_directory_contents() now returns dates as Option<i64> milliseconds
 * Uses existing to_millis() utility for consistent date handling
 *
 * STATUS: ✅ ACTIVE (Fixed date handling)
 * DUPLICATIONS: ❌ Still overlaps with fs.rs::list_dir() for directory listing
 * ISSUES: Date format issue resolved - both commands now use milliseconds
 *
 * NOTE: Both get_directory_contents() and list_dir() now use compatible formats
 * ====================================================================
 */

use crate::util::to_millis;
use tauri::Window; // ✅ Use existing proven date conversion utility
use std::path::Path;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrImageLineResult {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrImageDetailedResult {
    pub text: String,
    pub image_width: u32,
    pub image_height: u32,
    pub lines: Vec<OcrImageLineResult>,
}

#[cfg(windows)]
fn ocr_image_data_windows(bytes: &[u8]) -> Result<OcrImageDetailedResult, String> {
    use std::io::Write;
    use std::process::Command;

    let mut image_file = tempfile::Builder::new()
        .prefix("filesup-ocr-")
        .suffix(".png")
        .tempfile()
        .map_err(|e| format!("ocr_tempfile_create_failed: {}", e))?;
    image_file
        .write_all(bytes)
        .map_err(|e| format!("ocr_tempfile_write_failed: {}", e))?;

    let image_path = image_file.path().to_string_lossy().replace('"', "``\"");
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime

function Await-WinRt([object]$Operation, [Type]$ResultType) {{
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod }} |
        Select-Object -First 1
    if ($null -eq $asTask) {{
        throw 'windows_ocr_astask_missing'
    }}
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    return $task.GetAwaiter().GetResult()
}}

$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType=WindowsRuntime]

$file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync("{0}")) ([Windows.Storage.StorageFile])
$stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {{
    throw 'windows_ocr_engine_unavailable'
}}
$result = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = @($result.Lines | ForEach-Object {{
    $line = $_
    $words = @($line.Words | ForEach-Object {{
        $rect = $_.BoundingRect
        [pscustomobject]@{{
            text = $_.Text
            x = [double]$rect.X
            y = [double]$rect.Y
            width = [double]$rect.Width
            height = [double]$rect.Height
        }}
    }})
    if ($words.Count -gt 0) {{
        $minX = ($words | Measure-Object -Property x -Minimum).Minimum
        $minY = ($words | Measure-Object -Property y -Minimum).Minimum
        $maxX = ($words | ForEach-Object {{ $_.x + $_.width }} | Measure-Object -Maximum).Maximum
        $maxY = ($words | ForEach-Object {{ $_.y + $_.height }} | Measure-Object -Maximum).Maximum
        [pscustomobject]@{{
            text = $line.Text
            x = [double]$minX
            y = [double]$minY
            width = [double]($maxX - $minX)
            height = [double]($maxY - $minY)
        }}
    }} elseif (-not [string]::IsNullOrWhiteSpace($line.Text)) {{
        [pscustomobject]@{{
            text = $line.Text
            x = 0.0
            y = 0.0
            width = [double]$bitmap.PixelWidth
            height = [double]$bitmap.PixelHeight
        }}
    }}
}})
$payload = [pscustomobject]@{{
    text = $result.Text
    imageWidth = [int]$bitmap.PixelWidth
    imageHeight = [int]$bitmap.PixelHeight
    lines = $lines
}}
$payload | ConvertTo-Json -Compress -Depth 6
"#,
        image_path
    );

    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-STA",
            "-Command",
            &script,
        ])
        .output()
        .map_err(|e| format!("windows_ocr_launch_failed: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let details = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if details.is_empty() {
            "windows_ocr_failed".to_string()
        } else {
            format!("windows_ocr_failed: {}", details)
        });
    }

    let stdout = String::from_utf8(output.stdout)
        .map_err(|e| format!("windows_ocr_utf8_failed: {}", e))?;
    serde_json::from_str::<OcrImageDetailedResult>(stdout.trim())
        .map_err(|e| format!("windows_ocr_json_failed: {}", e))
}

#[cfg(windows)]
fn ocr_image_bytes_windows(bytes: &[u8]) -> Result<String, String> {
    ocr_image_data_windows(bytes).map(|result| result.text.trim().to_string())
}

fn seed_file_dialog_from_suggested_path(
    mut dialog: rfd::FileDialog,
    suggested_path: Option<String>,
) -> rfd::FileDialog {
    if let Some(suggested_path) = suggested_path {
        let trimmed = suggested_path.trim();
        if !trimmed.is_empty() {
            let suggested = Path::new(trimmed);
            if suggested.is_dir() {
                dialog = dialog.set_directory(suggested);
            } else if let Some(parent) = suggested.parent() {
                if !parent.as_os_str().is_empty() {
                    dialog = dialog.set_directory(parent);
                }
                if let Some(file_name) = suggested.file_name().and_then(|value| value.to_str()) {
                    dialog = dialog.set_file_name(file_name);
                }
            }
        }
    }

    dialog
}

/// Check if a path exists
#[tauri::command]
pub fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// Basic greeting command for testing
#[tauri::command]
pub fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

/// Get the user's home directory
#[tauri::command]
pub fn get_home_dir() -> String {
    dirs::home_dir()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|| "Unknown".to_string())
}

/// Get the pinned configuration path
#[tauri::command]
pub fn get_pinned_config_path() -> String {
    dirs::config_dir()
        .map(|mut path| {
            path.push("filesUP");
            path.push("pinned.json");
            path.to_string_lossy().to_string()
        })
        .unwrap_or_else(|| "pinned.json".to_string())
}

/// Legacy settings commands for backwards compatibility
#[tauri::command]
pub fn read_settings() -> Result<String, String> {
    // Legacy format - return JSON string instead of Settings struct
    let settings_path = dirs::config_dir()
        .map(|mut path| {
            path.push("filesUP");
            path.push("settings.json");
            path
        })
        .ok_or("Could not determine config directory")?;

    if settings_path.exists() {
        std::fs::read_to_string(settings_path)
            .map_err(|e| format!("Failed to read settings: {}", e))
    } else {
        // Return default settings as JSON string
        Ok(r#"{"theme": "system", "language": "en"}"#.to_string())
    }
}

#[tauri::command]
pub async fn write_settings(settings: String) -> Result<(), String> {
    // Legacy format - accept JSON string
    let settings_path = dirs::config_dir()
        .map(|mut path| {
            path.push("filesUP");
            path.push("settings.json");
            path
        })
        .ok_or("Could not determine config directory")?;

    // Spawn background task - don't block Tauri event loop
    tokio::spawn(async move {
        // Ensure parent directory exists
        if let Some(parent) = settings_path.parent() {
            if let Err(e) = tokio::fs::create_dir_all(parent).await {
                eprintln!("[Settings] Failed to create config directory: {}", e);
                return;
            }
        }

        if let Err(e) = tokio::fs::write(&settings_path, settings).await {
            eprintln!("[Settings] Failed to write settings: {}", e);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn legacy_reset_settings() -> Result<(), String> {
    // Reset to default settings
    let default_settings = r#"{"theme": "system", "language": "en"}"#;
    write_settings(default_settings.to_string()).await
}

#[tauri::command]
pub fn get_settings_path() -> String {
    dirs::config_dir()
        .map(|mut path| {
            path.push("filesUP");
            path.push("settings.json");
            path.to_string_lossy().to_string()
        })
        .unwrap_or_else(|| "settings.json".to_string())
}

/// Window management commands
#[tauri::command]
pub fn minimize_window(window: Window) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn maximize_window(window: Window) {
    let _ = window.maximize();
}

#[tauri::command]
pub fn unmaximize_window(window: Window) {
    let _ = window.unmaximize();
}

#[tauri::command]
pub fn close_window(window: Window) {
    let _ = window.close();
}

#[tauri::command]
pub fn is_maximized(window: Window) -> bool {
    window.is_maximized().unwrap_or(false)
}

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct DirectoryEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: u64,
    pub modified: Option<i64>,
}

/// File system navigation commands
#[tauri::command]
pub fn get_directory_contents(path: String) -> Result<Vec<DirectoryEntry>, String> {
    use std::fs;

    let entries = fs::read_dir(&path).map_err(|e| format!("Failed to read directory: {}", e))?;

    let mut result = Vec::new();

    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to read entry: {}", e))?;
        let metadata = entry
            .metadata()
            .map_err(|e| format!("Failed to read metadata: {}", e))?;

        let file_name = entry.file_name().to_string_lossy().to_string();
        let file_path = entry.path().to_string_lossy().to_string();

        let modified = metadata.modified().ok().and_then(to_millis);

        // 📅 DATE DEBUG: Log date extraction for get_directory_contents (now using milliseconds)
        if result.len() < 3 || modified.is_none() {
            // eprintln!("📅 [DATE-DEBUG-GET-DIR] File: {} → modified: {:?} (milliseconds since epoch)", file_name, modified);
        }

        result.push(DirectoryEntry {
            name: file_name,
            path: file_path,
            is_directory: metadata.is_dir(),
            size: metadata.len(),
            modified,
        });
    }

    // Sort: directories first, then files, alphabetically
    result.sort_by(|a, b| match (a.is_directory, b.is_directory) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(result)
}

/// File content operations
#[tauri::command]
pub fn read_file_content(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
pub fn write_file_content(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| format!("Failed to write file: {}", e))
}

/// Save base64-encoded bytes to a file (used by Enhance panel to export filtered PNG).
#[tauri::command]
pub fn save_file_base64(path: String, base64_data: String) -> Result<(), String> {
    use std::io::Write;
    let bytes = base64_decode(&base64_data)
        .map_err(|e| format!("Bad base64: {}", e))?;
    let mut f = std::fs::File::create(&path)
        .map_err(|e| format!("Cannot create file: {}", e))?;
    f.write_all(&bytes).map_err(|e| format!("Write failed: {}", e))
}

#[tauri::command]
pub fn ocr_image_base64(base64_data: String) -> Result<String, String> {
    let bytes = base64_decode(&base64_data).map_err(|e| format!("Bad base64: {}", e))?;

    #[cfg(windows)]
    {
        ocr_image_bytes_windows(&bytes)
    }

    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("ocr_unsupported_platform".to_string())
    }
}

#[tauri::command]
pub fn ocr_image_base64_detailed(base64_data: String) -> Result<OcrImageDetailedResult, String> {
    let bytes = base64_decode(&base64_data).map_err(|e| format!("Bad base64: {}", e))?;

    #[cfg(windows)]
    {
        ocr_image_data_windows(&bytes)
    }

    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("ocr_unsupported_platform".to_string())
    }
}

#[tauri::command]
pub fn pick_open_image_path(suggested_path: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new()
        .add_filter("Images", &["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "ico"]);

    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    Ok(dialog
        .pick_file()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_open_pdf_path(window: Window, suggested_path: Option<String>) -> Result<Option<String>, String> {
    // 🔍 SEARCH: "pick_open_pdf_path" | "pdf file dialog"
    // CRITICAL for next agent:
    // 1) Keep the PDF extension filter strict so merge/insert only offer valid source files.
    // 2) Keep the dialog parent bound to the current window on Windows.
    // 3) Do-not-break rule: preserve Result<Option<String>, String> so frontend cancel handling stays trivial.
    let mut dialog = rfd::FileDialog::new().add_filter("PDF Documents", &["pdf"]);
    dialog = dialog.set_parent(&window);
    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    Ok(dialog
        .pick_file()
        .map(|path| path.to_string_lossy().to_string()))
}

// 🔍 SEARCH: "pick_insert_file_path" | "insert file dialog pdf image"
// CRITICAL for next agent:
// 1) Accepts PDF + raster images only — no DOCX/XLSX (no LibreOffice on target machines).
// 2) Parent window binding prevents dialog appearing behind Tauri window on Windows.
// 3) Do-not-break rule: cancel returns Ok(None), never an Err.
#[tauri::command]
pub fn pick_insert_file_path(window: Window, suggested_path: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new()
        .add_filter("PDF & Images", &["pdf", "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"]);
    dialog = dialog.set_parent(&window);
    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    Ok(dialog
        .pick_file()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_save_image_path(
    window: Window,
    suggested_path: Option<String>,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    // 🔍 SEARCH: "pick_save_image_path" | "image save dialog"
    // CRITICAL for next agent:
    // 1) Keep the filter image-focused because PDF convert currently exports PNG snapshots.
    // 2) Seed both directory and filename so repeated page exports stay predictable.
    // 3) Do-not-break rule: keep cancel as Result<Option<String>, String> with None, not an error.
    let default_file_name = default_name
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("page-export.png");
    let mut dialog = rfd::FileDialog::new()
        .add_filter("PNG Images", &["png"])
        .set_file_name(default_file_name);
    dialog = dialog.set_parent(&window);
    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    Ok(dialog
        .save_file()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_save_pdf_path(
    window: Window,
    suggested_path: Option<String>,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    // 🔍 SEARCH: "pick_save_pdf_path" | "pdf save dialog"
    // CRITICAL for next agent:
    // 1) Use save_file because merge/insert/compress exports are destination-producing flows.
    // 2) Seed both the directory and default filename so derived PDF exports stay predictable.
    // 3) Do-not-break rule: keep the return type nullable because user-cancel is a normal path, not an error.
    let default_file_name = default_name
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("document.pdf");
    let mut dialog = rfd::FileDialog::new()
        .add_filter("PDF Documents", &["pdf"])
        .set_file_name(default_file_name);
    dialog = dialog.set_parent(&window);
    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    Ok(dialog
        .save_file()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_save_text_path(
    window: Window,
    suggested_path: Option<String>,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    // 🔍 SEARCH: "pick_save_text_path" | "text save dialog"
    // CRITICAL for next agent:
    // 1) Keep this filtered to plain text because PDF text extraction currently exports .txt snapshots.
    // 2) Seed both directory and default filename so repeated text exports stay predictable.
    // 3) Do-not-break rule: keep cancel as Result<Option<String>, String> with None, not an error.
    let default_file_name = default_name
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("document.txt");
    let mut dialog = rfd::FileDialog::new()
        .add_filter("Text Documents", &["txt"])
        .set_file_name(default_file_name);
    dialog = dialog.set_parent(&window);
    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    Ok(dialog
        .save_file()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_sqlite_database_path(
    window: Window,
    suggested_path: Option<String>,
    create_mode: Option<bool>,
) -> Result<Option<String>, String> {
    // 🔍 SEARCH: "pick_sqlite_database_path" | "sqlite file dialog"
    // CRITICAL for next agent:
    // 1) keep SQLite extension filter (.db/.sqlite/.sqlite3)
    // 2) create_mode=true must use save_file; false must use pick_file
    // 3) suggested_path seeds initial directory + filename when available
    let mut dialog = rfd::FileDialog::new()
        .add_filter("SQLite Databases", &["db", "sqlite", "sqlite3"])
        .set_file_name("database.db");

    // 🔍 SEARCH: "sqlite dialog parent window" | "invalid window handle"
    // CRITICAL for next agent:
    // 1) keep dialog parent bound to current Tauri window on Windows
    // 2) prevents PostMessage invalid-handle spam when user cancels picker
    // 3) keep return shape Result<Option<String>, String> unchanged
    dialog = dialog.set_parent(&window);

    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);

    let selected = if create_mode.unwrap_or(false) {
        dialog.save_file()
    } else {
        dialog.pick_file()
    };

    Ok(selected.map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_folder_dialog(
    window: Window,
    suggested_path: Option<String>,
) -> Result<Option<String>, String> {
    // 🔍 SEARCH: "pick_folder_dialog" | "folder picker dialog"
    // CRITICAL for next agent:
    // 1) Uses rfd::FileDialog::pick_folder — no extension filter needed for directories
    // 2) Binds to window parent on Windows to avoid invalid-handle PostMessage spam
    // 3) Returns None on cancel, not an error
    let mut dialog = rfd::FileDialog::new();
    dialog = dialog.set_parent(&window);
    dialog = seed_file_dialog_from_suggested_path(dialog, suggested_path);
    Ok(dialog.pick_folder().map(|p| p.to_string_lossy().to_string()))
}

/// Minimal base64 decoder (no external crate needed for ASCII alphabet).
fn base64_decode(s: &str) -> Result<Vec<u8>, &'static str> {
    const TABLE: &[u8; 128] = b"\
        \xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\
        \xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\
        \xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\x3e\xff\xff\xff\x3f\
        \x34\x35\x36\x37\x38\x39\x3a\x3b\x3c\x3d\xff\xff\xff\x00\xff\xff\
        \xff\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b\x0c\x0d\x0e\
        \x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\xff\xff\xff\xff\xff\
        \xff\x1a\x1b\x1c\x1d\x1e\x1f\x20\x21\x22\x23\x24\x25\x26\x27\x28\
        \x29\x2a\x2b\x2c\x2d\x2e\x2f\x30\x31\x32\x33\xff\xff\xff\xff\xff";
    let s = s.trim_end_matches('=');
    let mut out = Vec::with_capacity(s.len() * 3 / 4 + 1);
    let bytes = s.as_bytes();
    let mut i = 0;
    while i + 3 < bytes.len() {
        let (a, b, c, d) = (bytes[i], bytes[i+1], bytes[i+2], bytes[i+3]);
        if a > 127 || b > 127 || c > 127 || d > 127 { return Err("non-ascii"); }
        let (va, vb, vc, vd) = (TABLE[a as usize], TABLE[b as usize], TABLE[c as usize], TABLE[d as usize]);
        if va == 0xff || vb == 0xff || vc == 0xff || vd == 0xff { return Err("invalid char"); }
        out.push((va << 2) | (vb >> 4));
        out.push(((vb & 0xf) << 4) | (vc >> 2));
        out.push(((vc & 0x3) << 6) | vd);
        i += 4;
    }
    let rem = bytes.len() - i;
    if rem == 2 {
        let (a, b) = (bytes[i], bytes[i+1]);
        if a > 127 || b > 127 { return Err("non-ascii"); }
        let (va, vb) = (TABLE[a as usize], TABLE[b as usize]);
        if va == 0xff || vb == 0xff { return Err("invalid char"); }
        out.push((va << 2) | (vb >> 4));
    } else if rem == 3 {
        let (a, b, c) = (bytes[i], bytes[i+1], bytes[i+2]);
        if a > 127 || b > 127 || c > 127 { return Err("non-ascii"); }
        let (va, vb, vc) = (TABLE[a as usize], TABLE[b as usize], TABLE[c as usize]);
        if va == 0xff || vb == 0xff || vc == 0xff { return Err("invalid char"); }
        out.push((va << 2) | (vb >> 4));
        out.push(((vb & 0xf) << 4) | (vc >> 2));
    }
    Ok(out)
}

/// File system operations
#[tauri::command]
pub fn create_directory(path: String) -> Result<(), String> {
    std::fs::create_dir_all(&path).map_err(|e| format!("Failed to create directory: {}", e))
}

#[tauri::command]
pub fn delete_item(path: String) -> Result<(), String> {
    let path_obj = std::path::Path::new(&path);

    if path_obj.is_dir() {
        std::fs::remove_dir_all(&path).map_err(|e| format!("Failed to delete directory: {}", e))
    } else {
        std::fs::remove_file(&path).map_err(|e| format!("Failed to delete file: {}", e))
    }
}

#[tauri::command]
pub fn rename_item(old_path: String, new_path: String) -> Result<serde_json::Value, String> {
    std::fs::rename(&old_path, &new_path).map_err(|e| format!("Failed to rename item: {}", e))?;

    Ok(serde_json::json!({
        "success": true,
        "message": "Item renamed successfully"
    }))
}

#[tauri::command]
pub fn copy_file(source: String, destination: String) -> Result<(), String> {
    std::fs::copy(&source, &destination).map_err(|e| format!("Failed to copy file: {}", e))?;
    Ok(())
}
