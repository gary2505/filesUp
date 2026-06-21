/**
 * Active Panel Store - Global state for panel focus and visibility
 *
 * Tracks:
 * - Which panel currently has focus (P1, P2, or P3)
 * - Whether P3 is open/visible
 * - Provides actions to update focus and visibility
 *
 * Used for:
 * - Visual focus indicators (border highlight)
 * - Determining paste target panel
 * - Panel-specific keyboard shortcuts
 */

import { writable, derived } from 'svelte/store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('ActivePanel');
const SCOPE = 'store' as const;

export type PanelId = 'P1' | 'P2' | 'P3';

export interface ActivePanelState {
	currentPanelFocus: PanelId;
	isP3Open: boolean;
}

const initialState: ActivePanelState = {
	currentPanelFocus: 'P2', // Default focus on P2 (main panel)
	isP3Open: false
};

// Create the writable store
const activePanelStore = writable<ActivePanelState>(initialState);

// Export the store for subscriptions
export const activePanel = {
	subscribe: activePanelStore.subscribe,

	/**
	 * Set which panel has focus
	 */
	setFocus(panelId: PanelId): void {
		// 🔍 SEARCH: "active panel logging" - track which panel is currently active
		activePanelStore.update((state) => ({
			...state,
			currentPanelFocus: panelId
		}));
	},

	/**
	 * Set P3 visibility
	 */
	setP3Open(isOpen: boolean): void {
		console.log(
			'[ActivePanel] 🔥 setP3Open() called with:',
			isOpen,
			'Stack:',
			new Error().stack?.split('\n').slice(1, 4).join('\n')
		);
		log.info(SCOPE, 'set-p3-open', `P3 visibility: ${isOpen}`);
		activePanelStore.update((state) => {
			const newState = {
				...state,
				isP3Open: isOpen
			};
			console.log('[ActivePanel] 🔥 State updated from', state, 'to', newState);
			return newState;
		});

		// If P3 is being closed, switch focus to P2
		if (!isOpen) {
			activePanelStore.update((state) => {
				if (state.currentPanelFocus === 'P3') {
					log.info(SCOPE, 'set-p3-open', 'P3 closed, switching focus to P2');
					return { ...state, currentPanelFocus: 'P2' };
				}
				return state;
			});
		}
	},

	/**
	 * Get current state (non-reactive)
	 */
	get(): ActivePanelState {
		let state: ActivePanelState = initialState;
		activePanelStore.subscribe((s) => (state = s))();
		return state;
	}
};

// Derived stores for convenience
export const currentPanelFocus = derived(activePanel, ($state) => $state.currentPanelFocus);
export const isP3Open = derived(activePanel, ($state) => $state.isP3Open);

// Log state changes
// if (typeof window !== 'undefined') {
//   activePanel.subscribe(state => {
//     console.log('[ActivePanel] 🔥 State changed:', state, {
//       currentPanelFocus: state.currentPanelFocus,
//       isP3Open: state.isP3Open
//     });
//   });
// }
