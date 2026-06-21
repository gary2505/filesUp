/**
 * Derived store for visible order
 * Computes flat list of visible node IDs from tree state
 * Only recomputes when version changes
 *
 * PERFORMANCE: For large datasets (>3K items), limits visible list to first 500 items
 * Use pagination to load more items on scroll
 */

import { derived, writable } from 'svelte/store';
import { tree } from './tree.store';
import type { NodeID } from './tree.store';
import { llog } from '$lib/system/logging/llog';

// Pagination constants
const INITIAL_LOAD_LIMIT = 256; // Show first 256 items immediately (matches FIRST_PAGE_SIZE)
const LOAD_MORE_CHUNK = 256;   // Load 256 more items when scrolling (matches NEXT_PAGE_SIZE)
const LARGE_DATASET_THRESHOLD = 200; // Enable pagination for >200 items (was 3000)

export type OrderState = {
	visible: NodeID[]; // flat list of visible node UIDs (limited by pagination)
	version: number; // mirrors tree.version
	totalAvailable: number; // total items available (before pagination limit)
	hasMore: boolean; // true if more items available to load
};

// Pagination state: tracks how many items to show
export const visibleLimit = writable<number>(INITIAL_LOAD_LIMIT);

/**
 * Build flat visible order from tree state
 * Recursively traverses expanded nodes
 *
 * NOTE: Root node is EXCLUDED from visible list (matches old FolderTreePanel behavior)
 * When navigating to folder A2, we show [B1, B2], not [A2, B1, B2]
 *
 * PERFORMANCE: For large datasets, builds full list but allows limiting output
 * @param treeState - tree state
 * @param limit - max items to return (0 = no limit)
 * @returns { all: all visible items, limited: items up to limit }
 */
function buildVisible(treeState: any, limit: number = 0): { limited: NodeID[]; limitReached: boolean } {
	const perfStart = performance.now();
	const result: NodeID[] = [];
	const seen = new Set<NodeID>(); // 🔥 FIX: Prevent duplicate UIDs
	const { nodes, expanded, root } = treeState;

	const rootNode = root ? nodes[root] : null;
	// 🔍 SEARCH: "folder scan" - virtual tree early exit
	let limitReached = false;

	function traverse(id: NodeID, isRoot: boolean = false) {
		// 🔍 SEARCH: "folder scan" - virtual tree early exit: skip when limit reached
		if (limitReached) return;
		// 🔍 SEARCH: "duplicate uid prevention" - skip already-processed nodes
		if (seen.has(id)) {
			// Silently skip duplicates (can happen with circular refs or bad tree structure)
			return;
		}

		// Skip adding root node to visible list (only show its children)
		if (!isRoot) {
			seen.add(id);
			result.push(id);
			// 🔍 SEARCH: "folder scan" - virtual tree early exit: stop at limit
			if (limit > 0 && result.length >= limit) {
				limitReached = true;
				return;
			}
		} else {
			// Mark root as seen even though not added to result
			seen.add(id);
		}

		const node = nodes[id];
		if (!node) return;

		// Group headers are leaf nodes in flat tree - don't traverse into them
		if (node.item?.kind === 'group') {
			return;
		}

		if (!node.children) {
			// 🔍 DEBUG: Log when node has no children
			if (isRoot) {
			//llog('P2-Order', 'ROOT_NO_CHILDREN', `id=${id} hasNode=${!!node}`);
			}
			return;
		}

		// ⚠️ Root is always implicitly expanded; non-root must be in expanded set
		if (!isRoot && !expanded.has(id)) return;

		// For grouped roots, filter children based on group expansion
		// ✅ FIX: Only apply grouping logic if root actually has group headers
		const hasGroupHeaders =
			isRoot &&
			node.children &&
			node.children.length > 0 &&
			node.children[0]?.item?.kind === 'group';

		if (hasGroupHeaders) {
			let currentGroup: string | null = null;
			let groupExpanded = true;

			for (const child of node.children!) {
				if (limitReached) break;
				if (!child.uid) continue;

				// Check if this is a group header
				if (child.item?.kind === 'group') {
					currentGroup = child.item.path;
					groupExpanded = treeState.groupExpandedState.get(currentGroup) ?? true;
					// 🔥 FIX: Use seen set for group headers too
					if (!seen.has(child.uid)) {
						seen.add(child.uid);
						result.push(child.uid); // Always show group header
						if (limit > 0 && result.length >= limit) { limitReached = true; break; }
					}
				} else {
					// Regular item - only add if no active group or group is expanded
					if (!currentGroup || groupExpanded) {
						traverse(child.uid, false);
					}
				}
			}
		} else {
			// Non-root: normal traversal
			// 🔍 DEBUG: Log traversal
			if (isRoot) {
				//llog('P2-Order', 'TRAVERSE_ROOT_CHILDREN', `count=${node.children.length} hasGroupHeaders=${hasGroupHeaders}`);
			}
			for (const child of node.children) {
				if (limitReached) break;
				if (child.uid) {
					traverse(child.uid, false);
				}
			}
		}
	}

	if (root) {
		traverse(root, true); // Mark root as isRoot=true to exclude it
	}

	const perfElapsed = performance.now() - perfStart;
	if (limitReached && perfElapsed > 5) {
		console.log(
			`[P2 Order] ⏱️ Early-exit: ${perfElapsed.toFixed(2)}ms | showing ${result.length} of ${limit}+ items`
		);
	}

	return {
		limited: result,
		limitReached
	};
}

