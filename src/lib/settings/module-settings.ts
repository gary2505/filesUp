/**
 * FILE: src/lib/settings/module-settings.ts
 * USED BY: registry.ts, all module-level stores/services
 * PURPOSE: Factory that creates per-module settings + session handles backed by
 *          Tauri commands load/save_module_settings and load/save_module_session.
 *          Settings = stable prefs (immediate write). Session = dynamic last-state (debounced 500ms).
 * TRIGGER: Called once per module in registry.ts at import time.
 * EVENT FLOW: loadSettings() → invoke load_module_settings → merge with defaults → cache
 *             saveSettings(patch) → merge cache → invoke save_module_settings immediately
 *             loadSession() → invoke load_module_session → merge with defaults → cache
 *             saveSession(patch) → merge cache → debounce 500ms → invoke save_module_session
 * FUNCTIONS: createModuleSettings
 * CRITICAL: settingsCache/sessionCache are module-scoped; each handle has its own cache.
 */

import { invoke } from '$lib/tauri/ipc';

export interface ModuleSettingsHandle<
	S extends Record<string, unknown>,
	T extends Record<string, unknown>
> {
	loadSettings(): Promise<S>;
	saveSettings(patch: Partial<S>): Promise<void>;
	resetSettings(): Promise<void>;
	loadSession(): Promise<T>;
	/** Fire-and-forget with 500ms debounce — safe to call on every state change */
	saveSession(patch: Partial<T>): void;
}

export function createModuleSettings<
	S extends Record<string, unknown>,
	T extends Record<string, unknown>
>(module: string, defaultSettings: S, defaultSession: T): ModuleSettingsHandle<S, T> {
	let settingsCache: S | null = null;
	let sessionCache: T | null = null;
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;

	const handle: ModuleSettingsHandle<S, T> = {
		async loadSettings(): Promise<S> {
			// 🔍 SEARCH: "module-loadSettings-cache" - cache-first; disk only on first call per session
			if (settingsCache) return settingsCache;
			try {
				const raw = await invoke<Record<string, unknown> | null>('load_module_settings', {
					module
				});
				settingsCache = raw && typeof raw === 'object'
					? ({ ...defaultSettings, ...raw } as S)
					: ({ ...defaultSettings } as S);
			} catch {
				settingsCache = { ...defaultSettings } as S;
			}
			return settingsCache;
		},

		async saveSettings(patch: Partial<S>): Promise<void> {
			// 🔍 SEARCH: "module-saveSettings" - immediate write; merges against cache
			const current = await handle.loadSettings();
			settingsCache = { ...current, ...patch } as S;
			await invoke('save_module_settings', { module, data: settingsCache });
		},

		async resetSettings(): Promise<void> {
			settingsCache = { ...defaultSettings } as S;
			await invoke('reset_module_settings', { module });
		},

		async loadSession(): Promise<T> {
			// 🔍 SEARCH: "module-loadSession-cache" - cache-first; disk only on first call
			if (sessionCache) return sessionCache;
			try {
				const raw = await invoke<Record<string, unknown> | null>('load_module_session', {
					module
				});
				sessionCache = raw && typeof raw === 'object'
					? ({ ...defaultSession, ...raw } as T)
					: ({ ...defaultSession } as T);
			} catch {
				sessionCache = { ...defaultSession } as T;
			}
			return sessionCache;
		},

		saveSession(patch: Partial<T>): void {
			// 🔍 SEARCH: "module-saveSession-debounce" - 500ms debounce; fire-and-forget
			// CRITICAL for next agent: this is intentionally void (not async) — never await this
			const applyPatch = async () => {
				const current = await handle.loadSession();
				sessionCache = { ...current, ...patch } as T;
				await invoke('save_module_session', { module, data: sessionCache });
			};
			if (debounceTimer) clearTimeout(debounceTimer);
			debounceTimer = setTimeout(() => void applyPatch(), 500);
		}
	};

	return handle;
}
