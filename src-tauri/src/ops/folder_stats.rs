// src-tauri/src/ops/folder_stats.rs

use crate::gps_backend::{OperationKind, OperationRegistry};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;
use walkdir::WalkDir;
use tauri::{AppHandle, Emitter};
use std::fs::Metadata;
use tokio_util::sync::CancellationToken;

#[cfg(target_os = "windows")]
fn is_reparse_point(meta: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

#[cfg(not(target_os = "windows"))]
fn is_reparse_point(_meta: &Metadata) -> bool {
    false
}

/// Fast shallow check: is folder empty? (no recursion)
#[derive(Debug, Clone, Serialize)]
pub struct EmptyCheckResult {
    pub is_empty: bool,
    pub entry_count: u32,
}

#[tauri::command]
pub fn check_folder_empty(path: String) -> Result<EmptyCheckResult, String> {
    let mut count = 0;
    let entries = std::fs::read_dir(&path)
        .map_err(|e| format!("Failed read_dir: {}", e))?;
    
    for entry in entries {
        if entry.is_ok() {
            count += 1;
            // Early exit: not empty
            if count > 0 {
                return Ok(EmptyCheckResult {
                    is_empty: false,
                    entry_count: count,
                });
            }
        }
    }
    
    Ok(EmptyCheckResult {
        is_empty: true,
        entry_count: 0,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct FolderStats {
    pub size_bytes: u64,
    pub size_on_disk_bytes: u64,
    pub file_count: u64,
    pub folder_count: u64,
    pub max_depth: u64,
    pub image_count: u64,
    pub music_count: u64,
    pub document_count: u64,
    pub video_count: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FolderScanProgress {
    pub scan_id: String,
    pub done: bool,
    pub cancelled: bool,
    pub error: Option<String>,
    pub stats: FolderStats,
}

#[derive(Debug)]
struct ScanState {
    cancel_token: CancellationToken,
    stats: FolderStats,
}

struct ScanEntry {
    state: Arc<Mutex<ScanState>>,
    handle: tokio::task::JoinHandle<()>,
}

type ScanMap = Arc<RwLock<std::collections::HashMap<String, ScanEntry>>>;

// Global scan registry using OnceLock for safe initialization
static SCAN_MAP: OnceLock<ScanMap> = OnceLock::new();

fn scan_map() -> &'static ScanMap {
    SCAN_MAP.get_or_init(|| {
        Arc::new(RwLock::new(std::collections::HashMap::new()))
    })
}

fn approx_size_on_disk(file_size: u64) -> u64 {
    // Simple cross-platform approximation:
    // assume 4 KiB allocation units.
    const CLUSTER: u64 = 4096;
    if file_size == 0 {
        0
    } else {
        ((file_size + CLUSTER - 1) / CLUSTER) * CLUSTER
    }
}

fn is_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "bmp"
            | "tiff"
            | "tif"
            | "ico"
            | "svg"
            | "heic"
            | "avif"
    )
}

fn is_music_ext(ext: &str) -> bool {
    matches!(ext, "mp3" | "aac" | "m4a" | "wav" | "flac" | "ogg" | "oga" | "opus" | "wma")
}

fn is_document_ext(ext: &str) -> bool {
    matches!(
        ext,
        "doc"
            | "docx"
            | "odt"
            | "rtf"
            | "rtfd"
            | "pages"
            | "pdf"
            | "txt"
            | "md"
            | "log"
            | "csv"
            | "tsv"
            | "nfo"
            | "ini"
            | "cfg"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
    )
}

fn is_video_ext(ext: &str) -> bool {
    matches!(ext, "mp4" | "m4v" | "mov" | "avi" | "mkv" | "webm" | "wmv" | "flv" | "mpeg" | "mpg")
}

async fn walk_folder(
    root: &Path,
    state: Arc<Mutex<ScanState>>,
    registry: Arc<OperationRegistry>,
    op_id: String,
    app: AppHandle,
    scan_id: String,
) -> Result<(), String> {
    let mut last_emit = std::time::Instant::now();
    let mut _entry_count: u64 = 0; // Used for debugging, prefixed with _ to silence warning
    let mut items_since_touch: u64 = 0;
    let mut current_max_depth: u64 = 0;
    const TOUCH_EVERY: u64 = 2000; // Touch registry every 2000 items
    const MAX_DEPTH: usize = 10000; // Reasonable limit to avoid infinite recursion issues

    // Debug logging disabled for production

    for entry_result in WalkDir::new(root)
        .follow_links(false)
        .max_depth(MAX_DEPTH)
        .into_iter()
    {
        _entry_count += 1;
        items_since_touch += 1;
        
        // Log progress very infrequently (every 500k entries) to reduce noise
        // if entry_count % 500_000 == 0 {
        //     eprintln!("[folder_stats] 🔄 Processed {} entries so far...", entry_count);
        // }

        // Touch registry periodically for sliding window
        if items_since_touch >= TOUCH_EVERY {
            registry.touch(&op_id);
            items_since_touch = 0;
        }

        let entry = match entry_result {
            Ok(e) => e,
            Err(_err) => {
                // Silently skip errors to reduce noise (deep paths, permission issues)
                continue;
            }
        };
        
        // Track max depth
        let depth = entry.depth() as u64;
        if depth > current_max_depth {
            current_max_depth = depth;
            let mut st = state.lock().await;
            st.stats.max_depth = current_max_depth;
        }

        // Quick cancellation check via token
        {
            let st = state.lock().await;
            if st.cancel_token.is_cancelled() {
                let progress = FolderScanProgress {
                    scan_id: scan_id.clone(),
                    done: true,
                    cancelled: true,
                    error: None,
                    stats: st.stats.clone(),
                };
                let _ = app.emit("folder-scan://progress", &progress);
                return Ok(());
            }
        }

        let path = entry.path();
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => {
                // Silently skip metadata errors (permission denied, long paths)
                continue;
            }
        };

        // Skip reparse points / junctions to better match Explorer
        if is_reparse_point(&meta) {
            continue;
        }

        // Process files first (most common case)
        if meta.is_file() {
            let len = meta.len();
            let cluster_size = approx_size_on_disk(len);

            // Classify file by extension for folder template hint
            let category = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_lowercase())
                .and_then(|ext_lc| {
                    if is_image_ext(&ext_lc) {
                        Some("image")
                    } else if is_music_ext(&ext_lc) {
                        Some("music")
                    } else if is_document_ext(&ext_lc) {
                        Some("document")
                    } else if is_video_ext(&ext_lc) {
                        Some("video")
                    } else {
                        None
                    }
                });

            let mut st = state.lock().await;
            if let Some(kind) = category {
                match kind {
                    "image" => st.stats.image_count += 1,
                    "music" => st.stats.music_count += 1,
                    "document" => st.stats.document_count += 1,
                    "video" => st.stats.video_count += 1,
                    _ => {}
                }
            }
            st.stats.file_count += 1;
            st.stats.size_bytes = st.stats.size_bytes.saturating_add(len);
            st.stats.size_on_disk_bytes = st.stats.size_on_disk_bytes.saturating_add(cluster_size);
            
            // Debug logging disabled to reduce noise

            // Throttle event spam: emit every ~150ms (reduced from 100ms)
            if last_emit.elapsed().as_millis() > 150 {
                let progress = FolderScanProgress {
                    scan_id: scan_id.clone(),
                    done: false,
                    cancelled: false,
                    error: None,
                    stats: st.stats.clone(),
                };
                // eprintln!("[folder_stats] 📤 Progress: {} files, {} folders", st.stats.file_count, st.stats.folder_count);
                let _ = app.emit("folder-scan://progress", &progress);
                last_emit = std::time::Instant::now();
            }
            continue; // Important: skip folder counting for files
        }

        // Process directories (after files)
        if meta.is_dir() {
            // Skip counting the root directory itself
            if path != root {
                let mut st = state.lock().await;
                st.stats.folder_count += 1;
            }
            // Debug logging disabled
        }
    }

    // Final event: done = true
    let st = state.lock().await;
    // Debug logging disabled for production
    
    let progress = FolderScanProgress {
        scan_id: scan_id.clone(),
        done: true,
        cancelled: false,
        error: None,
        stats: st.stats.clone(),
    };
    
    // eprintln!("[folder_stats] 📤 Emitting final progress event...");
    let emit_result = app.emit("folder-scan://progress", &progress);
    if let Err(e) = emit_result {
        eprintln!("[folder_stats] ❌ Failed to emit final event: {:?}", e);
    } else {
        // eprintln!("[folder_stats] ✅ Final event emitted successfully");
    }
    Ok(())
}

