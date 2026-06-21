//! PURPOSE: Walk a directory and collect entries keyed by relative path.

use std::{collections::HashMap, fs, path::{Path, PathBuf}, time::SystemTime};

use walkdir::WalkDir;

use super::{filters::{rel_to_slash, PathFilter}, types::CompareOptions};

#[derive(Debug, Clone)]
pub struct Entry {
  pub rel: PathBuf,
  pub name: String,
  pub is_dir: bool,
  pub size: Option<u64>,
  pub mtime_secs: Option<i64>,
  pub abs: PathBuf,
}

pub fn scan_dir(
  root: &Path,
  opts: &CompareOptions,
  cancel: &std::sync::atomic::AtomicBool,
) -> Result<HashMap<String, Entry>, String> {
  let filter = PathFilter::new(opts)?;
  let mut out: HashMap<String, Entry> = HashMap::new();

  let mut wd = WalkDir::new(root).follow_links(opts.follow_symlinks);
  if let Some(max_depth) = opts.max_depth {
    wd = wd.max_depth(max_depth);
  }

  for item in wd.into_iter() {
    if cancel.load(std::sync::atomic::Ordering::Relaxed) {
      return Err("canceled".to_string());
    }

    let entry = item.map_err(|e| format!("walkdir error: {e}"))?;
    let path = entry.path();

    if path == root {
      continue;
    }

    let rel = path.strip_prefix(root).map_err(|e| format!("strip_prefix: {e}"))?;
    let name = entry.file_name().to_string_lossy().to_string();
    let rel_slash = rel_to_slash(rel);

    if !filter.allows(&rel_slash, &name) {
      continue;
    }

    let md = fs::symlink_metadata(path).map_err(|e| format!("metadata {path:?}: {e}"))?;
    let is_dir = md.is_dir();
    let size = if md.is_file() { Some(md.len()) } else { None };

    let mtime_secs = md.modified().ok().and_then(system_time_to_secs);

    out.insert(
      normalize_key(&rel_slash, opts.match_case),
      Entry {
        rel: rel.to_path_buf(),
        name,
        is_dir,
        size,
        mtime_secs,
        abs: path.to_path_buf(),
      },
    );
  }

  Ok(out)
}

fn system_time_to_secs(t: SystemTime) -> Option<i64> {
  t.duration_since(SystemTime::UNIX_EPOCH).ok().map(|d| d.as_secs() as i64)
}

fn normalize_key(rel_slash: &str, match_case: bool) -> String {
  if match_case { rel_slash.to_string() } else { rel_slash.to_lowercase() }
}
