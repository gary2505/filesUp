/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P3/compare/operations.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 *   File operations wrapper for comparison actions.
 *   Reuses existing clipboard, delete, and paste infrastructure.
 *
 * USED BY:
 *   - src/lib/P3/compare/CompareActions.svelte
 *
 * REUSES:
 *   - '$lib/features/clipboard/clipboard.ts - Copy/Cut/Paste operations
 *   - P3/parts/deleteWorkflow.ts - Tier-based delete with undo
 *   - P3/parts/pasteSnackbarStore.ts - Copy/Move progress UI
 *   - P3/parts/deleteSnackbarStore.ts - Delete progress UI
 *   - P3/services/history.service.ts - Undo/Redo support
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import { toast } from '$lib/shared/toast';
import { notifyHint } from '$lib/shared/ui/notify';
import type { CompareItem, CompareActionType, CompareActionRequest } from './types';
import { compareStore } from './store';

// Reuse existing infrastructure
import { setClipboard, pasteAndWait, type CollisionPolicy } from '$lib/features/clipboard/clipboard';
import { runDeleteWorkflow, type DeleteSelectionSummary } from '../parts/deleteWorkflow';
import {
	beginPasteOperation,
	updateCopyingProgress,
	markCompleted,
	markCancelled,
	markError
} from '../parts/pasteSnackbarStore';
import {
	acquireOperationLock,
	releaseOperationLock,
	isOperationInProgress,
	getOperationMessage
} from '../parts/operationLock';

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════════

const OPERATION_TIMEOUT_MS = 300000; // 5 minutes max

// ═══════════════════════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════════

/** Get folder name from path */
function getFolderName(path: string): string {
	const normalized = path.replace(/\\/g, '/');
	const parts = normalized.split('/').filter(Boolean);
	return parts[parts.length - 1] || path;
}

/** Build delete summary for items */
function buildDeleteSummary(paths: string[], items: CompareItem[]): DeleteSelectionSummary {
	let fileCount = 0;
	let folderCount = 0;
	let firstFileName: string | null = null;
	let firstFolderName: string | null = null;

	for (const item of items) {
		if (item.isDir) {
			folderCount++;
			if (!firstFolderName) firstFolderName = item.name;
		} else {
			fileCount++;
			if (!firstFileName) firstFileName = item.name;
		}
	}

	return {
		paths,
		fileCount,
		folderCount,
		firstFileName,
		firstFolderName,
		childFiles: null,
		childFolders: null
	};
}

/** Compute tier based on item count */
function computeTier(itemCount: number): 1 | 2 | 3 {
	if (itemCount <= 50) return 1;
	if (itemCount <= 3000) return 2;
	return 3;
}

// ═══════════════════════════════════════════════════════════════════════════════
// COPY OPERATIONS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Copy items from left (P2) to right (P3)
 */
export async function copyToRight(items: CompareItem[], rightBasePath: string): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items selected');
		return false;
	}

	// Filter items that exist on left
	const leftItems = items.filter((i) => i.leftPath);
	if (leftItems.length === 0) {
		toast.warn('No left-side items to copy');
		return false;
	}

	// Check operation lock
	if (isOperationInProgress()) {
		toast.warn(getOperationMessage());
		return false;
	}

	if (!acquireOperationLock('compare-copy-right')) {
		toast.warn('Another operation is in progress');
		return false;
	}

	const sourcePaths = leftItems.map((i) => i.leftPath!);
	const sourceFolder = getFolderName(get(compareStore.leftPath));
	const targetFolder = getFolderName(rightBasePath);

	console.log('[CompareOps] Copy to right:', { count: sourcePaths.length, target: rightBasePath });

	try {
		// Set clipboard with copy mode
		await setClipboard('Copy', sourcePaths);

		// Show paste snackbar
		const tier = computeTier(sourcePaths.length);
		beginPasteOperation({
			mode: 'Copy',
			itemCount: sourcePaths.length,
			sourceFolder,
			targetFolder,
			tierOverride: tier
		});

		// Execute paste
		const [opId, waitPromise] = await pasteAndWait({
			targetDir: rightBasePath,
			collision: 'SmartRename' as CollisionPolicy
		});

		// Wait for completion
		await waitPromise;

		markCompleted();
		toast.success(`Copied ${sourcePaths.length} item(s) to ${targetFolder}`);

		return true;
	} catch (err) {
		console.error('[CompareOps] Copy to right failed:', err);
		markError(String(err));
		notifyHint({ messageKey: 'compare.copy_failed' });
		return false;
	} finally {
		releaseOperationLock('compare-copy-right');
	}
}

