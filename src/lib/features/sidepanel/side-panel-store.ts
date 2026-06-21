/**
====================================================================
FILE: src/lib/stores/side-panel-store.ts
LINES: ~200
USED BY: src/lib/features/sidepanel/side-panel.svelte, panel layout components
PURPOSE: Manages state for three file explorer panels (P1, P2, P3) including current/selected folders, context types, and tree expansion.
TRIGGER: Imported by UI components for panel navigation and state management.
EVENT FLOW: UI interactions → panelStateActions → store updates → session persistence.
FUNCTIONS: panelStateActions.setCurrentFolder, setSelectedFolder, setExpandedNodes, getExpandedNodes, getEffectiveFolder, resetPanel, logStates; P1_State, P2_State, P3_State
CRITICAL: P3 lacks expanded nodes; store updates sync to session store; avoid frequent updates for performance.
====================================================================
*/
import { writable, derived } from 'svelte/store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import {
	instrumentStoreUpdate,
	logStoreSubscription
} from '$lib/features/sidepanel/storeInstrumentation';

// Create logger for this component
const log = createDebugLogger('PanelStates');
const SCOPE = 'store' as const;

// Import session actions for integration (synchronous to avoid race condition)
import { sessionActions } from '$lib/system/operations/session-restore';
import { llog } from '$lib/system/logging/llog';

export interface PanelFolderState {
	panelId: string;
	currentFolder: string;
	selectedFolder: string;
	lastNavigatedFolder: string;
	contextType: 'root' | 'drive' | 'folder' | 'file_parent';
	expanded?: string[]; // Expanded nodes in tree
}

export interface PanelStatesStore {
	P1: PanelFolderState;
	P2: PanelFolderState;
	P3: PanelFolderState;
}

// Initial panel states
const initialPanelStates: PanelStatesStore = {
	P1: {
		panelId: 'P1',
		currentFolder: 'This PC',
		selectedFolder: 'This PC',
		lastNavigatedFolder: 'This PC',
		contextType: 'root',
		expanded: []
	},
	P2: {
		panelId: 'P2',
		currentFolder: '',
		selectedFolder: '',
		lastNavigatedFolder: '',
		contextType: 'root',
		expanded: []
	},
	P3: {
		panelId: 'P3',
		currentFolder: '',
		selectedFolder: '',
		lastNavigatedFolder: '',
		contextType: 'root'
	}
};

// Create the writable store with debug instrumentation
export const panelStates = writable<PanelStatesStore>(initialPanelStates);

// Add store subscription logging
if (typeof window !== 'undefined') {
	panelStates.subscribe((value) => {
		logStoreSubscription('panelStates', 'globalSubscriber', value);
	});
}

// Helper function to update session state from panel changes
function updateSessionFromPanelState(panelId: keyof PanelStatesStore, updates: any) {
	if (updates?.persistSession === false) {
		return;
	}

	log.debug(SCOPE, 'session-update.trigger', `Panel state change detected for ${panelId}`, {
		updates: {
			selectedFolder: updates?.selectedFolder,
			currentFolder: updates?.currentFolder,
			expandedCount: Array.isArray(updates?.expanded) ? updates.expanded.length : 'N/A'
		}
	});
	
	try {
		sessionActions.updatePanelState(panelId, updates);
		log.debug(SCOPE, 'session-update.queued', `Session update queued for ${panelId}`);
	} catch (error) {
		log.error(SCOPE, 'session-update.error', `Failed to update session for ${panelId}`, { error });
	}
}

/**
 * 🔥 PERFORMANCE FIX: Dedupe guard for setCurrentFolder
 * 
 * PROBLEM: During session restore, setCurrentFolder('P2', 'D:\\') was called twice:
 *   1. session-manager.svelte restoring saved P2.currentFolder
 *   2. Tab1Layout.handlePathChanged reacting to navigation event
 * This caused duplicate store updates + 2x session persistence triggers (~11ms wasted)
 * 
 * SOLUTION: Track last currentFolder per panel; skip update if unchanged
 * 
 * LOGS: 
 *   - SET_CURRENT_P2 = folder changed, updating store
 *   - SET_CURRENT_P2_SKIP = folder unchanged, skipped (dedupe)
 * 
 * MAINTENANCE:
 *   - If adding new setCurrentFolder() calls, no changes needed—dedupe automatic
 *   - If resetting panel state, clear _lastCurrentFolder[panelId] to allow re-init
 *   - See llog analysis: .ai/bundles/llog.md lines 31-36 (duplicate SET_CURRENT_P2)
 */
const _lastCurrentFolder: Record<string, string> = {};

