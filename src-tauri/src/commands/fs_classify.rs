// src-tauri/src/commands/fs_classify.rs
// Cross-platform path classification helper for Windows, Linux, and macOS
// Enhanced version with proper error handling, batch operations, and UI-friendly mapping

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tokio::fs;

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum PathKind {
    File,
    Dir,
    SymlinkToFile,
    SymlinkToDir,
    SymlinkDangling,
    Other,
    NotFound,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PathKindResp {
    pub path: String,
    pub kind: PathKind,
    pub is_symlink: bool,
    /// Optional metadata for convenience
    pub size: Option<u64>,
    pub modified: Option<u64>, // Unix timestamp
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    NotFound,
    PermissionDenied,
    InvalidInput,
    TimedOut,
    Interrupted,
    WouldBlock,
    AddrInUse,
    AddrNotAvailable,
    ConnectionRefused,
    ConnectionReset,
    ConnectionAborted,
    NotConnected,
    BrokenPipe,
    AlreadyExists,
    UnexpectedEof,
    Other, // default catch-all
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PathError {
    pub code: ErrorCode,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum PathKindResult {
    Ok {
        kind: PathKind,
        is_symlink: bool,
        size: Option<u64>,
        modified: Option<u64>,
    },
    Err {
        error: PathError,
    },
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PathKindItem {
    pub path: String,
    pub result: PathKindResult,
}

/// Internal classifier used by both single and batch variants
async fn classify_path(path: &str, follow: bool) -> Result<PathKindResp, PathError> {
    let pb = PathBuf::from(path);

    let symlink_meta = fs::symlink_metadata(&pb).await.map_err(map_io_err)?;
    let ft = symlink_meta.file_type();
    let is_symlink = ft.is_symlink();

    // Extract common metadata
    let size = if ft.is_file() {
        Some(symlink_meta.len())
    } else {
        None
    };
    let modified = symlink_meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs());

    if !follow {
        let kind = if is_symlink {
            match fs::metadata(&pb).await {
                Ok(meta_follow) => {
                    let t = meta_follow.file_type();
                    if t.is_dir() {
                        PathKind::SymlinkToDir
                    } else if t.is_file() {
                        PathKind::SymlinkToFile
                    } else {
                        PathKind::Other
                    }
                }
                Err(_) => PathKind::SymlinkDangling,
            }
        } else if ft.is_dir() {
            PathKind::Dir
        } else if ft.is_file() {
            PathKind::File
        } else {
            PathKind::Other
        };

        return Ok(PathKindResp {
            path: path.to_string(),
            kind,
            is_symlink,
            size,
            modified,
        });
    }

    // follow symlinks
    if is_symlink {
        match fs::metadata(&pb).await {
            Ok(meta_follow) => {
                let t = meta_follow.file_type();
                let kind = if t.is_dir() {
                    PathKind::SymlinkToDir
                } else if t.is_file() {
                    PathKind::SymlinkToFile
                } else {
                    PathKind::Other
                };

                // Use target's metadata for size when following symlinks
                let target_size = if t.is_file() {
                    Some(meta_follow.len())
                } else {
                    None
                };
                let target_modified = meta_follow
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs());

                Ok(PathKindResp {
                    path: path.to_string(),
                    kind,
                    is_symlink: true,
                    size: target_size,
                    modified: target_modified,
                })
            }
            Err(e) => {
                let pe = map_io_err(e);
                // Refine dangling vs other
                let kind = match pe.code {
                    ErrorCode::NotFound => PathKind::SymlinkDangling,
                    _ => PathKind::Other,
                };
                // Return success with classified kind if dangling, else error
                if matches!(kind, PathKind::SymlinkDangling) {
                    Ok(PathKindResp {
                        path: path.to_string(),
                        kind,
                        is_symlink: true,
                        size: None,
                        modified,
                    })
                } else {
                    Err(pe)
                }
            }
        }
    } else {
        let kind = if ft.is_dir() {
            PathKind::Dir
        } else if ft.is_file() {
            PathKind::File
        } else {
            PathKind::Other
        };
        Ok(PathKindResp {
            path: path.to_string(),
            kind,
            is_symlink: false,
            size,
            modified,
        })
    }
}

fn map_io_err<E: Into<std::io::Error>>(err: E) -> PathError {
    use std::io::ErrorKind as K;
    let e = err.into();
    let code = match e.kind() {
        K::NotFound => ErrorCode::NotFound,
        K::PermissionDenied => ErrorCode::PermissionDenied,
        K::InvalidInput => ErrorCode::InvalidInput,
        K::TimedOut => ErrorCode::TimedOut,
        K::Interrupted => ErrorCode::Interrupted,
        K::WouldBlock => ErrorCode::WouldBlock,
        K::AddrInUse => ErrorCode::AddrInUse,
        K::AddrNotAvailable => ErrorCode::AddrNotAvailable,
        K::ConnectionRefused => ErrorCode::ConnectionRefused,
        K::ConnectionReset => ErrorCode::ConnectionReset,
        K::ConnectionAborted => ErrorCode::ConnectionAborted,
        K::NotConnected => ErrorCode::NotConnected,
        K::BrokenPipe => ErrorCode::BrokenPipe,
        K::AlreadyExists => ErrorCode::AlreadyExists,
        K::UnexpectedEof => ErrorCode::UnexpectedEof,
        _ => ErrorCode::Other,
    };
    PathError {
        code,
        message: e.to_string(),
    }
}

#[tauri::command]
pub async fn path_kind(
    path: String,
    follow_symlinks: Option<bool>,
) -> Result<PathKindResp, String> {
    let follow = follow_symlinks.unwrap_or(true);

    // Fast-path NotFound to keep parity with earlier API
    match fs::symlink_metadata(&path).await {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(PathKindResp {
                path,
                kind: PathKind::NotFound,
                is_symlink: false,
                size: None,
                modified: None,
            })
        }
        Err(e) => return Err(format!("symlink_metadata error: {e}")),
    }

    classify_path(&path, follow)
        .await
        .map_err(|pe| format!("{} ({:?})", pe.message, pe.code))
}

#[tauri::command]
pub async fn path_kinds(
    paths: Vec<String>,
    follow_symlinks: Option<bool>,
    // Optional concurrency cap to avoid overwhelming slow disks/network shares
    max_concurrency: Option<usize>,
) -> Result<Vec<PathKindItem>, String> {
    let follow = follow_symlinks.unwrap_or(true);
    let cap = max_concurrency.unwrap_or(64).max(1);

    use futures::{stream, StreamExt};

    let stream = stream::iter(paths.into_iter().map(|p| {
        let p_cloned = p.clone();
        async move {
            // classifies or returns per-item error
            match classify_path(&p_cloned, follow).await {
                Ok(ok) => PathKindItem {
                    path: p_cloned,
                    result: PathKindResult::Ok {
                        kind: ok.kind,
                        is_symlink: ok.is_symlink,
                        size: ok.size,
                        modified: ok.modified,
                    },
                },
                Err(err) => PathKindItem {
                    path: p_cloned,
                    result: PathKindResult::Err { error: err },
                },
            }
        }
    }))
    .buffer_unordered(cap);

    let results: Vec<PathKindItem> = stream.collect().await;
    Ok(results)
}