/**
 * Copy items from right (P3) to left (P2)
 */
export async function copyToLeft(items: CompareItem[], leftBasePath: string): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items selected');
		return false;
	}

	// Filter items that exist on right
	const rightItems = items.filter((i) => i.rightPath);
	if (rightItems.length === 0) {
		toast.warn('No right-side items to copy');
		return false;
	}

	// Check operation lock
	if (isOperationInProgress()) {
		toast.warn(getOperationMessage());
		return false;
	}

	if (!acquireOperationLock('compare-copy-left')) {
		toast.warn('Another operation is in progress');
		return false;
	}

	const sourcePaths = rightItems.map((i) => i.rightPath!);
	const sourceFolder = getFolderName(get(compareStore.rightPath));
	const targetFolder = getFolderName(leftBasePath);

	console.log('[CompareOps] Copy to left:', { count: sourcePaths.length, target: leftBasePath });

	try {
		// Set clipboard with copy mode
		await setClipboard('Copy', sourcePaths);

		// Show paste snackbar
		const tier = computeTier(sourcePaths.length);
		beginPasteOperation({
			mode: 'Copy',
			itemCount: sourcePaths.length,
			sourceFolder,
			targetFolder,
			tierOverride: tier
		});

		// Execute paste
		const [opId, waitPromise] = await pasteAndWait({
			targetDir: leftBasePath,
			collision: 'SmartRename' as CollisionPolicy
		});

		// Wait for completion
		await waitPromise;

		markCompleted();
		toast.success(`Copied ${sourcePaths.length} item(s) to ${targetFolder}`);

		return true;
	} catch (err) {
		console.error('[CompareOps] Copy to left failed:', err);
		markError(String(err));
		notifyHint({ messageKey: 'compare.copy_failed' });
		return false;
	} finally {
		releaseOperationLock('compare-copy-left');
	}
}

// ═══════════════════════════════════════════════════════════════════════════════
// MOVE OPERATIONS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Move items from left (P2) to right (P3)
 */
export async function moveToRight(items: CompareItem[], rightBasePath: string): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items selected');
		return false;
	}

	// Filter items that exist on left
	const leftItems = items.filter((i) => i.leftPath);
	if (leftItems.length === 0) {
		toast.warn('No left-side items to move');
		return false;
	}

	// Check operation lock
	if (isOperationInProgress()) {
		toast.warn(getOperationMessage());
		return false;
	}

	if (!acquireOperationLock('compare-move-right')) {
		toast.warn('Another operation is in progress');
		return false;
	}

	const sourcePaths = leftItems.map((i) => i.leftPath!);
	const sourceFolder = getFolderName(get(compareStore.leftPath));
	const targetFolder = getFolderName(rightBasePath);

	console.log('[CompareOps] Move to right:', { count: sourcePaths.length, target: rightBasePath });

	try {
		// Set clipboard with cut mode
		await setClipboard('Cut', sourcePaths);

		// Show paste snackbar
		const tier = computeTier(sourcePaths.length);
		beginPasteOperation({
			mode: 'Cut',
			itemCount: sourcePaths.length,
			sourceFolder,
			targetFolder,
			tierOverride: tier
		});

		// Execute paste (move)
		const [opId, waitPromise] = await pasteAndWait({
			targetDir: rightBasePath,
			collision: 'SmartRename' as CollisionPolicy
		});

		// Wait for completion
		await waitPromise;

		markCompleted();
		toast.success(`Moved ${sourcePaths.length} item(s) to ${targetFolder}`);

		return true;
	} catch (err) {
		console.error('[CompareOps] Move to right failed:', err);
		markError(String(err));
		notifyHint({ messageKey: 'compare.move_failed' });
		return false;
	} finally {
		releaseOperationLock('compare-move-right');
	}
}

