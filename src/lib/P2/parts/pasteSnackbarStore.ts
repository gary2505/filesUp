/**
 * pasteSnackbarStore.ts
 *
 * Unified paste/copy snackbar state: copying → completed
 * with tier-based behavior (Tier 1 = instant, Tier 2/3 = animated progress)
 */

import { writable, derived, get } from 'svelte/store';
import { tweened } from 'svelte/motion';
import { cubicOut } from 'svelte/easing';
import { estimatePasteDuration, hasRealSamples } from '$lib/stores/operation-time-store';

export type PastePhase = 'idle' | 'copying' | 'completed' | 'cancelled' | 'error';
export type PasteMode = 'Copy' | 'Cut';

export interface PasteSnackbarState {
	// High-level
	visible: boolean;
	phase: PastePhase;
	mode: PasteMode;

	// Counts
	totalItems: number;
	currentItemsTarget: number; // Target for animated counter
	currentProgress: number; // 0-100 percentage
	sizeBytes?: number;
	isEstimated: boolean; // RULE #2: True if totalItems is an estimate, false if accurate

	// Tier
	tier: 1 | 2 | 3;

	// Timing
	startedAt: number | null;
	finishedAt: number | null;
	timeRemainingSeconds: number | null; // Estimated time remaining
	isEtaFromBaseline: boolean; // True if ETA is from baseline data (less accurate)

	// Context
	sourceFolder: string;
	targetFolder: string;
	firstName: string | null; // Name of first item (for single-item display)

	// State
	canUndo: boolean;
	partialFailureCount?: number;

	// Callbacks
	onCancel?: () => Promise<void> | void;
	onUndo?: () => Promise<void> | void;
}

const initialState: PasteSnackbarState = {
	visible: false,
	phase: 'idle',
	mode: 'Copy',
	totalItems: 0,
	currentItemsTarget: 0,
	currentProgress: 0,
	isEstimated: false, // RULE #2: Default to accurate
	tier: 1,
	startedAt: null,
	finishedAt: null,
	timeRemainingSeconds: null,
	isEtaFromBaseline: false,
	sourceFolder: '',
	targetFolder: '',
	firstName: null,
	canUndo: false
};

// Main store
const pasteSnackbarState = writable<PasteSnackbarState>(initialState);

// Tweened progress for smooth animation
const progressAnimated = tweened(0, {
	duration: 800,
	easing: cubicOut
});

// Tweened item counter for smooth animation (like delete snackbar)
const currentItemsAnimated = tweened(0, {
	duration: 1200,
	easing: cubicOut
});

// Auto-hide timeout
let autoHideTimeout: ReturnType<typeof setTimeout> | null = null;

// Time remaining calculation interval
let timeRemainingInterval: ReturnType<typeof setInterval> | null = null;
// Fake progress interval for single-file large copies
let fakeProgressInterval: ReturnType<typeof setInterval> | null = null;
let lastProgressUpdate = { time: 0, percent: 0 };
let lastEstimatedSeconds: number | null = null; // Track last estimate to ensure monotonic decrease

// Checkpoint-based time estimation (recalculate at 10%, 20%, 30%, etc.)
interface ProgressCheckpoint {
	percent: number;
	time: number; // timestamp in ms
}
let progressCheckpoints: ProgressCheckpoint[] = [];
let lastCheckpointPercent = 0; // Track which 10% checkpoint we last recorded

// ============================================================================
// Public API
// ============================================================================

export interface BeginPasteOptions {
	mode: PasteMode;
	itemCount: number;
	sizeBytes?: number;
	sourceFolder: string;
	targetFolder: string;
	firstName?: string; // Name of first item for single-item display
	isEstimated?: boolean; // RULE #3: Flag if count is estimated vs accurate
	tierOverride?: 1 | 2 | 3; // Override computed tier (for folder operations where count is unknown)
	onCancel?: () => Promise<void> | void;
	onUndo?: () => Promise<void> | void;
}

/**
 * Start a paste operation - compute tier and initialize state
 */
