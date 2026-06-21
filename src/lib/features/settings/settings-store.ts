/**
====================================================================
FILE: src/lib/features/settings/settings-store.ts
LINES: ~250
USED BY: Many components and services (P1, folderTree, features, shared, system) for settings access
PURPOSE: Provides reactive Svelte stores for app settings with persistence and cross-platform support.
TRIGGER: Imported by components and services during app initialization and runtime.
EVENT FLOW: Settings loaded on app start → stores updated → components react → settings saved on changes
FUNCTIONS: initializeSettings, appSettings store, individual setting stores, update functions
CRITICAL:
- Load settings before app ready to prevent undefined behavior
- Keep stores in sync with persistent storage
- Handle Tauri vs web platform differences
====================================================================
*/
// Settings store for cross-platform persistent storage
// This file provides reactive Svelte stores for the settings system
import { writable, get } from 'svelte/store';
import {
	loadSettings,
	saveSettings,
	getSetting,
	setSetting,
	getActiveTab,
	setActiveTab,
	getTheme,
	setTheme,
	type AppSettings,
	defaultSettings
} from '$lib/features/settings/settings';
import { setLang } from '$lib/features/languages/i18n';
import { llog } from '$lib/system/logging/llog';
import { globalIsTauri } from '$lib/stores/platform-store';
import { activeTabId } from '$lib/features/tabs/active-tab-store';
import { log, systemDebugLevelToLogLevel } from '$lib/system/logging/log-srvice';
import { dirCache } from '$lib/folderTree/cache/dirCache';

// Create reactive stores for settings
export const appSettings = writable<AppSettings>(defaultSettings);

// Wire settings to logging system (replaces loggingBridge.ts)
appSettings.subscribe((settings) => {
	const level = systemDebugLevelToLogLevel(settings.systemDebugLevel);
	log.configure({
		level,
		telemetryEnabled: settings.telemetryEnabled ?? true
	});

	if (import.meta.env.DEV) {
		// eslint-disable-next-line no-console
		console.debug('[settings] logging config updated from settings', {
			systemDebugLevel: settings.systemDebugLevel,
			level,
			telemetryEnabled: settings.telemetryEnabled
		});
	}
});

// Individual setting stores for commonly used values
// Note: activeTabId is imported from activeTab.store.ts to avoid duplication
export { activeTabId }; // Re-export for convenience
export const currentTheme = writable<string>('light');
export const fontFamily = writable<string>('system-ui');
export const fontSize = writable<string>('medium'); // Font size preset (e.g., 'xs', 'small', 'medium', 'large', 'xl')
export const showHiddenFiles = writable<boolean>(false);
export const confirmDeleteFiles = writable<boolean>(true);
export const showRowInlineActions = writable<boolean>(defaultSettings.showRowInlineActions);
export const smartPrimaryRowAction = writable<boolean>(defaultSettings.smartPrimaryRowAction);
export const showP2AutoExpandMenu = writable<boolean>(true); // P2: Auto-expand kebab menu on hover

// Flag to prevent circular updates
let isUpdating = false;

// 🔍 SEARCH: "settings initialized guard" - prevents auto-save before first successful load
// CRITICAL for next agent:
// 1) MUST be false until initializeSettings() succeeds — subscriber must NOT auto-save before that
// 2) Prevents saving defaultSettings (theme:'light') over the user's persisted theme on early module init
// 3) Never set this to true in the catch/failure path
let settingsLoaded = false;

/**
 * Initialize settings system - loads from file and updates stores
 */
export async function initializeSettings() {
	if (!globalIsTauri) {
		console.log('[Settings Store] Not in Tauri environment, using defaults');
		return;
	}

	try {
		llog('SETTINGS', 'INIT_START', '', 'initializeSettings called');
		await loadSettings();
		const settings = await loadSettings();

		// 🔍 SEARCH: "theme-boot-load" - apply persisted theme to DOM immediately on settings load
		// Update all stores
		isUpdating = true;
		appSettings.set(settings);
		activeTabId.set(settings.activeTabId);
		currentTheme.set(settings.theme);
		llog('SETTINGS', 'INIT_LANGUAGE', settings.language ?? '', `language from disk=${settings.language}`);
		fontFamily.set(settings.fontFamily || 'system-ui');
		fontSize.set(settings.fontSize || 'medium');
		showHiddenFiles.set(settings.showHiddenFiles);
		confirmDeleteFiles.set(settings.confirmDeleteFiles ?? true);
		showRowInlineActions.set(settings.showRowInlineActions ?? defaultSettings.showRowInlineActions);
		smartPrimaryRowAction.set(
			settings.smartPrimaryRowAction ?? defaultSettings.smartPrimaryRowAction
		);
		isUpdating = false;
		settingsLoaded = true;

		// Apply persisted theme to DOM
		if (typeof document !== 'undefined') {
			document.documentElement.setAttribute('data-theme', settings.theme);
			document.body.setAttribute('data-theme', settings.theme);
		}

		console.log('[Settings Store] Loaded settings:', settings);
	} catch (error) {
		console.error('[Settings Store] Failed to initialize settings:', error);
		// 🔍 SEARCH: "theme init fallback guard" - prevent auto-save subscriber from overwriting persisted settings
		// CRITICAL for next agent:
		// 1) isUpdating MUST wrap this set — without it the subscriber fires and saves defaults (theme:'light') to disk
		// 2) This was overwriting the user's dark theme on every reload when Tauri wasn't ready yet
		// 3) Never remove this guard
		isUpdating = true;
		appSettings.set(defaultSettings);
		isUpdating = false;
	}
}

