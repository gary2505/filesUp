// =============================================
// Progress Event Emission
// =============================================
use serde::Serialize;
use tauri::Emitter;

#[derive(Debug, Serialize, Clone)]
pub struct ProgressEvent {
    pub op_id: String,
    pub phase: String, // "scan" | "copy" | "move" | "delete" | "done" | "error"
    pub current: u64,
    pub total: u64,
    pub item: Option<String>, // Use String instead of PathBuf for reliable serialization
    pub message: Option<String>,
}

pub fn emit_progress(app: &tauri::AppHandle, ev: ProgressEvent) {
    // Use app.emit directly (not window-specific, reaches all webviews)
    let _ = app.emit("fu:ops:progress", ev);
}