/**
 * Move items from right (P3) to left (P2)
 */
export async function moveToLeft(items: CompareItem[], leftBasePath: string): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items selected');
		return false;
	}

	// Filter items that exist on right
	const rightItems = items.filter((i) => i.rightPath);
	if (rightItems.length === 0) {
		toast.warn('No right-side items to move');
		return false;
	}

	// Check operation lock
	if (isOperationInProgress()) {
		toast.warn(getOperationMessage());
		return false;
	}

	if (!acquireOperationLock('compare-move-left')) {
		toast.warn('Another operation is in progress');
		return false;
	}

	const sourcePaths = rightItems.map((i) => i.rightPath!);
	const sourceFolder = getFolderName(get(compareStore.rightPath));
	const targetFolder = getFolderName(leftBasePath);

	console.log('[CompareOps] Move to left:', { count: sourcePaths.length, target: leftBasePath });

	try {
		// Set clipboard with cut mode
		await setClipboard('Cut', sourcePaths);

		// Show paste snackbar
		const tier = computeTier(sourcePaths.length);
		beginPasteOperation({
			mode: 'Cut',
			itemCount: sourcePaths.length,
			sourceFolder,
			targetFolder,
			tierOverride: tier
		});

		// Execute paste (move)
		const [opId, waitPromise] = await pasteAndWait({
			targetDir: leftBasePath,
			collision: 'SmartRename' as CollisionPolicy
		});

		// Wait for completion
		await waitPromise;

		markCompleted();
		toast.success(`Moved ${sourcePaths.length} item(s) to ${targetFolder}`);

		return true;
	} catch (err) {
		console.error('[CompareOps] Move to left failed:', err);
		markError(String(err));
		notifyHint({ messageKey: 'compare.move_failed' });
		return false;
	} finally {
		releaseOperationLock('compare-move-left');
	}
}

// ═══════════════════════════════════════════════════════════════════════════════
// DELETE OPERATIONS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Delete items from left (P2)
 */
export async function deleteLeft(items: CompareItem[]): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items selected');
		return false;
	}

	// Filter items that exist on left
	const leftItems = items.filter((i) => i.leftPath);
	if (leftItems.length === 0) {
		toast.warn('No left-side items to delete');
		return false;
	}

	const paths = leftItems.map((i) => i.leftPath!);
	const summary = buildDeleteSummary(paths, leftItems);

	console.log('[CompareOps] Delete left:', { count: paths.length });

	try {
		const outcome = await runDeleteWorkflow({
			summary,
			forceDeleteForever: false,
			context: {
				getNodeFromCache: () => undefined
			}
		});

		if (outcome.outcome === 'deleted') {
			toast.success(`Deleted ${paths.length} item(s) from left folder`);
			return true;
		}

		if (outcome.outcome === 'cancelled') {
			toast.info('Delete cancelled');
		}

		return false;
	} catch (err) {
		console.error('[CompareOps] Delete left failed:', err);
		notifyHint({ messageKey: 'compare.delete_failed' });
		return false;
	}
}

/**
 * Delete items from right (P3)
 */
export async function deleteRight(items: CompareItem[]): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items selected');
		return false;
	}

	// Filter items that exist on right
	const rightItems = items.filter((i) => i.rightPath);
	if (rightItems.length === 0) {
		toast.warn('No right-side items to delete');
		return false;
	}

	const paths = rightItems.map((i) => i.rightPath!);
	const summary = buildDeleteSummary(paths, rightItems);

	console.log('[CompareOps] Delete right:', { count: paths.length });

	try {
		const outcome = await runDeleteWorkflow({
			summary,
			forceDeleteForever: false,
			context: {
				getNodeFromCache: () => undefined
			}
		});

		if (outcome.outcome === 'deleted') {
			toast.success(`Deleted ${paths.length} item(s) from right folder`);
			return true;
		}

		if (outcome.outcome === 'cancelled') {
			toast.info('Delete cancelled');
		}

		return false;
	} catch (err) {
		console.error('[CompareOps] Delete right failed:', err);
		notifyHint({ messageKey: 'compare.delete_failed' });
		return false;
	}
}

