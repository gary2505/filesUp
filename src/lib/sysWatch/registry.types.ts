// src/lib/registryMonitor/registry.types.ts
// TypeScript types for registry monitoring - Snapshot-first model

export type OpId = string;
export type SnapshotId = string;
export type ChangeSetId = string;
export type UndoToken = string;

// ============================================================================
// Enums
// ============================================================================

export type RegistryHiveMode = 'HKCU_ONLY' | 'HKCU_HKLM';
export type SnapshotType = 'quick' | 'full';
export type SafetyLevel = 'SAFE' | 'AGGRESSIVE' | 'NUCLEAR';
export type CleanupOpKind = 'DeleteKey' | 'DeleteValue';

export type ProgressPhase =
	| 'Starting'
	| 'Scanning'
	| 'Persisting'
	| 'Diffing'
	| 'BackingUp'
	| 'Deleting'
	| 'Verifying'
	| 'Done';

export type ChangeKind =
	| 'AddedKey'
	| 'RemovedKey'
	| 'ModifiedKey'
	| 'AddedValue'
	| 'RemovedValue'
	| 'ModifiedValue';

// ============================================================================
// Request types
// ============================================================================

export interface CreateSnapshotRequest {
	snapshot_type?: SnapshotType;
	label?: string;
	note?: string;
	auto_diff?: boolean;
	op_id?: OpId;
}

export interface CompareSnapshotsRequest {
	old_snapshot_id: SnapshotId;
	new_snapshot_id: SnapshotId;
	op_id?: OpId;
}

export interface UpdateSnapshotRequest {
	snapshot_id: SnapshotId;
	label?: string;
	note?: string;
	is_baseline?: boolean;
}

export interface ApplyCleanupRequest {
	change_set_id: ChangeSetId;
	operations: CleanupOp[];
	safety_level: SafetyLevel;
	op_id?: OpId;
}

// ============================================================================
// Data structures
// ============================================================================

export interface DiffSummary {
	added: number;
	removed: number;
	modified: number;
}

export interface SnapshotStats {
	keys_seen: number;
	values_seen: number;
	access_denied: number;
	duration_ms: number;
	truncated_by_budget: boolean;
}

export interface SnapshotMeta {
	snapshot_id: SnapshotId;
	created_at_iso: string;
	snapshot_type: SnapshotType;
	hive_mode: RegistryHiveMode;
	label: string;
	note?: string;
	is_baseline: boolean;
	prev_diff_summary?: DiffSummary;
	stats: SnapshotStats;
}

export interface ChangeEntry {
	kind: ChangeKind;
	path: string;
	value_name?: string;
	old_value?: string;
	new_value?: string;
	bucket: string; // "startup", "services", "com", "uninstall", "other"
	safety: SafetyLevel;
	confidence: number;
	risk_flags: string[];
	reasons: string[];
}

export interface ChangeSet {
	change_set_id: ChangeSetId;
	created_at_iso: string;
	old_snapshot_id: SnapshotId;
	new_snapshot_id: SnapshotId;
	summary: DiffSummary;
	changes: ChangeEntry[];
}

export interface CleanupOp {
	kind: CleanupOpKind;
	path: string;
	value_name?: string;
}

export interface CleanupResult {
	deleted: number;
	skipped: number;
	failed: number;
	undo_token: UndoToken;
}

export interface UndoResult {
	restored: number;
	skipped: number;
	failed: number;
}

export interface RegistryProgressEvent {
	op_id: OpId;
	phase: ProgressPhase;
	message: string;
	current: number;
	total?: number;
	done: boolean;
	ok: boolean;
}

// ============================================================================
// Response types
// ============================================================================

export interface CreateSnapshotResponse {
	snapshot: SnapshotMeta;
	prev_diff?: DiffSummary;
}

export interface SnapshotListResponse {
	snapshots: SnapshotMeta[];
	baseline_id?: SnapshotId;
}

// ============================================================================
// UI-specific types
// ============================================================================

export type SysWatchView = 'snapshots' | 'report';

export interface SnapshotToast {
	id: string;
	snapshot: SnapshotMeta;
	prevDiff?: DiffSummary;
	visible: boolean;
}

export interface ComparisonState {
	oldSnapshot: SnapshotMeta;
	newSnapshot: SnapshotMeta;
	changeSet?: ChangeSet;
	loading: boolean;
}
