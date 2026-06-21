/**
 * Progressive Loader — 3-Tier Loading System
 *
 * Combines backend pagination + adaptive sorting for optimal UX
 *
 * STRATEGY:
 * Tier 1 (0-250):    Load + display ASAP (fast first paint)
 * Tier 2 (250-500):  Background load after 1s (cache for scroll)
 * Tier 3 (500-1000): Load on scroll (progressive reveal)
 *
 * FEATURES:
 * ✅ Backend pre-sorted (natural sort, folders-first)
 * ✅ Cancellable operations (cleanup on path change)
 * ✅ Scroll-based tier 3 loading
 * ✅ Integrates with AdaptiveSortManager
 *
 * No runes, no plugins, follows existing patterns
 */

import { invoke } from '$lib/tauri/ipc';
import type { FileItem } from '$lib/folderTree/sort/types';

// 3-Tier Configuration
const TIER_1_SIZE = 250; // Initial display (fast)
const TIER_2_SIZE = 250; // Background prefetch (1s delay)
const TIER_3_SIZE = 500; // Scroll-based loading

const TIER_2_DELAY_MS = 1000; // Wait 1s before loading tier 2

interface PaginatedListOptions {
	skip: number;
	take: number;
	sortKey?: string;
	direction?: string;
	foldersFirst?: boolean;
	opId?: string;
}

interface PaginatedListResult {
	items: FileItem[];
	total: number;
	hasMore: boolean;
}

interface LoadProgress {
	loaded: number;
	total: number;
	tier: 1 | 2 | 3 | 'complete';
}

type ProgressCallback = (progress: LoadProgress) => void;

class ProgressiveLoader {
	private currentOpId: string | null = null;
	private tier2Timeout: ReturnType<typeof setTimeout> | null = null;

	/**
	 * Load folder progressively (3 tiers)
	 *
	 * Usage:
	 * ```ts
	 * const loader = new ProgressiveLoader();
	 * const items = await loader.loadFolder('C:\\Data', {
	 *   sortKey: 'name',
	 *   direction: 'asc'
	 * }, (progress) => {
	 *   console.log(`Loaded ${progress.loaded}/${progress.total} (tier ${progress.tier})`);
	 * });
	 * ```
	 */
	async loadFolder(
		path: string,
		sortOptions: { sortKey?: string; direction?: string; foldersFirst?: boolean },
		onProgress?: ProgressCallback
	): Promise<FileItem[]> {
		// Cancel any previous operation
		this.cancel();

		// Generate unique operation ID
		this.currentOpId = `load-${Date.now()}`;
		const opId = this.currentOpId;

		const allItems: FileItem[] = [];

		try {
			// ✅ TIER 1: Load first 250 items (FAST - show immediately)
			console.log(`📂 [Progressive] Tier 1: Loading first ${TIER_1_SIZE} items from:`, path);
			const tier1 = await this.loadPage(path, {
				skip: 0,
				take: TIER_1_SIZE,
				sortKey: sortOptions.sortKey || 'name',
				direction: sortOptions.direction || 'asc',
				foldersFirst: sortOptions.foldersFirst ?? true,
				opId
			});

			if (this.currentOpId !== opId) {
				console.log('📂 [Progressive] Tier 1 cancelled');
				return []; // Operation was cancelled
			}

			allItems.push(...tier1.items);
			onProgress?.({ loaded: allItems.length, total: tier1.total, tier: 1 });

			// If that's all items, we're done
			if (!tier1.hasMore) {
				console.log(`📂 [Progressive] Complete: ${allItems.length} items (Tier 1 only)`);
				onProgress?.({ loaded: allItems.length, total: tier1.total, tier: 'complete' });
				return allItems;
			}

			// ✅ TIER 2: Load next 250 items (BACKGROUND - 1s delay)
			this.tier2Timeout = setTimeout(async () => {
				try {
					console.log(
						`📂 [Progressive] Tier 2: Loading items ${TIER_1_SIZE}-${TIER_1_SIZE + TIER_2_SIZE}`
					);
					const tier2 = await this.loadPage(path, {
						skip: TIER_1_SIZE,
						take: TIER_2_SIZE,
						sortKey: sortOptions.sortKey || 'name',
						direction: sortOptions.direction || 'asc',
						foldersFirst: sortOptions.foldersFirst ?? true,
						opId
					});

					if (this.currentOpId !== opId) {
						console.log('📂 [Progressive] Tier 2 cancelled');
						return;
					}

					allItems.push(...tier2.items);
					onProgress?.({ loaded: allItems.length, total: tier2.total, tier: 2 });

					if (!tier2.hasMore) {
						console.log(`📂 [Progressive] Complete: ${allItems.length} items (Tier 1+2)`);
						onProgress?.({ loaded: allItems.length, total: tier2.total, tier: 'complete' });
					} else {
						console.log(
							`📂 [Progressive] Tier 2 complete, ${tier2.total - allItems.length} items remaining for Tier 3`
						);
					}
				} catch (error) {
					console.error('📂 [Progressive] Tier 2 failed:', error);
				}
			}, TIER_2_DELAY_MS);

			return allItems;
		} catch (error) {
			console.error('📂 [Progressive] Load failed:', error);
			throw error;
		}
	}