// ═══════════════════════════════════════════════════════════════════════════════
// SYNC OPERATION (Mirror Left → Right)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Sync: Make right (P3) look like left (P2)
 * - Copy left-only and different items to right
 * - Delete right-only items
 */
export async function syncToRight(
	items: CompareItem[],
	leftBasePath: string,
	rightBasePath: string
): Promise<boolean> {
	if (items.length === 0) {
		toast.warn('No items to sync');
		return false;
	}

	// Check operation lock
	if (isOperationInProgress()) {
		toast.warn(getOperationMessage());
		return false;
	}

	if (!acquireOperationLock('compare-sync')) {
		toast.warn('Another operation is in progress');
		return false;
	}

	console.log('[CompareOps] Sync to right:', { totalItems: items.length });

	try {
		// Step 1: Copy left-only and different items to right
		const toCopy = items.filter(
			(i) => (i.status === 'left-only' || i.status === 'diff') && i.leftPath
		);

		if (toCopy.length > 0) {
			console.log('[CompareOps] Sync: copying', toCopy.length, 'items to right');

			const sourcePaths = toCopy.map((i) => i.leftPath!);
			await setClipboard('Copy', sourcePaths);

			const tier = computeTier(sourcePaths.length);
			beginPasteOperation({
				mode: 'Copy',
				itemCount: sourcePaths.length,
				sourceFolder: getFolderName(leftBasePath),
				targetFolder: getFolderName(rightBasePath),
				tierOverride: tier
			});

			const [opId, waitPromise] = await pasteAndWait({
				targetDir: rightBasePath,
				collision: 'Overwrite' as CollisionPolicy // Sync overwrites
			});

			await waitPromise;
			markCompleted();
		}

		// Step 2: Delete right-only items
		const toDelete = items.filter((i) => i.status === 'right-only' && i.rightPath);

		if (toDelete.length > 0) {
			console.log('[CompareOps] Sync: deleting', toDelete.length, 'right-only items');

			const paths = toDelete.map((i) => i.rightPath!);
			const summary = buildDeleteSummary(paths, toDelete);

			await runDeleteWorkflow({
				summary,
				forceDeleteForever: false,
				context: {
					getNodeFromCache: () => undefined
				}
			});
		}

		const totalOps = toCopy.length + toDelete.length;
		toast.success(`Sync complete: ${toCopy.length} copied, ${toDelete.length} deleted`);

		return true;
	} catch (err) {
		console.error('[CompareOps] Sync failed:', err);
		notifyHint({ messageKey: 'compare.sync_failed' });
		return false;
	} finally {
		releaseOperationLock('compare-sync');
	}
}

// ═══════════════════════════════════════════════════════════════════════════════
// ACTION DISPATCHER
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Execute a compare action
 */
export async function executeCompareAction(request: CompareActionRequest): Promise<boolean> {
	const { action, items, leftBasePath, rightBasePath } = request;

	switch (action) {
		case 'copy-to-right':
			return copyToRight(items, rightBasePath);

		case 'copy-to-left':
			return copyToLeft(items, leftBasePath);

		case 'move-to-right':
			return moveToRight(items, rightBasePath);

		case 'move-to-left':
			return moveToLeft(items, leftBasePath);

		case 'sync-to-right':
			return syncToRight(items, leftBasePath, rightBasePath);

		case 'delete-left':
			return deleteLeft(items);

		case 'delete-right':
			return deleteRight(items);

		default:
			console.error('[CompareOps] Unknown action:', action);
			return false;
	}
}
