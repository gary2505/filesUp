/**
 * Central tree state store - single source of truth
 * Provides command API for state mutations
 *
 * ⚡ PERFORMANCE: Uses index-based sorting (tree.sort-index.ts)
 *    - 150x faster than legacy applySortGroup
 *    - 120ms for 165K items (vs 30s+ with object sorting)
 */

import { writable, get } from 'svelte/store';
import type { TreeNode, FileItem } from '$lib/shared/core-types';
import { NodeRegistry } from '$lib/P2/utils/registry';
import { readDir } from '../services/fs.service';
import { lru } from '../services/cache-lru';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { deletedItems } from '$lib/shared/deletedItems.store';
// NOTE: getFolderStatsCached removed - not needed with index-based approach

const log = createDebugLogger('TreeStore');
const SCOPE_UI = 'ui' as const;
const SCOPE_PERF = 'perf' as const;
const SCOPE_FS = 'fs' as const;

export type NodeID = string;

// Per-panel registry (set via initRegistry before use)
let registry: NodeRegistry = new NodeRegistry('default');

export type TreeState = {
	nodes: Record<NodeID, TreeNode>; // stable objects by id
	expanded: Set<NodeID>;
	groupExpandedState: Map<string, boolean>; // group collapse/expand state
	selection: {
		selected: Set<string>;
		anchor: string | null;
	};
	root: NodeID | null;
	rootItems: FileItem[]; // raw items for root (for re-sort)
	version: number; // bumps when visible order needs recompute
};

function createInitialState(): TreeState {
	return {
		nodes: {},
		expanded: new Set(),
		groupExpandedState: new Map(),
		selection: {
			selected: new Set(),
			anchor: null
		},
		root: null,
		rootItems: [],
		version: 0
	};
}

const _tree = writable<TreeState>(createInitialState());

// Public readonly store
export const tree = {
	subscribe: _tree.subscribe,
	get: () => get(_tree)
};

/**
 * Initialize registry for a specific panel (call this first!)
 */
export function initRegistry(panelId: string) {
	registry = new NodeRegistry(panelId);
	_tree.set(createInitialState());
}

/**
 * Internal update helper (mutates state in-place for performance)
 */
function update(fn: (s: TreeState) => void) {
	_tree.update((s) => {
		fn(s);
		return s;
	});
}

/**
 * Initialize root node and load its children
 */
export async function initRoot(path: string, rootNode?: TreeNode) {
	// Create or update root node
	let root: TreeNode;

	if (rootNode) {
		registry.ensureUID(rootNode);
		root = rootNode;
	} else {
		// Create minimal root node from path
		const fakeItem: FileItem = {
			path,
			name: path.split(/[/\\]/).pop() || path,
			kind: 'folder',
			is_directory: true,
			size: 0,
			ext: '',
			mime: '',
			mtime: Date.now(),
			ctime: Date.now(),
			modified: new Date().toISOString(),
			id: path
		};
		root = registry.getStableNode(fakeItem);
	}

	update((s) => {
		s.nodes[root.uid!] = root;
		s.root = root.uid!;
		// 🔧 Clear expanded set on navigation (collapse all folders when going back/forward)
		s.expanded.clear();
		s.expanded.add(root.uid!);
		// 🔧 FIX: Clear rootItems BEFORE version bump to prevent race condition.
		s.rootItems = [];
		// ⚡ PERF: Do NOT bump version here — children haven't loaded yet.
		// Version will bump once in loadChildren when children are ready.
	});

	// Clear cache for this path to ensure fresh data
	lru.children.delete(path);

	// Load children in background
	await loadChildren(root.uid!);
	// Silently loaded
}

/**
 * Load children for a node
 */
async function loadChildren(id: NodeID) {
	const state = tree.get();
	const node = state.nodes[id];
	if (!node) return;

	const path = node.item?.path;
	if (!path) return;

	// Check LRU cache first
	const cached = lru.children.get(path);
	if (cached) {
		updateNodeChildren(id, cached as TreeNode[]);
		return;
	}

	// Load from backend
	try {
		const items = await readDir(path);

		// ⚡ Backend (Rust) now returns items pre-sorted:
		//    folders-first + natural name order (natord::compare_ignore_case)
		//    via par_sort_unstable_by — ~5ms for 10K items vs ~50ms JS localeCompare
		const children = items.map((item: FileItem) => registry.getStableNode(item));

		// Cache result
		lru.children.set(path, children);

		// ⚡ PERF: Combine children + rootItems in ONE store update to avoid
		// a second reactive cycle. Only bump version once (not twice).
		const currentState = tree.get();
		const isRoot = id === currentState.root;
		update((s) => {
			const node = s.nodes[id];
			if (node) {
				// Register children in node map
				for (const child of children) {
					s.nodes[child.uid!] = child;
				}
				node.children = children;
			}
			// Store raw items for re-sorting (only for root)
			if (isRoot) {
				s.rootItems = items;
			}
			s.version++;
		});
	} catch (err) {
		log.error(SCOPE_FS, 'loadChildren.fail', 'Failed to load tree children', { path, err });
	}
}

