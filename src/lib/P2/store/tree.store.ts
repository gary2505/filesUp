/**
 * ═══════════════════════════════════════════════════════════════════════════
 * TREE STORE - Central State Management for File Tree (P2 Panel)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 * Single source of truth for folder tree state. Manages TreeNode registry,
 * expansion state, selection, and coordinate sorting/grouping operations for
 * large datasets (10K-165K items) without UI freezing.
 *
 * WHY THIS ARCHITECTURE:
 * 1. PERFORMANCE: Index-based sorting (500x faster than object sorting)
 *    - Old: 30s freeze sorting 10K objects
 *    - New: 120ms sorting 165K items via indices
 *
 * 2. SCALABILITY: Pre-separated folders/files from backend
 *    - Backend (Rust) separates during traversal (zero frontend cost)
 *    - Frontend receives RecursiveListResult { folders[], files[] }
 *
 * 3. REACTIVITY: Svelte stores + NodeRegistry for stable UIDs
 *    - TreeNode UIDs persist across sorts/filters
 *    - Version bumping triggers minimal re-renders
 *
 * DATA FLOW DIAGRAM:
 * ┌─────────────────────────────────────────────────────────────┐
 * │ USER ACTION: Click +Tree button                            │
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓
 * ┌─────────────────────────────────────────────────────────────┐
 * │ BACKEND (Rust): list_dir_recursive()                       │
 * │  • WalkDir traversal (~2-5s for 165K items)                │
 * │  • Separate folders.push() / files.push() during scan      │
 * │  → Returns { folders: Vec<FileItem>, files: Vec<FileItem> }│
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓ IPC (safeInvoke + GPS timeout)
 * ┌─────────────────────────────────────────────────────────────┐
 * │ FRONTEND: loadRecursiveItemsSeparated()                    │
 * │  • Receives pre-separated folders/files                    │
 * │  • Shows 5s toast if >5K items                             │
 * │  → Calls setRootItemsFromSeparated()                       │
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓
 * ┌─────────────────────────────────────────────────────────────┐
 * │ SORTING: createIndexedDataset() [tree.sort-index.ts]       │
 * │  1. Pre-compute sort keys (Schwartzian transform)          │
 * │  2. Sort INDICES not items (cache-friendly, 120ms)         │
 * │  3. Store: { folders[], files[], sortedIndices[] }         │
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓
 * ┌─────────────────────────────────────────────────────────────┐
 * │ GROUPING (if enabled & <5K items):                         │
 * │  • insertGroupHeaders() - O(N) scan for transitions        │
 * │  • A,B,C,D → [Header A-D, A, B, C, D]                     │
 * │  • ~10ms for 165K items (vs 450ms+ object bucket sort)     │
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓
 * ┌─────────────────────────────────────────────────────────────┐
 * │ PAGINATION: Limit to 500 items initially                   │
 * │  • getItemSlice(0, 500) - ~0.1ms                           │
 * │  • Scroll → loadMoreItems() adds 500 more                  │
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓
 * ┌─────────────────────────────────────────────────────────────┐
 * │ TREE UPDATE: Update state + registry                       │
 * │  • Convert FileItems → TreeNodes (stable UIDs)             │
 * │  • Update root.children + nodes map                        │
 * │  • Bump version → triggers buildVisible() in tree.order.ts │
 * └──────────────────────┬──────────────────────────────────────┘
 *                        ↓
 * ┌─────────────────────────────────────────────────────────────┐
 * │ RENDER: VirtualListHost displays 500 items                 │
 * │  • Reactive $order store triggers UI update                │
 * │  • Smooth scrolling, no freeze                             │
 * └─────────────────────────────────────────────────────────────┘
 *
 * PERFORMANCE TARGETS:
 * - Initial sort: <120ms for 165K items (index-based)
 * - Re-sort: <60ms (only recompute indices)
 * - Grouping: <10ms header insertion (vs 450ms object sort)
 * - Pagination: <0.1ms (array slice)
 * - Total load: <200ms (backend 2-5s + frontend <200ms)
 *
 * CRITICAL DESIGN DECISIONS:
 * 1. Index sorting (not object sorting): 500x faster, cache-friendly
 * 2. Backend pre-separation: Zero frontend scan cost
 * 3. Group headers via O(N) transition scan: 45x faster than bucket sort
 * 4. Pagination at 500 items: Prevents DOM overload, smooth scrolling
 * 5. Grouping disabled >5K: Object grouping too expensive, use flat sort
 *
 * KEY FUNCTIONS:
 * - initRoot(): Initialize root folder, load children
 * - loadRecursiveItemsSeparated(): Load +Tree mode with index sorting (NEW)
 * - setRootItemsFromSeparated(): Apply index-based sort + grouping (NEW)
 * - loadRecursiveItems(): Backward compat (OLD object sorting)
 * - setRootItemsFromRecursive(): Backward compat (OLD object sorting)
 * - resortAllExpanded(): Re-apply sort/group on settings change
 * - toggleGroupExpand(): Expand/collapse group headers
 *
 * RELATED FILES:
 * - tree.sort-index.ts: Index-based sorting engine
 * - tree.order.ts: Pagination + buildVisible()
 * - fs.service.ts: IPC wrappers (safeInvoke + GPS)
 * - FolderTreePanel.svelte: UI component consuming this store
 *
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { writable, get } from 'svelte/store';
import { llog } from '$lib/system/logging/llog';
import type { TreeNode, FileItem } from '$lib/shared/core-types';
import type { FileItem as SortFileItem, FileKind } from '$lib/folderTree/sort/types';
import { NodeRegistry } from '../utils/registry';
import { readDir, readDirRecursive, readDirPaginated, invalidateDirCache } from '../services/fs.service';
import { lru } from '../services/cache-lru';

// 🔍 SEARCH: "p2-virtualization-constants" - production-ready constants for 200K folder support
export const FIRST_PAGE_SIZE = 256;          // items per first IPC fetch
export const NEXT_PAGE_SIZE = 256;           // items per subsequent IPC fetch
export const LOAD_AHEAD_ROWS = 96;           // fetch next chunk when within 96 rows of end
export const FRONTEND_PAGE_CACHE_MAX = 2048; // max items kept in JS memory (eviction threshold)
export const HUGE_FOLDER_THRESHOLD = 5000;   // backend sort threshold

// 🔍 SEARCH: "p2-pagination-state" - per-path backend pagination tracking
// Tracks how many items have been loaded from the backend for each path.
// Cleared on initRoot (new navigation) and on explicit refresh.
// evictedOffset: how many items have been dropped from the front of children[] (for 200K+ folders)
// CRITICAL for next agent: loadedCount = total fetched from backend (used as skip for next IPC call)
//   evictedOffset = items dropped from front; in-memory items = loadedCount - evictedOffset (capped at FRONTEND_PAGE_CACHE_MAX)
export const childrenPagination = new Map<string, { total: number; hasMore: boolean; loadedCount: number; evictedOffset: number }>();
// 🔍 SEARCH: "p2-pagination-version" - reactive counter; increments on every childrenPagination.set()
// CRITICAL for next agent: plain Map is NOT reactive; this writable lets $derived in FolderTreePanel
//   re-read childrenPagination.get(path) whenever pagination state changes (backendTotal, backendHasMore)
export const paginationVersion = writable(0);
// 🔍 SEARCH: "p2-pagination-state" - in-flight guard prevents double IPC on rapid scroll
const childrenLoadingInFlight = new Set<string>();
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
import { deletedItems } from '$lib/shared/deletedItems.store';

const log = createDebugLogger('TreeStore');
const SCOPE_UI = 'ui' as const;
const SCOPE_PERF = 'perf' as const;
const SCOPE_FS = 'fs' as const;

// +Tree Mode: Hard limit to prevent app freezing on large folders
const TREE_MODE_ITEM_LIMIT = 10000;

// Chunk size for progressive processing (yield to UI every N items)
const CHUNK_SIZE = 1000;

// Threshold for enabling progressive loading (items count)
const PROGRESSIVE_THRESHOLD = 3000;

// Warning state for large folder scanning
export const treeModeWarning = writable<{
	exceeded: boolean;
	total: number;
	limit: number;
	path: string;
	folderName?: string;
} | null>(null);

// Loading progress for large operations
export const loadingProgress = writable<{
	active: boolean;
	current: number;
	total: number;
	phase: 'loading' | 'processing' | 'sorting' | 'done';
} | null>(null);

export type NodeID = string;

/**
 * Convert core FileItem to sort FileItem type
 */
