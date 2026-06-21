// Selection store for multi-select tree behavior
import { writable, derived, get } from 'svelte/store';
import { normalizePathId } from '$lib/shared/path-id';

export type SelectionKey = string; // File/folder path

export type SelectionMode = 'single' | 'multi' | 'range';

export interface SelectionStats {
	selected: number;
	total: number;
	percentage: number;
}

export interface Selection {
	selected: Set<SelectionKey>;
	anchorId: SelectionKey | null; // Last "pivot" for Shift range selection (renamed from anchor)
	focusedId: SelectionKey | null; // Currently focused item for keyboard navigation
	last: SelectionKey | null; // Last interacted item (kept for compatibility)
	lastId: SelectionKey | null; // Alias for last (EnhancedSelection compatibility)
	mode: SelectionMode; // Current selection mode
}

const initialSelection: Selection = {
	selected: new Set(),
	anchorId: null,
	focusedId: null,
	last: null,
	lastId: null,
	mode: 'single'
};

export function createSelection() {
	const { subscribe, update, set } = writable<Selection>(initialSelection);

	return {
		subscribe,

		// Replace entire selection
		replace(keys: SelectionKey[]) {
			const newSelection = new Set(keys);
			const firstKey = keys[0] ?? null;
			const lastKey = keys[keys.length - 1] ?? null;
			set({
				selected: newSelection,
				anchorId: lastKey,
				focusedId: firstKey, // Use first item to prevent scroll jump on Ctrl+A
				last: lastKey,
				lastId: lastKey,
				mode: keys.length > 1 ? 'multi' : 'single'
			});
		},

		// Clear all selections
		clear() {
			set(initialSelection);
		},

		// Toggle single item selection
		toggle(key: SelectionKey, makeAnchor = true) {
			console.log('[Selection] toggle called:', { key, makeAnchor });
			update((state) => {
				const newSelected = new Set(state.selected);
				const wasSelected = newSelected.has(key);
				if (wasSelected) {
					newSelected.delete(key);
					console.log('[Selection] Removed:', key);
				} else {
					newSelected.add(key);
					console.log('[Selection] Added:', key);
				}
				console.log('[Selection] New selection:', {
					size: newSelected.size,
					items: [...newSelected]
				});
				return {
					selected: newSelected,
					anchorId: makeAnchor ? key : state.anchorId,
					focusedId: key,
					last: key,
					lastId: key,
					mode: newSelected.size > 1 ? 'multi' : 'single'
				};
			});
		},

		// Set anchor point for range selection
		setAnchor(key: SelectionKey) {
			update((state) => ({
				...state,
				anchorId: key,
				focusedId: key,
				last: key,
				lastId: key
			}));
		},

		// Range select from anchor to key
		rangeTo(key: SelectionKey, visibleKeys: SelectionKey[], additive = false) {
			update((state) => {
				const startKey = state.anchorId ?? key;
				const startIndex = visibleKeys.indexOf(startKey);
				const endIndex = visibleKeys.indexOf(key);

				if (startIndex === -1 || endIndex === -1) {
					// If anchor or target not found, just select the target
					return {
						...state,
						focusedId: key,
						last: key,
						lastId: key
					};
				}

				// Get range indices
				const [minIndex, maxIndex] =
					startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];
				const rangeKeys = visibleKeys.slice(minIndex, maxIndex + 1);

				// Create new selection
				const newSelected = additive ? new Set(state.selected) : new Set<SelectionKey>();
				rangeKeys.forEach((k) => newSelected.add(k));

				return {
					selected: newSelected,
					anchorId: startKey,
					focusedId: key,
					last: key,
					lastId: key,
					mode: 'range'
				};
			});
		},

		// Add multiple items to selection
		addKeys(keys: SelectionKey[]) {
			update((state) => {
				const newSelected = new Set(state.selected);
				keys.forEach((key) => newSelected.add(key));
				const lastKey = keys[keys.length - 1];
				return {
					selected: newSelected,
					anchorId: lastKey ?? state.anchorId,
					focusedId: lastKey ?? state.focusedId,
					last: lastKey ?? state.last,
					lastId: lastKey ?? state.lastId,
					mode: newSelected.size > 1 ? 'multi' : 'single'
				};
			});
		},

		// Remove multiple items from selection
		removeKeys(keys: SelectionKey[]) {
			update((state) => {
				const newSelected = new Set(state.selected);
				keys.forEach((key) => newSelected.delete(key));
				return {
					...state,
					selected: newSelected
				};
			});
		},

		// Remove single item from selection
		remove(key: SelectionKey) {
			update((state) => {
				const newSelected = new Set(state.selected);
				newSelected.delete(key);
				return {
					...state,
					selected: newSelected
				};
			});
		},

		// Select all items from given scope
		selectAll(scopeKeys: SelectionKey[]) {
			const lastKey = scopeKeys[scopeKeys.length - 1] ?? null;
			set({
				selected: new Set(scopeKeys),
				anchorId: lastKey,
				focusedId: lastKey,
				last: lastKey,
				lastId: lastKey,
				mode: scopeKeys.length > 1 ? 'multi' : 'single'
			});
		},

		// Select single item (clear others)
		set(key: SelectionKey, makeAnchor = true) {
			set({
				selected: new Set([key]),
				anchorId: makeAnchor ? key : null,
				focusedId: key,
				last: key,
				lastId: key,
				mode: 'single'
			});
		},

		// Add single item to selection
		add(key: SelectionKey, makeAnchor = true) {
			update((state) => {
				const newSelected = new Set(state.selected);
				newSelected.add(key);
				return {
					selected: newSelected,
					anchorId: makeAnchor ? key : state.anchorId,
					focusedId: key,
					last: key,
					lastId: key,
					mode: newSelected.size > 1 ? 'multi' : 'single'
				};
			});
		},

		// Get anchor for range selection
		getAnchor(): SelectionKey | null {
			return get({ subscribe }).anchorId;
		},

		// Check if a key is selected
		isSelected(key: SelectionKey): boolean {
			return get({ subscribe }).selected.has(key);
		},

		// Get selection statistics
		getSelectionStats(totalItems: number): SelectionStats {
			const selected = get({ subscribe }).selected.size;
			return {
				selected,
				total: totalItems,
				percentage: totalItems > 0 ? Math.round((selected / totalItems) * 100) : 0
			};
		},

		// Get current selection mode
		getMode(): SelectionMode {
			return get({ subscribe }).mode;
		},

		// Check if has any selection
		hasSelection(): boolean {
			return get({ subscribe }).selected.size > 0;
		},

		// 🔍 SEARCH: "keyboard navigation focusedId" - Update focused item for keyboard navigation
		setFocusedId(key: SelectionKey | null) {
			// console.log('[P3 Selection] setFocusedId called:', key);
			update((state) => {
				const normalized = key ? normalizePathId(key) : null;
				// console.log('[P3 Selection] Updating state.focusedId from', state.focusedId, 'to', normalized);
				return { ...state, focusedId: normalized };
			});
		}
	};
}

// Global selection store
export const treeSelection = createSelection();

// Derived stores for convenience
export const selectedCount = derived(treeSelection, ($selection) => $selection.selected.size);
export const hasSelection = derived(selectedCount, ($count) => $count > 0);
export const selectedKeys = derived(treeSelection, ($selection) => Array.from($selection.selected));

// ===== Active Panel Selection (for navbar/statusbar clipboard menu) =====
// P2 updates this when its local selection changes
export const activePanelSelectionCount = writable<number>(0);
export const activePanelHasSelection = derived(activePanelSelectionCount, ($count) => $count > 0);
