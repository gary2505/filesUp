/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * P3 Panel Store - Independent State Management for Dual-Mode Panel
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 * Manages all state for P3 panel which operates in two modes:
 * - Browse Mode: Full file browser (mirrors P2 functionality)
 * - Preview Mode: File preview (Monaco editor, media viewers)
 *
 * INDEPENDENCE:
 * P3 navigates independently from P2. Each panel maintains its own:
 * - Current path and navigation history
 * - Selection state
 * - View mode (list/grid/details)
 * - Sort/group settings
 *
 * TRIGGERS:
 * - User clicks mode toggle button in P3 navbar
 * - Double-click on file in P2 opens preview in P3
 * - "Open Preview" context menu item in P2
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { writable, derived, get } from 'svelte/store';
import { preview } from '$lib/settings/registry';
import type { ViewMode, IconSize } from '$lib/P3/store/view.store';
import type { SortKey, Direction } from '$lib/P3/store/sortGroup.store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { activePanel } from '$lib/features/tabs/active-panel-store';
import { llog } from '$lib/system/logging/llog';
import { kindOf } from '$lib/P3/Preview/filetypes';
import { listDir } from '$lib/tauri/fs';
import { panelVisibilityActions } from '$lib/stores/panelVisibility.store';
import { closeRotateMenu } from '$lib/P3/Preview/rotate-menu.store';
import { invoke } from '@tauri-apps/api/core';
import { showSnackbar } from '$lib/features/ui/snackbar.store';
import { appSettings } from '$lib/features/settings/settings-store';
import { closeCropToolbar } from '$lib/P3/Preview/crop-toolbar.store';

const log = createDebugLogger('P3Store');
const SCOPE = 'store' as const;

// ═══════════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════════

export type P3Mode = 'browse' | 'preview';

export interface P3ViewState {
	mode: ViewMode;
	size: IconSize;
}

export interface P3SortState {
	sortKey: SortKey;
	direction: Direction;
}

export type PreviewSource = 'P2' | 'P3' | null;

export interface P3State {
	/** Current panel mode: browse (file browser) or preview (file viewer) */
	panelMode: P3Mode;

	/** Current folder path (for browse mode) */
	currentPath: string | null;

	/** File path being previewed (for preview mode) */
	previewPath: string | null;

	/** P3 browse path saved before entering preview (restored on close) */
	prePreviewPath: string | null;

	/** Which panel initiated the preview ('P2' or 'P3') */
	previewSource: PreviewSource;

	/** View settings (list/grid/details, icon size) */
	view: P3ViewState;

	/** Sort settings */
	sort: P3SortState;

	/** Whether P3 panel is visible */
	visible: boolean;

	/** Navigation key - incremented on every openFolder to force refresh */
	navigationKey: number;

	/** Which PDF viewer version to use ('v1' = pdf-workspace, 'v2' = pdf-js-v2) */
	pdfViewer: 'v1' | 'v2';
}

// ═══════════════════════════════════════════════════════════════════════════════
// DEFAULTS
// ═══════════════════════════════════════════════════════════════════════════════

const HARD_DEFAULTS: P3State = {
	panelMode: 'preview',
	currentPath: null,
	previewPath: null,
	prePreviewPath: null,
	previewSource: null,
	view: {
		mode: 'list',
		size: 'medium'
	},
	sort: {
		sortKey: 'name',
		direction: 'asc'
	},
	visible: true,
	navigationKey: 0,
	pdfViewer: 'v1'
};

// ═══════════════════════════════════════════════════════════════════════════════
// PERSISTENCE
// ═══════════════════════════════════════════════════════════════════════════════

const STORAGE_KEY = 'p3State'; // settings.ts key

// loadState removed — replaced by async hydration via getSetting

function saveState(state: P3State) {
	const persist = {
		panelMode: HARD_DEFAULTS.panelMode,
		currentPath: state.currentPath,
		previewPath: null,
		prePreviewPath: null,
		previewSource: null,
		view: state.view,
		sort: state.sort,
		visible: state.visible,
		navigationKey: state.navigationKey
	};
	void preview.saveSession({ p3State: persist });
}

