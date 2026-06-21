// src/lib/keyboard/key-navigation-helpers.ts
// Windows Explorer–style keyboard navigation helpers for Trees (P1/P2) and Lists/Grids (P3)
// Works with your createSelection() store: { selected:Set<string>, focusedId?:string, anchorId?:string }

import type { Writable } from 'svelte/store';

export interface SelectionState {
	selected: Set<string>;
	focusedId?: string;
	anchorId?: string;
}
export type SelectionStore = Writable<SelectionState>;

// —————————————————————————————————————————
// Shared selection ops
function focusOnly(sel: SelectionStore, id: string) {
	sel.update((s) => ({ ...s, focusedId: id }));
}
function setSingleSelection(sel: SelectionStore, id: string) {
	sel.update((s) => ({ ...s, selected: new Set([id]), anchorId: id, focusedId: id }));
}
function toggleSelected(sel: SelectionStore, id: string) {
	sel.update((s) => {
		const next = new Set(s.selected);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		return { ...s, selected: next, anchorId: s.anchorId ?? id, focusedId: id };
	});
}
function extendRangeSelection(sel: SelectionStore, order: string[], toId: string) {
	sel.update((s) => {
		const anchor = s.anchorId ?? s.focusedId ?? toId;
		const i1 = order.indexOf(anchor);
		const i2 = order.indexOf(toId);
		if (i1 === -1 || i2 === -1) return { ...s };
		const [a, b] = i1 <= i2 ? [i1, i2] : [i2, i1];
		const next = new Set<string>();
		for (let i = a; i <= b; i++) next.add(order[i]);
		return { ...s, selected: next, anchorId: anchor, focusedId: toId };
	});
}

// —————————————————————————————————————————
// TREE (P1/P2)
export interface TreeNavOptions {
	selection: SelectionStore;
	// Visible order of nodes (IDs) in the tree pane (flattened with current expand/collapse state)
	getVisibleIds: () => string[];
	// Structural helpers
	isExpanded: (id: string) => boolean;
	expand: (id: string) => void;
	collapse: (id: string) => void;
	getParentId: (id: string) => string | undefined;
	getFirstChildId: (id: string) => string | undefined;
	// Optional behavior
	onOpen?: (id: string) => void; // Enter
	isRenaming?: () => boolean; // when true, ignore nav keys
	pageSize?: () => number; // default 10 for PageUp/Down
	// Optional: hook Ctrl+A from here (else handle externally)
	selectAllInScope?: () => void;
}

