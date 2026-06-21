// src/lib/keyboard/panels-nav-glue.normalized.ts
// Normalized (path-ID safe) glue between your data (TreeNode/FileItem + createSelection)
// and the generic key handlers. Uses lowercase + forward-slash IDs so Windows/mac paths
// compare reliably.
//
// Drop-in replacement for panels-nav-glue.ts. Works with your existing
// key-navigation-helpers.ts and selection store.

import { normalizePathId, idsFromItems } from '$lib/shared/path-id';
import type { TreeNavOptions, ListNavOptions } from '$lib/keyboard/key-navigation-helpers';
import { createTreeKeyHandler, createListKeyHandler } from '$lib/keyboard/key-navigation-helpers';

// Use your custom selection store interface instead of generic Svelte store
export interface SelectionStore {
	subscribe: any;
	replace: (keys: string[]) => void;
	clear: () => void;
	toggle: (key: string, makeAnchor?: boolean) => void;
	setAnchor: (key: string) => void;
	rangeTo: (key: string, visibleKeys: string[], additive?: boolean) => void;
	addKeys: (keys: string[]) => void;
	removeKeys: (keys: string[]) => void;
}

export interface TreeNode {
	item: { name: string; path: string; is_directory?: boolean; drive_type?: string };
	children: TreeNode[];
	expanded: boolean;
	loading: boolean;
	isDrive: boolean;
}

// —————————————————————————————————————————
// Normalized indexing & flattening
export function indexTreeN(roots: TreeNode[]) {
	const parentByIdN = new Map<string, string | undefined>();
	const nodeByIdN = new Map<string, TreeNode>();
	for (const r of roots) dfsIndex(r, undefined);
	function dfsIndex(node: TreeNode, parentIdN: string | undefined) {
		const raw = node.item?.path;
		if (!raw) return;
		const idN = normalizePathId(raw);
		nodeByIdN.set(idN, node);
		parentByIdN.set(idN, parentIdN);
		for (const c of node.children ?? []) dfsIndex(c, idN);
	}
	return { parentByIdN, nodeByIdN };
}

export function flattenVisibleN(roots: TreeNode[]): string[] {
	const orderN: string[] = [];
	for (const r of roots) dfs(r);
	function dfs(node: TreeNode) {
		const raw = node.item?.path;
		if (!raw) return;
		const idN = normalizePathId(raw);
		orderN.push(idN);
		if (node.expanded && node.children?.length) {
			for (const c of node.children) dfs(c);
		}
	}
	return orderN;
}

export function firstChildIdN(node?: TreeNode): string | undefined {
	const raw = node?.children?.[0]?.item?.path;
	return raw ? normalizePathId(raw) : undefined;
}

export function setExpandedByIdN(roots: TreeNode[], idN: string, value: boolean): void {
	const { nodeByIdN } = indexTreeN(roots);
	const n = nodeByIdN.get(idN);
	if (n) n.expanded = value;
}

// —————————————————————————————————————————
// Selection store adapter - converts your custom store to standard Svelte store interface
function createStoreAdapter(customStore: SelectionStore) {
	return {
		subscribe: customStore.subscribe,
		set: (value: any) => {
			// Convert to your store's format and update
			customStore.replace(Array.from(value.selected));
			// Focus is managed through setAnchor in your store
			if (value.anchorId !== undefined) customStore.setAnchor(value.anchorId);
		},
		update: (fn: (s: any) => any) => {
			// Get current value and apply update function
			let currentValue: any;
			const unsubscribe = customStore.subscribe((v: any) => (currentValue = v));
			unsubscribe();

			const newValue = fn(currentValue);

			// Update selection if changed
			if (newValue.selected !== currentValue.selected) {
				customStore.replace(Array.from(newValue.selected));
			}

			// Update anchor if changed
			if (newValue.anchorId !== undefined && newValue.anchorId !== currentValue.anchorId) {
				customStore.setAnchor(newValue.anchorId);
			}

			// Update focusedId if changed - use the store's setFocusedId method
			if (newValue.focusedId !== undefined && newValue.focusedId !== currentValue.focusedId) {
				console.log('[StoreAdapter] 🎯 Focus:', currentValue.focusedId, '→', newValue.focusedId);
				// Use the store's setFocusedId method if available
				if (typeof (customStore as any).setFocusedId === 'function') {
					(customStore as any).setFocusedId(newValue.focusedId);
				}
			}
		}
	};
}

// —————————————————————————————————————————
// Selection helpers (normalized) - use your custom store methods directly
function selectOnlyIdsN(sel: SelectionStore, idsN: string[]) {
	sel.replace(idsN);
	// setAnchor also sets focusedId in your store
	if (idsN.length > 0) {
		sel.setAnchor(idsN[0]);
	}
}