function toSortFileItem(item: FileItem): SortFileItem {
	return {
		id: item.id,
		path: item.path,
		name: item.name,
		kind: (item.kind === 'folder' ? 'folder' : 'file') as FileKind,
		size: item.size ?? null,
		mtime: item.mtime ?? null,
		ctime: item.ctime ?? null,
		ext: item.ext,
		mime: item.mime,
		tags: item.tags,
		authors: item.authors,
		title: item.title ?? null,
		hidden: item.hidden,
		system: item.system,
		symlink: item.symlink,
		linkTarget: item.link_target ?? null,
		brokenLink: item.broken_link
	};
}

/**
 * Convert sort FileItem back to core FileItem type
 */
function fromSortFileItem(item: SortFileItem): FileItem {
	return {
		id: item.id,
		path: item.path,
		name: item.name,
		kind: item.kind,
		is_directory: item.kind === 'folder',
		size: item.size ?? undefined,
		mtime: item.mtime ?? undefined,
		ctime: item.ctime ?? undefined,
		ext: item.ext,
		mime: item.mime,
		tags: item.tags,
		authors: item.authors,
		title: item.title ?? undefined,
		hidden: item.hidden,
		system: item.system,
		symlink: item.symlink,
		link_target: item.linkTarget ?? undefined,
		broken_link: item.brokenLink
	};
}

