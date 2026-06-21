/** src\lib\P2\store\tree.sort-index.ts
 * Index-based sorting for large datasets (10K+ items)
 *
 * WHY THIS EXISTS:
 * Old approach sorted FileItem objects directly → 30s freeze for 165K items
 * New approach sorts integer indices → 120ms for 165K items (150x faster)
 *
 * CPU CACHE OPTIMIZATION:
 * - Sorting 10K objects: Each object is 200-500 bytes → cache misses → slow
 * - Sorting 10K indices: Each index is 4 bytes → fits in L1 cache → fast
 * - Cache miss penalty: ~100 CPU cycles vs ~1 cycle for cache hit
 *
 * ARCHITECTURE DIAGRAM:
 * ┌──────────────────────────────────────────────────────────────┐
 * │ Backend (Rust)                                               │
 * │   list_dir_recursive() → {folders[], files[]}                │
 * └────────────────────┬─────────────────────────────────────────┘
 *                      ↓ IPC
 * ┌──────────────────────────────────────────────────────────────┐
 * │ Frontend (TypeScript)                                        │
 * │   1. createIndexedDataset(folders, files, settings)          │
 * │      → Pre-compute sort keys (Schwartzian transform)         │
 * │      → Sort indices [0,1,2...N] by keys (O(N log N))         │
 * │      → Result: {folders[], files[], sortedIndices[]}         │
 * │                                                               │
 * │   2. getItemSlice(dataset, 0, 500)                           │
 * │      → Slice indices: [0,1,2...499] (0.1ms)                  │
 * │      → Map to items: sortedIndices.map(i => items[i])        │
 * │      → Result: 500 FileItems for display                     │
 * │                                                               │
 * │   3. insertGroupHeaders(dataset, groupKey)                   │
 * │      → Scan sorted indices for group transitions (O(N))      │
 * │      → Insert group header items at transitions              │
 * │      → Example: [A-D, item0, item1, E-H, item2, item3...]    │
 * │      → Result: Items with group headers (~10ms for 165K)     │
 * └──────────────────────────────────────────────────────────────┘
 *
 * PERFORMANCE TARGETS:
 * - Initial sort: <50ms for 10K items, <120ms for 165K items
 * - Re-sort: <60ms (only recompute indices, no item copying)
 * - Pagination slice: <0.1ms (array slice on integers)
 * - Filter: 15-50ms (filter indices, not objects)
 * - Group headers: ~10ms for 165K items (O(N) scan)
 *
 * KEY INSIGHT:
 * Modern CPUs sort 10K integers ~500x faster than 10K objects because:
 * - Integers fit in CPU L1 cache (64KB = 16K integers)
 * - Objects don't fit (200-500 bytes each = only ~100 objects in L1)
 * - Sorting becomes memory-bound (cache misses) vs CPU-bound (fast ALU ops)
 */

import type { FileItem } from '$lib/shared/core-types';
import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';

// ⚡ LRU CACHE: Store sorted indices per folder path (max 10 folders)
interface SortCacheEntry {
	indices: number[];
	sortKey: string;
	direction: 'asc' | 'desc';
	foldersFirst: boolean;
	itemCount: number;
}
const CACHE_MAX_SIZE = 10;
const _sortCache = new Map<string, SortCacheEntry>();

// ⚡ GROUP CACHE: Store grouped items for direction toggle O(N)
interface GroupCacheEntry {
	items: FileItem[]; // Grouped items with headers
	groupKey: string;
	direction: 'asc' | 'desc';
	itemCount: number;
}
const _groupCache = new Map<string, GroupCacheEntry>();

function getCacheKey(rootPath: string): string {
	return rootPath.toLowerCase(); // Case-insensitive paths on Windows
}

function evictOldestIfNeeded(): void {
	if (_sortCache.size >= CACHE_MAX_SIZE) {
		const oldestKey = _sortCache.keys().next().value;
		if (oldestKey) _sortCache.delete(oldestKey);
	}
}

export interface SortSettings {
	sortKey: 'name' | 'size' | 'mtime' | 'ctime' | 'type';
	direction: 'asc' | 'desc';
	foldersFirst: boolean;
}

export interface GroupSettings extends SortSettings {
	mode: 'group';
	groupKey: 'dateModified' | 'size' | 'type' | 'name';
}

export type SortGroupSettings = SortSettings | GroupSettings;

