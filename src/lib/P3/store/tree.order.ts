/**
 * Derived store for visible order with grouping support
 * Computes flat list of visible node IDs from tree state
 * Supports sorting, grouping, and filtering
 *
 * Only recomputes when version changes
 */

import { derived, get } from 'svelte/store';
import { tree } from './tree.store';
import { sortGroupStore } from './sortGroup.store';
import { activeFilters } from './grouping.store';
import type { NodeID } from './tree.store';
import type { TreeNode } from '$lib/shared/core-types';
import { llog } from '$lib/system/logging/llog';

export type GroupNode = {
	uid: string;
	kind: 'group';
	name: string;
	item: {
		path: string;
		name: string;
		kind: 'group';
		is_directory: false;
	};
};

export type OrderState = {
	visible: NodeID[]; // flat list of visible node UIDs (includes group nodes)
	version: number; // mirrors tree.version
	hasGroups: boolean; // whether grouping is active
};

/**
 * Build flat visible order from tree state
 * Recursively traverses expanded nodes
 *
 * NOTE: Root node is EXCLUDED from visible list (matches old FolderTreePanel behavior)
 * When navigating to folder A2, we show [B1, B2], not [A2, B1, B2]
 */
function buildVisible(treeState: any): NodeID[] {
	const result: NodeID[] = [];
	const seen = new Set<NodeID>(); // 🔥 FIX: Prevent duplicate UIDs
	const { nodes, expanded, root } = treeState;

	const rootNode = root ? nodes[root] : null;

	function traverse(id: NodeID, isRoot: boolean = false) {
		// Skip adding root node to visible list (only show its children)
		if (!isRoot) {
			// 🔥 FIX: Skip if already added (prevents duplicate key errors)
			if (seen.has(id)) {
				// console.warn('[P3 tree.order] ⚠️ Duplicate UID prevented:', id);
				return;
			}
			seen.add(id);
			result.push(id);
		}

		const node = nodes[id];
		if (!node || !node.children) return;

		// ⚠️ Root is always implicitly expanded; non-root must be in expanded set
		if (!isRoot && !expanded.has(id)) return;

		for (const child of node.children) {
			if (child.uid) {
				traverse(child.uid, false);
			}
		}
	}

	if (root) {
		traverse(root, true); // Mark root as isRoot=true to exclude it
	}

	// Only log if unusual count (for debugging)
	if (result.length > 1000) {
		console.warn('[P3 Order] Large visible list:', result.length, 'items');
	}

	return result;
}

/**
 * Apply sorting to visible items
 * Sorts by name, date, size, or type based on sortKey
 */
function applySorting(
	visibleIds: NodeID[],
	nodes: Record<NodeID, TreeNode>,
	sortKey: string,
	direction: 'asc' | 'desc'
): NodeID[] {
	const sorted = [...visibleIds].sort((aId, bId) => {
		const a = nodes[aId];
		const b = nodes[bId];
		if (!a || !b) return 0;

		const aItem = a.item;
		const bItem = b.item;

		// Folders always before files (unless sorting by size/date)
		if (sortKey !== 'size' && sortKey !== 'dateModified') {
			const aIsDir = aItem.is_directory;
			const bIsDir = bItem.is_directory;
			if (aIsDir && !bIsDir) return -1;
			if (!aIsDir && bIsDir) return 1;
		}

		let cmp = 0;
		switch (sortKey) {
			case 'name':
				cmp = aItem.name.localeCompare(bItem.name, undefined, {
					numeric: true,
					sensitivity: 'base'
				});
				break;

			case 'size':
				const aSize = aItem.size || 0;
				const bSize = bItem.size || 0;
				cmp = aSize - bSize;
				break;

			case 'dateModified': {
				const aMtime = (aItem as any).mtime || 0;
				const bMtime = (bItem as any).mtime || 0;
				cmp = aMtime - bMtime;
				break;
			}

			case 'type': {
				const aExt = (aItem as any).ext || '';
				const bExt = (bItem as any).ext || '';
				cmp = aExt.localeCompare(bExt);
				break;
			}

			default:
				cmp = 0;
		}

		return direction === 'asc' ? cmp : -cmp;
	});

	return sorted;
}

/**
 * Create virtual group nodes for grouping mode
 * Inserts synthetic nodes between items to represent groups
 */
