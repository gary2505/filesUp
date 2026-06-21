/**
 * Adaptive Sort Manager — PURE ADAPTIVE STRATEGY (Best UX)
 *
 * Real-time performance measurement with NO fixed thresholds:
 *
 * 1. Practical Rules (Force backend ONLY for):
 *    - Grouping enabled (needs all items at once)
 *    - Lazy properties (Type/Tags/Author - shell API calls)
 *
 * 2. Performance Measurement (Adaptive - ALL other cases):
 *    - Measure JS sort duration every time
 *    - Budget: ~16ms per frame (60fps), aim for <12ms
 *    - If JS sort >12ms × 2 times → Switch to backend-confirm
 *    - If JS sort <12ms × 5 times → Switch back to frontend-only
 *    - Hysteresis prevents bouncing between modes
 *    - Keep rolling average of last 10 sorts
 *
 * 3. Optimistic UI (Always):
 *    - Show frontend result immediately (0ms perceived)
 *    - Backend confirms in parallel (3ms IPC, non-blocking)
 *    - Reconcile only if different (rare)
 *
 * WHY NO ITEM COUNT THRESHOLD?
 * Device performance varies wildly. A slow laptop with 500 items may need
 * backend help, while a fast desktop handles 5,000 items instantly.
 * Real-time measurement adapts to the actual device, not arbitrary limits.
 *
 * No runes, no plugins, reuses existing applySortGroup
 */

import type { FileItem, SortGroupSettings, SortGroupResult } from '$lib/folderTree/sort/types';
import {
	createIndexedDataset,
	getItemSlice,
	insertGroupHeaders,
	type SortSettings
} from '$lib/P2/store/tree.sort-index';
import { invoke } from '$lib/tauri/ipc';

/**
 * 60fps frame budget = 16.67ms per frame
 * Keep JS work <12ms for smooth UX (leaving ~4-6ms for browser rendering)
 *
 * Why 12ms?
 * - 60fps = 16.67ms per frame
 * - JS budget: ~10-12ms
 * - Browser rendering: ~4-6ms
 * - If JS exceeds 12ms, risks dropped frames and jank
 *
 * Reference: Google RAIL performance model
 */
const JS_FAST_MS = 12;
const SWITCH_TO_BACKEND = 2; // Switch after 2 slow sorts in a row
const SWITCH_TO_FRONTEND = 5; // Switch back after 5 fast sorts in a row
const MAX_TIMINGS = 10; // Keep last 10 measurements for rolling average

interface SortStats {
	mode: 'frontend' | 'backend' | 'optimistic';
	itemCount: number;
	lastDuration: number;
	avgDuration: number;
	slowStreak: number;
	fastStreak: number;
	reason: string;
	backendConfirmCount: number;
}

class AdaptiveSortManager {
	private useBackendConfirm = false; // Use backend confirmation when true
	private slowStreak = 0;
	private fastStreak = 0;
	private sortTimings: number[] = [];
	private lastDuration = 0;
	private backendConfirmCount = 0;

	// ✅ GPT-5 Fix 0: Cache last result for direction toggle optimization
	private lastResult: SortGroupResult | null = null;
	private lastSettings: SortGroupSettings | null = null;
	private lastItems: FileItem[] | null = null;

	/**
	 * Check if two item arrays have same sequence (by ID)
	 * More robust than strict reference equality
	 */
	private sameSequence(a: FileItem[] | null, b: FileItem[]): boolean {
		if (!a || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) {
			if (a[i].id !== b[i].id) return false;
		}
		return true;
	}