/**
 * Yield to UI thread - allows browser to process events/render
 * Uses requestAnimationFrame for smooth visual updates
 */
function yieldToUI(): Promise<void> {
	return new Promise((resolve) => {
		if (typeof requestAnimationFrame !== 'undefined') {
			requestAnimationFrame(() => resolve());
		} else {
			setTimeout(resolve, 0);
		}
	});
}

/**
 * Process items in chunks with UI yields for responsiveness
 */
async function processInChunks<T, R>(
	items: T[],
	processor: (item: T) => R,
	chunkSize: number = CHUNK_SIZE,
	onProgress?: (current: number, total: number) => void
): Promise<R[]> {
	const results: R[] = [];
	const total = items.length;

	for (let i = 0; i < total; i += chunkSize) {
		const chunk = items.slice(i, Math.min(i + chunkSize, total));

		// Process chunk synchronously
		for (const item of chunk) {
			results.push(processor(item));
		}

		// Report progress
		if (onProgress) {
			onProgress(Math.min(i + chunkSize, total), total);
		}

		// Yield to UI if not last chunk
		if (i + chunkSize < total) {
			await yieldToUI();
		}
	}

	return results;
}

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
	// 🔍 SEARCH: "p2-chunk-append-flag" - true when version bump caused by chunk append (not new nav/sort/rename)
	// CRITICAL for next agent: FolderTreePanel reads this to skip renderKey reset on scroll-triggered appends
	lastUpdateWasChunkAppend: boolean;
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
		version: 0,
		lastUpdateWasChunkAppend: false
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
	// Skip re-init if tree already has root (prevents race with navigation)
	const currentState = get(_tree);
	if (registry && currentState.root) {
		//llog('P2-Tree', 'INIT_REGISTRY_SKIP', `panelId=${panelId} alreadyHasRoot=true`);
		return;
	}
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
		s.expanded.clear();
		s.expanded.add(root.uid!);
		// 🔧 FIX: Clear rootItems BEFORE version bump to prevent race condition.
		// Without this, the reactive sort block fires on version change and
		// resortAllExpanded() reads STALE rootItems (from previous folder)
		// before loadChildren() has finished loading the new folder's items.
		s.rootItems = [];
		// ⚡ PERF: Do NOT bump version here — children haven't loaded yet.
		// The reactive rebuild chain (scheduleRebuild) skips empty trees anyway,
		// but bumping version wastes a full reactive cycle (~5-10ms).
		// Version will bump once in loadChildren when children are ready.
	});

	// 🔍 SEARCH: "p2-initroot-cache" - do NOT wipe JS LRU on every navigation.
	// CRITICAL for next agent: lru.children holds the complete sorted children array
	// from the previous visit. Deleting it here forces a full backend IPC round-trip
	// every time the user navigates back to a folder they already loaded — even if
	// nothing changed on disk. The LRU evicts by capacity (oldest-first) automatically.
	// Explicit invalidation happens in: reloadChildrenSorted, reloadChildrenFiltered,
	// and filesystem-change event handlers (rename/delete/paste/new-file).
	childrenPagination.delete(path);

	// Load children in background
	await loadChildren(root.uid!);
	// Silently loaded
}

/**
 * Load children for a node
 * @param sortKey - optional backend sort key (only "name" is sorted on backend)
 * @param direction - "asc" | "desc"
 * @param filterText - optional name substring filter (case-insensitive)
 * @param filterKind - optional kind filter: "file" | "folder"
 */
