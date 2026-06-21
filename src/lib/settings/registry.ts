/**
 * FILE: src/lib/settings/registry.ts
 * USED BY: All module stores/services that need per-module persistence
 * PURPOSE: Single import point for all module setting handles.
 *          Each handle owns {module}-settings.json and {module}-session.json.
 * TRIGGER: Imported at store/service init time.
 * EVENT FLOW: Import handle → call loadSettings()/loadSession() → read from disk once
 *             Call saveSettings(patch)/saveSession(patch) → write to module-specific file
 * FUNCTIONS: coreModule, folderTree, drawing, db1hub, tauriDB, pdf, preview
 * CRITICAL: Do NOT import module-specific types here — keep this file dependency-free.
 *           Each consumer casts the returned object to its own type.
 */

import { createModuleSettings } from './module-settings';

// ─── Core ────────────────────────────────────────────────────────────────────
// settings.json stays for theme/language/UI prefs (Settings popup keys).
// core module owns session-only keys: panelSession, panelSizes, clipboardMenuPosition,
// bookmarks, bookmarkGroups, bookmarkGroupColorButtons, pastePerformanceMetrics,
// deletionPerformanceMetrics.

export const coreModule = createModuleSettings(
	'core',
	// settings (stable prefs owned here, not session-churn keys)
	{
		bookmarks: [] as unknown[],
		bookmarkGroups: [] as unknown[],
		bookmarkGroupColorButtons: null as unknown
	},
	// session (restored on reload)
	{
		panelSession: null as unknown,
		panelSizes: {} as Record<string, number>,
		clipboardMenuPosition: null as unknown,
		pastePerformanceMetrics: null as unknown,
		deletionPerformanceMetrics: null as unknown
	}
);

// ─── FolderTree ───────────────────────────────────────────────────────────────
export const folderTree = createModuleSettings(
	'folder-tree',
	{} as Record<string, unknown>,
	{
		p1ColumnWidths: {} as Record<string, number>
	}
);

// ─── Drawing ──────────────────────────────────────────────────────────────────
export const drawing = createModuleSettings(
	'drawing',
	{
		toolPrefs: null as unknown,
		imagePrefs: null as unknown,
		favorites: [] as unknown[],
		builtinShapeTemplates: {} as unknown,
		customShapePresets: [] as unknown[],
		colorPalettes: {} as Record<string, string[]>
	},
	{} as Record<string, unknown>
);

// ─── DB1Hub ───────────────────────────────────────────────────────────────────
export const db1hub = createModuleSettings(
	'db1hub',
	{
		settings: null as unknown,
		connections: [] as unknown[],
		bookmarks: [] as unknown[],
		bookmarkGroups: [] as unknown[],
		aiTemplates: [] as unknown[],
		helpCustomLinks: {} as Record<string, unknown[]>,
		mssqlTypeUsage: {} as Record<string, number>,
		createTableNextStep: '',
		skipDropConfirm: false
	},
	{
		panelState: null as unknown,
		recent: [] as unknown[],
		queryHistory: [] as unknown[],
		wqpHistory: [] as unknown[],
		aiPromptsCache: null as unknown,
		testDataScripts: {} as Record<string, unknown[]>
	}
);

// ─── TauriDB ──────────────────────────────────────────────────────────────────
export const tauriDB = createModuleSettings(
	'tauridb',
	{} as Record<string, unknown>,
	{} as Record<string, unknown>
);

// ─── PDF ──────────────────────────────────────────────────────────────────────
export const pdf = createModuleSettings(
	'pdf',
	{
		colorPalettes: {} as Record<string, string[]>,
		v2ColorPalettes: {} as Record<string, string[]>
	},
	{
		lastPages: {} as Record<string, number>,
		v2LastPages: {} as Record<string, number>,
		recentSaveFolders: [] as string[]
	}
);

// ─── Preview ──────────────────────────────────────────────────────────────────
export const preview = createModuleSettings(
	'preview',
	{
		editableCopyPref: true,
		enhanceFavoritePresets: [] as string[]
	},
	{
		p3State: null as unknown
	}
);

// ─── User lists (created only on first user change, no session) ───────────────
// fontFavorites: per-OS popular font families
// Schema: { schemaVersion, updatedAt, favoritesByOs: { windows, linux, macos } }
export const fontFavorites = createModuleSettings(
	'popular-font-family',
	{
		schemaVersion: 1,
		updatedAt: '',
		favoritesByOs: {} as Record<string, string[]>
	},
	{} as Record<string, unknown>
);

// mssqlFavorites: popular MSSQL types with stable id+params
// Schema: { schemaVersion, updatedAt, favorites: Array<{id, kind, params?}> }
export const mssqlFavorites = createModuleSettings(
	'popular-mssql-types',
	{
		schemaVersion: 1,
		updatedAt: '',
		favorites: [] as unknown[]
	},
	{} as Record<string, unknown>
);
