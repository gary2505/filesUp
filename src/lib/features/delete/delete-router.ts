/**
 * ====================================================================
 * FILE: src/lib/features/delete/delete-router.ts
 * LINES: ~100
 * USED BY: P1/MyPCPanel, P2/FolderTreePanel, P3/FolderTreePanel
 * PURPOSE: Routes delete operations to old (undo/redo) or new (smart delete) based on isSmartDeleting setting
 * TRIGGER: User presses Delete key or clicks Delete in context menu
 * EVENT FLOW: Panel → router → invoke old/new command → fu:ops:progress events
 * FUNCTIONS: executeDelete, cancelDelete, getTrashRoot
 * CRITICAL: Must preserve old undo/redo when isSmartDeleting=false
 * ====================================================================
 */

import { invoke } from '@tauri-apps/api/core';
import { appSettings } from '$lib/features/settings/settings-store';
import { get } from 'svelte/store';

export interface DeleteResult {
	jobId: string;
	usesStagingSystem: boolean;
}

// Threshold: Auto-use staging for large operations (>100 items)
const STAGING_ITEM_THRESHOLD = 100;

// 🔍 SEARCH: "delete router" - routes to old or new delete system
export async function executeDelete(
	paths: string[],
	options?: { forceDelete?: boolean; jobId?: string; estimatedItems?: number }
): Promise<DeleteResult> {
	const settings = get(appSettings);
	const isSmartDeleting = settings?.isSmartDeleting ?? false;
	const jobId = options?.jobId ?? crypto.randomUUID();
	const estimatedItems = options?.estimatedItems ?? paths.length;

	// Auto-enable staging for large operations (>100 items) regardless of setting
	const shouldUseStaging = isSmartDeleting || estimatedItems > STAGING_ITEM_THRESHOLD;

	console.log('[DeleteRouter] 🔀 Routing delete:', {
		isSmartDeleting,
		shouldUseStaging,
		pathCount: paths.length,
		estimatedItems,
		forceDelete: options?.forceDelete,
		jobId
	});

	// 🔥 FIX: If deleting from staging folder (.fileUp-trash), use PERMANENT delete directly
	// Files in staging folder are already "trashed" - don't try to stage them again or move to Recycle Bin
	// This avoids path length issues (multiple UUID suffixes) and infinite staging loops
	const isFromStagingFolder = paths.some(
		(p) => p.toLowerCase().includes('.fileup-trash') || p.toLowerCase().includes('.filesup-tmp')
	);
	if (isFromStagingFolder) {
		console.log(
			'[DeleteRouter] ⚠️ Deleting from staging folder - using PERMANENT delete (already in trash)'
		);
		// Permanently delete files that are already in staging folder
		await invoke('delete_permanent', {
			paths,
			jobId
		});
		return { jobId, usesStagingSystem: false };
	}

	if (!shouldUseStaging) {
		// OLD PATH: Use existing delete_to_trash (has undo/redo)
		console.log('[DeleteRouter] ➡️ Using OLD path: delete_to_trash');
		await invoke('delete_to_trash', {
			paths,
			jobId
		});
		return { jobId, usesStagingSystem: false };
	} else if (!options?.forceDelete && paths.length <= 10) {
		// 🔥 FIX: For small trash deletes, use OLD path to preserve undo/redo
		// Staging system breaks undo because Recycle Bin sees staged path, not original
		console.log('[DeleteRouter] ➡️ Using OLD path for small trash delete (preserves undo)');
		await invoke('delete_to_trash', {
			paths,
			jobId
		});
		return { jobId, usesStagingSystem: false };
	} else {
		// NEW PATH: Use staging (.filesUp-tmp/del) for large operations or when enabled
		console.log('[DeleteRouter] ➡️ Using NEW path: transfer_delete_smart (smart staging)');
		// Store isPermanently flag in metadata for cleanup phase to decide:
		// - isPermanently=true → permanent delete from disk
		// - isPermanently=false → move to Windows Trash
		const trashRoot = await getTrashRoot(paths[0]);
		const isPermanently = options?.forceDelete ?? false;

		for (const path of paths) {
			await invoke('transfer_delete_smart', {
				target: path,
				trashRoot,
				isPermanently // Store in metadata for cleanup phase
			});
		}
		return { jobId, usesStagingSystem: true };
	}
}

// 🔍 SEARCH: "cancel delete" - cancels ongoing delete operation
export async function cancelDelete(jobId: string, usesStagingSystem: boolean): Promise<void> {
	if (usesStagingSystem) {
		// Use transfer system's cancel
		await invoke('transfer_cancel', { jobId });
	} else {
		// Use old cancel mechanism
		await invoke('cancel_file_operation', { opId: jobId });
	}
}

// 🔍 SEARCH: "trash root resolution" - finds writable .filesUp-tmp location
async function getTrashRoot(targetPath: string): Promise<string> {
	// Try volume root first (e.g., C:\.filesUp-tmp)
	const driveLetter = targetPath.substring(0, 3); // "C:\\"
	const volumeTrash = `${driveLetter}.filesUp-tmp`;

	// For now, return volume trash
	// TODO: Test writability and fallback to ancestor
	return volumeTrash;
}
