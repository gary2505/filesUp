// filepath: v:\filesUp\src-tauri\src\compare\types.rs
//! PURPOSE: Shared types for folder/file comparison engine.
//! CRITICAL: Frontend depends on these exact fields.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CompareMode {
TwoWay,
ThreeWay,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ScanMode {
Quick,
Deep,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Criteria {
Name,
NameSize,
NameDate,
NameSizeDate,
NameHash, // forces Deep semantics
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NodeStatus {
Same,
Diff,
LeftOnly,
RightOnly,
Conflict, // only used for 3-way
TypeMismatch,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareRequest {
    pub mode: CompareMode,
    pub left_path: String,
    pub right_path: String,
    pub base_path: Option<String>,
    pub options: CompareOptions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareOptions {
pub scan_mode: ScanMode,
pub criteria: Criteria,

pub match_case: bool,
pub ignore_hidden: bool,
pub follow_symlinks: bool,
pub max_depth: Option<usize>,
pub include_globs: Vec<String>,
pub exclude_globs: Vec<String>,

pub exclude_os_meta: bool,
pub exclude_backup: bool,
pub exclude_vcs: bool,

pub mtime_tolerance_secs: u64,
pub max_hash_bytes: Option<u64>, // safety cap for Deep
}
impl Default for CompareOptions {
fn default() -> Self {
Self {
scan_mode: ScanMode::Quick,
criteria: Criteria::NameSizeDate,
match_case: false,
ignore_hidden: true,
follow_symlinks: false,
max_depth: None,
include_globs: vec!["**/*".to_string()],
exclude_globs: vec![],
exclude_os_meta: true,
exclude_backup: true,
exclude_vcs: true,
mtime_tolerance_secs: 2,
max_hash_bytes: Some(512 * 1024 * 1024), // 512MB safety default
}
}
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeMeta {
pub size: Option<u64>,
pub mtime_secs: Option<i64>,
pub hash_blake3: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareNode {
pub rel_path: String,
pub name: String,
pub is_dir: bool,

pub status: NodeStatus,

pub left_exists: bool,
pub right_exists: bool,

pub left: Option<NodeMeta>,
pub right: Option<NodeMeta>,

/// True when the missing side's path was found in the Windows Recycle Bin.
#[serde(default)]
pub in_recycle_bin: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareStats {
pub total: u64,
pub same: u64,
pub diff: u64,
pub left_only: u64,
pub right_only: u64,
pub conflict: u64,
pub type_mismatch: u64,
}

// Unified event payloads (match TypeScript CompareEvent structure)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "data")]
pub enum CompareEvent {
  #[serde(rename = "SessionStarted")]
  SessionStarted { session_id: String },
  
  #[serde(rename = "Progress")]
  Progress {
    session_id: String,
    scanned: u64,
    hashed: u64,
    queued_hash: u64,
  },
  
  #[serde(rename = "NodeBatchUpsert")]
  NodeBatchUpsert {
    session_id: String,
    nodes: Vec<CompareNode>,
  },
  
  #[serde(rename = "Completed")]
  Completed {
    session_id: String,
    totals: CompareStats,
  },
  
  #[serde(rename = "Cancelled")]
  Cancelled {
    session_id: String,
  },
  
  #[serde(rename = "Error")]
  Error {
    session_id: String,
    message: String,
  },
}

// Legacy payloads (deprecated, kept for reference)
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareProgressPayload {
pub compare_id: String,
pub phase: String,
pub scanned_left: u64,
pub scanned_right: u64,
pub produced: u64,
pub items: Vec<CompareNode>,
}
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareDonePayload {
pub compare_id: String,
pub stats: CompareStats,
pub canceled: bool,
pub error: Option<String>,
}