export function createTreeKeyHandler(opts: TreeNavOptions) {
	const page = () => Math.max(1, Math.floor(opts.pageSize?.() ?? 10));

	function currentFocus($s: SelectionState, vis: string[]): string | undefined {
		// vis array contains normalized IDs, but focusedId might not be normalized
		// Normalize focusedId for comparison
		const normalizedFocusedId = $s.focusedId?.toLowerCase().replace(/\\/g, '/');
		return normalizedFocusedId && vis.includes(normalizedFocusedId) ? normalizedFocusedId : vis[0];
	}

	function moveFocus(delta: number) {
		const vis = opts.getVisibleIds();
		let fid: string | undefined;
		opts.selection.update((s) => {
			fid = currentFocus(s, vis);
			if (!fid) return s;
			const idx = vis.indexOf(fid);
			const next = Math.min(Math.max(idx + delta, 0), vis.length - 1);
			return { ...s, focusedId: vis[next] };
		});
		return fid ? vis[Math.min(Math.max(vis.indexOf(fid) + delta, 0), vis.length - 1)] : undefined;
	}

	function stepTo(index: number) {
		const vis = opts.getVisibleIds();
		const clamped = Math.min(Math.max(index, 0), vis.length - 1);
		const id = vis[clamped];
		if (id) focusOnly(opts.selection, id);
		return id;
	}

	return function onKeyDown(e: KeyboardEvent) {
		if (opts.isRenaming?.()) {
			return; // let editor handle
		}

		const vis = opts.getVisibleIds();
		if (vis.length === 0) {
			return;
		}

		const key = e.key;
		const ctrl = e.ctrlKey || e.metaKey; // mac compat
		const shift = e.shiftKey;

		// Ctrl+A (optional hook)
		if (ctrl && (key === 'a' || key === 'A')) {
			if (opts.selectAllInScope) {
				opts.selectAllInScope();
				e.preventDefault();
			}
			return;
		}

		// Snapshot current focus before handling
		let focused = (() => {
			let cur: string | undefined;
			opts.selection.update((s) => ((cur = currentFocus(s, vis)), s));
			return cur;
		})();

		switch (key) {
			case 'ArrowRight': {
				if (!focused) break;
				const isExp = opts.isExpanded(focused);
				if (!isExp) {
					opts.expand(focused);
				} else {
					const child = opts.getFirstChildId(focused);
					if (child) {
						if (shift) extendRangeSelection(opts.selection, vis, child);
						else if (ctrl) focusOnly(opts.selection, child);
						else setSingleSelection(opts.selection, child);
					}
				}
				e.preventDefault();
				break;
			}
			case 'ArrowLeft': {
				if (!focused) break;
				const isExp = opts.isExpanded(focused);
				if (isExp) {
					opts.collapse(focused);
				} else {
					const parent = opts.getParentId(focused);
					if (parent) {
						if (shift) extendRangeSelection(opts.selection, vis, parent);
						else if (ctrl) focusOnly(opts.selection, parent);
						else setSingleSelection(opts.selection, parent);
					}
				}
				e.preventDefault();
				break;
			}
			case 'ArrowUp':
			case 'ArrowDown': {
				const delta = key === 'ArrowDown' ? +1 : -1;
				const nextId = moveFocus(delta);
				if (nextId) {
					// Arrow keys only move focus (highlight), not selection (checkbox)
					// Shift+Arrow extends selection, Ctrl+Arrow moves focus without changing selection
					if (shift) extendRangeSelection(opts.selection, vis, nextId);
					else focusOnly(opts.selection, nextId); // Always just move focus, don't toggle checkbox
				}
				e.preventDefault();
				break;
			}
			case 'PageDown': {
				const nextIndex = Math.min(vis.length - 1, vis.indexOf(focused ?? vis[0]) + page());
				const id = stepTo(nextIndex);
				if (id) {
					if (shift) extendRangeSelection(opts.selection, vis, id);
					else if (!ctrl) setSingleSelection(opts.selection, id);
				}
				e.preventDefault();
				break;
			}
			case 'PageUp': {
				const nextIndex = Math.max(0, vis.indexOf(focused ?? vis[0]) - page());
				const id = stepTo(nextIndex);
				if (id) {
					if (shift) extendRangeSelection(opts.selection, vis, id);
					else if (!ctrl) setSingleSelection(opts.selection, id);
				}
				e.preventDefault();
				break;
			}
			case 'Home': {
				const id = stepTo(0);
				if (id) {
					if (shift) extendRangeSelection(opts.selection, vis, id);
					else focusOnly(opts.selection, id); // move focus without selecting (same as ArrowUp/Down)
				}
				e.preventDefault();
				break;
			}
			case 'End': {
				const id = stepTo(vis.length - 1);
				if (id) {
					if (shift) extendRangeSelection(opts.selection, vis, id);
					else focusOnly(opts.selection, id); // move focus without selecting (same as ArrowUp/Down)
				}
				e.preventDefault();
				break;
			}
			case 'Enter': {
				if (focused) {
					opts.onOpen?.(focused);
				}
				e.preventDefault();
				break;
			}
			case ' ': // Space opens focused item (preview file / navigate folder)
			case 'Spacebar': {
				if (focused) {
					opts.onOpen?.(focused);
				}
				e.preventDefault();
				break;
			}
			default:
				break;
		}
	};
}

// —————————————————————————————————————————
// LIST/GRID (P3)
export interface ListNavOptions {
	selection: SelectionStore;
	getOrderIds: () => string[]; // linear order of items currently rendered
	getColumnCount: () => number; // 1 for Details/List; >1 for grid/icon views
	onOpen?: (id: string) => void; // Enter
	isRenaming?: () => boolean; // ignore keys while renaming
	pageSize?: () => number; // fallback used when column count is unknown
	selectAllInScope?: () => void; // optional Ctrl+A hook (else handle externally)
}

