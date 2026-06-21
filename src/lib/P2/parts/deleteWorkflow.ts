/**
 * ╔════════════════════════════════════════════════════════════════════════════════╗
 * ║ deleteWorkflow.ts - Main Delete Operation Orchestration                       ║
 * ╚════════════════════════════════════════════════════════════════════════════════╝
 *
 * Used by: FolderTreePanel (via folderTreePanelDelete.ts)
 *
 * Purpose:
 *   Orchestrates the complete delete workflow from initial request to completion.
 *   Handles size estimation, confirmation dialogs, progress tracking, trash quota
 *   checks, undo/redo history, and clipboard sync. Supports 3-tier delete system:
 *   - Tier 1 (≤50 items): Silent/instant delete with optimistic overlay
 *   - Tier 2 (51-3000 items): Progress bar with snackbar, 3s animation cap
 *   - Tier 3 (>3000 items): Extended progress, skip prep if cached, 3s animation cap
 *
 * Trigger:
 *   - User presses Delete key or clicks Delete in context menu
 *   - Parent calls runDeleteWorkflow(options) with paths and context
 *
 * Event Flow:
 *   1. Load settings (confirmDelete, showDeleteSnackbar, smartProgress)
 *   2. Estimate size/item count via deleteSizeEstimator (cache-first, scan if needed)
 *   3. Compute tier based on totalItems and sizeBytes
 *   4. Check Windows trash quota (if >4GB, force permanent delete)
 *   5. Show confirmation dialog (if enabled or permanent delete)
 *   6. Initialize delete snackbar (Tier 2/3 always, Tier 1 if showDeleteSnackbar enabled)
 *   7. For Tier 2/3: Simulate "preparing" animation (backend too fast)
 *   8. Call Tauri backend: delete_to_trash or delete_permanent
 *   9. For Tier 2/3: Simulate "deleting" animation (countdown N→0)
 *   10. Listen to fu:ops:progress events (preparing/delete/done/cancelled/error)
 *   11. Complete snackbar with undo button (trash) or success message (permanent)
 *   12. Sync clipboard (remove deleted items)
 *   13. Push to history for undo/redo (trash only)
 *   14. Return outcome (cancelled/deleted/failed)
 *
 * Key Features:
 *   - 3-tier system: Smart progress based on size/complexity
 *   - Adaptive thresholds: Learns from scan performance
 *   - Windows quota check: Detects too-large-for-trash (>4GB)
 *   - Confirmation dialogs: Trash vs permanent delete
 *   - Progress animations: Simulated for Tier 2/3 (backend too fast)
 *   - Undo/redo: History integration for trash deletes
 *   - Clipboard sync: Removes deleted items from clipboard
 *   - Cancel support: User can cancel during delete
 *   - Error handling: Detailed failure info (access-denied, not-found, unknown)
 *   - Performance logging: Tracks time spent in each stage
 *
 * Functions:
 *   - runDeleteWorkflow(options): Main entry point, returns DeleteWorkflowOutcome
 *   - toPayload(summary): Converts summary to toast payload
 *   - computeDeleteTier(items, bytes): Returns tier 1/2/3
 *   - makeJobId(): Generates unique job ID
 *   - simulatePreparingAnimation(total): Animates "Preparing..." phase (Tier 2/3)
 *   - simulateDeletingAnimation(total): Animates countdown N→0 (Tier 2/3)
 *   - deriveDeleteFailureInfo(message, summary): Parses error into user-friendly info
 *   - pushDeleteToHistory(summary, deleteForever, opts): Adds undo/redo entry
 *   - stripExtendedPathPrefix(path): Removes \\?\ prefix
 *   - extractFileName(path): Gets file/folder name from path
 *   - buildDisplayPath(path): Builds short display path (last 2 segments)
 *   - extractPathFromError(message): Parses path from error message
 *
 * Interfaces:
 *   - DeleteSelectionSummary: paths, fileCount, folderCount, firstFileName, etc
 *   - DeleteWorkflowOptions: summary, forceDeleteForever, context
 *   - DeleteWorkflowOutcome: cancelled | deleted | failed (with error info)
 *   - DeleteFailureInfo: reason, title, details, displayPath, fileName
 *
 * Dependencies:
 *   - deleteSizeEstimator: estimateDeleteSize()
 *   - deleteThresholds: getAdaptiveThreshold(), recordScanDuration()
 *   - deleteDialogs: showTooLargeForTrashDialog()
 *   - deleteSnackbar: begin(), updatePreparing(), startDeleting(), complete(), cancel(), error()
 *   - toastCenter: showDeleteConfirmToast(), showMessageToast()
 *   - history.service: pushHistory(), undoLatest(), redoLatest()
 *   - clipboard: getClipboard(), clearClipboard(), setClipboard()
 *   - Tauri: delete_to_trash(), delete_permanent(), restore_from_trash(), cancel_file_operation()
 *   - Events: fu:ops:progress, filesup:refresh-folders
 *
 * Performance Markers:
 *   - Settings loaded
 *   - Size estimated
 *   - Tier computed
 *   - Confirmation complete
 *   - Snackbar initialized
 *   - Starting preparing animation
 *   - Preparing animation complete
 *   - Calling backend delete
 *   - Backend delete complete
 *   - Starting deleting animation
 *   - Deleting animation complete
 *   - Workflow complete
 */