// Debounce localStorage writes — only persist when browse-relevant fields change
let _lastPersistHash = '';

function maybeSaveState(state: P3State) {
	const hash = `${state.currentPath}|${state.view.mode}|${state.view.size}|${state.sort.sortKey}|${state.sort.direction}|${state.visible}|${state.navigationKey}`;
	if (hash === _lastPersistHash) return;
	_lastPersistHash = hash;
	saveState(state);
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN STORE
// ═══════════════════════════════════════════════════════════════════════════════

// 🔍 SEARCH: p3 store state management via preview module session
// CRITICAL for next agent: async hydrate on init, fire-and-forget saveSession on writes
const _state = writable<P3State>({ ...HARD_DEFAULTS });
_state.subscribe(maybeSaveState);

void (async () => {
	try {
		const sf = await preview.loadSession();
		const stored = (sf.p3State as Partial<P3State>) ?? null;
		if (stored && typeof stored === 'object') {
			const validModes: P3Mode[] = ['browse', 'preview'];
			const validViewModes: ViewMode[] = ['grid', 'list', 'details'];
			const validSizes: IconSize[] = ['small', 'medium', 'large'];
			const validSortKeys: SortKey[] = ['name', 'dateModified', 'size', 'type', 'dateCreated'];
			const validDirections: Direction[] = ['asc', 'desc'];
			_state.set({
				panelMode: validModes.includes(stored.panelMode as P3Mode) ? (stored.panelMode as P3Mode) : HARD_DEFAULTS.panelMode,
				currentPath: typeof stored.currentPath === 'string' ? stored.currentPath : null,
				previewPath: typeof stored.previewPath === 'string' ? stored.previewPath : null,
				prePreviewPath: typeof stored.prePreviewPath === 'string' ? stored.prePreviewPath : null,
				previewSource: (stored.previewSource === 'P2' || stored.previewSource === 'P3') ? stored.previewSource : null,
				view: {
					mode: validViewModes.includes(stored.view?.mode as ViewMode) ? stored.view!.mode : HARD_DEFAULTS.view.mode,
					size: validSizes.includes(stored.view?.size as IconSize) ? stored.view!.size : HARD_DEFAULTS.view.size
				},
				sort: {
					sortKey: validSortKeys.includes(stored.sort?.sortKey as SortKey) ? stored.sort!.sortKey : HARD_DEFAULTS.sort.sortKey,
					direction: validDirections.includes(stored.sort?.direction as Direction) ? stored.sort!.direction : HARD_DEFAULTS.sort.direction
				},
				visible: typeof stored.visible === 'boolean' ? stored.visible : HARD_DEFAULTS.visible,
				navigationKey: typeof stored.navigationKey === 'number' ? stored.navigationKey : 0,
				pdfViewer: 'v1'
			});
		}
	} catch { /* keep defaults */ }
})();

let _lastOpenPreviewPath: string | null = null;
let _lastOpenPreviewAt = 0;

export const p3State = _state;

// ═══════════════════════════════════════════════════════════════════════════════
// DERIVED STORES
// ═══════════════════════════════════════════════════════════════════════════════

/** Current panel mode */
export const p3Mode = derived(_state, (s) => s.panelMode);

/** Current browse path */
export const p3CurrentPath = derived(_state, (s) => s.currentPath);

/** Current preview file path */
export const p3PreviewPath = derived(_state, (s) => s.previewPath);

/** Preview source panel */
export const p3PreviewSource = derived(_state, (s) => s.previewSource);

/** View mode (list/grid/details) */
export const p3ViewMode = derived(_state, (s) => s.view.mode);

/** Icon size */
export const p3IconSize = derived(_state, (s) => s.view.size);

/** Sort key */
export const p3SortKey = derived(_state, (s) => s.sort.sortKey);

/** Sort direction */
export const p3SortDirection = derived(_state, (s) => s.sort.direction);

/** Panel visibility */
export const p3Visible = derived(_state, (s) => s.visible);

/** Navigation key - forces refresh even when path doesn't change */
export const p3NavigationKey = derived(_state, (s) => s.navigationKey);

/** Which PDF viewer is active: 'v1' (pdf-workspace) or 'v2' (pdf-js-v2) */
export const p3PdfViewer = derived(_state, (s) => s.pdfViewer);

// ═══════════════════════════════════════════════════════════════════════════════
// ACTIONS
// ═══════════════════════════════════════════════════════════════════════════════

export const p3Actions = {
	/**
	 * Switch between browse and preview modes
	 */
	setMode(mode: P3Mode) {
		log.info(SCOPE, 'setMode', 'Switching P3 mode', { mode });
		_state.update((s) => ({ ...s, panelMode: mode }));
	},

	/**
	 * Toggle between browse and preview modes
	 */
	toggleMode() {
		_state.update((s) => {
			const newMode: P3Mode = s.panelMode === 'browse' ? 'preview' : 'browse';
			log.info(SCOPE, 'toggleMode', 'Toggling P3 mode', { from: s.panelMode, to: newMode });
			return { ...s, panelMode: newMode };
		});
	},

	/**
	 * Navigate to a folder (browse mode)
	 */
	navigateTo(path: string) {
		log.info(SCOPE, 'navigateTo', 'Navigating to folder', { path });
		_state.update((s) => ({ ...s, currentPath: path }));
	},

	/**
	 * Open file for preview (switches to preview mode)
	 */
	openPreview(path: string, source: PreviewSource = null) {
		const now = Date.now();
		if (_lastOpenPreviewPath === path && now - _lastOpenPreviewAt < 150) {
			
			return;
		}
		_lastOpenPreviewPath = path;
		_lastOpenPreviewAt = now;
		log.info(SCOPE, 'openPreview', 'Opening file preview', { path, source });
		
		_state.update((s) => {
			// Save pre-preview browse path (only on first preview, not when navigating between files)
			const prePreviewPath = s.panelMode === 'browse' ? s.currentPath : s.prePreviewPath;
			const newState = {
				...s,
				panelMode: 'preview' as P3Mode,
				previewPath: path,
				prePreviewPath,
				previewSource: source || s.previewSource,
				visible: true,
				pdfViewer: 'v1' as const
			};
			activePanel.setP3Open(true);
			activePanel.setFocus('P3');
			return newState;
		});
		// Auto-hide side panels to give more space to P2+P3 preview
		panelVisibilityActions.autoHideForPreview();
		// 🔍 SEARCH: "preview size guard" - warn immediately on file click, before P3-preview.svelte even mounts
		void (async () => {
			try {
				const kind = kindOf(path);
				if (kind === 'pdf') return; // PDF.js lazy-renders large documents — no size block
				const info = await invoke<{ size: number }>('get_file_info', { path });
				const s = get(appSettings);
				const m = (s as any)?.limitsMB || { text: 5, image: 50, video: 200, audio: 200, pdf: 50 };
				const lim = (kind === 'image' ? m.image : kind === 'video' ? m.video : kind === 'audio' ? m.audio : m.text) * 1024 * 1024;
				if (info.size > lim) {
					const mb = (info.size / (1024 * 1024)).toFixed(1);
					const name = path.split(/[\\/]/).pop() ?? '';
					showSnackbar({ message: `${name} is too large to preview (${mb}\u00a0MB).`, kind: 'warning', actionLabel: 'Open Externally', onAction: () => { void invoke('open_with_default_app', { path }); }, timeoutMs: 8000 });
					// CRITICAL for next agent: revert to browse — don't show preview error panel for too-large files
					p3Actions.closePreview();
				}
			} catch { /* ignore — P3-preview.svelte will show its own error panel */ }
		})();
	},

	// 🔍 SEARCH: "pdf-v2 open action" - opens PDF in v2 viewer for default tree open flows while explicit menu actions can still force legacy v1.
	openPdfV2(path: string) {
		_state.update((s) => {
			const prePreviewPath = s.panelMode === 'browse' ? s.currentPath : s.prePreviewPath;
			return {
				...s,
				panelMode: 'preview' as P3Mode,
				previewPath: path,
				prePreviewPath,
				previewSource: null,
				visible: true,
				pdfViewer: 'v2' as const
			};
		});
		activePanel.setP3Open(true);
		activePanel.setFocus('P3');
		panelVisibilityActions.autoHideForPreview();
	},

	/**
	 * Update preview path without stealing keyboard focus (used for passive sync from P2)
	 */
	syncPreviewPath(path: string | null, source: PreviewSource = null) {
		log.info(SCOPE, 'syncPreviewPath', 'Syncing preview path without focus change', {
			path: path ?? undefined,
			source
		});
		_state.update((s) => {
			const prePreviewPath = s.panelMode === 'browse' ? s.currentPath : s.prePreviewPath;
			return {
				...s,
				panelMode: 'preview' as P3Mode,
				previewPath: path,
				prePreviewPath,
				previewSource: source || s.previewSource,
				visible: true
			};
		});
		activePanel.setP3Open(true);
		if (path) {
			panelVisibilityActions.autoHideForPreview();
		}
	},

	/**
	 * Close preview and return to browser mode
	 */
	closePreview() {
		const s = get(_state);
		const restorePath = s.prePreviewPath;
		log.info(SCOPE, 'closePreview', 'Closing preview, restoring', { restorePath });
		_state.update((st) => ({
			...st,
			panelMode: 'browse' as P3Mode,
			previewPath: null,
			prePreviewPath: null,
			previewSource: null,
			// Restore the P3 browse path and bump navigationKey to force refresh
			currentPath: restorePath ?? st.currentPath,
			navigationKey: restorePath ? st.navigationKey + 1 : st.navigationKey
		}));
		// Restore side panels if we auto-hid them
		panelVisibilityActions.restoreAfterPreview();
		// Close floating toolbars (rotate/crop) that belong to preview mode
		closeRotateMenu();
		closeCropToolbar();
	},

	/**
	 * Clear preview file but stay in preview mode (empty state after deleting last file)
	 */
	clearPreviewFile() {
		log.info(SCOPE, 'clearPreviewFile', 'Clearing preview file — no more files in folder');
		_state.update((s) => ({ ...s, previewPath: null }));
	},

	/**
	 * Navigate to the next/previous previewable file in the same folder
	 */
	async previewSibling(direction: 1 | -1) {
		const s = get(_state);
		if (s.panelMode !== 'preview' || !s.previewPath) return;

		// Get parent folder of current preview file
		const sep = s.previewPath.includes('/') ? '/' : '\\';
		const parts = s.previewPath.split(sep);
		parts.pop();
		const parentDir = parts.join(sep);
		if (!parentDir) return;

		try {
			const items = await listDir(parentDir);

			// Filter to previewable files only, sort by name
			const files = items
				.filter((f) => !f.isDir && kindOf(f.path) !== 'unknown')
				.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

			if (files.length === 0) return;

			const currentIndex = files.findIndex(
				(f) => f.path.toLowerCase() === s.previewPath!.toLowerCase()
			);
			if (currentIndex === -1) return;

			const nextIndex = currentIndex + direction;
			if (nextIndex < 0 || nextIndex >= files.length) return;

			const nextFile = files[nextIndex];
			_state.update((st) => ({ ...st, previewPath: nextFile.path }));
		} catch (err) {
			log.error(SCOPE, 'previewSibling', 'Failed to list directory', { error: err });
		}
	},

	/**
	 * Jump to the first previewable file in the current folder (Home key)
	 */
	async previewFirst() {
		const s = get(_state);
		if (s.panelMode !== 'preview' || !s.previewPath) return;
		const sep = s.previewPath.includes('/') ? '/' : '\\';
		const parts = s.previewPath.split(sep); parts.pop();
		const parentDir = parts.join(sep);
		if (!parentDir) return;
		try {
			const items = await listDir(parentDir);
			const files = items
				.filter((f) => !f.isDir && kindOf(f.path) !== 'unknown')
				.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
			if (files.length === 0) return;
			_state.update((st) => ({ ...st, previewPath: files[0].path }));
		} catch (err) {
			log.error(SCOPE, 'previewFirst', 'Failed to list directory', { error: err });
		}
	},

	/**
	 * Jump to the last previewable file in the current folder (End key)
	 */
	async previewLast() {
		const s = get(_state);
		if (s.panelMode !== 'preview' || !s.previewPath) return;
		const sep = s.previewPath.includes('/') ? '/' : '\\';
		const parts = s.previewPath.split(sep); parts.pop();
		const parentDir = parts.join(sep);
		if (!parentDir) return;
		try {
			const items = await listDir(parentDir);
			const files = items
				.filter((f) => !f.isDir && kindOf(f.path) !== 'unknown')
				.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
			if (files.length === 0) return;
			_state.update((st) => ({ ...st, previewPath: files[files.length - 1].path }));
		} catch (err) {
			log.error(SCOPE, 'previewLast', 'Failed to list directory', { error: err });
		}
	},

	/**
	 * Open folder in P3 browser mode (folder tree view)
	 */
	openFolder(path: string, options: { stealFocus?: boolean } = {}) {
		const prevState = get(_state);
		const prevPath = prevState.currentPath;
		const prevKey = prevState.navigationKey;
		const newKey = prevKey + 1;
		const { stealFocus = true } = options;

		log.info(SCOPE, 'openFolder', 'Opening folder in P3', {
			path,
			prevPath,
			prevKey,
			newKey,
			stealFocus
		});

		_state.update((s) => {
			const newState = {
				...s,
				panelMode: 'browse' as P3Mode,
				currentPath: path,
				previewPath: null,
				visible: true,
				navigationKey: newKey // Always increment to force refresh
			};
			return newState;
		});

		// 🔍 SEARCH: "P3 restore without focus steal" | "openFolder stealFocus"
		// CRITICAL for next agent: session restore must be able to reopen P3 browse state without changing the user's active keyboard panel; only user-triggered openFolder calls should steal focus.
		activePanel.setP3Open(true);
		if (stealFocus) {
			activePanel.setFocus('P3');
		}
	},

	/**
	 * Set view mode (list/grid/details)
	 */
	setViewMode(mode: ViewMode) {
		log.debug(SCOPE, 'setViewMode', 'Setting view mode', { mode });
		_state.update((s) => ({
			...s,
			view: { ...s.view, mode }
		}));
	},

	/**
	 * Set icon size
	 */
	setIconSize(size: IconSize) {
		log.debug(SCOPE, 'setIconSize', 'Setting icon size', { size });
		_state.update((s) => ({
			...s,
			view: { ...s.view, size }
		}));
	},

	/**
	 * Set sort key and direction
	 */
	setSort(sortKey: SortKey, direction?: Direction) {
		_state.update((s) => {
			const newDirection =
				direction ??
				(s.sort.sortKey === sortKey ? (s.sort.direction === 'asc' ? 'desc' : 'asc') : 'asc');
			log.debug(SCOPE, 'setSort', 'Setting sort', { sortKey, direction: newDirection });
			return {
				...s,
				sort: { sortKey, direction: newDirection }
			};
		});
	},

	/**
	 * Toggle panel visibility
	 */
	toggleVisibility() {
		_state.update((s) => {
			const newVisible = !s.visible;
			log.debug(SCOPE, 'toggleVisibility', 'Toggling visibility', { visible: newVisible });
			// Sync with global activePanel store
			activePanel.setP3Open(newVisible);
			if (newVisible) {
				activePanel.setFocus('P3');
			}
			return { ...s, visible: newVisible };
		});
	},

	/**
	 * Set panel visibility
	 */
	setVisible(visible: boolean) {
		log.debug(SCOPE, 'setVisible', 'Setting visibility', { visible });
		// Sync with global activePanel store
		activePanel.setP3Open(visible);
		if (visible) {
			activePanel.setFocus('P3');
		}
		_state.update((s) => ({ ...s, visible }));
	},

	/**
	 * Reset to defaults
	 */
	reset() {
		log.info(SCOPE, 'reset', 'Resetting P3 state to defaults');
		_state.set({ ...HARD_DEFAULTS });
	},

	/**
	 * Get current state snapshot
	 */
	getState(): P3State {
		return get(_state);
	}
};

// ═══════════════════════════════════════════════════════════════════════════════
// SELECTION STORE (Independent from P2)
// ═══════════════════════════════════════════════════════════════════════════════

export type SelectionKey = string;

export interface P3Selection {
	selected: Set<SelectionKey>;
	anchorId: SelectionKey | null;
	focusedId: SelectionKey | null;
	last: SelectionKey | null;
}

const initialSelection: P3Selection = {
	selected: new Set(),
	anchorId: null,
	focusedId: null,
	last: null
};

function createP3Selection() {
	const { subscribe, update, set } = writable<P3Selection>(initialSelection);

	return {
		subscribe,

		/** Replace entire selection */
		replace(keys: SelectionKey[]) {
			const newSelection = new Set(keys);
			const lastKey = keys[keys.length - 1] ?? null;
			set({
				selected: newSelection,
				anchorId: lastKey,
				focusedId: lastKey,
				last: lastKey
			});
		},

		/** Clear all selections */
		clear() {
			set(initialSelection);
		},

		/** Select single item (clears others) */
		set(key: SelectionKey, clearOthers = true) {
			if (clearOthers) {
				set({
					selected: new Set([key]),
					anchorId: key,
					focusedId: key,
					last: key
				});
			} else {
				update((state) => {
					const newSelected = new Set(state.selected);
					newSelected.add(key);
					return {
						selected: newSelected,
						anchorId: key,
						focusedId: key,
						last: key
					};
				});
			}
		},

		/** Toggle single item selection */
		toggle(key: SelectionKey) {
			update((state) => {
				const newSelected = new Set(state.selected);
				if (newSelected.has(key)) {
					newSelected.delete(key);
				} else {
					newSelected.add(key);
				}
				return {
					selected: newSelected,
					anchorId: key,
					focusedId: key,
					last: key
				};
			});
		},

		/** Set anchor for range selection */
		setAnchor(key: SelectionKey) {
			update((state) => ({
				...state,
				anchorId: key,
				focusedId: key,
				last: key
			}));
		},

		/** Range select from anchor to key */
		rangeTo(key: SelectionKey, visibleKeys: SelectionKey[], additive = false) {
			update((state) => {
				const startKey = state.anchorId ?? key;
				const startIndex = visibleKeys.indexOf(startKey);
				const endIndex = visibleKeys.indexOf(key);

				if (startIndex === -1 || endIndex === -1) {
					return state;
				}

				const [lo, hi] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];

				const rangeKeys = visibleKeys.slice(lo, hi + 1);
				const newSelected = additive
					? new Set([...state.selected, ...rangeKeys])
					: new Set(rangeKeys);

				return {
					selected: newSelected,
					anchorId: state.anchorId,
					focusedId: key,
					last: key
				};
			});
		},

		/** Select all items */
		selectAll(keys: SelectionKey[]) {
			set({
				selected: new Set(keys),
				anchorId: keys[0] ?? null,
				focusedId: keys[keys.length - 1] ?? null,
				last: keys[keys.length - 1] ?? null
			});
		},

		/** Check if item is selected */
		isSelected(key: SelectionKey): boolean {
			return get({ subscribe }).selected.has(key);
		},

		/** Get selected count */
		count(): number {
			return get({ subscribe }).selected.size;
		},

		/** Get all selected keys as array */
		getSelectedArray(): SelectionKey[] {
			return [...get({ subscribe }).selected];
		}
	};
}

export const p3Selection = createP3Selection();

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════════════════════

export default {
	state: p3State,
	mode: p3Mode,
	currentPath: p3CurrentPath,
	previewPath: p3PreviewPath,
	viewMode: p3ViewMode,
	iconSize: p3IconSize,
	sortKey: p3SortKey,
	sortDirection: p3SortDirection,
	visible: p3Visible,
	actions: p3Actions,
	selection: p3Selection
};

