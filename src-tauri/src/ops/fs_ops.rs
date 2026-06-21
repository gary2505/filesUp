// =============================================
// File Operations with Progress & Cancellation
// =============================================
//
// USED BY:
//   Frontend:
//   - src/lib/P2/parts/deleteWorkflow.ts (delete operations)
//   - src/lib/P2/parts/clipboard.ts (paste operations, pasteAndWait)
//   - src/lib/P2/parts/folderTreePanelClipboard.ts (paste orchestration)
//   - src/lib/P2/parts/deleteSnackbarStore.ts (progress tracking)
//   - src/lib/P2/parts/conflictService.ts (conflict resolution)
//
// PURPOSE:
//   Modern file operations backend with progress tracking, partial success handling,
//   and cancellation support. Handles:
//   - Delete operations (trash/permanent) with resilient error handling
//   - Clipboard paste operations with conflict resolution
//   - Progress event emission for frontend snackbars/dialogs
//   - Partial success tracking (some files succeed, some fail)
//
// TRIGGER:
//   1. User presses Delete key → deleteWorkflow.ts → delete_to_trash/delete_permanent
//   2. User pastes files → clipboard.ts → paste_from_clipboard
//   3. User cancels operation → cancel_file_operation
//   4. Conflict detection → probe_single_conflict
//
// EVENT FLOW:
//   Delete:
//     1. Frontend calls delete_to_trash(paths, jobId) or delete_permanent(paths, jobId)
//     2. Backend emits fu:ops:progress events (preparing → delete → done/error/cancelled)
//     3. Backend iterates through paths, classifies errors (fatal vs non-fatal)
//     4. Non-fatal errors (locked files, missing files) → push to failed[], continue
//     5. Fatal errors (disk I/O) → abort entire operation
//     6. Return DeleteSummary { deleted: Vec<String>, failed: Vec<FailedItem> }
//     7. Frontend shows partial success: toast for failures, snackbar for successes
//
//   Paste:
//     1. Frontend calls paste_from_clipboard(req) with target_dir and collision policy
//     2. Backend scans clipboard, emits progress (scan → copy/move → done)
//     3. Handles conflicts per policy (Overwrite, Skip, SmartRename)
//     4. Returns operation ID for tracking
//     5. Frontend listens to fu:ops:progress for updates
//
//   Cancel:
//     1. User clicks cancel during operation
//     2. Frontend calls cancel_file_operation(opId)
//     3. Backend sets abort flag in AbortFlags
//     4. Operation checks flag between items, emits 'cancelled' event if set
//     5. Note: Windows Shell operations cannot be interrupted mid-file
//
// FUNCTIONS:
//   Tauri Commands (exposed to frontend):
//   - probe_single_conflict(src_path, target_dir, desired_name)
//     → ConflictProbeResult: Check if paste would conflict
//   - paste_from_clipboard(app, clip, aborts, req)
//     → String: Execute paste operation, return op_id
//   - cancel_file_operation(aborts, op_id)
//     → (): Set abort flag for running operation
//   - delete_to_trash(app, aborts, paths, job_id)
//     → DeleteSummary: Move to Recycle Bin with partial success
//   - delete_permanent(app, aborts, paths, job_id)
//     → DeleteSummary: Permanently delete with partial success
//
//   Helper Functions (internal):
//   - classify_delete_error(path, msg) → (FailedItem, is_fatal)
//     Classify errors: access-denied, not-found, io-error, unknown
//   - clear_readonly_recursive(path) → io::Result<()>
//     Remove read-only flag on Windows for deletion
//   - delete_path_to_trash_windows(path) → Result<(), String>
//     Windows-specific Shell API for preserving folder structure
//   - delete_path_to_trash_with_retry(path) → Result<(), String>
//     Try delete with retry after clearing readonly flag
//   - smart_rename_path(dest) → PathBuf
//     Generate "file (1).txt", "file (2).txt" for conflicts
//   - resolve_destination(dst_dir, src, collision, override_name) → PathBuf
//     Determine final destination based on collision policy
//   - collect_file_facts(path) → Option<FileFacts>
//     Get size, modified time, dimensions for conflict dialogs
//   - modified_ms(meta) → Option<u64>
//     Extract modification timestamp
//   - ensure_dir(path) → Result<(), String>
//     Create directory recursively
//
// KEY FEATURES:
//   ✅ Partial success: Some files succeed even if others fail
//   ✅ Error classification: Fatal vs non-fatal errors
//   ✅ Progress tracking: Real-time updates via fu:ops:progress
//   ✅ Cancellation: Cooperative cancellation between items
//   ✅ Windows integration: SHFileOperation preserves folder structure
//   ✅ Conflict resolution: Overwrite, Skip, SmartRename policies
//   ✅ Retry logic: Clear readonly and retry on access denied
//
// TYPES:
//   - FailedItem: { path, code, message } - Failed operation details
//   - DeleteSummary: { deleted: Vec, failed: Vec } - Partial success result
//   - ConflictProbeResult: Conflict detection info for dialogs
//   - CollisionPolicy: Overwrite | Skip | SmartRename
//   - AbortFlags: Shared state for operation cancellation
//
// STATUS: ✅ ACTIVE (Current implementation, GPT5 refactored)
// =============================================
use crate::ops::clipboard::{ClipKind, ClipboardState};
use crate::ops::progress::{emit_progress, ProgressEvent};
use image::image_dimensions;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use tokio::sync::RwLock;
use trash::Error as TrashError;
use uuid::Uuid;
use walkdir::WalkDir;

