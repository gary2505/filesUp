/**
 * Global Selection Coordinator
 *
 * Enforces the rule: Only ONE panel can have selected items at a time.
 * Last selection wins - selecting in P3, then P1 = P1 has selection, P3 cleared.
 *
 * Rules:
 * 1. Only visible items can be selected (navigating away clears selection)
 * 2. Only one panel can have selection at a time
 * 3. When selecting in a panel, other panels' selections are cleared
 * 4. Used for copy/cut/delete operations - operates on the active selection panel
 */

import { writable, get } from 'svelte/store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('GlobalSelection');
const SCOPE = 'selection' as const;

export type PanelId = 'P1' | 'P2' | 'P3';

export interface GlobalSelectionState {
	/** Which panel currently has selected items */
	activeSelectionPanel: PanelId | null;
	/** Count of selected items in the active panel */
	selectionCount: number;
}

const initialState: GlobalSelectionState = {
	activeSelectionPanel: null,
	selectionCount: 0
};

// Create the store
const globalSelectionStore = writable<GlobalSelectionState>(initialState);

// Store references to panel selection stores
interface PanelSelectionStore {
	subscribe: (fn: (value: { selected: Set<string> }) => void) => () => void;
	clear: () => void;
}

const panelStores: Record<PanelId, PanelSelectionStore | null> = {
	P1: null,
	P2: null,
	P3: null
};

// Export the store and actions
export const globalSelection = {
	subscribe: globalSelectionStore.subscribe,

	/**
	 * Register a panel's selection store (only happens once per panel at startup)
	 */
	registerPanel(panelId: PanelId, selectionStore: PanelSelectionStore): void {
		log.info(SCOPE, 'register-panel', `✓ ${panelId}`);
		panelStores[panelId] = selectionStore;
	},

	/**
	 * Called when a panel makes a selection
	 * Clears all other panels' selections
	 */
	setActivePanel(panelId: PanelId, count: number): void {
		const currentState = get(globalSelectionStore);

		// If this panel is already active and count is 0, clear active panel
		if (count === 0 && currentState.activeSelectionPanel === panelId) {
			log.info(SCOPE, 'clear-active', `${panelId} selection cleared`);
			globalSelectionStore.set({
				activeSelectionPanel: null,
				selectionCount: 0
			});
			return;
		}

		// If count is 0, do nothing (don't change active panel)
		if (count === 0) {
			return;
		}

		// Clear other panels' selections if switching active panel
		if (currentState.activeSelectionPanel && currentState.activeSelectionPanel !== panelId) {
			log.info(
				SCOPE,
				'switch-active',
				`Switching from ${currentState.activeSelectionPanel} to ${panelId}`,
				{
					previousCount: currentState.selectionCount,
					newCount: count
				}
			);

			// Clear the previous panel's selection
			const previousStore = panelStores[currentState.activeSelectionPanel];
			if (previousStore) {
				previousStore.clear();
			}
		}

		// Update active panel
		log.info(SCOPE, 'set-active', `${panelId} is now active selection panel`, { count });
		globalSelectionStore.set({
			activeSelectionPanel: panelId,
			selectionCount: count
		});
	},

	/**
	 * Update selection count for the active panel
	 */
	updateCount(panelId: PanelId, count: number): void {
		const currentState = get(globalSelectionStore);

		// If this panel is not the active panel and trying to add selection, switch to it
		if (count > 0 && currentState.activeSelectionPanel !== panelId) {
			this.setActivePanel(panelId, count);
			return;
		}

		// If this panel is active, just update the count
		if (currentState.activeSelectionPanel === panelId) {
			globalSelectionStore.update((state) => ({
				...state,
				selectionCount: count,
				activeSelectionPanel: count === 0 ? null : panelId
			}));
		}
	},

	/**
	 * Clear all selections across all panels
	 */
	clearAll(): void {
		log.info(SCOPE, 'clear-all', 'Clearing all panel selections');

		// Clear all panel stores
		Object.entries(panelStores).forEach(([panelId, store]) => {
			if (store) {
				store.clear();
			}
		});

		// Reset state
		globalSelectionStore.set(initialState);
	},

	/**
	 * Get current state (non-reactive)
	 */
	getState(): GlobalSelectionState {
		return get(globalSelectionStore);
	},

	/**
	 * Get the selected paths (keys) from a specific panel's ACTUAL selection store.
	 * This reads from the store registered via registerPanel(), which is the real
	 * component-level instance — NOT the unused module-level export.
	 */
	getSelectedPaths(panelId: PanelId): string[] {
		const store = panelStores[panelId];
		if (!store) return [];
		const state = get(store as { subscribe: (fn: (v: { selected: Set<string> }) => void) => () => void });
		return Array.from(state.selected);
	}
};

// Log state changes
if (typeof window !== 'undefined') {
	globalSelection.subscribe((state) => {});
}
