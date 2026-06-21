// src/lib/registryMonitor/registry.store.ts
// Svelte stores for registry monitoring - Snapshot-first model

import { writable, derived, get } from 'svelte/store';
import { listen } from '@tauri-apps/api/event';
import type {
	RegistryProgressEvent,
	ChangeSet,
	SnapshotMeta,
	DiffSummary,
	SysWatchView,
	SnapshotToast,
	ComparisonState,
	SnapshotId
} from './registry.types';
import { listSnapshots, createSnapshot } from './registry.api';

// ============================================================================
// Progress & busy state
// ============================================================================

export const regProgress = writable<RegistryProgressEvent | null>(null);
export const regBusy = writable(false);

// ============================================================================
// Snapshot list
// ============================================================================

export const snapshots = writable<SnapshotMeta[]>([]);
export const baselineId = writable<SnapshotId | null>(null);

// Derived: count
export const snapshotCount = derived(snapshots, ($s) => $s.length);

// Derived: can compare (need at least 2)
export const canCompare = derived(snapshots, ($s) => $s.length >= 2);

// Derived: baseline snapshot
export const baselineSnapshot = derived([snapshots, baselineId], ([$snapshots, $baselineId]) =>
	$baselineId ? $snapshots.find((s) => s.snapshot_id === $baselineId) : null
);

// ============================================================================
// Current view & comparison state
// ============================================================================

export const currentView = writable<SysWatchView>('snapshots');
export const comparison = writable<ComparisonState | null>(null);

// Selected snapshot for comparison
export const selectedSnapshotId = writable<SnapshotId | null>(null);

// ============================================================================
// Toast notifications
// ============================================================================

export const activeToast = writable<SnapshotToast | null>(null);

export function showSnapshotToast(snapshot: SnapshotMeta, prevDiff?: DiffSummary) {
	activeToast.set({
		id: snapshot.snapshot_id,
		snapshot,
		prevDiff,
		visible: true
	});

	// Auto-hide after 8 seconds
	setTimeout(() => {
		activeToast.update((t) => (t?.id === snapshot.snapshot_id ? { ...t, visible: false } : t));
	}, 8000);
}

export function hideToast() {
	activeToast.set(null);
}

// ============================================================================
// Actions
// ============================================================================

/** Refresh snapshot list from backend */
export async function refreshSnapshots(): Promise<void> {
	try {
		const result = await listSnapshots();
		snapshots.set(result.snapshots);
		baselineId.set(result.baseline_id ?? null);
	} catch (err) {
		console.error('[SysWatch] Failed to refresh snapshots:', err);
	}
}

/** Set comparison state and switch to report view */
export function startComparison(oldSnapshot: SnapshotMeta, newSnapshot: SnapshotMeta): void {
	comparison.set({
		oldSnapshot,
		newSnapshot,
		loading: true
	});
	currentView.set('report');
}

/** Update comparison with loaded changeset */
export function setComparisonResult(changeSet: ChangeSet): void {
	comparison.update((c) => (c ? { ...c, changeSet, loading: false } : null));
}

/** Go back to snapshots view */
export function backToSnapshots(): void {
	currentView.set('snapshots');
	comparison.set(null);
}

/** Add a new snapshot to the list (after creation) */
export function addSnapshot(snapshot: SnapshotMeta): void {
	snapshots.update((list) => [...list, snapshot]);
}

/** Update a snapshot in the list */
export function updateSnapshotInList(updated: SnapshotMeta): void {
	snapshots.update((list) =>
		list.map((s) => (s.snapshot_id === updated.snapshot_id ? updated : s))
	);

	// Update baseline if changed
	if (updated.is_baseline) {
		baselineId.set(updated.snapshot_id);
	} else if (get(baselineId) === updated.snapshot_id) {
		baselineId.set(null);
	}
}

/** Remove a snapshot from the list */
export function removeSnapshotFromList(snapshotId: SnapshotId): void {
	snapshots.update((list) => list.filter((s) => s.snapshot_id !== snapshotId));

	if (get(baselineId) === snapshotId) {
		baselineId.set(null);
	}
}

// ============================================================================
// Event listener & auto-baseline
// ============================================================================

let unlisten: null | (() => void) = null;
let autoBaselineTriggered = false;

/**
 * Auto-create first baseline snapshot if none exist
 * Runs async in background (fire-and-forget)
 */
async function autoCreateBaselineIfNeeded(): Promise<void> {
	if (autoBaselineTriggered) return;
	autoBaselineTriggered = true;

	const currentSnapshots = get(snapshots);
	if (currentSnapshots.length > 0) {
		console.log('[SysWatch] Snapshots exist, skipping auto-baseline');
		return;
	}

	console.log('[SysWatch] No snapshots found, creating initial baseline...');

	// Fire-and-forget: create baseline in background
	// Don't await - let it run async under the hood (GPS)
	createSnapshot({
		snapshot_type: 'quick',
		label: 'Initial Baseline',
		auto_diff: false
	})
		.then((response) => {
			console.log('[SysWatch] Auto-baseline created:', response.snapshot.snapshot_id);

			// Add to store
			addSnapshot(response.snapshot);

			// Mark as baseline
			import('./registry.api').then(({ updateSnapshot }) => {
				updateSnapshot({
					snapshot_id: response.snapshot.snapshot_id,
					is_baseline: true
				})
					.then((updated) => {
						updateSnapshotInList(updated);
						console.log('[SysWatch] Auto-baseline marked as baseline');
					})
					.catch((err) => {
						console.error('[SysWatch] Failed to mark auto-baseline:', err);
					});
			});
		})
		.catch((err) => {
			console.error('[SysWatch] Failed to create auto-baseline:', err);
			autoBaselineTriggered = false; // Allow retry on next init
		});
}

export async function initRegistryEvents(): Promise<void> {
	if (unlisten) return;

	const off = await listen<RegistryProgressEvent>('fu:registry:progress', (e) => {
		regProgress.set(e.payload);
		regBusy.set(!e.payload.done);
	});

	unlisten = off;

	// Load initial snapshot list
	await refreshSnapshots();

	// Auto-create baseline if no snapshots exist (async, fire-and-forget)
	autoCreateBaselineIfNeeded();
}

export function cleanupRegistryEvents(): void {
	if (unlisten) unlisten();
	unlisten = null;
}

// ============================================================================
// Utility functions
// ============================================================================

/** Get snapshot by index (for "compare to previous" logic) */
export function getSnapshotByIndex(index: number): SnapshotMeta | null {
	const list = get(snapshots);
	return list[index] ?? null;
}

/** Get previous snapshot (for N vs N-1 comparison) */
export function getPreviousSnapshot(snapshotId: SnapshotId): SnapshotMeta | null {
	const list = get(snapshots);
	const idx = list.findIndex((s) => s.snapshot_id === snapshotId);
	return idx > 0 ? list[idx - 1] : null;
}

/** Format diff summary as badge text */
export function formatDiffBadge(diff: DiffSummary): string {
	const parts: string[] = [];
	if (diff.added > 0) parts.push(`+${diff.added}`);
	if (diff.modified > 0) parts.push(`~${diff.modified}`);
	if (diff.removed > 0) parts.push(`-${diff.removed}`);
	return parts.join(' ') || 'No changes';
}

/** Check if diff has any changes */
export function hasChanges(diff?: DiffSummary): boolean {
	if (!diff) return false;
	return diff.added > 0 || diff.modified > 0 || diff.removed > 0;
}
