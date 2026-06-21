use anyhow::{Context, Result};
use std::{
  fs,
  path::{Path, PathBuf},
  sync::atomic::Ordering,
  time::Instant,
};
use tauri::{AppHandle, Emitter};
use trash;
use walkdir::WalkDir;
use crate::debug::debug_bundle;
use crate::ops::progress::{emit_progress, ProgressEvent};

#[cfg(windows)]
use crate::ops::win_delete;

use super::worker_pool::{
  WorkerPool, CancelToken, Progress, 
  AdaptiveLimiter, OpKind, optimal_workers
};

/// Batch cancel check interval (every N ops)
const CANCEL_CHECK_BATCH: u64 = 1000;

// 🔍 SEARCH: "is_not_found" - cross-platform NotFound check
#[inline]
fn is_not_found(e: &std::io::Error) -> bool {
  e.kind() == std::io::ErrorKind::NotFound
}

// 🔍 SEARCH: "remove_file_os" - cross-platform file delete
#[cfg(windows)]
fn remove_file_os(p: &Path) -> std::io::Result<()> {
  win_delete::delete_file_direct(p)
}
#[cfg(not(windows))]
fn remove_file_os(p: &Path) -> std::io::Result<()> {
  fs::remove_file(p)
}

// 🔍 SEARCH: "remove_dir_os" - cross-platform dir delete
#[cfg(windows)]
fn remove_dir_os(p: &Path) -> std::io::Result<()> {
  win_delete::remove_dir_direct(p)
}
#[cfg(not(windows))]
fn remove_dir_os(p: &Path) -> std::io::Result<()> {
  fs::remove_dir(p)
}

// 🔍 SEARCH: "delete_tree_postorder" - safe post-order deletion (handles file or dir)
fn delete_tree_postorder(root: &Path, cancel: &CancelToken) -> std::io::Result<u64> {
  let mut count: u64 = 0;
  
  // Handle single file case (Bug A fix)
  if root.is_file() {
    match remove_file_os(root) {
      Ok(()) => return Ok(1),
      Err(e) if is_not_found(&e) => return Ok(0), // idempotent
      Err(e) => return Err(e),
    }
  }
  
  // Walk directory post-order (contents_first=true)
  for entry in WalkDir::new(root).follow_links(false).contents_first(true).into_iter().filter_map(|e| e.ok()) {
    if cancel.is_cancelled() {
      return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "cancelled"));
    }
    
    let p = entry.path();
    let result = if entry.file_type().is_file() {
      remove_file_os(p)
    } else if entry.file_type().is_dir() {
      remove_dir_os(p)
    } else if entry.file_type().is_symlink() {
      #[cfg(windows)]
      { remove_file_os(p).or_else(|_| remove_dir_os(p)) }
      #[cfg(not(windows))]
      { fs::remove_file(p).or_else(|_| fs::remove_dir(p)) }
    } else {
      continue;
    };
    
    match result {
      Ok(()) => count += 1,
      Err(e) if is_not_found(&e) => {} // idempotent: already deleted
      Err(e) => {
        log::error!("[delete_tree_postorder] ❌ Failed: {} - {}", p.display(), e);
        // Continue deleting other files, don't fail entire tree
      }
    }
  }
  
  Ok(count)
}

// 🔍 SEARCH: "folder size" - calculate total size of folder/file before delete
fn get_folder_size(path: &Path) -> u64 {
  if path.is_file() {
    return path.metadata().map(|m| m.len()).unwrap_or(0);
  }
  WalkDir::new(path)
    .follow_links(false)
    .into_iter()
    .filter_map(|e| e.ok())
    .filter(|e| e.file_type().is_file())
    .map(|e| e.metadata().map(|m| m.len()).unwrap_or(0))
    .sum()
}

/// Get free space on disk containing the given path (in bytes and formatted).
/// Uses Windows API directly to avoid the slow sysinfo disk enumeration.
#[cfg(windows)]
fn get_disk_free_space(path: &Path) -> Option<(u64, String)> {
  use std::os::windows::ffi::OsStrExt;
  use std::path::PathBuf;
  #[link(name = "kernel32")]
  extern "system" {
    fn GetDiskFreeSpaceExW(
      directory: *const u16,
      free_bytes_available: *mut u64,
      total_bytes: *mut u64,
      total_free_bytes: *mut u64,
    ) -> i32;
  }
  let root = path
    .components()
    .next()
    .map(|c| { let mut p = PathBuf::from(c.as_os_str()); p.push(""); p })
    .unwrap_or_else(|| PathBuf::from(".\\"));
  let wide: Vec<u16> = root.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
  let mut free_bytes: u64 = 0;
  let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free_bytes, std::ptr::null_mut(), std::ptr::null_mut()) };
  if ok == 0 { return None; }
  let free_gb = free_bytes as f64 / 1_073_741_824.0;
  Some((free_bytes, format!("{:.2} GB", free_gb)))
}