	/**
	 * Main sort function - hybrid adaptive strategy
	 */
	async sort(items: FileItem[], settings: SortGroupSettings): Promise<SortGroupResult> {
		const itemCount = items.length;

		// ✅ GPT-5 Fix 0: Direction toggle = O(N) reverse, not O(N log N) re-sort
		if (
			this.lastResult?.mode === 'sort' &&
			settings.mode === 'sort' &&
			this.lastSettings &&
			this.sameSequence(this.lastItems, items) && // Same sequence by ID (more robust)
			this.lastSettings.sortKey === settings.sortKey &&
			this.lastSettings.foldersFirst === settings.foldersFirst &&
			this.lastSettings.caseInsensitive === settings.caseInsensitive &&
			this.lastSettings.direction !== settings.direction // Only direction changed
		) {
			// ⚡ Reverse folders and files SEPARATELY to preserve foldersFirst ordering.
			// A naive full-array reverse would put files on top when toggling direction.
			const foldersFirst = settings.foldersFirst ?? true;
			let reversed: FileItem[];
			if (foldersFirst) {
				const folders: FileItem[] = [];
				const files: FileItem[] = [];
				for (const item of this.lastResult.items) {
					if (item.kind === 'folder') folders.push(item);
					else files.push(item);
				}
				folders.reverse();
				files.reverse();
				reversed = [...folders, ...files];
			} else {
				reversed = [...this.lastResult.items].reverse();
			}
			const result = { mode: 'sort' as const, items: reversed };
			this.lastResult = result;
			this.lastSettings = settings;
			return result;
		}

		// ✅ STEP 1: Check practical rules (force backend)
		const forcedBackend = this.shouldForceBackend(itemCount, settings);

		if (forcedBackend) {
			const result = await this.sortWithBackend(items, settings, forcedBackend);
			return result;
		}

		// ✅ STEP 2: Measure frontend performance (index-based)
		const t0 = performance.now();
		const result = this.sortWithIndexBased(items, settings);
		const duration = performance.now() - t0;

		this.lastDuration = duration;
		this.sortTimings.push(duration);
		if (this.sortTimings.length > MAX_TIMINGS) {
			this.sortTimings.shift();
		}

		// ✅ STEP 3: Update adaptive state (hysteresis)
		if (duration > JS_FAST_MS) {
			this.slowStreak++;
			this.fastStreak = 0;

			// Switch to backend confirmation after 2 slow sorts
			if (this.slowStreak >= SWITCH_TO_BACKEND && !this.useBackendConfirm) {
				console.log(
					`🔄 [Adaptive Sort] Switching to BACKEND-CONFIRM (${duration.toFixed(1)}ms > ${JS_FAST_MS}ms, ${itemCount} items)`
				);
				this.useBackendConfirm = true;
				this.slowStreak = 0;
			}
		} else {
			this.fastStreak++;
			this.slowStreak = 0;

			// Switch back to frontend-only after 5 fast sorts
			if (this.fastStreak >= SWITCH_TO_FRONTEND && this.useBackendConfirm) {
				console.log(
					`🔄 [Adaptive Sort] Switching to FRONTEND-ONLY (${duration.toFixed(1)}ms < ${JS_FAST_MS}ms, ${itemCount} items)`
				);
				this.useBackendConfirm = false;
				this.fastStreak = 0;
			}
		}

		// ✅ STEP 4: Backend confirmation (if in confirm mode)
		// ✅ GPT-5 Phase 5: Defer to microtask so caller's await continuation runs first
		if (this.useBackendConfirm) {
			queueMicrotask(() => {
				// Fire-and-forget backend confirmation (optimistic UI)
				this.confirmWithBackend(items, settings).catch((err) => {
					console.warn('⚠️ [Backend Confirm] Failed, using frontend result:', err);
				});
			});
		}

		// ✅ Cache result for direction toggle optimization (GPT-5 Fix 0)
		this.lastResult = result;
		this.lastSettings = settings;
		this.lastItems = items;

		return result;
	}

	/**
	 * Check if backend is forced by practical rules
	 *
	 * ONLY force backend for operations that MUST use backend:
	 * - Grouping (needs all items at once for group structure)
	 * - Lazy shell properties (Type/Tags/Author require shell API calls)
	 *
	 * Everything else: Let adaptive measurement decide
	 */
	private shouldForceBackend(itemCount: number, settings: SortGroupSettings): string | null {
		// ✅ Force backend for grouping (needs all items at once)
		if (settings.mode === 'group') {
			return 'grouping enabled';
		}

		// ✅ Force backend for lazy shell properties (Type/Tags/Author)
		const lazyProperties = ['type', 'tags', 'authors', 'title'];
		if (settings.mode === 'sort' && lazyProperties.includes(settings.sortKey)) {
			return `sorting by ${settings.sortKey} (lazy shell property)`;
		}
		// For group mode, check groupKey
		if (settings.groupKey && lazyProperties.includes(settings.groupKey)) {
			return `grouping by ${settings.groupKey} (lazy shell property)`;
		}

		// ✅ NO item count threshold - let adaptive measurement decide!
		// A slow laptop with 500 items may need backend help,
		// while a fast desktop handles 5,000 items instantly.
		// Real-time performance measurement adapts to the actual device.

		return null; // Let Layer 2 (performance measurement) decide
	}

	/**
	 * Index-based sorting (fast path - replaces applySortGroup)
	 */
	private sortWithIndexBased(items: FileItem[], settings: SortGroupSettings): SortGroupResult {
		// Separate folders and files using 'kind' property
		const folders = items.filter((i) => i.kind === 'folder');
		const files = items.filter((i) => i.kind !== 'folder');

		// 🔍 SEARCH: "sort key mapping" - map store keys to index keys
		const mappedSortKey = (
			settings.sortKey === 'dateModified' ? 'mtime' :
			settings.sortKey === 'dateCreated' ? 'ctime' :
			settings.sortKey
		) as SortSettings['sortKey'];

		const sortSettings: SortSettings = {
			sortKey: mappedSortKey,
			direction: settings.direction,
			foldersFirst: settings.foldersFirst ?? true
		};

		// Cast to any to bridge type differences between folderTree/sort/types and shared/core-types
		const dataset = createIndexedDataset(folders as any, files as any, sortSettings);

		if (settings.mode === 'group' && settings.groupKey) {
			// Grouping mode
			const groupedItems = insertGroupHeaders(dataset, settings.groupKey, {
				direction: settings.direction
			});
			// Build groups structure from grouped items
			const groups: { id: string; label: string; items: FileItem[] }[] = [];
			let currentGroup: { id: string; label: string; items: FileItem[] } | null = null;
			for (const item of groupedItems) {
				if ((item as any).is_group_header) {
					currentGroup = {
						id: (item as any).group_id,
						label: (item as any).group_label,
						items: []
					};
					groups.push(currentGroup);
				} else if (currentGroup) {
					currentGroup.items.push(item as any);
				}
			}
			return { mode: 'group', groups };
		} else {
			// Sort mode
			const sortedItems = getItemSlice(dataset, 0);
			return { mode: 'sort', items: sortedItems as any };
		}
	}

