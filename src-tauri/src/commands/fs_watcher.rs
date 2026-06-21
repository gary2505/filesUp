// src-tauri/src/commands/fs_watcher.rs
// File system watcher using notify crate - debounced directory change detection
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use once_cell::sync::Lazy;
use std::collections::HashMap;
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

// Global watcher registry: path -> WatcherHandle
static WATCHERS: Lazy<Mutex<HashMap<String, WatchHandle>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

struct WatchHandle {
    _watcher: RecommendedWatcher,     // Keep alive to prevent drop
    _last_event: Arc<Mutex<Instant>>, // Underscore prefix to suppress unused warning
}

#[tauri::command]
pub async fn watch_directory(path: String, app: AppHandle) -> Result<(), String> {

    // Check if already watching
    {
        let watchers = WATCHERS.lock().unwrap();
        if watchers.contains_key(&path) {
            return Ok(());
        }
    }

    let path_clone = path.clone();
    let (tx, rx) = channel();

    // Create watcher
    let mut watcher: RecommendedWatcher =
        notify::recommended_watcher(move |res: Result<Event, _>| {
            let _ = tx.send(res);
        })
        .map_err(|e| format!("Failed to create watcher: {}", e))?;

    // Watch the directory (non-recursive for performance)
    watcher
        .watch(std::path::Path::new(&path), RecursiveMode::NonRecursive)
        .map_err(|e| format!("Failed to watch path: {}", e))?;

    let last_event = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(3)));
    let last_clone = Arc::clone(&last_event);

    // Spawn debounced event loop
    std::thread::spawn(move || {
        let debounce = Duration::from_secs(2); // 2-second debounce

        loop {
            match rx.recv() {
                Ok(res) => {
                    match res {
                        Ok(_event) => {
                // Check if enough time has passed since last event
                let mut last = last_clone.lock().unwrap();
                if last.elapsed() < debounce {
                    continue; // Skip duplicate events
                }
                *last = Instant::now();
                drop(last);

                // Emit Tauri event to frontend
                let _ = app.emit("directory-changed", &path_clone);
                        }
                        Err(_e) => {
                            // ✅ Don't break - keep watching even after errors
                            // Folder might be temporarily unavailable (deleted then restored)
                        }
                    }
                }
                Err(_) => {
                    break; // Exit loop only if channel is closed
                }
            }
        }
    });

    // Store watcher to prevent drop
    {
        let mut watchers = WATCHERS.lock().unwrap();
        watchers.insert(
            path.clone(),
            WatchHandle {
                _watcher: watcher,
                _last_event: last_event,
            },
        );
    }

    Ok(())
}

#[tauri::command]
pub async fn unwatch_directory(path: String) -> Result<(), String> {
    let mut watchers = WATCHERS.lock().unwrap();
    watchers.remove(&path);
    Ok(())
}

#[tauri::command]
pub async fn get_watched_directories() -> Result<Vec<String>, String> {
    let watchers = WATCHERS.lock().unwrap();
    Ok(watchers.keys().cloned().collect())
}
