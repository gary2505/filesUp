// src/lib/keyboard/panels-nav-glue.ts
// Glue between your data structures (TreeNode/FileItem + createSelection store)
// and the generic key handlers from key-navigation-helpers.ts.
//
// Tailored to your shapes seen in prior code:
//   interface TreeNode {
//     item: { name: string; path: string; is_directory?: boolean; drive_type?: string };
//     children: TreeNode[];
//     expanded: boolean;
//     loading: boolean;
//     isDrive: boolean;
//   }
//   Selection store comes from createSelection(): { selected:Set<string>, focusedId?:string, anchorId?:string }

import type { TreeNavOptions, ListNavOptions } from '$lib/keyboard/key-navigation-helpers';
import { createTreeKeyHandler, createListKeyHandler } from '$lib/keyboard/key-navigation-helpers';
import {
	selectAllInTreeScope,
	selectAllInListScope,
	type SelectionStoreType
} from '$lib/keyboard/selection-helpers';

export interface TreeNode {
	item: { name: string; path: string; is_directory?: boolean; drive_type?: string };
	children: TreeNode[];
	expanded: boolean;
	loading: boolean;
	isDrive: boolean;
}

// —————————————————————————————————————————
// Indexing & flattening utilities for your TreeNode[]
export function indexTree(roots: TreeNode[]) {
	const parentById = new Map<string, string | undefined>();
	const nodeById = new Map<string, TreeNode>();
	for (const r of roots) dfsIndex(r, undefined);
	function dfsIndex(node: TreeNode, parentId: string | undefined) {
		const id = node.item?.path;
		if (!id) return;
		nodeById.set(id, node);
		parentById.set(id, parentId);
		for (const c of node.children ?? []) dfsIndex(c, id);
	}
	return { parentById, nodeById };
}

export function flattenVisible(roots: TreeNode[]): string[] {
	const order: string[] = [];
	for (const r of roots) dfs(r);
	function dfs(node: TreeNode) {
		const id = node.item?.path;
		if (!id) return;
		order.push(id);
		if (node.expanded && node.children?.length) {
			for (const c of node.children) dfs(c);
		}
	}
	return order;
}

export function getFirstChildId(node: TreeNode | undefined): string | undefined {
	return node?.children?.[0]?.item?.path;
}

// Expand/collapse by ID (mutates the node in-place so Svelte sees change if you replace array or tick)
export function setExpandedById(roots: TreeNode[], id: string, value: boolean): void {
	const { nodeById } = indexTree(roots);
	const n = nodeById.get(id);
	if (n) n.expanded = value;
}

// —————————————————————————————————————————
// FACTORY: Build TreeNavOptions for createTreeKeyHandler using your data
export function makeTreeNavOptions(args: {
	selection: SelectionStoreType;
	getRoots: () => TreeNode[]; // getter to the CURRENT roots array
	onOpen: (id: string) => void; // navigate P3 / open folder
	isRenaming?: () => boolean;
	pageSize?: () => number;
}): TreeNavOptions {
	return {
		selection: args.selection as any, // Type cast to avoid compatibility issues
		getVisibleIds: () => flattenVisible(args.getRoots()),
		isExpanded: (id) => {
			const { nodeById } = indexTree(args.getRoots());
			return !!nodeById.get(id)?.expanded;
		},
		expand: (id) => setExpandedById(args.getRoots(), id, true),
		collapse: (id) => setExpandedById(args.getRoots(), id, false),
		getParentId: (id) => indexTree(args.getRoots()).parentById.get(id),
		getFirstChildId: (id) => {
			const { nodeById } = indexTree(args.getRoots());
			return getFirstChildId(nodeById.get(id));
		},
		onOpen: args.onOpen,
		isRenaming: args.isRenaming,
		pageSize: args.pageSize,
		selectAllInScope: () => {
			const roots = args.getRoots();
			// Get the current focused item directly from the store value
			let focusedId: string | undefined;
			const unsubscribe = args.selection.subscribe((s: any) => {
				focusedId = s.focusedId;
			});
			unsubscribe(); // Immediately unsubscribe since we just want the current value
			selectAllInTreeScope(args.selection, roots, focusedId);
		}
	};
}