#[tauri::command]
pub async fn start_folder_stats_scan(
    app: AppHandle,
    registry: tauri::State<'_, OperationRegistry>,
    path: String,
    op_id: String,
) -> Result<String, String> {
    let root = PathBuf::from(&path);
    if !root.exists() {
        return Err("Folder does not exist".into());
    }
    if !root.is_dir() {
        return Err("Path is not a directory".into());
    }

    // Register operation in GPS backend and get CancellationToken
    let cancel_token = registry.start_operation(op_id.clone(), OperationKind::FolderScan);
    // eprintln!("[folder_stats] 📋 Registered GPS operation: {}", op_id);

    // Quick check: if folder is empty, return immediately
    match std::fs::read_dir(&root) {
        Ok(mut entries) => {
            if entries.next().is_none() {
                // Empty folder - emit done event immediately
                let scan_id = Uuid::new_v4().to_string();
                let progress = FolderScanProgress {
                    scan_id: scan_id.clone(),
                    done: true,
                    cancelled: false,
                    error: None,
                    stats: FolderStats {
                        size_bytes: 0,
                        size_on_disk_bytes: 0,
                        file_count: 0,
                        folder_count: 0,
                        max_depth: 0,
                        image_count: 0,
                        music_count: 0,
                        document_count: 0,
                        video_count: 0,
                    },
                };
                let _ = app.emit("folder-scan://progress", &progress);
                registry.finish(&op_id);
                eprintln!("[folder_stats] 📭 Empty folder (no entries), returning immediately: {}", path);
                return Ok(scan_id);
            } else {
                // eprintln!("[folder_stats] 📂 Starting full scan for: {} (has entries)", path);
            }
        }
        Err(e) => {
            registry.finish(&op_id);
            return Err(format!("Cannot read directory: {}", e));
        }
    }

    let scan_id = Uuid::new_v4().to_string();
    let state = Arc::new(Mutex::new(ScanState {
        cancel_token: cancel_token.clone(),
        stats: FolderStats {
            size_bytes: 0,
            size_on_disk_bytes: 0,
            file_count: 0,
            folder_count: 0,
            max_depth: 0,
            image_count: 0,
            music_count: 0,
            document_count: 0,
            video_count: 0,
        },
    }));

    let app_clone = app.clone();
    let scan_id_clone = scan_id.clone();
    let state_clone = state.clone();
    let registry_clone = (*registry).clone();
    let op_id_clone = op_id.clone();
    
    let handle = tokio::spawn(async move {
        if let Err(err) = walk_folder(
            &root,
            state_clone.clone(),
            Arc::new(registry_clone.clone()),
            op_id_clone.clone(),
            app_clone.clone(),
            scan_id_clone.clone(),
        ).await {
            let st = state_clone.lock().await;
            let progress = FolderScanProgress {
                scan_id: scan_id_clone.clone(),
                done: true,
                cancelled: false,
                error: Some(err),
                stats: st.stats.clone(),
            };
            let _ = app_clone.emit("folder-scan://progress", &progress);
            registry_clone.finish(&op_id_clone);
        } else {
            registry_clone.finish(&op_id_clone);
        }
        
        // Remove from map after scan completes
        let mut map = scan_map().write().await;
        map.remove(&scan_id_clone);
        // eprintln!("[folder_stats] 🧹 Scan removed from map: {}", scan_id_clone);
    });

    {
        let mut map = scan_map().write().await;
        map.insert(scan_id.clone(), ScanEntry { state, handle });
    }

    Ok(scan_id)
}

#[tauri::command]
pub async fn cancel_folder_scan(scan_id: String) -> Result<(), String> {
    eprintln!("[folder_stats] 🛑 Cancelling scan: {}", scan_id);
    
    let entry_opt = {
        let mut map = scan_map().write().await;
        map.remove(&scan_id)
    };
    
    if let Some(entry) = entry_opt {
        // Trigger cancellation via token
        {
            let st = entry.state.lock().await;
            st.cancel_token.cancel();
        }
        
        // Wait for the scan task to fully exit (cooperative cancellation)
        if let Err(err) = entry.handle.await {
            eprintln!("[folder_stats] ⚠️ Scan task join error: {:?}", err);
        }
        
        eprintln!("[folder_stats] ✅ Scan fully cancelled and stopped: {}", scan_id);
    } else {
        eprintln!("[folder_stats] ℹ️ No active scan found for ID: {}", scan_id);
    }
    
    Ok(())
}