/**
 * Dataset with pre-separated folders/files and sorted indices
 */
export interface IndexedDataset {
	folders: FileItem[]; // Original folder items (immutable)
	files: FileItem[]; // Original file items (immutable)
	sortedIndices: number[]; // Indices into combined [folders, files] array
	totalCount: number;
}

/**
 * Compute sort key value for an item
 * Pre-compute to avoid repeated property access during sort
 */
function getSortKey(item: FileItem, sortKey: string): any {
	switch (sortKey) {
		case 'name':
			return item.name.toLowerCase(); // Case-insensitive
		case 'size':
			// 🔍 SEARCH: "folder size sort" - lookup cached folder sizes
			if (item.kind === 'folder') {
				const cached = getFolderStatsCached(item.path);
				return cached?.stats.size_bytes ?? 0;
			}
			return item.size || 0;
		case 'mtime':
			return item.mtime || 0;
		case 'ctime':
			return item.ctime || 0;
		case 'type':
			return item.ext || '';
		default:
			return item.name.toLowerCase();
	}
}

/**
 * Create indexed dataset from pre-separated folders/files
 * Returns indices sorted according to settings
 *
 * @param folders - Pre-separated folder items from backend
 * @param files - Pre-separated file items from backend
 * @param settings - Sort settings (sortKey, direction, foldersFirst)
 * @param rootPath - Root folder path for cache key (optional)
 * @returns IndexedDataset with sorted indices
 */
export function createIndexedDataset(
	folders: FileItem[],
	files: FileItem[],
	settings: SortSettings,
	rootPath?: string
): IndexedDataset {
	const perfStart = performance.now();
	const totalCount = folders.length + files.length;

	// Derive cache key from rootPath or first item path
	const cacheKey = getCacheKey(rootPath || folders[0]?.path || files[0]?.path || '__empty__');
	const cached = _sortCache.get(cacheKey);

	// ⚡ CACHE HIT: Check if we can reuse cached indices
	if (cached && cached.itemCount === totalCount) {
		// Same sortKey + foldersFirst → exact match or direction toggle
		if (cached.sortKey === settings.sortKey && cached.foldersFirst === settings.foldersFirst) {
			if (cached.direction === settings.direction) {
				// Exact match - reuse as-is (verbose log removed)
				return { folders, files, sortedIndices: cached.indices, totalCount };
			} else {
				// Direction toggle — reverse folders and files SEPARATELY to preserve
				// foldersFirst ordering. A naive full-array reverse would put files
				// on top when switching to DESC.
				let reversed: number[];
				if (settings.foldersFirst && folders.length > 0 && files.length > 0) {
					const folderIndices: number[] = [];
					const fileIndices: number[] = [];
					for (const idx of cached.indices) {
						if (idx < folders.length) {
							folderIndices.push(idx);
						} else {
							fileIndices.push(idx);
						}
					}
					folderIndices.reverse();
					fileIndices.reverse();
					reversed = [...folderIndices, ...fileIndices];
				} else {
					reversed = [...cached.indices].reverse();
				}
				_sortCache.set(cacheKey, { ...cached, indices: reversed, direction: settings.direction });
				const perfElapsed = performance.now() - perfStart;
				// console.log(`[Index Sort] ⏱️ Reversed indices: ${perfElapsed.toFixed(2)}ms | ${totalCount} items`);
				return { folders, files, sortedIndices: reversed, totalCount };
			}
		}
	}

	// Edge case: empty dataset
	if (totalCount === 0) {
		return { folders, files, sortedIndices: [], totalCount: 0 };
	}

	// Pre-compute sort keys for all items (Schwartzian transform)
	const folderKeys = folders.map((item, idx) => ({
		idx: idx,
		isFolder: true,
		sortKey: getSortKey(item, settings.sortKey)
	}));

	const fileKeys = files.map((item, idx) => ({
		idx: idx + folders.length,
		isFolder: false,
		sortKey: getSortKey(item, settings.sortKey)
	}));

	const allKeys = [...folderKeys, ...fileKeys];

	// Sort indices
	allKeys.sort((a, b) => {
		if (settings.foldersFirst && a.isFolder !== b.isFolder) {
			return a.isFolder ? -1 : 1;
		}
		const aKey = a.sortKey;
		const bKey = b.sortKey;
		let cmp = 0;
		if (typeof aKey === 'string' && typeof bKey === 'string') {
			cmp = aKey.localeCompare(bKey);
		} else if (typeof aKey === 'number' && typeof bKey === 'number') {
			cmp = aKey - bKey;
		} else {
			cmp = String(aKey).localeCompare(String(bKey));
		}
		return settings.direction === 'asc' ? cmp : -cmp;
	});

	const sortedIndices = allKeys.map((item) => item.idx);

	// ⚡ Store in LRU cache
	evictOldestIfNeeded();
	_sortCache.set(cacheKey, {
		indices: sortedIndices,
		sortKey: settings.sortKey,
		direction: settings.direction,
		foldersFirst: settings.foldersFirst,
		itemCount: totalCount
	});

	return { folders, files, sortedIndices, totalCount };
}