/**
 * Derived store that recomputes when version OR visible limit changes
 * Implements pagination for large datasets to prevent UI freezes
 */
let _lastOrderKey = '';
let _lastOrderResult: OrderState = { visible: [], version: -1, totalAvailable: 0, hasMore: false };

export const order = derived([tree, visibleLimit], ([$tree, $limit]) => {
	// 🔧 FIX: Skip recompute when root is null (no folder loaded)
	if (!$tree.root) {
		if (_lastOrderResult.visible.length === 0) {
			return _lastOrderResult; // Already empty, no change
		}
		_lastOrderKey = '';
		_lastOrderResult = { visible: [], version: -1, totalAvailable: 0, hasMore: false };
		return _lastOrderResult;
	}

	// Dedupe: skip recompute if inputs unchanged
	const key = `${$tree.version}|${$tree.root}|${$tree.expanded.size}|${$limit}`;
	if (key === _lastOrderKey) {
		//llog('P2-Order', 'DERIVED_SKIP_DEDUPE', `key=${key}`); // ? Noisy - removed
		return _lastOrderResult;
	}
	
//llog('P2-Order', 'DERIVED_RECOMPUTE', `version=${$tree.version} limit=${$limit} root=${$tree.root} expandedCount=${$tree.expanded.size}`);

	const { limited, limitReached } = buildVisible($tree, $limit);
	// Use root node's loaded children count as totalAvailable — accurate after paginated IPC load
	const _rootNode = $tree.root ? $tree.nodes[$tree.root] : null;
	const _loadedCount = _rootNode?.children?.length ?? 0;
	const totalAvailable = _loadedCount > limited.length ? _loadedCount : limited.length;
	const hasMore = limitReached || limited.length < _loadedCount;

	_lastOrderKey = key;
	_lastOrderResult = {
		visible: limited,
		version: $tree.version,
		totalAvailable,
		hasMore
	};
	return _lastOrderResult;
});

/**
 * Load more items (called on scroll)
 * Increases visible limit by LOAD_MORE_CHUNK
 */
export function loadMoreItems() {
	visibleLimit.update((current) => current + LOAD_MORE_CHUNK);
}

/**
 * Reset pagination to initial state
 * Call this when navigating to new folder or disabling +Tree
 */
export function resetPagination() {
	visibleLimit.set(INITIAL_LOAD_LIMIT);
	console.log('[P2 Order] 🔄 Pagination reset');
}
