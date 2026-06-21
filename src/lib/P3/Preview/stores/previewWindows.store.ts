/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P3/stores/previewWindows.store.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * USED BY:
 *   - src/lib/P3/PreviewWindow.svelte (window component)
 *   - src/lib/layout/tabs/Tab1Layout.svelte (renders windows)
 *   - src/lib/P2/contextMenu/contextMenuActions.ts (opens windows)
 *
 * PURPOSE:
 *   Manages state for floating preview windows (MDI-style).
 *   Supports multiple simultaneous preview windows with z-ordering.
 *
 * TRIGGER:
 *   - Context menu "Preview in New Window" action
 *   - openPreviewWindow(path) function call
 *
 * EVENT FLOW:
 *   1. User selects "Preview in New Window" from context menu
 *   2. contextMenuActions calls previewWindowsActions.open(path)
 *   3. Store creates new window entry with unique ID
 *   4. Tab1Layout subscribes to store and renders PreviewWindow components
 *   5. User interacts with window → actions update store
 *
 * FUNCTIONS:
 *   - open(path): Opens new preview window for file
 *   - close(id): Closes window by ID
 *   - focus(id): Brings window to front (updates z-index)
 *   - minimize(id): Toggles window minimized state
 *   - maximize(id): Toggles window maximized state
 *   - updatePosition(id, x, y): Updates window position
 *   - updateSize(id, width, height): Updates window size
 *
 * REPORT: MDI preview window state management with z-ordering support.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { writable, derived, get } from 'svelte/store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { fileName } from '../../NavigationHistory/pathUtils';

const log = createDebugLogger('PreviewWindowsStore');
const SCOPE = 'store' as const;

// ═══════════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════════

export interface PreviewWindow {
	id: string;
	path: string;
	title: string;
	x: number;
	y: number;
	width: number;
	height: number;
	minimized: boolean;
	maximized: boolean;
	zIndex: number;
}

interface PreviewWindowsState {
	windows: Map<string, PreviewWindow>;
	nextZIndex: number;
}

// ═══════════════════════════════════════════════════════════════════════════════
// DEFAULTS
// ═══════════════════════════════════════════════════════════════════════════════

const DEFAULT_WIDTH = 600;
const DEFAULT_HEIGHT = 500;
const WINDOW_OFFSET = 30; // Cascade offset for new windows

// ═══════════════════════════════════════════════════════════════════════════════
// STORE
// ═══════════════════════════════════════════════════════════════════════════════

const initialState: PreviewWindowsState = {
	windows: new Map(),
	nextZIndex: 100
};

const _state = writable<PreviewWindowsState>(initialState);

// ═══════════════════════════════════════════════════════════════════════════════
// DERIVED STORES
// ═══════════════════════════════════════════════════════════════════════════════

/** Array of all preview windows (for rendering) */
export const previewWindows = derived(_state, (s) => Array.from(s.windows.values()));

/** Count of open windows */
export const previewWindowCount = derived(_state, (s) => s.windows.size);

/** Check if a specific file is already open */
export const isFileOpen = (path: string) =>
	derived(_state, (s) => {
		for (const w of s.windows.values()) {
			if (w.path === path) return true;
		}
		return false;
	});

// ═══════════════════════════════════════════════════════════════════════════════
// ACTIONS
// ═══════════════════════════════════════════════════════════════════════════════

function generateId(): string {
	return `pw-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

function calculatePosition(state: PreviewWindowsState): { x: number; y: number } {
	// Cascade new windows
	const count = state.windows.size;
	const baseX = 100 + ((count * WINDOW_OFFSET) % 200);
	const baseY = 80 + ((count * WINDOW_OFFSET) % 150);
	return { x: baseX, y: baseY };
}

export const previewWindowsActions = {
	/**
	 * Open a new preview window for a file
	 */
	open(path: string): string {
		log.info(SCOPE, 'open', 'Opening preview window', { path });

		const state = get(_state);

		// Check if file is already open - focus existing window
		for (const [id, w] of state.windows) {
			if (w.path === path) {
				log.debug(SCOPE, 'open', 'File already open, focusing existing window', { id });
				this.focus(id);
				return id;
			}
		}

		const id = generateId();
		const { x, y } = calculatePosition(state);

		const newWindow: PreviewWindow = {
			id,
			path,
			title: fileName(path),
			x,
			y,
			width: DEFAULT_WIDTH,
			height: DEFAULT_HEIGHT,
			minimized: false,
			maximized: false,
			zIndex: state.nextZIndex
		};

		_state.update((s) => {
			const windows = new Map(s.windows);
			windows.set(id, newWindow);
			return {
				windows,
				nextZIndex: s.nextZIndex + 1
			};
		});

		log.debug(SCOPE, 'open', 'Preview window opened', { id, path, x, y });
		return id;
	},

	/**
	 * Close a preview window
	 */
	close(id: string): void {
		log.info(SCOPE, 'close', 'Closing preview window', { id });

		_state.update((s) => {
			const windows = new Map(s.windows);
			windows.delete(id);
			return { ...s, windows };
		});
	},

	/**
	 * Bring window to front (focus)
	 */
	focus(id: string): void {
		_state.update((s) => {
			const window = s.windows.get(id);
			if (!window) return s;

			const windows = new Map(s.windows);
			windows.set(id, { ...window, zIndex: s.nextZIndex });

			return {
				windows,
				nextZIndex: s.nextZIndex + 1
			};
		});

		log.debug(SCOPE, 'focus', 'Window focused', { id });
	},

	/**
	 * Toggle minimized state
	 */
	minimize(id: string): void {
		_state.update((s) => {
			const window = s.windows.get(id);
			if (!window) return s;

			const windows = new Map(s.windows);
			windows.set(id, { ...window, minimized: !window.minimized });

			return { ...s, windows };
		});

		log.debug(SCOPE, 'minimize', 'Window minimize toggled', { id });
	},

	/**
	 * Toggle maximized state
	 */
	maximize(id: string): void {
		_state.update((s) => {
			const window = s.windows.get(id);
			if (!window) return s;

			const windows = new Map(s.windows);
			windows.set(id, { ...window, maximized: !window.maximized });

			return { ...s, windows };
		});

		log.debug(SCOPE, 'maximize', 'Window maximize toggled', { id });
	},

	/**
	 * Update window position
	 */
	updatePosition(id: string, x: number, y: number): void {
		_state.update((s) => {
			const window = s.windows.get(id);
			if (!window) return s;

			const windows = new Map(s.windows);
			windows.set(id, { ...window, x, y });

			return { ...s, windows };
		});
	},

	/**
	 * Update window size
	 */
	updateSize(id: string, width: number, height: number): void {
		_state.update((s) => {
			const window = s.windows.get(id);
			if (!window) return s;

			const windows = new Map(s.windows);
			windows.set(id, { ...window, width, height });

			return { ...s, windows };
		});
	},

	/**
	 * Close all preview windows
	 */
	closeAll(): void {
		log.info(SCOPE, 'closeAll', 'Closing all preview windows');
		_state.set(initialState);
	}
};

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════════════════════

export default {
	windows: previewWindows,
	count: previewWindowCount,
	isFileOpen,
	actions: previewWindowsActions
};