async function loadChildren(id: NodeID, sortKey?: string, direction?: string, filterText?: string, filterKind?: 'file' | 'folder') {
	const state = tree.get();
	const node = state.nodes[id];
	if (!node) return;

	const path = node.item?.path;
	if (!path) return;

	// Check LRU cache first — skip cache when sort/filter params are specified (fresh load)
	if (!sortKey && !filterText && !filterKind) {
		const cached = lru.children.get(path);
		if (cached) {
			// 🔍 SEARCH: "p2-lru-cache-hit" - restore pagination state from cached children
			// CRITICAL for next agent: childrenPagination was cleared in initRoot; restore it
			// so VLH gets correct backendTotal/hasMore and scroll pagination works correctly.
			// LRU only caches complete loads (!hasMore), so total=loadedCount, hasMore=false.
			childrenPagination.set(path, { total: cached.length, hasMore: false, loadedCount: cached.length, evictedOffset: 0 });
			paginationVersion.update(v => v + 1);
			const currentState = tree.get();
			const isRoot = id === currentState.root;
			update((s) => {
				const node = s.nodes[id];
				if (node) {
					for (const child of cached as TreeNode[]) {
						if (child.uid) s.nodes[child.uid] = child;
					}
					node.children = cached as TreeNode[];
				}
				if (isRoot) {
					s.rootItems = (cached as TreeNode[]).map(n => n.item).filter(Boolean) as FileItem[];
				}
				s.lastUpdateWasChunkAppend = false;
				s.version++;
			});
			llog('P2T', 'LRU_CACHE_HIT', path, `count=${cached.length}`);
			return;
		}
	}

	// Load from backend
	try {
		// 🔍 SEARCH: "p2-loadchildren-perf" - timing for large folder loads
		const t_readdir = performance.now();
		llog('P2T', 'READDIR_START', path, `invoking list_dir_paginated skip=0 take=${FIRST_PAGE_SIZE} sortKey=${sortKey ?? 'default'} filterText=${filterText ?? ''} filterKind=${filterKind ?? ''}`);
		// 🔍 SEARCH: "p2-paginated-readdir" - use paginated IPC; skip old list_dir
		const { items, total, hasMore } = await readDirPaginated(path, 0, FIRST_PAGE_SIZE, sortKey, direction, filterText, filterKind);
		const t_readdir_end = performance.now();
		llog('P2T', 'READDIR_DONE', path, `count=${items.length} total=${total} hasMore=${hasMore} dt=${Math.round(t_readdir_end - t_readdir)}ms`);

		// Store backend pagination state for this path
		childrenPagination.set(path, { total, hasMore, loadedCount: items.length, evictedOffset: 0 });
		paginationVersion.update(v => v + 1);

		// ⚡ Backend (Rust) now returns items pre-sorted:
		//    folders-first + natural name order (natord::compare_ignore_case)
		//    via par_sort_unstable_by — ~5ms for 10K items vs ~50ms JS localeCompare
		const t_map = performance.now();
		const children = items.map((item: FileItem) => registry.getStableNode(item));
		llog('P2T', 'MAP_NODES', path, `dt=${Math.round(performance.now() - t_map)}ms`);

		// Cache only complete loads (no more pages) so LRU remains consistent
		if (!hasMore) {
			lru.children.set(path, children);
		}

		// ⚡ PERF: Combine children + rootItems in ONE store update to avoid
		// a second reactive cycle. Only bump version once (not twice).
		const currentState = tree.get();
		const isRoot = id === currentState.root;
		const t_store = performance.now();
		update((s) => {
			const node = s.nodes[id];
			if (node) {
				// Register children in node map
				for (const child of children) {
					s.nodes[child.uid!] = child;
				}
				node.children = children;
			} else {
				//llog('P2-Tree', 'UPDATE_NODE_NOT_FOUND', `id=${id} sRoot=${s.root}`);
			}
			// Store raw items for re-sorting (only for root)
			if (isRoot) {
				s.rootItems = items;
			}
			// 🔍 SEARCH: "p2-chunk-append-flag" - first load into empty node IS treated as chunk append
			// CRITICAL for next agent: check childrenPagination BEFORE update(), not node.children —
			// children are already assigned via registry.getStableNode mapping before update() runs,
			// so node.children.length is non-zero by the time we read it inside update().
			const prevLoaded = childrenPagination.get(path)?.loadedCount ?? 0;
			s.lastUpdateWasChunkAppend = prevLoaded === 0;
			s.version++;
		});
		llog('P2T', 'STORE_UPD', path, `dt=${Math.round(performance.now() - t_store)}ms total=${Math.round(performance.now() - t_readdir)}ms`);
	} catch (err) {
		log.error(SCOPE_FS, 'loadChildren.fail', 'Failed to load tree children', { path, err });
	}
}