/**
 * Refresh children for the node that owns the provided path without resetting navigation state.
 */
export async function refreshChildrenForPath(path: string) {
	if (!path) return;
	const state = tree.get();
	// 🔥 FIX: Use case-insensitive path comparison for Windows
	const normalizedPath = path.toLowerCase().replace(/\/$/, '').replace(/\\$/, '');
	const entry = Object.values(state.nodes).find((node) => {
		const nodePath = node.item?.path?.toLowerCase().replace(/\/$/, '').replace(/\\$/, '');
		return nodePath === normalizedPath;
	});
	if (!entry?.uid) {
		console.warn('[tree.store] refreshChildrenForPath: node not found for path:', path);
		return;
	}

	// Invalidate cache so we pick up fresh contents - use original path for cache key
	lru.children.delete(path);
	// Also try normalized versions of the path for cache
	lru.children.delete(entry.item?.path || path);
	await loadChildren(entry.uid);
}

/**
 * Set multiple nodes at once (bulk update)
 */
export function setNodes(nodes: TreeNode[]) {
	update((s) => {
		for (const node of nodes) {
			registry.ensureUID(node);
			s.nodes[node.uid!] = node;
		}
		s.version++;
	});
}

/**
 * Toggle expansion state and load children if expanding
 */
export async function toggleExpand(id: NodeID) {
	const state = tree.get();
	const wasExpanded = state.expanded.has(id);

	update((s) => {
		const node = s.nodes[id];
		if (wasExpanded) {
			s.expanded.delete(id);
			if (node) node.expanded = false;
		} else {
			s.expanded.add(id);
			if (node) node.expanded = true;
		}
		s.version++;
	});

	// Load children if expanding
	if (!wasExpanded) {
		await loadChildren(id);
	}
}

/**
 * Expand node (idempotent)
 */
export function expand(id: NodeID) {
	update((s) => {
		if (!s.expanded.has(id)) {
			s.expanded.add(id);
			const node = s.nodes[id];
			if (node) node.expanded = true;
			s.version++;
		}
	});
}

/**
 * Collapse node (idempotent)
 */
export function collapse(id: NodeID) {
	update((s) => {
		if (s.expanded.has(id)) {
			s.expanded.delete(id);
			const node = s.nodes[id];
			if (node) node.expanded = false;
			s.version++;
		}
	});
}

/**
 * Collapse all expanded nodes
 */
export function collapseAll() {
	update((s) => {
		// Clear all expanded states
		for (const id of s.expanded) {
			const node = s.nodes[id];
			if (node) node.expanded = false;
		}
		s.expanded.clear();
		s.version++;
	});
}

/**
 * Select node (single select)
 */
export function selectSingle(id: string) {
	update((s) => {
		s.selection.selected.clear();
		s.selection.selected.add(id);
		s.selection.anchor = id;
	});
}

/**
 * Toggle selection (multi-select)
 */
export function selectToggle(id: string) {
	update((s) => {
		if (s.selection.selected.has(id)) {
			s.selection.selected.delete(id);
		} else {
			s.selection.selected.add(id);
		}
		s.selection.anchor = id;
	});
}

/**
 * Select range (shift-click)
 */
export function selectRange(id: string, visibleOrder: string[]) {
	update((s) => {
		if (!s.selection.anchor) {
			s.selection.selected.clear();
			s.selection.selected.add(id);
			s.selection.anchor = id;
			return;
		}

		const anchorIdx = visibleOrder.indexOf(s.selection.anchor);
		const targetIdx = visibleOrder.indexOf(id);

		if (anchorIdx === -1 || targetIdx === -1) return;

		const start = Math.min(anchorIdx, targetIdx);
		const end = Math.max(anchorIdx, targetIdx);

		s.selection.selected.clear();
		for (let i = start; i <= end; i++) {
			s.selection.selected.add(visibleOrder[i]);
		}
	});
}

/**
 * Clear all selections
 */
export function clearSelection() {
	update((s) => {
		s.selection.selected.clear();
		s.selection.anchor = null;
	});
}