#[cfg(not(windows))]
fn get_disk_free_space(path: &Path) -> Option<(u64, String)> {
  use sysinfo::{DiskExt, System, SystemExt};
  let mut sys = System::new();
  sys.refresh_disks_list();
  sys.refresh_disks();
  let path_str = path.to_string_lossy().to_uppercase();
  for disk in sys.disks() {
    let mount = disk.mount_point().to_string_lossy().to_uppercase();
    if path_str.starts_with(&mount) || path_str.starts_with(&mount.trim_end_matches('\\')) {
      let free_bytes = disk.available_space();
      let free_gb = free_bytes as f64 / 1_073_741_824.0;
      return Some((free_bytes, format!("{:.2} GB", free_gb)));
    }
  }
  None
}

/// Smart delete: stage to .filesUp-tmp/del, then purge via WorkerPool with adaptive limiting
pub fn delete_stage_and_purge(
  app: &AppHandle,
  job_id: &str,
  cancel: CancelToken,
  target: PathBuf,
  trash_root: PathBuf,
  is_permanently: bool,  // false = move to Trash on cleanup, true = permanently delete
) -> Result<()> {
  let start_time = Instant::now();
  
  // 🔍 SEARCH: "folder size log" - log original folder size before delete
  let folder_size_bytes = get_folder_size(&target);
  let folder_size_gb = folder_size_bytes as f64 / 1_073_741_824.0;
  let folder_size_mb = folder_size_bytes as f64 / 1_048_576.0;
  let size_formatted = if folder_size_gb >= 1.0 {
    format!("{:.2} GB", folder_size_gb)
  } else {
    format!("{:.2} MB", folder_size_mb)
  };
  debug_bundle::log_event("DeleteEngine", "FOLDER_SIZE", &target, &format!("bytes={};formatted={}", folder_size_bytes, size_formatted));
  log::info!("[DeleteEngine] 📦 Folder size: {} ({})", size_formatted, target.display());
  
  // Log disk free space BEFORE deletion
  let disk_before = get_disk_free_space(&target);
  let now_before = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
  if let Some((bytes, formatted)) = &disk_before {
    debug_bundle::log_event("DeleteEngine", "DISK_SPACE_BEFORE", &target, &format!("time={};free_bytes={};free_formatted={}", now_before, bytes, formatted));
    log::info!("[DeleteEngine] 💾 [{}] Disk space BEFORE delete: {} ({})", now_before, formatted, target.display());
  }
  
  let deleting_dir = trash_root.join("del");
  fs::create_dir_all(&deleting_dir).context("create .filesUp-tmp/del")?;

  let name = target.file_name().and_then(|s| s.to_str()).unwrap_or("item");
  let timestamp = chrono::Local::now().format("%d%H%M%S").to_string();
  let suffix = if is_permanently { ".p" } else { "" };
  let tomb = deleting_dir.join(format!("{}.{}{}", name, timestamp, suffix));

  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "preparing".to_string(),
    current: 0,
    total: 1,
    item: Some(target.display().to_string()),
    message: Some("Moving to staging...".to_string()),
  });

  fs::rename(&target, &tomb).with_context(|| format!("rename {:?} -> {:?}", target, tomb))?;

  // Store metadata JSON for cleanup phase
  let metadata_path = deleting_dir.join(format!("{}.{}{}.meta", name, timestamp, suffix));
  let meta_json = serde_json::json!({
    "original_path": target.to_string_lossy(),
    "timestamp": chrono::Local::now().to_rfc3339(),
    "permanent": is_permanently
  });
  fs::write(&metadata_path, meta_json.to_string())?;

  // CRITICAL FIX: Check is_permanently BEFORE purging
  // If trash mode: try Recycle Bin first, fallback to permanent delete
  // If permanent mode: purge files directly
  
  if !is_permanently {
    // ============================================
    // TRASH MODE: Try Recycle Bin, fallback to permanent delete
    // ============================================
    emit_progress(app, ProgressEvent {
      op_id: job_id.to_string(),
      phase: "delete".to_string(),
      current: 0,
      total: 1,
      item: Some(target.display().to_string()),
      message: Some("Moving to Recycle Bin...".to_string()),
    });
    
    debug_bundle::log_event("DeleteEngine", "TRY_BIN", &target, "");
    log::info!("[DeleteEngine] 🗑️ Trying to move to Windows Recycle Bin: {}", tomb.display());
    
    // Step 1: Try to move to Recycle Bin
    match trash::delete(&tomb) {
      Ok(()) => {
        // SUCCESS: Moved to Recycle Bin
        debug_bundle::log_event("DeleteEngine", "BIN_OK", &target, "");
        log::info!("[DeleteEngine] ✅ Successfully moved to Recycle Bin: {}", target.display());

        
        // Cleanup metadata file
        fs::remove_file(&metadata_path).ok();
        
        let _elapsed = start_time.elapsed();
        emit_progress(app, ProgressEvent {
          op_id: job_id.to_string(),
          phase: "done".to_string(),
          current: 1,
          total: 1,
          item: None,
          message: None,
        });
        
        return Ok(());
      }
      Err(trash_err) => {
        // FAILED to move to Recycle Bin (network drive, too large, etc.)
        // Step 2: Fallback to permanent delete - NO user prompt, NO restore
        // File is already in staging folder (.filesUp-tmp/del/), so it's safe to permanent delete
        debug_bundle::log_event("DeleteEngine", "BIN_FAIL", &target, &format!("reason={}", trash_err));
        log::warn!("[DeleteEngine] ⚠️ Cannot move to Recycle Bin: {} - Reason: {}", tomb.display(), trash_err);
        log::info!("[DeleteEngine] 📁 File in staging folder: {} - Falling back to permanent delete...", tomb.display());
        
        // Try permanent delete using delete_tree_postorder (handles file or dir)
        match delete_tree_postorder(&tomb, &cancel) {
          Ok(_count) => {
            // SUCCESS: Permanently deleted (because Recycle Bin failed)
            // Log clearly that file was deleted via staging folder (not directly from original location)
            debug_bundle::log_event("DeleteEngine", "PERMANENT_OK_VIA_STAGING", &target, &format!("staging={};bin_reason={}", tomb.display(), trash_err));
            log::info!("[DeleteEngine] ✅ Permanently deleted via staging folder (Recycle Bin unavailable): {}", target.display());
            log::info!("[DeleteEngine] 📋 Details: original={}, staging={}, reason={}", target.display(), tomb.display(), trash_err);

            
            // Cleanup metadata file
            fs::remove_file(&metadata_path).ok();
            
            let elapsed = start_time.elapsed();
            let elapsed_ms = elapsed.as_millis();
            debug_bundle::log_event("DeleteEngine", "PERF_STAGING_DELETE", &target, &format!("elapsed_ms={};workers=1;mode=fallback_permanent", elapsed_ms));
            log::info!("[DeleteEngine] ⏱️ PERF: Staging delete completed in {}ms (1 thread, fallback permanent)", elapsed_ms);
            emit_progress(app, ProgressEvent {
              op_id: job_id.to_string(),
              phase: "done".to_string(),
              current: 1,
              total: 1,
              item: None,
              message: Some("Permanently deleted (Recycle Bin unavailable)".to_string()),
            });
            
            return Ok(());
          }
          Err(perm_err) => {
            // FAILED both Recycle Bin AND permanent delete
            // Leave item in staging folder (.filesUp-tmp/del/) - do NOT restore
            debug_bundle::log_event("DeleteEngine", "PERMANENT_FAIL", &target, &format!("bin_err={};perm_err={}", trash_err, perm_err));
            log::error!("[DeleteEngine] ❌ Cannot delete: {} - Recycle Bin error: {}, Permanent delete error: {}", 
              tomb.display(), trash_err, perm_err);
            eprintln!("[DeleteEngine] ❌ Cannot delete: {} - Recycle Bin error: {}, Permanent delete error: {}", 
              tomb.display(), trash_err, perm_err);
            
            // Update metadata to indicate failed state
            let _ = fs::write(&metadata_path, format!("failed:trash={};perm={}", trash_err, perm_err));
            
            let _elapsed = start_time.elapsed();
            emit_progress(app, ProgressEvent {
              op_id: job_id.to_string(),
              phase: "error".to_string(),
              current: 0,
              total: 1,
              item: Some(tomb.display().to_string()),
              message: Some(format!("Cannot move to Recycle Bin ({}) and cannot permanently delete ({})", trash_err, perm_err)),
            });
            
            return Err(anyhow::anyhow!(
              "Cannot move to Recycle Bin ({}) and cannot permanently delete ({}). Item left in staging: {}",
              trash_err, perm_err, tomb.display()
            ));
          }
        }
      }
    }
  }
  
  // ============================================
  // PERMANENT MODE: Purge files with worker pool
  // ============================================
  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "preparing".to_string(),
    current: 0,
    total: 1,
    item: Some(target.display().to_string()),
    message: Some("Scanning files...".to_string()),
  });
  
  debug_bundle::log_event("DeleteEngine", "PURGE_START", &target, "permanent_mode");
  log::info!("[DeleteEngine] ❌ PERMANENTLY DELETING (no recovery): {}", tomb.display());
  eprintln!("[DeleteEngine] ❌ PERMANENTLY DELETING (no recovery): {}", tomb.display());

  // Count entries for progress
  let total_ops = count_entries(&tomb).unwrap_or(0);
  let _progress = Progress::new(total_ops, 0);

  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "delete".to_string(),
    current: 0,
    total: total_ops,
    item: None,
    message: Some("Deleting files...".to_string()),
  });

  // 🔍 SEARCH: "refs direct delete" - Single-threaded delete (NO worker pool)
  // REASON: Worker pool causes ReFS free space reporting issues due to parallel handle closures.
  //         Single-threaded Win32 delete matches File Explorer behavior and reports correct free space.
  // NOTE: Worker pool code preserved below (commented) for future reference if ReFS behavior changes.
  
  let purge_start = Instant::now();
  
  // DIRECT DELETE: Single-threaded Win32 delete (matches File Explorer behavior)
  debug_bundle::log_event("DeleteEngine", "DIRECT_DELETE_START", &target, "single_threaded_win32");
  log::info!("[DeleteEngine] 🗑️ Using DIRECT delete (single-threaded, Win32 API)");
  
  #[cfg(windows)]
  {
    let cancel_flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let cancel2 = cancel.clone();
    
    // Spawn a thread to sync cancel token with AtomicBool
    std::thread::spawn(move || {
      while !cancel2.is_cancelled() {
        std::thread::sleep(std::time::Duration::from_millis(100));
      }
      cancel_flag.store(true, std::sync::atomic::Ordering::Relaxed);
    });
    
    let cancel_flag_for_delete = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    match win_delete::delete_tree(&tomb, &cancel_flag_for_delete) {
      Ok(count) => {
        debug_bundle::log_event("DeleteEngine", "DIRECT_DELETE_OK", &target, &format!("deleted={}", count));
        log::info!("[DeleteEngine] ✅ Direct delete OK: {} items", count);
      }
      Err(e) => {
        debug_bundle::log_event("DeleteEngine", "DIRECT_DELETE_FAIL", &target, &format!("err={}", e));
        log::error!("[DeleteEngine] ❌ Direct delete failed: {}", e);
      }
    }
  }
  #[cfg(not(windows))]
  {
    // Cross-platform: use delete_tree_postorder for safe post-order deletion
    match delete_tree_postorder(&tomb, &cancel) {
      Ok(count) => {
        debug_bundle::log_event("DeleteEngine", "DIRECT_DELETE_OK", &target, &format!("deleted={}", count));
        log::info!("[DeleteEngine] ✅ Direct delete OK: {} items", count);
      }
      Err(e) => {
        debug_bundle::log_event("DeleteEngine", "DIRECT_DELETE_FAIL", &target, &format!("err={}", e));
        log::error!("[DeleteEngine] ❌ Direct delete failed: {}", e);
      }
    }
  }
  
  let purge_elapsed = purge_start.elapsed();
  debug_bundle::log_event("DeleteEngine", "PERF_DIRECT", &target, &format!("elapsed_ms={};ops={}", purge_elapsed.as_millis(), total_ops));
  log::info!("[DeleteEngine] ⏱️ PERF: Direct delete completed in {}ms ({} ops)", purge_elapsed.as_millis(), total_ops);

  // ============================================
  // DISABLED: Worker pool parallel delete
  // REASON: Causes ReFS free space reporting issues - parallel handle closures
  //         delay metadata consolidation, resulting in incorrect free space readings.
  // STATUS: Preserved for future reference if ReFS behavior changes in Windows updates.
  // ============================================
  /*
  {
    // WORKER POOL: Parallel delete (disabled due to ReFS issues)
    let drive_type = detect_drive_type(&target);
    let (min_workers, max_workers) = drive_type_caps(drive_type);
    let initial_workers = (min_workers + max_workers) / 2;
    let limiter = AdaptiveLimiter::new(initial_workers, min_workers, max_workers);
    
    debug_bundle::log_event("DeleteEngine", "WORKERS_CONFIG", &target, &format!("drive_type={:?};min={};max={};initial={};total_ops={}", drive_type, min_workers, max_workers, initial_workers, total_ops));
    log::info!("[DeleteEngine] 🔧 Worker config: drive={:?}, workers={}-{} (starting {}), ops={}", drive_type, min_workers, max_workers, initial_workers, total_ops);

    let controller_handle = spawn_adaptive_controller(limiter.clone(), cancel.clone(), true);
    purge_with_limiter(app, job_id, cancel.clone(), &tomb, progress.clone(), limiter.clone(), max_workers)?;
    
    let purge_elapsed = purge_start.elapsed();
    let (final_workers, _, _) = limiter.stats();
    debug_bundle::log_event("DeleteEngine", "PERF_PURGE", &target, &format!("elapsed_ms={};final_workers={};ops={}", purge_elapsed.as_millis(), final_workers, total_ops));
    log::info!("[DeleteEngine] ⏱️ PERF: Purge completed in {}ms ({} workers, {} ops)", purge_elapsed.as_millis(), final_workers, total_ops);

    let was_cancelled = cancel.is_cancelled();
    cancel.cancel();
    let _ = controller_handle.join();

    if was_cancelled {
      emit_progress(app, ProgressEvent {
        op_id: job_id.to_string(),
        phase: "cancelled".to_string(),
        current: progress.done_ops.load(Ordering::Relaxed),
        total: total_ops,
        item: None,
        message: Some("Deletion cancelled".to_string()),
      });
      return Ok(());
    }
  }
  */

  // Cleanup tomb folder and metadata
  if let Err(e) = fs::remove_dir_all(&tomb) {
    log::warn!("[DeleteEngine] ⚠️ Failed to cleanup tomb folder: {} - {}", tomb.display(), e);
  }
  if let Err(e) = fs::remove_file(&metadata_path) {
    log::warn!("[DeleteEngine] ⚠️ Failed to cleanup metadata file: {} - {}", metadata_path.display(), e);
  }
  log::info!("[DeleteEngine] 🧹 Cleaned up staging: {} and {}", tomb.display(), metadata_path.display());
  
  // Emit staging cleanup event so frontend can refresh the staging folder view if open
  let staging_dir = tomb.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
  if !staging_dir.is_empty() {
    app.emit("fu:staging-cleanup", serde_json::json!({
      "folder": staging_dir,
      "item": tomb.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
    })).ok();
    debug_bundle::log_event("DeleteEngine", "STAGING_CLEANUP_EMITTED", &target, &format!("folder={}", staging_dir));
    log::info!("[DeleteEngine] 📡 Emitted staging cleanup event for: {}", staging_dir);
  }

  let elapsed = start_time.elapsed();
  let elapsed_ms = elapsed.as_millis();
  let ops_per_sec = if elapsed.as_secs() > 0 { total_ops / elapsed.as_secs() } else { total_ops };
  debug_bundle::log_event("DeleteEngine", "PERF_TOTAL", &target, &format!("elapsed_ms={};ops={};ops_per_sec={}", elapsed_ms, total_ops, ops_per_sec));
  log::info!("[DeleteEngine] ⏱️ PERF TOTAL: {} ops deleted in {}ms ({} ops/sec)", total_ops, elapsed_ms, ops_per_sec);

  // Log disk free space AFTER deletion
  let disk_after = get_disk_free_space(&target);
  let now_after = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
  if let Some((bytes_after, formatted_after)) = &disk_after {
    // 🔍 SEARCH: "signed delta" - show negative deltas for ReFS
    let freed = if let Some((bytes_before, _)) = disk_before {
      let delta = *bytes_after as i64 - bytes_before as i64;
      let delta_gb = delta as f64 / 1_073_741_824.0;
      if delta > 0 {
        format!("{:.2} GB freed", delta_gb)
      } else if delta < 0 {
        format!("{:.2} GB LESS free (ReFS temp overhead)", -delta_gb)
      } else {
        "0 GB change".to_string()
      }
    } else {
      "unknown".to_string()
    };
    debug_bundle::log_event("DeleteEngine", "DISK_SPACE_AFTER", &target, &format!("time={};free_bytes={};free_formatted={};freed={}", now_after, bytes_after, formatted_after, freed));
    log::info!("[DeleteEngine] 💾 [{}] Disk space AFTER delete: {} ({}) - {}", now_after, formatted_after, target.display(), freed);
  }

  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "done".to_string(),
    current: total_ops,
    total: total_ops,
    item: None,
    message: None,
  });

  Ok(())
}