#[cfg(windows)]
use crate::ops::win_delete;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FailedItem {
    pub path: String,
    /// 'access-denied' | 'not-found' | 'io-error' | 'unknown'
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteSummary {
    pub deleted: Vec<String>,
    pub failed: Vec<FailedItem>,
}

/// Classify an error string into (FailedItem, fatal?)
fn classify_delete_error(path: &Path, msg: &str) -> (FailedItem, bool) {
    let lower = msg.to_lowercase();

    let code = if lower.contains("already-missing")
        || lower.contains("not found")
        || lower.contains("no such file")
        || lower.contains("does not exist")
        || lower.contains("cannot find the file")
        || lower.contains("cannot find the path")
    {
        "not-found"
    } else if lower.contains("couldnotaccess")
        || lower.contains("access is denied")
        || lower.contains("permission denied")
        || lower.contains("in use")
        || lower.contains("being used")
        || lower.contains("share violation")
        || lower.contains("sharing violation")
        || lower.contains("locked")
    {
        "access-denied"
    } else if lower.contains("i/o error")
        || lower.contains("io error")
        || lower.contains("device is not ready")
        || lower.contains("crc error")
        || lower.contains("data error")
    {
        "io-error"
    } else {
        "unknown"
    }
    .to_string();

    // Only disk I/O style errors are treated as fatal
    let fatal = code == "io-error";

    let item = FailedItem {
        path: path.display().to_string(),
        code,
        message: msg.to_string(),
    };

    (item, fatal)
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum CollisionPolicy {
    Overwrite,
    Skip,
    SmartRename,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum RenamePattern {
    #[default]
    OsDefault,
    NameN,         // file(2).txt
    NameCopyN,     // fileCopy2.txt
    NameParenN,    // file2.txt
    NamePaddedN,   // file 001.txt
    NameDashN,     // file - 2.txt
}

#[derive(Debug, Deserialize)]
pub struct PasteRequest {
    pub target_dir: PathBuf,
    #[serde(default)]
    pub move_instead_of_copy: bool,
    pub collision: CollisionPolicy,
    #[serde(default)]
    pub target_name_override: Option<String>,
    #[serde(default)]
    pub rename_pattern: RenamePattern,
}

#[derive(Debug, Serialize)]
pub struct FileFacts {
    pub size: u64,
    pub modified_ms: u64,
    pub is_dir: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub owner: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ConflictProbeResult {
    pub filename: String,
    pub src_folder: String,
    pub dst_folder: String,
    pub exists: bool,
    pub src: Option<FileFacts>,
    pub dst: Option<FileFacts>,
    pub suggested_name: Option<String>,
}

#[derive(Default)]
pub struct AbortFlags(pub RwLock<HashSet<String>>);

impl AbortFlags {
    pub async fn set(&self, id: &str) {
        self.0.write().await.insert(id.to_string());
    }
    pub async fn is_set(&self, id: &str) -> bool {
        self.0.read().await.contains(id)
    }
    #[allow(dead_code)]
    pub async fn clear(&self, id: &str) {
        self.0.write().await.remove(id);
    }
}

#[cfg(windows)]
fn clear_readonly_recursive(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    let mut perms = metadata.permissions();
    if perms.readonly() {
        perms.set_readonly(false);
        fs::set_permissions(path, perms)?;
    }

    if metadata.is_dir() {
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            clear_readonly_recursive(&entry.path())?;
        }
    }

    Ok(())
}

#[cfg(not(windows))]
fn clear_readonly_recursive(_path: &Path) -> io::Result<()> {
    Ok(())
}

/// Windows-specific implementation using Shell32 SHFileOperation
/// This preserves folder structure in Recycle Bin (unlike trash crate)
#[cfg(windows)]
fn delete_path_to_trash_windows(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use std::ffi::OsStr;
    use winapi::um::shellapi::{SHFileOperationW, SHFILEOPSTRUCTW, FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_SILENT};

    // Convert path to wide string (Windows UTF-16)
    let wide_path: Vec<u16> = OsStr::new(path.to_str().ok_or("Invalid path")?)
        .encode_wide()
        .chain(std::iter::once(0)) // Null terminator
        .chain(std::iter::once(0)) // Double null terminator (required by SHFileOperation)
        .collect();

    let mut file_op = SHFILEOPSTRUCTW {
        hwnd: std::ptr::null_mut(),
        wFunc: FO_DELETE as u32,
        pFrom: wide_path.as_ptr(),
        pTo: std::ptr::null(),
        fFlags: FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT,
        fAnyOperationsAborted: 0,
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: std::ptr::null(),
    };

    unsafe {
        let result = SHFileOperationW(&mut file_op);
        if result == 0 && file_op.fAnyOperationsAborted == 0 {
            eprintln!("[delete_to_trash] ✅ Windows Shell moved to Recycle Bin: {}", path.display());
            Ok(())
        } else {
            eprintln!("[delete_to_trash] ❌ SHFileOperation failed: code {}, aborted: {}, path: {}", result, file_op.fAnyOperationsAborted, path.display());
            Err(format!("SHFileOperation failed: code {}, aborted: {}", result, file_op.fAnyOperationsAborted))
        }
    }
}

fn delete_path_to_trash_with_retry(path: &Path) -> Result<(), String> {
    eprintln!("[delete_to_trash] 🔍 Attempting trash: {}", path.display());
    
    // ✅ Use Windows-specific implementation to preserve folder structure
    #[cfg(windows)]
    {
        match delete_path_to_trash_windows(path) {
            Ok(()) => return Ok(()),
            Err(err) => {
                eprintln!("[delete_to_trash] ⚠️ Windows Shell failed, trying trash crate: {}", err);
            }
        }
    }
    
    // Fallback: Use trash crate (for non-Windows or if Windows method fails)
    match trash::delete(path) {
        Ok(()) => Ok(()),
        Err(err) => {
            // Error logging disabled to reduce noise

            match &err {
                TrashError::CouldNotAccess { .. } => {
                    let exists_now = path.exists();
                    if !exists_now {
                        return Err(format!(
                            "CouldNotAccess:already-missing: {}",
                            path.display()
                        ));
                    }

                    #[cfg(windows)]
                    {
                        if let Err(attr_err) = clear_readonly_recursive(path) {
                            return Err(format!(
                                "CouldNotAccess:access-denied-clear-failed: {} ({})",
                                path.display(),
                                attr_err
                            ));
                        }

                        match trash::delete(path) {
                            Ok(()) => Ok(()),
                            Err(retry_err) => {
                                Err(format!(
                                    "CouldNotAccess:access-denied-after-retry: {} ({})",
                                    path.display(),
                                    retry_err
                                ))
                            }
                        }
                    }

                    #[cfg(not(windows))]
                    {
                        Err(format!(
                            "CouldNotAccess:access-denied: {} ({})",
                            path.display(),
                            err
                        ))
                    }
                }
                other => Err(format!(
                    "TrashError:{}: {} ({:?})",
                    std::any::type_name::<TrashError>(),
                    path.display(),
                    other
                )),
            }
        }
    }
}

fn modified_ms(meta: &fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()
        .and_then(|ts| ts.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

fn collect_file_facts(path: &Path) -> Option<FileFacts> {
    let meta = fs::metadata(path).ok()?;
    let is_dir = meta.is_dir();
    let mut width = None;
    let mut height = None;

    if !is_dir {
        if let Ok((w, h)) = image_dimensions(path) {
            width = Some(w);
            height = Some(h);
        }
    }

    Some(FileFacts {
        size: if is_dir { 0 } else { meta.len() },
        modified_ms: modified_ms(&meta).unwrap_or(0),
        is_dir,
        width,
        height,
        owner: None,
    })
}

#[tauri::command]
pub fn probe_single_conflict(
    src_path: String,
    target_dir: String,
    desired_name: Option<String>,
) -> Result<ConflictProbeResult, String> {
    let src_path_buf = PathBuf::from(&src_path);
    if !src_path_buf.exists() {
        return Err(format!("Source path does not exist: {src_path}"));
    }

    let dst_dir = PathBuf::from(&target_dir);

    let filename = desired_name
        .filter(|s| !s.is_empty())
        .or_else(|| {
            src_path_buf
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string())
        })
        .ok_or_else(|| "Unable to determine filename".to_string())?;

    // Sanitize: strip drive-letter prefix (e.g. "D:big-5-7GB" → "big-5-7GB")
    // This can happen when clipboard stores drive-relative paths without backslash
    let filename = if filename.len() > 2 && filename.as_bytes()[1] == b':' {
        let ch = filename.as_bytes()[0];
        if ch.is_ascii_alphabetic() {
            filename[2..].to_string()
        } else {
            filename
        }
    } else {
        filename
    };

    let target_path = dst_dir.join(&filename);
    let exists = target_path.exists();
    let suggested_name = if exists {
        smart_rename_path(&target_path, &RenamePattern::OsDefault)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
    } else {
        None
    };

    let src_folder = src_path_buf
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| String::new());
    let dst_folder = dst_dir.to_string_lossy().to_string();

    Ok(ConflictProbeResult {
        filename,
        src_folder,
        dst_folder,
        exists,
        src: collect_file_facts(&src_path_buf),
        dst: if exists {
            collect_file_facts(&target_path)
        } else {
            None
        },
        suggested_name,
    })
}

fn smart_rename_path(dest: &Path, pattern: &RenamePattern) -> PathBuf {
    let parent = dest.parent().unwrap_or_else(|| Path::new("."));
    let stem = dest.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let ext = dest.extension().and_then(|s| s.to_str()).unwrap_or("");

    for i in 1..10_000 {
        let new_stem = match pattern {
            RenamePattern::OsDefault | RenamePattern::NameN => {
                // Windows default: "file (2)" with space
                format!("{} ({})", stem, i)
            }
            RenamePattern::NameCopyN => {
                // Mac/Linux style: "fileCopy2"
                format!("{}Copy{}", stem, i)
            }
            RenamePattern::NameParenN => {
                // No space, no parens: "file2"
                format!("{}{}", stem, i)
            }
            RenamePattern::NamePaddedN => {
                // Padded: "file 001"
                format!("{} {:03}", stem, i)
            }
            RenamePattern::NameDashN => {
                // Dash: "file - 2"
                format!("{} - {}", stem, i)
            }
        };
        
        let candidate = if ext.is_empty() {
            parent.join(&new_stem)
        } else {
            parent.join(format!("{}.{}", new_stem, ext))
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    dest.to_path_buf()
}

async fn ensure_dir(path: &Path) -> Result<(), String> {
    tokio::fs::create_dir_all(path)
        .await
        .map_err(|e| e.to_string())
}

fn resolve_destination(
    dst_dir: &Path,
    src: &Path,
    collision: &CollisionPolicy,
    override_name: Option<&str>,
    pattern: &RenamePattern,
) -> PathBuf {
    let base: OsString = match override_name {
        Some(name) => OsString::from(name),
        None => src
            .file_name()
            .map(|s| s.to_os_string())
            .unwrap_or_else(OsString::new),
    };

    let mut dest = dst_dir.join(base);

    if dest.exists() {
        match collision {
            CollisionPolicy::Overwrite => { /* keep dest, will overwrite */ }
            CollisionPolicy::Skip => { /* caller will skip */ }
            CollisionPolicy::SmartRename => {
                dest = smart_rename_path(&dest, pattern);
            }
        }
    }
    dest
}

fn parent_dir_for_common_ancestor<'a>(path: &'a Path) -> &'a Path {
    path.parent().unwrap_or(path)
}

fn shared_ancestor_dir(paths: &[&Path]) -> Option<PathBuf> {
    let first = *paths.first()?;
    let mut common_components: Vec<Component<'_>> = parent_dir_for_common_ancestor(first)
        .components()
        .collect();

    for path in paths.iter().skip(1) {
        let components: Vec<Component<'_>> = parent_dir_for_common_ancestor(path)
            .components()
            .collect();
        let keep_len = common_components
            .iter()
            .zip(components.iter())
            .take_while(|(left, right)| left.as_os_str() == right.as_os_str())
            .count();
        common_components.truncate(keep_len);
        if common_components.is_empty() {
            break;
        }
    }

    if common_components.is_empty() {
        return None;
    }

    let mut ancestor = PathBuf::new();
    for component in common_components {
        ancestor.push(component.as_os_str());
    }
    Some(ancestor)
}

fn sanitize_root_label(label: &str) -> String {
    label
        .trim_end_matches(['\\', '/', ':'])
        .replace(['\\', '/', ':', '$'], "_")
}

fn fallback_multi_item_relative_path(path: &Path) -> PathBuf {
    let mut relative = PathBuf::new();
    let mut components = path.components();

    if let Some(first) = components.next() {
        match first {
            Component::Prefix(prefix) => {
                let label = sanitize_root_label(&prefix.as_os_str().to_string_lossy());
                if !label.is_empty() {
                    relative.push(label);
                }
            }
            Component::RootDir => {}
            other => relative.push(other.as_os_str()),
        }
    }

    for component in components {
        match component {
            Component::RootDir => {}
            other => relative.push(other.as_os_str()),
        }
    }

    if relative.as_os_str().is_empty() {
        if let Some(name) = path.file_name() {
            relative.push(name);
        }
    }

    relative
}

// 🔍 SEARCH: "paste common ancestor" | "multi item relative dest"
// CRITICAL for next agent:
// 1) Multi-item paste must strip the shared ancestor DIRECTORY, not just the drive prefix.
// 2) Same-parent siblings paste flat; mixed-parent roots preserve only the folders below the shared ancestor.
// 3) The returned path here must stay relative so target_dir.join(...) never drops the destination root.
fn multi_item_relative_dest_path(src: &Path, common_ancestor: Option<&Path>) -> PathBuf {
    if let Some(ancestor) = common_ancestor {
        if let Ok(relative) = src.strip_prefix(ancestor) {
            if !relative.as_os_str().is_empty() {
                return relative.to_path_buf();
            }
        }
    }

    fallback_multi_item_relative_path(src)
}

#[tauri::command]
pub async fn paste_from_clipboard(
    app: tauri::AppHandle,
    clip: tauri::State<'_, ClipboardState>,
    aborts: tauri::State<'_, AbortFlags>,
    req: PasteRequest,
) -> Result<String, String> {
    let op_id = Uuid::new_v4().to_string();
    let clipboard = clip.0.lock().clone();

    if clipboard.items.is_empty() || clipboard.kind.is_none() {
        return Err("Clipboard is empty".into());
    }

    let PasteRequest {
        target_dir,
        move_instead_of_copy,
        collision,
        target_name_override,
        rename_pattern,
    } = req;

    ensure_dir(&target_dir).await?;

    // Debug logging disabled to reduce noise
    // eprintln!("[paste] Start: {} items -> {}", clipboard.items.len(), target_dir.display());

    // Scan for totals (count BOTH files AND directories to match frontend estimation)
    let mut total: u64 = 0;
    for it in &clipboard.items {
        if it.path.is_dir() {
            // WalkDir includes root dir, but we want to count it separately as top-level item
            // So we skip the first entry (root) to avoid double-counting
            for (idx, entry) in WalkDir::new(&it.path).into_iter().enumerate() {
                if let Ok(e) = entry {
                    // Skip root directory (idx 0) since it's already counted as clipboard item
                    if idx == 0 {
                        continue;
                    }
                    // Count both files and directories (matches frontend folderSizeEstimator)
                    if e.path().is_file() || e.path().is_dir() {
                        total += 1;
                    }
                }
            }
            // Count the root directory (clipboard item itself)
            total += 1;
        } else {
            total += 1;
        }
    }
    // eprintln!("[paste] Scan: {} items", total);

    emit_progress(
        &app,
        ProgressEvent {
            op_id: op_id.clone(),
            phase: "scan".into(),
            current: 0,
            total,
            item: None,
            message: None,
        },
    );

    let mut processed = 0u64;
    let move_mode = matches!(clipboard.kind, Some(ClipKind::Cut)) && move_instead_of_copy;

    let override_name = if clipboard.items.len() == 1 {
        target_name_override.as_deref()
    } else {
        None
    };

    // 🔍 SEARCH: "paste common ancestor" - compute relative destinations from shared ancestor dir
    // CRITICAL: multi-item paste must strip the SHARED ANCESTOR DIRECTORY of the copied roots.
    // Examples:
    // - V:\A\foo + V:\A\bar -> foo, bar
    // - V:\A\foo + V:\B\bar -> A\foo, B\bar
    // Single-item paste still falls back to resolve_destination (name-only, supports SmartRename).
    let actual_paths: Vec<&Path> = clipboard.items.iter()
        .filter_map(|it| {
            let path_str = it.path.to_str()?;
            if !path_str.starts_with('-') { Some(it.path.as_path()) } else { None }
        })
        .collect();

    let common_ancestor = if actual_paths.len() > 1 {
        shared_ancestor_dir(&actual_paths)
    } else {
        None
    };
    eprintln!(
        "[paste] 🔍 common_ancestor={:?} items={}",
        common_ancestor.as_ref().map(|p| p.display().to_string()),
        actual_paths.len()
    );

    // Perform copy/move
    for it in &clipboard.items {
        // Skip partition markers (metadata paths prefixed with "-")
        if it.path.to_str().map(|s| s.starts_with('-')).unwrap_or(false) {
            eprintln!("[paste] ⏭️ Skipping partition marker: {}", it.path.display());
            continue;
        }
        
        if aborts.is_set(&op_id).await {
            return Err("Operation cancelled".into());
        }

        let src = &it.path;
        eprintln!("[paste] 📄 Processing: {} (is_file={}, is_dir={}, exists={})", 
            src.display(), src.is_file(), src.is_dir(), src.exists());
        
        // 🔍 SEARCH: "paste dest relative path" - build final_dest from shared ancestor relative path
        // CRITICAL: multi-item paste must preserve only the folders BELOW the shared ancestor.
        // Same-parent siblings stay flat; mixed parents create the needed nested destination folders.
        let dest = if actual_paths.len() > 1 {
            let rel_path = multi_item_relative_dest_path(src, common_ancestor.as_deref());
            let final_dest = target_dir.join(&rel_path);
            // 🔍 SEARCH: "paste parent mkdir" - create intermediate dirs before copy
            if let Some(parent) = final_dest.parent() {
                if !parent.exists() {
                    eprintln!("[paste] 📁 mkdir -p {}", parent.display());
                    tokio::fs::create_dir_all(parent).await
                        .map_err(|e| format!("create_dir_all {}: {}", parent.display(), e))?;
                }
            }
            eprintln!("[paste] ✓ {} -> {} (rel: {})", src.display(), final_dest.display(), rel_path.display());
            final_dest
        } else {
            resolve_destination(&target_dir, src, &collision, override_name, &rename_pattern)
        };

        // BELT-AND-SUSPENDERS: Pure-string self-copy/ancestor check (no filesystem calls).
        // This catches the case where target_dir IS the source or a sub-folder of it,
        // regardless of whether dest exists on disk.
        if src.is_dir() {
            fn norm_str(p: &Path) -> String {
                p.to_string_lossy().to_lowercase().replace('/', "\\")
                    .trim_end_matches('\\').to_string()
            }
            let src_norm = norm_str(src);
            let tgt_norm = norm_str(&target_dir);
            if tgt_norm == src_norm || tgt_norm.starts_with(&format!("{}\\", src_norm)) {
                return Err(format!(
                    "Cannot paste folder into itself or a subfolder (string check): {} → {}",
                    src.display(), target_dir.display()
                ));
            }
        }

        // 🔍 SEARCH: "prevent self-copy" - Check if copying folder to same location (BEFORE rename resolution)
        if src.is_dir() {
            // Get what the base name would be (before SmartRename)
            let base_name: OsString = match override_name {
                Some(name) => OsString::from(name),
                None => src
                    .file_name()
                    .map(|s| s.to_os_string())
                    .unwrap_or_else(OsString::new),
            };
            let potential_dest = target_dir.join(&base_name);
            
            // CRITICAL: Prevent copying folder into itself or its descendant (infinite recursion)
            // Check both: is destination a child of source AND is source being copied to its own parent
            if is_descendant(&potential_dest, src) {
                return Err(format!(
                    "Cannot paste folder into itself or a subfolder: {} → {}",
                    src.display(),
                    potential_dest.display()
                ));
            }
            
            // Also check if copying to parent directory with same name (before SmartRename)
            // This catches: D:\157files → D:\ (would create D:\157files (2))
            if potential_dest.exists() && potential_dest.is_dir() {
                if is_descendant(&potential_dest, src) || is_descendant(src, &potential_dest) {
                    return Err(format!(
                        "Cannot copy folder to a location that would create nested copies: {}",
                        src.display()
                    ));
                }
            }
        }

        // CRITICAL: Prevent circular copy - copying folder into itself creates infinite nesting
        if src.is_dir() && is_descendant(&dest, src) {
            return Err(format!(
                "Cannot paste folder into itself or a subfolder: {}",
                src.display()
            ));
        }

        // CRITICAL: Detect corrupted source folders with excessive depth
        // This catches folders that were previously corrupted by infinite copy-paste
        if src.is_dir() {
            const MAX_SAFE_DEPTH: usize = 20; // Prevent excessive nesting from recursive copies
            let mut max_depth_found: usize = 0;
            let mut sample_count: usize = 0;
            const SAMPLE_LIMIT: usize = 1000; // Quick sample, don't scan entire tree
            
            for entry in WalkDir::new(src).follow_links(false).into_iter().take(SAMPLE_LIMIT) {
                if let Ok(e) = entry {
                    let depth = e.depth();
                    if depth > max_depth_found {
                        max_depth_found = depth;
                    }
                    sample_count += 1;
                    
                    // Early exit if we find excessive depth
                    if max_depth_found > MAX_SAFE_DEPTH {
                        return Err(format!(
                            "Source folder appears corrupted (depth {} detected). Cannot copy folders with excessive nesting. Path: {}",
                            max_depth_found,
                            src.display()
                        ));
                    }
                }
            }
            
            // Also warn if we hit sample limit (might indicate huge/corrupted folder)
            if sample_count >= SAMPLE_LIMIT && max_depth_found > 50 {
                eprintln!("[paste] ⚠️ Large folder with depth {}: {}", max_depth_found, src.display());
            }
        }

        if src.is_file() {
            if dest.exists() && matches!(collision, CollisionPolicy::Skip) {
                eprintln!("[paste] ⏭️ Skipping file (dest exists, policy=Skip): {}", dest.display());
                continue;
            }

            // Ensure parent directory exists when preserving structure
            if let Some(parent) = dest.parent() {
                if !parent.exists() {
                    eprintln!("[paste] 📁 Creating parent dir: {}", parent.display());
                    tokio::fs::create_dir_all(parent)
                        .await
                        .map_err(|e| format!("Failed to create parent directory: {}", e))?;
                }
            }

            eprintln!("[paste] 📋 Copying file: {} -> {}", src.display(), dest.display());
            tokio::fs::copy(src, &dest)
                .await
                .map_err(|e| {
                    eprintln!("[paste] ❌ Copy failed: {} -> {} : {}", src.display(), dest.display(), e);
                    e.to_string()
                })?;
            eprintln!("[paste] ✅ Copied: {}", dest.display());
            processed += 1;

            emit_progress(
                &app,
                ProgressEvent {
                    op_id: op_id.clone(),
                    phase: if move_mode { "move" } else { "copy" }.into(),
                    current: processed,
                    total,
                    item: Some(dest.display().to_string()),
                    message: None,
                },
            );

            if move_mode {
                let _ = tokio::fs::remove_file(src).await;
            }
        } else if src.is_dir() {
            if dest.exists() && matches!(collision, CollisionPolicy::Skip) {
                continue;
            }

            if dest.exists() && matches!(collision, CollisionPolicy::Overwrite) {
                tokio::fs::remove_dir_all(&dest)
                    .await
                    .map_err(|e| e.to_string())?;
            }

            // Walk and copy directory contents (root folder counted by WalkDir below)
            tokio::fs::create_dir_all(&dest)
                .await
                .map_err(|e| e.to_string())?;

            for entry in WalkDir::new(src).follow_links(false) {
                if aborts.is_set(&op_id).await {
                    return Err("Operation cancelled".into());
                }

                let entry = entry.map_err(|e| e.to_string())?;
                let entry_path = entry.path();
                let rel_path = entry_path.strip_prefix(src).unwrap_or(entry_path);
                let target_path = dest.join(rel_path);

                if entry_path.is_dir() {
                    tokio::fs::create_dir_all(&target_path)
                        .await
                        .map_err(|e| e.to_string())?;
                    
                    // Count directory creation in progress (matches frontend estimation)
                    processed += 1;
                    
                    emit_progress(
                        &app,
                        ProgressEvent {
                            op_id: op_id.clone(),
                            phase: if move_mode { "move" } else { "copy" }.into(),
                            current: processed,
                            total,
                            item: Some(target_path.display().to_string()),
                            message: None,
                        },
                    );
                } else if entry_path.is_file() {
                    if let Some(parent) = target_path.parent() {
                        tokio::fs::create_dir_all(parent)
                            .await
                            .map_err(|e| e.to_string())?;
                    }
                    tokio::fs::copy(entry_path, &target_path)
                        .await
                        .map_err(|e| e.to_string())?;
                    processed += 1;

                    emit_progress(
                        &app,
                        ProgressEvent {
                            op_id: op_id.clone(),
                            phase: if move_mode { "move" } else { "copy" }.into(),
                            current: processed,
                            total,
                            item: Some(target_path.display().to_string()),
                            message: None,
                        },
                    );
                }
            }

            if move_mode {
                tokio::fs::remove_dir_all(src)
                    .await
                    .map_err(|e| e.to_string())?;
            }
        } else {
            // Item is neither file nor directory - log and skip
            eprintln!("[paste] ⚠️ Skipping item (not file or dir): {} (exists: {})", src.display(), src.exists());
        }
    }

    // Clear cut board after successful move
    if move_mode {
        let mut g = clip.0.lock();
        g.kind = None;
        g.items.clear();
    }

    // eprintln!("[paste] Done: {}/{} items", processed, total);

    emit_progress(
        &app,
        ProgressEvent {
            op_id: op_id.clone(),
            phase: "done".into(),
            current: processed,
            total,
            item: None,
            message: None,
        },
    );

    Ok(op_id)
}

#[tauri::command]
pub async fn cancel_file_operation(
    aborts: tauri::State<'_, AbortFlags>,
    op_id: String,
) -> Result<(), String> {
    aborts.set(&op_id).await;
    Ok(())
}

#[tauri::command]
pub async fn delete_to_trash(
    app: tauri::AppHandle,
    aborts: tauri::State<'_, AbortFlags>,
    paths: Vec<String>,
    job_id: Option<String>,
) -> Result<DeleteSummary, String> {
    let mut cnt = 0u64;
    let total = paths.len() as u64;  // Count top-level paths (frontend handles detailed estimation)
    let op_id = job_id.unwrap_or_else(|| Uuid::new_v4().to_string());
    
    let mut deleted_paths: Vec<String> = Vec::new();
    let mut failed_items: Vec<FailedItem> = Vec::new();

    // Debug logging disabled to reduce noise
    // eprintln!("[delete_to_trash] Job: {}, {} paths", op_id, total);

    // Note: Frontend handles detailed item counting via estimateDeleteSize
    // Backend reports path-level progress since trash operations are atomic
    emit_progress(
        &app,
        ProgressEvent {
            op_id: op_id.clone(),
            phase: "preparing".into(),
            current: 0,
            total,
            item: None,
            message: Some("Preparing…".into()),
        },
    );

    for p in paths {
        if aborts.is_set(&op_id).await {
            emit_progress(
                &app,
                ProgressEvent {
                    op_id: op_id.clone(),
                    phase: "cancelled".into(),
                    current: cnt,
                    total,
                    item: None,
                    message: Some("Deletion cancelled.".into()),
                },
            );
            aborts.clear(&op_id).await;
            eprintln!("[delete_to_trash] CANCELLED at {}/{}", cnt, total);
            return Err("Operation cancelled".into());
        }

        let pb = PathBuf::from(p);
        let path_for_task = pb.clone();
        let task_result =
            tokio::task::spawn_blocking(move || delete_path_to_trash_with_retry(&path_for_task)).await;

        match task_result {
            Ok(Ok(())) => {
                deleted_paths.push(pb.display().to_string());
            }
            Ok(Err(msg)) => {
                let (failed_item, fatal) = classify_delete_error(&pb, &msg);
                failed_items.push(failed_item);

                // Still emit an item-level error for logging/telemetry
                emit_progress(
                    &app,
                    ProgressEvent {
                        op_id: op_id.clone(),
                        phase: "error".into(), // now treated as *item* error on the frontend
                        current: cnt,
                        total,
                        item: Some(pb.display().to_string()),
                        message: Some(msg.clone()),
                    },
                );
                // eprintln!("[delete_to_trash] FAILED: {}", pb.display());

                if fatal {
                    // Disk I/O style failure → abort whole operation
                aborts.clear(&op_id).await;
                return Err(msg);
                }

                // Non-fatal (locked / missing) → continue with next path
            }
            Err(join_err) => {
                // Spawn join failures are treated as fatal bugs
                let msg = join_err.to_string();
                let (failed_item, _fatal) = classify_delete_error(&pb, &msg);
                failed_items.push(failed_item);

                emit_progress(
                    &app,
                    ProgressEvent {
                        op_id: op_id.clone(),
                        phase: "error".into(),
                        current: cnt,
                        total,
                        item: Some(pb.display().to_string()),
                        message: Some(msg.clone()),
                    },
                );
                // eprintln!("[delete_to_trash] TASK JOIN FAILED: {}", pb.display());
                aborts.clear(&op_id).await;
                return Err(msg);
            }
        }

        cnt += 1;

        emit_progress(
            &app,
            ProgressEvent {
                op_id: op_id.clone(),
                phase: "delete".into(),
                current: cnt,
                total,
                item: Some(pb.display().to_string()),
                message: None,
            },
        );
    }

    emit_progress(
        &app,
        ProgressEvent {
            op_id: op_id.clone(),
            phase: "done".into(),
            current: cnt,
            total,
            item: None,
            message: Some("Deletion complete.".into()),
        },
    );

    aborts.clear(&op_id).await;

    Ok(DeleteSummary {
        deleted: deleted_paths,
        failed: failed_items,
    })
}

#[tauri::command]
pub async fn delete_permanent(
    app: tauri::AppHandle,
    aborts: tauri::State<'_, AbortFlags>,
    paths: Vec<String>,
    job_id: Option<String>,
) -> Result<DeleteSummary, String> {
    let mut cnt = 0u64;
    let total = paths.len() as u64;
    let op_id = job_id.unwrap_or_else(|| Uuid::new_v4().to_string());
    
    eprintln!("[delete_permanent] START {} paths, op_id={}", total, &op_id[..8]);
    let start = std::time::Instant::now();
    
    let mut deleted_paths: Vec<String> = Vec::new();
    let mut failed_items: Vec<FailedItem> = Vec::new();

    emit_progress(
        &app,
        ProgressEvent {
            op_id: op_id.clone(),
            phase: "preparing".into(),
            current: 0,
            total,
            item: None,
            message: Some("Preparing permanent delete…".into()),
        },
    );

    for p in paths {
        if aborts.is_set(&op_id).await {
            emit_progress(
                &app,
                ProgressEvent {
                    op_id: op_id.clone(),
                    phase: "cancelled".into(),
                    current: cnt,
                    total,
                    item: None,
                    message: Some("Deletion cancelled.".into()),
                },
            );
            aborts.clear(&op_id).await;
            eprintln!("[delete_permanent] CANCELLED at {}/{}", cnt, total);
            return Err("Operation cancelled".into());
        }

        let pb = PathBuf::from(&p);
        eprintln!("[delete_permanent] 🔍 Processing: '{}' exists={} is_dir={}", 
            p, pb.exists(), pb.is_dir());
        
        // Windows: Use win_delete for directories (handles deep paths with \\?\)
        #[cfg(windows)]
        let op_res = {
            if pb.is_dir() {
                // Create cancellation flag - check it before starting
                // win_delete internally checks this flag periodically
                let cancel_flag = Arc::new(AtomicBool::new(false));
                
                // If already cancelled, set the flag
                if aborts.is_set(&op_id).await {
                    cancel_flag.store(true, Ordering::Relaxed);
                }
                
                win_delete::delete_tree_async(pb.clone(), cancel_flag).await
            } else {
                tokio::fs::remove_file(&pb).await.map_err(|e| e.to_string()).map(|_| 0u64)
            }
        };
        
        // Non-Windows: Use standard tokio fs operations
        #[cfg(not(windows))]
        let op_res: Result<u64, String> = if pb.is_dir() {
            tokio::fs::remove_dir_all(&pb)
                .await
                .map_err(|e| e.to_string())
                .map(|_| 0u64)
        } else {
            tokio::fs::remove_file(&pb).await.map_err(|e| e.to_string()).map(|_| 0u64)
        };

        match op_res {
            Ok(_count) => {
                deleted_paths.push(pb.display().to_string());
            }
            Err(msg) => {
                eprintln!("[delete_permanent] FAIL: {} - {}", pb.display(), msg);
                let (failed_item, fatal) = classify_delete_error(&pb, &msg);
                failed_items.push(failed_item);

            emit_progress(
                &app,
                ProgressEvent {
                    op_id: op_id.clone(),
                    phase: "error".into(),
                    current: cnt,
                    total,
                    item: Some(pb.display().to_string()),
                    message: Some(msg.clone()),
                },
            );

                if fatal {
            eprintln!("[delete_permanent] FATAL: {}", msg);
            aborts.clear(&op_id).await;
            return Err(msg);
                }

                // Non-fatal: keep going
            }
        }

        cnt += 1;

        emit_progress(
            &app,
            ProgressEvent {
                op_id: op_id.clone(),
                phase: "delete".into(),
                current: cnt,
                total,
                item: Some(pb.display().to_string()),
                message: Some("permanent".into()),
            },
        );
    }

    emit_progress(
        &app,
        ProgressEvent {
            op_id: op_id.clone(),
            phase: "done".into(),
            current: cnt,
            total,
            item: None,
            message: Some("Permanent delete complete.".into()),
        },
    );

    aborts.clear(&op_id).await;

    let elapsed = start.elapsed();
    eprintln!("[delete_permanent] DONE ok={} fail={} {:.1}s", deleted_paths.len(), failed_items.len(), elapsed.as_secs_f32());

    Ok(DeleteSummary {
        deleted: deleted_paths,
        failed: failed_items,
    })
}


// =============================================
// Copy/Move Operations (Migrated from fs_ops.rs)
// =============================================

#[derive(Debug, Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum ConflictStrategy {
    Skip,
    Overwrite,
    Rename,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct FileOpItemResult {
    pub src: String,
    pub dest: String,
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct BatchResult {
    pub batch_id: Option<String>,
    pub results: Vec<FileOpItemResult>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ConflictEntry {
    pub src: String,
    pub default_dest: String,
    pub exists: bool,
    pub suggested_rename: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
enum JItem {
    Copy { dest: String },
    Move { from: String, to: String },
    OverwriteBackup { dest: String, backup: String },
}

#[derive(Debug, Deserialize, Serialize)]
struct Journal {
    id: String,
    items: Vec<JItem>,
    ts: u64,
}

#[derive(Debug, Serialize)]
pub struct UndoResult {
    pub ok: bool,
    pub restored: usize,
    pub errors: usize,
    pub batch_id: Option<String>,
}

fn undo_root() -> PathBuf {
    std::env::temp_dir().join("filesup_undo")
}

fn now_id() -> String {
    let ts = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis();
    format!("batch-{}", ts)
}

fn write_journal(j: &Journal) -> io::Result<()> {
    let dir = undo_root().join(&j.id);
    fs::create_dir_all(&dir)?;
    let path = dir.join("journal.json");
    fs::write(path, serde_json::to_vec(j).unwrap())
}

fn read_latest_journal() -> io::Result<Journal> {
    let root = undo_root();
    let mut latest: Option<(u64, PathBuf)> = None;
    if !root.exists() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "No undo batches"));
    }
    for entry in fs::read_dir(&root)? {
        let e = entry?;
        let md = e.metadata()?;
        let ts = md.modified()?.duration_since(UNIX_EPOCH).unwrap().as_secs();
        if latest.as_ref().map(|(t, _)| ts > *t).unwrap_or(true) {
            latest = Some((ts, e.path()));
        }
    }
    let journal_path = latest
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "No undo batches"))?
        .1
        .join("journal.json");
    let bytes = fs::read(journal_path)?;
    Ok(serde_json::from_slice(&bytes)
        .map_err(|e| io::Error::new(io::ErrorKind::Other, e.to_string()))?)
}

fn remove_journal_dir(id: &str) -> io::Result<()> {
    let dir = undo_root().join(id);
    if dir.exists() {
        fs::remove_dir_all(dir)?;
    }
    Ok(())
}

fn remove_any(p: &Path) -> io::Result<()> {
    if p.is_dir() {
        fs::remove_dir_all(p)
    } else {
        fs::remove_file(p)
    }
}

fn unique_name(path: &Path) -> PathBuf {
    let mut i = 2u32;
    let parent = path.parent().unwrap_or_else(|| Path::new(""));
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "".into());
    let ext = path
        .extension()
        .map(|s| format!(".{}", s.to_string_lossy()))
        .unwrap_or_default();
    loop {
        let candidate = parent.join(format!("{} ({}){}", stem, i, ext));
        if !candidate.exists() {
            return candidate;
        }
        i += 1;
    }
}