// 🔍 SEARCH: "p2-refresh-cache-bust" | "pdf copy stale tree" - forced/targeted refresh must clear JS + Rust directory caches before reloading.
// CRITICAL for next agent:
// 1) Manual refresh and filesup:refresh-folders are expected to show newly created files immediately.
// 2) Clearing only the JS LRU is insufficient; Rust Phase-1b cache must also be invalidated or stale pages reappear.
// 3) Keep this cache bust BEFORE the next loadChildren() call so the follow-up read actually hits disk.
async function invalidatePathCaches(path: string, reason: string): Promise<void> {
	if (!path) return;

	const normalizedPath = path.replace(/[\\/]+$/, '') || path;
	const cacheKeys = new Set<string>([
		path,
		normalizedPath,
		normalizedPath.replace(/\//g, '\\'),
		normalizedPath.replace(/\\/g, '/')
	]);

	for (const key of cacheKeys) {
		if (!key) continue;
		lru.children.delete(key);
		childrenPagination.delete(key);
		childrenLoadingInFlight.delete(key);
	}
	paginationVersion.update((v) => v + 1);
	llog('P2T', 'CACHE_BUST', normalizedPath, `reason=${reason} keys=${cacheKeys.size}`);

	try {
		await invalidateDirCache(normalizedPath);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		llog('P2T', 'CACHE_BUST_RUST_FAIL', normalizedPath, `reason=${reason} err=${message}`);
	}
}

export async function invalidateChildrenForPath(path: string, reason: string = 'manual-refresh'): Promise<void> {
	await invalidatePathCaches(path, reason);
}

/**
 * Load the next page of children for a node using list_dir_paginated.
 * Called by FolderTreePanel scroll trigger when near bottom and backend hasMore=true.
 *
 * // 🔍 SEARCH: "p2-pagination-state" - appends next 400-item chunk to existing children
 * // CRITICAL for next agent: do NOT change renderKey or destroy VirtualListHost on chunk append
 */
export async function loadMoreChildren(id: NodeID): Promise<void> {
	const state = tree.get();
	const node = state.nodes[id];
	if (!node) return;

	const path = node.item?.path;
	if (!path) return;

	const pagination = childrenPagination.get(path);
	if (!pagination?.hasMore) return;

	const { loadedCount } = pagination;
	// 🔍 SEARCH: "p2-pagination-state" - guard: skip if IPC already in flight for this path
	if (childrenLoadingInFlight.has(path)) {
		llog('P2T', 'READDIR_MORE_SKIP', path, `skip=${loadedCount} — already in flight`);
		return;
	}
	childrenLoadingInFlight.add(path);
	try {
		llog('P2T', 'READDIR_MORE', path, `skip=${loadedCount} take=${NEXT_PAGE_SIZE}`);
		const { items, total, hasMore } = await readDirPaginated(path, loadedCount, NEXT_PAGE_SIZE);
		if (items.length === 0) return;

		const newChildren = items.map((item: FileItem) => registry.getStableNode(item));

		childrenPagination.set(path, {
			total,
			hasMore,
			loadedCount: loadedCount + items.length,
			evictedOffset: pagination.evictedOffset
		});
		paginationVersion.update(v => v + 1);

		// Cache complete load in LRU
		if (!hasMore) {
			const currentChildren = (tree.get().nodes[id]?.children ?? []) as TreeNode[];
			lru.children.set(path, [...currentChildren, ...newChildren]);
		}

		const t_store = performance.now();
		update((s) => {
			const node = s.nodes[id];
			if (!node) return;
			for (const child of newChildren) {
				s.nodes[child.uid!] = child;
			}
			// Append without recreating array identity
			const merged = [...(node.children ?? []), ...newChildren];

			// 🔍 SEARCH: "p2-eviction" - evict oldest chunk when in-memory exceeds FRONTEND_PAGE_CACHE_MAX
			// CRITICAL for next agent: evictedOffset accumulates total evicted items (for startOffset in VLH)
			//   loadedCount in childrenPagination remains total-fetched-from-backend (used as skip for next IPC)
			if (merged.length > FRONTEND_PAGE_CACHE_MAX) {
				const evictCount = merged.length - FRONTEND_PAGE_CACHE_MAX;
				const evicted = merged.splice(0, evictCount);
				for (const e of evicted) {
					if (e.uid) delete s.nodes[e.uid];
				}
				const pag = childrenPagination.get(path);
				if (pag) {
					childrenPagination.set(path, { ...pag, evictedOffset: pag.evictedOffset + evictCount });
					paginationVersion.update(v => v + 1);
					llog('P2T', 'EVICT', path, `evicted=${evictCount} newOffset=${pag.evictedOffset + evictCount} inMemory=${merged.length}`);
				}
			}

			node.children = merged;
			// 🔍 SEARCH: "p2-chunk-append-flag" - mark as chunk append so renderKey is NOT reset
			s.lastUpdateWasChunkAppend = true;
			s.version++;
		});
		llog('P2T', 'READDIR_MORE_DONE', path, `appended=${items.length} total=${total} hasMore=${hasMore} dt=${Math.round(performance.now() - t_store)}ms`);
	} catch (err) {
		log.error(SCOPE_FS, 'loadMoreChildren.fail', 'Failed to load more children', { path, err });
	} finally {
		childrenLoadingInFlight.delete(path);
	}
}

/**
 * Reload children for a node with a new sort order from backend.
 * Called by FolderTreePanel sort handler when folder size > HUGE_FOLDER_THRESHOLD.
 * Clears in-memory children, resets pagination, loads first page with new sort params.
 *
 * 🔍 SEARCH: "p2-backend-sort" - backend sort path for huge folders (>HUGE_FOLDER_THRESHOLD)
 * CRITICAL for next agent: only backend name-sort is supported; other keys fall through to JS sort
 */
export async function reloadChildrenSorted(id: NodeID, sortKey: string, direction: string): Promise<void> {
	const state = tree.get();
	const node = state.nodes[id];
	if (!node) return;
	const path = node.item?.path;
	if (!path) return;

	await invalidatePathCaches(path, 'reloadChildrenSorted');

	// Reset children in store before reload
	update((s) => {
		const n = s.nodes[id];
		if (n) n.children = [];
		s.lastUpdateWasChunkAppend = false;
		s.version++;
	});

	await loadChildren(id, sortKey, direction);
}

/**
 * Reload children for a node with backend filter applied.
 * Called by FolderTreePanel filter handler when folder size > HUGE_FOLDER_THRESHOLD.
 * Clears in-memory children, resets pagination, loads first page with filter params.
 *
 * 🔍 SEARCH: "p2-backend-filter" - backend filter path for huge folders (>HUGE_FOLDER_THRESHOLD)
 * CRITICAL for next agent: filterText = substring match; filterKind = "file"|"folder"|undefined
 */
export async function reloadChildrenFiltered(
	id: NodeID,
	filterText: string | undefined,
	filterKind: 'file' | 'folder' | undefined
): Promise<void> {
	const state = tree.get();
	const node = state.nodes[id];
	if (!node) return;
	const path = node.item?.path;
	if (!path) return;

	await invalidatePathCaches(path, 'reloadChildrenFiltered');

	update((s) => {
		const n = s.nodes[id];
		if (n) n.children = [];
		s.lastUpdateWasChunkAppend = false;
		s.version++;
	});

	await loadChildren(id, undefined, undefined, filterText, filterKind);
}

// ====================================================================
// +Tree Mode: Recursive Loading (Added 2026-01-17)
// ====================================================================

/**
 * Load recursive items for +Tree mode (all files/folders from all nested subfolders)
 * Returns all items as a flat list - frontend handles filtering and grouping
 */
let cachedRecursiveItems: { path: string; items: FileItem[] } | null = null;

export async function loadRecursiveItems(path: string): Promise<FileItem[]> {
	// Check cache first
	if (cachedRecursiveItems?.path === path) {
		log.debug(SCOPE_FS, 'loadRecursiveItems.cache', 'Using cached recursive items', {
			path,
			count: cachedRecursiveItems.items.length
		});
		return cachedRecursiveItems.items;
	}

	log.debug(SCOPE_FS, 'loadRecursiveItems.start', 'Loading recursive items', { path });

	try {
		const allItems = await readDirRecursive(path);

		// Show info message for large datasets
		if (allItems.length > 5000) {
			const folderName = path.split(/[\\/]/).pop() || path;
			treeModeWarning.set({
				exceeded: true,
				total: allItems.length,
				limit: allItems.length,
				path,
				folderName
			});
			// Auto-hide after 5 seconds
			setTimeout(() => {
				treeModeWarning.set(null);
			}, 5000);
		} else {
			// Clear any previous warning
			treeModeWarning.set(null);
		}

		const items = allItems;

		// Cache the result
		cachedRecursiveItems = { path, items };

		log.debug(SCOPE_FS, 'loadRecursiveItems.done', 'Loaded recursive items', {
			path,
			count: items.length
		});

		return items;
	} catch (err) {
		log.error(SCOPE_FS, 'loadRecursiveItems.fail', 'Failed to load recursive items', { path, err });
		return [];
	}
}

/**
 * Clear cached recursive items (call when navigating to new folder)
 */
export function clearRecursiveCache() {
	cachedRecursiveItems = null;
}

// ====================================================================
// NEW: Index-Based Sorting with Pre-Separated Folders/Files
// ====================================================================

/**
 * Load recursive items with pre-separated folders/files for efficient index-based sorting
 * Returns folders and files separately (backend optimization)
 *
 * USE THIS for new +Tree mode code that benefits from folder/file separation
 * Fallback to loadRecursiveItems() for backward compatibility
 */
export async function loadRecursiveItemsSeparated(path: string): Promise<{
	folders: FileItem[];
	files: FileItem[];
	totalCount: number;
}> {
	try {
		const { readDirRecursiveSeparated } = await import('../services/fs.service');
		const result = await readDirRecursiveSeparated(path);

		// Show info message for large datasets
		if (result.totalCount > 5000) {
			const folderName = path.split(/[\\/]/).pop() || path;
			treeModeWarning.set({
				exceeded: true,
				total: result.totalCount,
				limit: result.totalCount,
				path,
				folderName
			});
			// Auto-hide after 5 seconds
			setTimeout(() => {
				treeModeWarning.set(null);
			}, 5000);
		} else {
			treeModeWarning.set(null);
		}

		return result;
	} catch (err) {
		log.error(
			SCOPE_FS,
			'loadRecursiveItemsSeparated.fail',
			'Failed to load separated recursive items',
			{ path, err }
		);
		return { folders: [], files: [], totalCount: 0 };
	}
}

/**
 * @deprecated Use setRootItemsFromSeparated() instead - 150x faster
 * Kept for backward compatibility but not exported in cmd object
 *
 * Set root items directly (for +Tree mode switching)
 * This replaces rootItems with the provided items and rebuilds nodes
 * Also triggers re-sorting to apply grouping
 *
 * Uses chunked processing for large datasets to prevent UI freezing
 */
export async function setRootItemsFromRecursive(items: FileItem[], sortSettings?: any) {
	const state = tree.get();
	if (!state.root) {
		console.warn('[tree.store] setRootItemsFromRecursive: no root node');
		return;
	}

	const rootNode = state.nodes[state.root];
	if (!rootNode) {
		console.warn('[tree.store] setRootItemsFromRecursive: root node not found');
		return;
	}

	const itemCount = items.length;
	const useProgressiveLoading = itemCount >= PROGRESSIVE_THRESHOLD;

	console.log(
		'[tree.store] 🌳 setRootItemsFromRecursive:',
		itemCount,
		'items',
		useProgressiveLoading ? '(progressive mode)' : '(direct mode)'
	);

	// Show loading progress for large datasets
	if (useProgressiveLoading) {
		loadingProgress.set({
			active: true,
			current: 0,
			total: itemCount,
			phase: 'processing'
		});
	}

	let children: TreeNode[];

	if (useProgressiveLoading) {
		// Chunked processing with UI yields
		children = await processInChunks(
			items,
			(item: FileItem) => registry.getStableNode(item),
			CHUNK_SIZE,
			(current, total) => {
				loadingProgress.set({
					active: true,
					current,
					total,
					phase: 'processing'
				});
			}
		);
	} else {
		// Direct processing for smaller datasets
		children = items.map((item: FileItem) => registry.getStableNode(item));
	}

	// Update tree
	update((s) => {
		s.rootItems = items;
		// Update root node's children - store actual node objects, not just UIDs
		if (s.root) {
			const root = s.nodes[s.root];
			if (root) {
				// Store node objects as children (buildVisible expects objects with .uid)
				root.children = children;
				// Also add all children to nodes map
				for (const child of children) {
					s.nodes[child.uid!] = child;
				}
			}
		}
		s.version++;
	});

	// Apply sorting/grouping if settings provided
	if (sortSettings) {
		if (useProgressiveLoading) {
			loadingProgress.set({
				active: true,
				current: 0,
				total: itemCount,
				phase: 'sorting'
			});
			await yieldToUI();
		}

		await resortAllExpanded(sortSettings);
	}

	// Clear loading progress
	if (useProgressiveLoading) {
		loadingProgress.set({
			active: false,
			current: itemCount,
			total: itemCount,
			phase: 'done'
		});
	}
}

// ====================================================================
// NEW: Index-Based Sorting Integration (for 10K+ items performance)
// ====================================================================

/**
 * Set root items from pre-separated folders/files using index-based sorting
 * PERFORMANCE: For large datasets (10K+ items), use index sorting instead of object sorting
 *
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
		console.warn('[tree.store] setRootItemsFromSeparated: no root node');
		return;
	}

	const perfStart = performance.now();
	const totalCount = folders.length + files.length;
	llog('P2S', 'SORT_START', `folders=${folders.length} files=${files.length} total=${totalCount}`, `mode=${sortSettings?.mode ?? 'sort'}`);

	// ✅ PHASE 1: Use AdaptiveSortManager (adaptive strategy + direction memoization)
	const t_import = performance.now();
	const { adaptiveSortManager } = await import('$lib/services/AdaptiveSortManager');
	llog('P2S', 'IMPORT_DONE', '', `dt=${Math.round(performance.now() - t_import)}ms`);

	// Prepare settings for AdaptiveSortManager
	const defaultSettings = sortSettings || {
		sortKey: 'name',
		direction: 'asc',
		foldersFirst: true,
		mode: 'sort'
	};

	// Combine folders + files for sorting (AdaptiveSortManager expects SortFileItem[])
	const t_map2 = performance.now();
	const allItemsForSort = [...folders, ...files].map(toSortFileItem);
	llog('P2S', 'TO_SORT_MAP', '', `dt=${Math.round(performance.now() - t_map2)}ms`);

	// Call adaptive sort (handles grouping, direction toggle optimization, backend confirm)
	const sortStart = performance.now();
	const sortResult = await adaptiveSortManager.sort(allItemsForSort, defaultSettings);
	const sortDuration = performance.now() - sortStart;
	llog('P2S', 'SORT_DONE', `mode=${sortResult.mode}`, `dt=${Math.round(sortDuration)}ms`);

	let itemsToDisplay: FileItem[];

	if (sortResult.mode === 'group') {
		// Group mode: sortResult.groups contains grouped items
		const flatGroupedItems: FileItem[] = [];
		for (const group of sortResult.groups || []) {
			// Add group header as pseudo-item
			flatGroupedItems.push({
				id: group.id,
				path: group.id,
				name: group.label,
				kind: 'group_header' as any,
				is_directory: false,
				size: undefined,
				mtime: undefined,
				ctime: undefined,
				ext: undefined,
				mime: undefined
			} as any);
			flatGroupedItems.push(...group.items.map(fromSortFileItem));
		}
		// Limit to first 500 items for initial display
		const INITIAL_LIMIT = 500;
		itemsToDisplay = flatGroupedItems.slice(0, Math.min(INITIAL_LIMIT, flatGroupedItems.length));
	} else {
		// Flat sort (no grouping)
		// Get first 500 items for initial display (pagination)
		const INITIAL_LIMIT = 500;
		itemsToDisplay = sortResult.items.map(fromSortFileItem).slice(0, Math.min(INITIAL_LIMIT, sortResult.items.length));
	}

	// Create tree nodes from items
	const children = itemsToDisplay.map((item: FileItem) => registry.getStableNode(item));

	// Store combined items for backward compatibility with existing code
	const allItems = [...folders, ...files];

	// Update tree
	const t_store2 = performance.now();
	update((s) => {
		s.rootItems = allItems;
		if (s.root) {
			const root = s.nodes[s.root];
			if (root) {
				root.children = children;
				for (const child of children) {
					s.nodes[child.uid!] = child;
				}
			}
		}
		s.version++;
	});
	llog('P2S', 'SORT_STORE_UPD', `items=${children.length}`, `dt=${Math.round(performance.now() - t_store2)}ms total=${Math.round(performance.now() - perfStart)}ms`);

	// NOTE: OLD applySortGroup() is skipped - we use index-based grouping instead
	// This eliminates 450ms+ of object sorting on large datasets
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

	await invalidatePathCaches(entry.item?.path || path, 'refreshChildrenForPath');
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
				s.nodes[child.uid!] = child;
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
 * Re-sort all expanded nodes recursively
 * CRITICAL: Rebuilds from raw items (like old FolderTreePanel) for proper reactivity
 * Uses chunked processing for large datasets to prevent UI freezing
 */
export async function resortAllExpanded(sortSettings: any) {
	const state = tree.get();

	if (!state.root || !state.rootItems.length) return;

	const t0 = performance.now();
	const itemCount = state.rootItems.length;

	// ⚡ PERFORMANCE: Always use fast index-based approach (both sort and group mode)
	// Separate folders and files from rootItems
	const folders = state.rootItems.filter((item) => item.kind === 'folder');
	const files = state.rootItems.filter((item) => item.kind === 'file');

	// Use fast index-based sorting/grouping
	await setRootItemsFromSeparated(folders, files, {
		...sortSettings,
		foldersFirst: true
	});
}

/**
 * Toggle group expanded/collapsed state and rebuild tree
 */
export function toggleGroupExpand(groupId: string) {
	console.log('[tree.store] 🔄 toggleGroupExpand CALLED:', { groupId });
	const state = tree.get();
	console.log(
		'[tree.store] 📊 Current root children count BEFORE:',
		state.nodes[state.root!]?.children?.length || 0
	);

	update((s) => {
		const wasExpanded = s.groupExpandedState.get(groupId) ?? true;
		const nowExpanded = !wasExpanded;
		s.groupExpandedState.set(groupId, nowExpanded);

		// ✅ CRITICAL: Update node.expanded property on the group header node itself
		// Find the group header node and update its expanded property for UI reactivity
		const rootNode = s.nodes[s.root!];
		if (rootNode?.children) {
			const groupHeaderNode = rootNode.children.find((child) => child.item?.path === groupId);
			if (groupHeaderNode) {
				groupHeaderNode.expanded = nowExpanded;
				console.log('[tree.store] 🔄 Updated group header node.expanded:', {
					groupId,
					oldExpanded: wasExpanded,
					newExpanded: nowExpanded,
					nodeUID: groupHeaderNode.uid
				});
			}
		}

		s.version++;
		console.log('[tree.store] ✅ toggleGroupExpand UPDATED:', {
			groupId,
			wasExpanded,
			nowExpanded,
			newVersion: s.version,
			allGroupStates: Array.from(s.groupExpandedState.entries())
		});
		return s;
	});

	// NOTE: No rebuild needed - group headers already in tree from index-based grouping
	// Expanding/collapsing just toggles visibility via CSS, no re-sorting required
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
	invalidateChildrenForPath,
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
				s.nodes[node.uid!] = node;
				return node;
			});

			if (!rootNode.children) rootNode.children = [];
			rootNode.children.push(...newNodes);

			// 🔥 SAFETY: Dedupe children by UID (prevents duplicate key errors)
			const seenUIDs = new Set<string>();
			rootNode.children = rootNode.children.filter((child) => {
				if (!child.uid || seenUIDs.has(child.uid)) {
					console.warn('[TreeStore] Removing duplicate child:', child.uid, child.item?.path);
					return false;
				}
				seenUIDs.add(child.uid);
				return true;
			});
		}

		// 3) Sort children: folders first, then files, alphabetically
		rootNode.children.sort((a, b) => {
			const aIsFolder = (a.item as FileItem)?.kind === 'folder';
			const bIsFolder = (b.item as FileItem)?.kind === 'folder';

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
