/**
 * Ephemeral navigation history (in-memory only, no persistence)
 * Based on existing store patterns from codebase
 *
 * Features:
 * - Windows Explorer-style back/forward navigation
 * - No session persistence (resets on app load)
 * - Per-panel history (P1, P2, P3)
 * - Max 200 entries per panel (prevents memory leaks)
 */

import { writable, get } from 'svelte/store';

export type PathRef = {
	path: string;
	ts: number;
};

export type PanelId = 'P1' | 'P2' | 'P3';

interface HistoryEntry {
	current: PathRef | null;
	back: PathRef[];
	forward: PathRef[];
}

type HistoryState = Record<PanelId, HistoryEntry>;

const HISTORY_LIMIT = 200; // Max entries per panel

// Initial state - all panels start with empty history
const initialState: HistoryState = {
	P1: { current: null, back: [], forward: [] },
	P2: { current: null, back: [], forward: [] },
	P3: { current: null, back: [], forward: [] }
};

/**
 * Check if two path references are the same (case-insensitive)
 */
function isSamePath(a?: PathRef | null, b?: PathRef | null): boolean {
	return !!a && !!b && a.path.toLowerCase() === b.path.toLowerCase();
}

// Create store
const historyStore = writable<HistoryState>(initialState);

/**
 * Navigation history service
 * Follows existing patterns from panelStates.store.ts and session.store.ts
 */
export const navHistory = {
	subscribe: historyStore.subscribe,

	/**
	 * Set current path without modifying history
	 * Used for initialization only
	 */
	setCurrent(panel: PanelId, path: string | null): void {
		historyStore.update((state) => {
			const entry = state[panel];
			entry.current = path ? { path, ts: Date.now() } : null;
			return state;
		});
	},

	/**
	 * Push new path to history (normal navigation)
	 * Truncates forward history when navigating to new location
	 */
	push(panel: PanelId, path: string): void {
		historyStore.update((state) => {
			const entry = state[panel];
			const current = entry.current;
			const next = { path, ts: Date.now() };

			// Don't add duplicate consecutive entries
			if (isSamePath(current, next)) {
				return state;
			}

			// Add current to back stack
			if (current) {
				entry.back = [...entry.back, current].slice(-HISTORY_LIMIT);
			}

			// Set new current and clear forward history
			entry.current = next;
			entry.forward = [];

			return state;
		});
	},

	/**
	 * Peek at back history without modifying state
	 */
	peekBack(panel: PanelId): string | null {
		const entry = get(historyStore)[panel];
		return entry.back.at(-1)?.path ?? null;
	},

	/**
	 * Go back in history
	 * Returns the path to navigate to, or null if no history
	 */
	commitBack(panel: PanelId): string | null {
		let targetPath: string | null = null;

		historyStore.update((state) => {
			const entry = state[panel];

			if (entry.back.length === 0) {
				return state;
			}

			const target = entry.back.at(-1)!;
			entry.back = entry.back.slice(0, -1);

			// Move current to forward stack
			if (entry.current) {
				entry.forward = [...entry.forward, entry.current].slice(-HISTORY_LIMIT);
			}

			entry.current = target;
			targetPath = target.path;

			return state;
		});

		return targetPath;
	},

	/**
	 * Peek at forward history
	 */
	peekForward(panel: PanelId): string | null {
		const entry = get(historyStore)[panel];
		return entry.forward.at(-1)?.path ?? null;
	},

	/**
	 * Go forward in history
	 */
	commitForward(panel: PanelId): string | null {
		let targetPath: string | null = null;

		historyStore.update((state) => {
			const entry = state[panel];

			if (entry.forward.length === 0) {
				return state;
			}

			const target = entry.forward.at(-1)!;
			entry.forward = entry.forward.slice(0, -1);

			// Move current to back stack
			if (entry.current) {
				entry.back = [...entry.back, entry.current].slice(-HISTORY_LIMIT);
			}

			entry.current = target;
			targetPath = target.path;

			return state;
		});

		return targetPath;
	},

	/**
	 * Get current path for a panel
	 */
	getCurrent(panel: PanelId): string | null {
		const entry = get(historyStore)[panel];
		return entry.current?.path ?? null;
	},

	/**
	 * Check if can go back
	 */
	canGoBack(panel: PanelId): boolean {
		const entry = get(historyStore)[panel];
		return entry.back.length > 0;
	},

	/**
	 * Check if can go forward
	 */
	canGoForward(panel: PanelId): boolean {
		const entry = get(historyStore)[panel];
		return entry.forward.length > 0;
	},

	/**
	 * Clear history for a panel (debugging/testing)
	 */
	clear(panel: PanelId): void {
		historyStore.update((state) => {
			state[panel] = { current: null, back: [], forward: [] };
			return state;
		});
	},

	/**
	 * Clear all history (useful for logout/reset)
	 */
	clearAll(): void {
		historyStore.set(initialState);
	}
};