function applyGrouping(
	visibleIds: NodeID[],
	nodes: Record<NodeID, TreeNode>,
	groupKey: string
): { visibleIds: NodeID[]; groupNodes: Map<string, GroupNode> } {
	const groupNodes = new Map<string, GroupNode>();
	const result: NodeID[] = [];
	const seenGroups = new Set<string>();

	let groupCounter = 0;

	for (const uid of visibleIds) {
		const node = nodes[uid];
		if (!node) continue;

		const item = node.item;
		let group = '';

		// Determine which group this item belongs to
		switch (groupKey) {
			case 'name': {
				const firstChar = item.name.trim().charAt(0).toUpperCase();
				if (!firstChar) {
					group = '(empty)';
				} else if (firstChar >= 'A' && firstChar <= 'B') {
					group = 'A-B';
				} else if (firstChar >= 'C' && firstChar <= 'H') {
					group = 'C-H';
				} else if (firstChar >= 'J' && firstChar <= 'M') {
					group = 'J-M';
				} else if (firstChar >= 'N' && firstChar <= 'X') {
					group = 'N-X';
				} else {
					group = 'Y-Z';
				}
				break;
			}

			case 'dateModified': {
				const mtime = (item as any).mtime || Date.now();
				const now = Date.now();
				const diff = now - mtime;

				const HOUR = 60 * 60 * 1000;
				const DAY = 24 * HOUR;
				const WEEK = 7 * DAY;
				const MONTH = 30 * DAY;

				if (diff <= HOUR) {
					group = 'Last Hour';
				} else if (diff <= DAY) {
					group = 'Today';
				} else if (diff <= WEEK) {
					group = 'Last Week';
				} else if (diff <= MONTH) {
					group = 'Last Month';
				} else {
					const itemDate = new Date(mtime);
					const nowDate = new Date(now);
					if (itemDate.getFullYear() === nowDate.getFullYear()) {
						group = 'This Year';
					} else {
						group = 'Older';
					}
				}
				break;
			}

			case 'size': {
				const size = item.size || 0;
				const KB = 1024;
				const MB = KB * 1024;
				const GB = MB * 1024;

				if (item.is_directory) {
					group = 'Folders';
				} else if (size <= 100 * KB) {
					group = '< 100 KB';
				} else if (size <= MB) {
					group = '100 KB - 1 MB';
				} else if (size <= 100 * MB) {
					group = '1 - 100 MB';
				} else if (size <= GB) {
					group = '100 MB - 1 GB';
				} else {
					group = '> 1 GB';
				}
				break;
			}

			case 'type': {
				const ext = (item as any).ext || '';
				group = ext ? ext.toUpperCase() : '(no extension)';
				break;
			}

			default:
				group = 'Other';
		}

		// Insert group header if this is the first item in this group
		if (!seenGroups.has(group)) {
			seenGroups.add(group);
			const groupNodeId = `__group_${groupCounter++}`;
			const groupNode: GroupNode = {
				uid: groupNodeId,
				kind: 'group',
				name: group,
				item: {
					path: `group:${group}`,
					name: group,
					kind: 'group',
					is_directory: false
				}
			};
			groupNodes.set(groupNodeId, groupNode);
			result.push(groupNodeId);
		}

		// Add the actual item
		result.push(uid);
	}

	return { visibleIds: result, groupNodes };
}

/**
 * Derived store that computes visible order with sort/group/filter support
 *
 * IMPORTANT: Sorting is applied at each level (root, children of expanded nodes)
 * NOT to the entire flat list - that would break tree hierarchy.
 */
let _lastP3OrderKey = '';
let _lastP3OrderResult: OrderState = { visible: [], version: -1, hasGroups: false };

export const order = derived(
	[tree, sortGroupStore, activeFilters],
	([$tree, $sortGroup, $activeFilters]) => {
		// 🔧 FIX: Skip recompute when root is null (no folder loaded)
		if (!$tree.root) {
			if (_lastP3OrderResult.visible.length === 0) {
				return _lastP3OrderResult; // Already empty, no change
			}
			_lastP3OrderKey = '';
			_lastP3OrderResult = { visible: [], version: -1, hasGroups: false };
			return _lastP3OrderResult;
		}

		// Dedupe: skip recompute if inputs unchanged
		const key = `${$tree.version}|${$tree.root}|${$tree.expanded.size}|${$sortGroup?.sortKey}|${$sortGroup?.direction}|${$sortGroup?.groupKey}|${$sortGroup?.mode}|${$activeFilters?.size ?? 0}`;
		if (key === _lastP3OrderKey) {
			return _lastP3OrderResult;
		}

		let visible = buildVisible($tree);

		// 🔥 FIX: Don't apply sorting to flat list - it breaks tree hierarchy
		// The tree.store.ts already sorts children when loading
		// Sorting entire flat list puts nested children above their siblings

		// Apply grouping (creates synthetic group nodes) - only at root level
		let hasGroups = false;
		if ($sortGroup?.groupKey && $sortGroup.mode === 'group') {
			const { visibleIds, groupNodes } = applyGrouping(visible, $tree.nodes, $sortGroup.groupKey);

			// Inject group nodes into tree.nodes temporarily for rendering
			if (groupNodes.size > 0) {
				hasGroups = true;
				// Note: Component will handle rendering group nodes specially
				// They're included in visible list but not in actual tree structure
			}

			visible = visibleIds;
		}

		_lastP3OrderKey = key;
		_lastP3OrderResult = {
			visible,
			version: $tree.version,
			hasGroups
		};
		return _lastP3OrderResult;
	}
);