/// Direct delete (no staging) using WorkerPool
#[allow(dead_code)]
pub fn delete_direct(
  app: &AppHandle,
  job_id: &str,
  cancel: CancelToken,
  targets: Vec<PathBuf>,
  to_trash: bool,
) -> Result<()> {
  let start_time = Instant::now();

  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "preparing".to_string(),
    current: 0,
    total: targets.len() as u64,
    item: None,
    message: Some("Preparing delete...".to_string()),
  });

  // Count total ops
  let total_ops: u64 = targets.iter().map(|t| count_entries(t).unwrap_or(1)).sum();
  let progress = Progress::new(total_ops, 0);

  let workers = if !targets.is_empty() {
    optimal_workers(&targets[0], OpKind::Delete)
  } else {
    4
  };

  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "delete".to_string(),
    current: 0,
    total: total_ops,
    item: None,
    message: Some("Deleting files...".to_string()),
  });

  let pool = WorkerPool::new(workers, 2048, cancel.clone());
  let app_clone = app.clone();
  let job_id_owned = job_id.to_string();

  for target in targets {
    let cancel2 = cancel.clone();
    let progress2 = progress.clone();
    let to_trash2 = to_trash;
    let app2 = app_clone.clone();
    let job_id2 = job_id_owned.clone();

    pool.submit(0, Box::new(move || {
      if cancel2.is_cancelled() { return Ok(()); }

      if to_trash2 {
        // Move to Windows Recycle Bin
        trash::delete(&target).map_err(|e| anyhow::anyhow!("trash: {}", e))?;
        progress2.add_done(1, 0);
      } else {
        let mut ops_since_emit: u64 = 0;
        
        // Permanent delete with post-order walk
        for entry in WalkDir::new(&target).follow_links(false).contents_first(true).into_iter().filter_map(|e| e.ok()) {
          // Batch cancel check
          if ops_since_emit >= CANCEL_CHECK_BATCH {
            if cancel2.is_cancelled() { break; }
            
            let done = progress2.done_ops.load(Ordering::Relaxed);
            let total = progress2.total_ops.load(Ordering::Relaxed);
            emit_progress(&app2, ProgressEvent {
              op_id: job_id2.clone(),
              phase: "delete".to_string(),
              current: done,
              total,
              item: None,
              message: None,
            });
            ops_since_emit = 0;
          }
          
          let p = entry.path();
          if entry.file_type().is_file() {
            log::trace!("[WorkerPool] 🗑️ Deleting file: {}", p.display());
            // Windows: Use win_delete for long paths and readonly handling
            #[cfg(windows)]
            let result = win_delete::delete_file_direct(p);
            #[cfg(not(windows))]
            let result = fs::remove_file(p);
            
            if let Err(e) = result {
              log::error!("[WorkerPool] ❌ Failed to delete file: {} - {}", p.display(), e);
            }
          } else if entry.file_type().is_dir() {
            log::trace!("[WorkerPool] 📁 Removing dir: {}", p.display());
            // Windows: Use win_delete for long paths and readonly handling
            #[cfg(windows)]
            let result = win_delete::remove_dir_direct(p);
            #[cfg(not(windows))]
            let result = fs::remove_dir(p);
            
            if let Err(e) = result {
              log::error!("[WorkerPool] ❌ Failed to remove dir: {} - {}", p.display(), e);
            }
          }
          progress2.add_done(1, 0);
          ops_since_emit += 1;
        }
      }
      Ok(())
    }))?;
  }

  pool.close();
  let result = pool.join();

  let elapsed = start_time.elapsed();
  let phase = if cancel.is_cancelled() { 
    "cancelled" 
  } else if result.is_ok() { 
    "done" 
  } else { 
    "error" 
  };

  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: phase.to_string(),
    current: progress.done_ops.load(Ordering::Relaxed),
    total: total_ops,
    item: None,
    message: if result.is_err() { Some(format!("Delete failed after {}ms", elapsed.as_millis())) } else { None },
  });

  result
}

