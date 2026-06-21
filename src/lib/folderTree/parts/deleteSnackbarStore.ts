/**
 * deleteSnackbarStore.ts
 *
 * Unified delete snackbar state: one card for preparing → deleting → completed
 * with animated number transitions (1→N, N→0) and font-size scaling.
 */

import { writable, derived, get } from 'svelte/store';
import { tweened } from 'svelte/motion';
import { cubicOut } from 'svelte/easing';

export type DeletePhase =
	| 'idle'
	| 'preparing'
	| 'deleting'
	| 'completed'
	| 'cancelled'
	| 'error'
	| 'too_large'
	| 'restoring';

export interface DeleteSnackbarState {
	// High-level
	visible: boolean;
	phase: DeletePhase;

	// Counts
	totalItems: number; // final N once known
	currentItemsTarget: number; // target value for animation
	estimatedItems?: number; // optional cached estimate
	sizeBytes?: number; // total size in bytes

	// Tier / mode
	tier: 1 | 2 | 3;

	// Timing
	startedAt: number | null;
	finishedAt: number | null;

	// Context
	sourcePathPreview?: string;
	firstFileName?: string | null; // For single file delete message
	permanentDelete: boolean;
	canUndo: boolean;
	partialFailureCount?: number; // Number of items that failed to delete
	errorMessage?: string; // Custom error message

	// Callbacks
	onCancel?: () => Promise<void> | void;
	onUndo?: () => Promise<void> | void;
}

const initialState: DeleteSnackbarState = {
	visible: false,
	phase: 'idle',
	totalItems: 0,
	currentItemsTarget: 0,
	tier: 1,
	startedAt: null,
	finishedAt: null,
	firstFileName: null,
	permanentDelete: false,
	canUndo: false
};

// Main store
const deleteSnackbarState = writable<DeleteSnackbarState>(initialState);

// Tweened number for smooth animation
const currentItemsAnimated = tweened(0, {
	duration: 1200, // ✅ Even slower, calmer transitions
	easing: cubicOut
});

// Auto-hide timeout tracking
let autoHideTimeout: ReturnType<typeof setTimeout> | null = null;

// ============================================================================
// Public API
// ============================================================================

export interface BeginOperationOptions {
	summary: {
		paths: string[];
		fileCount: number;
		folderCount: number;
		firstFileName?: string | null;
		firstFolderName?: string | null;
		estimatedTotalItems?: number;
		sizeBytes?: number;
	};
	permanentDelete?: boolean;
	onCancel?: () => Promise<void> | void;
	onUndo?: () => Promise<void> | void;
}

/**
 * Start a delete operation - compute tier and initialize state.
 */
export function beginDeleteOperation(options: BeginOperationOptions): void {
	const { summary, permanentDelete = false, onCancel, onUndo } = options;

	// Clear any pending auto-hide timeout from previous operation
	if (autoHideTimeout) {
		clearTimeout(autoHideTimeout);
		autoHideTimeout = null;
	}

	// Force hide any previous snackbar immediately and reset all state
	deleteSnackbarState.set({ ...initialState, visible: false });

	const totalPaths = summary.paths.length;
	const estimatedItems = summary.estimatedTotalItems ?? totalPaths;
	const sizeBytes = summary.sizeBytes ?? 0;

	// Compute tier
	const tier = computeTier(estimatedItems);

	// For Tier 1 (instant), show completed state immediately
	// Note: visibility will be controlled by deleteWorkflow based on smartDeleteProgress setting
	if (tier === 1) {
		deleteSnackbarState.set({
			...initialState,
			visible: true, // ✅ Changed: Always visible for all tiers
			phase: 'completed', // ✅ Changed: Skip to completed for Tier 1
			totalItems: estimatedItems, // ✅ Use estimatedItems (includes folder contents), not totalPaths
			currentItemsTarget: estimatedItems, // ✅ Use estimatedItems
			sizeBytes,
			tier: 1,
			startedAt: Date.now(),
			finishedAt: Date.now(), // ✅ Mark as finished immediately
			sourcePathPreview: summary.paths[0],
			firstFileName: summary.firstFileName ?? summary.firstFolderName, // ✅ Fallback to folder name for single folder delete
			permanentDelete,
			canUndo: !permanentDelete,
			onCancel,
			onUndo
		});
		currentItemsAnimated.set(estimatedItems, { duration: 0 }); // ✅ Use estimatedItems
		return;
	}

	// Tier 2/3: show preparing animation
	const sourcePathPreview = summary.paths[0] ?? '';

	console.log(
		`[DeleteSnackbar] Starting preparation phase: totalItems=${estimatedItems}, tier=${tier}`
	);

	deleteSnackbarState.set({
		...initialState,
		visible: true,
		phase: 'preparing',
		totalItems: estimatedItems, // Set to estimated if known
		currentItemsTarget: 1, // Start animation from 1
		estimatedItems,
		sizeBytes,
		tier,
		startedAt: Date.now(),
		sourcePathPreview,
		firstFileName: summary.firstFileName ?? summary.firstFolderName, // ✅ Fallback to folder name for single folder delete
		permanentDelete,
		canUndo: false,
		onCancel,
		onUndo
	});

	currentItemsAnimated.set(1, { duration: 0 });
}