export function beginPasteOperation(options: BeginPasteOptions): void {
	const {
		mode,
		itemCount,
		sizeBytes,
		sourceFolder,
		targetFolder,
		firstName,
		isEstimated,
		tierOverride,
		onCancel,
		onUndo
	} = options;

	// Clear any pending auto-hide timeout from previous operation
	if (autoHideTimeout) {
		clearTimeout(autoHideTimeout);
		autoHideTimeout = null;
	}

	// Force hide any previous snackbar immediately and reset all state
	pasteSnackbarState.set({ ...initialState, visible: false });

	// Compute tier based on item count AND size (or use override for folder operations)
	const tier = tierOverride ?? computeTier(itemCount, sizeBytes ?? 0);

	console.log('[PasteSnackbar] 📊 Begin paste operation:', {
		mode,
		itemCount,
		sizeBytes,
		tier,
		tierOverride: tierOverride ?? 'auto',
		tierLogic:
			tier === 1
				? 'Tier 1 (≤50): instant complete'
				: tier === 2
					? 'Tier 2 (51-3000): show progress'
					: 'Tier 3 (>3000): show progress + warnings'
	});

	// Tier 1 (≤50 items): Skip to completed immediately
	if (tier === 1) {
		pasteSnackbarState.set({
			...initialState,
			visible: true,
			phase: 'completed',
			mode,
			totalItems: itemCount,
			currentItemsTarget: itemCount,
			currentProgress: 100,
			sizeBytes,
			isEstimated: isEstimated ?? false, // RULE #3
			tier: 1,
			startedAt: Date.now(),
			finishedAt: Date.now(),
			isEtaFromBaseline: false,
			sourceFolder,
			targetFolder,
			firstName: firstName ?? null,
			canUndo: mode === 'Cut', // Only Cut operations can be undone
			onCancel,
			onUndo
		});
		progressAnimated.set(100, { duration: 0 });
		currentItemsAnimated.set(itemCount, { duration: 0 });
		return;
	}

	// Single-file Tier 2/3: use static ETA based on size (1 GB ≈ 1 sec)
	const isSingleFileLargeCopy = itemCount === 1 && sizeBytes && sizeBytes > 0;
	let initialEtaSeconds: number | null = null;
	let isBaseline = false;

	if (isSingleFileLargeCopy) {
		const GB = 1024 * 1024 * 1024;
		initialEtaSeconds = Math.max(1, Math.ceil(sizeBytes / GB));
	} else {
		// Calculate initial ETA from historical throughput data
		const estimatedDurationMs = sizeBytes ? estimatePasteDuration(sizeBytes, itemCount, tier) : null;
		initialEtaSeconds = estimatedDurationMs ? Math.round(estimatedDurationMs / 1000) : null;
		isBaseline = !hasRealSamples();
	}

	console.log('[PasteSnackbar] 📊 Initial ETA:', {
		estimatedSec: initialEtaSeconds,
		estimatedMin: initialEtaSeconds ? (initialEtaSeconds / 60).toFixed(1) : 'N/A',
		isBaseline,
		isSingleFileLargeCopy,
		sizeBytes,
		itemCount
	});

	// Tier 2/3: Show copying animation
	pasteSnackbarState.set({
		...initialState,
		visible: true,
		phase: 'copying',
		mode,
		totalItems: itemCount,
		currentItemsTarget: 0,
		currentProgress: 0,
		sizeBytes,
		isEstimated: isEstimated ?? false, // RULE #3
		tier,
		startedAt: Date.now(),
		timeRemainingSeconds: initialEtaSeconds, // 🕒 Use historical throughput ETA
		isEtaFromBaseline: isBaseline,
		sourceFolder,
		targetFolder,
		firstName: firstName ?? null,
		canUndo: false,
		onCancel,
		onUndo
	});

	progressAnimated.set(0, { duration: 0 });
	currentItemsAnimated.set(0, { duration: 0 });

	// Start time remaining calculation interval (updates every second)
	// For single-file large copies, use static countdown instead of progress-based estimation
	lastProgressUpdate = { time: Date.now(), percent: 0 };
	lastEstimatedSeconds = initialEtaSeconds; // Start with the historical estimate
	progressCheckpoints = []; // Reset checkpoints for new operation
	lastCheckpointPercent = 0;
	if (timeRemainingInterval) {
		clearInterval(timeRemainingInterval);
	}
	if (isSingleFileLargeCopy) {
		// Static countdown: decrement every second, no progress-based recalculation
		// Clamp at 1 so UI shows "Less than 10 sec" until completion (never "Calculating...")
		timeRemainingInterval = setInterval(() => {
			pasteSnackbarState.update((s) => {
				if (s.phase !== 'copying' || s.timeRemainingSeconds === null) return s;
				const next = Math.max(1, s.timeRemainingSeconds - 1);
				return { ...s, timeRemainingSeconds: next };
			});
		}, 1000);

		// Fake progress animation: ~10% per second, capped at 90% (real 100% comes from markCompleted)
		let fakePercent = 0;
		if (fakeProgressInterval) clearInterval(fakeProgressInterval);
		fakeProgressInterval = setInterval(() => {
			fakePercent = Math.min(90, fakePercent + 10);
			pasteSnackbarState.update((s) => {
				if (s.phase !== 'copying') return s;
				return { ...s, currentProgress: fakePercent };
			});
			progressAnimated.set(fakePercent);
			if (fakePercent >= 90 && fakeProgressInterval) {
				clearInterval(fakeProgressInterval);
				fakeProgressInterval = null;
			}
		}, 1000);
	} else {
		timeRemainingInterval = setInterval(() => {
			updateTimeRemaining();
		}, 1000);
	}
}

