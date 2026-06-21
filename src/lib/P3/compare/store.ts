/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P3/compare/store.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 *   Svelte stores for folder comparison state management.
 *   Uses traditional Svelte 5 reactive patterns (NO RUNES).
 *
 * USED BY:
 *   - src/lib/P3/compare/*.svelte components
 *   - src/lib/P3/compare/engine.ts
 *   - src/lib/P3/compare/operations.ts
 *
 * PATTERN:
 *   - writable() for mutable state
 *   - derived() for computed state
 *   - NO $state, NO $derived, NO $effect
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { writable, derived, get } from 'svelte/store';
import type {
	CompareOptions,
	CompareResult,
	CompareFilter,
	CompareItem,
	ComparePhase,
	CompareProgress,
	CompareStats,
	CompareSelection,
	DEFAULT_COMPARE_OPTIONS
} from './types';
import { DEFAULT_COMPARE_OPTIONS as defaultOpts } from './types';

// ═══════════════════════════════════════════════════════════════════════════════
// CORE STORES
// ═══════════════════════════════════════════════════════════════════════════════

/** Is comparison mode active? */
export const compareActive = writable<boolean>(false);

/** Current comparison options */
export const compareOptions = writable<CompareOptions>({ ...defaultOpts });

/** Comparison result (null when no comparison done) */
export const compareResult = writable<CompareResult | null>(null);

/** Current filter selection */
export const compareFilter = writable<CompareFilter>('all');

/** Current phase of comparison operation */
export const comparePhase = writable<ComparePhase>('idle');

/** Progress info during comparison */
export const compareProgress = writable<CompareProgress>({
	phase: 'idle',
	current: 0,
	total: 0
});

/** Error message (if any) */
export const compareError = writable<string | null>(null);

/** Selected items for bulk operations */
export const compareSelection = writable<CompareSelection>({
	items: new Set(),
	leftPaths: [],
	rightPaths: []
});

// ═══════════════════════════════════════════════════════════════════════════════
// PATH STORES
// ═══════════════════════════════════════════════════════════════════════════════

/** Left folder path (P2) - synced from P2 panel state */
export const leftPath = writable<string>('');

/** Right folder path (P3) - synced from P3 panel state */
export const rightPath = writable<string>('');

// ═══════════════════════════════════════════════════════════════════════════════
// DERIVED STORES
// ═══════════════════════════════════════════════════════════════════════════════

/** Is comparison currently loading/processing? */
export const compareLoading = derived(comparePhase, ($phase) => {
	return $phase !== 'idle' && $phase !== 'complete' && $phase !== 'error' && $phase !== 'cancelled';
});

/** Filtered items based on current filter selection */
export const filteredItems = derived(
	[compareResult, compareFilter],
	([$result, $filter]): CompareItem[] => {
		if (!$result) return [];
		if ($filter === 'all') return $result.items;

		return $result.items.filter((item) => {
			switch ($filter) {
				case 'same':
					return item.status === 'same';
				case 'diff':
					return item.status === 'diff';
				case 'left':
					return item.status === 'left-only';
				case 'right':
					return item.status === 'right-only';
				default:
					return true;
			}
		});
	}
);

/** Current comparison statistics */
export const compareStats = derived(compareResult, ($result): CompareStats | null => {
	return $result?.stats ?? null;
});

/** Status text for display */
export const compareStatusText = derived(
	[compareResult, comparePhase, compareProgress],
	([$result, $phase, $progress]): string => {
		if ($phase === 'idle' && !$result) {
			return 'Ready to compare';
		}

		if ($phase === 'scanning-left') {
			return `Scanning left folder... ${$progress.current} items`;
		}

		if ($phase === 'scanning-right') {
			return `Scanning right folder... ${$progress.current} items`;
		}

		if ($phase === 'comparing') {
			return `Comparing... ${$progress.current}/${$progress.total}`;
		}

		if ($phase === 'hashing') {
			return `Verifying content... ${$progress.current}/${$progress.total}`;
		}

		if ($phase === 'error') {
			return 'Comparison failed';
		}

		if ($phase === 'cancelled') {
			return 'Comparison cancelled';
		}

		if ($result) {
			const { stats } = $result;
			return `${stats.percentIdentical}% identical · ${stats.different + stats.leftOnly + stats.rightOnly} differ (left:${stats.leftOnly} · right:${stats.rightOnly})`;
		}

		return 'Ready';
	}
);

/** Has any items selected? */
export const hasSelection = derived(compareSelection, ($sel) => $sel.items.size > 0);

/** Selection count */
export const selectionCount = derived(compareSelection, ($sel) => $sel.items.size);

