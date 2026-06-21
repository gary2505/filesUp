use crate::transfer::{model::*, cleanup, worker_pool::CancelToken};
use anyhow::{Context, Result};
use std::{
  collections::HashMap,
  fs,
  io::Write,
  path::{Path, PathBuf},
};
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

pub fn run_transfer_job(
  app: &AppHandle,
  job_id: &str,
  cancel: CancelToken,
  clip: Clip,
  dest_dir: String,
  global_policy: ConflictPolicy,
  per_item_policy: HashMap<String, ConflictPolicy>,
) -> Result<()> {
  let dest = PathBuf::from(&dest_dir);
  fs::create_dir_all(&dest).context("create dest")?;

  let staging = dest.join(".app_staging").join(format!("job-{}", job_id));
  let payload = staging.join("payload");
  fs::create_dir_all(&payload).context("create staging payload")?;

  let manifest_path = staging.join("manifest.jsonl");
  let mut manifest = fs::OpenOptions::new().create(true).append(true).open(&manifest_path)?;

  let (_total_files, _total_bytes) = compute_totals(&clip)?;

  app.emit("transfer://start", serde_json::json!({ "job_id": job_id, "phase": "staging" })).ok();

  stage_copy(&mut manifest, &payload, &clip, global_policy, &per_item_policy, cancel.clone())?;

  if cancel.is_cancelled() {
    cleanup_staging(&staging)?;
    app.emit("transfer://done", serde_json::json!({ "job_id": job_id, "status": "cancelled" })).ok();
    return Ok(());
  }

  app.emit("transfer://start", serde_json::json!({ "job_id": job_id, "phase": "commit" })).ok();
  
  commit_apply(&payload, &dest, global_policy, &per_item_policy)?;

  if clip.cut {
    delete_sources_best_effort(&clip);
  }

  cleanup_staging(&staging)?;

  app.emit("transfer://done", serde_json::json!({ "job_id": job_id, "status": "ok" })).ok();

  Ok(())
}

fn compute_totals(clip: &Clip) -> Result<(u64, u64)> {
  let mut files = 0u64;
  let mut bytes = 0u64;

  for root in &clip.roots {
    if root.is_file() {
      let m = fs::metadata(root)?;
      files += 1;
      bytes += m.len();
      continue;
    }
    for entry in WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
      if entry.file_type().is_file() {
        let m = fs::metadata(entry.path())?;
        files += 1;
        bytes += m.len();
      }
    }
  }
  Ok((files, bytes))
}

fn stage_copy(
  manifest: &mut fs::File,
  payload: &Path,
  clip: &Clip,
  global_policy: ConflictPolicy,
  per_item: &HashMap<String, ConflictPolicy>,
  cancel: CancelToken,
) -> Result<()> {
  use crate::debug::debug_bundle;
  
  for root in &clip.roots {
    if cancel.is_cancelled() { break; }

    let base = basename(root);
    let stage_root = payload.join(&base);
    
    debug_bundle::log_event("CopyEngine", "STAGE_START", root, "");

    if root.is_file() {
      let rel_key = base.clone();
      let action = resolve_policy(&rel_key, global_policy, per_item);
      if action == ConflictPolicy::Skip {
        continue;
      }

      fs::create_dir_all(stage_root.parent().unwrap_or(payload)).ok();
      fs::copy(root, &stage_root)?;
      writeln!(manifest, "{{\"action\":\"staged\",\"path\":\"{}\"}}", rel_key)?;
      continue;
    }

    for entry in WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
      if cancel.is_cancelled() { break; }

      let src = entry.path();
      let rel = match src.strip_prefix(root) { Ok(r) => r, Err(_) => continue };
      let rel_key = PathBuf::from(&base).join(rel).to_string_lossy().replace("\\", "/");
      let dst = stage_root.join(rel);

      if entry.file_type().is_dir() {
        fs::create_dir_all(&dst).ok();
      } else if entry.file_type().is_file() {
        let action = resolve_policy(&rel_key, global_policy, per_item);
        if action == ConflictPolicy::Skip {
          continue;
        }
        fs::create_dir_all(dst.parent().unwrap()).ok();
        fs::copy(src, &dst)?;
        writeln!(manifest, "{{\"action\":\"staged\",\"path\":\"{}\"}}", rel_key)?;
      }
    }
  }
  
  debug_bundle::log_event("CopyEngine", "STAGE_COMPLETE", Path::new(""), "");
  Ok(())
}

fn commit_apply(
  payload: &Path,
  dest: &Path,
  global_policy: ConflictPolicy,
  per_item: &HashMap<String, ConflictPolicy>,
) -> Result<()> {
  for entry in WalkDir::new(payload).follow_links(false).contents_first(true).into_iter().filter_map(|e| e.ok()) {
    let p = entry.path();
    let rel = match p.strip_prefix(payload) { Ok(r) => r, Err(_) => continue };
    let rel_key = rel.to_string_lossy().replace("\\", "/");
    let final_path = dest.join(rel);

    if entry.file_type().is_dir() {
      fs::create_dir_all(&final_path).ok();
      continue;
    }
    if !entry.file_type().is_file() { continue; }

    let action = resolve_policy(&rel_key, global_policy, per_item);

    if action == ConflictPolicy::Skip && final_path.exists() {
      fs::remove_file(p).ok();
      continue;
    }

    fs::create_dir_all(final_path.parent().unwrap()).ok();
    
    if final_path.exists() && action == ConflictPolicy::Overwrite {
      fs::remove_file(&final_path).ok();
    }
    
    fs::rename(p, &final_path).or_else(|_| fs::copy(p, &final_path).map(|_| ())).ok();
  }

  Ok(())
}

fn cleanup_staging(staging: &Path) -> Result<()> {
  if fs::remove_dir_all(staging).is_err() {
    cleanup::enqueue_cleanup(staging.to_path_buf()).ok();
  }
  Ok(())
}

fn delete_sources_best_effort(clip: &Clip) {
  for root in &clip.roots {
    if root.is_file() {
      fs::remove_file(root).ok();
    } else if root.is_dir() {
      fs::remove_dir_all(root).ok();
    }
  }
}

fn resolve_policy(rel_key: &str, global: ConflictPolicy, per_item: &HashMap<String, ConflictPolicy>) -> ConflictPolicy {
  per_item.get(rel_key).copied().unwrap_or(global)
}

fn basename(p: &Path) -> String {
  p.file_name().and_then(|s| s.to_str()).unwrap_or("item").to_string()
}