/**
 * Update progress during copying phase (0 → 100%)
 */
export function updateCopyingProgress(percent: number, current?: number, total?: number): void {
	const now = Date.now();
	const clampedPercent = Math.min(100, Math.max(0, percent));

	pasteSnackbarState.update((s) => {
		if (s.phase !== 'copying') {
			return s; // Silently ignore late events
		}

		// Fallback: if backend gives total=0 but we know totalItems,
		// recompute percent from current / totalItems.
		let safePercent = percent;
		if ((percent === 0 || !Number.isFinite(percent)) && current !== undefined && s.totalItems > 0) {
			safePercent = Math.round((current / s.totalItems) * 100);
		}

		const finalPercent = Math.min(100, Math.max(0, safePercent));

		const itemsProcessed =
			current !== undefined ? current : Math.round((finalPercent / 100) * s.totalItems);

		return {
			...s,
			currentProgress: finalPercent,
			currentItemsTarget: itemsProcessed
		};
	});

	// Update progress tracking for time remaining calculation
	if (clampedPercent > lastProgressUpdate.percent) {
		lastProgressUpdate = { time: now, percent: clampedPercent };
	}

	// Drive tweened percentage
	progressAnimated.set(Math.min(100, Math.max(0, percent)));

	// Drive animated counter if we have current
	if (current !== undefined) {
		currentItemsAnimated.set(current);
	}
}

/**
 * RULE #4: Update total count when backend reports actual value
 * Switches from "X of ~Y (estimating...)" to "X of Y"
 */
export function updateTotal(newTotal: number, isEstimated: boolean): void {
	pasteSnackbarState.update((s) => ({
		...s,
		totalItems: newTotal,
		isEstimated
	}));
}

/**
 * Mark operation as completed
 */