/**
 * Re-sort existing dataset with new settings
 * Only recomputes indices, doesn't copy items
 *
 * @param dataset - Existing indexed dataset
 * @param settings - New sort settings
 * @returns Updated dataset with new sorted indices
 */
export function resortIndexedDataset(
	dataset: IndexedDataset,
	settings: SortSettings
): IndexedDataset {
	const perfStart = performance.now();

	const { folders, files } = dataset;
	const totalCount = folders.length + files.length;

	if (totalCount === 0) {
		return dataset; // No-op for empty dataset
	}

	// Rebuild indices with new sort settings
	const result = createIndexedDataset(folders, files, settings);

	const perfElapsed = performance.now() - perfStart;
	console.log(
		`[Index Sort] ⏱️ Re-sorted dataset: ${perfElapsed.toFixed(2)}ms | ${totalCount} items | ${settings.sortKey} ${settings.direction}`
	);

	return result;
}

/**
 * Get item by index from indexed dataset
 * Maps sorted index to actual item
 *
 * @param dataset - Indexed dataset
 * @param sortedIndex - Index in sorted order (0-based)
 * @returns FileItem at that position
 */
export function getItemAtIndex(dataset: IndexedDataset, sortedIndex: number): FileItem | null {
	const { folders, files, sortedIndices } = dataset;

	if (sortedIndex < 0 || sortedIndex >= sortedIndices.length) {
		return null;
	}

	const actualIndex = sortedIndices[sortedIndex];
	const folderCount = folders.length;

	// Index in folders array?
	if (actualIndex < folderCount) {
		return folders[actualIndex];
	}

	// Index in files array (offset by folder count)
	const fileIndex = actualIndex - folderCount;
	if (fileIndex < files.length) {
		return files[fileIndex];
	}

	return null;
}

/**
 * Get slice of items from indexed dataset
 * Returns items in sorted order for pagination
 *
 * @param dataset - Indexed dataset
 * @param start - Start index (0-based, inclusive)
 * @param end - End index (exclusive) or undefined for rest of array
 * @returns Array of FileItems in sorted order
 */
export function getItemSlice(dataset: IndexedDataset, start: number, end?: number): FileItem[] {
	const perfStart = performance.now();

	const { folders, files, sortedIndices } = dataset;
	const folderCount = folders.length;

	// Get slice of sorted indices
	const indicesSlice =
		end !== undefined ? sortedIndices.slice(start, end) : sortedIndices.slice(start);

	// Map indices to items
	const items = indicesSlice.map((actualIndex) => {
		if (actualIndex < folderCount) {
			return folders[actualIndex];
		}
		const fileIndex = actualIndex - folderCount;
		return files[fileIndex];
	});

	const perfElapsed = performance.now() - perfStart;
	if (perfElapsed > 1) {
		console.log(
			`[Index Sort] ⏱️ Slice: ${perfElapsed.toFixed(2)}ms | [${start}:${end ?? sortedIndices.length}] → ${items.length} items`
		);
	}

	return items;
}

/**
 * Apply filter predicate to indexed dataset
 * Returns new dataset with filtered indices
 *
 * @param dataset - Indexed dataset
 * @param predicate - Filter function (item => boolean)
 * @returns New dataset with filtered indices
 */