/**
 * Update node children
 */
export function updateNodeChildren(id: NodeID, children: TreeNode[]) {
	update((s) => {
		const node = s.nodes[id];
		if (node) {
			// Ensure all children have UIDs and are in registry
			for (const child of children) {
				registry.ensureUID(child);
				// Only add if not already in nodes map (prevents duplicate processing)
				if (!s.nodes[child.uid!]) {
					s.nodes[child.uid!] = child;
				}
			}

			// 🔥 FIX: Dedupe children by UID before assignment (prevents duplicate key errors)
			const seenUIDs = new Set<string>();
			const deduped = children.filter((child) => {
				if (!child.uid || seenUIDs.has(child.uid)) {
					return false;
				}
				seenUIDs.add(child.uid);
				return true;
			});

			node.children = deduped;
			s.version++;
		}
	});
}

/**
 * Set root items from pre-separated folders/files using index-based sorting
 * ⚡ PERFORMANCE: 150x faster than legacy applySortGroup
 * @param folders - Pre-separated folder items
 * @param files - Pre-separated file items
 * @param sortSettings - Sort/group settings
 */
export async function setRootItemsFromSeparated(
	folders: FileItem[],
	files: FileItem[],
	sortSettings?: any
) {
	const state = tree.get();
	if (!state.root) {
		console.warn('[P3 tree.store] setRootItemsFromSeparated: no root node');
		return;
	}

	const perfStart = performance.now();
	const totalCount = folders.length + files.length;

	// Import index-based sorting
	const { createIndexedDataset, getItemSlice, insertGroupHeaders } =
		await import('./tree.sort-index');

	// Create indexed dataset with initial sort (default: name asc, foldersFirst=true)
	const defaultSettings = sortSettings || {
		sortKey: 'name',
		direction: 'asc',
		foldersFirst: true
	};

	const dataset = createIndexedDataset(folders, files, defaultSettings);

	// Check if grouping is needed
	const needsGrouping =
		sortSettings?.mode === 'group' && sortSettings?.groupKey && sortSettings.groupKey !== 'none';

	let itemsToDisplay: FileItem[];

	if (needsGrouping) {
		// Index-based grouping (O(N) scan, ~10ms for 165K items)
		// console.log('[P3 tree.store] 🗂️ Applying index-based grouping:', sortSettings.groupKey);
		const groupedItems = insertGroupHeaders(dataset, sortSettings.groupKey, {
			showFolders: sortSettings.groupShowFolders ?? true,
			showFiles: sortSettings.groupShowFiles ?? true
		});

		// Limit to first 500 items for initial display
		const INITIAL_LIMIT = 500;
		itemsToDisplay = groupedItems.slice(0, Math.min(INITIAL_LIMIT, groupedItems.length));

		// console.log('[P3 tree.store] 📊 Index-based grouping complete:', { totalItems: groupedItems.length, displayedItems: itemsToDisplay.length, groupHeaders: itemsToDisplay.filter(item => (item as any).is_group_header).length });
	} else {
		// Flat sort (no grouping)
		// Get first 500 items for initial display (pagination)
		const INITIAL_LIMIT = 500;
		itemsToDisplay = getItemSlice(dataset, 0, Math.min(INITIAL_LIMIT, totalCount));

		// Silent: Index-based sort complete - ${totalCount} total, ${itemsToDisplay.length} displayed
	}

	// Create tree nodes from items
	const children = itemsToDisplay.map((item: FileItem) => registry.getStableNode(item));

	// Store combined items for backward compatibility with existing code
	const allItems = [...folders, ...files];

	// Update tree
	update((s) => {
		s.rootItems = allItems;
		if (s.root) {
			const root = s.nodes[s.root];
			if (root) {
				root.children = children;
				for (const child of children) {
					// Only add if not already in nodes map (prevents duplicate processing)
					if (!s.nodes[child.uid!]) {
						s.nodes[child.uid!] = child;
					}
				}
			}
		}
		s.version++;
	});

	const perfElapsed = performance.now() - perfStart;
	// Silent: setRootItemsFromSeparated complete in ${perfElapsed.toFixed(2)}ms
}

/**
 * Re-sort all expanded nodes using index-based approach
 * ⚡ PERFORMANCE: Always uses fast index-based sorting (150x faster than legacy applySortGroup)
 */
