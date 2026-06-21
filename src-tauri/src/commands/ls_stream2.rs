/*
 * ====================================================================
 * FilesUP - Advanced Directory Listing Streaming (v2)
 * ====================================================================
 *
 * PURPOSE: Async background directory listing with cancellation support
 * USED BY: [NOT CURRENTLY USED] - Available for future implementation
 *
 * TRIGGER: Frontend would call invoke('list_dir_stream_start', { path, opts })
 *
 * EVENT FLOW:
 * 1. list_dir_stream_start() creates session ID and spawns background task
 * 2. Background task streams file chunks via Channel events
 * 3. Frontend receives 'chunk', 'done', or 'error' events
 * 4. Optional cancellation via list_dir_stream_cancel()
 *
 * FUNCTIONS:
 * - list_dir_stream_start(): Start async directory listing session
 * - list_dir_stream_cancel(): Cancel running session by ID
 * - run_list_dir_stream(): Internal worker function
 *
 * ADVANCED FEATURES:
 * ✅ Session management with unique IDs
 * ✅ Cancellation support for large directories
 * ✅ Chunked streaming for responsive UI
 * ✅ Advanced filtering: only_folders, only_files, hide_protected
 * ✅ Date debugging: [DATE-DEBUG-STREAM2] logs
 * ✅ Async background processing
 *
 * STATUS: ✅ ACTIVE (Registered but unused)
 * DUPLICATIONS: ❌ Supersedes ls_stream_notUsed.rs (deprecated v1)
 * ISSUES: None - Ready for production use
 *
 * NOTE: More sophisticated than basic list_dir(), ideal for large
 * directories where cancellation and streaming are beneficial
 * ====================================================================
 */

use once_cell::sync::Lazy;
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{ipc::Channel, AppHandle, Emitter};

use crate::{model::FileItem, util::to_millis};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static CANCELLED: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDirOptions {
    pub follow_symlinks: Option<bool>,
    pub include_hidden: Option<bool>,
    pub chunk_size: Option<usize>,
    pub resolve_symlinks: Option<bool>,
    // — New filters —
    pub only_folders: Option<bool>,
    pub only_files: Option<bool>,
    pub hide_protected: Option<bool>, // windows system attribute
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum ListDirEvent {
    Chunk {
        items: Vec<FileItem>,
    },
    Done {
        total: usize,
        errors: usize,
        cancelled: bool,
    },
    Error {
        message: String,
        path: String,
    },
}

#[inline]
fn ext_lower_from_name(name: &str) -> Option<String> {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_string().to_lowercase())
}

#[inline]
fn is_cancelled(id: &str) -> bool {
    CANCELLED.lock().unwrap().contains(id)
}

#[inline]
fn mark_cancelled(id: String) {
    CANCELLED.lock().unwrap().insert(id);
}

#[inline]
fn clear_cancel(id: &str) {
    CANCELLED.lock().unwrap().remove(id);
}