/**
 * Update progress during preparing phase (1 → N)
 */
export function updatePreparingProgress(current: number, total?: number): void {
	deleteSnackbarState.update((s) => {
		if (s.phase !== 'preparing') return s;

		const newTotal = total ?? s.totalItems;
		if (current === 1 || Math.random() < 0.1) {
			// Log first call and 10% of updates
			console.log(`[DeleteSnackbar] updatePreparing: current=${current}, total=${newTotal}`);
		}

		return {
			...s,
			currentItemsTarget: current,
			totalItems: newTotal
		};
	});

	// ✅ Enable smooth tweening (300ms default from store)
	currentItemsAnimated.set(current);
}

/**
 * Transition from preparing → deleting
 */
export function startDeletingPhase(totalItems: number): void {
	deleteSnackbarState.update((s) => ({
		...s,
		phase: 'deleting',
		totalItems,
		currentItemsTarget: totalItems // Start countdown from N
	}));

	currentItemsAnimated.set(totalItems, { duration: 0 });
}

/**
 * Update progress during deleting phase (N → 0)
 */
export function updateDeletingProgress(itemsDeleted: number, total: number): void {
	const remaining = Math.max(0, total - itemsDeleted);

	deleteSnackbarState.update((s) => {
		if (s.phase !== 'deleting') return s;

		return {
			...s,
			currentItemsTarget: remaining
		};
	});

	// ✅ Enable smooth tweening (300ms default from store)
	currentItemsAnimated.set(remaining);
}

/**
 * Mark operation as completed
 * @param options.actualTotal - Real count from backend (replaces estimated totalItems)
 */
export function markCompleted(options?: {
	canUndo?: boolean;
	durationSec?: number;
	partialFailureCount?: number;
	actualTotal?: number;
}): void {
	const durationMs = (options?.durationSec ?? 6) * 1000;

	deleteSnackbarState.update((s) => ({
		...s,
		visible: true,
		phase: 'completed',
		finishedAt: Date.now(),
		canUndo: options?.canUndo ?? s.canUndo,
		currentItemsTarget: 0,
		partialFailureCount: options?.partialFailureCount ?? 0,
		// ✅ Use actual backend count if provided (more accurate than estimate)
		totalItems: options?.actualTotal ?? s.totalItems
	}));

	currentItemsAnimated.set(0, { duration: 200 });

	// Clear any existing timeout
	if (autoHideTimeout) {
		clearTimeout(autoHideTimeout);
	}

	// Auto-hide after configured duration
	autoHideTimeout = setTimeout(() => {
		hide();
	}, durationMs);
}

/**
 * Mark operation as cancelled
 */
/**
 * Mark deletion as cancelled
 * @param message - Optional custom message
 * @param backendCounts - Optional real backend counts { current, total } for partial cancellation
 */