fn is_descendant(dir: &Path, of: &Path) -> bool {
    // Try canonical comparison first (works when both paths exist)
    if let (Ok(d), Ok(o)) = (dir.canonicalize(), of.canonicalize()) {
        return d.starts_with(&o);
    }

    // Fallback: string-based comparison for non-existent paths (e.g. dest not yet created).
    // Normalise separators to lowercase backslash, strip trailing separators.
    fn norm(p: &Path) -> String {
        let s = p.to_string_lossy().to_lowercase().replace('/', "\\");
        s.trim_end_matches('\\').to_string()
    }

    // If the *ancestor* (`of`) exists, canonicalize it so symlinks resolve,
    // but normalise `dir` purely by string (it may not exist yet).
    let of_str = match of.canonicalize() {
        Ok(p) => norm(&p),
        Err(_) => norm(of),
    };
    let dir_str = norm(dir);

    dir_str == of_str || dir_str.starts_with(&format!("{}\\", of_str))
}

fn backup_path_for(batch_id: &str, target: &Path) -> PathBuf {
    let rel = target
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "backup".into());
    let mut p = undo_root().join(batch_id).join("backup");
    p.push(rel);
    let mut i = 2u32;
    let mut cand = p.clone();
    while cand.exists() {
        cand = p.with_file_name(format!(
            "{} ({})",
            p.file_name().unwrap().to_string_lossy(),
            i
        ));
        i += 1;
    }
    cand
}

