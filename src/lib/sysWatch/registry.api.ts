// src/lib/registryMonitor/registry.api.ts
// Tauri API calls for registry monitoring - Snapshot-first model

import { invoke } from '@tauri-apps/api/core';
import type {
	CreateSnapshotRequest,
	CreateSnapshotResponse,
	CompareSnapshotsRequest,
	UpdateSnapshotRequest,
	ApplyCleanupRequest,
	SnapshotListResponse,
	SnapshotMeta,
	ChangeSet,
	CleanupResult,
	UndoResult,
	OpId,
	SnapshotId
} from './registry.types';

// ============================================================================
// Main API functions
// ============================================================================

/**
 * Create a new registry snapshot
 * This is the primary entry point - takes a snapshot and optionally
 * auto-computes diff vs the previous snapshot
 */
export async function createSnapshot(
	request: CreateSnapshotRequest = {}
): Promise<CreateSnapshotResponse> {
	return invoke('registry_create_snapshot', { request });
}

/**
 * List all snapshots (metadata only)
 * Returns snapshots sorted by date ascending (oldest first)
 */
export async function listSnapshots(): Promise<SnapshotListResponse> {
	return invoke('registry_list_snapshots');
}

/**
 * Compare two snapshots
 * Returns detailed changeset with all differences
 */
export async function compareSnapshots(request: CompareSnapshotsRequest): Promise<ChangeSet> {
	return invoke('registry_compare_snapshots', { request });
}

/**
 * Update snapshot metadata (label, note, baseline)
 */
export async function updateSnapshot(request: UpdateSnapshotRequest): Promise<SnapshotMeta> {
	return invoke('registry_update_snapshot', { request });
}

/**
 * Delete a snapshot
 */
export async function deleteSnapshot(snapshotId: SnapshotId): Promise<void> {
	return invoke('registry_delete_snapshot', { snapshot_id: snapshotId });
}

/**
 * Apply cleanup operations (remove registry leftovers)
 * Returns undo token for reverting changes
 */
export async function applyCleanup(request: ApplyCleanupRequest): Promise<CleanupResult> {
	return invoke('registry_apply_cleanup', { request });
}

/**
 * Undo a previous cleanup operation
 */
export async function undoCleanup(undoToken: string): Promise<UndoResult> {
	return invoke('registry_undo_cleanup', { undo_token: undoToken });
}

/**
 * Cancel an active operation
 */
export async function cancelOp(opId: OpId): Promise<boolean> {
	return invoke('registry_cancel_op', { op_id: opId });
}

// ============================================================================
// Convenience functions
// ============================================================================

/**
 * Take a quick snapshot (default, fast ~2s)
 */
export async function quickSnapshot(
	label?: string,
	note?: string
): Promise<CreateSnapshotResponse> {
	return createSnapshot({
		snapshot_type: 'quick',
		label,
		note,
		auto_diff: true
	});
}

/**
 * Take a full snapshot (comprehensive, may take longer)
 */
export async function fullSnapshot(label?: string, note?: string): Promise<CreateSnapshotResponse> {
	return createSnapshot({
		snapshot_type: 'full',
		label,
		note,
		auto_diff: true
	});
}

/**
 * Compare snapshot N with snapshot N-1
 */
export async function compareToPrevious(
	snapshotId: SnapshotId,
	snapshots: SnapshotMeta[]
): Promise<ChangeSet | null> {
	const idx = snapshots.findIndex((s) => s.snapshot_id === snapshotId);
	if (idx <= 0) return null; // No previous snapshot

	return compareSnapshots({
		old_snapshot_id: snapshots[idx - 1].snapshot_id,
		new_snapshot_id: snapshotId
	});
}

/**
 * Compare a snapshot to the baseline
 */
export async function compareToBaseline(
	snapshotId: SnapshotId,
	baselineId: SnapshotId
): Promise<ChangeSet> {
	return compareSnapshots({
		old_snapshot_id: baselineId,
		new_snapshot_id: snapshotId
	});
}

/**
 * Pin a snapshot as the baseline
 */
export async function pinAsBaseline(snapshotId: SnapshotId): Promise<SnapshotMeta> {
	return updateSnapshot({
		snapshot_id: snapshotId,
		is_baseline: true
	});
}

/**
 * Unpin the baseline
 */
export async function unpinBaseline(snapshotId: SnapshotId): Promise<SnapshotMeta> {
	return updateSnapshot({
		snapshot_id: snapshotId,
		is_baseline: false
	});
}

// ============================================================================
// Legacy API (for backward compatibility)
// ============================================================================

/** @deprecated Use createSnapshot instead */
export async function registrySnapshot(args: {
	session_id?: string;
	roots: string[];
	hive_mode: 'HKCU_ONLY' | 'HKCU_HKLM';
	since_iso?: string;
	max_depth?: number;
	budget_ms?: number;
	op_id?: OpId;
}): Promise<SnapshotMeta> {
	return invoke('registry_snapshot', { request: args });
}

/** @deprecated Use compareSnapshots instead */
export async function registryDiff(args: {
	old_snapshot_id: string;
	new_snapshot_id: string;
	op_id?: OpId;
}): Promise<ChangeSet> {
	return invoke('registry_diff', { request: args });
}

/** @deprecated Use applyCleanup instead */
export async function registryApplyCleanup(args: ApplyCleanupRequest): Promise<CleanupResult> {
	return applyCleanup(args);
}

/** @deprecated Use undoCleanup instead */
export async function registryUndoCleanup(undo_token: string): Promise<UndoResult> {
	return undoCleanup(undo_token);
}

/** @deprecated Use cancelOp instead */
export async function registryCancelOp(op_id: OpId): Promise<boolean> {
	return cancelOp(op_id);
}