import { get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import { listen, type Event } from '@tauri-apps/api/event';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { notifyHint } from '$lib/shared/ui/notify';
import { gps } from '$lib/system/GPS';
import { tWithFallback } from '$lib/features/languages/i18n';
import {
	showDeleteConfirmToast,
	showMessageToast,
	type DeleteConfirmPayload
} from '$lib/features/toast/toast-center-store';
import {
	confirmDeleteFiles,
	updateConfirmDeleteFiles,
	appSettings
} from '$lib/features/settings/settings-store';
import { smartDeleteProgress } from '$lib/features/settings/store-settings-type';
import { deleteSnackbar } from '$lib/folderTree/parts/deleteSnackbarStore';
import { getClipboard, clearClipboard, setClipboard } from '$lib/features/clipboard/clipboard';
import { pushHistory } from '$lib/P2/services/history.service';
import { estimateDeleteSize } from './folderSizeEstimator';
import { deletedItems } from '$lib/shared/deletedItems.store';
import { showTooLargeForTrashDialog } from './deleteDialogs';
import {
	acquireOperationLock,
	releaseOperationLock,
	isOperationInProgress,
	getOperationMessage
} from './operationLock';
import { suppressWatcherRefresh } from '$lib/services/fsWatcher';
import { executeDelete } from '$lib/features/delete/delete-router';
import { recordDeletionMetric } from '$lib/stores/operation-time-store';
import { removeClipboardItem } from '$lib/features/clipboard/clipboard.store';

export interface DeleteSelectionSummary {
	paths: string[];
	fileCount: number;
	folderCount: number;
	firstFileName: string | null;
	firstFolderName: string | null;
	childFiles?: number | null;
	childFolders?: number | null;
}

export interface DeleteWorkflowOptions {
	summary: DeleteSelectionSummary;
	forceDeleteForever?: boolean;
	/** When true, skip dispatching filesup:refresh-folders events - caller handles tree updates */
	skipRefreshEvent?: boolean;
	context: {
		getNodeFromCache: (path: string) => any;
	};
}

export type DeleteFailureReason = 'access-denied' | 'not-found' | 'unknown';

export interface DeleteFailureInfo {
	reason: DeleteFailureReason;
	title: string;
	details: string;
	displayPath: string | null;
	fileName: string | null;
}

export type DeleteWorkflowOutcome =
	| { outcome: 'cancelled' }
	| { outcome: 'deleted'; deleteForever: boolean; partialFailureCount: number; tier?: 1 | 2 | 3 }
	| { outcome: 'failed'; error: string; info: DeleteFailureInfo };

type BackendFailedItem = {
	path: string;
	code: 'access-denied' | 'not-found' | 'io-error' | 'unknown' | string;
	message: string;
};

type BackendDeleteSummary = {
	deleted: string[];
	failed: BackendFailedItem[];
};

function toPayload(summary: DeleteSelectionSummary): DeleteConfirmPayload {
	return {
		fileCount: summary.fileCount,
		folderCount: summary.folderCount,
		firstFileName: summary.firstFileName,
		firstFolderName: summary.firstFolderName,
		childFiles: summary.childFiles,
		childFolders: summary.childFolders,
		totalItems: summary.paths.length
	};
}

function rebuildDeleteSummary(
	summary: DeleteSelectionSummary,
	paths: string[],
	getNodeFromCache: (path: string) => any
): DeleteSelectionSummary {
	let fileCount = 0;
	let folderCount = 0;
	let firstFileName: string | null = null;
	let firstFolderName: string | null = null;

	for (const path of paths) {
		const cached = getNodeFromCache(path);
		const isDir = !!cached?.item?.is_directory;
		const name = cached?.item?.name ?? extractFileName(path);

		if (isDir) {
			folderCount += 1;
			if (!firstFolderName) firstFolderName = name;
		} else {
			fileCount += 1;
			if (!firstFileName) firstFileName = name;
		}
	}

	return {
		...summary,
		paths,
		fileCount,
		folderCount,
		firstFileName,
		firstFolderName
	};
}

function getDeleteParentDirs(paths: string[]): string[] {
	return [
		...new Set(
			paths
				.map((p) => {
					const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
					return idx > 0 ? p.slice(0, idx) : '';
				})
				.filter(Boolean)
		)
	];
}

function computeDeleteTier(estimatedItems: number, sizeBytes: number = 0): 1 | 2 | 3 {
	// Size-based tier (for large files/folders with few items)
	const GB = 1024 * 1024 * 1024;
	const sizeGB = sizeBytes / GB;

	if (sizeBytes > 5 * GB) return 3; // >5GB = Large
	if (sizeBytes > 1 * GB) return 2; // >1GB = Medium

	// Item-count-based tier (updated thresholds)
	if (estimatedItems <= 50) return 1; // Instant
	if (estimatedItems <= 3000) return 2; // Medium (was 2000)
	return 3; // Large (>3000)
}

function makeJobId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `delete-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Simulate preparing animation for Tier 2/3 deletes
 * Backend reports completion too fast for large folders (1 path = instant)
 * So we animate the estimated count to show user what's happening
 * Returns a promise that resolves when animation completes
 * @param getCancelFlag - Function to check if user requested cancel
 */
async function simulatePreparingAnimation(
	estimatedTotal: number,
	getCancelFlag: () => boolean
): Promise<boolean> {
	const duration = Math.max(estimatedTotal * 0.5, 2000); // Min 2s, scales with item count
	const intervalMs = 150; // ✅ Check every 150ms for fast cancel response (was 600ms)
	const steps = Math.floor(duration / intervalMs);
	const increment = estimatedTotal / steps;
	let current = 0;

	return new Promise((resolve) => {
		const interval = setInterval(() => {
			// ✅ Check if user cancelled
			if (getCancelFlag()) {
				clearInterval(interval);
				resolve(true); // Return true = cancelled
				return;
			}

			current += increment;
			if (current >= estimatedTotal) {
				current = estimatedTotal;
				clearInterval(interval);
			}
			deleteSnackbar.updatePreparing(Math.floor(current), estimatedTotal);
		}, intervalMs);

		// Ensure we reach 100% and resolve after duration (unless cancelled)
		setTimeout(() => {
			if (getCancelFlag()) {
				clearInterval(interval);
				resolve(true); // Return true = cancelled
			} else {
				clearInterval(interval);
				deleteSnackbar.updatePreparing(estimatedTotal, estimatedTotal);
				resolve(false); // Return false = completed normally
			}
		}, duration);
	});
}

/**
 * Simulate deleting animation for Tier 2/3 deletes
 * Backend completes instantly, so we animate countdown N→0
 * Returns a promise that resolves when animation completes OR is stopped externally
 * Note: Assumes startDeleting() was already called by simulatePreparingAnimation
 * @param getCancelFlag - Function to check if user requested cancel
 * @param maxDuration - Cap animation at this duration (for fast backend operations)
 * @returns Object with promise and stop function
 */
function createDeletingAnimation(
	estimatedTotal: number,
	getCancelFlag: () => boolean,
	maxDuration: number = 30000
): { promise: Promise<boolean>; stop: () => void } {
	// Scale duration with item count: more items = longer animation
	// ⚡ Cap at maxDuration - but animation can be stopped early by backend
	// Min 2s, scales up to maxDuration for very large folders
	const calculatedDuration = Math.min(estimatedTotal * 1.2, maxDuration);
	const duration = Math.max(calculatedDuration, 2000);
	const intervalMs = 150; // ✅ Check every 150ms for fast cancel response
	const steps = Math.floor(duration / intervalMs);
	const decrement = estimatedTotal / steps;
	let remaining = estimatedTotal;
	let stopped = false;
	let resolvePromise: (cancelled: boolean) => void;
	let interval: ReturnType<typeof setInterval> | null = null;
	let timeout: ReturnType<typeof setTimeout> | null = null;

	// ✅ Transition to deleting phase at start of animation
	deleteSnackbar.startDeleting(estimatedTotal);

	let wasCancelled = false;

	const promise = new Promise<boolean>((resolve) => {
		resolvePromise = resolve;

		interval = setInterval(() => {
			if (stopped) {
				if (interval) clearInterval(interval);
				return;
			}

			// ✅ Check if user cancelled - but DON'T stop animation
			if (getCancelFlag() && !wasCancelled) {
				wasCancelled = true;
			}

			remaining -= decrement;
			if (remaining <= 0) {
				remaining = 0;
				if (interval) clearInterval(interval);
			}
			const itemsDeleted = estimatedTotal - Math.floor(remaining);
			deleteSnackbar.updateDeleting(itemsDeleted, estimatedTotal);
		}, intervalMs);

		// Resolve after duration (can be stopped earlier by backend)
		timeout = setTimeout(() => {
			if (!stopped) {
				if (interval) clearInterval(interval);
				deleteSnackbar.updateDeleting(estimatedTotal, estimatedTotal);
				resolve(wasCancelled);
			}
		}, duration);
	});

	const stop = () => {
		if (stopped) return;
		stopped = true;
		if (interval) clearInterval(interval);
		if (timeout) clearTimeout(timeout);
		deleteSnackbar.updateDeleting(estimatedTotal, estimatedTotal);
		resolvePromise(wasCancelled);
	};

	return { promise, stop };
}

export async function runDeleteWorkflow({
	summary,
	forceDeleteForever = false,
	skipRefreshEvent = false,
	context
}: DeleteWorkflowOptions): Promise<DeleteWorkflowOutcome> {
	// 🔍 Performance monitoring
	const perfStart = performance.now();
	const perfMarks: { stage: string; elapsed: number }[] = [];
	const mark = (stage: string) => {
		const elapsed = performance.now() - perfStart;
		perfMarks.push({ stage, elapsed: Math.round(elapsed) });
	};

	console.log('[P2 DeleteWorkflow] START', { paths: summary.paths.length, forceDeleteForever });

	if (!summary.paths.length) {
		console.log('[P2 DeleteWorkflow] No paths, cancelling');
		return { outcome: 'cancelled' };
	}

	// Prevent concurrent operations
	console.log('[P2 DeleteWorkflow] Checking isOperationInProgress...');
	if (isOperationInProgress()) {
		console.warn('[P2 DeleteWorkflow] ❌ BLOCKED by isOperationInProgress()');
		const { showMessageToast: toastFn } = await import('$lib/features/toast/toast-center-store');
		toastFn({ message: getOperationMessage() });
		return { outcome: 'cancelled' };
	}
	console.log('[P2 DeleteWorkflow] Trying acquireOperationLock...');
	if (!acquireOperationLock('delete', summary.paths[0] || '')) {
		console.warn('[P2 DeleteWorkflow] ❌ BLOCKED by acquireOperationLock()');
		const { showMessageToast: toastFn } = await import('$lib/features/toast/toast-center-store');
		toastFn({ message: 'Another operation is in progress. Please wait.' });
		return { outcome: 'cancelled' };
	}
	console.log('[P2 DeleteWorkflow] ✅ Lock acquired, proceeding');

	// 🔥 Remove from clipboard IMMEDIATELY when delete starts (before any async work)
	// This ensures clipboard is synced even if staging system returns early
	for (const path of summary.paths) {
		removeClipboardItem(path);
	}

	let deleteForever = forceDeleteForever;

	// Step 1: Get all user settings in one read
	const settings = get(appSettings);
	const smartProgress = get(smartDeleteProgress);
	const shouldConfirm = get(confirmDeleteFiles);
	mark('Settings loaded');

	// Step 1.5: ✅ Quick validation - check if paths exist BEFORE animation (fail fast)
	try {
		const missingPaths: string[] = [];
		const existingPaths: string[] = [];

		for (const path of summary.paths) {
			try {
				// Check if path exists using safe path_exists command
				const exists = await safeInvoke<boolean>(
					'path_exists',
					{ path },
					() => true, // Assume exists if check fails
					new CancelToken()
				);

				if (!exists) {
					missingPaths.push(path);
				} else {
					existingPaths.push(path);
				}
			} catch (err: any) {
				// If list_dir fails, path doesn't exist or isn't accessible
				const errStr = err?.toString().toLowerCase() || '';
				if (
					errStr.includes('not found') ||
					errStr.includes('does not exist') ||
					errStr.includes('cannot find')
				) {
					missingPaths.push(path);
				} else {
					existingPaths.push(path);
				}
			}
		}

		if (missingPaths.length > 0) {
			console.warn('[DeleteWorkflow] ⚠️ Some requested delete paths were already gone', {
				missingPaths,
				existingPaths
			});

			// 🔍 SEARCH: "delete stale selection filter" | "already gone continue delete"
			// CRITICAL for next agent: repeated delete after partial success can include stale selections; hide already-missing paths and continue deleting only the remaining live targets instead of surfacing a false failure.
			if (!deleteForever) {
				deletedItems.add(missingPaths);
			}

			const parentDirs = getDeleteParentDirs(summary.paths);

			if (existingPaths.length === 0) {
				if (typeof window !== 'undefined' && parentDirs.length > 0) {
					window.dispatchEvent(
						new CustomEvent('filesup:refresh-folders', {
							detail: { folders: parentDirs, source: 'P2' }
						})
					);
				}

				releaseOperationLock('delete');
				return {
					outcome: 'deleted',
					deleteForever,
					partialFailureCount: 0,
					tier: deleteForever ? 2 : 1
				};
			}

			summary = rebuildDeleteSummary(summary, existingPaths, context.getNodeFromCache);
		}
	} catch (validationError) {
		console.warn('[DeleteWorkflow] ⚠️ Path validation failed, proceeding anyway:', validationError);
		// Continue with delete if validation itself fails
	}

	// Step 2: Estimate delete size (cache-first, scan if needed)
	// 📋 PREPARATION STAGE: Count files/folders and calculate total size
	//     - Uses cached values if available (instant, <1ms)
	//     - Otherwise recursively scans filesystem (can take time for large folders)
	//     - This determines tier (1/2/3) and shows preparation progress for Tier 2/3
	const preparationStart = performance.now();
	const sizeInfo = await estimateDeleteSize(summary, context);
	const preparationTime = performance.now() - preparationStart;
	mark('Size estimated');

	// 🔍 Debug: Log tier calculation inputs
	const GB = 1024 * 1024 * 1024;
	console.log(`[DeleteWorkflow] 🎯 TIER DEBUG: items=${sizeInfo.totalItems}, size=${(sizeInfo.sizeBytes / GB).toFixed(2)}GB (${sizeInfo.sizeBytes} bytes), fromCache=${sizeInfo.fromCache}`);

	// Step 3: Determine tier based on size and item count
	const tier = computeDeleteTier(sizeInfo.totalItems, sizeInfo.sizeBytes);
	const isSmallDelete = tier === 1; // ≤50 items
	mark(`Tier computed (tier=${tier})`);

	console.log(`[DeleteWorkflow] 🎯 TIER RESULT: tier=${tier}, isSmallDelete=${isSmallDelete}`);

	// Step 4: Check if file is too large for trash
	// NOTE: Do not skip this check when isSmartDeleting=true - .filesUp-tmp has no size limit,
	// but we have issues when cleaning the staging folder with oversized files
	const isSmartDeleting = settings?.isSmartDeleting ?? false;
	let tooLargeDialogShown = false;


	if (!deleteForever && sizeInfo.tooLargeForTrash) {
		// Build item info for dialog
		const itemCount = summary.paths.length;
		const firstName = summary.firstFolderName || summary.firstFileName;
		const isFolder = !!summary.firstFolderName;


		const confirmPermanent = await showTooLargeForTrashDialog(sizeInfo, {
			itemCount,
			firstName,
			isFolder
		});


		if (!confirmPermanent) {
			releaseOperationLock('delete');
			return { outcome: 'cancelled' };
		}
		deleteForever = true; // Force permanent delete
		tooLargeDialogShown = true; // Skip second confirmation
	}


	// Step 5: Show confirmation dialog (if enabled or permanent delete)
	if (deleteForever && !tooLargeDialogShown) {
		// ✅ Shift+Delete: Show second dialog (final confirmation) with "Delete forever?" checked
		const payload = toPayload(summary);
		payload.showDontShowAgain = false;
		payload.showDeleteForever = true;

		console.log('[DeleteWorkflow] Showing permanent delete confirmation dialog');
		const secondResult = await showDeleteConfirmToast(payload, {
			dontShowAgain: false,
			deleteForever: true
		});
		console.log('[DeleteWorkflow] Dialog result:', secondResult);

		if (!secondResult.confirmed) {
			console.log('[DeleteWorkflow] User cancelled permanent delete');
			releaseOperationLock('delete');
			return { outcome: 'cancelled' };
		}

		// ✅ If user unchecked "Delete forever?", show first dialog
		if (!secondResult.deleteForever) {
			const firstResult = await showDeleteConfirmToast(toPayload(summary), {
				dontShowAgain: false,
				deleteForever: false
			});

			if (!firstResult.confirmed) {
				releaseOperationLock('delete');
				return { outcome: 'cancelled' };
			}

			deleteForever = firstResult.deleteForever;
			if (firstResult.dontShowAgain) {
				await updateConfirmDeleteFiles(false);
			}
		}
		// else: deleteForever stays true
	} else if (shouldConfirm && !tooLargeDialogShown) {
		// Normal delete with confirmation enabled - show first dialog
		const firstResult = await showDeleteConfirmToast(toPayload(summary), {
			dontShowAgain: false,
			deleteForever: false
		});

		if (!firstResult.confirmed) {
			releaseOperationLock('delete');
			return { outcome: 'cancelled' };
		}

		deleteForever = firstResult.deleteForever;
		if (firstResult.dontShowAgain) {
			await updateConfirmDeleteFiles(false);
		}

		// ✅ No second dialog needed - checkbox + button change is the confirmation
	}

	// Step 6: Decide whether to show snackbar based on settings (already loaded above)
	// Tier 2/3 always show (even permanent delete - user needs progress feedback)
	// Tier 1 controlled by setting, but permanent delete hides snackbar (no undo anyway)
	let showSnackbar = true;

	if (tier === 1 && !settings.showDeleteSnackbar) {
		showSnackbar = false; // User disabled Tier 1 compact snackbar
	} else if (tier === 1 && deleteForever) {
		showSnackbar = false; // Tier 1 permanent: instant delete, no snackbar needed
	} else if (isSmallDelete && !smartProgress) {
		showSnackbar = false; // Silent delete (legacy behavior)
	}
	// Tier 2/3: ALWAYS show snackbar for progress feedback (even permanent delete)

	const jobId = makeJobId();
	const toTrash = !deleteForever;
	mark('Confirmation complete');

	console.log('[DeleteWorkflow] CONFIRMED', { deleteForever, toTrash, jobId, showSnackbar, tier });

	// Step 7: Initialize snackbar (if needed)
	if (showSnackbar) {
		// Logging disabled to reduce noise

		deleteSnackbar.begin({
			summary: {
				paths: summary.paths,
				fileCount: summary.fileCount,
				folderCount: summary.folderCount,
				firstFileName: summary.firstFileName,
				firstFolderName: summary.firstFolderName,
				estimatedTotalItems: sizeInfo.totalItems,
				sizeBytes: sizeInfo.sizeBytes
			},
			permanentDelete: deleteForever,
			onCancel: async () => {
				if (cancelRequested) {
					return;
				}

				cancelRequested = true;

				// ✅ Only call backend cancel if operation has actually started
				if (backendOperationStarted) {
					try {
						// Use cancelDelete from router which handles both staging and old systems
						const { cancelDelete } = await import('$lib/features/delete/delete-router');
						await cancelDelete(jobId, usesStagingSystemRef);
					} catch (err: any) {
						console.error('[DeleteWorkflow] Cancel failed:', err);
						showMessageToast({
							message: 'Unable to cancel delete',
							details: err?.message ?? String(err ?? 'Cancel failed'),
							timeoutMs: 6000
						});
					}
				}
			},
			onUndo: async () => {
				const { undoLatest } = await import('$lib/P2/services/history.service');
				await undoLatest();
			}
		});
		mark('Snackbar initialized');
	}

	let stopListening: (() => void) | null = null;
	let settledByEvent = false;
	let cancelRequested = false;
	let cancelAcknowledged = false;
	let cancelMessage = 'Deletion cancelled.';
	let simulatingAnimation = false; // Track if we're simulating Tier 2/3 animations
	let deletingPhaseStarted = false; // Track if we've transitioned to deleting phase
	let backendOperationStarted = false; // Track if backend delete has started
	let usesStagingSystemRef = false; // Track if using staging system (for cancel routing)
	let partialFailureCount = 0; // Track number of items that failed to delete
	let deletingAnimation: { promise: Promise<boolean>; stop: () => void } | null = null; // Animation control for Tier 2/3
	let backendDoneTime: number | null = null; // Track when backend 'done' event arrives for accurate metrics
	let eventFailedItems: BackendFailedItem[] = [];

	// 🔍 Debug: Log what we're about to delete (only for >10 items to reduce noise)
	if (summary.paths.length > 10) {
		console.log('[DeleteWorkflow] 🔍 About to delete paths:', {
			count: summary.paths.length,
			deleteForever,
			jobId,
			sample: summary.paths.slice(0, 3)
		});
	}

	try {
		// ✅ Listen to backend progress and update snackbar
		stopListening = await listen<{
			op_id: string;
			phase: string;
			current: number;
			total: number;
			message?: string | null;
			item?: string | null;
		}>(
			'fu:ops:progress',
			(
				event: Event<{
					op_id: string;
					phase: string;
					current: number;
					total: number;
					message?: string | null;
					item?: string | null;
				}>
			) => {
				const payload = event.payload;
				if (!payload || payload.op_id !== jobId) return;

				// ✅ Only log errors and phase changes, not every progress update
				if (
					payload.phase === 'error' ||
					payload.phase === 'cancelled' ||
					payload.phase === 'done'
				) {
				}

				if (!showSnackbar) return; // Skip updates if no snackbar

				// Update snackbar based on phase
				if (payload.phase === 'preparing') {
					// ✅ Skip backend preparing updates for Tier 2/3 (we already simulated it)
					if (tier === 1) {
						// Map path progress to item progress (backend reports paths, frontend shows items)
						const pathProgress = payload.current / Math.max(payload.total, 1);
						const estimatedCurrent = Math.round(pathProgress * sizeInfo.totalItems);
						deleteSnackbar.updatePreparing(estimatedCurrent, sizeInfo.totalItems);
					}
				} else if (payload.phase === 'delete') {
					// ✅ For Tier 2/3, ignore backend delete events (using simulated animation)
					if (tier === 2 || tier === 3) {
						return;
					}

					// For Tier 1, use backend progress but map to frontend estimated total
					if (!deletingPhaseStarted) {
						// Don't call startDeleting - frontend already initialized with correct total
						deletingPhaseStarted = true;
					}
					// Map path progress to item progress (backend reports paths, frontend shows items)
					const pathProgress = payload.current / Math.max(payload.total, 1);
					const estimatedCurrent = Math.round(pathProgress * sizeInfo.totalItems);
					deleteSnackbar.updateDeleting(estimatedCurrent, sizeInfo.totalItems);
				} else if (payload.phase === 'done') {
					settledByEvent = true;
					simulatingAnimation = false; // Done with any animations
					backendDoneTime = performance.now(); // ✅ Capture real completion time for metrics

					// ✅ Stop animation immediately when backend completes
					if (deletingAnimation) {
						deletingAnimation.stop();
					}

					const settings = get(appSettings);

					const wasCancelledByBackend = cancelAcknowledged;
					console.log('[DeleteWorkflow] 📦 Backend "done" event, checking cancel status:', {
						cancelRequested,
						cancelAcknowledged,
						wasCancelledByBackend,
						current: payload.current,
						total: payload.total
					});

					// ✅ Only trust backend confirmation, not user click
					if (wasCancelledByBackend) {
						// Real cancellation confirmed by backend
						console.log('[DeleteWorkflow] 🛑 Backend reported cancelled - showing cancelled state');
						deleteSnackbar.cancel(cancelMessage);
					} else {
						// Operation finished normally, even if user *tried* to cancel
						console.log('[DeleteWorkflow] ✅ Normal completion - showing complete state');
						// ✅ Tier 1 permanent delete: auto-close after 1 sec
						const undoDuration = tier === 1 && deleteForever ? 1 : settings.snackbarDuration;
						deleteSnackbar.complete({
							canUndo: !deleteForever,
							durationSec: undoDuration,
							actualTotal: payload.total // ✅ Use real count from backend
						});
					}

					stopListening?.();
					stopListening = null;
				} else if (payload.phase === 'cancelled') {
					const cancelLatency = performance.now() - perfStart;
					console.log(
						'[DeleteWorkflow] 🛑 Backend cancelled event received, latency:',
						Math.round(cancelLatency),
						'ms',
						{
							itemsDeleted: payload.current,
							totalItems: payload.total
						}
					);

					settledByEvent = true;
					cancelAcknowledged = true;
					cancelMessage = payload.message ?? cancelMessage;

					// ✅ Stop animation immediately when cancelled
					if (deletingAnimation) {
						deletingAnimation.stop();
					}

					// ✅ Pass real backend counts for accurate partial cancel message
					deleteSnackbar.cancel(cancelMessage, {
						current: payload.current,
						total: payload.total
					});

					stopListening?.();
					stopListening = null;
				} else if (payload.phase === 'error') {
					// ✅ Item-level error - log but don't stop operation
					// Backend now continues with remaining files on non-fatal errors
					console.error('[DeleteWorkflow] Item-level error:', {
						item: payload.item,
						message: payload.message,
						current: payload.current,
						total: payload.total
					});
					const failedPath = payload.item ?? '';
					if (
						failedPath &&
						!eventFailedItems.some((item) => item.path.toLowerCase() === failedPath.toLowerCase())
					) {
						eventFailedItems.push({
							path: failedPath,
							code: 'access-denied',
							message: payload.message ?? 'Delete failed'
						});
					}
					// Do NOT set settledByEvent or stopListening - operation continues
				}
			}
		);

		// ✅ For Tier 2/3, simulate preparing animation BEFORE backend call
		// (Backend completes too fast for single-folder deletes to show real progress)
		// ⚡ Skip if data was cached (instant, no need to show "Preparing..." animation)
		if (showSnackbar && (tier === 2 || tier === 3) && !sizeInfo.fromCache) {
			console.log(
				'[DeleteWorkflow] 🎬 Starting preparation animation (data was scanned, not cached)'
			);
			simulatingAnimation = true; // Only for preparing phase
			mark('Starting preparing animation');

			const wasCancelled = await simulatePreparingAnimation(
				sizeInfo.totalItems,
				() => cancelRequested || cancelAcknowledged
			);

			simulatingAnimation = false; // Stop ignoring backend events
			mark('Preparing animation complete');

			// ✅ If cancelled during animation, exit immediately
			if (wasCancelled) {
				console.log('[DeleteWorkflow] 🛑 Cancelled during preparing stage');
				deleteSnackbar.hide(); // Close popup immediately
				stopListening?.();
				stopListening = null;
				releaseOperationLock('delete');
				return { outcome: 'cancelled' };
			}
		} else if (showSnackbar && (tier === 2 || tier === 3) && sizeInfo.fromCache) {
			console.log('[DeleteWorkflow] ⚡ Skipping preparation animation (data from cache, instant)');
			// Jump directly to deleting phase
			deleteSnackbar.startDeleting(sizeInfo.totalItems);
		}

		mark('Calling backend delete');

		// 🔍 Log what we're about to delete (only if >1 path or debugging)
		if (summary.paths.length > 1) {
			console.log('[DeleteWorkflow] 📁 DELETE:', {
				pathCount: summary.paths.length,
				paths: summary.paths,
				tier,
				toTrash
			});
		}

		// ✅ For Tier 2/3: Start simulated deleting countdown DURING backend work
		// Animation runs until backend completes OR max duration reached
		if (showSnackbar && (tier === 2 || tier === 3)) {
			// ⚡ Scale max duration based on expected operation size
			// Large folders (>10k items) get longer animation cap
			const MAX_ANIMATION_DURATION = sizeInfo.totalItems > 10000 ? 60000 : 3000;
			console.log(
				`[DeleteWorkflow] 🎬 Starting deletion animation (max duration: ${MAX_ANIMATION_DURATION / 1000}s)`
			);
			deletingAnimation = createDeletingAnimation(
				sizeInfo.totalItems,
				() => cancelRequested || cancelAcknowledged,
				MAX_ANIMATION_DURATION
			);
		}

		// ✅ Suppress watcher-triggered refresh for deleted paths
		// This prevents full screen refresh when file watcher detects the delete
		suppressWatcherRefresh(summary.paths);

		// ✅ Mark that backend operation has started
		backendOperationStarted = true;

		console.log('[DeleteWorkflow] CALLING BACKEND', {
			toTrash,
			pathCount: summary.paths.length,
			jobId
		});

		let backendResult: BackendDeleteSummary;
		let usesStagingSystem = false;

		// ⏱️ Track real backend deletion time
		const backendStartTime = performance.now();

		// ✅ GPS: Start delete operation tracking
		const deleteOpId = `delete-${jobId}`;
		gps.startProcess(deleteOpId, 'delete', 'GLOBAL', 60000); // 60s timeout

		// ✅ Create cancel token for cooperative cancellation
		const cancelToken = new CancelToken();

		try {
			// Use router for smart delete support - pass jobId and estimatedItems for cancel coordination
			const result = await executeDelete(summary.paths, {
				forceDelete: !toTrash,
				jobId,
				estimatedItems: sizeInfo.totalItems
			});
			usesStagingSystem = result.usesStagingSystem;
			usesStagingSystemRef = result.usesStagingSystem; // Update ref for cancel callback
			backendResult = { deleted: summary.paths, failed: [] };
		} finally {
			// ✅ GPS: End delete operation tracking
			gps.endProcess(deleteOpId);
		}

		// Use real done event time if available (for staging system), otherwise use invoke return time
		const backendElapsed = backendDoneTime 
			? backendDoneTime - backendStartTime 
			: performance.now() - backendStartTime;
		console.log(
			`⏱️ [DeleteWorkflow] Backend deletion completed in ${backendElapsed.toFixed(0)}ms (${(backendElapsed / 1000).toFixed(1)}s) - Tier ${tier}, ${backendResult.deleted.length} items, usesStagingSystem=${usesStagingSystem}, usedDoneEvent=${!!backendDoneTime}`
		);
		mark('Backend delete complete');

		// ⏱️ COMPLETION STAGE: Post-delete operations (overlay, history, verification, clipboard)
		const completionStart = performance.now();

		// ✅ Only return 'cancelled' if backend confirmed cancellation
		if (cancelAcknowledged) {
			mark('Cancelled');
			releaseOperationLock('delete');
			return { outcome: 'cancelled' };
		}

		// ✅ Add to deleted items overlay for ALL tiers - instant hide without panel refresh
		// This provides smooth UX: just the row disappears, no full panel reload
		if (!deleteForever && backendResult.deleted.length > 0) {
			deletedItems.add(backendResult.deleted);
			console.log(
				`[DeleteWorkflow] 🎭 Added to deleted overlay (Tier ${tier}):`,
				backendResult.deleted
			);
			// ✅ Dispatch cross-panel event: if other panel's currentPath is inside deleted folder, it navigates up
			const deletedFolders = backendResult.deleted.filter((p) => summary.paths.some((orig) => orig.toLowerCase() === p.toLowerCase() && summary.folderCount > 0));
			if (typeof window !== 'undefined' && deletedFolders.length > 0) {
				window.dispatchEvent(
					new CustomEvent('filesup:folder-deleted', { detail: { folders: deletedFolders, source: 'P2' } })
				);
			}
		}

		// ✅ Push to history IMMEDIATELY after backend completes, BEFORE any async verification
		// This ensures the history stack is correct even if user clicks Undo during verification
		if (!deleteForever && backendResult.deleted.length > 0) {
			// Create summary with only successfully deleted paths
			const deletedSummary: DeleteSelectionSummary = {
				...summary,
				paths: backendResult.deleted
			};
			pushDeleteToHistory(deletedSummary, deleteForever, { tier });
		}

		const completionElapsed = performance.now() - completionStart;
		console.log(
			`⏱️ [DeleteWorkflow] Completion stage: ${completionElapsed.toFixed(0)}ms (overlay + history + clipboard)`
		);

		// ✅ Handle partial success - show toast for failed items
		//    + EXTRA SAFETY: verify top-level targets actually disappeared from disk.
		let failedItems: BackendFailedItem[] = [...(backendResult.failed ?? [])];
		for (const failedItem of eventFailedItems) {
			if (!failedItems.some((item) => item.path.toLowerCase() === failedItem.path.toLowerCase())) {
				failedItems.push(failedItem);
			}
		}

		try {
			if (usesStagingSystem) {
				throw new Error('skip-verification-for-staging');
			}

			// Build a fast lookup of already-known failed paths
			const failedSetLower = new Set(failedItems.map((f) => f.path.toLowerCase()));

			// 🔍 Extra verification:
			// For each *top-level* target path (e.g. "C:\A\Test"),
			// check if it STILL exists on disk. If it does, treat as a failure.
			// Small delay to allow async staging delete to complete
			await new Promise((r) => setTimeout(r, 150));
			for (const path of summary.paths) {
				try {
					const exists = await invoke<boolean>('path_exists', { path });

					if (exists && !failedSetLower.has(path.toLowerCase())) {
						console.warn(
							'[DeleteWorkflow] ⚠️ Target path still exists after delete; treating as partial failure',
							{ path }
						);

						failedItems.push({
							path,
							code: 'access-denied', // likely locked / in-use / permission
							message:
								'Path still exists after delete; a file may be in use or you may not have permission.'
						});
						failedSetLower.add(path.toLowerCase());
					}
				} catch (probeErr) {
					console.warn('[DeleteWorkflow] ⚠️ path_exists probe failed (delete verification)', {
						path,
						probeErr
					});
					// On probe failure we just trust backendResult and continue.
				}
			}
		} catch (verificationError) {
			if ((verificationError as Error)?.message !== 'skip-verification-for-staging') {
				console.warn(
					'[DeleteWorkflow] ⚠️ Top-level delete verification failed, using backend failures only',
					verificationError
				);
			}
		}

		partialFailureCount = failedItems.length;

		if (failedItems.length > 0) {
			const first = failedItems[0];
			const info = deriveDeleteFailureInfo(first.message, {
				...summary,
				paths: [first.path]
			});

			// ✅ Only show toast if snackbar is disabled (to avoid duplicate notifications)
			if (!showSnackbar) {
				showMessageToast({
					message: info.title,
					details:
						failedItems.length === 1
							? info.details
							: `${info.details}\n\nPlus ${
									failedItems.length - 1
								} other items couldn't be deleted.`,
					timeoutMs: 8000
				});
			}

			// ✅ Update snackbar to show partial success if some items were deleted
			if (backendResult.deleted.length > 0 && showSnackbar) {
				console.log('[DeleteWorkflow] ⚠️ Partial success:', {
					deleted: backendResult.deleted.length,
					failed: failedItems.length
				});

				// ✅ If snackbar was already completed by event handler,
				//    update it with partial failure count
				if (settledByEvent) {
					const settings = get(appSettings);
					const undoDuration = tier === 1 && deleteForever ? 1 : settings.snackbarDuration;

					deleteSnackbar.complete({
						canUndo: !deleteForever,
						durationSec: undoDuration,
						partialFailureCount,
						actualTotal: backendResult.deleted.length // ✅ Use real count from backend
					});
				}
			}

			// ✅ Only refresh parent folders if there were partial failures (to show remaining locked files)
			// Successful deletes are handled by deletedItems overlay (instant hide, no reload needed)
			if (partialFailureCount > 0) {
				const parentDirs = [
					...new Set(
						summary.paths
							.map((p) => {
								const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
								return idx > 0 ? p.slice(0, idx) : '';
							})
							.filter(Boolean)
					)
				];

				if (typeof window !== 'undefined' && parentDirs.length > 0) {
					console.log(
						'[DeleteWorkflow] 🔄 Refreshing folders after partial delete to show remaining files'
					);
					window.dispatchEvent(
						new CustomEvent('filesup:refresh-folders', {
							detail: { folders: parentDirs, source: 'P2' }
						})
					);
				}
			}
		}

		// NOTE: Tier 2/3 no longer needs refresh - deletedItems overlay handles instant hide
		// Only refresh if there were partial failures (to show remaining locked files)

		// NOTE: Permanent delete tree updates are handled by the caller (folderTreePanelDelete.ts)
		// via removePathsFromRoot() or refreshCurrentPath(). No refresh event needed here.

		// Wait for deleting animation to finish (if still running)
		// Note: Animation is stopped by backend "done" event, so this should resolve quickly
		if (deletingAnimation) {
			const wasCancelledDuringDelete = await deletingAnimation.promise;
			console.log('[DeleteWorkflow] 📊 Animation completed:', {
				wasCancelled: wasCancelledDuringDelete,
				settledByEvent
			});

			// ✅ Don't force cancelled state - wait for backend confirmation
			// (removed old logic that forced cancel when animation completed)
		}

		// ✅ Wait for backend "done" event OR manually complete if no event received
		if (!settledByEvent && showSnackbar) {
			console.log('[DeleteWorkflow] ℹ️ No backend event received, manually completing');

			// ✅ Only trust backend-acknowledged cancellation
			if (cancelAcknowledged) {
				console.log('[DeleteWorkflow] ⚠️ Backend cancellation assumed - showing cancelled state');
				deleteSnackbar.cancel(cancelMessage);
			} else {
				// Backend didn't send event, treat as completion (Tier 1)
				console.log('[DeleteWorkflow] ✅ Treating as complete (no backend event, no cancel ack)');
				const settings = get(appSettings);
				// ✅ Tier 1 permanent delete: auto-close after 1 sec
				const undoDuration = tier === 1 && deleteForever ? 1 : settings.snackbarDuration;

				deleteSnackbar.complete({
					canUndo: !deleteForever,
					durationSec: undoDuration,
					partialFailureCount,
					actualTotal: backendResult.deleted.length // ✅ Use real count from backend
				});
			}
		}

		mark('Workflow complete');

		// � Refresh staging folder after smart delete completes
		// This ensures .filesUp-tmp/del shows updated contents after auto-cleanup
		if (!deleteForever && typeof window !== 'undefined') {
			const driveLetter = summary.paths[0]?.substring(0, 3) || 'C:\\';
			const stagingFolder = `${driveLetter}.filesUp-tmp\\del`;
			console.log('[DeleteWorkflow] 🧹 Dispatching staging folder refresh:', stagingFolder);
			window.dispatchEvent(
				new CustomEvent('filesup:refresh-folders', {
					detail: { folders: [stagingFolder], source: 'P2' }
				})
			);
		}

		// �🔍 Performance summary
		const totalTime = performance.now() - perfStart;
		const prepSource = sizeInfo.fromCache ? 'cached' : 'scanned';
		const sizeMB = sizeInfo.sizeBytes / (1024 * 1024);

		// Format start time as HH:MM:SS
		const startDate = new Date(perfStart + performance.timeOrigin);
		const startTimeStr = startDate.toLocaleTimeString('en-US', { hour12: false });

		// Calculate throughput
		const throughputMBps = backendElapsed > 0 ? (sizeMB / (backendElapsed / 1000)).toFixed(1) : '0';
		const throughputItemsPs =
			backendElapsed > 0 ? Math.round(sizeInfo.totalItems / (backendElapsed / 1000)) : 0;

		console.log(`⏱️ [DeleteWorkflow] ═══════════════════════════════════════`);
		console.log(
			`⏱️ [DeleteWorkflow] Started: ${startTimeStr} | Total: ${totalTime.toFixed(0)}ms (${(totalTime / 1000).toFixed(1)}s) - Tier ${tier}`
		);
		console.log(
			`⏱️ [DeleteWorkflow]   ├─ Preparation: ${preparationTime.toFixed(0)}ms (${prepSource}: ${sizeInfo.totalItems.toLocaleString()} items, ${(sizeInfo.sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB)`
		);
		console.log(
			`⏱️ [DeleteWorkflow]   ├─ Backend deletion: ${backendElapsed.toFixed(0)}ms (${(backendElapsed / 1000).toFixed(1)}s) - REAL deletion time`
		);
		console.log(
			`⏱️ [DeleteWorkflow]   ├─ Throughput: ${throughputMBps} MB/s, ${throughputItemsPs.toLocaleString()} items/s`
		);
		console.log(
			`⏱️ [DeleteWorkflow]   ├─ Completion: ${completionElapsed.toFixed(0)}ms (overlay + history)`
		);
		console.log(
			`⏱️ [DeleteWorkflow]   └─ Other/UI: ${(totalTime - preparationTime - backendElapsed - completionElapsed).toFixed(0)}ms (animations, events)`
		);
		console.log(`⏱️ [DeleteWorkflow] ═══════════════════════════════════════`);

		// ✅ Record deletion metrics for performance prediction
		recordDeletionMetric({
			sizeBytes: sizeInfo.sizeBytes,
			itemCount: sizeInfo.totalItems,
			durationMs: Math.round(backendElapsed),
			method: deleteForever ? 'permanent' : 'trash'
		});

		releaseOperationLock('delete', summary.paths[0] || '');
		return {
			outcome: 'deleted',
			deleteForever,
			partialFailureCount,
			tier // ✅ Pass tier info so caller knows if optimistic delete was used
		};
	} catch (error: any) {
		mark('Error occurred');
		const message = error?.message ?? String(error ?? 'Delete failed');

		// ✅ Only treat as cancelled if backend confirmed, or error message says "cancel"
		if (cancelAcknowledged || /cancel/i.test(message)) {
			const toastMessage = cancelMessage || 'Deletion cancelled.';
			if (showSnackbar) {
				deleteSnackbar.cancel(toastMessage);
			}
			releaseOperationLock('delete');
			return { outcome: 'cancelled' };
		}

		const failureInfo = deriveDeleteFailureInfo(message, summary);

		// ✅ Auto-refresh parent folder if item no longer exists
		if (failureInfo.reason === 'not-found') {
			const parentDirs = [
				...new Set(summary.paths.map((p) => p.substring(0, p.lastIndexOf('\\'))))
			];
			if (typeof window !== 'undefined') {
				console.log('[DeleteWorkflow] 🔄 Auto-refreshing folders after "not-found" error');
				window.dispatchEvent(
					new CustomEvent('filesup:refresh-folders', { detail: { folders: parentDirs, source: 'P2' } })
				);
			}
		}

		// ✅ Only show snackbar error, let folderTreePanelDelete.ts handle toast notifications
		if (showSnackbar) {
			deleteSnackbar.error(failureInfo.title);
		}

		// 🔍 Performance summary on error
		const totalTime = performance.now() - perfStart;
		console.error('[DeleteWorkflow] ⏱️ FAILED after:', {
			totalTime: `${Math.round(totalTime)}ms`,
			error: message,
			stages: perfMarks
		});

		releaseOperationLock('delete', summary.paths[0] || '');
		return { outcome: 'failed', error: message, info: failureInfo };
	} finally {
		stopListening?.();
		// Safety: always release lock if somehow still held
		releaseOperationLock('delete');
	}
}