fn resolve_conflict(target: &mut PathBuf, strategy: ConflictStrategy) -> io::Result<()> {
    if !target.exists() {
        return Ok(());
    }
    match strategy {
        ConflictStrategy::Skip => Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "Target exists (skip)",
        )),
        ConflictStrategy::Overwrite => {
            if target.is_dir() {
                fs::remove_dir_all(&target)?;
            } else {
                fs::remove_file(&target)?;
            }
            Ok(())
        }
        ConflictStrategy::Rename => {
            *target = unique_name(target);
            Ok(())
        }
    }
}

fn resolve_conflict_with_backup(
    target: &mut PathBuf,
    strategy: ConflictStrategy,
    j: &mut Journal,
) -> io::Result<()> {
    if !target.exists() {
        return Ok(());
    }
    match strategy {
        ConflictStrategy::Skip => Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "Target exists (skip)",
        )),
        ConflictStrategy::Overwrite => {
            let backup = backup_path_for(&j.id, target);
            if let Some(parent) = backup.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::rename(&target, &backup)?;
            j.items.push(JItem::OverwriteBackup {
                dest: target.to_string_lossy().to_string(),
                backup: backup.to_string_lossy().to_string(),
            });
            Ok(())
        }
        ConflictStrategy::Rename => {
            *target = unique_name(target);
            Ok(())
        }
    }
}

