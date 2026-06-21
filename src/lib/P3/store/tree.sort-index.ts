/** src\lib\P3\store\tree.sort-index.ts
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
 */

import type { FileItem } from '$lib/shared/core-types';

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
	items: FileItem[];
	groupKey: string;
	direction: 'asc' | 'desc';
	itemCount: number;
}
const _groupCache = new Map<string, GroupCacheEntry>();

function getCacheKey(rootPath: string): string {
	return rootPath.toLowerCase();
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
	folders: FileItem[];
	files: FileItem[];
	sortedIndices: number[];
	totalCount: number;
}

/**
 * Compute sort key value for an item
 */
function getSortKey(item: FileItem, sortKey: string): any {
	switch (sortKey) {
		case 'name':
			return item.name.toLowerCase();
		case 'size':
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
 */
export function createIndexedDataset(
	folders: FileItem[],
	files: FileItem[],
	settings: SortSettings,
	rootPath?: string
): IndexedDataset {
	const perfStart = performance.now();
	const totalCount = folders.length + files.length;

	if (totalCount === 0) {
		return { folders, files, sortedIndices: [], totalCount: 0 };
	}

	// Derive cache key from rootPath or first item path
	const cacheKey = getCacheKey(rootPath || folders[0]?.path || files[0]?.path || '__empty__');
	const cached = _sortCache.get(cacheKey);

	// ⚡ CACHE HIT: Check if we can reuse cached indices
	if (cached && cached.itemCount === totalCount) {
		if (cached.sortKey === settings.sortKey && cached.foldersFirst === settings.foldersFirst) {
			if (cached.direction === settings.direction) {
				// Cache hit - verbose log removed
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
				// console.log(`[P3 Index Sort] ⏱️ Reversed: ${perfElapsed.toFixed(2)}ms | ${totalCount} items`);
				return { folders, files, sortedIndices: reversed, totalCount };
			}
		}
	}

	// CACHE MISS: Full sort (silent)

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

	const perfElapsed = performance.now() - perfStart;
	// Silent: Created + cached in ${perfElapsed.toFixed(2)}ms | ${totalCount} items

	return { folders, files, sortedIndices, totalCount };
}

/**
 * Get slice of items from indexed dataset
 */
export function getItemSlice(dataset: IndexedDataset, start: number, end?: number): FileItem[] {
	const { folders, files, sortedIndices } = dataset;
	const folderCount = folders.length;

	const indicesSlice =
		end !== undefined ? sortedIndices.slice(start, end) : sortedIndices.slice(start);

	return indicesSlice.map((actualIndex) => {
		if (actualIndex < folderCount) {
			return folders[actualIndex];
		}
		return files[actualIndex - folderCount];
	});
}

/**
 * Get group ID and label for an item based on grouping key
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
			if (size === 0) return null;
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
			// console.log(`[P3 Index Sort] ⚡ Group Cache HIT (exact): ${cacheKey}`);
			return cached.items;
		} else {
			// console.log(`[P3 Index Sort] ⚡ Group Cache HIT (reverse): ${cacheKey}`);
			const reversed = reverseGroupedItems(cached.items);
			_groupCache.set(cacheKey, { items: reversed, groupKey, direction, itemCount: totalCount });
			const perfElapsed = performance.now() - perfStart;
			// console.log(`[P3 Index Sort] ⏱️ Group reversed: ${perfElapsed.toFixed(2)}ms | ${totalCount} items`);
			return reversed;
		}
	}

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
	// console.log(`[P3 Index Sort] ⏱️ Group headers inserted + cached: ${perfElapsed.toFixed(2)}ms | ${groupCount} groups`);

	return result;
}

/**
 * Reverse grouped items: reverse group order + items within each group
 */
function reverseGroupedItems(items: FileItem[]): FileItem[] {
	const groups: FileItem[][] = [];
	let currentGroup: FileItem[] = [];

	for (const item of items) {
		if ((item as any).is_group_header) {
			if (currentGroup.length > 0) groups.push(currentGroup);
			currentGroup = [item];
		} else {
			currentGroup.push(item);
		}
	}
	if (currentGroup.length > 0) groups.push(currentGroup);

	const reversed: FileItem[] = [];
	for (let i = groups.length - 1; i >= 0; i--) {
		const group = groups[i];
		const header = group[0];
		const groupItems = group.slice(1).reverse();
		reversed.push(header, ...groupItems);
	}

	return reversed;
}
