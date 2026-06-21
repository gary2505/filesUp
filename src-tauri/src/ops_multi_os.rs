// ====================================================================
// Multi-OS File Operations (Context Menu Support)
// ====================================================================
//
// PURPOSE: Cross-platform file manager integration
// COMMANDS: reveal_in_os, trash_paths, zip_start, zip_cancel
// SOURCE: GPT5 recommendations for Tauri 2
//
// ====================================================================

use serde::Serialize;
use std::{
    collections::HashMap,
    fs::{self, File},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::{Emitter, Manager};
use trash::os_limited::{list, restore_all};
use walkdir::WalkDir;
use zip::{write::FileOptions, ZipWriter};

// ============ Reveal in OS File Manager ============

#[tauri::command]
pub async fn reveal_in_os(path: String) -> Result<(), String> {
    let p = PathBuf::from(path);
    if !p.exists() {
        return Err(format!("Path does not exist: {:?}", p));
    }

    // File vs directory may influence the reveal command
    let (file_to_select, dir_to_open) = if p.is_dir() {
        (None, Some(p.clone()))
    } else {
        (Some(p.clone()), p.parent().map(|x| x.to_path_buf()))
    };

    // OS-specific implementations
    #[cfg(target_os = "windows")]
    {
        // Explorer selection
        if let Some(fp) = file_to_select {
            let arg = format!("/select,{}", fp.display());
            Command::new("explorer.exe")
                .arg(arg)
                .spawn()
                .map_err(|e| format!("Failed to run explorer: {e}"))?;
            return Ok(());
        }
        // Open directory if folder
        if let Some(dir) = dir_to_open {
            Command::new("explorer.exe")
                .arg(dir)
                .spawn()
                .map_err(|e| format!("Failed to run explorer: {e}"))?;
            return Ok(());
        }
        return Err("Could not determine path to open".into());
    }

    #[cfg(target_os = "macos")]
    {
        // Finder reveal with `open -R`
        if let Some(fp) = file_to_select {
            Command::new("open")
                .arg("-R")
                .arg(&fp)
                .spawn()
                .map_err(|e| format!("Failed to run open -R: {e}"))?;
            return Ok(());
        }
        // Open folder in Finder
        if let Some(dir) = dir_to_open {
            Command::new("open")
                .arg(&dir)
                .spawn()
                .map_err(|e| format!("Failed to run open: {e}"))?;
            return Ok(());
        }
        return Err("Could not determine path to open".into());
    }

    #[cfg(target_os = "linux")]
    {
        use which::which;

        // Try known file managers that support --select or similar:
        let try_select = |bin: &str, select_flag: &str, file: &Path| -> Result<bool, String> {
            if which(bin).is_ok() {
                Command::new(bin)
                    .args([select_flag, &file.to_string_lossy()])
                    .spawn()
                    .map_err(|e| format!("spawn error: {e}"))?;
                return Ok(true);
            }
            Ok(false)
        };

        if let Some(fp) = &file_to_select {
            // Order: nautilus, nemo, dolphin, thunar, caja (best coverage)
            let tried = try_select("nautilus", "--select", fp)?
                || try_select("nemo", "--select", fp)?
                || try_select("dolphin", "--select", fp)?
                || try_select("thunar", "--select", fp)?
                || try_select("caja", "--select", fp)?;
            if tried {
                return Ok(());
            }
            // Fallback: open parent directory with xdg-open
            if let Some(parent) = fp.parent() {
                Command::new("xdg-open")
                    .arg(parent)
                    .spawn()
                    .map_err(|e| format!("Failed to run xdg-open: {e}"))?;
                return Ok(());
            }
        } else if let Some(dir) = &dir_to_open {
            if which("xdg-open").is_ok() {
                Command::new("xdg-open")
                    .arg(dir)
                    .spawn()
                    .map_err(|e| format!("Failed to run xdg-open: {e}"))?;
                return Ok(());
            }
            // As a last resort, try common FMs without selection
            let fms = ["nautilus", "nemo", "dolphin", "thunar", "caja", "pcmanfm"];
            for fm in fms {
                if which(fm).is_ok() {
                    let _ = Command::new(fm).arg(dir).spawn();
                    return Ok(());
                }
            }
        }
        Err("No supported file manager found (tried xdg-open & common FMs)".into())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("OS not supported".into())
    }
}

// ============ Move to Trash/Recycle Bin ============

// ❌ REMOVED: trash_paths() - Use ops::fs_ops::delete_to_trash instead
// This function was a duplicate of the enhanced delete_to_trash which supports:
// - Partial success (some files succeed even if others fail)
// - Progress tracking via fu:ops:progress events
// - Error classification (fatal vs non-fatal)
// - Cancellation support
//
// Migration:
// OLD: await invoke('trash_paths', { paths });
// NEW: const result = await invoke<DeleteSummary>('delete_to_trash', { paths, jobId: null });

/// Restore files/folders from trash/recycle bin
#[tauri::command]
pub async fn restore_from_trash(paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No paths provided".into());
    }
    
    eprintln!("[restore_from_trash] Attempting to restore {} paths", paths.len());
    for p in &paths {
        eprintln!("[restore_from_trash] Path: {}", p);
    }
    
    // Retry logic: Recycle Bin index may not update immediately
    let mut trash_items = Vec::new();
    for attempt in 1..=3 {
        trash_items = list().map_err(|e| format!("Failed to list trash: {}", e))?;
        eprintln!("[restore_from_trash] Attempt {}: Found {} items in trash", attempt, trash_items.len());
        if !trash_items.is_empty() {
            break;
        }
        if attempt < 3 {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
    }
    
    // Convert requested paths to PathBuf for comparison
    let requested_paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    
    // Find matching trash items by original path (most recent only)
    use std::collections::HashMap;
    
    // Group items by original path, keep only the most recently deleted one
    let mut path_to_latest: HashMap<PathBuf, trash::TrashItem> = HashMap::new();
    
    for item in trash_items {
        let item_path = item.original_path().to_path_buf();
        
        // Check if this is one of the requested paths
        let is_requested = requested_paths.iter().any(|p| {
            #[cfg(windows)]
            {
                // Case-insensitive comparison on Windows
                p.to_string_lossy().eq_ignore_ascii_case(&item_path.to_string_lossy())
            }
            #[cfg(not(windows))]
            {
                // Case-sensitive on Unix
                p == &item_path
            }
        });
        
        if !is_requested {
            continue;
        }
        
        // Keep only the most recently deleted item for each path
        match path_to_latest.get(&item_path) {
            None => {
                eprintln!("[restore_from_trash] Found: {:?} (deleted at {})", item_path, item.time_deleted);
                path_to_latest.insert(item_path, item);
            }
            Some(existing) => {
                if item.time_deleted > existing.time_deleted {
                    eprintln!("[restore_from_trash] Replacing older version: {:?} ({} > {})", 
                        item_path, item.time_deleted, existing.time_deleted);
                    path_to_latest.insert(item_path, item);
                } else {
                    eprintln!("[restore_from_trash] Ignoring older version: {:?} ({} < {})", 
                        item_path, item.time_deleted, existing.time_deleted);
                }
            }
        }
    }
    
    let items_to_restore: Vec<trash::TrashItem> = path_to_latest.into_values().collect();
    
    if items_to_restore.is_empty() {
        let err_msg = format!("No matching items found in trash for {} path(s)", paths.len());
        eprintln!("[restore_from_trash] ✗ {}", err_msg);
        return Err(err_msg);
    }
    
    eprintln!("[restore_from_trash] Restoring {} matched items...", items_to_restore.len());
    
    // Log each item being restored
    for item in &items_to_restore {
        eprintln!("[restore_from_trash] → Restoring: {:?}", item.original_path());
    }
    
    match restore_all(items_to_restore) {
        Ok(()) => {
            eprintln!("[restore_from_trash] ✓ Restore successful - {} items restored", paths.len());
            eprintln!("[restore_from_trash] ℹ️  Note: If folder shows 0 files in Properties, wait a few seconds for Windows to update, or refresh the folder");
            Ok(())
        }
        Err(e) => {
            let err_msg = format!("Restore failed: {}", e);
            eprintln!("[restore_from_trash] ✗ {}", err_msg);
            Err(err_msg)
        }
    }
}

// ============ ZIP with Progress (Async Job System) ============

#[derive(Clone, Serialize)]
pub struct ZipProgressPayload {
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub files_done: usize,
    pub files_total: usize,
    pub phase: String, // "scanning", "zipping", "done", "canceled", "error"
    pub message: Option<String>,
}

// Global cancel registry
type CancelRegistry = Arc<Mutex<HashMap<String, bool>>>;

lazy_static::lazy_static! {
    static ref ZIP_CANCEL_MAP: CancelRegistry = Arc::new(Mutex::new(HashMap::new()));
}

#[tauri::command]
pub async fn zip_start(
    app: tauri::AppHandle,
    job_id: String,
    sources: Vec<String>,
    dest_zip: String,
    include_parent: Option<bool>,
) -> Result<(), String> {
    let include_parent = include_parent.unwrap_or(false);

    // Register job (not canceled initially)
    {
        let mut map = ZIP_CANCEL_MAP.lock().unwrap();
        map.insert(job_id.clone(), false);
    }

    // Spawn background task
    tokio::spawn(async move {
        let result = zip_job_impl(
            app.clone(),
            job_id.clone(),
            sources,
            dest_zip.clone(),
            include_parent,
        )
        .await;

        // Cleanup registry
        {
            let mut map = ZIP_CANCEL_MAP.lock().unwrap();
            map.remove(&job_id);
        }

        // Emit final status
        let (phase, message) = match result {
            Ok(_) => ("done", None),
            Err(e) if e.contains("Canceled") => ("canceled", Some(e)),
            Err(e) => ("error", Some(e)),
        };

        if let Some(window) = app.get_webview_window("main") {
            let _ = window.emit(
                &format!("zip-progress:{}", job_id),
                ZipProgressPayload {
                    bytes_done: 0,
                    bytes_total: 0,
                    files_done: 0,
                    files_total: 0,
                    phase: phase.to_string(),
                    message,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn zip_cancel(job_id: String) -> Result<(), String> {
    let mut map = ZIP_CANCEL_MAP.lock().unwrap();
    if let Some(flag) = map.get_mut(&job_id) {
        *flag = true;
        Ok(())
    } else {
        Err(format!("Job not found: {job_id}"))
    }
}

async fn zip_job_impl(
    app: tauri::AppHandle,
    job_id: String,
    sources: Vec<String>,
    dest_zip: String,
    include_parent: bool,
) -> Result<(), String> {
    let emit = |payload: ZipProgressPayload| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.emit(&format!("zip-progress:{}", job_id), payload);
        }
    };

    let is_canceled = || {
        let map = ZIP_CANCEL_MAP.lock().unwrap();
        map.get(&job_id).copied().unwrap_or(false)
    };

    // Phase 1: Scanning
    emit(ZipProgressPayload {
        bytes_done: 0,
        bytes_total: 0,
        files_done: 0,
        files_total: 0,
        phase: "scanning".to_string(),
        message: Some("Counting files...".to_string()),
    });

    let mut file_list = Vec::new();
    let mut total_bytes = 0u64;

    for src_str in &sources {
        if is_canceled() {
            return Err("Canceled".to_string());
        }

        let src = PathBuf::from(src_str);
        if !src.exists() {
            return Err(format!("Source does not exist: {src_str}"));
        }

        if src.is_file() {
            if let Ok(meta) = src.metadata() {
                total_bytes += meta.len();
                file_list.push(src.clone());
            }
        } else {
            for entry in WalkDir::new(&src).follow_links(false) {
                if is_canceled() {
                    return Err("Canceled".to_string());
                }
                if let Ok(e) = entry {
                    if e.path().is_file() {
                        if let Ok(meta) = e.metadata() {
                            total_bytes += meta.len();
                            file_list.push(e.path().to_path_buf());
                        }
                    }
                }
            }
        }
    }

    let files_total = file_list.len();

    // Phase 2: Zipping
    emit(ZipProgressPayload {
        bytes_done: 0,
        bytes_total: total_bytes,
        files_done: 0,
        files_total,
        phase: "zipping".to_string(),
        message: Some(format!("Creating archive ({} files)...", files_total)),
    });

    let dest = PathBuf::from(&dest_zip);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create parent dir failed: {e}"))?;
    }

    let file = File::create(&dest).map_err(|e| format!("Create zip failed: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let options = FileOptions::default().unix_permissions(0o644);

    let mut bytes_done = 0u64;
    let mut files_done = 0usize;

    for src_str in sources {
        if is_canceled() {
            let _ = fs::remove_file(&dest); // Cleanup partial ZIP
            return Err("Canceled".to_string());
        }

        let src = PathBuf::from(&src_str);

        if src.is_file() {
            let name = src.file_name().unwrap().to_string_lossy().to_string();
            add_file_to_zip(&mut zip, &src, &name, options)?;
            if let Ok(meta) = src.metadata() {
                bytes_done += meta.len();
            }
            files_done += 1;

            // Emit progress every file
            emit(ZipProgressPayload {
                bytes_done,
                bytes_total: total_bytes,
                files_done,
                files_total,
                phase: "zipping".to_string(),
                message: None,
            });
        } else {
            // Directory walk
            let base_name = src
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "root".into());

            for entry in WalkDir::new(&src).follow_links(false) {
                if is_canceled() {
                    let _ = fs::remove_file(&dest);
                    return Err("Canceled".to_string());
                }

                let entry = entry.map_err(|e| format!("Walk error: {e}"))?;
                let path = entry.path();

                // Compute zip entry name
                let rel = path.strip_prefix(&src).unwrap_or(path);
                let zip_name = if include_parent {
                    if rel.as_os_str().is_empty() {
                        base_name.clone() + "/"
                    } else {
                        format!("{}/{}", base_name, rel.to_string_lossy())
                    }
                } else {
                    rel.to_string_lossy().to_string()
                };

                if path.is_dir() {
                    let name = if zip_name.ends_with('/') {
                        zip_name
                    } else {
                        zip_name + "/"
                    };
                    zip.add_directory(name, options)
                        .map_err(|e| format!("Zip dir error: {e}"))?;
                } else if path.is_file() {
                    add_file_to_zip(&mut zip, path, &zip_name, options)?;
                    if let Ok(meta) = path.metadata() {
                        bytes_done += meta.len();
                    }
                    files_done += 1;

                    // Emit progress every ~512KB or 10 files
                    if files_done % 10 == 0 || bytes_done % (512 * 1024) < 100000 {
                        emit(ZipProgressPayload {
                            bytes_done,
                            bytes_total: total_bytes,
                            files_done,
                            files_total,
                            phase: "zipping".to_string(),
                            message: None,
                        });
                    }
                }
            }
        }
    }

    zip.finish()
        .map_err(|e| format!("Finalize zip failed: {e}"))?;

    emit(ZipProgressPayload {
        bytes_done: total_bytes,
        bytes_total: total_bytes,
        files_done: files_total,
        files_total,
        phase: "done".to_string(),
        message: Some(format!("Archive created: {}", dest.display())),
    });

    Ok(())
}

fn add_file_to_zip(
    zip: &mut ZipWriter<File>,
    src: &Path,
    zip_name: &str,
    options: FileOptions,
) -> Result<(), String> {
    let mut f = File::open(src).map_err(|e| format!("Open file {}: {e}", src.display()))?;
    zip.start_file(zip_name, options)
        .map_err(|e| format!("Start zip file: {e}"))?;
    std::io::copy(&mut f, zip).map_err(|e| format!("Copy into zip: {e}"))?;
    Ok(())
}