fn copy_entry(src: &Path, target: &mut PathBuf, strategy: ConflictStrategy) -> io::Result<()> {
    if src.is_dir() {
        copy_dir(src, target, strategy)
    } else {
        copy_file(src, target, strategy).map(|_| ())
    }
}

fn copy_file(src: &Path, target: &mut PathBuf, strategy: ConflictStrategy) -> io::Result<u64> {
    resolve_conflict(target, strategy)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(src, target)
}

fn copy_dir(src: &Path, target: &mut PathBuf, strategy: ConflictStrategy) -> io::Result<()> {
    // Prevent copying folder into itself or its descendant (infinite recursion)
    if is_descendant(target, src) {
        return Err(io::Error::new(
            io::ErrorKind::Other,
            "Cannot copy folder into itself or a descendant",
        ));
    }
    resolve_conflict(target, strategy)?;

    // SAFETY: Snapshot all entries BEFORE creating the dest directory.
    // WalkDir is lazy — if we create dest first, it can discover the newly-created
    // directory and recurse infinitely.  Collecting into a Vec freezes the listing.
    const MAX_COPY_DEPTH: usize = 100;
    let entries: Vec<walkdir::DirEntry> = WalkDir::new(src)
        .max_depth(MAX_COPY_DEPTH)
        .follow_links(false)
        .into_iter()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| io::Error::new(io::ErrorKind::Other, e.to_string()))?;

    fs::create_dir_all(&target)?;
    for entry in &entries {
        let path = entry.path();
        let rel = path.strip_prefix(src).unwrap();
        let dest_path = target.join(rel);
        if path.is_dir() {
            fs::create_dir_all(&dest_path)?;
        } else {
            if let Some(parent) = dest_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(path, &dest_path)?;
        }
    }
    Ok(())
}

