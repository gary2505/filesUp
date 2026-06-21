// src-tauri/src/folder_scan.rs

use crate::gps_backend::{OperationKind, OperationRegistry};
use serde::Serialize;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::task;
use tokio_util::sync::CancellationToken;
use walkdir::WalkDir;

/// Progress payload sent to TS on fu://ops/progress.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScanProgress {
    pub op_id: String,
    pub kind: &'static str, // "folder-scan"
    pub phase: &'static str,
    pub progress: u8, // 0-100 (TS can render indeterminate if 0)
    pub path: String,
    pub folders: u64,
    pub files: u64,
    pub size_bytes: u64,
    pub error_message: Option<String>,
}

/// Final stats (also used for partial/cancelled).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScanStats {
    pub folders: u64,
    pub files: u64,
    pub size: u64,
}

#[derive(Debug)]
pub enum FolderScanError {
    Cancelled(FolderScanStats),
    IoError(std::io::Error),
}

impl From<std::io::Error> for FolderScanError {
    fn from(e: std::io::Error) -> Self {
        FolderScanError::IoError(e)
    }
}

const BATCH_EMIT_EVERY: u64 = 250; // ms

fn emit_progress(app: &AppHandle, payload: &FolderScanProgress) {
    if let Err(err) = app.emit("fu://ops/progress", payload) {
        // Logging is best-effort; do not panic.
        log::warn!("folder_scan: failed to emit progress: {}", err);
    }
}

async fn walk_folder(
    root: PathBuf,
    op_id: String,
    app: AppHandle,
    token: CancellationToken,
) -> Result<FolderScanStats, FolderScanError> {
    // Heavy FS work off the async runtime.
    task::spawn_blocking(move || {
        let mut folder_count: u64 = 0;
        let mut file_count: u64 = 0;
        let mut total_size: u64 = 0;
        let mut last_emit = Instant::now();

        log::debug!("folder_scan: starting WalkDir for {:?}", &root);

        for entry in WalkDir::new(&root).into_iter() {
            // Safe checkpoint for cancellation.
            if token.is_cancelled() {
                log::warn!(
                    "folder_scan: cancelled for {:?} (folders={}, files={}, size={})",
                    &root,
                    folder_count,
                    file_count,
                    total_size
                );
                let stats = FolderScanStats {
                    folders: folder_count,
                    files: file_count,
                    size: total_size,
                };
                return Err(FolderScanError::Cancelled(stats));
            }

            let entry = match entry {
                Ok(e) => e,
                Err(err) => {
                    // Similar to Explorer: skip unreadable entries, don't abort full scan.
                    log::warn!("folder_scan: skipping entry error: {}", err);
                    continue;
                }
            };

            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(err) => {
                    log::warn!("folder_scan: metadata() failed: {}", err);
                    continue;
                }
            };

            if meta.is_dir() {
                folder_count += 1;
            } else if meta.is_file() {
                file_count += 1;
                total_size = total_size.saturating_add(meta.len());
            }

            // Emit periodic progress; TS-side GPS treats this as heartbeat.
            let now = Instant::now();
            if now.duration_since(last_emit) >= Duration::from_millis(BATCH_EMIT_EVERY) {
                last_emit = now;

                let payload = FolderScanProgress {
                    op_id: op_id.clone(),
                    kind: "folder-scan",
                    phase: "running",
                    progress: 0, // UI shows indeterminate/proportional bar
                    path: root.to_string_lossy().to_string(),
                    folders: folder_count,
                    files: file_count,
                    size_bytes: total_size,
                    error_message: None,
                };
                emit_progress(&app, &payload);
            }
        }

        let stats = FolderScanStats {
            folders: folder_count,
            files: file_count,
            size: total_size,
        };

        // log::info!(
        //     "folder_scan: completed for {:?} (folders={}, files={}, size={})",
        //     &root,
        //     folder_count,
        //     file_count,
        //     total_size
        // );

        Ok(stats)
    })
    .await
    .map_err(|join_err| {
        // spawn_blocking panic or cancellation
        log::error!("folder_scan: join error: {}", join_err);
        FolderScanError::IoError(std::io::Error::new(
            std::io::ErrorKind::Other,
            format!("join error: {}", join_err),
        ))
    })?
}

/// Tauri command: start a folder scan.
///
/// TS responsibilities:
/// - generate opId (requestId)
/// - call gps.startProcess(...)
/// - call this command with root + op_id
/// - listen on fu://ops/progress via OpsBus.
#[tauri::command]
pub async fn start_folder_scan(
    app: AppHandle,
    registry: State<'_, OperationRegistry>,
    root: String,
    op_id: String,
) -> Result<(), String> {
    let root_path = PathBuf::from(&root);

    if !root_path.exists() {
        log::error!("folder_scan: path does not exist: {}", root);
        return Err(format!("Path does not exist: {}", root));
    }

    // Register in backend registry; get CancellationToken.
    let token = registry.start_operation(op_id.clone(), OperationKind::FolderScan);

    // log::info!("folder_scan: started for {} (opId={})", root, op_id);

    // Initial progress so UI has immediate state.
    let initial = FolderScanProgress {
        op_id: op_id.clone(),
        kind: "folder-scan",
        phase: "running",
        progress: 0,
        path: root.clone(),
        folders: 0,
        files: 0,
        size_bytes: 0,
        error_message: None,
    };
    emit_progress(&app, &initial);

    let app_clone = app.clone();
    let root_clone = root.clone();
    let op_id_clone = op_id.clone();

    // Clone registry handle for spawned task
    let registry_handle = app.state::<OperationRegistry>().inner().clone();

    tauri::async_runtime::spawn(async move {
        let result = walk_folder(root_path, op_id_clone.clone(), app_clone.clone(), token).await;

        match result {
            Ok(stats) => {
                let payload = FolderScanProgress {
                    op_id: op_id_clone.clone(),
                    kind: "folder-scan",
                    phase: "completed",
                    progress: 100,
                    path: root_clone.clone(),
                    folders: stats.folders,
                    files: stats.files,
                    size_bytes: stats.size,
                    error_message: None,
                };
                emit_progress(&app_clone, &payload);
                registry_handle.finish(&op_id_clone);
            }
            Err(FolderScanError::Cancelled(stats)) => {
                let payload = FolderScanProgress {
                    op_id: op_id_clone.clone(),
                    kind: "folder-scan",
                    phase: "cancelled",
                    progress: 0,
                    path: root_clone.clone(),
                    folders: stats.folders,
                    files: stats.files,
                    size_bytes: stats.size,
                    error_message: Some("Cancelled by user or timeout".into()),
                };
                emit_progress(&app_clone, &payload);
                registry_handle.cancel(&op_id_clone);
            }
            Err(FolderScanError::IoError(err)) => {
                let payload = FolderScanProgress {
                    op_id: op_id_clone.clone(),
                    kind: "folder-scan",
                    phase: "failed",
                    progress: 0,
                    path: root_clone.clone(),
                    folders: 0,
                    files: 0,
                    size_bytes: 0,
                    error_message: Some(format!("I/O error: {}", err)),
                };
                emit_progress(&app_clone, &payload);
                registry_handle.finish(&op_id_clone);
            }
        }
    });

    Ok(())
}
