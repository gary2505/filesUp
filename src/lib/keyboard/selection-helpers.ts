// src/lib/keyboard/selection-helpers.ts
// Helpers to implement Explorer-like Ctrl+A ("select all in scope")
// for your three panels: P1 (left tree), P2 (right tree), P3 (content list).
//
// Assumptions:
// - Selection store shape matches your createSelection():
//     { selected: Set<string>; focusedId: string | null; anchorId: string | null; last: string | null }
//   where IDs are stable item identifiers (use item.path for files/folders).
// - TreeNode has shape: { item: { path: string }, children?: TreeNode[] }
//   (expanded/collapsed state is irrelevant for Ctrl+A because we only take
//   direct children of the focused node as requested.)

import type { Selection } from '$lib/P2/store/selection.store';

export interface FileItem {
	path: string; /* other props optional */
}
export interface TreeNode {
	item: { path: string };
	children?: TreeNode[];
	expanded?: boolean;
	// you may have more fields; they are not required here
}

// Type for the selection store created by createSelection()
export interface SelectionStoreType {
	subscribe: any;
	set?: any; // Add set method for compatibility
	update?: any; // Add update method for compatibility
	replace: (keys: string[]) => void;
	clear: () => void;
	toggle: (key: string, makeAnchor?: boolean) => void;
	setAnchor: (key: string) => void;
	rangeTo: (key: string, visibleKeys: string[], additive?: boolean) => void;
	addKeys: (keys: string[]) => void;
	removeKeys: (keys: string[]) => void;
}

/**
 * Select all direct children of the currently focused tree node.
 * Works for both P1 (MyPC/left tree) and P2 (right tree).
 *
 * @param sel selection store returned by createSelection()
 * @param roots array of root nodes for the tree (top-level groups/drives)
 * @param focusedPath path (ID) of the focused node (from $selection.focusedId)
 */
export function selectAllInTreeScope(
	sel: SelectionStoreType,
	roots: TreeNode[],
	focusedPath?: string
) {
	const node = focusedPath ? findNodeByPath(roots, focusedPath) : undefined;
	const childIds = (node?.children ?? [])
		.map((c) => c.item?.path)
		.filter((p): p is string => Boolean(p));

	// Only direct children – never recurse.
	applySelectAll(sel, childIds);
}

/**
 * Select all items currently listed in the content pane (P3).
 * Call with the items you are rendering for the active directory.
 */
export function selectAllInListScope(sel: SelectionStoreType, items: FileItem[]) {
	const ids = items.map((i) => i.path).filter((p): p is string => Boolean(p));
	applySelectAll(sel, ids);
}

/** Internal: DFS utility to find a node by its item.path */
export function findNodeByPath(roots: TreeNode[], path: string): TreeNode | undefined {
	for (const r of roots) {
		const hit = dfs(r, path);
		if (hit) return hit;
	}
	return undefined;
}

function dfs(node: TreeNode, path: string): TreeNode | undefined {
	if (node.item?.path === path) return node;
	for (const c of node.children ?? []) {
		const h = dfs(c, path);
		if (h) return h;
	}
	return undefined;
}

/** Internal: replace selection with given IDs and set anchor/focus sensibly */
function applySelectAll(sel: SelectionStoreType, ids: string[]) {
	if (ids.length === 0) {
		// Nothing to select – use replace method with empty array
		sel.replace([]);
		return;
	}

	// Use the replace method from our createSelection store
	sel.replace(ids);
}

// ————————————————————————————————————————————————————————————————
// Example wiring (copy into your components):
//
// P1/P2 (tree panels):
// import { selectAllInTreeScope } from "$lib/keyboard/selection-helpers";
// function onKeyDown(e: KeyboardEvent) {
//   if (e.ctrlKey && (e.key === 'a' || e.key === 'A')) {
//     // treeRoots: TreeNode[] for this panel
//     // $selection.focusedId must be set by your focus/arrow handlers
//     selectAllInTreeScope(selection, treeRoots, $selection.focusedId);
//     e.preventDefault();
//   }
// }
//
// P3 (content pane):
// import { selectAllInListScope } from "$lib/keyboard/selection-helpers";
// function onKeyDown(e: KeyboardEvent) {
//   if (e.ctrlKey && (e.key === 'a' || e.key === 'A')) {
//     // items: FileItem[] you currently render for the folder
//     selectAllInListScope(selection, items);
//     e.preventDefault();
//   }
// }
//
// Notes:
// - Ensure your arrow-key logic keeps $selection.focusedId updated.
// - Shift+Arrow range selection should use the same ID order you render.
// - If a panel is in rename mode, skip global key handlers.