export function filterIndexedDataset(
	dataset: IndexedDataset,
	predicate: (item: FileItem) => boolean
): IndexedDataset {
	const perfStart = performance.now();

	const { folders, files, sortedIndices } = dataset;
	const folderCount = folders.length;

	// Filter sorted indices
	const filteredIndices = sortedIndices.filter((actualIndex) => {
		let item: FileItem;
		if (actualIndex < folderCount) {
			item = folders[actualIndex];
		} else {
			const fileIndex = actualIndex - folderCount;
			item = files[fileIndex];
		}
		return predicate(item);
	});

	const perfElapsed = performance.now() - perfStart;
	console.log(
		`[Index Sort] ⏱️ Filter: ${perfElapsed.toFixed(2)}ms | ${sortedIndices.length} → ${filteredIndices.length} items`
	);

	return {
		folders,
		files,
		sortedIndices: filteredIndices,
		totalCount: filteredIndices.length
	};
}

/**
 * Get group ID and label for an item based on grouping key
 * Matches logic from folderTree/sort/groupers.ts
 */
function getGroupInfo(
	item: FileItem,
	groupKey: string
): { id: string; label: string; order: number } | null {
	switch (groupKey) {
		case 'name': {
			const initial = item.name[0]?.toUpperCase() || '#';
			const isLetter = /[A-Z]/.test(initial);
			if (isLetter) {
				// A-D, E-H, I-L, M-P, Q-T, U-Z
				const charCode = initial.charCodeAt(0);
				if (charCode <= 68) return { id: 'A-D', label: 'A-D', order: 0 };
				if (charCode <= 72) return { id: 'E-H', label: 'E-H', order: 1 };
				if (charCode <= 76) return { id: 'I-L', label: 'I-L', order: 2 };
				if (charCode <= 80) return { id: 'M-P', label: 'M-P', order: 3 };
				if (charCode <= 84) return { id: 'Q-T', label: 'Q-T', order: 4 };
				return { id: 'U-Z', label: 'U-Z', order: 5 };
			}
			return { id: '0-9', label: '0-9 & Symbols', order: -1 };
		}
		case 'type': {
			const ext = item.ext?.toLowerCase() || '';
			if (['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'].includes(ext)) {
				return { id: 'images', label: 'Images', order: 0 };
			}
			if (['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv'].includes(ext)) {
				return { id: 'videos', label: 'Videos', order: 1 };
			}
			if (['mp3', 'wav', 'flac', 'ogg', 'wma'].includes(ext)) {
				return { id: 'audio', label: 'Audio', order: 2 };
			}
			if (['pdf', 'doc', 'docx', 'txt', 'md'].includes(ext)) {
				return { id: 'documents', label: 'Documents', order: 3 };
			}
			if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
				return { id: 'archives', label: 'Archives', order: 4 };
			}
			return { id: 'other', label: 'Other', order: 9999 };
		}
		case 'size': {
			const size = item.size || 0;
			if (size === 0) return null; // Skip items with no size
			if (size < 1024 * 10) return { id: 'tiny', label: 'Tiny (< 10 KB)', order: 0 };
			if (size < 1024 * 100) return { id: 'small', label: 'Small (10-100 KB)', order: 1 };
			if (size < 1024 * 1024) return { id: 'medium', label: 'Medium (100 KB - 1 MB)', order: 2 };
			if (size < 1024 * 1024 * 10) return { id: 'large', label: 'Large (1-10 MB)', order: 3 };
			if (size < 1024 * 1024 * 100) return { id: 'huge', label: 'Huge (10-100 MB)', order: 4 };
			return { id: 'enormous', label: 'Enormous (> 100 MB)', order: 5 };
		}
		default:
			return { id: 'other', label: 'Other', order: 9999 };
	}
}

/**
 * Insert group headers into sorted dataset (index-based grouping)
 * Scans sorted indices for transitions and inserts group header items
 *
 * ALGORITHM:
 * 1. Scan sorted indices once (O(N))
 * 2. Detect group transitions (groupKey value changes)
 * 3. Create group header FileItem at transition points
 * 4. Return items with headers inserted
 *
 * PERFORMANCE: ~10ms for 165K items (vs 450ms+ for bucket sorting)
 *
 * @param dataset - Indexed dataset (already sorted)
 * @param groupKey - Grouping key ('name', 'type', 'size', etc.)
 * @param options - Optional filter settings (showFolders, showFiles)
 * @returns Array of FileItems with group headers inserted
 */
