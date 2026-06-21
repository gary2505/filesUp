// src-tauri/src/registry/model.rs
// Data types for registry monitoring - Snapshot-first model

use serde::{Deserialize, Serialize};

pub type OpId = String;
pub type SnapshotId = String;
pub type ChangeSetId = String;
pub type UndoToken = String;

// ============================================================================
// Enums
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum RegistryHiveMode {
    #[serde(rename = "HKCU_ONLY")]
    HkcuOnly,
    #[serde(rename = "HKCU_HKLM")]
    HkcuHklm,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum SnapshotType {
    #[serde(rename = "quick")]
    Quick,  // Uninstall + Run/RunOnce + Services (~2s)
    #[serde(rename = "full")]
    Full,   // Quick + CLSID roots (may take longer)
}

impl Default for SnapshotType {
    fn default() -> Self {
        SnapshotType::Quick
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ChangeKind {
    AddedKey,
    RemovedKey,
    ModifiedKey,
    AddedValue,
    RemovedValue,
    ModifiedValue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum SafetyLevel {
    #[serde(rename = "SAFE")]
    Safe,
    #[serde(rename = "AGGRESSIVE")]
    Aggressive,
    #[serde(rename = "NUCLEAR")]
    Nuclear,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum CleanupOpKind {
    DeleteKey,
    DeleteValue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ProgressPhase {
    Starting,
    Scanning,
    Persisting,
    Diffing,
    BackingUp,
    Deleting,
    Verifying,
    Done,
}

// ============================================================================
// Request types
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSnapshotRequest {
    pub snapshot_type: Option<SnapshotType>,  // Quick or Full
    pub label: Option<String>,                 // User-defined label
    pub note: Option<String>,                  // User note
    pub auto_diff: Option<bool>,               // Auto-diff vs previous (default true)
    pub op_id: Option<OpId>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompareSnapshotsRequest {
    pub old_snapshot_id: SnapshotId,
    pub new_snapshot_id: SnapshotId,
    pub op_id: Option<OpId>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateSnapshotRequest {
    pub snapshot_id: SnapshotId,
    pub label: Option<String>,
    pub note: Option<String>,
    pub is_baseline: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyCleanupRequest {
    pub change_set_id: ChangeSetId,
    pub operations: Vec<CleanupOp>,
    pub safety_level: SafetyLevel,
    pub op_id: Option<OpId>,
}

// ============================================================================
// Data structures
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DiffSummary {
    pub added: u64,
    pub removed: u64,
    pub modified: u64,
}

impl DiffSummary {
    #[allow(dead_code)]
    pub fn total(&self) -> u64 {
        self.added + self.removed + self.modified
    }
    
    #[allow(dead_code)]
    pub fn is_empty(&self) -> bool {
        self.total() == 0
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotStats {
    pub keys_seen: u64,
    pub values_seen: u64,
    pub access_denied: u64,
    pub duration_ms: u64,
    pub truncated_by_budget: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotMeta {
    pub snapshot_id: SnapshotId,
    pub created_at_iso: String,
    pub snapshot_type: SnapshotType,
    pub hive_mode: RegistryHiveMode,
    pub label: String,                          // "Snapshot 1", "Snapshot 2", etc.
    pub note: Option<String>,                   // User note
    pub is_baseline: bool,                      // Pinned as baseline
    pub prev_diff_summary: Option<DiffSummary>, // Auto-computed diff vs previous
    pub stats: SnapshotStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeEntry {
    pub kind: ChangeKind,
    pub path: String,
    pub value_name: Option<String>,
    pub old_value: Option<String>,
    pub new_value: Option<String>,
    pub bucket: String,         // "startup", "services", "com", "uninstall", "other"
    pub safety: SafetyLevel,    // Safe, Aggressive, Nuclear
    pub confidence: u8,
    pub risk_flags: Vec<String>,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeSet {
    pub change_set_id: ChangeSetId,
    pub created_at_iso: String,
    pub old_snapshot_id: SnapshotId,
    pub new_snapshot_id: SnapshotId,
    pub summary: DiffSummary,
    pub changes: Vec<ChangeEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupOp {
    pub kind: CleanupOpKind,
    pub path: String,
    pub value_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupResult {
    pub deleted: u64,
    pub skipped: u64,
    pub failed: u64,
    pub undo_token: UndoToken,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoResult {
    pub restored: u64,
    pub skipped: u64,
    pub failed: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryProgressEvent {
    pub op_id: OpId,
    pub phase: ProgressPhase,
    pub message: String,
    pub current: u64,
    pub total: Option<u64>,
    pub done: bool,
    pub ok: bool,
}

// ============================================================================
// Response types
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSnapshotResponse {
    pub snapshot: SnapshotMeta,
    pub prev_diff: Option<DiffSummary>,  // If auto_diff was true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotListResponse {
    pub snapshots: Vec<SnapshotMeta>,
    pub baseline_id: Option<SnapshotId>,
}

// Keep old types for backward compatibility during migration
#[deprecated(note = "Use CreateSnapshotRequest instead")]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistrySnapshotRequest {
    pub session_id: Option<String>,
    pub roots: Vec<String>,
    pub hive_mode: RegistryHiveMode,
    pub since_iso: Option<String>,
    pub max_depth: Option<u32>,
    pub budget_ms: Option<u32>,
    pub op_id: Option<OpId>,
}

#[deprecated(note = "Use CompareSnapshotsRequest instead")]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryDiffRequest {
    pub old_snapshot_id: SnapshotId,
    pub new_snapshot_id: SnapshotId,
    pub op_id: Option<OpId>,
}

#[deprecated(note = "Use DiffSummary instead")]
#[allow(dead_code)]
pub type ChangeSetSummary = DiffSummary;