fn move_entry(src: &Path, target: &mut PathBuf, strategy: ConflictStrategy) -> io::Result<()> {
    if is_descendant(target, src) {
        return Err(io::Error::new(
            io::ErrorKind::Other,
            "Cannot move into itself or a descendant",
        ));
    }
    resolve_conflict(target, strategy)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    match fs::rename(src, &*target) {
        Ok(_) => Ok(()),
        Err(e) if e.raw_os_error() == Some(18) => {
            let mut tmp_target = target.clone();
            if src.is_dir() {
                copy_dir(src, &mut tmp_target, ConflictStrategy::Overwrite)?;
                fs::remove_dir_all(src)?;
            } else {
                copy_file(src, &mut tmp_target, ConflictStrategy::Overwrite)?;
                fs::remove_file(src)?;
            }
            Ok(())
        }
        Err(e) => Err(e),
    }
}

fn copy_entry_with_journal(
    src: &Path,
    target: &mut PathBuf,
    strategy: ConflictStrategy,
    j: &mut Journal,
) -> io::Result<()> {
    if src.is_dir() {
        copy_dir_with_journal(src, target, strategy, j)
    } else {
        copy_file_with_journal(src, target, strategy, j).map(|_| ())
    }
}

fn copy_file_with_journal(
    src: &Path,
    target: &mut PathBuf,
    strategy: ConflictStrategy,
    j: &mut Journal,
) -> io::Result<u64> {
    resolve_conflict_with_backup(target, strategy, j)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let n = fs::copy(src, &*target)?;
    j.items.push(JItem::Copy {
        dest: target.to_string_lossy().to_string(),
    });
    Ok(n)
}

