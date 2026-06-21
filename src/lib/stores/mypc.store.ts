// src/lib/stores/mypc.store.ts
import { writable, get } from 'svelte/store';
import type { MyPCItem } from '$lib/shared/core-types';
import { appSettings } from '$lib/features/settings/settings-store';
import { loadSettings, saveSettings } from '$lib/features/settings/settings';

const PINNED_KEY = 'mypc.pinned';
const EXPANDED_KEY = 'mypc.expanded';
const DRIVES_CACHE_KEY = 'mypc.drives.cache';
const DRIVES_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Default pinned folders - cross-platform system folders
const defaultPinned: MyPCItem[] = [
	{
		id: 'pin-desktop',
		label: 'Desktop',
		path: '%DESKTOP%',
		kind: 'pinned',
		removable: false,
		icon: 'desktop'
	},
	{
		id: 'pin-docs',
		label: 'Documents',
		path: '%DOCUMENTS%',
		kind: 'pinned',
		removable: false,
		icon: 'documents'
	},
	{
		id: 'pin-downloads',
		label: 'Downloads',
		path: '%DOWNLOADS%',
		kind: 'pinned',
		removable: false,
		icon: 'downloads'
	},
	{
		id: 'pin-music',
		label: 'Music',
		path: '%MUSIC%',
		kind: 'pinned',
		removable: false,
		icon: 'music'
	},
	{
		id: 'pin-pictures',
		label: 'Pictures',
		path: '%PICTURES%',
		kind: 'pinned',
		removable: false,
		icon: 'pictures'
	},
	{
		id: 'pin-videos',
		label: 'Videos',
		path: '%VIDEOS%',
		kind: 'pinned',
		removable: false,
		icon: 'videos'
	}
];

// Default expanded state for groups
const defaultExpanded = {
	'grp-pinned': true,
	'grp-thispc': true,
	'grp-network': false
};

// Reactive stores
export const pinned = writable<MyPCItem[]>(defaultPinned);
export const expanded = writable<Record<string, boolean>>(defaultExpanded);

// Session cache for drives to avoid repeated Tauri invokes
export const drivesCache = writable<{
	drives: MyPCItem[];
	lastUpdated: number;
	isLoading: boolean;
}>({
	drives: [],
	lastUpdated: 0,
	isLoading: false
});

// Store persistence with settings system integration
let persistenceInitialized = false;

async function initPersistence() {
	if (persistenceInitialized) return;

	try {
		// Use settings store for persistence
		const currentSettings = get(appSettings);

		// Load persisted pinned items (use indexing to access dynamic keys)
		const savedPinned = (currentSettings as any)[PINNED_KEY] || defaultPinned;
		const savedExpanded = (currentSettings as any)[EXPANDED_KEY] || {
			'grp-pinned': true,
			'grp-thispc': true,
			'grp-network': false
		};

		// Apply loaded data
		pinned.set(savedPinned);
		expanded.set(savedExpanded);

		// Subscribe to changes and persist them
		pinned.subscribe(async (items) => {
			if (persistenceInitialized) {
				await saveToSettings(PINNED_KEY, items);
			}
		});

		expanded.subscribe(async (state) => {
			if (persistenceInitialized) {
				await saveToSettings(EXPANDED_KEY, state);
			}
		});

		persistenceInitialized = true;
		console.log('[MyPC Store] Persistence initialized');
	} catch (error) {
		console.warn('[MyPC Store] Failed to initialize persistence:', error);
		// Use defaults if persistence fails
		pinned.set(defaultPinned);
		expanded.set({
			'grp-pinned': true,
			'grp-thispc': true,
			'grp-network': false
		});
		persistenceInitialized = true;
	}
}

async function saveToSettings(key: string, value: any) {
	try {
		const currentSettings = get(appSettings);
		const updatedSettings = {
			...currentSettings,
			[key]: value
		};

		// Update the store
		appSettings.set(updatedSettings);

		// Try to persist via settings system
		await saveSettings(updatedSettings);
	} catch (error) {
		console.warn(`[MyPC Store] Failed to save ${key}:`, error);
	}
}

async function initializePersistence() {
	if (persistenceInitialized) return;

	try {
		// Try to use the settings system first
		const settings = (await loadSettings()) as any; // Settings might not have our keys defined
		const savedPinned = settings[PINNED_KEY] || defaultPinned;
		const savedExpanded = settings[EXPANDED_KEY] || defaultExpanded;

		pinned.set(savedPinned);
		expanded.set(savedExpanded);

		// Set up automatic persistence using our helper function
		expanded.subscribe(async (v) => {
			await saveToSettings(EXPANDED_KEY, v);
		});

		pinned.subscribe(async (v) => {
			await saveToSettings(PINNED_KEY, v);
		});

		persistenceInitialized = true;
		console.log('[MyPC Store] Persistence initialized');
	} catch (error) {
		console.warn('[MyPC Store] Settings system unavailable, using defaults only:', error);
		pinned.set(defaultPinned);
		expanded.set(defaultExpanded);
		persistenceInitialized = true;
	}
}

/**
 * Toggle expanded state of a group (Quick Access, This PC, Network)
 */
