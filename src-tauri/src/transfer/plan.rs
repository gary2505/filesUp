use crate::transfer::model::*;
use anyhow::{Context, Result};
use std::{fs, path::{Path, PathBuf}};
use walkdir::WalkDir;

pub fn analyze_paste(clip: &Clip, dest_dir: String) -> Result<PastePlan> {
  let dest = PathBuf::from(&dest_dir);
  if dest.exists() && !dest.is_dir() {
    anyhow::bail!("destination is not a directory");
  }
  fs::create_dir_all(&dest).context("create destination")?;

  let probe = dest.join(".write_probe.tmp");
  fs::write(&probe, b"ok").context("write probe")?;
  fs::remove_file(&probe).ok();

  for root in &clip.roots {
    if root.is_dir() {
      let ra = fs::canonicalize(root).unwrap_or_else(|_| root.clone());
      let da = fs::canonicalize(&dest).unwrap_or_else(|_| dest.clone());
      if da.starts_with(&ra) {
        anyhow::bail!("destination is inside source");
      }
    }
  }

  let mut conflicts = Vec::new();
  let mut required_bytes = 0u64;

  for root in &clip.roots {
    let base = basename(root);
    let dst_root = dest.join(&base);

    if root.is_file() {
      let meta = fs::metadata(root).context("metadata")?;
      required_bytes += meta.len();
      if let Some(ci) = conflict_item(root, &dst_root, &base)? {
        conflicts.push(ci);
      }
      continue;
    }

    for entry in WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
      if entry.file_type().is_file() {
        let src = entry.path();
        let rel = src.strip_prefix(root).unwrap_or(src);
        let dst = dst_root.join(rel);

        let meta = fs::metadata(src).context("metadata")?;
        required_bytes += meta.len();

        let rel_key = PathBuf::from(&base).join(rel).to_string_lossy().replace("\\", "/");
        if let Some(ci) = conflict_item(src, &dst, &rel_key)? {
          conflicts.push(ci);
        }
      }
    }
  }

  let available_bytes = available_space_bytes(&dest).unwrap_or(u64::MAX);

  Ok(PastePlan {
    dest_dir: dest_dir.clone(),
    required_bytes,
    available_bytes,
    insufficient_space: required_bytes > available_bytes,
    conflicts,
  })
}

fn available_space_bytes(_dest: &Path) -> Result<u64> {
  // TODO: Use fs2 crate for accurate disk space
  Ok(u64::MAX / 2)
}

fn conflict_item(src: &Path, dst: &Path, rel_key: &str) -> Result<Option<ConflictItem>> {
  if !dst.exists() { return Ok(None); }
  let sm = fs::metadata(src)?;
  let dm = fs::metadata(dst)?;
  Ok(Some(ConflictItem {
    rel_path: rel_key.to_string(),
    src_size: sm.len(),
    src_mtime_ms: mtime_ms(&sm),
    dst_size: Some(dm.len()),
    dst_mtime_ms: Some(mtime_ms(&dm)),
  }))
}

fn mtime_ms(m: &fs::Metadata) -> i64 {
  m.modified().ok()
    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
    .map(|d| d.as_millis() as i64)
    .unwrap_or(-1)
}

fn basename(p: &Path) -> String {
  p.file_name().and_then(|s| s.to_str()).unwrap_or("item").to_string()
}