fn copy_dir_with_journal(
    src: &Path,
    target: &mut PathBuf,
    strategy: ConflictStrategy,
    j: &mut Journal,
) -> io::Result<()> {
    // Prevent copying folder into itself or its descendant (infinite recursion)
    if is_descendant(target, src) {
        return Err(io::Error::new(
            io::ErrorKind::Other,
            "Cannot copy folder into itself or a descendant",
        ));
    }
    resolve_conflict_with_backup(target, strategy, j)?;
    fs::create_dir_all(&target)?;
    for entry in WalkDir::new(src) {
        let entry = entry.map_err(|e| io::Error::new(io::ErrorKind::Other, e.to_string()))?;
        let path = entry.path();
        let rel = path.strip_prefix(src).unwrap();
        let dest_path = target.join(rel);
        if path.is_dir() {
            fs::create_dir_all(&dest_path)?;
        } else {
            if let Some(parent) = dest_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(path, &dest_path)?;
        }
    }
    j.items.push(JItem::Copy {
        dest: target.to_string_lossy().to_string(),
    });
    Ok(())
}

fn move_entry_with_journal(
    src: &Path,
    target: &mut PathBuf,
    strategy: ConflictStrategy,
    j: &mut Journal,
) -> io::Result<()> {
    if is_descendant(target, src) {
        return Err(io::Error::new(
            io::ErrorKind::Other,
            "Cannot move into itself or a descendant",
        ));
    }
    resolve_conflict_with_backup(target, strategy, j)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let target_str = target.to_string_lossy().to_string();
    match fs::rename(src, &*target) {
        Ok(_) => {
            j.items.push(JItem::Move {
                from: src.to_string_lossy().to_string(),
                to: target_str,
            });
            Ok(())
        }
        Err(e) if e.raw_os_error() == Some(18) => {
            if src.is_dir() {
                copy_dir_with_journal(src, target, ConflictStrategy::Overwrite, j)?;
                fs::remove_dir_all(src)?;
            } else {
                copy_file_with_journal(src, target, ConflictStrategy::Overwrite, j)?;
                fs::remove_file(src)?;
            }
            j.items.push(JItem::Move {
                from: src.to_string_lossy().to_string(),
                to: target_str,
            });
            Ok(())
        }
        Err(e) => Err(e),
    }
}