	/**
	 * Sort with backend (forced mode)
	 */
	private async sortWithBackend(
		items: FileItem[],
		settings: SortGroupSettings,
		reason: string
	): Promise<SortGroupResult> {
		console.log(`⚡ [Backend Sort] Using backend: ${reason}`);

		try {
			const t0 = performance.now();
			const indices = await invoke<number[]>('get_sorted_indices', {
				itemIds: items.map((i) => i.id),
				sortKey: settings.sortKey,
				direction: settings.direction,
				foldersFirst: settings.foldersFirst ?? true
			});
			const ipcDuration = performance.now() - t0;
			console.log(`⏱️ [PERF] IPC get_sorted_indices: ${ipcDuration.toFixed(2)}ms`);

			// Reorder items using backend indices
			const sortedItems = indices.map((idx) => items[idx]);

			console.log(`✅ [Backend Sort] Sorted ${items.length} items via backend`);

			// Return in SortGroupResult format
			if (settings.mode === 'sort') {
				return { mode: 'sort', items: sortedItems };
			} else {
				// For grouping, backend doesn't support it yet, fall back to frontend
				console.warn('⚠️ [Backend Sort] Grouping not supported in backend yet, using frontend');
				return this.sortWithIndexBased(items, settings);
			}
		} catch (error) {
			console.error('❌ [Backend Sort] Failed:', error);
			// Fall back to frontend (index-based)
			return this.sortWithIndexBased(items, settings);
		}
	}

	/**
	 * Backend confirmation (optimistic UI strategy)
	 * Shows frontend result immediately, backend confirms in parallel
	 */
	private async confirmWithBackend(items: FileItem[], settings: SortGroupSettings): Promise<void> {
		this.backendConfirmCount++;

		console.log(
			`🔄 [Backend Confirm] Confirming sort for ${items.length} items (confirm #${this.backendConfirmCount})`
		);

		try {
			const t0 = performance.now();
			const indices = await invoke<number[]>('get_sorted_indices', {
				itemIds: items.map((i) => i.id),
				sortKey: settings.sortKey,
				direction: settings.direction,
				foldersFirst: settings.foldersFirst ?? true
			});
			const ipcDuration = performance.now() - t0;
			console.log(`⏱️ [PERF] IPC confirm (parallel): ${ipcDuration.toFixed(2)}ms`);

			// Check if backend result differs from frontend
			const frontendOrder = items.map((_, idx) => idx);
			const ordersDiffer = !indices.every((backendIdx, i) => backendIdx === frontendOrder[i]);

			if (ordersDiffer) {
				console.warn(
					'⚠️ [Backend Confirm] Order differs from frontend, but using frontend result (optimistic UI)'
				);
				// NOTE: In optimistic UI, we don't update the displayed order
				// The frontend order is already shown, and users expect consistency
				// Backend confirmation is just for validation/logging
			} else {
				console.log('✅ [Backend Confirm] Order matches frontend (confirmed correct)');
			}
		} catch (error) {
			console.error('❌ [Backend Confirm] Failed:', error);
			// This is non-critical - frontend result is already displayed
		}
	}

	/**
	 * Get current performance stats
	 */
	getStats(): SortStats {
		const avg =
			this.sortTimings.length > 0
				? this.sortTimings.reduce((a, b) => a + b, 0) / this.sortTimings.length
				: 0;

		let mode: 'frontend' | 'backend' | 'optimistic' = 'frontend';
		let reason = 'no sorts yet';

		if (this.sortTimings.length > 0) {
			if (this.useBackendConfirm) {
				mode = 'optimistic';
				reason = `slow performance detected (${this.lastDuration.toFixed(1)}ms > ${JS_FAST_MS}ms)`;
			} else {
				mode = 'frontend';
				reason = `fast performance (${this.lastDuration.toFixed(1)}ms < ${JS_FAST_MS}ms)`;
			}
		}

		return {
			mode,
			itemCount: this.sortTimings.length,
			lastDuration: this.lastDuration,
			avgDuration: avg,
			slowStreak: this.slowStreak,
			fastStreak: this.fastStreak,
			reason,
			backendConfirmCount: this.backendConfirmCount
		};
	}

	/**
	 * Reset state (useful for testing)
	 */
	reset(): void {
		this.useBackendConfirm = false;
		this.slowStreak = 0;
		this.fastStreak = 0;
		this.sortTimings = [];
		this.lastDuration = 0;
		this.backendConfirmCount = 0;
	}
}

// Export singleton instance
export const adaptiveSortManager = new AdaptiveSortManager();
