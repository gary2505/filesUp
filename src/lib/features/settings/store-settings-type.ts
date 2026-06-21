/**
 * Extended Settings Store
 * Manages persistence and reactivity for extended settings
 *
 * Uses localStorage for frontend-only settings (performance, UI)
 * Uses Tauri backend for cross-platform settings (base settings)
 */

import { writable, derived, get } from 'svelte/store';
import type {
	ExtendedSettings,
	PerformanceSettings,
	UISettings,
	PanelSettings,
	GroupingSettings
} from '$lib/features/settings/settings-type';
import { defaultExtendedSettings, mergeSettings } from '$lib/features/settings/settings-type';
import {
	loadSettings,
	saveSettings,
	getSetting,
	setSetting,
	type Settings
} from '$lib/features/settings/settings';
import { defaultSettings } from '$lib/features/settings/settings';

const STORAGE_KEY = 'extendedSettingsV2';
const SMART_DELETE_PROGRESS_KEY = 'smartDeleteProgress';

/**
 * Create writable stores for each settings category
 */
export const performanceSettings = writable<PerformanceSettings>(
	defaultExtendedSettings.performance
);
export const uiSettings = writable<UISettings>(defaultExtendedSettings.ui);
export const panelSettings = writable<PanelSettings>(defaultExtendedSettings.panels);
export const groupingSettings = writable<GroupingSettings>(defaultExtendedSettings.grouping);

/**
 * Smart Delete Progress Setting
 * When enabled: Show compact snackbar for small deletes, animated progress for large deletes
 * When disabled: Silent deletion for small operations (<50 items)
 */
export const smartDeleteProgress = writable<boolean>(true);

/**
 * Derived store combining all extended settings
 */
export const extendedSettings = derived(
	[performanceSettings, uiSettings, panelSettings, groupingSettings],
	([$perf, $ui, $panels, $grouping]) => ({
		performance: $perf,
		ui: $ui,
		panels: $panels,
		grouping: $grouping,
		version: '2.0.0',
		lastModified: Date.now()
	})
);

/**
 * Load extended settings from settings.ts persistence
 */
async function loadExtendedFromStorage(): Promise<Partial<ExtendedSettings>> {
	try {
		const parsed = await getSetting<Partial<ExtendedSettings>>(STORAGE_KEY, {});
		console.log('[ExtendedSettings] Loaded from settings.ts:', parsed);
		return parsed ?? {};
	} catch (error) {
		console.error('[ExtendedSettings] Failed to load from settings.ts:', error);
		return {};
	}
}

/**
 * Save extended settings to settings.ts persistence
 */
async function saveExtendedToStorage(settings: Partial<ExtendedSettings>): Promise<void> {
	try {
		const toSave = {
			performance: settings.performance || get(performanceSettings),
			ui: settings.ui || get(uiSettings),
			panels: settings.panels || get(panelSettings),
			grouping: settings.grouping || get(groupingSettings),
			version: '2.0.0',
			lastModified: Date.now()
		};

		await setSetting(STORAGE_KEY, toSave);
	} catch (error) {
		console.error('[ExtendedSettings] Failed to save to settings.ts:', error);
	}
}

/**
 * Initialize extended settings - load from storage and setup auto-save
 */
export async function initExtendedSettings(): Promise<void> {
	// Silent - initializing extended settings (startup noise)

	// Load from settings.ts
	const stored = await loadExtendedFromStorage();

	// Update stores with loaded values
	if (stored.performance) {
		performanceSettings.set({ ...defaultExtendedSettings.performance, ...stored.performance });
	}
	if (stored.ui) {
		uiSettings.set({ ...defaultExtendedSettings.ui, ...stored.ui });
	}
	if (stored.panels) {
		panelSettings.set({ ...defaultExtendedSettings.panels, ...stored.panels });
	}
	if (stored.grouping) {
		groupingSettings.set({ ...defaultExtendedSettings.grouping, ...stored.grouping });
	}

	// Load smartDeleteProgress from localStorage
	try {
		const smartDeleteValue = await getSetting<boolean>(SMART_DELETE_PROGRESS_KEY, true);
		smartDeleteProgress.set(Boolean(smartDeleteValue));
	} catch (err) {
		console.log('[ExtendedSettings] Using default smartDeleteProgress: true');
	}

	// Setup auto-save on changes
	let saveTimeout: ReturnType<typeof setTimeout> | null = null;

	const autoSave = () => {
		if (saveTimeout) clearTimeout(saveTimeout);
		saveTimeout = setTimeout(() => {
			void saveExtendedToStorage({
				performance: get(performanceSettings),
				ui: get(uiSettings),
				panels: get(panelSettings),
				grouping: get(groupingSettings)
			});
		}, 500); // Debounce saves by 500ms
	};

	performanceSettings.subscribe(autoSave);
	uiSettings.subscribe(autoSave);
	panelSettings.subscribe(autoSave);
	groupingSettings.subscribe(autoSave);

	// Auto-save smartDeleteProgress
	smartDeleteProgress.subscribe((value) => {
		void setSetting(SMART_DELETE_PROGRESS_KEY, Boolean(value));
	});

	// Silent - extended settings initialized (startup noise)
}