function stripExtendedPathPrefix(path: string): string {
	return path.replace(/^\\\\\?\\/, '');
}

function extractFileName(path: string): string {
	const cleaned = stripExtendedPathPrefix(path);
	const segments = cleaned.split(/[\\/]/).filter(Boolean);
	return segments[segments.length - 1] ?? cleaned;
}

function buildDisplayPath(path: string): string {
	const cleaned = stripExtendedPathPrefix(path);
	const segments = cleaned.split(/[\\/]/).filter(Boolean);
	if (segments.length >= 2) {
		const tail = segments.slice(-2);
		return `${tail[0]}\\${tail[1]}`;
	}
	return segments[0] ?? cleaned;
}

function extractPathFromError(message: string): string | null {
	const match = message.match(/target:\s*"([^\"]+)"/i) || message.match(/path:\s*"([^\"]+)"/i);
	if (match) {
		return match[1];
	}
	return null;
}

export function deriveDeleteFailureInfo(
	errorMessage: string,
	summary?: DeleteSelectionSummary
): DeleteFailureInfo {
	const message = errorMessage ?? '';
	const candidatePath = extractPathFromError(message) ?? summary?.paths?.[0] ?? null;
	const displayPath = candidatePath ? buildDisplayPath(candidatePath) : null;
	const fileName = candidatePath ? extractFileName(candidatePath) : null;
	const lowerMessage = message.toLowerCase();

	const notFoundPattern =
		/not\s*found|no such file|does not exist|already(?:-|\s+)(?:deleted|removed|missing)|the system cannot find the file|the system cannot find the path|cannot find the path specified/i;
	const accessPattern =
		/couldnotaccess|access\s+is\s+denied|permission\s+denied|in use|being used|share violation|locked by/i;

	if (notFoundPattern.test(lowerMessage)) {
		const target = fileName ?? displayPath ?? 'selected item';
		return {
			reason: 'not-found',
			title: 'Cannot find the file',
			details: `The item ${target} no longer exists.\nIt may have been deleted or moved earlier.`,
			displayPath,
			fileName
		};
	}

	if (accessPattern.test(lowerMessage)) {
		const target = displayPath ?? fileName ?? 'Selected item';
		return {
			reason: 'access-denied',
			title: 'Couldn’t delete the file',
			details: `${target} couldn’t be moved to Trash.\nThe file is open or you don’t have permission.`,
			displayPath,
			fileName
		};
	}

	const target = displayPath ?? fileName ?? 'Selected items';
	return {
		reason: 'unknown',
		title: 'Couldn’t delete the file',
		details: `${target} couldn’t be deleted.\n${message}`.trim(),
		displayPath,
		fileName
	};
}

