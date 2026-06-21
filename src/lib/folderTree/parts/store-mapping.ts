/**
====================================================================
FILE: src/lib/folderTree/parts/store-mapping.ts
LINES: 67
USED BY: src/lib/folderTree/parts/TreeNodeView.svelte | NOT USED (dead/legacy)
PURPOSE: Maps file/group sort keys and view modes to store equivalents for legacy TreeNodeView (P1)
TRIGGER: Imported by TreeNodeView.svelte, used for sort/group/view mapping
EVENT FLOW: UI → TreeNodeView → store-mapping → mapped keys → store
FUNCTIONS: mapSortKey, mapGroupKey, mapViewMode, mapIconSize
CRITICAL: Legacy only, not used in P2/P3, safe to delete if TreeNodeView unused
====================================================================
*/
import type {
	SortKey as StoreSortKey,
	GroupKey as StoreGroupKey
} from '$lib/P2/store/sortGroup.store';
import type {
	ViewMode as StoreViewMode,
	IconSize as StoreIconSize
} from '$lib/P2/store/view.store';
import type {
	SortKey as FileSortKey,
	GroupKey as FileGroupKey,
	ViewMode as FileViewMode,
	IconSize as FileIconSize
} from '$lib/shared/core-types';

// Map file group sort keys to existing store sort keys
export function mapSortKey(fileKey: FileSortKey): StoreSortKey {
	const keyMap: Record<FileSortKey, StoreSortKey> = {
		name: 'name',
		size: 'size',
		modifiedAt: 'dateModified',
		createdAt: 'dateCreated',
		type: 'type',
		extension: 'type', // fallback to type
		artist: 'authors', // map to authors
		album: 'tags', // map to tags
		duration: 'size', // fallback to size
		dateTaken: 'dateModified' // fallback to dateModified
	};
	return keyMap[fileKey] || 'name';
}

// Map file group keys to existing store group keys
export function mapGroupKey(fileKey: FileGroupKey): StoreGroupKey {
	const keyMap: Record<FileGroupKey, StoreGroupKey> = {
		none: 'name', // no grouping, use name as fallback
		type: 'type',
		extension: 'type',
		artist: 'authors',
		album: 'tags',
		year: 'dateModified',
		date: 'dateModified',
		author: 'authors'
	};
	return keyMap[fileKey] || 'name';
}

// Map file view modes to existing store view modes
export function mapViewMode(fileMode: FileViewMode): StoreViewMode {
	const modeMap: Record<FileViewMode, StoreViewMode> = {
		list: 'list',
		grid: 'grid',
		details: 'details',
		gallery: 'grid' // fallback to grid
	};
	return modeMap[fileMode] || 'list';
}

// Map file icon sizes to existing store icon sizes
export function mapIconSize(fileSize: FileIconSize): StoreIconSize {
	const sizeMap: Record<FileIconSize, StoreIconSize> = {
		small: 'small',
		medium: 'medium',
		large: 'large',
		xlarge: 'large' // fallback to large
	};
	return sizeMap[fileSize] || 'medium';
}