export function markCompleted(options?: {
	canUndo?: boolean;
	durationSec?: number;
	partialFailureCount?: number;
}): void {
	const durationMs = (options?.durationSec ?? 6) * 1000;

	// Clear time remaining interval
	if (timeRemainingInterval) {
		clearInterval(timeRemainingInterval);
		timeRemainingInterval = null;
	}
	if (fakeProgressInterval) {
		clearInterval(fakeProgressInterval);
		fakeProgressInterval = null;
	}
	lastEstimatedSeconds = null; // Reset tracking
	progressCheckpoints = []; // Reset checkpoints
	lastCheckpointPercent = 0;

	pasteSnackbarState.update((s) => ({
		...s,
		visible: true,
		phase: 'completed',
		finishedAt: Date.now(),
		currentProgress: 100,
		timeRemainingSeconds: null,
		canUndo: options?.canUndo ?? s.mode === 'Cut',
		partialFailureCount: options?.partialFailureCount ?? 0
	}));

	progressAnimated.set(100, { duration: 200 });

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
export function markCancelled(message?: string): void {
	// Clear time remaining interval
	if (timeRemainingInterval) {
		clearInterval(timeRemainingInterval);
		timeRemainingInterval = null;
	}
	if (fakeProgressInterval) {
		clearInterval(fakeProgressInterval);
		fakeProgressInterval = null;
	}
	lastEstimatedSeconds = null; // Reset tracking
	progressCheckpoints = []; // Reset checkpoints
	lastCheckpointPercent = 0;

	pasteSnackbarState.update((s) => ({
		...s,
		visible: true,
		phase: 'cancelled',
		finishedAt: Date.now(),
		timeRemainingSeconds: null,
		canUndo: false
	}));

	// Auto-hide after 3s
	setTimeout(() => {
		hide();
	}, 3000);
}

/**
 * Mark operation as failed
 */
export function markError(message?: string): void {
	// Clear time remaining interval
	if (timeRemainingInterval) {
		clearInterval(timeRemainingInterval);
		timeRemainingInterval = null;
	}
	if (fakeProgressInterval) {
		clearInterval(fakeProgressInterval);
		fakeProgressInterval = null;
	}
	lastEstimatedSeconds = null; // Reset tracking
	progressCheckpoints = []; // Reset checkpoints
	lastCheckpointPercent = 0;

	pasteSnackbarState.update((s) => ({
		...s,
		visible: true,
		phase: 'error',
		finishedAt: Date.now(),
		timeRemainingSeconds: null,
		canUndo: false
	}));

	console.error('[PasteSnackbar] Operation failed:', message);

	// Auto-hide after 7s
	setTimeout(() => {
		hide();
	}, 7000);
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

	// Clear time remaining interval
	if (timeRemainingInterval) {
		clearInterval(timeRemainingInterval);
		timeRemainingInterval = null;
	}
	if (fakeProgressInterval) {
		clearInterval(fakeProgressInterval);
		fakeProgressInterval = null;
	}
	lastEstimatedSeconds = null; // Reset tracking
	progressCheckpoints = []; // Reset checkpoints
	lastCheckpointPercent = 0;

	pasteSnackbarState.update((s) => ({
		...s,
		visible: false
	}));

	// Reset to initial state after fade-out animation
	setTimeout(() => {
		pasteSnackbarState.set(initialState);
		progressAnimated.set(0, { duration: 0 });
		currentItemsAnimated.set(0, { duration: 0 });
	}, 300);
}

/**
 * Calculate time remaining based on progress rate with checkpoint recalculation
 * Uses checkpoint-based estimation at 10%, 20%, 30%, etc. intervals:
 * 1. Records checkpoints at each 10% progress milestone
 * 2. Uses recent checkpoint intervals to estimate remaining time more accurately
 * 3. Ensures monotonic decrease (new estimate never exceeds previous - 1 second)
 */
function updateTimeRemaining(): void {
	pasteSnackbarState.update((s) => {
		if (s.phase !== 'copying' || !s.startedAt) {
			return s;
		}

		const now = Date.now();
		const elapsed = (now - s.startedAt) / 1000; // seconds
		const currentPercent = s.currentProgress;

		// Need at least 2% progress and 2 seconds to make a reasonable estimate
		if (currentPercent < 2 || elapsed < 2) {
			return { ...s, timeRemainingSeconds: null };
		}

		// Record checkpoint at each 10% milestone
		const currentCheckpoint = Math.floor(currentPercent / 10) * 10;
		if (currentCheckpoint > lastCheckpointPercent && currentCheckpoint > 0) {
			progressCheckpoints.push({ percent: currentPercent, time: now });
			lastCheckpointPercent = currentCheckpoint;

			// Keep only last 5 checkpoints for recent rate calculation
			if (progressCheckpoints.length > 5) {
				progressCheckpoints.shift();
			}
		}

		let estimatedSecondsRemaining: number;

		// Use checkpoint-based rate if we have at least 2 checkpoints
		if (progressCheckpoints.length >= 2) {
			// Calculate rate from recent checkpoints (more accurate than from start)
			const oldest = progressCheckpoints[0];
			const newest = progressCheckpoints[progressCheckpoints.length - 1];
			const checkpointElapsed = (newest.time - oldest.time) / 1000; // seconds
			const checkpointProgress = newest.percent - oldest.percent;

			if (checkpointElapsed > 0 && checkpointProgress > 0) {
				const recentRate = checkpointProgress / checkpointElapsed; // percent per second
				const remainingPercent = 100 - currentPercent;
				estimatedSecondsRemaining = remainingPercent / recentRate;
			} else {
				// Fallback to overall rate
				const rate = currentPercent / elapsed;
				const remainingPercent = 100 - currentPercent;
				estimatedSecondsRemaining = remainingPercent / rate;
			}
		} else {
			// Initial estimate from overall rate
			const rate = currentPercent / elapsed;
			const remainingPercent = 100 - currentPercent;
			estimatedSecondsRemaining = remainingPercent / rate;
		}

		// Cap at 99 minutes (5940 seconds) for display purposes
		const cappedSeconds = Math.min(estimatedSecondsRemaining, 5940);
		const roundedSeconds = Math.round(cappedSeconds);

		// If no previous estimate, use rate-based calculation
		if (lastEstimatedSeconds === null) {
			lastEstimatedSeconds = roundedSeconds;
			return {
				...s,
				timeRemainingSeconds: roundedSeconds,
				isEtaFromBaseline: false // Now using real progress data
			};
		}

		// 🔥 FIX: Use rate-based calculation directly (no countdown clamping)
		// Countdown logic caused false "Less than 10 sec" when progress was slow
		const newSeconds = roundedSeconds;

		// Update tracking variable
		lastEstimatedSeconds = newSeconds;

		return {
			...s,
			timeRemainingSeconds: newSeconds,
			isEtaFromBaseline: false // Now using real progress data
		};
	});
}

// ============================================================================
// Tier Logic
// ============================================================================

function computeTier(itemCount: number, sizeBytes: number = 0): 1 | 2 | 3 {
	// Size-based tier (for large files/folders with few items) - like delete
	const GB = 1024 * 1024 * 1024;

	if (sizeBytes > 5 * GB) return 3; // >5GB = Large
	if (sizeBytes > 1 * GB) return 2; // >1GB = Medium

	// Item-count-based tier
	if (itemCount <= 50) {
		return 1; // Instant - skip to completed
	}
	if (itemCount <= 2000) {
		return 2; // Medium - show progress animation
	}
	return 3; // Large - show progress + potential warnings
}

// ============================================================================
// Derived Stores
// ============================================================================

/**
 * Dynamic title text with percentage
 */
export const titleText = derived([pasteSnackbarState, progressAnimated], ([$s, $progress]) => {
	if (!$s.visible || $s.phase === 'idle') return '';

	const percent = Math.round($progress);
	const action = $s.mode === 'Copy' ? 'Copying' : 'Moving';

	if ($s.phase === 'copying') {
		return `${action} items... ${percent}%`;
	}

	if ($s.phase === 'completed') {
		const size = formatSize($s.sizeBytes);
		const action = $s.mode === 'Copy' ? 'copied' : 'moved';
		const sizeSuffix = size ? ` (${size})` : '';

		return $s.totalItems === 1
			? `1 item ${action}${sizeSuffix}`
			: `${$s.totalItems.toLocaleString()} items ${action}${sizeSuffix}`;
	}

	if ($s.phase === 'cancelled') {
		return 'Operation cancelled';
	}

	if ($s.phase === 'error') {
		return 'Could not complete operation';
	}

	return '';
});

/**
 * Subtitle parts with animated number (like delete snackbar)
 * Shows "X of Y items" format with source → destination
 */
export const subtitleParts = derived(
	[pasteSnackbarState, currentItemsAnimated],
	([$s, $animated]) => {
		if (!$s.visible || $s.phase === 'idle') return { prefix: '', number: 0, suffix: '' };

		const current = Math.round($animated);
		const folderName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() || path;

		if ($s.phase === 'copying') {
			const totalDisplay = $s.totalItems.toLocaleString();

			return {
				prefix: '',
				number: current,
				suffix: ` / ${totalDisplay}`
			};
		}

		return { prefix: '', number: 0, suffix: '' };
	}
);

/**
 * Subtitle with source/destination paths
 * Format: "From [source] → [destination]"
 */
export const subtitleText = derived(pasteSnackbarState, ($s) => {
	if (!$s.visible || $s.phase === 'idle') return { line1: '', line2: '', line3: '' };

	const folderName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() || path;
	const sourceDir = folderName($s.sourceFolder);
	const targetDir = folderName($s.targetFolder);

	if ($s.phase === 'copying') {
		const itemText = $s.firstName ? `"${$s.firstName}"` : `${$s.totalItems.toLocaleString()} items`;
		return {
			line1: itemText,
			line2: `From ${sourceDir} → ${targetDir}`,
			line3: ''
		};
	}

	if ($s.phase === 'completed') {
		const verb = $s.mode === 'Copy' ? 'copied' : 'moved';
		const itemText = $s.firstName
			? `"${$s.firstName}" ${verb}`
			: `${$s.totalItems.toLocaleString()} items ${verb}`;
		return {
			line1: itemText,
			line2: `From ${sourceDir} → ${targetDir}`,
			line3: ''
		};
	}

	return { line1: '', line2: '', line3: '' };
});

/**
 * Time remaining formatted as "About MM:SS" or "About M min"
 */
export const timeRemainingText = derived(pasteSnackbarState, ($s) => {
	if ($s.phase !== 'copying' || $s.timeRemainingSeconds === null) {
		return '';
	}

	const seconds = $s.timeRemainingSeconds;

	// Less than 10 seconds: show "Less than 10 sec"
	if (seconds < 10) {
		return 'Less than 10 sec';
	}

	// Less than 1 minute: show seconds
	if (seconds < 60) {
		return `About ${seconds} sec`;
	}

	// 1 minute or more: show MM:SS format
	const minutes = Math.floor(seconds / 60);
	const remainingSeconds = seconds % 60;
	const mm = String(minutes).padStart(2, '0');
	const ss = String(remainingSeconds).padStart(2, '0');

	return `About ${mm}:${ss}`;
});

/**
 * Display number for animated counter
 */
export const displayNumber = derived(currentItemsAnimated, ($animated) => {
	return Math.round($animated).toLocaleString();
});

// ============================================================================
// Helpers
// ============================================================================


function formatSize(bytes?: number | null): string {
	if (bytes == null || bytes <= 0) return '';
	if (bytes < 1024) return '1 KB';
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/**
 * Update the onUndo callback (used after history is pushed)
 */
export function setUndoCallback(callback: () => Promise<void> | void): void {
	pasteSnackbarState.update((s) => ({
		...s,
		onUndo: callback
	}));
}

// ============================================================================
// Exports
// ============================================================================

export const pasteSnackbar = {
	subscribe: pasteSnackbarState.subscribe,
	progress: progressAnimated,
	currentItems: currentItemsAnimated,
	titleText,
	subtitleText,
	subtitleParts,
	displayNumber,
	timeRemainingText,

	// Actions
	begin: beginPasteOperation,
	updateProgress: updateCopyingProgress,
	updateTotal, // RULE #4: Update total when backend reports actual count
	complete: markCompleted,
	cancel: markCancelled,
	error: markError,
	hide,
	setUndoCallback
};
