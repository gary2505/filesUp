// src-tauri/src/commands/document.rs
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use uuid::Uuid;

// Security: Validate file paths
fn is_valid_file_path(path: &str) -> bool {
    if path.is_empty() {
        return false;
    }

    // Reject dangerous patterns
    let dangerous_patterns = [
        "..", // Parent directory traversal
        "//", // UNC paths
        "<", ">", "\"", "|", "?", "*", // Invalid filename characters
    ];

    for pattern in &dangerous_patterns {
        if path.contains(pattern) {
            return false;
        }
    }

    // Reject Windows reserved names
    let file_name = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");

    let reserved_names = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];

    !reserved_names
        .iter()
        .any(|&name| file_name.eq_ignore_ascii_case(name))
}

/// Opens an https:// URL in the system default browser.
/// Only allows https:// to prevent arbitrary protocol abuse.
#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    // Security: only allow https URLs
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    // Basic sanity: must parse as a valid URL
    url::Url::parse(&url).map_err(|_| "Invalid URL".to_string())?;

    use std::process::Command;

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn open_in_os(path: String) -> Result<(), String> {
    // Security: Validate file path
    if !is_valid_file_path(&path) {
        return Err("Invalid file path".to_string());
    }

    // Verify file exists
    if !Path::new(&path).exists() {
        return Err("File does not exist".to_string());
    }

    use std::process::Command;

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

// 🔍 SEARCH: "pdf print file os" | "pdf_print_file webview" - opens a dedicated WebView window
// that loads the PDF via file:// URL and triggers window.print() after load.
// CRITICAL for next agent:
// 1) url::Url::from_file_path handles backslash→slash + percent-encoding on all OSes.
// 2) initialization_script is injected before the page parses, so the 'load' listener
//    is always registered in time — even for fast-loading local PDFs.
// 3) Window label must be unique (UUID) — Tauri 2 panics on duplicate labels.
// 4) No auto-close: user closes the print window after the print dialog dismisses.
//    window.close() is blocked in WebView2 unless opened via window.open(); avoid it.
// 5) Both the topbar whole-doc print and thumbnail single-page print call this command.
//    Thumbnail path extracts a temp PDF first, then passes that temp path here.
#[tauri::command]
pub async fn pdf_print_file(app: AppHandle, path: String) -> Result<(), String> {
    if !is_valid_file_path(&path) {
        return Err("Invalid file path".to_string());
    }
    if !Path::new(&path).exists() {
        return Err("File does not exist".to_string());
    }

    // Build a properly-encoded file:// URL — url::Url handles Windows drive letters and spaces.
    let file_url = url::Url::from_file_path(Path::new(&path))
        .map_err(|_| format!("Cannot build file URL for path: {}", path))?
        .to_string();

    // Unique label so multiple prints can be open simultaneously.
    let label = format!("print-{}", Uuid::new_v4());

    // Inject before page load so the 'load' listener is always in place.
    // 800 ms delay gives the PDF viewer time to render before the dialog opens.
    let init_js = r#"
        window.addEventListener('load', function () {
            setTimeout(function () { window.print(); }, 800);
        });
    "#;

    WebviewWindowBuilder::new(
        &app,
        &label,
        WebviewUrl::External(
            file_url.parse().map_err(|e: url::ParseError| format!("URL parse error: {e}"))?,
        ),
    )
    .title("Print PDF")
    .inner_size(900.0, 700.0)
    .center()
    .resizable(true)
    .visible(true)
    .initialization_script(init_js)
    .build()
    .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn open_doc_window(app: AppHandle, path: String) -> Result<String, String> {
    // Security: Validate file path
    if !is_valid_file_path(&path) {
        return Err("Invalid file path".to_string());
    }

    // Verify file exists
    if !Path::new(&path).exists() {
        return Err("File does not exist".to_string());
    }

    let label = format!("doc-{}", Uuid::new_v4());
    let title = Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Document");

    WebviewWindowBuilder::new(
        &app,
        &label,
        WebviewUrl::App("index.html".into()), // the same index; we signal via an event below
    )
    .title(format!("{} — FilesUP", title))
    .inner_size(1100.0, 720.0)
    .center()
    .build()
    .map_err(|e| e.to_string())?;

    // Notify that new window to load the path
    app.emit_to(&label, "doc:open", path)
        .map_err(|e| e.to_string())?;

    Ok(label)
}

#[tauri::command]
pub async fn set_window_visible(
    app: AppHandle,
    label: String,
    visible: bool,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&label) {
        if visible {
            win.show().map_err(|e| e.to_string())?;
        } else {
            win.hide().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn read_file_head(path: String, max_bytes: usize) -> Result<Vec<u8>, String> {
    // Security: Validate file path
    if !is_valid_file_path(&path) {
        return Err("Invalid file path".to_string());
    }

    // Verify file exists and is a file (not directory)
    let file_path = Path::new(&path);
    if !file_path.exists() {
        return Err("File does not exist".to_string());
    }

    if !file_path.is_file() {
        return Err("Path is not a file".to_string());
    }

    use tokio::io::AsyncReadExt;

    let mut f = tokio::fs::File::open(&path)
        .await
        .map_err(|e| e.to_string())?;

    let cap = max_bytes.min(1024 * 1024); // hard guard 1MB
    let mut buf = vec![0u8; cap];
    let n = f.read(&mut buf).await.map_err(|e| e.to_string())?;
    buf.truncate(n);

    Ok(buf)
}