#[tauri::command]
pub async fn list_dir_stream_start(
    app: AppHandle,
    path: String,
    opts: Option<ListDirOptions>,
    on_event: Channel<ListDirEvent>,
) -> Result<String, String> {
    // eprintln!("🔍 [LS-STREAM] list_dir_stream_start CALLED for path: {}", path);
    use tauri::async_runtime;
    let session_id = format!("ls-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed));
    let sid = session_id.clone();
    async_runtime::spawn_blocking(move || {
        let _ = run_list_dir_stream(&app, sid, path, opts, on_event);
    });
    Ok(session_id)
}

#[tauri::command]
pub fn list_dir_stream_cancel(session_id: String) -> Result<(), String> {
    mark_cancelled(session_id);
    Ok(())
}

pub fn run_list_dir_stream(
    _app: &AppHandle,
    session_id: String,
    path: String,
    opts: Option<ListDirOptions>,
    on_event: Channel<ListDirEvent>,
) -> Result<(), String> {
    // eprintln!("🔍 [LS-STREAM2] run_list_dir_stream STARTING for: {}", path);
    // println!("🔍 [LS-STREAM2] run_list_dir_stream STARTING for: {}", path);
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt as _;
    #[cfg(windows)]
    use std::os::windows::fs::MetadataExt;

    let opts = opts.unwrap_or(ListDirOptions {
        follow_symlinks: Some(false),
        include_hidden: Some(true),
        chunk_size: Some(200),
        resolve_symlinks: Some(true),
        only_folders: Some(false),
        only_files: Some(false),
        hide_protected: Some(false),
    });
    let follow = opts.follow_symlinks.unwrap_or(false);
    let include_hidden = opts.include_hidden.unwrap_or(true);
    let chunk_size = opts.chunk_size.unwrap_or(200).max(1);
    let resolve_symlinks = opts.resolve_symlinks.unwrap_or(true);
    let only_folders = opts.only_folders.unwrap_or(false);
    let only_files = opts.only_files.unwrap_or(false);
    let hide_protected = opts.hide_protected.unwrap_or(false);

    fn attrs(_path: &Path, md: &fs::Metadata, _name: &str) -> (bool, bool, bool, bool) {
        #[cfg(target_os = "windows")]
        {
            const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
            const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
            let fa = md.file_attributes();
            let hidden = (fa & FILE_ATTRIBUTE_HIDDEN) != 0;
            let system = (fa & FILE_ATTRIBUTE_SYSTEM) != 0;
            let symlink = (fa & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || md.file_type().is_symlink();
            (hidden, system, symlink, system)
        }
        #[cfg(not(target_os = "windows"))]
        {
            let hidden = _name.starts_with('.') && _name != "." && _name != "..";
            let system = false; // not applicable on Unix
            let symlink = md.file_type().is_symlink();
            (hidden, system, symlink, false)
        }
    }

    let dir = PathBuf::from(&path);
    let rd = fs::read_dir(&dir).map_err(|e| e.to_string())?;

    let mut buf: Vec<FileItem> = Vec::with_capacity(chunk_size);
    let mut total = 0usize;
    let mut errors = 0usize;
    let mut cancelled = false;
    // Removed: logged_count (not used after disabling debug logs)

    // eprintln!("🔍 [LS-STREAM] Starting iteration for: {}", path);
    for entry_res in rd {
        if is_cancelled(&session_id) {
            cancelled = true;
            break;
        }

        match entry_res {
            Ok(entry) => {
                let p = entry.path();
                let name_os = entry.file_name();
                let name = name_os.to_string_lossy().to_string();

                let md_link = match fs::symlink_metadata(&p) {
                    Ok(m) => m,
                    Err(e) => {
                        errors += 1;
                        let _ = on_event.send(ListDirEvent::Error {
                            message: e.to_string(),
                            path: p.to_string_lossy().to_string(),
                        });
                        continue;
                    }
                };

                let (hidden, system_attr, symlink, protected) = attrs(&p, &md_link, &name);
                if !include_hidden && (hidden || system_attr) {
                    continue;
                }
                if hide_protected && protected {
                    continue;
                }

                let (kind, size, mtime, ctime, ext, mime, link_target, broken_link) = if symlink
                    && follow
                {
                    match fs::metadata(&p) {
                        Ok(md_tgt) => {
                            let is_dir = md_tgt.is_dir();
                            let size = if is_dir { None } else { Some(md_tgt.len()) };
                            let mtime = md_tgt.modified().ok().and_then(to_millis);
                            let ctime = md_tgt.created().ok().and_then(to_millis).or(mtime);

                            // 📅 DATE DEBUG: Log symlink dates (DISABLED for production)
                            // if logged_count < 3 || mtime.is_none() {
                            //   eprintln!("📅 [DATE-DEBUG-STREAM2-SYMLINK] File: {} → mtime: {:?}, ctime: {:?}", name, mtime, ctime);
                            //   logged_count += 1;
                            // }

                            let ext = ext_lower_from_name(&name);
                            let mime = crate::commands::fs::guess_mime(&p, ext.as_deref(), is_dir);
                            let tgt = if resolve_symlinks {
                                fs::read_link(&p)
                                    .ok()
                                    .map(|rp| rp.to_string_lossy().to_string())
                            } else {
                                None
                            };
                            (
                                if is_dir {
                                    "folder".into()
                                } else {
                                    "file".into()
                                },
                                size,
                                mtime,
                                ctime,
                                ext,
                                mime,
                                tgt,
                                Some(false),
                            )
                        }
                        Err(_) => {
                            let ext = ext_lower_from_name(&name);
                            (
                                "file".into(),
                                None,
                                None,
                                None,
                                ext,
                                None,
                                fs::read_link(&p)
                                    .ok()
                                    .map(|rp| rp.to_string_lossy().to_string()),
                                Some(true),
                            )
                        }
                    }
                } else {
                    let is_dir = md_link.is_dir();
                    let size = if is_dir { None } else { Some(md_link.len()) };
                    let mtime = md_link.modified().ok().and_then(to_millis);
                    let ctime = md_link.created().ok().and_then(to_millis).or(mtime);
                    let ext = ext_lower_from_name(&name);
                    let mime = crate::commands::fs::guess_mime(&p, ext.as_deref(), is_dir);

                    // 📅 DATE DEBUG: Log first 3 files AND any file with missing dates (DISABLED for production)
                    // if logged_count < 3 || mtime.is_none() {
                    //   eprintln!("📅 [DATE-DEBUG-STREAM2] File: {} → mtime: {:?}, ctime: {:?}", name, mtime, ctime);
                    //   logged_count += 1;
                    // }

                    (
                        if is_dir {
                            "folder".into()
                        } else {
                            "file".into()
                        },
                        size,
                        mtime,
                        ctime,
                        ext,
                        mime,
                        None,
                        None,
                    )
                };

                if only_folders && kind != "folder" {
                    continue;
                }
                if only_files && kind != "file" {
                    continue;
                }

                // ⚡ NEW: Piggyback emptiness check for folders (shallow, no recursion)
                let (is_empty, has_subfolders) = if kind == "folder" {
                    match std::fs::read_dir(&p) {
                        Ok(entries) => {
                            let mut empty = true;
                            let mut has_subs = false;
                            for entry in entries.flatten() {
                                empty = false;
                                if let Ok(ft) = entry.file_type() {
                                    if ft.is_dir() {
                                        has_subs = true;
                                        break; // Found subfolder, no need to continue
                                    }
                                }
                            }
                            (Some(empty), Some(has_subs))
                        },
                        Err(e) => {
                            eprintln!("[ls_stream2] ⚠️ Can't read folder: {} → {}", name, e);
                            (None, None)
                        }
                    }
                } else {
                    (None, None)
                };

                let id = p.to_string_lossy().to_string();
                buf.push(FileItem {
                    id: id.clone(),
                    path: id,
                    name,
                    kind,
                    size,
                    mtime,
                    ctime,
                    ext,
                    mime,
                    tags: None,
                    authors: None,
                    title: None,
                    hidden: Some(hidden),
                    system: Some(system_attr),
                    symlink: Some(symlink),
                    link_target,
                    broken_link,
                    is_empty,
                    has_subfolders,
                });
                total += 1;

                if buf.len() >= chunk_size {
                    let chunk = std::mem::take(&mut buf);
                    let _ = on_event.send(ListDirEvent::Chunk { items: chunk });
                }
            }
            Err(e) => {
                errors += 1;
                let _ = on_event.send(ListDirEvent::Error {
                    message: e.to_string(),
                    path: path.clone(),
                });
            }
        }
    }

    if !buf.is_empty() {
        let _ = on_event.send(ListDirEvent::Chunk { items: buf });
    }
    // eprintln!("🔍 [LS-STREAM2] COMPLETED: {} files, {} errors, cancelled: {}", total, errors, cancelled);
    // println!("🔍 [LS-STREAM2] COMPLETED: {} files, {} errors, cancelled: {}", total, errors, cancelled);
    let _ = on_event.send(ListDirEvent::Done {
        total,
        errors,
        cancelled,
    });
    clear_cancel(&session_id);
    Ok(())
}

// ====================================================================
// Simple Chunked Directory Listing (Production Ready)
// ====================================================================
// Purpose: Stream directory contents in chunks for responsive UI
// Usage: invoke('list_dir_chunked', {path, chunk_size: 100})
//        listen('dir-chunk', (e) => { ... })
//        listen('dir-complete', (e) => { ... })
//        listen('dir-error', (e) => { ... })
// ====================================================================

/// Simple chunked directory listing without session management
/// Emits events: 'dir-chunk', 'dir-complete', 'dir-error'
#[tauri::command]
pub async fn list_dir_chunked(
    app: AppHandle,
    path: String,
    chunk_size: Option<usize>,
) -> Result<(), String> {
    let chunk_size = chunk_size.unwrap_or(100).max(10);

    // eprintln!("📦 [list_dir_chunked] Starting for path: {} (chunk_size: {})", path, chunk_size);

    // Spawn background task to avoid blocking
    tauri::async_runtime::spawn(async move {
        let result = stream_directory_chunked(&app, &path, chunk_size).await;

        match result {
            Ok((total, errors)) => {
                // eprintln!("✅ [list_dir_chunked] Complete: {} files, {} errors", total, errors);
                let _ = app.emit(
                    "dir-complete",
                    serde_json::json!({
                        "total": total,
                        "errors": errors
                    }),
                );
            }
            Err(e) => {
                eprintln!("❌ [list_dir_chunked] Error: {}", e);
                let _ = app.emit("dir-error", e);
            }
        }
    });

    Ok(())
}

async fn stream_directory_chunked(
    app: &AppHandle,
    path: &str,
    chunk_size: usize,
) -> Result<(usize, usize), String> {
    use tokio::time::{sleep, Duration};

    let entries =
        fs::read_dir(path).map_err(|e| format!("E_NOTFOUND: Failed to read directory: {}", e))?;

    let mut batch = Vec::with_capacity(chunk_size);
    let mut total = 0;
    let mut errors = 0;

    for entry_result in entries {
        // Skip bad entries (don't crash)
        let entry = match entry_result {
            Ok(e) => e,
            Err(e) => {
                eprintln!("⚠️  [list_dir_chunked] Skipping bad entry: {}", e);
                errors += 1;
                continue;
            }
        };

        // Skip corrupted metadata (don't crash)
        let metadata = match entry.metadata() {
            Ok(m) => m,
            Err(e) => {
                eprintln!(
                    "⚠️  [list_dir_chunked] Skipping file with bad metadata: {}",
                    e
                );
                errors += 1;
                continue;
            }
        };

        // Convert to FileItem
        let name = entry.file_name().to_string_lossy().to_string();
        let path_str = entry.path().to_string_lossy().to_string();
        let is_dir = metadata.is_dir();
        let size = if is_dir { None } else { Some(metadata.len()) };
        let mtime = metadata.modified().ok().and_then(to_millis);
        let ctime = metadata.created().ok().and_then(to_millis);
        let ext = if is_dir {
            None
        } else {
            ext_lower_from_name(&name)
        };
        let kind = if is_dir {
            "folder".to_string()
        } else {
            "file".to_string()
        };

        // ⚡ Piggyback emptiness + has_subfolders check for folders
        let (is_empty, has_subfolders) = if is_dir {
            match std::fs::read_dir(entry.path()) {
                Ok(entries) => {
                    let mut empty = true;
                    let mut has_subs = false;
                    for entry in entries.flatten() {
                        empty = false;
                        if let Ok(ft) = entry.file_type() {
                            if ft.is_dir() {
                                has_subs = true;
                                break;
                            }
                        }
                    }
                    (Some(empty), Some(has_subs))
                },
                Err(e) => {
                    eprintln!("[ls_stream2] ⚠️ Can't read folder: {} → {}", name, e);
                    (None, None)
                }
            }
        } else {
            (None, None)
        };

        let file_item = FileItem {
            id: path_str.clone(),
            path: path_str,
            name: name.clone(),
            kind,
            size,
            mtime,
            ctime,
            ext,
            mime: None,
            tags: None,
            authors: None,
            title: None,
            hidden: None,
            system: None,
            symlink: None,
            link_target: None,
            broken_link: None,
            is_empty,
            has_subfolders,
        };

        batch.push(file_item);
        total += 1;

        // Emit chunk when full
        if batch.len() >= chunk_size {
            // eprintln!("📤 [list_dir_chunked] Emitting chunk: {} items (total so far: {})", batch.len(), total);
            let _ = app.emit("dir-chunk", batch.clone());
            batch.clear();

            // Yield to runtime every chunk (keeps UI responsive)
            sleep(Duration::from_millis(10)).await;
        }
    }

    // Emit final batch if not empty
    if !batch.is_empty() {
        // eprintln!("📤 [list_dir_chunked] Emitting final chunk: {} items", batch.len());
        let _ = app.emit("dir-chunk", batch);
    }

    Ok((total, errors))
}