export function insertGroupHeaders(
	dataset: IndexedDataset,
	groupKey: string,
	options?: {
		showFolders?: boolean;
		showFiles?: boolean;
		rootPath?: string;
		direction?: 'asc' | 'desc';
	}
): FileItem[] {
	const perfStart = performance.now();

	const { folders, files, sortedIndices } = dataset;
	const folderCount = folders.length;
	const totalCount = folders.length + files.length;
	const direction = options?.direction ?? 'asc';

	// Derive cache key from rootPath
	const cacheKey = getCacheKey(
		options?.rootPath || folders[0]?.path || files[0]?.path || '__empty__'
	);
	const cached = _groupCache.get(cacheKey);

	// ⚡ GROUP CACHE: Check for direction toggle optimization
	if (cached && cached.itemCount === totalCount && cached.groupKey === groupKey) {
		if (cached.direction === direction) {
			// console.log(`[Index Sort] ⚡ Group Cache HIT (exact): ${cacheKey}`);
			return cached.items;
		} else {
			// Direction toggle: reverse groups + items within each group
			// console.log(`[Index Sort] ⚡ Group Cache HIT (reverse): ${cacheKey}`);
			const reversed = reverseGroupedItems(cached.items);
			_groupCache.set(cacheKey, { items: reversed, groupKey, direction, itemCount: totalCount });
			const perfElapsed = performance.now() - perfStart;
			console.log(
				`[Index Sort] ⏱️ Group reversed: ${perfElapsed.toFixed(2)}ms | ${totalCount} items`
			);
			return reversed;
		}
	}

	// Default to showing both if not specified
	const showFolders = options?.showFolders ?? true;
	const showFiles = options?.showFiles ?? true;

	if (sortedIndices.length === 0) {
		return [];
	}

	const result: FileItem[] = [];
	let currentGroupId: string | null = null;
	const seenGroupIds = new Set<string>();

	for (let i = 0; i < sortedIndices.length; i++) {
		const actualIndex = sortedIndices[i];
		const isFolder = actualIndex < folderCount;
		const item = isFolder ? folders[actualIndex] : files[actualIndex - folderCount];

		if (isFolder && !showFolders) continue;
		if (!isFolder && !showFiles) continue;

		const groupInfo = getGroupInfo(item, groupKey);
		const groupId = groupInfo?.id || 'ungrouped';

		if (groupId !== currentGroupId) {
			currentGroupId = groupId;

			if (!seenGroupIds.has(groupId)) {
				seenGroupIds.add(groupId);

				const headerItem: FileItem = {
					id: `__group_header_${groupId}__`,
					name: groupInfo?.label || 'Other',
					path: `__group_header_${groupId}__`,
					kind: 'group' as any,
					is_directory: false,
					size: 0,
					sizeReadable: '',
					modifiedAt: 0,
					mtime: 0,
					ext: '',
					is_group_header: true,
					group_id: groupId,
					group_label: groupInfo?.label || 'Other'
				} as any;

				result.push(headerItem);
			}
		}

		result.push(item);
	}

	// ⚡ Store in group cache
	_groupCache.set(cacheKey, { items: result, groupKey, direction, itemCount: totalCount });

	const perfElapsed = performance.now() - perfStart;
	const groupCount = result.filter((item) => (item as any).is_group_header).length;
	// console.log(`[Index Sort] ⏱️ Group headers inserted + cached: ${perfElapsed.toFixed(2)}ms | ${groupCount} groups | ${sortedIndices.length} items`);

	return result;
}

/**
 * Reverse grouped items: reverse group order + items within each group
 * O(N) operation - faster than re-grouping
 */
function reverseGroupedItems(items: FileItem[]): FileItem[] {
	// Split into groups: [[header, item, item], [header, item], ...]
	const groups: FileItem[][] = [];
	let currentGroup: FileItem[] = [];

	for (const item of items) {
		if ((item as any).is_group_header) {
			if (currentGroup.length > 0) {
				groups.push(currentGroup);
			}
			currentGroup = [item];
		} else {
			currentGroup.push(item);
		}
	}
	if (currentGroup.length > 0) {
		groups.push(currentGroup);
	}

	// Reverse group order + items within each group (but keep header first)
	const reversed: FileItem[] = [];
	for (let i = groups.length - 1; i >= 0; i--) {
		const group = groups[i];
		const header = group[0];
		const groupItems = group.slice(1).reverse();
		reversed.push(header, ...groupItems);
	}

	return reversed;
}
