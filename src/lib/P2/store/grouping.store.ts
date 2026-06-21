/**
 * ====================================================================
 * FilesUP - Column Grouping Store (Improved)
 * ====================================================================
 *
 * PURPOSE: Manage dynamic grouping buckets for table columns
 * USED BY: TableHeaders chevron menus, filtering logic
 *
 * FEATURES:
 * - Fetch dynamic buckets from backend based on folder contents
 * - Cache buckets per folder+column to avoid redundant backend calls
 * - Deduplicate concurrent fetches for the same key
 * - Track active bucket filters for each column
 * - Integrate cleanly with existing logging + UI
 *
 * ====================================================================
 */

import { writable, derived, get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('GroupingStore');
const SCOPE = 'store' as const;

// ========== TYPES ==========

export type GroupColumn = 'name' | 'dateModified' | 'size' | 'type';

export interface GroupBucket {
	id: string;
	label: string;
	order: number;
	count: number;
}

export interface ColumnGroupState {
	column: GroupColumn;
	activeBuckets: Set<string>; // IDs of checked buckets
	isActive: boolean; // Whether any filters are active
}

interface BucketCache {
	[key: string]: GroupBucket[]; // key = `${folderPath}:${column}`
}

type BucketCacheKey = string;

// ========== STORES & INTERNAL STATE ==========

const bucketCache = writable<BucketCache>({});
const activeFilters = writable<Map<GroupColumn, Set<string>>>(new Map());

// In-flight requests to dedupe concurrent fetches for the same key
const inflightRequests = new Map<BucketCacheKey, Promise<GroupBucket[]>>();

function makeKey(folderPath: string, column: GroupColumn): BucketCacheKey {
	return `${folderPath}:${column}`;
}

// Derived store to check if any grouping is active
export const hasActiveGrouping = derived(activeFilters, ($activeFilters) => {
	for (const buckets of $activeFilters.values()) {
		if (buckets.size > 0) return true;
	}
	return false;
});

// ========== FETCHING BUCKETS ==========

/**
 * Fetch dynamic buckets for a column from backend.
 * - Uses cache to avoid redundant calls across interactions.
 * - Uses inflightRequests to dedupe concurrent calls for the same key.
 */
export async function fetchGroupBuckets(
	folderPath: string,
	column: GroupColumn,
	onlyFiles?: boolean
): Promise<GroupBucket[]> {
	if (!folderPath) {
		log.warn?.(SCOPE, 'fetchGroupBuckets', 'Called with empty folderPath', { column });
		return [];
	}

	const cacheKey = makeKey(folderPath, column);
	const cache = get(bucketCache);

	// 1) Cache hit → immediate return
	if (cache[cacheKey]) {
		log.debug(SCOPE, 'fetchGroupBuckets', 'Using cached buckets', { folderPath, column });
		return cache[cacheKey];
	}

	// 2) In-flight hit → share the same Promise
	const existingPromise = inflightRequests.get(cacheKey);
	if (existingPromise) {
		log.debug(SCOPE, 'fetchGroupBuckets', 'Joining in-flight request', { folderPath, column });
		return existingPromise;
	}

	log.debug(SCOPE, 'fetchGroupBuckets', 'Fetching buckets from backend', { folderPath, column });

	// 3) Create new in-flight request
	const requestPromise = (async () => {
		try {
			// ✅ For size column, pass folder sizes from cache
			let folderSizes: Record<string, number> | undefined;
			if (column === 'size') {
				const { getCached } = await import('$lib/folderTree/properties/folder-stats-cache');
				const { tree } = await import('$lib/P2/store/tree.store');
				const treeState = tree.get();
				folderSizes = {};
				for (const item of treeState.rootItems || []) {
					if (item.kind === 'folder') {
						const cached = getCached(item.path);
						if (cached?.stats?.size_bytes != null) {
							folderSizes[item.path] = cached.stats.size_bytes;
						}
					}
				}
			}

			log.debug(SCOPE, 'fetchGroupBuckets', 'Invoking backend', {
				folderPath,
				column,
				folderSizesCount: folderSizes ? Object.keys(folderSizes).length : 0
			});

			const buckets = await invoke<GroupBucket[]>('get_group_buckets', {
				folderPath,
				column,
				onlyFiles: onlyFiles ?? false,
				folderSizes
			});

			bucketCache.update((c) => ({
				...c,
				[cacheKey]: buckets
			}));

			log.debug(SCOPE, 'fetchGroupBuckets', 'Fetched buckets', {
				folderPath,
				column,
				count: buckets.length
			});

			return buckets;
		} catch (error) {
			log.error(SCOPE, 'fetchGroupBuckets', 'Failed to fetch buckets', {
				folderPath,
				column,
				errorMessage: error instanceof Error ? error.message : String(error),
				errorStack: error instanceof Error ? error.stack : undefined,
				error
			});

			// Cache empty result to avoid hammering backend in a broken state
			bucketCache.update((c) => ({
				...c,
				[cacheKey]: []
			}));

			return [];
		} finally {
			inflightRequests.delete(cacheKey);
		}
	})();

	inflightRequests.set(cacheKey, requestPromise);
	return requestPromise;
}

/**
 * Clear cache for a specific folder or all folders.
 * Also clears matching in-flight requests for that folder.
 */
export function clearBucketCache(folderPath?: string) {
	if (folderPath) {
		const prefix = `${folderPath}:`;

		bucketCache.update((cache) => {
			const newCache = { ...cache };
			for (const key of Object.keys(newCache)) {
				if (key.startsWith(prefix)) {
					delete newCache[key];
				}
			}
			return newCache;
		});

		// Clear in-flight for this folder as well
		for (const key of [...inflightRequests.keys()]) {
			if (key.startsWith(prefix)) {
				inflightRequests.delete(key);
			}
		}

		log.debug(SCOPE, 'clearBucketCache', 'Cleared cache for folder', { folderPath });
	} else {
		bucketCache.set({});
		inflightRequests.clear();
		log.debug(SCOPE, 'clearBucketCache', 'Cleared all bucket cache');
	}
}

// ========== FILTER CACHE ==========
// 🔍 SEARCH: "filter cache optimization" - cache getColumnFilters results
let filterCache = new Map<string, { filters: Set<string>; version: number }>();
let filterVersion = 0;

function invalidateFilterCache() {
	filterVersion++;
	filterCache.clear();
}

// ========== FILTER MANAGEMENT ==========

/**
 * Set active bucket filters for a column.
 * Use this when you want to apply an externally built Set of bucket IDs.
 */
export function setColumnFilters(column: GroupColumn, bucketIds: Set<string>) {
	activeFilters.update((filters) => {
		const newFilters = new Map(filters);
		if (bucketIds.size > 0) {
			// Store a copy to avoid external mutation
			newFilters.set(column, new Set(bucketIds));
		} else {
			newFilters.delete(column);
		}
		invalidateFilterCache(); // Invalidate cache on change
		return newFilters;
	});

	log.debug(SCOPE, 'setColumnFilters', 'Updated column filters', {
		column,
		bucketIds: Array.from(bucketIds)
	});
}

/**
 * Toggle a single bucket filter.
 * This is the main path used by HeaderChevronMenu checkbox clicks.
 */
export function toggleBucketFilter(column: GroupColumn, bucketId: string) {
	activeFilters.update((filters) => {
		const newFilters = new Map(filters);
		const current = newFilters.get(column) ?? new Set<string>();

		if (current.has(bucketId)) {
			current.delete(bucketId);
		} else {
			current.add(bucketId);
		}

		if (current.size > 0) {
			newFilters.set(column, current);
		} else {
			newFilters.delete(column);
		}

		invalidateFilterCache(); // Invalidate cache on change

		return newFilters;
	});

	const updatedFilters = get(activeFilters).get(column) || new Set();
	// console.log('[grouping.store] 🔄 TOGGLE FILTER:', { column, bucketId, nowActive: updatedFilters.has(bucketId), allActiveFilters: Array.from(updatedFilters) });

	log.debug(SCOPE, 'toggleBucketFilter', 'Toggled bucket filter', { column, bucketId });
}

/**
 * Clear all filters for a single column.
 */
export function clearColumnFilters(column: GroupColumn) {
	activeFilters.update((filters) => {
		const newFilters = new Map(filters);
		newFilters.delete(column);
		return newFilters;
	});

	log.debug(SCOPE, 'clearColumnFilters', 'Cleared column filters', { column });
}

/**
 * Clear all filters for all columns.
 */
export function clearAllFilters() {
	activeFilters.set(new Map());
	invalidateFilterCache(); // Invalidate cache on clear
	log.debug(SCOPE, 'clearAllFilters', 'Cleared all filters');
}

/**
 * Get active filters for a column.
 * NOTE: Returns a *copy* of the Set so callers can't mutate store internals.
 * ⚡ OPTIMIZED: Cached to prevent redundant get() calls per render
 */
export function getColumnFilters(column: GroupColumn): Set<string> {
	const cacheKey = `${column}:${filterVersion}`;
	const cached = filterCache.get(cacheKey);

	if (cached) {
		return new Set(cached.filters); // Return copy to prevent mutation
	}

	const filters = get(activeFilters);
	const columnFilters = filters.get(column);
	const result = columnFilters ? new Set(columnFilters) : new Set<string>();

	// Cache the result
	filterCache.set(cacheKey, { filters: result, version: filterVersion });

	return new Set(result); // Return copy
}

/**
 * Check if a column has active filters.
 */
export function hasColumnFilters(column: GroupColumn): boolean {
	const filters = get(activeFilters);
	const columnFilters = filters.get(column);
	return !!columnFilters && columnFilters.size > 0;
}

// ========== EXPORT RAW STORES (optional: for debug UI) ==========

export { bucketCache, activeFilters };