export function markCancelled(
	message?: string,
	backendCounts?: { current: number; total: number }
): void {
	deleteSnackbarState.update((s) => {
		let itemsDeleted: number;
		let anyDeleted: boolean;

		if (backendCounts) {
			// ✅ Use real backend counts (accurate for partial cancel)
			itemsDeleted = backendCounts.current;
			anyDeleted = itemsDeleted > 0;

			console.log('[DeleteSnackbar] markCancelled (real backend counts):', {
				itemsDeleted: backendCounts.current,
				total: backendCounts.total,
				canUndo: anyDeleted
			});

			// Update currentItemsTarget to reflect real backend state
			return {
				...s,
				visible: true,
				phase: 'cancelled',
				finishedAt: Date.now(),
				currentItemsTarget: backendCounts.total - backendCounts.current, // Remaining items
				totalItems: backendCounts.total, // Ensure total is accurate
				canUndo: anyDeleted
			};
		} else {
			// Fallback: use simulated animation counts (legacy, less accurate)
			itemsDeleted = s.totalItems - s.currentItemsTarget;
			anyDeleted = itemsDeleted > 0;

			console.log('[DeleteSnackbar] markCancelled (simulated counts):', {
				total: s.totalItems,
				remaining: s.currentItemsTarget,
				deleted: itemsDeleted,
				canUndo: anyDeleted
			});

			return {
				...s,
				visible: true,
				phase: 'cancelled',
				finishedAt: Date.now(),
				canUndo: anyDeleted
			};
		}
	});

	// Don't auto-hide - user needs to click Close or Undo
}

/**
 * Show "too large for trash" phase
 */
export function showTooLargeForTrash(): void {
	deleteSnackbarState.update((s) => ({
		...s,
		visible: true,
		phase: 'too_large'
	}));
}

/**
 * Mark operation as failed
 */
export function markError(message?: string): void {
	deleteSnackbarState.update((s) => ({
		...s,
		visible: true,
		phase: 'error',
		finishedAt: Date.now(),
		canUndo: false,
		errorMessage: message
	}));

	console.error('[DeleteSnackbar] 💥 Operation failed:', message);

	// Auto-hide after 7s
	setTimeout(() => {
		hide();
	}, 7000);
}

/**
 * Show restoring state during undo
 */
export function showRestoring(): void {
	deleteSnackbarState.update((s) => ({
		...s,
		phase: 'restoring',
		canUndo: false // Disable undo button during restore
	}));

	console.log('[DeleteSnackbar] 🔄 Showing restoring state');
}

/**
 * Hide the snackbar and reset state
 */
export function hide(): void {
	// Clear any pending auto-hide timeout
	if (autoHideTimeout) {
		clearTimeout(autoHideTimeout);
		autoHideTimeout = null;
	}

	deleteSnackbarState.update((s) => ({
		...s,
		visible: false
	}));

	// Reset to initial state after fade-out animation
	setTimeout(() => {
		deleteSnackbarState.set(initialState);
		currentItemsAnimated.set(0, { duration: 0 });
	}, 300);
}

// ============================================================================
// Tier Logic
// ============================================================================

function computeTier(estimatedItems: number): 1 | 2 | 3 {
	if (estimatedItems <= 50) {
		return 1; // Instant - no progress UI
	}
	if (estimatedItems <= 3000) {
		return 2; // Medium - show progress animation
	}
	return 3; // Large (>3000) - show progress + warning badge
}

// ============================================================================
// Derived Stores
// ============================================================================

/**
 * Computed font size class based on current number
 */
export const numberFontClass = derived(
	[deleteSnackbarState, currentItemsAnimated],
	([$state, $animated]) => {
		// Tier 1: Small font
		if ($state.tier === 1) return 'text-xl';

		// Tier 2/3: Fixed medium font (+1 from base), no dynamic scaling
		return 'text-2xl';
	}
);

/**
 * Formatted display text for the number
 */
export const displayNumber = derived(currentItemsAnimated, ($animated) => {
	return Math.round($animated).toLocaleString();
});

/**
 * Dynamic title text with percentage (preparing/deleting phases)
 */
