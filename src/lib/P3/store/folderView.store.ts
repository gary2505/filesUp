/**
 * Per-folder view memory store
 * Remembers user's complete view preferences for each folder
 */
import { writable } from 'svelte/store';
import type { ViewMode, IconSize } from './view.store';
import type { SortKey, GroupKey, Direction } from './sortGroup.store';
import { getSetting, setSetting } from '$lib/features/settings/settings';

// Complete folder view preferences
export interface FolderViewPreferences {
	// View settings
	viewMode: ViewMode;
	iconSize: IconSize;

	// Sort/Group settings
	sortGroupMode: 'sort' | 'group';
	sortKey: SortKey;
	groupKey: GroupKey;
	direction: Direction;

	// Metadata
	savedAt: number; // timestamp
}

// Key is a normalized absolute path string
type FolderViewMap = Record<string, FolderViewPreferences>;
const STORAGE_KEY = 'p3FolderViewsV2'; // Updated version

// ——— Bulletproof localStorage functions ———
function validateFolderViewMap(parsed: any): FolderViewMap {
	try {
		if (parsed && typeof parsed === 'object') {
			// Validate that each entry has the correct structure
			const validated: FolderViewMap = {};
			for (const [path, prefs] of Object.entries(parsed)) {
				if (isValidFolderViewPreferences(prefs)) {
					validated[path] = prefs as FolderViewPreferences;
				}
			}
			return validated;
		}
	} catch (error) {
		console.warn('[FolderViewStore] Failed to load folder views:', error);
	}
	return {};
}

function isValidFolderViewPreferences(obj: any): boolean {
	if (!obj || typeof obj !== 'object') return false;

	const validViewModes = ['grid', 'list', 'details'];
	const validIconSizes = ['small', 'medium', 'large'];
	const validSortGroupModes = ['sort', 'group'];
	const validSortKeys = [
		'name',
		'dateModified',
		'size',
		'type',
		'dateCreated',
		'tags',
		'authors',
		'title'
	];
	const validDirections = ['asc', 'desc'];

	return (
		validViewModes.includes(obj.viewMode) &&
		validIconSizes.includes(obj.iconSize) &&
		validSortGroupModes.includes(obj.sortGroupMode) &&
		validSortKeys.includes(obj.sortKey) &&
		validSortKeys.includes(obj.groupKey) &&
		validDirections.includes(obj.direction) &&
		typeof obj.savedAt === 'number'
	);
}

async function saveFolderViews(map: FolderViewMap): Promise<void> {
	try {
		await setSetting(STORAGE_KEY, map);
		console.log('[FolderViewStore] Saved folder views:', Object.keys(map).length, 'folders');
	} catch (error) {
		console.warn('[FolderViewStore] Failed to save folder views (non-critical):', error);
	}
}

// ——— Store implementation ———
const initial: FolderViewMap = {};
const { subscribe, set, update } = writable<FolderViewMap>(initial);
let persistEnabled = false;

void (async () => {
	try {
		const loaded = await getSetting<FolderViewMap>(STORAGE_KEY, {});
		set(validateFolderViewMap(loaded));
	} catch (error) {
		console.warn('[FolderViewStore] Failed to hydrate from settings.ts:', error);
		set({});
	} finally {
		persistEnabled = true;
	}
})();

export const folderViewStore = {
	subscribe,

	// Set complete view preferences for a specific folder
	setPreferences(folderPath: string, preferences: Omit<FolderViewPreferences, 'savedAt'>) {
		const validViewModes: ViewMode[] = ['grid', 'list', 'details'];
		const validIconSizes: IconSize[] = ['small', 'medium', 'large'];
		const validSortGroupModes = ['sort', 'group'];
		const validSortKeys: SortKey[] = [
			'name',
			'dateModified',
			'size',
			'type',
			'dateCreated',
			'tags',
			'authors',
			'title'
		];
		const validDirections: Direction[] = ['asc', 'desc'];

		// Validate input
		if (
			!validViewModes.includes(preferences.viewMode) ||
			!validIconSizes.includes(preferences.iconSize) ||
			!validSortGroupModes.includes(preferences.sortGroupMode) ||
			!validSortKeys.includes(preferences.sortKey) ||
			!validSortKeys.includes(preferences.groupKey) ||
			!validDirections.includes(preferences.direction)
		) {
			console.warn('[FolderViewStore] Invalid preferences:', preferences);
			return;
		}

		update((map) => {
			const existing = map[folderPath];

			// Shallow compare before writing to storage
			if (
				existing &&
				existing.viewMode === preferences.viewMode &&
				existing.iconSize === preferences.iconSize &&
				existing.sortGroupMode === preferences.sortGroupMode &&
				existing.sortKey === preferences.sortKey &&
				existing.groupKey === preferences.groupKey &&
				existing.direction === preferences.direction
			) {
				// No changes, skip update
				return map;
			}

			const fullPreferences: FolderViewPreferences = {
				...preferences,
				savedAt: Date.now()
			};
			const newMap = { ...map, [folderPath]: fullPreferences };
			if (persistEnabled) {
				queueMicrotask(() => {
					void saveFolderViews(newMap);
				});
			}
			console.log(
				'[FolderViewStore] Set preferences for folder:',
				folderPath,
				'→',
				fullPreferences
			);
			return newMap;
		});
	},

	// Legacy method - set only view mode (for backward compatibility)
	setViewMode(folderPath: string, mode: ViewMode) {
		const existing = this.getPreferences(folderPath);
		if (existing) {
			// Update existing preferences
			this.setPreferences(folderPath, { ...existing, viewMode: mode });
		} else {
			// Create new preferences with defaults
			this.setPreferences(folderPath, {
				viewMode: mode,
				iconSize: 'medium',
				sortGroupMode: 'sort',
				sortKey: 'name',
				groupKey: 'dateModified',
				direction: 'asc'
			});
		}
	},

	// Get complete preferences for a specific folder
	getPreferences(folderPath: string): FolderViewPreferences | undefined {
		let result: FolderViewPreferences | undefined;
		// Synchronous snapshot
		const unsubscribe = subscribe((map) => {
			result = map[folderPath];
		});
		unsubscribe();
		return result;
	},

	// Legacy method - get only view mode (for backward compatibility)
	getViewMode(folderPath: string): ViewMode | undefined {
		const prefs = this.getPreferences(folderPath);
		return prefs?.viewMode;
	},

	// Remove remembered view for a folder
	remove(folderPath: string) {
		update((map) => {
			const newMap = { ...map };
			delete newMap[folderPath];
			if (persistEnabled) {
				queueMicrotask(() => {
					void saveFolderViews(newMap);
				});
			}
			console.log('[FolderViewStore] Removed view for folder:', folderPath);
			return newMap;
		});
	},

	// Clear all remembered views
	clear() {
		set({});
		if (persistEnabled) {
			void setSetting(STORAGE_KEY, {});
		}
		console.log('[FolderViewStore] Cleared all folder views');
	},

	// Get all remembered folders
	getAllFolders(): string[] {
		let result: string[] = [];
		const unsubscribe = subscribe((map) => {
			result = Object.keys(map);
		});
		unsubscribe();
		return result;
	}
};
