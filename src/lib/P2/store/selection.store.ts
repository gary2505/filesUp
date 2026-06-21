// Selection store for multi-select tree behavior
import { writable, derived, get } from 'svelte/store';

export type SelectionKey = string; // File/folder path

export type SelectionMode = 'single' | 'multi' | 'range';

// Three-state selection: Empty (unchecked), Checked (fully selected), Partition (partially selected)
export type SelectionState = 'empty' | 'checked' | 'partition';

export interface SelectionStats {
	selected: number;
	total: number;
	percentage: number;
}

export interface Selection {
	selected: Set<SelectionKey>; // Fully checked items
	partitioned: Set<SelectionKey>; // Folders with partial selection (marked with "-")
	anchorId: SelectionKey | null; // Last "pivot" for Shift range selection
	focusedId: SelectionKey | null; // Currently focused item for keyboard navigation
	last: SelectionKey | null; // Last interacted item
	lastId: SelectionKey | null; // Alias for last (compatibility)
	mode: SelectionMode; // Current selection mode
	currentFolder: string | null; // Track current folder for auto-clear
}

const initialSelection: Selection = {
	selected: new Set(),
	partitioned: new Set(),
	anchorId: null,
	focusedId: null,
	last: null,
	lastId: null,
	mode: 'single',
	currentFolder: null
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
				partitioned: new Set(),
				anchorId: lastKey,
				focusedId: firstKey, // Use first item to prevent scroll jump on Ctrl+A
				last: lastKey,
				lastId: lastKey,
				mode: keys.length > 1 ? 'multi' : 'single',
				currentFolder: null
			});
		},

		// Clear all selections
		clear() {
			set(initialSelection);
		},

		// Set current folder (for auto-clear on navigation)
		setCurrentFolder(folderPath: string | null) {
			update((state) => ({
				...state,
				currentFolder: folderPath
			}));
		},

		// Clear selection if navigating to different folder
		clearIfFolderChanged(newFolderPath: string) {
			update((state) => {
				if (state.currentFolder && state.currentFolder !== newFolderPath) {
					console.log('[Selection] 🧹 Auto-clearing selection (folder changed)', {
						from: state.currentFolder,
						to: newFolderPath
					});
					return {
						...initialSelection,
						currentFolder: newFolderPath
					};
				}
				return {
					...state,
					currentFolder: newFolderPath
				};
			});
		},

		// Get selection state for a node: 'empty' | 'checked' | 'partition'
		getState(key: SelectionKey): SelectionState {
			const state = get({ subscribe });
			if (state.partitioned.has(key)) return 'partition';
			if (state.selected.has(key)) return 'checked';
			return 'empty';
		},

		// Mark folder as partitioned (some children selected, not all)
		markAsPartitioned(key: SelectionKey) {
			update((state) => {
				console.log('[Selection] 📊 markAsPartitioned BEFORE:', {
					key,
					wasInSelected: state.selected.has(key),
					wasInPartitioned: state.partitioned.has(key),
					selectedCount: state.selected.size,
					partitionedCount: state.partitioned.size
				});

				const newPartitioned = new Set(state.partitioned);
				const newSelected = new Set(state.selected);

				// Remove from selected, add to partitioned
				newSelected.delete(key);
				newPartitioned.add(key);

				console.log('[Selection] 📊 markAsPartitioned AFTER:', {
					key,
					nowInSelected: newSelected.has(key),
					nowInPartitioned: newPartitioned.has(key),
					selectedCount: newSelected.size,
					partitionedCount: newPartitioned.size,
					selectedPaths: Array.from(newSelected),
					partitionedPaths: Array.from(newPartitioned)
				});

				return {
					...state,
					selected: newSelected,
					partitioned: newPartitioned
				};
			});
		},

		// Remove partition marker (when folder becomes fully selected or empty)
		clearPartition(key: SelectionKey) {
			update((state) => {
				const newPartitioned = new Set(state.partitioned);
				newPartitioned.delete(key);
				return {
					...state,
					partitioned: newPartitioned
				};
			});
		},

		// Select folder and all its children
		selectWithChildren(key: SelectionKey, children: SelectionKey[]) {
			update((state) => {
				const newSelected = new Set(state.selected);
				const newPartitioned = new Set(state.partitioned);

				// Add parent and all children to selected
				newSelected.add(key);
				children.forEach((child) => newSelected.add(child));

				// Remove partition marker if it exists
				newPartitioned.delete(key);

				console.log('[Selection] Selected with children:', {
					parent: key,
					childCount: children.length
				});
				return {
					selected: newSelected,
					partitioned: newPartitioned,
					anchorId: key,
					focusedId: key,
					last: key,
					lastId: key,
					mode: newSelected.size > 1 ? 'multi' : 'single',
					currentFolder: state.currentFolder
				};
			});
		},

		// Unselect folder and all its children
		unselectWithChildren(key: SelectionKey, children: SelectionKey[]) {
			update((state) => {
				const newSelected = new Set(state.selected);
				const newPartitioned = new Set(state.partitioned);

				// Remove parent and all children from selected
				newSelected.delete(key);
				children.forEach((child) => newSelected.delete(child));

				// Remove partition marker
				newPartitioned.delete(key);

				console.log('[Selection] Unselected with children:', {
					parent: key,
					childCount: children.length
				});
				return {
					...state,
					selected: newSelected,
					partitioned: newPartitioned
				};
			});
		},

		// Toggle single item selection (handles partition state)
		toggle(key: SelectionKey, makeAnchor = true) {
			console.log('[Selection] toggle called:', { key, makeAnchor });
			update((state) => {
				const newSelected = new Set(state.selected);
				const newPartitioned = new Set(state.partitioned);
				const wasSelected = newSelected.has(key);
				const wasPartitioned = newPartitioned.has(key);

				if (wasSelected) {
					newSelected.delete(key);
					console.log('[Selection] Removed:', key);
				} else if (wasPartitioned) {
					// Clicking partition marker toggles to unchecked (removes partition)
					newPartitioned.delete(key);
					console.log('[Selection] Cleared partition:', key);
				} else {
					newSelected.add(key);
					console.log('[Selection] Added:', key);
				}

				console.log('[Selection] New selection:', {
					selectedSize: newSelected.size,
					partitionedSize: newPartitioned.size
				});
				return {
					selected: newSelected,
					partitioned: newPartitioned,
					anchorId: makeAnchor ? key : state.anchorId,
					focusedId: key,
					last: key,
					lastId: key,
					mode: newSelected.size > 1 ? 'multi' : 'single',
					currentFolder: state.currentFolder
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
					partitioned: state.partitioned,
					anchorId: startKey,
					focusedId: key,
					last: key,
					lastId: key,
					mode: 'range',
					currentFolder: state.currentFolder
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
					partitioned: state.partitioned,
					anchorId: lastKey ?? state.anchorId,
					focusedId: lastKey ?? state.focusedId,
					last: lastKey ?? state.last,
					lastId: lastKey ?? state.lastId,
					mode: newSelected.size > 1 ? 'multi' : 'single',
					currentFolder: state.currentFolder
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
				partitioned: new Set(),
				anchorId: lastKey,
				focusedId: lastKey,
				last: lastKey,
				lastId: lastKey,
				mode: scopeKeys.length > 1 ? 'multi' : 'single',
				currentFolder: null
			});
		},

		// Select single item (clear others)
		set(key: SelectionKey, makeAnchor = true) {
			set({
				selected: new Set([key]),
				partitioned: new Set(),
				anchorId: makeAnchor ? key : null,
				focusedId: key,
				last: key,
				lastId: key,
				mode: 'single',
				currentFolder: null
			});
		},

		// Add single item to selection
		add(key: SelectionKey, makeAnchor = true) {
			update((state) => {
				const newSelected = new Set(state.selected);
				newSelected.add(key);
				return {
					selected: newSelected,
					partitioned: state.partitioned,
					anchorId: makeAnchor ? key : state.anchorId,
					focusedId: key,
					last: key,
					lastId: key,
					mode: newSelected.size > 1 ? 'multi' : 'single',
					currentFolder: state.currentFolder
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
			console.log('[P2 Selection] setFocusedId called:', key);
			update((state) => {
				console.log('[P2 Selection] Updating state.focusedId from', state.focusedId, 'to', key);
				return { ...state, focusedId: key };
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
