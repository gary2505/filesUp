/**
 * This is selectionController.ts
 * Used by: $lib/components/panels/NavigableFileViewPanel.svelte, $lib/components/panels/FileViewPreview.svelte
 * Purpose: Provides selection logic for panels with multi-select support (single, toggle, range, select-all) and keyboard/mouse event handling
 * Trigger: User clicks files with Ctrl/Shift modifiers or presses Ctrl+A in navigable panels
 * Event Flow: handleClick(key, event) → detect modifiers → selectSingle/toggleSingle/selectRange → selection store updated → handleKeyDown(Ctrl+A) → selectAllInScope()
 * Functions: createSelectionController(params), handleClick(key, event), handleKeyDown(event), selectSingle(key), toggleSingle(key), selectRange(fromKey, toKey, additive), selectAllInScope()
 */

import type { SelectionKey } from '../../P2/store/selection.store';

// Selection store interface matching the actual API
interface SelectionStore {
	clear(): void;
	toggle(key: SelectionKey, makeAnchor?: boolean): void;
	rangeTo(key: SelectionKey, visibleKeys: SelectionKey[], additive?: boolean): void;
	selectAll(keys: SelectionKey[]): void;
	setAnchor(key: SelectionKey): void;
	addKeys(keys: SelectionKey[]): void;
	removeKeys(keys: SelectionKey[]): void;
	subscribe: any;
}

export function createSelectionController(params: {
	panelId: 'P1' | 'P2' | 'P3';
	selection: SelectionStore;
	getVisibleKeys: () => SelectionKey[];
}) {
	const { panelId, selection, getVisibleKeys } = params;

	function selectSingle(key: SelectionKey) {
		selection.clear();
		selection.toggle(key, true); // makeAnchor = true
	}

	function toggleSingle(key: SelectionKey) {
		selection.toggle(key, true); // makeAnchor = true
	}

	function selectRange(fromKey: SelectionKey, toKey: SelectionKey, additive = false) {
		const visibleKeys = getVisibleKeys();
		selection.rangeTo(toKey, visibleKeys, additive);
	}

	function selectAllInScope() {
		const visibleKeys = getVisibleKeys();
		selection.selectAll(visibleKeys);
	}

	/**
	 * Handle click events with modifier keys
	 */
	function handleClick(key: SelectionKey, event: { ctrlKey: boolean; shiftKey: boolean }) {
		const { ctrlKey, shiftKey } = event;

		if (shiftKey) {
			// Shift+Click: Range selection
			selectRange(key, key, ctrlKey); // additive if Ctrl+Shift
		} else if (ctrlKey) {
			// Ctrl+Click: Toggle selection
			toggleSingle(key);
		} else {
			// Plain click: Single selection
			selectSingle(key);
		}
	}

	/**
	 * Handle keyboard events
	 */
	function handleKeyDown(event: KeyboardEvent) {
		const { key, ctrlKey, shiftKey } = event;

		// Ctrl+A: Select all (scoped to current panel)
		if (ctrlKey && key.toLowerCase() === 'a') {
			event.preventDefault();
			selectAllInScope();
			return true; // Handled
		}

		// Other navigation keys can be handled by the navigation controller
		return false; // Not handled
	}

	return {
		handleClick,
		handleKeyDown,
		selectSingle,
		toggleSingle,
		selectRange,
		selectAllInScope
	};
}

// Usage example for P3 panel:
// import { treeSelection } from '$lib/stores/selection.store';
//
// const selectionController = createSelectionController({
//   panelId: 'P3',
//   selection: treeSelection,
//   getVisibleKeys: () => currentFiles.map(f => f.path)
// });
//
// // In your FileRow component:
// <div
//   onclick={(e) => selectionController.handleClick(file.path, e)}
//   onkeydown={(e) => selectionController.handleKeyDown(e)}
// >
//   {file.name}
// </div>
