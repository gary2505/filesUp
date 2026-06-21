/**
====================================================================
FILE: src-tauri/src/transfer/cleanup.rs
LINES: ~120
USED BY: src-tauri/src/transfer/state.rs, src-tauri/src/transfer/engine.rs
PURPOSE: Background cleanup of staging folders using WorkerPool for parallel purge
TRIGGER: Called after transfer/delete operations complete, or on janitor_kick
EVENT FLOW: enqueue_cleanup() → janitor_kick() → WorkerPool parallel purge
FUNCTIONS: enqueue_cleanup, janitor_kick, janitor_kick_parallel
CRITICAL: Uses WorkerPool for parallel cleanup; maintains queue file for retry on failure
====================================================================
*/

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};
use walkdir::WalkDir;

use super::worker_pool::{WorkerPool, CancelToken, Progress, detect_drive_type, drive_type_caps};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CleanupItem {
  path: String,
}

fn queue_path() -> Result<PathBuf> {
  let dir = std::env::temp_dir().join("filesup");
  fs::create_dir_all(&dir)?;
  Ok(dir.join("cleanup_queue.jsonl"))
}

pub fn enqueue_cleanup(path: PathBuf) -> Result<()> {
  let qp = queue_path()?;
  let mut f = fs::OpenOptions::new().create(true).append(true).open(&qp)?;
  let rec = serde_json::to_string(&CleanupItem { path: path.to_string_lossy().to_string() })?;
  use std::io::Write;
  writeln!(f, "{}", rec)?;
  Ok(())
}

/// Simple janitor - sequential cleanup (fallback)
pub fn janitor_kick() -> Result<()> {
  let qp = queue_path()?;
  if !qp.exists() { return Ok(()); }

  let content = fs::read_to_string(&qp).context("read cleanup queue")?;
  let mut remaining = Vec::new();

  for line in content.lines() {
    let item: CleanupItem = match serde_json::from_str(line) {
      Ok(v) => v, Err(_) => continue,
    };
    let p = PathBuf::from(&item.path);

    if p.exists() {
      if fs::remove_dir_all(&p).is_err() {
        remaining.push(item);
      }
    }
  }

  let tmp = qp.with_extension("tmp");
  let mut f = fs::File::create(&tmp)?;
  for it in remaining {
    use std::io::Write;
    writeln!(f, "{}", serde_json::to_string(&it)?)?;
  }
  fs::rename(tmp, qp)?;
  Ok(())
}

/// Parallel janitor - uses WorkerPool for faster cleanup of staging folders
#[allow(dead_code)]
pub fn janitor_kick_parallel() -> Result<()> {
  let qp = queue_path()?;
  if !qp.exists() { return Ok(()); }

  let content = fs::read_to_string(&qp).context("read cleanup queue")?;
  let items: Vec<CleanupItem> = content.lines()
    .filter_map(|line| serde_json::from_str(line).ok())
    .collect();

  if items.is_empty() { 
    return Ok(()); 
  }

  // Detect drive type from first item for worker count
  let first_path = PathBuf::from(&items[0].path);
  let drive_type = detect_drive_type(&first_path);
  let (min_workers, max_workers) = drive_type_caps(drive_type);
  let num_workers = ((min_workers + max_workers) / 2).max(2);

  let cancel = CancelToken::new();
  let pool = WorkerPool::new(num_workers, 1024, cancel.clone());
  
  // Count total ops for progress
  let total_ops: u64 = items.iter()
    .filter_map(|item| count_entries(&PathBuf::from(&item.path)).ok())
    .sum();
  let progress = Progress::new(total_ops, 0);
  
  let remaining = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));

  for item in items {
    let cancel2 = cancel.clone();
    let progress2 = progress.clone();
    let remaining2 = remaining.clone();
    let path_str = item.path.clone();

    pool.submit(0, Box::new(move || {
      if cancel2.is_cancelled() { 
        remaining2.lock().unwrap().push(CleanupItem { path: path_str });
        return Ok(()); 
      }

      let p = PathBuf::from(&path_str);
      if !p.exists() { return Ok(()); }

      // Post-order walk for safe deletion
      let mut failed = false;
      for entry in WalkDir::new(&p).follow_links(false).contents_first(true).into_iter().filter_map(|e| e.ok()) {
        if cancel2.is_cancelled() { 
          failed = true;
          break; 
        }
        
        let ep = entry.path();
        let result = if entry.file_type().is_file() {
          fs::remove_file(ep)
        } else if entry.file_type().is_dir() {
          fs::remove_dir(ep)
        } else {
          Ok(())
        };
        
        if result.is_err() {
          failed = true;
        }
        progress2.add_done(1, 0);
      }
      
      if failed {
        remaining2.lock().unwrap().push(CleanupItem { path: path_str });
      }
      
      Ok(())
    }))?;
  }

  pool.close();
  let _ = pool.join();

  // Write remaining items back to queue
  let remaining_items = remaining.lock().unwrap();
  if remaining_items.is_empty() {
    fs::remove_file(&qp).ok();
  } else {
    let tmp = qp.with_extension("tmp");
    let mut f = fs::File::create(&tmp)?;
    for it in remaining_items.iter() {
      use std::io::Write;
      writeln!(f, "{}", serde_json::to_string(&it)?)?;
    }
    fs::rename(tmp, qp)?;
  }

  Ok(())
}

fn count_entries(root: &PathBuf) -> Result<u64> {
  let mut n = 0u64;
  for _ in WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
    n += 1;
  }
  Ok(n)
}