/**
 * Update smart delete progress setting
 */
export function updateSmartDeleteProgress(value: boolean): void {
	smartDeleteProgress.set(value);
	console.log('[Settings] ✅ Smart delete progress updated:', value);
}

/**
 * Update performance settings
 */
export function updatePerformanceSettings(updates: Partial<PerformanceSettings>): void {
	performanceSettings.update((current) => ({ ...current, ...updates }));
}

/**
 * Update UI settings
 */
export function updateUISettings(updates: Partial<UISettings>): void {
	uiSettings.update((current) => ({ ...current, ...updates }));
}

/**
 * Update panel settings
 */
export function updatePanelSettings(updates: Partial<PanelSettings>): void {
	panelSettings.update((current) => ({ ...current, ...updates }));
}

/**
 * Update grouping settings
 */
export function updateGroupingSettings(updates: Partial<GroupingSettings>): void {
	groupingSettings.update((current) => ({ ...current, ...updates }));
}

/**
 * Reset all extended settings to defaults
 */
export function resetExtendedSettings(): void {
	performanceSettings.set(defaultExtendedSettings.performance);
	uiSettings.set(defaultExtendedSettings.ui);
	panelSettings.set(defaultExtendedSettings.panels);
	groupingSettings.set(defaultExtendedSettings.grouping);

	void saveExtendedToStorage(defaultExtendedSettings);
	void setSetting(SMART_DELETE_PROGRESS_KEY, true);
	console.log('[ExtendedSettings] ✅ Reset to defaults');
}

/**
 * Export all settings (base + extended) for backup
 */
export async function exportAllSettings(): Promise<ExtendedSettings> {
	const baseSettings = await loadSettings();
	const extended = get(extendedSettings);

	return {
		...baseSettings,
		...extended
	};
}

/**
 * Import settings from backup
 */
export async function importAllSettings(settings: Partial<ExtendedSettings>): Promise<void> {
	// Save base settings to Tauri backend
	if (settings.confirmDeleteFiles !== undefined) {
		const baseSettings: Partial<Settings> = {
			confirmDeleteFiles: settings.confirmDeleteFiles,
			showHiddenFiles: settings.showHiddenFiles,
			showSystemFiles: settings.showSystemFiles,
			activeTabId: settings.activeTabId,
			theme: settings.theme,
			language: settings.language,
			autoSave: settings.autoSave,
			sidebarWidth: settings.sidebarWidth,
			panelLayout: settings.panelLayout,
			sortBy: settings.sortBy,
			sortOrder: settings.sortOrder,
			fontSize: settings.fontSize,
			iconSize: settings.iconSize,
			showIcons: settings.showIcons,
			confirmCopy: settings.confirmCopy,
			confirmMove: settings.confirmMove,
			confirmRename: settings.confirmRename,
			autoRefresh: settings.autoRefresh,
			checkUpdates: settings.checkUpdates
		};
		await saveSettings(baseSettings);
	}

	// Update extended settings
	if (settings.performance) updatePerformanceSettings(settings.performance);
	if (settings.ui) updateUISettings(settings.ui);
	if (settings.panels) updatePanelSettings(settings.panels);
	if (settings.grouping) updateGroupingSettings(settings.grouping);

	console.log('[ExtendedSettings] ✅ Imported settings');
}