export function selectAllInTreeScopeN(sel: SelectionStore, roots: TreeNode[], focusedIdN?: string) {
	if (!focusedIdN) {
		selectOnlyIdsN(sel, []);
		return;
	}
	const { nodeByIdN } = indexTreeN(roots);
	const node = nodeByIdN.get(focusedIdN);
	const childIdsN = (node?.children ?? [])
		.map((c) => c.item?.path)
		.filter(Boolean)
		.map((p) => normalizePathId(p as string));
	selectOnlyIdsN(sel, childIdsN);
}

export function selectAllInListScopeN<T extends { path: string }>(sel: SelectionStore, items: T[]) {
	selectOnlyIdsN(sel, idsFromItems(items));
}

// —————————————————————————————————————————
// FACTORY (TREE): normalized options for createTreeKeyHandler
export function makeTreeNavOptionsN(args: {
	selection: SelectionStore;
	getRoots: () => TreeNode[];
	onOpen: (idN: string) => void;
	isRenaming?: () => boolean;
	pageSize?: () => number;
}): TreeNavOptions {
	const storeAdapter = createStoreAdapter(args.selection);

	return {
		selection: storeAdapter,
		getVisibleIds: () => flattenVisibleN(args.getRoots()),
		isExpanded: (idN) => !!indexTreeN(args.getRoots()).nodeByIdN.get(idN)?.expanded,
		expand: (idN) => setExpandedByIdN(args.getRoots(), idN, true),
		collapse: (idN) => setExpandedByIdN(args.getRoots(), idN, false),
		getParentId: (idN) => indexTreeN(args.getRoots()).parentByIdN.get(idN),
		getFirstChildId: (idN) => {
			const { nodeByIdN } = indexTreeN(args.getRoots());
			return firstChildIdN(nodeByIdN.get(idN));
		},
		onOpen: args.onOpen,
		isRenaming: args.isRenaming,
		pageSize: args.pageSize,
		selectAllInScope: () => {
			let focusedIdN: string | undefined;
			const unsubscribe = args.selection.subscribe((s: any) => (focusedIdN = s.focusedId));
			unsubscribe();
			selectAllInTreeScopeN(args.selection, args.getRoots(), focusedIdN);
		}
	};
}

// —————————————————————————————————————————
// FACTORY (LIST): normalized options for createListKeyHandler
export function makeListNavOptionsN<T extends { path: string }>(args: {
	selection: SelectionStore;
	getItems: () => T[];
	getColumnCount: () => number;
	onOpen: (idN: string) => void;
	isRenaming?: () => boolean;
	pageSize?: () => number;
}): ListNavOptions {
	const storeAdapter = createStoreAdapter(args.selection);

	return {
		selection: storeAdapter,
		getOrderIds: () => idsFromItems(args.getItems()),
		getColumnCount: args.getColumnCount,
		onOpen: args.onOpen,
		isRenaming: args.isRenaming,
		pageSize: args.pageSize,
		selectAllInScope: () => selectAllInListScopeN(args.selection, args.getItems())
	};
}

// —————————————————————————————————————————
// SVELTE WIRING (normalized)
// P1/P2 (trees)
// import { createTreeKeyHandler } from '$lib/keyboard/key-navigation-helpers';
// import { makeTreeNavOptionsN } from '$lib/keyboard/panels-nav-glue.normalized';
// const treeOpts = makeTreeNavOptionsN({
//   selection,
//   getRoots: () => treeRoots,
//   onOpen: (idN) => navigateTo(idN),
//   isRenaming: () => isRenamingFlag,
//   pageSize: () => 10,
// });
// const onTreeKey = createTreeKeyHandler(treeOpts);
// <div tabindex="0" onkeydown={onTreeKey}>…</div>
//
// P3 (list/grid)
// import { createListKeyHandler } from '$lib/keyboard/key-navigation-helpers';
// import { makeListNavOptionsN } from '$lib/keyboard/panels-nav-glue.normalized';
// const listOpts = makeListNavOptionsN<FileItem>({
//   selection,
//   getItems: () => items,
//   getColumnCount: () => columnCount,
//   onOpen: (idN) => openItem(idN),
//   isRenaming: () => isRenamingFlag,
//   pageSize: () => 40,
// });
// const onListKey = createListKeyHandler(listOpts);
// <div tabindex="0" onkeydown={onListKey}>…</div>
//
// Notes:
// - Your selection store will now contain normalized IDs only.
// - When you compare with raw paths elsewhere, normalize first: normalizePathId(raw).
// - If trees are large, cache indexTreeN results and invalidate on expand/collapse or data refresh.