export async function resortAllExpanded(sortSettings: any) {
	const state = tree.get();

	if (!state.root || !state.rootItems.length) return;

	const t0 = performance.now();
	const itemCount = state.rootItems.length;

	// ⚡ PERFORMANCE: Always use fast index-based approach (both sort and group mode)
	// Silent: Using index-based approach for ${itemCount} items

	// Separate folders and files from rootItems
	const folders = state.rootItems.filter((item) => item.kind === 'folder');
	const files = state.rootItems.filter((item) => item.kind === 'file');

	// Use fast index-based sorting/grouping
	await setRootItemsFromSeparated(folders, files, {
		...sortSettings,
		foldersFirst: true
	});

	const perfElapsed = performance.now() - t0;
	// Silent: resortAllExpanded complete in ${perfElapsed.toFixed(2)}ms
}

/**
 * Toggle group expanded/collapsed state
 */
export function toggleGroupExpand(groupId: string) {
	update((s) => {
		const isExpanded = s.groupExpandedState.get(groupId) ?? true;
		s.groupExpandedState.set(groupId, !isExpanded);
		s.version++;
		return s;
	});
}

/**
 * Clear all state (for unmount or reset)
 */
export function clear() {
	_tree.set(createInitialState());
	registry.clear();
}

/**
 * Command API (for component event handlers)
 */
export const cmd = {
	initRegistry,
	initRoot,
	setNodes,
	toggleExpand,
	expand,
	collapse,
	collapseAll,
	selectSingle,
	selectToggle,
	selectRange,
	clearSelection,
	updateNodeChildren,
	refreshChildrenForPath,
	updateNodeName,
	resortAllExpanded,
	removePathsFromRoot,
	addItemsToRoot,
	toggleGroupExpand,
	clear
};

/**
 * Update a node's name and path after rename (efficient, no reload)
 */
export function updateNodeName(oldPath: string, newPath: string, newName: string) {
	if (!oldPath || !newPath || !newName) return;
	const oldLower = oldPath.toLowerCase();

	update((s) => {
		let updatedCount = 0;
		for (const node of Object.values(s.nodes)) {
			const nodePath = node.item?.path;
			if (nodePath && nodePath.toLowerCase() === oldLower) {
				node.item.path = newPath;
				node.item.name = newName;
				updatedCount += 1;
			}
		}
		if (updatedCount === 0) {
			log.warn(SCOPE_UI, 'updateNodeName.notFound', 'Node not found', { oldPath });
			return;
		}

		// Update rootItems entry if present (sorting/grouping uses this)
		if (Array.isArray(s.rootItems) && s.rootItems.length) {
			for (const item of s.rootItems) {
				if (item.path && item.path.toLowerCase() === oldLower) {
					item.path = newPath;
					item.name = newName;
				}
			}
		}

		// Update cache key mapping if needed
		const parentPath = newPath.split(/[/\\]/).slice(0, -1).join('\\');
		if (parentPath) {
			lru.children.delete(parentPath);
		}
		const oldParentPath = oldPath.split(/[/\\]/).slice(0, -1).join('\\');
		if (oldParentPath) {
			lru.children.delete(oldParentPath);
		}

		// Bump version to trigger UI update
		s.version++;

		log.info(SCOPE_UI, 'updateNodeName.success', 'Node name updated', {
			oldPath,
			newPath,
			newName
		});
	});
}

/**
 * Remove one or more items from the CURRENT ROOT folder only,
 * without doing a full refresh from the backend.
 *
 * Used after delete to let rows "collapse up" instead of reloading.
 */
export function removePathsFromRoot(paths: string[]) {
	if (!paths || !paths.length) return;

	const normalize = (p: string) => p.toLowerCase();
	const deleteSet = new Set(paths.map(normalize));

	update((s) => {
		if (!s.root) return s;
		const rootNode = s.nodes[s.root];
		if (!rootNode || !rootNode.item?.path) return s;

		const rootPath = rootNode.item.path;

		// 1) Update raw rootItems (used for sorting / grouping)
		if (Array.isArray(s.rootItems) && s.rootItems.length) {
			s.rootItems = s.rootItems.filter((item) => !deleteSet.has(normalize(item.path)));
		}

		// 2) Update rootNode.children (what Details view actually renders)
		if (Array.isArray(rootNode.children) && rootNode.children.length) {
			const remaining: TreeNode[] = [];

			for (const child of rootNode.children) {
				const childPath = child.item?.path;
				if (childPath && deleteSet.has(normalize(childPath))) {
					// Remove from nodes map + expanded set
					if (child.uid) {
						s.expanded.delete(child.uid);
						delete s.nodes[child.uid];
					}
				} else {
					remaining.push(child);
				}
			}

			rootNode.children = remaining;
		}

		// 3) Invalidate LRU cache for this folder (so later refresh/loadChildren stays correct)
		lru.children.delete(rootPath);

		// 4) Bump version so order/virtual list recomputes
		s.version++;

		return s;
	});
}

