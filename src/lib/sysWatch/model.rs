// src-tauri/src/registry/model.rs
use serde::{Deserialize, Serialize};

pub type OpId = String;
pub type SnapshotId = String;
pub type ChangeSetId = String;
pub type UndoToken = String;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum RegistryHiveMode {
    HKCU_ONLY,
    HKCU_HKLM,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistrySnapshotRequest {
    pub session_id: Option<String>,      // watch session (optional)
    pub roots: Vec<String>,              // target paths
    pub hive_mode: RegistryHiveMode,
    pub since_iso: Option<String>,       // best-effort (key last-write only)
    pub max_depth: Option<u32>,          // e.g. CLSID
    pub budget_ms: Option<u32>,          // quick scan budget
    pub op_id: Option<OpId>,             // pass if you want caller-defined
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotMeta {
    pub snapshot_id: SnapshotId,
    pub created_at_iso: String,
    pub roots: Vec<String>,
    pub hive_mode: RegistryHiveMode,
    pub stats: SnapshotStats,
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
pub enum ChangeKind {
    AddedKey,
    RemovedKey,
    ModifiedKey,
    AddedValue,
    RemovedValue,
    ModifiedValue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeEntry {
    pub kind: ChangeKind,
    pub path: String,                 // key path
    pub value_name: Option<String>,   // for value changes
    pub confidence: u8,               // 0..100
    pub risk_flags: Vec<String>,      // e.g. "SYSTEM_SHARED", "HKLM_SYSTEM"
    pub reasons: Vec<String>,         // short explainers for UI
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeSetSummary {
    pub added: u64,
    pub removed: u64,
    pub modified: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeSet {
    pub change_set_id: ChangeSetId,
    pub created_at_iso: String,
    pub old_snapshot_id: SnapshotId,
    pub new_snapshot_id: SnapshotId,
    pub summary: ChangeSetSummary,
    pub changes: Vec<ChangeEntry>, // MVP; later paginate
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum SafetyLevel {
    SAFE,
    AGGRESSIVE,
    NUCLEAR,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum CleanupOpKind {
    DeleteKey,
    DeleteValue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupOp {
    pub kind: CleanupOpKind,
    pub path: String,
    pub value_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyCleanupRequest {
    pub change_set_id: ChangeSetId,
    pub operations: Vec<CleanupOp>,
    pub safety_level: SafetyLevel,
    pub op_id: Option<OpId>,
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