/** Can perform actions (comparison complete + selection exists) */
export const canPerformActions = derived(
	[comparePhase, hasSelection],
	([$phase, $hasSelection]) => $phase === 'complete' && $hasSelection
);

// ═══════════════════════════════════════════════════════════════════════════════
// ACTIONS
// ═══════════════════════════════════════════════════════════════════════════════

/** Reset all comparison state */
export function resetCompareState(): void {
	compareActive.set(false);
	compareResult.set(null);
	comparePhase.set('idle');
	compareProgress.set({ phase: 'idle', current: 0, total: 0 });
	compareError.set(null);
	compareSelection.set({ items: new Set(), leftPaths: [], rightPaths: [] });
	compareFilter.set('all');
}

/** Start comparison (set active, reset previous results) */
export function startCompare(): void {
	compareActive.set(true);
	compareResult.set(null);
	compareError.set(null);
	comparePhase.set('scanning-left');
	compareProgress.set({ phase: 'scanning-left', current: 0, total: 0 });
	compareSelection.set({ items: new Set(), leftPaths: [], rightPaths: [] });
}

/** Stop/cancel comparison */
export function stopCompare(): void {
	comparePhase.set('cancelled');
	compareActive.set(false);
}

/** Update progress */
export function updateProgress(
	phase: ComparePhase,
	current: number,
	total: number,
	currentItem?: string
): void {
	comparePhase.set(phase);
	compareProgress.set({ phase, current, total, currentItem });
}

/** Set comparison result */
export function setCompareResult(result: CompareResult): void {
	compareResult.set(result);
	comparePhase.set('complete');
	compareProgress.set({
		phase: 'complete',
		current: result.items.length,
		total: result.items.length
	});
}

/** Set error */
export function setCompareError(message: string): void {
	compareError.set(message);
	comparePhase.set('error');
}

/** Toggle item selection */
export function toggleItemSelection(item: CompareItem): void {
	compareSelection.update((sel) => {
		const newItems = new Set(sel.items);

		if (newItems.has(item.id)) {
			newItems.delete(item.id);
		} else {
			newItems.add(item.id);
		}

		// Rebuild path arrays
		const result = get(compareResult);
		const leftPaths: string[] = [];
		const rightPaths: string[] = [];

		if (result) {
			for (const it of result.items) {
				if (newItems.has(it.id)) {
					if (it.leftPath) leftPaths.push(it.leftPath);
					if (it.rightPath) rightPaths.push(it.rightPath);
				}
			}
		}

		return { items: newItems, leftPaths, rightPaths };
	});
}

/** Select all visible items */
export function selectAllVisible(): void {
	const items = get(filteredItems);
	const result = get(compareResult);
	if (!result) return;

	const newItems = new Set<string>();
	const leftPaths: string[] = [];
	const rightPaths: string[] = [];

	for (const item of items) {
		newItems.add(item.id);
		if (item.leftPath) leftPaths.push(item.leftPath);
		if (item.rightPath) rightPaths.push(item.rightPath);
	}

	compareSelection.set({ items: newItems, leftPaths, rightPaths });
}

/** Clear selection */
export function clearSelection(): void {
	compareSelection.set({ items: new Set(), leftPaths: [], rightPaths: [] });
}

/** Get selected items */
export function getSelectedItems(): CompareItem[] {
	const result = get(compareResult);
	const selection = get(compareSelection);

	if (!result) return [];

	return result.items.filter((item) => selection.items.has(item.id));
}

/** Update options */
export function updateOptions(updates: Partial<CompareOptions>): void {
	compareOptions.update((opts) => ({ ...opts, ...updates }));
}

/** Reset options to defaults */
export function resetOptions(): void {
	compareOptions.set({ ...defaultOpts });
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS FOR EXTERNAL USE
// ═══════════════════════════════════════════════════════════════════════════════

export const compareStore = {
	// Stores
	active: compareActive,
	options: compareOptions,
	result: compareResult,
	filter: compareFilter,
	phase: comparePhase,
	progress: compareProgress,
	error: compareError,
	selection: compareSelection,
	leftPath,
	rightPath,

	// Derived
	loading: compareLoading,
	filteredItems,
	stats: compareStats,
	statusText: compareStatusText,
	hasSelection,
	selectionCount,
	canPerformActions,

	// Actions
	reset: resetCompareState,
	start: startCompare,
	stop: stopCompare,
	updateProgress,
	setResult: setCompareResult,
	setError: setCompareError,
	toggleSelection: toggleItemSelection,
	selectAll: selectAllVisible,
	clearSelection,
	getSelectedItems,
	updateOptions,
	resetOptions
};
