//! PURPOSE: Compile include/exclude rules (globs) + built-in filters.

use globset::{Glob, GlobSet, GlobSetBuilder};
use std::path::Path;

use super::types::CompareOptions;

pub struct PathFilter {
  include: GlobSet,
  exclude: GlobSet,
  ignore_hidden: bool,
  exclude_os_meta: bool,
  exclude_backup: bool,
  exclude_vcs: bool,
}

impl PathFilter {
  pub fn new(opts: &CompareOptions) -> Result<Self, String> {
    Ok(Self {
      include: build_set(&opts.include_globs)?,
      exclude: build_set(&opts.exclude_globs)?,
      ignore_hidden: opts.ignore_hidden,
      exclude_os_meta: opts.exclude_os_meta,
      exclude_backup: opts.exclude_backup,
      exclude_vcs: opts.exclude_vcs,
    })
  }

  pub fn allows(&self, rel_path_slash: &str, file_name: &str) -> bool {
    if !self.include.is_match(rel_path_slash) {
      return false;
    }
    if self.exclude.is_match(rel_path_slash) {
      return false;
    }

    if self.ignore_hidden && file_name.starts_with('.') {
      return false;
    }

    if self.exclude_os_meta && matches_os_meta(file_name) {
      return false;
    }

    if self.exclude_backup && matches_backup(file_name) {
      return false;
    }

    if self.exclude_vcs && matches_vcs_dir(file_name) {
      return false;
    }

    true
  }
}

fn build_set(globs: &[String]) -> Result<GlobSet, String> {
  let mut b = GlobSetBuilder::new();
  for g in globs {
    let glob = Glob::new(g).map_err(|e| format!("Invalid glob '{g}': {e}"))?;
    b.add(glob);
  }
  b.build().map_err(|e| format!("Failed to build globset: {e}"))
}

fn matches_os_meta(name: &str) -> bool {
  matches!(name, "Thumbs.db" | "desktop.ini" | ".DS_Store")
}

fn matches_backup(name: &str) -> bool {
  name.ends_with('~') || name.ends_with(".bak") || name.ends_with(".tmp") || name.ends_with(".swp") || name.ends_with(".orig")
}

fn matches_vcs_dir(name: &str) -> bool {
  matches!(name, ".git" | ".hg" | ".svn")
}

/// Normalize to forward slashes, safe for matching across platforms.
pub fn rel_to_slash(path: &Path) -> String {
  path.components()
    .map(|c| c.as_os_str().to_string_lossy())
    .collect::<Vec<_>>()
    .join("/")
}
