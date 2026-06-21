// =============================================
// Clipboard State Management (In-Memory)
// =============================================
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum ClipKind {
    Copy,
    Cut,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipItem {
    pub path: PathBuf,
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
pub struct Clipboard {
    pub kind: Option<ClipKind>,
    pub items: Vec<ClipItem>,
}

#[derive(Clone)]
pub struct ClipboardState(pub Arc<Mutex<Clipboard>>);

impl ClipboardState {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(Clipboard::default())))
    }
}

#[tauri::command]
pub fn clip_set(
    state: tauri::State<ClipboardState>,
    kind: ClipKind,
    items: Vec<String>,
) -> Result<(), String> {
    let mut guard = state.0.lock();
    guard.kind = Some(kind);
    guard.items = items
        .into_iter()
        .map(|s| ClipItem {
            path: PathBuf::from(s),
        })
        .collect();
    Ok(())
}

#[tauri::command]
pub fn clip_get(state: tauri::State<ClipboardState>) -> Result<Clipboard, String> {
    Ok(state.0.lock().clone())
}

#[tauri::command]
pub fn clip_clear(state: tauri::State<ClipboardState>) -> Result<(), String> {
    let mut guard = state.0.lock();
    *guard = Clipboard::default();
    Ok(())
}