fn run_plan(
    kind: &str,
    items: Vec<String>,
    dests: Vec<String>,
    strategy: ConflictStrategy,
) -> Result<BatchResult, String> {
    if items.len() != dests.len() {
        return Err("items and dests length mismatch".into());
    }
    let mut results: Vec<FileOpItemResult> = Vec::with_capacity(items.len());
    let mut j = Journal {
        id: now_id(),
        items: Vec::new(),
        ts: std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs(),
    };
    for (src, dest) in items.into_iter().zip(dests.into_iter()) {
        let src_p = PathBuf::from(&src);
        let mut dest_p = PathBuf::from(&dest);
        let r = if kind == "copy" {
            copy_entry_with_journal(&src_p, &mut dest_p, strategy, &mut j)
        } else {
            move_entry_with_journal(&src_p, &mut dest_p, strategy, &mut j)
        };
        match r {
            Ok(_) => results.push(FileOpItemResult {
                src,
                dest: dest_p.to_string_lossy().to_string(),
                success: true,
                error: None,
            }),
            Err(e) => results.push(FileOpItemResult {
                src,
                dest: dest_p.to_string_lossy().to_string(),
                success: false,
                error: Some(e.to_string()),
            }),
        }
    }
    if results.iter().any(|r| r.success) {
        write_journal(&j).map_err(|e| e.to_string())?;
        Ok(BatchResult {
            batch_id: Some(j.id),
            results,
        })
    } else {
        Ok(BatchResult {
            batch_id: None,
            results,
        })
    }
}

#[tauri::command]
pub fn preflight_conflicts(items: Vec<String>, dest_root: String) -> Vec<ConflictEntry> {
    let root = PathBuf::from(dest_root);
    items
        .into_iter()
        .map(|src| {
            let name = PathBuf::from(&src)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "".into());
            let default = root.join(&name);
            let exists = default.exists();
            let suggested = if exists {
                Some(unique_name(&default).to_string_lossy().to_string())
            } else {
                None
            };
            ConflictEntry {
                src,
                default_dest: default.to_string_lossy().to_string(),
                exists,
                suggested_rename: suggested,
            }
        })
        .collect()
}

#[tauri::command]
pub fn undo_last_batch() -> Result<UndoResult, String> {
    let journal = read_latest_journal().map_err(|e| e.to_string())?;
    let mut restored = 0usize;
    let mut errors = 0usize;
    for item in journal.items.iter().rev() {
        let r = match item {
            JItem::Copy { dest } => remove_any(Path::new(dest)),
            JItem::Move { from, to } => move_entry(
                Path::new(to),
                &mut PathBuf::from(from),
                ConflictStrategy::Overwrite,
            ),
            JItem::OverwriteBackup { dest, backup } => {
                if let Err(e) = remove_any(Path::new(dest)) {
                    eprintln!("undo remove failed: {}", e);
                }
                fs::create_dir_all(Path::new(dest).parent().unwrap_or(Path::new(".")))
                    .map_err(|e| e.to_string())?;
                fs::rename(backup, dest)
            }
        };
        match r {
            Ok(_) => restored += 1,
            Err(_) => errors += 1,
        }
    }
    remove_journal_dir(&journal.id).ok();
    Ok(UndoResult {
        ok: errors == 0,
        restored,
        errors,
        batch_id: Some(journal.id),
    })
}

#[tauri::command]
pub fn copy_paths_to(
    items: Vec<String>,
    dests: Vec<String>,
    strategy: ConflictStrategy,
) -> Result<BatchResult, String> {
    run_plan("copy", items, dests, strategy)
}

#[tauri::command]
pub fn move_paths_to(
    items: Vec<String>,
    dests: Vec<String>,
    strategy: ConflictStrategy,
) -> Result<BatchResult, String> {
    run_plan("move", items, dests, strategy)
}

#[tauri::command]
pub fn copy_paths(
    items: Vec<String>,
    dest: String,
    strategy: ConflictStrategy,
) -> Vec<FileOpItemResult> {
    let dest_root = PathBuf::from(dest);
    items
        .into_iter()
        .map(|src| {
            let src_path = PathBuf::from(&src);
            let name = src_path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "".into());
            let mut target = dest_root.join(&name);

            match copy_entry(&src_path, &mut target, strategy) {
                Ok(_) => FileOpItemResult {
                    src,
                    dest: target.to_string_lossy().to_string(),
                    success: true,
                    error: None,
                },
                Err(e) => FileOpItemResult {
                    src,
                    dest: target.to_string_lossy().to_string(),
                    success: false,
                    error: Some(e.to_string()),
                },
            }
        })
        .collect()
}

#[tauri::command]
pub fn move_paths(
    items: Vec<String>,
    dest: String,
    strategy: ConflictStrategy,
) -> Vec<FileOpItemResult> {
    let dest_root = PathBuf::from(dest);
    items
        .into_iter()
        .map(|src| {
            let src_path = PathBuf::from(&src);
            let name = src_path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "".into());
            let mut target = dest_root.join(&name);

            match move_entry(&src_path, &mut target, strategy) {
                Ok(_) => FileOpItemResult {
                    src,
                    dest: target.to_string_lossy().to_string(),
                    success: true,
                    error: None,
                },
                Err(e) => FileOpItemResult {
                    src,
                    dest: target.to_string_lossy().to_string(),
                    success: false,
                    error: Some(e.to_string()),
                },
            }
        })
        .collect()
}