/**
 * Save current store values to file
 */
export async function saveStoreSettings() {
	if (isUpdating) return;
	if (!settingsLoaded) return; // 🔍 SEARCH: "settings initialized guard" - never save before first successful load

	const settings = get(appSettings);
	try {
		await saveSettings(settings);
		console.log('[Settings Store] Settings saved');
	} catch (error) {
		console.error('[Settings Store] Failed to save settings:', error);
	}
}

// Subscribe to appSettings and sync individual stores
appSettings.subscribe((settings) => {
	if (isUpdating) return;

	// Update individual stores when appSettings changes
	// This ensures settings modal loads sync all stores
	// console.log('[SET] ⚙️ settings.change ✓')
	isUpdating = true;
	activeTabId.set(settings.activeTabId);
	currentTheme.set(settings.theme);
	fontFamily.set(settings.fontFamily || 'system-ui');
	fontSize.set(settings.fontSize || 'medium');
	showHiddenFiles.set(settings.showHiddenFiles);
	confirmDeleteFiles.set(settings.confirmDeleteFiles ?? true);
	showRowInlineActions.set(settings.showRowInlineActions ?? defaultSettings.showRowInlineActions);
	smartPrimaryRowAction.set(
		settings.smartPrimaryRowAction ?? defaultSettings.smartPrimaryRowAction
	);
	// 🔍 SEARCH: language sync from settings subscriber
	if (settings.language) {
		void setLang(settings.language);
	}
	isUpdating = false;

	// Clear folder cache when visibility settings change
	dirCache.clear();
	// console.log('[settings-store] 🔄 Cache cleared, dispatching refresh event');

	// Trigger folder tree refresh in all panels
	window.dispatchEvent(
		new CustomEvent('filesup:refresh-folders', {
			detail: { reason: 'visibility-settings-changed' }
		})
	);

	// Auto-save
	saveStoreSettings();
});

// Convenience functions that work with both stores and files
export async function updateActiveTab(tabId: string) {
	await setActiveTab(tabId);
	activeTabId.set(tabId);
	appSettings.update((s) => ({ ...s, activeTabId: tabId }));
}

export async function updateTheme(theme: string) {
	// 🔍 SEARCH: "theme-update-save" - user changed theme, persist to disk
	llog('SETTINGS', 'THEME_CHANGE_START', theme, 'user selected theme');
	try {
		await setTheme(theme);
		llog('SETTINGS', 'THEME_SAVE_OK', theme, 'persisted via IPC');
	} catch (err) {
		llog('SETTINGS', 'THEME_SAVE_FAIL', theme, String(err));
		throw err;
	}
	currentTheme.set(theme);
	appSettings.update((s) => ({ ...s, theme }));
}

export async function updateFontFamily(family: string) {
	await setSetting('fontFamily', family);
	fontFamily.set(family);
	appSettings.update((s) => ({ ...s, fontFamily: family }));
}

export async function updateFontSize(size: string) {
	await setSetting('fontSize', size);
	fontSize.set(size);
	appSettings.update((s) => ({ ...s, fontSize: size }));
}

export async function updateShowHiddenFiles(show: boolean) {
	await setSetting('showHiddenFiles', show);
	showHiddenFiles.set(show);
	appSettings.update((s) => ({ ...s, showHiddenFiles: show }));
}

export async function updateConfirmDeleteFiles(confirm: boolean) {
	console.log('[Settings Store] updateConfirmDeleteFiles called', {
		confirm,
		previous: get(confirmDeleteFiles)
	});
	await setSetting('confirmDeleteFiles', confirm);
	confirmDeleteFiles.set(confirm);
	appSettings.update((s) => ({ ...s, confirmDeleteFiles: confirm }));
	console.log('[Settings Store] confirmDeleteFiles updated', {
		confirm,
		appSettings: get(appSettings).confirmDeleteFiles
	});
}

export async function updateShowRowInlineActions(show: boolean) {
	await setSetting('showRowInlineActions', show);
	showRowInlineActions.set(show);
	appSettings.update((s) => ({ ...s, showRowInlineActions: show }));
}

export async function updateSmartPrimaryRowAction(enabled: boolean) {
	await setSetting('smartPrimaryRowAction', enabled);
	smartPrimaryRowAction.set(enabled);
	appSettings.update((s) => ({ ...s, smartPrimaryRowAction: enabled }));
}

export async function updateShowCopyPasteSnackbar(show: boolean) {
	await setSetting('showCopyPasteSnackbar', show);
	appSettings.update((s) => ({ ...s, showCopyPasteSnackbar: show }));
}

export async function updateShowCutPasteSnackbar(show: boolean) {
	await setSetting('showCutPasteSnackbar', show);
	appSettings.update((s) => ({ ...s, showCutPasteSnackbar: show }));
}

// Re-export for backward compatibility
export {
	loadSettings,
	saveSettings,
	getSetting,
	setSetting,
	getActiveTab,
	setActiveTab,
	getTheme,
	setTheme,
	type AppSettings,
	defaultSettings
};

export { initializeSettings as init };