/**
 * Add items to the CURRENT ROOT folder without full refresh.
 * Used after copy/paste to add items inline without reloading the entire tree.
 *
 * @param items - FileItems to add (will be converted to TreeNodes)
 */
export function addItemsToRoot(items: FileItem[]) {
	if (!items || !items.length) return;

	update((s) => {
		if (!s.root) return s;
		const rootNode = s.nodes[s.root];
		if (!rootNode || !rootNode.item?.path) return s;

		const rootPath = rootNode.item.path;

		// 🔥 ALWAYS remove incoming items from deleted overlay FIRST
		// This must happen even if the item is a "duplicate" — it may be hidden by the overlay
		// after a delete, and re-pasting should un-hide it.
		const allIncomingPaths = items.map((i) => i.path);
		deletedItems.remove(allIncomingPaths);

		// Build map of existing children by lowercased path for update-in-place
		const existingChildByPath = new Map<string, TreeNode>();
		(rootNode.children || []).forEach((child) => {
			if (child.item?.path) existingChildByPath.set(child.item.path.toLowerCase(), child);
		});

		// Filter out items that already exist (by path, case-insensitive)
		// Check BOTH rootItems AND rootNode.children for complete deduplication
		const existingPaths = new Set<string>();

		// Add paths from rootItems
		(s.rootItems || []).forEach((item) => existingPaths.add(item.path.toLowerCase()));

		// Also add paths from existing children (in case rootItems is out of sync)
		existingChildByPath.forEach((_, lowerPath) => existingPaths.add(lowerPath));

		// Separate items into: truly new vs already existing (needs property update)
		const seenPaths = new Set<string>();
		const newItems: FileItem[] = [];
		const updatedExisting: string[] = [];
		for (const item of items) {
			const lowerPath = item.path.toLowerCase();
			if (seenPaths.has(lowerPath)) continue;
			seenPaths.add(lowerPath);

			if (existingPaths.has(lowerPath)) {
				// Item already exists — update its properties in-place (e.g., kind may have changed)
				const existingChild = existingChildByPath.get(lowerPath);
				if (existingChild) {
					// Update the existing node's item properties via registry
					registry.getStableNode(item, existingChild);
					updatedExisting.push(item.name);
				}
			} else {
				newItems.push(item);
			}
		}

		if (newItems.length === 0 && updatedExisting.length === 0) return s;

		if (newItems.length > 0) {
			// 1) Add to raw rootItems
			if (!s.rootItems) s.rootItems = [];
			s.rootItems.push(...newItems);

			// 2) Create TreeNodes and add to children
			const newNodes: TreeNode[] = newItems.map((item) => {
				const node = registry.getStableNode(item);
				registry.ensureUID(node);
				// Only add if not already in nodes map (prevents duplicate processing)
				if (!s.nodes[node.uid!]) {
					s.nodes[node.uid!] = node;
				}
				return node;
			});

			if (!rootNode.children) rootNode.children = [];
			rootNode.children.push(...newNodes);

			// 🔥 SAFETY: Dedupe children by UID (prevents duplicate key errors)
			const seenUIDs = new Set<string>();
			rootNode.children = rootNode.children.filter((child) => {
				if (!child.uid || seenUIDs.has(child.uid)) {
					return false;
				}
				seenUIDs.add(child.uid);
				return true;
			});
		}

		// 3) Sort children: folders first, then files, alphabetically
		rootNode.children.sort((a, b) => {
			const aIsFolder = a.item?.is_directory || (a.item as any)?.kind === 'folder';
			const bIsFolder = b.item?.is_directory || (b.item as any)?.kind === 'folder';

			if (aIsFolder && !bIsFolder) return -1;
			if (!aIsFolder && bIsFolder) return 1;

			const aName = a.item?.name || '';
			const bName = b.item?.name || '';
			return aName.localeCompare(bName, undefined, { sensitivity: 'base', numeric: true });
		});

		// 4) Invalidate LRU cache
		lru.children.delete(rootPath);

		// 5) Bump version
		s.version++;

		log.info(SCOPE_UI, 'addItemsToRoot', 'Added items to root', {
			newCount: newItems.length,
			updatedCount: updatedExisting.length,
			newNames: newItems.map((i) => i.name),
			updatedNames: updatedExisting
		});

		return s;
	});
}

/**
 * Get registry stats (for debugging)
 */
export function getTreeRegistryStats() {
	return registry.getStats();
}