fn count_entries(root: &Path) -> Result<u64> {
  let mut n = 0u64;
  for _ in WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
    n += 1;
  }
  Ok(n)
}

/// Purge using WorkerPool with AdaptiveLimiter - each top-level item becomes a task
/// Emits fu:ops:progress events every CANCEL_CHECK_BATCH operations
#[allow(dead_code)]
fn purge_with_limiter(
  app: &AppHandle,
  job_id: &str,
  cancel: CancelToken, 
  tomb: &Path, 
  progress: Progress, 
  limiter: AdaptiveLimiter,
  max_workers: usize
) -> Result<()> {
  log::info!("[WorkerPool] 🚀 Starting parallel purge: {} (max {} workers)", tomb.display(), max_workers);
  let pool = WorkerPool::new(max_workers, 2048, cancel.clone());
  let total_ops = progress.total_ops.load(Ordering::Relaxed);

  // 🔍 SEARCH: "file vs dir detect" - Bug A fix: handle single file case
  // If tomb is a file (not directory), schedule it directly as deletion task
  let top_level: Vec<PathBuf> = if tomb.is_file() {
    vec![tomb.to_path_buf()]
  } else {
    WalkDir::new(tomb)
      .min_depth(1)
      .max_depth(1)
      .into_iter()
      .filter_map(|e| e.ok())
      .map(|e| e.path().to_path_buf())
      .collect()
  };

  // Clone app handle for progress emission
  let app_clone = app.clone();
  let job_id_owned = job_id.to_string();

  for subtree in top_level {
    let cancel2 = cancel.clone();
    let progress2 = progress.clone();
    let limiter2 = limiter.clone();
    let app2 = app_clone.clone();
    let job_id2 = job_id_owned.clone();

    pool.submit(0, Box::new(move || {
      let mut ops_since_emit: u64 = 0;
      
      // Post-order walk: delete children before parents
      for entry in WalkDir::new(&subtree).follow_links(false).contents_first(true).into_iter().filter_map(|e| e.ok()) {
        // Batch cancel check (every CANCEL_CHECK_BATCH ops)
        if ops_since_emit >= CANCEL_CHECK_BATCH {
          if cancel2.is_cancelled() { break; }
          
          // Emit progress update
          let done = progress2.done_ops.load(Ordering::Relaxed);
          let total = progress2.total_ops.load(Ordering::Relaxed);
          emit_progress(&app2, ProgressEvent {
            op_id: job_id2.clone(),
            phase: "delete".to_string(),
            current: done,
            total,
            item: None,
            message: None,
          });
          ops_since_emit = 0;
        }
        
        // Acquire permit before each file operation (adaptive limiting)
        let _permit = match limiter2.acquire(&cancel2) {
          Some(p) => p,
          None => break, // cancelled
        };
        
        let p = entry.path();
        // 🔍 SEARCH: "worker delete" - Bug C fix: use OS helpers, log errors
        let result = if entry.file_type().is_file() {
          log::trace!("[WorkerPool] 🗑️ Deleting file: {}", p.display());
          remove_file_os(p)
        } else if entry.file_type().is_dir() {
          log::trace!("[WorkerPool] 📁 Removing dir: {}", p.display());
          remove_dir_os(p)
        } else {
          Ok(())
        };
        
        match result {
          Ok(()) => {}
          Err(ref e) if is_not_found(e) => {} // idempotent
          Err(e) => log::error!("[WorkerPool] ❌ Delete failed: {} - {}", p.display(), e),
        }
        progress2.add_done(1, 0);
        ops_since_emit += 1;
        // permit dropped here, releases slot
      }
      Ok(())
    }))?;
  }

  pool.close();
  let result = pool.join();
  
  // Final progress emit
  let done = progress.done_ops.load(Ordering::Relaxed);
  log::info!("[WorkerPool] ✅ Parallel purge complete: {}/{} items deleted", done, total_ops);
  emit_progress(app, ProgressEvent {
    op_id: job_id.to_string(),
    phase: "delete".to_string(),
    current: done,
    total: total_ops,
    item: None,
    message: None,
  });
  
  result
}