export function createListKeyHandler(opts: ListNavOptions) {
	const page = () => Math.max(1, Math.floor(opts.pageSize?.() ?? 40));

	function currentFocus($s: SelectionState, order: string[]): string | undefined {
		return $s.focusedId && order.includes($s.focusedId) ? $s.focusedId : order[0];
	}

	function stepIndex(order: string[], fromId: string | undefined, delta: number) {
		if (!fromId) return Math.min(Math.max(0 + delta, 0), order.length - 1);
		const idx = order.indexOf(fromId);
		if (idx === -1) return Math.min(Math.max(0 + delta, 0), order.length - 1);
		return Math.min(Math.max(idx + delta, 0), order.length - 1);
	}

	return function onKeyDown(e: KeyboardEvent) {
		if (opts.isRenaming?.()) return;

		const order = opts.getOrderIds();
		if (order.length === 0) return;

		const key = e.key;
		const ctrl = e.ctrlKey || e.metaKey;
		const shift = e.shiftKey;
		const cols = Math.max(1, Math.floor(opts.getColumnCount?.() ?? 1));

		// Ctrl+A
		if (ctrl && (key === 'a' || key === 'A')) {
			if (opts.selectAllInScope) {
				opts.selectAllInScope();
				e.preventDefault();
			}
			return;
		}

		// Pull focus snapshot
		let focused: string | undefined;
		opts.selection.update((s) => ((focused = currentFocus(s, order)), s));

		const moveTo = (index: number) => {
			const clamped = Math.min(Math.max(index, 0), order.length - 1);
			const id = order[clamped];
			if (!id) return;
			if (shift) extendRangeSelection(opts.selection, order, id);
			else if (ctrl) focusOnly(opts.selection, id);
			else setSingleSelection(opts.selection, id);
		};

		switch (key) {
			case 'ArrowLeft': {
				moveTo(stepIndex(order, focused, -1));
				e.preventDefault();
				break;
			}
			case 'ArrowRight': {
				moveTo(stepIndex(order, focused, +1));
				e.preventDefault();
				break;
			}
			case 'ArrowUp': {
				const delta = cols > 1 ? -cols : -1;
				moveTo(stepIndex(order, focused, delta));
				e.preventDefault();
				break;
			}
			case 'ArrowDown': {
				const delta = cols > 1 ? +cols : +1;
				moveTo(stepIndex(order, focused, delta));
				e.preventDefault();
				break;
			}
			case 'Home': {
				if (shift || ctrl) moveTo(0);
				else focusOnly(opts.selection, order[0]); // move focus without selecting
				e.preventDefault();
				break;
			}
			case 'End': {
				if (shift || ctrl) moveTo(order.length - 1);
				else focusOnly(opts.selection, order[order.length - 1]); // move focus without selecting
				e.preventDefault();
				break;
			}
			case 'PageUp': {
				const delta = cols > 1 ? -cols * Math.max(1, Math.floor(page() / cols)) : -page();
				moveTo(stepIndex(order, focused, delta));
				e.preventDefault();
				break;
			}
			case 'PageDown': {
				const delta = cols > 1 ? +cols * Math.max(1, Math.floor(page() / cols)) : +page();
				moveTo(stepIndex(order, focused, delta));
				e.preventDefault();
				break;
			}
			case 'Enter': {
				if (focused) opts.onOpen?.(focused);
				e.preventDefault();
				break;
			}
			case ' ': // Space opens focused item (preview)
			case 'Spacebar': {
				if (focused) opts.onOpen?.(focused);
				e.preventDefault();
				break;
			}
			default:
				break;
		}
	};
}

// —————————————————————————————————————————
// Quick Svelte wiring examples (copy into your components)
//
// P1/P2 (tree panes)
// import { createTreeKeyHandler } from '$lib/keyboard/key-navigation-helpers';
// const onTreeKey = createTreeKeyHandler({
//   selection,
//   getVisibleIds: () => visibleTreeIds, // keep this in sync with your rendered nodes
//   isExpanded: (id) => expandedSet.has(id),
//   expand: (id) => expandedSet.add(id),
//   collapse: (id) => expandedSet.delete(id),
//   getParentId: (id) => parentById.get(id),
//   getFirstChildId: (id) => firstChildById.get(id),
//   onOpen: (id) => navigateTo(id), // update P3
//   isRenaming: () => isRenamingFlag,
//   pageSize: () => 10,
//   selectAllInScope: () => selectAllInTreeScope(selection, treeRoots, $selection.focusedId),
// });
// <div tabindex="0" onkeydown={onTreeKey}>…</div>
//
// P3 (content list/grid)
// import { createListKeyHandler } from '$lib/keyboard/key-navigation-helpers';
// const onListKey = createListKeyHandler({
//   selection,
//   getOrderIds: () => items.map(i => i.path),
//   getColumnCount: () => computedColumnCount, // 1 for Details, >1 for grid
//   onOpen: (id) => openItem(id),
//   isRenaming: () => isRenamingFlag,
//   pageSize: () => 40,
//   selectAllInScope: () => selectAllInListScope(selection, items),
// });
// <div tabindex="0" onkeydown={onListKey}>…</div>
//
// Notes:
// - Prevent the browser from scrolling the page on arrow/PageUp/Down by always e.preventDefault() when you handle the key.
// - Keep your focus ring / CSS synced with $selection.focusedId.
// - While renaming, set isRenamingFlag=true so keys pass through to the text input.
// - For grids, recompute column count on resize to keep ArrowUp/Down correct.