export const titleText = derived([deleteSnackbarState, currentItemsAnimated], ([$s, $animated]) => {
	// Idle / hidden
	if (!$s.visible || $s.phase === 'idle') return '';

	const count = $s.totalItems || $s.currentItemsTarget || 0;
	const current = Math.round($animated);

	if ($s.phase === 'preparing') {
		const percentage = $s.totalItems > 0 ? Math.round((current / $s.totalItems) * 100) : 0;
		const baseTitle = $s.permanentDelete
			? 'Preparing to delete items permanently'
			: 'Preparing to move items to Trash';
		return `${baseTitle}… ${percentage}%`;
	}

	if ($s.phase === 'deleting') {
		const remaining = Math.max(0, $s.totalItems - current);
		const percentage = $s.totalItems > 0 ? Math.round((current / $s.totalItems) * 100) : 0;
		const baseTitle = $s.permanentDelete ? 'Permanently Deleting' : 'Deleting items to Trash';
		return `${baseTitle}… ${percentage}%`;
	}

	if ($s.phase === 'completed') {
		const sizeBytes = $s.sizeBytes || 0;
		const size =
			sizeBytes === 0
				? '0 KB'
				: sizeBytes < 1024
					? '1 KB'
					: sizeBytes < 1024 * 1024
						? `${Math.round(sizeBytes / 1024)} KB`
						: sizeBytes < 1024 * 1024 * 1024
							? `${Math.round(sizeBytes / (1024 * 1024))} MB`
							: `${(sizeBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;

		if ($s.permanentDelete) {
			return count === 1
				? `Deleted 1 item (${size}) permanently`
				: `Deleted ${count} items (${size}) permanently`;
		}
		return count === 1
			? `🗑️ Moved 1 item (${size}) to Trash`
			: `🗑️ Moved ${count} items (${size}) to Trash`;
	}

	if ($s.phase === 'cancelled') {
		return 'Deletion cancelled';
	}

	if ($s.phase === 'error') {
		return $s.errorMessage || 'Could not delete items';
	}

	if ($s.phase === 'too_large') {
		return 'Item is too large for Trash';
	}

	if ($s.phase === 'restoring') {
		// ✅ Show completion message for restore
		return 'Restore Completed';
	}

	return '';
});

/**
 * Animated subtitle - returns object with text parts and number
 */
export const subtitleParts = derived(
	[deleteSnackbarState, currentItemsAnimated],
	([$s, $animated]) => {
		if (!$s.visible || $s.phase === 'idle') return { prefix: '', number: 0, suffix: '' };

		const current = Math.round($animated);
		// ⚠️ Don't show folder name during preparation - confusing when folder name has numbers like "filesUP (10)"
		// Users think "(10)" is the count, not part of the folder name!

		if ($s.phase === 'preparing') {
			return {
				prefix: '',
				number: current,
				suffix: ` of ${$s.totalItems} items` // Show progress: "X of Y items"
			};
		}

		if ($s.phase === 'deleting') {
			// ✅ currentAnimated already contains the remaining count (N→0)
			return {
				prefix: '',
				number: current, // Already the remaining count
				suffix: ` items remaining` // Don't show folder name (confusing when name has numbers)
			};
		}

		if ($s.phase === 'restoring') {
			// ✅ Show completion message (no path, just item name/count)
			const itemsToRestore = $s.totalItems || 1;

			if (itemsToRestore === 1) {
				// Variant A: Single item - show name if available
				const itemName = $s.firstFileName || 'item';
				return {
					prefix: '',
					number: 0, // No number display
					suffix: `${itemName} was successfully restored from the Recycle Bin`
				};
			} else {
				// Variant B: Multiple items - show count
				return {
					prefix: '',
					number: itemsToRestore,
					suffix: ' items were successfully restored from the Recycle Bin'
				};
			}
		}

		return { prefix: '', number: 0, suffix: '' };
	}
);

// Legacy subtitle text (for compatibility)
export const subtitleText = derived(subtitleParts, ($parts) => {
	// Return empty only if there's no content at all (idle state)
	if (!$parts.prefix && !$parts.suffix && $parts.number === 0) return '';
	return `${$parts.prefix}${$parts.number.toLocaleString()}${$parts.suffix}`;
});

// ============================================================================
// Exports
// ============================================================================

/**
 * Update the onUndo callback (used after history is pushed for Tier 1)
 */
export function setUndoCallback(callback: () => Promise<void> | void): void {
	deleteSnackbarState.update((s) => ({
		...s,
		onUndo: callback
	}));
}

export const deleteSnackbar = {
	subscribe: deleteSnackbarState.subscribe,
	currentItems: currentItemsAnimated,
	numberFontClass,
	displayNumber,
	titleText, // ✅ Reactive title with %
	subtitleText, // ✅ Animated subtitle 1→N / N→0
	subtitleParts, // ✅ NEW: Separate parts for granular font control

	// Actions
	begin: beginDeleteOperation,
	updatePreparing: updatePreparingProgress,
	startDeleting: startDeletingPhase,
	updateDeleting: updateDeletingProgress,
	complete: markCompleted,
	cancel: markCancelled,
	error: markError,
	showRestoring: showRestoring,
	showTooLarge: showTooLargeForTrash,
	hide,
	setUndoCallback
};