export function toggleExpanded(id: string): void {
	const current = { ...get(expanded) };
	const beforeState = current[id];
	current[id] = !current[id];

	// 🔍🔍🔍 FULL AUDIT - MyPC Store toggleExpanded
	console.log('🔍🔍🔍 [AUDIT-MYPC-STORE] toggleExpanded', {
		timestamp: new Date().toISOString(),
		groupId: id,
		beforeExpanded: beforeState,
		afterExpanded: current[id],
		action: current[id] ? 'EXPAND' : 'COLLAPSE',
		fullExpandedState: current,
		allExpandedGroups: Object.keys(current).filter((key) => current[key])
	});

	expanded.set(current);
}

/**
 * Add a new item to pinned folders
 */
export function addPinned(item: Omit<MyPCItem, 'kind' | 'removable'>): void {
	const currentPinned = get(pinned);

	// Check if already pinned by path
	if (currentPinned.find((x) => x.path === item.path)) {
		return; // Already pinned
	}

	const newItem: MyPCItem = {
		...item,
		kind: 'pinned',
		removable: true,
		id: `pin-custom-${Date.now()}` // Generate unique ID
	};

	pinned.set([...currentPinned, newItem]);
}

/**
 * Remove a pinned item (only if removable)
 */
export function removePinned(id: string): void {
	const currentPinned = get(pinned);
	pinned.set(
		currentPinned.filter((item) => {
			// Keep if ID doesn't match OR if it's not removable (system folders)
			return item.id !== id || !item.removable;
		})
	);
}

/**
 * Load pinned items from persistent storage
 */
export async function loadPinnedFromStorage(): Promise<void> {
	try {
		// TODO: Implement when settings system is ready
		// const stored = await loadSetting(PINNED_KEY, defaultPinned);
		// pinned.set(stored);

		// For now, use defaults
		pinned.set(defaultPinned);
	} catch (error) {
		console.error('Failed to load pinned folders:', error);
		pinned.set(defaultPinned);
	}
}

/**
 * Load expanded state from persistent storage
 */
export async function loadExpandedFromStorage(): Promise<void> {
	try {
		// TODO: Implement when settings system is ready
		// const stored = await loadSetting(EXPANDED_KEY, defaultExpanded);
		// expanded.set(stored);

		// For now, use defaults
		expanded.set(defaultExpanded);
	} catch (error) {
		console.error('Failed to load expanded state:', error);
		expanded.set(defaultExpanded);
	}
}

/**
 * Initialize MyPC store data with persistence and drive caching
 */
export async function initMyPCStore(): Promise<void> {
	console.log('[MyPC Store] Initializing...');

	await Promise.all([initPersistence(), loadDrivesWithCache()]);

	console.log('[MyPC Store] Initialization complete');
}

/**
 * Load drives with session caching
 */
export async function loadDrivesWithCache(forceRefresh = false): Promise<MyPCItem[]> {
	const cache = get(drivesCache);
	const now = Date.now();

	// Return cached drives if still valid and not forcing refresh
	if (!forceRefresh && cache.drives.length > 0 && now - cache.lastUpdated < DRIVES_CACHE_TTL) {
		console.log('[MyPC Store] Using cached drives');
		return cache.drives;
	}

	// Prevent multiple simultaneous loads
	if (cache.isLoading) {
		console.log('[MyPC Store] Drive loading already in progress');
		return cache.drives;
	}

	try {
		drivesCache.update((c) => ({ ...c, isLoading: true }));
		console.log('[MyPC Store] Loading drives from Tauri...');

		const { getDrives } = await import('$lib/tauri/mypc');
		const drives = await getDrives();

		drivesCache.set({
			drives,
			lastUpdated: now,
			isLoading: false
		});

		console.log(`[MyPC Store] Loaded ${drives.length} drives`);
		return drives;
	} catch (error) {
		console.error('[MyPC Store] Failed to load drives:', error);

		drivesCache.update((c) => ({ ...c, isLoading: false }));

		// Return cached drives if available, otherwise empty array
		return cache.drives;
	}
}

/**
 * Refresh drives cache (useful for hot-plug detection)
 */
export async function refreshDrives(): Promise<MyPCItem[]> {
	console.log('[MyPC Store] Refreshing drives cache...');
	return loadDrivesWithCache(true);
}

/**
 * Get cached drives without loading
 */
export function getCachedDrives(): MyPCItem[] {
	return get(drivesCache).drives;
}

/**
 * Check if drives cache is stale
 */
export function isDrivesCacheStale(): boolean {
	const cache = get(drivesCache);
	const now = Date.now();
	return cache.drives.length === 0 || now - cache.lastUpdated > DRIVES_CACHE_TTL;
}

/**
 * Check if a group is expanded
 */
export function isExpanded(groupId: string): boolean {
	const currentExpanded = get(expanded);
	return currentExpanded[groupId] ?? false;
}

/**
 * Get current pinned items
 */
export function getPinnedItems(): MyPCItem[] {
	return get(pinned);
}

/**
 * Get system (non-removable) pinned items
 */
export function getSystemPinnedItems(): MyPCItem[] {
	return get(pinned).filter((item) => !item.removable);
}

/**
 * Get user-added (removable) pinned items
 */
export function getUserPinnedItems(): MyPCItem[] {
	return get(pinned).filter((item) => item.removable);
}