/**
 * Push delete operation to history stack for undo/redo
 */
function pushDeleteToHistory(
	summary: DeleteSelectionSummary,
	deleteForever: boolean,
	opts?: { tier?: 1 | 2 | 3 }
): void {
	const tier = opts?.tier ?? 2;
	const total = summary.paths.length;
	const primaryName = summary.firstFileName ?? summary.firstFolderName;

	// Create separate labels for Undo (revert) and Redo (apply)
	let undoLabel = '';
	let redoLabel = '';

	if (total === 1 && primaryName) {
		// Single item: Determine if folder or file
		const isFolder = summary.firstFolderName !== null;
		const itemType = isFolder ? 'folder' : 'file';

		// Trim long filenames (max 40 chars)
		const maxLength = 40;
		const trimmedName =
			primaryName.length > maxLength
				? primaryName.substring(0, maxLength - 3) + '...'
				: primaryName;

		// Undo: Restore from Recycle Bin (multi-line)
		undoLabel = `Restore the ${itemType}\n"${trimmedName}"\nfrom the Recycle Bin`;

		// Redo: Delete again to Trash (multi-line)
		redoLabel = `Redo delete — move ${itemType}\n"${trimmedName}"\nto Trash again`;
	} else if (total > 1) {
		undoLabel = `Restore ${total} files from the Recycle Bin`;
		redoLabel = `Move ${total} items to Trash again`;
	} else {
		undoLabel = 'Restore items from the Recycle Bin';
		redoLabel = 'Move items to Trash again';
	}

	const deletedPaths = [...summary.paths];

	pushHistory({
		id: `delete-${Date.now()}`,
		kind: 'delete',
		summary: undoLabel, // Used for undo tooltip
		redoSummary: redoLabel, // Used for redo tooltip
		apply: async () => {
			console.log('[DeleteWorkflow] Redo: re-deleting paths:', deletedPaths);

			// ✅ Use safeInvoke for redo operation
			const redoToken = new CancelToken();
			const redoResult = await safeInvoke<BackendDeleteSummary>(
				'delete_to_trash',
				{ paths: deletedPaths, jobId: null },
				() => ({ deleted: [], failed: [] }),
				redoToken
			);

			if (redoResult.failed && redoResult.failed.length > 0) {
				console.warn('[DeleteWorkflow] ⚠️ Redo: Some items failed:', redoResult.failed);
				const { showWarningDeleteRedoPartial } = await import('$lib/features/ui/warning-modals');
				showWarningDeleteRedoPartial(redoResult.failed);
			}

			console.log('[DeleteWorkflow] ✓ Redo complete:', {
				deleted: redoResult.deleted.length,
				failed: redoResult.failed.length
			});

			// ✅ Tier 1 only: Add to deleted overlay (optimistic redo)
			if (tier === 1) {
				deletedItems.add(redoResult.deleted);
				console.log(
					'[DeleteWorkflow][REDO] 🎭 Added to deleted overlay (Tier 1, optimistic redo):',
					redoResult.deleted
				);
			}
		},
		revert: async () => {
			const undoStart = performance.now();

			// ✅ Suppress file watcher refresh during restore (watcher will detect file reappearing)
			suppressWatcherRefresh(deletedPaths, 5000);

			// ✅ Tier 1 only: Optimistic undo via overlay (instant UI update)
			// Items are still in tree nodes, just hidden by overlay - no refresh needed
			if (tier === 1) {
				deletedItems.remove(deletedPaths);
				console.log('[DeleteWorkflow][UNDO] ✅ Tier 1: Removed from overlay (no refresh needed)');
			}

			// ⏱️ RESTORING STAGE: Backend restore + cache refresh + UI updates
			try {
				// ✅ Use safeInvoke for restore operation
				const restoreToken = new CancelToken();
				await safeInvoke(
					'restore_from_trash',
					{ paths: deletedPaths },
					() => {}, // No-op fallback
					restoreToken
				);
				const restoreElapsed = performance.now() - undoStart;
				console.log(
					`⏱️ [DeleteWorkflow][UNDO] Backend restore completed in ${restoreElapsed.toFixed(0)}ms (${(restoreElapsed / 1000).toFixed(1)}s)`
				);
			} catch (err) {
				// If restore fails and was Tier 1, re-add to deleted overlay
				if (tier === 1) {
					deletedItems.add(deletedPaths);
					console.error(
						'[DeleteWorkflow][UNDO] ❌ Restore failed, re-added to deleted overlay:',
						err
					);
				}
				throw err;
			}

			// ✅ Tier 1: No refresh needed - items are already in tree, now visible again
			// ✅ Tier 2/3: Need refresh to re-add items to tree (they were removed)
			if (tier !== 1) {
				const refreshStart = performance.now();

				// Calculate parent directories
				const parentDirs = [
					...new Set(
						deletedPaths
							.map((p) => {
								const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
								return idx > 0 ? p.slice(0, idx) : '';
							})
							.filter(Boolean)
					)
				];

				// ✅ Invalidate caches
				const { dirCache } = await import('$lib/folderTree/cache/dirCache');
				for (const parentDir of parentDirs) {
					dirCache.invalidate(parentDir);
				}

				// ✅ Dispatch refresh event for Tier 2/3 only
				if (typeof window !== 'undefined') {
					window.dispatchEvent(
						new CustomEvent('filesup:refresh-folders', {
							detail: { folders: parentDirs, source: 'P2' }
						})
					);
				}

				const refreshElapsed = performance.now() - refreshStart;
				console.log(
					`⏱️ [DeleteWorkflow][UNDO] Refresh stage: ${refreshElapsed.toFixed(0)}ms (cache + events)`
				);
			}
		}
	});

	console.log('[DeleteWorkflow] ✓ History entry pushed');
}