	/**
	 * Load Tier 3 (on scroll)
	 *
	 * Call this when user scrolls near the end of displayed items
	 */
	async loadTier3(
		path: string,
		currentItemCount: number,
		sortOptions: { sortKey?: string; direction?: string; foldersFirst?: boolean },
		onProgress?: ProgressCallback
	): Promise<FileItem[]> {
		if (!this.currentOpId) {
			console.warn('📂 [Progressive] Tier 3 called but no active operation');
			return [];
		}

		const opId = this.currentOpId;

		try {
			console.log(
				`📂 [Progressive] Tier 3: Loading items ${currentItemCount}-${currentItemCount + TIER_3_SIZE}`
			);
			const tier3 = await this.loadPage(path, {
				skip: currentItemCount,
				take: TIER_3_SIZE,
				sortKey: sortOptions.sortKey || 'name',
				direction: sortOptions.direction || 'asc',
				foldersFirst: sortOptions.foldersFirst ?? true,
				opId
			});

			if (this.currentOpId !== opId) {
				console.log('📂 [Progressive] Tier 3 cancelled');
				return [];
			}

			onProgress?.({
				loaded: currentItemCount + tier3.items.length,
				total: tier3.total,
				tier: 3
			});

			if (!tier3.hasMore) {
				console.log(
					`📂 [Progressive] Complete: ${currentItemCount + tier3.items.length} items (All tiers)`
				);
				onProgress?.({
					loaded: currentItemCount + tier3.items.length,
					total: tier3.total,
					tier: 'complete'
				});
			}

			return tier3.items;
		} catch (error) {
			console.error('📂 [Progressive] Tier 3 failed:', error);
			return [];
		}
	}

	/**
	 * Cancel current loading operation
	 */
	cancel(): void {
		if (this.tier2Timeout) {
			clearTimeout(this.tier2Timeout);
			this.tier2Timeout = null;
		}

		if (this.currentOpId) {
			console.log('📂 [Progressive] Cancelling operation:', this.currentOpId);
			// Note: Backend cancellation is handled automatically by op_id cleanup
			this.currentOpId = null;
		}
	}

	/**
	 * Internal: Load a single page from backend
	 */
	private async loadPage(
		path: string,
		options: PaginatedListOptions
	): Promise<PaginatedListResult> {
		const result = await invoke<PaginatedListResult>('list_dir_paginated', {
			path,
			options
		});

		return result;
	}
}

// Export singleton instance
export const progressiveLoader = new ProgressiveLoader();

// Export types
export type { LoadProgress, ProgressCallback };
