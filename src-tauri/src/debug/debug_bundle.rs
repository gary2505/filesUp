//! Centralized event logging system for FilesUp.
//!
//! Writes short, machine-parsable records to `.ai/bundles/latest-log.md`:
//!
//!     <t_ms>|<component>|<event>|<path>|<note>
//!
//! - `t_ms`     - milliseconds since app startup
//! - `component`- logical source (e.g. "DeleteEngine", "ClipboardEngine", "TestRunner")
//! - `event`    - event name (e.g. "TRY_BIN", "BIN_OK", "RESULT", "STEP", "ERROR")
//! - `path`     - file path or logical id
//! - `note`     - single-line extra info (newlines are stripped)
//!
//! This module is used by:
//! - console-hook.ts (frontend logging bridge)
//! - delete_engine.rs
//! - clipboard_engine.rs
//! - test_orchestrator.rs / test_cases.rs
//!
//! Design goals:
//! - Safe to call from multiple threads (single Mutex around the file path).
//! - Never panic in normal operation: failures are logged to stderr.
//! - Idempotent initialization via `OnceCell`.

use once_cell::sync::OnceCell;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Instant,
};

/// Monotonic start time of the application.
static APP_START: OnceCell<Instant> = OnceCell::new();

/// Path to `.ai/bundles/latest-log.md`, protected by a Mutex.
static LOG_FILE: OnceCell<Mutex<PathBuf>> = OnceCell::new();

/// Marker to ensure we truncate the log file only once per process lifetime.
static LOG_TRUNCATED: OnceCell<()> = OnceCell::new();

/// Return (and lazily initialize) the app start instant.
fn app_start() -> Instant {
    *APP_START.get_or_init(Instant::now)
}

/// Return (and lazily initialize) the log file path wrapped in a Mutex.
///
/// This:
/// - Ensures `.ai/bundles` directory exists at PROJECT ROOT (not src-tauri/)
/// - Ensures `.ai/bundles/llog.md` exists
/// - Truncates the log file exactly once per process lifetime
fn log_file() -> &'static Mutex<PathBuf> {
    LOG_FILE.get_or_init(|| {
        // Use ".." to go from src-tauri/ to project root
        let base = PathBuf::from("..").join(".ai").join("bundles");

        if let Err(e) = fs::create_dir_all(&base) {
            eprintln!(
                "[DebugBundle] ❌ failed to create .ai/bundles directory: {e}"
            );
        }

        let file_path = base.join("llog.md");

        // Truncate once at process startup (or on first use)
        LOG_TRUNCATED.get_or_init(|| {
            if let Err(e) = OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&file_path)
            {
                eprintln!(
                    "[DebugBundle] ❌ failed to truncate llog.md on init: {e}"
                );
            } else {
                eprintln!("[DebugBundle] ✅ llog.md initialized");
            }
        });

        Mutex::new(file_path)
    })
}

/// Initialize the debug bundle system.
///
/// This function is safe to call multiple times (idempotent) and is
/// typically invoked from `src-tauri/src/lib.rs` at app startup.
pub fn init() {
    let _ = app_start();
    let _ = log_file();
}

/// Append a short, machine-parsable record to the debug bundle.
///
/// Format:
///
///     <t_ms>|<component>|<event>|<path>|<note>
///
/// - `component`, `event`, `path`, and `note` should be short and single-line.
///   Any embedded newlines will be replaced with spaces.
///
/// This function is safe to call from multiple threads.
pub fn log_event(component: &str, event: &str, path: &Path, note: &str) {
    let elapsed_ms = app_start().elapsed().as_millis();

    let record = format!(
        "{}|{}|{}|{}|{}\n",
        elapsed_ms,
        component.replace('\n', " "),
        event.replace('\n', " "),
        path.to_string_lossy().replace('\n', " "),
        note.replace('\n', " ")
    );

    let guard = match log_file().lock() {
        Ok(g) => g,
        Err(poisoned) => {
            eprintln!("[DebugBundle] ❌ failed to lock log file mutex (poisoned)");
            poisoned.into_inner()
        }
    };

    if let Err(e) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&*guard)
        .and_then(|mut f| f.write_all(record.as_bytes()))
    {
        eprintln!("[DebugBundle] ❌ failed to write debug record: {e}");
    }
}

/// Read the entire log file as a String.
///
/// This is primarily intended for internal tests (`test_cases.rs`) that
/// need to assert on specific events being logged.
pub fn read_all() -> Option<String> {
    let guard = match log_file().lock() {
        Ok(g) => g,
        Err(poisoned) => {
            eprintln!("[DebugBundle] ❌ failed to lock log file mutex in read_all");
            poisoned.into_inner()
        }
    };

    match fs::read_to_string(&*guard) {
        Ok(content) => Some(content),
        Err(e) => {
            eprintln!("[DebugBundle] ❌ failed to read latest-log.md: {e}");
            None
        }
    }
}

/// Clear the current log file on demand (e.g. when user presses "Logs → Refresh").
///
/// This does NOT reset the app start time; timestamps continue from the
/// original `APP_START`. Only the file contents are truncated.
///
/// Returns:
/// - `Ok(())` on success
/// - `Err(String)` with a human-readable error on failure
pub fn clear_for_refresh() -> Result<(), String> {
    let guard = match log_file().lock() {
        Ok(g) => g,
        Err(poisoned) => {
            eprintln!(
                "[DebugBundle] ❌ failed to lock log file mutex in clear_for_refresh"
            );
            poisoned.into_inner()
        }
    };

    match OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&*guard)
    {
        Ok(_) => {
            eprintln!("[DebugBundle] ✅ latest-log.md cleared on refresh");
            Ok(())
        }
        Err(e) => {
            eprintln!("[DebugBundle] ❌ failed to clear latest-log.md on refresh: {e}");
            Err(format!("Failed to clear debug log: {e}"))
        }
    }
}

/// Tauri command to log frontend events to llog.md
/// Allows AI agent to track frontend operations (OperationLock, UI events, etc.)
#[tauri::command]
pub fn log_frontend_event(component: String, event: String, context: String, note: String) {
    log_event(&component, &event, &std::path::PathBuf::from(&context), &note);
}

/// Tauri command to clear/truncate llog.md (dev mode only)
/// Called on refresh/reset to start with clean log
#[tauri::command]
pub fn clear_debug_log() -> Result<(), String> {
    clear_for_refresh()
}