// Helper functions to update panel states
export const panelStateActions = {
	// Set the current folder for a panel (usually from navigation)
	setCurrentFolder: instrumentStoreUpdate(
		'panelStates',
		'setCurrentFolder',
		(
			panelId: keyof PanelStatesStore,
			folder: string,
			contextType: PanelFolderState['contextType'] = 'folder',
			options?: { persistSession?: boolean }
		) => {
			// 🔥 DEDUPE: Skip if same folder already set for this panel
			if (_lastCurrentFolder[panelId] === folder) {
				return;
			}
			_lastCurrentFolder[panelId] = folder;

			log.debug(SCOPE, 'set-current', `SETTING CURRENT FOLDER for ${panelId}`, {
				folder,
				contextType
			});
			
			// � CHANGED: 2026-06-16 10:15 — trace P2 folder changes for save/restore debugging
			// 🔍 SEARCH: "P2 FOLDER CHANGE" - llog every P2 currentFolder change
			if (panelId === 'P2') {
				(window as any).llog?.('P2', 'CHG', folder, contextType);
			}

			// �🔥 PERF FIX: Static import — dynamic import() delayed llog timestamps by ~185ms

			panelStates.update((states) => ({
				...states,
				[panelId]: {
					...states[panelId],
					currentFolder: folder,
					lastNavigatedFolder: folder,
					contextType
				}
			}));

			log.debug(
				SCOPE,
				'set-current',
				`${panelId} current folder SET to: "${folder}" (${contextType})`
			);

			// Enable auto-save after first user action
			if (typeof window !== 'undefined') {
				const wasFirstAction = !(window as any).__FILESUP_USER_INTERACTED__;
				(window as any).__FILESUP_USER_INTERACTED__ = true;
				
				// Mark as restored so future saves work
				if (wasFirstAction) {
					import('$lib/system/operations/session-restore').then(({ setWasRestored }) => {
						setWasRestored(true);
					});
				}
			}

			// Update session state
			updateSessionFromPanelState(panelId, {
				currentFolder: folder,
				contextType,
				persistSession: options?.persistSession ?? true
			});
		}
	),

	// Set the selected folder for a panel (from user selection)
	setSelectedFolder: instrumentStoreUpdate(
		'panelStates',
		'setSelectedFolder',
		(
			panelId: keyof PanelStatesStore,
			folder: string,
			contextType: PanelFolderState['contextType'] = 'folder',
			options?: { persistSession?: boolean }
		) => {
			log.debug(SCOPE, 'set-selected', `SETTING SELECTED FOLDER for ${panelId}`, {
				folder,
				contextType
			});

			panelStates.update((states) => ({
				...states,
				[panelId]: {
					...states[panelId],
					selectedFolder: folder,
					contextType
				}
			}));

			log.debug(
				SCOPE,
				'set-selected',
				`${panelId} selected folder SET to: "${folder}" (${contextType})`
			);

			// Update session state
			updateSessionFromPanelState(panelId, {
				selectedFolder: folder,
				contextType,
				persistSession: options?.persistSession ?? true
			});
		}
	),

	// Set expanded nodes for a panel (P1, P2, P3)
	setExpandedNodes: instrumentStoreUpdate(
		'panelStates',
		'setExpandedNodes',
		(
			panelId: 'P1' | 'P2' | 'P3',
			expanded: string[],
			options?: { persistSession?: boolean }
		) => {
			panelStates.update((states) => ({
				...states,
				[panelId]: {
					...states[panelId],
					expanded
				}
			}));
			log.debug(SCOPE, 'expanded', `${panelId} expanded nodes set`, { expanded });

			// Update session state
			updateSessionFromPanelState(panelId, {
				expanded,
				persistSession: options?.persistSession ?? true
			});
		}
	),

	// Get expanded nodes for a panel
	getExpandedNodes: (panelId: 'P1' | 'P2'): string[] => {
		let expanded: string[] = [];
		panelStates.subscribe((states) => {
			expanded = states[panelId].expanded || [];
		})();
		return expanded;
	},

	// Get the effective folder for Ctrl+A context (prioritizes selected, falls back to current)
	getEffectiveFolder: (
		panelId: keyof PanelStatesStore
	): { folder: string; contextType: PanelFolderState['contextType']; source: string } => {
		const state = initialPanelStates[panelId]; // This will be updated by the derived store
		panelStates.subscribe((states) => {
			Object.assign(state, states[panelId]);
		})();

		// Priority: selectedFolder > currentFolder > 'This PC'
		if (state.selectedFolder && state.selectedFolder !== 'This PC') {
			return {
				folder: state.selectedFolder,
				contextType: state.contextType,
				source: 'selected'
			};
		} else if (state.currentFolder && state.currentFolder !== 'This PC') {
			return {
				folder: state.currentFolder,
				contextType: state.contextType,
				source: 'current'
			};
		} else {
			return {
				folder: 'This PC',
				contextType: 'root',
				source: 'default'
			};
		}
	},

	// Reset panel state
	resetPanel: instrumentStoreUpdate(
		'panelStates',
		'resetPanel',
		(panelId: keyof PanelStatesStore) => {
			panelStates.update((states) => ({
				...states,
				[panelId]: {
					...initialPanelStates[panelId]
				}
			}));
			console.log(`[PanelStates] ${panelId} reset to initial state`);
		}
	),

	// Debug: log current states
	logStates: () => {
		panelStates.subscribe((states) => {
			console.log('[PanelStates] Current states:', states);
		})();
	}
};

// Derived stores for individual panels
export const P1_State = derived(panelStates, ($panelStates) => $panelStates.P1);
export const P2_State = derived(panelStates, ($panelStates) => $panelStates.P2);
export const P3_State = derived(panelStates, ($panelStates) => $panelStates.P3);