// —————————————————————————————————————————
// FACTORY: Build ListNavOptions for createListKeyHandler using your data
export function makeListNavOptions<T extends { path: string }>(args: {
	selection: SelectionStoreType;
	getItems: () => T[]; // items currently rendered in P3
	getColumnCount: () => number; // 1 for Details/List, >1 for grid/icon views
	onOpen: (id: string) => void;
	isRenaming?: () => boolean;
	pageSize?: () => number;
}): ListNavOptions {
	return {
		selection: args.selection as any, // Type cast to avoid compatibility issues
		getOrderIds: () => args.getItems().map((i) => i.path),
		getColumnCount: args.getColumnCount,
		onOpen: args.onOpen,
		isRenaming: args.isRenaming,
		pageSize: args.pageSize,
		selectAllInScope: () => selectAllInListScope(args.selection, args.getItems())
	};
}

// —————————————————————————————————————————
// SVELTE WIRING EXAMPLES — paste into your panels
//
// P1/P2 (tree panels)
// <script lang="ts">
//   import { createTreeKeyHandler } from '$lib/keyboard/key-navigation-helpers';
//   import { makeTreeNavOptions } from '$lib/keyboard/panels-nav-glue';
//   import type { TreeNode } from '$lib/keyboard/panels-nav-glue';
//   import { createSelection } from '$lib/stores/selection';
//
//   export let treeRoots: TreeNode[] = [];
//   const selection = createSelection();
//   let isRenamingFlag = false;
//
//   function navigateTo(id: string) {
//     // update P3 to the folder represented by id
//   }
//
//   const treeOpts = makeTreeNavOptions({
//     selection,
//     getRoots: () => treeRoots,
//     onOpen: navigateTo,
//     isRenaming: () => isRenamingFlag,
//     pageSize: () => 10,
//   });
//   const onTreeKey = createTreeKeyHandler(treeOpts);
// </script>
// <div tabindex="0" onkeydown={onTreeKey}>
//   <!-- your tree rendering here; keep $selection.focusedId in sync with focus ring -->
// </div>
//
// P3 (content list/grid)
// <script lang="ts">
//   import { createListKeyHandler } from '$lib/keyboard/key-navigation-helpers';
//   import { makeListNavOptions } from '$lib/keyboard/panels-nav-glue';
//   import { createSelection } from '$lib/stores/selection';
//   interface FileItem { name: string; path: string; is_directory: boolean; size?: number }
//
//   export let items: FileItem[] = [];
//   const selection = createSelection();
//   let isRenamingFlag = false;
//   let columnCount = 1; // compute from layout if grid
//
//   function openItem(id: string) {
//     // open file or enter folder
//   }
//
//   const listOpts = makeListNavOptions<FileItem>({
//     selection,
//     getItems: () => items,
//     getColumnCount: () => columnCount,
//     onOpen: openItem,
//     isRenaming: () => isRenamingFlag,
//     pageSize: () => 40,
//   });
//   const onListKey = createListKeyHandler(listOpts);
// </script>
// <div tabindex="0" onkeydown={onListKey}>
//   <!-- your list or grid -->
// </div>
//
// NOTES:
// - We recompute indexes from the current roots in each call (simple & safe). If your trees are huge, you can cache
//   indexTree(args.getRoots()) and invalidate the cache whenever roots mutate (expand/collapse or data load).
// - setExpandedById mutates the node; if you rely on immutable patterns, replace the node in its parent's children
//   array or call tick() after toggling so Svelte updates.
// - IDs use item.path; if you switch to a different stable key (e.g., node.key), update the lookups accordingly.
