use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct Clip {
  pub roots: Vec<PathBuf>,
  pub cut: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ConflictPolicy {
  Skip,
  Overwrite,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConflictItem {
  pub rel_path: String,
  pub src_size: u64,
  pub src_mtime_ms: i64,
  pub dst_size: Option<u64>,
  pub dst_mtime_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PastePlan {
  pub dest_dir: String,
  pub required_bytes: u64,
  pub available_bytes: u64,
  pub insufficient_space: bool,
  pub conflicts: Vec<ConflictItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasteStarted {
  pub job_id: String,
}
