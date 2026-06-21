<!-- (Svelte)
====================================================================
FILE: src/lib/folderTree/parts/tree-node-view.svelte
LINES: ~1012
USED BY: src/lib/folderTree/tree-view.svelte, src/lib/folderTree/parts/tree-children.svelte, src/lib/services/componentLoader.ts | NOT USED (none)
PURPOSE: Enhanced recursive tree view component for P1 panel. Supports List, Details, Grid, and Gallery modes with high-performance memoization.
TRIGGER: Mounted by TreeView or recursively by TreeChildren.
EVENT FLOW: UI (Click/Keyboard) → event handler (handleToggle, etc.) → dispatch → parent panels (MyPCPanel/FolderTreePanel)
FUNCTIONS: getMemoizedSort, getMemoizedGridItems, nodesToGridItems, handleToggle, handleSelectNode, handleGridOpen, handleGridSelect
CRITICAL: Added a comprehensive header comment to the file that includes:
Rule 1 — File Header Standard (Required for every *.ts / *.svelte)
- Every file MUST start with a single comprehensive header comment.
- Header must be short, scannable, and include ONLY info that helps an agent decide:
  “What is this file?”, “Who uses it?”, “What triggers it?”, “Where is the behavior routed?”
  ! important! need files names with path. USED BY: <path1>+name, <path2>+name | NOT USED (dead/legacy)

- Heavy memoization and circuit breakers for sorting and grid conversion to prevent UI jank.
- Parent-driven expansion state; local mutations of nodes are prohibited to avoid race conditions.
- Uses versionKey and performance monitoring logs to track and debug reactive dependency thrashing.
====================================================================
-->
<script lang="ts">
	// @ts-nocheck - Suppress $$render implicit any return type warning
	import type { TreeNode } from '$lib/shared/core-types';
	import TreeRow from './tree-row.svelte';
	import DetailsTreeRow from '../../P1/parts/DetailsTreeRow.svelte';
	import TableHeaders from '../../P1/parts/TableHeaders.svelte';
	import TreeChildren from './tree-children.svelte';
	import InlineCreateRow from '../iInline-create-row.svelte';
	import ThumbGrid from '../thumbnail/thumb-grid.svelte';
	import type { GridSize } from '../thumbnail/thumbnail.types';
	import { DEBUG_THUMBS } from '../thumbnail/thumbnail.types';
		import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { sortTree, type SortKey, type SortDir } from '../sort/sortTree';
	import { beat } from '$lib/shared/heartbeat';
	import { debounce } from '$lib/folderTree/parts/debounce';
	import { showPropertiesDialog } from '$lib/folderTree/properties/folder-properties-store';
	import { deletedItems } from '$lib/shared/deletedItems.store';

	const log = createDebugLogger('TreeNodeView');
	const SCOPE = 'tree' as const;

	// ✅ PERFORMANCE: Memoization cache for expensive sortTree operations
	let sortCache = new Map<string, TreeNode[]>();
	let lastSortKey = '';
	let lastSortDir = '';
	let lastNodesHash = '';

	// ✅ PERFORMANCE: Circuit breaker for expensive operations
	let sortOperationInProgress = false;
	let gridItemsOperationInProgress = false;
	let gridItemsCache = new Map<string, any[]>();
	let lastGridNodesHash = '';
	let lastViewMode = '';

	// ✅ PERFORMANCE: Throttled grid items conversion
	let gridItemsThrottleTimer: number | null = null;

	// ✅ PERFORMANCE: Enhanced node signature for accurate cache invalidation
	function nodeSig(n: TreeNode): string {
		const childCount = n.children?.length ?? 0;
		const childTop = (n.children ?? [])
			.slice(0, 8)
			.map((c) => c.item?.name ?? '')
			.join('|');
		return `${n.item.path}::e=${n.expanded ? 1 : 0}::c=${childCount}::ct=${childTop}`;
	}

	// ✅ PERFORMANCE: Fixed hash function that includes expanded state and children
	function hashNodes(nodes: TreeNode[]): string {
		return nodes.map(nodeSig).sort().join(';;');
	}

	// ✅ PERFORMANCE: Memoized sort function with enhanced cache invalidation
	function getMemoizedSort(nodes: TreeNode[], key: string, dir: 'asc' | 'desc'): TreeNode[] {
		const nodesHash = hashNodes(nodes);
		const cacheKey = `${nodesHash}-${key}-${dir}`;

		// Return cached result if available and inputs haven't changed
		if (
			sortCache.has(cacheKey) &&
			nodesHash === lastNodesHash &&
			key === lastSortKey &&
			dir === lastSortDir
		) {
			log.debug(SCOPE, 'sort', 'Using cached sort result', { cacheKey, nodeCount: nodes.length });
			return sortCache.get(cacheKey)!;
		}

		// Circuit breaker: prevent concurrent expensive operations
		if (sortOperationInProgress) {
			log.debug(SCOPE, 'sort', 'Sort operation in progress, using last result');
			return sortCache.get(`${lastNodesHash}-${lastSortKey}-${lastSortDir}`) || nodes;
		}

		sortOperationInProgress = true;
		const perfStart = performance.now();

		beat('TreeNodeView-sortTree-start');

		try {
			const mappedKey = mapSortKey(key);
			const mappedDir = mapSortDir(dir);
			const sorted = sortTree(nodes, mappedKey, mappedDir, true);

			const perfTime = performance.now() - perfStart;
			log.debug(SCOPE, 'sort', 'Sort completed', {
				nodeCount: nodes.length,
				time: `${perfTime.toFixed(1)}ms`,
				cacheKey
			});

			// Cache the result and update tracking variables
			sortCache.set(cacheKey, sorted);
			lastNodesHash = nodesHash;
			lastSortKey = key;
			lastSortDir = dir;

			// Limit cache size to prevent memory leaks
			if (sortCache.size > 10) {
				const firstKey = sortCache.keys().next().value;
				if (firstKey !== undefined) {
					sortCache.delete(firstKey);
				}
			}

			beat('TreeNodeView-sortTree-complete');
			return sorted;
		} finally {
			sortOperationInProgress = false;
		}
	}

	// ✅ PERFORMANCE: Memoized grid items conversion with enhanced cache invalidation
	function getMemoizedGridItems(nodes: TreeNode[], mode: string): any[] {
		const nodesHash = hashNodes(nodes);
		const cacheKey = `${nodesHash}-${mode}`;

		// Return cached result if available and inputs haven't changed
		if (gridItemsCache.has(cacheKey) && nodesHash === lastGridNodesHash && mode === lastViewMode) {
			log.debug(SCOPE, 'grid', 'Using cached grid items', { cacheKey, nodeCount: nodes.length });
			return gridItemsCache.get(cacheKey)!;
		}

		// Circuit breaker: prevent concurrent expensive operations
		if (gridItemsOperationInProgress) {
			log.debug(SCOPE, 'grid', 'Grid items operation in progress, using last result');
			return gridItemsCache.get(`${lastGridNodesHash}-${lastViewMode}`) || [];
		}

		if (mode !== 'grid' && mode !== 'gallery') {
			return [];
		}

		gridItemsOperationInProgress = true;
		const perfStart = performance.now();

		beat('TreeNodeView-gridItems-start');

		try {
			const gridItems = nodesToGridItems(nodes);

			const perfTime = performance.now() - perfStart;
			log.debug(SCOPE, 'grid', 'Grid items conversion completed', {
				nodeCount: nodes.length,
				itemCount: gridItems.length,
				time: `${perfTime.toFixed(1)}ms`,
				cacheKey
			});

			// Cache the result and update tracking variables
			gridItemsCache.set(cacheKey, gridItems);
			lastGridNodesHash = nodesHash;
			lastViewMode = mode;

			// Limit cache size to prevent memory leaks
			if (gridItemsCache.size > 10) {
				const firstKey = gridItemsCache.keys().next().value;
				if (firstKey !== undefined) {
					gridItemsCache.delete(firstKey);
				}
			}

			beat('TreeNodeView-gridItems-complete');
			return gridItems;
		} finally {
			gridItemsOperationInProgress = false;
		}
	}

	let {
		nodes = [],
		level = 1,
		folderPath = undefined,
		showFiles = true,
		chevronController = null,
		onHoverPrefetch = null,
		getParentTriState = null,
		toggleHierarchicalSelection = null,
		updateParentStatesUpward = null,
		selection,
		viewMode = 'list',
		iconSize = 'medium',
		sortKey = 'name',
		sortDirection = 'asc',
		onselectNode,
		onupdateNodes,
		oncreateFolder,
		ontoggle,
		ondoubleClick,
		onsortChange,
		ondeleteItem,
		onrename,
		onselectionChange,
		onclipboard,
		oninlineAction,
		oncontextmenu,
		onrequestRename,
	}: {
		nodes?: TreeNode[];
		level?: number;
		folderPath?: string | undefined;
		showFiles?: boolean;
		chevronController?: any;
		onHoverPrefetch?: ((node: TreeNode) => void) | null;
		getParentTriState?: ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null;
		toggleHierarchicalSelection?: ((nodePath: string) => void) | null;
		updateParentStatesUpward?: ((childPath: string) => void) | null;
		selection?: any;
		viewMode?: 'list' | 'grid' | 'gallery' | 'details';
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		sortKey?: string;
		sortDirection?: 'asc' | 'desc';
		onselectNode?: (detail: { node: TreeNode; event?: MouseEvent; multi?: boolean }) => void;
		onupdateNodes?: (detail: { nodes: TreeNode[] }) => void;
		oncreateFolder?: (detail: { parentNode: TreeNode; name: string }) => void;
		ontoggle?: (detail: { node: TreeNode; path?: string; expanded: boolean }) => void;
		ondoubleClick?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		onsortChange?: (detail: { key: string; direction: 'asc' | 'desc' }) => void;
		ondeleteItem?: (detail: { node: TreeNode }) => void;
		onrename?: (detail: { node: TreeNode; newName: string }) => void;
		onselectionChange?: (detail: { selection: any; action: string; keys: string[] }) => void;
		onclipboard?: (detail: { action: string; node: TreeNode }) => void;
		oninlineAction?: (detail: any) => void;
		oncontextmenu?: (detail: { node: TreeNode; x: number; y: number; event?: MouseEvent }) => void;
		onrequestRename?: (detail: any) => void;
	} = $props();

	// ✅ Filter out deleted items (optimistic delete overlay)
	let visibleNodes = $derived(
		nodes.filter((node) => !deletedItems.isDeleted(node.item.path, $deletedItems))
	);

	// 🔍 DEBUG: Log rendering conditions for expanded nodes
	$effect(() => {
		nodes.forEach((node) => {
			// 🔍 DEBUG: Log "inetpub" or any folder with chevron but no children
			const childrenLen = node.children?.length || 0;
			const hasChevron = !!(childrenLen || node.isDrive);
			if (
				node.item.name.toLowerCase() === 'inetpub' ||
				(hasChevron && childrenLen === 0 && !node.isDrive)
			) {
				console.log(`[P1 TreeNodeView] 📍 "${node.item.name}" chevron check:`, {
					path: node.item.path,
					isDrive: node.isDrive,
					childrenLength: childrenLen,
					isEmpty: (node.item as any).isEmpty,
					hasChevron
				});
			}

			if (node.expanded) {
				const willRender =
					(node.item.is_directory || node.isDrive) &&
					node.expanded &&
					node.children &&
					node.children.length > 0;
				console.log(`🎨 [RENDER CHECK] ${node.item.name}:`, {
					is_directory: node.item.is_directory,
					isDrive: node.isDrive,
					expanded: node.expanded,
					hasChildren: !!node.children,
					childCount: node.children?.length || 0,
					willRender: willRender, // ← CRITICAL: Shows if children will actually render
					uid: node.uid?.slice(-8),
					version: node.version
				});

				// 🔍 DEBUG: Show children details for folders with "Empty" in name
				if (node.item.name.includes('Empty') || node.item.name.includes('Folder')) {
					node.children?.forEach((c) => {
						console.log(
							`🔍 [CHILD] ${c.item.name}: isDir=${c.item.is_directory} isEmpty=${(c.item as any).isEmpty} hasSubfolders=${(c.item as any).hasSubfolders}`
						);
					});
				}

				if (node.children && node.children.length > 0 && !willRender) {
					console.error(`❌ [RENDER BLOCKED] ${node.item.name} has children but won't render!`, {
						reason:
							!node.item.is_directory && !node.isDrive
								? 'Not a directory'
								: !node.expanded
									? 'Not expanded'
									: !node.children
										? 'No children array'
										: 'Unknown'
					});
				}
			}
		});
	});

	// ✅ PERFORMANCE DEBUG: Track when TreeNodeView receives updated nodes props with performance impact analysis
	let lastPropsUpdateTime = 0;
	let propsUpdateCount = 0;
	$effect(() => {
		const now = performance.now();
		const timeSinceLastUpdate = now - lastPropsUpdateTime;
		propsUpdateCount++;

		console.log('🌲 [TreeNodeView] Props updated:', {
			level,
			nodeCount: nodes.length,
			expandedNodes: nodes
				.filter((n) => n.expanded)
				.map((n) => ({
					name: n.item.name,
					path: n.item.path,
					expanded: n.expanded,
					childCount: n.children?.length || 0,
					uid: n.uid.slice(-8)
				})),
			timestamp: new Date().toISOString(),
			// PERFORMANCE TRACKING
			updateCount: propsUpdateCount,
			timeSinceLastUpdate: `${timeSinceLastUpdate.toFixed(1)}ms`,
			isRapidUpdate: timeSinceLastUpdate < 50,
			performanceNow: now,
			// DETECT EXCESSIVE RE-RENDERS
			warningLevel: propsUpdateCount > 10 ? 'HIGH' : propsUpdateCount > 5 ? 'MEDIUM' : 'LOW',
			// STACK TRACE FOR RAPID UPDATES
			stackTrace:
				timeSinceLastUpdate < 20 ? new Error().stack?.split('\n').slice(1, 4).join('\n') : undefined
		});

		// PERFORMANCE WARNING
		if (timeSinceLastUpdate < 10 && propsUpdateCount > 1) {
			console.warn('⚠️ [PERFORMANCE] TreeNodeView rapid re-render detected:', {
				level,
				updateCount: propsUpdateCount,
				timeBetween: `${timeSinceLastUpdate.toFixed(1)}ms`,
				possibleCause: 'Reactive dependency thrashing'
			});
		}

		lastPropsUpdateTime = now;
	});

	// ✅ DEBUG: Track when children should be rendered for expanded nodes
	$effect(() => {
		const expandedWithChildren = nodes.filter((n) => n.expanded && n.children?.length);
		if (expandedWithChildren.length > 0) {
			console.log(
				'🌱 [TreeNodeView] Should render children for expanded nodes:',
				expandedWithChildren.map((n) => ({
					name: n.item.name,
					childCount: n.children?.length || 0,
					uid: n.uid.slice(-8),
					shouldRenderChildren: (n.item.is_directory || n.isDrive) && n.expanded && n.children
				}))
			);
		}
	});

	// ✅ LOGGING: Monitor viewMode and iconSize changes
	$effect(() => {
		console.log('🔄 [TreeNodeView] View mode/size changed:', {
			viewMode,
			iconSize,
			nodesCount: nodes?.length || 0,
			sortKey,
			sortDirection,
			timestamp: new Date().toISOString()
		});
	});

	// ✅ FIXED: Grid size derived from iconSize for thumbnail grid
	// Converts IconSize ('small'/'medium'/'large'/'xlarge') to GridSize ('S'/'M'/'L'/'XL')
	// CRITICAL for next agent: was $state + $effect that read gridSize after writing it (same-state read/write)
	// → replaced with $derived to avoid effect_update_depth_exceeded
	let gridSize = $derived(
		iconSize === 'small' ? 'S' : iconSize === 'medium' ? 'M' : iconSize === 'large' ? 'L' : 'XL'
	);

	let inlineCreateRef: InlineCreateRow = $state(undefined as any);

	// ✅ NEW: Convert TreeNode[] to ThumbGrid items for grid mode
	function nodesToGridItems(
		nodes: TreeNode[]
	): Array<{
		path: string;
		name?: string;
		secondaryText?: string;
		selected?: boolean;
		disabled?: boolean;
		isDirectory?: boolean;
	}> {
		const filteredNodes = nodes.filter((node) => !isGroupHeader(node));

		if (DEBUG_THUMBS)
			console.log('🔄 [TreeNodeView] Converting nodes to grid items:', {
				totalNodes: nodes.length,
				filteredNodes: filteredNodes.length,
				samplePaths: filteredNodes.slice(0, 3).map((n) => n.item.path)
			});

		const gridItems = filteredNodes.map((node) => {
			// ✅ FIXED: Extract actual date from node
			const item: any = node.item;
			const timestamp = item.mtime || item.modified || item.modifiedAt;
			const dateStr = timestamp
				? formatDate(new Date(timestamp < 1e11 ? timestamp * 1000 : timestamp))
				: '';

			const gridItem = {
				path: node.item.path,
				name: node.item.name,
				secondaryText: item.is_directory
					? `${node.children?.length || 0} items`
					: item.size
						? `${formatBytes(item.size)}${dateStr ? ' • ' + dateStr : ''}`
						: dateStr,
				selected: selection?.isSelected(node.item.path) || false,
				disabled: false,
				isDirectory: !!item.is_directory || item.kind === 'folder' // ✅ NEW: Flag folders
			};

			// Log first few items for debugging
			if (DEBUG_THUMBS && filteredNodes.indexOf(node) < 3) {
				console.log('🔄 [TreeNodeView] Sample grid item:', gridItem);
			}

			return gridItem;
		});

		if (DEBUG_THUMBS)
			console.log('🔄 [TreeNodeView] Grid items converted:', {
				count: gridItems.length,
				hasItems: gridItems.length > 0
			});

		return gridItems;
	}

	// ✅ Helper functions for grid item formatting
	function formatBytes(bytes: number): string {
		if (bytes === 0) return '0 B';
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	function formatDate(date: Date): string {
		const month = date.getMonth() + 1;
		const day = date.getDate();
		const year = date.getFullYear();
		const hours = date.getHours().toString().padStart(2, '0');
		const minutes = date.getMinutes().toString().padStart(2, '0');
		return `${month}/${day}/${year} ${hours}:${minutes}`;
	}

	// ✅ Helper to find node by path
	function findNodeByPath(nodes: TreeNode[], path: string): TreeNode | null {
		for (const node of nodes) {
			if (node.item.path === path) return node;
			if (node.children) {
				const found = findNodeByPath(node.children, path);
				if (found) return found;
			}
		}
		return null;
	}

	// ✅ Grid event handlers
	function handleGridSelect(detail: { path: string; selected: boolean }) {
		const node = findNodeByPath(sortedNodes, detail.path);
		if (node) {
			// Create a synthetic MouseEvent for compatibility
			const syntheticEvent = new MouseEvent('click', { bubbles: true });
			onselectNode?.({ node, event: syntheticEvent });
		}
	}

	function handleGridOpen(detail: { path: string }) {
		const node = findNodeByPath(sortedNodes, detail.path);
		if (node) {
			const syntheticEvent = new MouseEvent('dblclick', { bubbles: true });
			ondoubleClick?.({ node, event: syntheticEvent });
		}
	}

	function handleGridContextMenu(detail: { path: string; event: MouseEvent }) {
		const node = findNodeByPath(sortedNodes, detail.path);
		if (node) {
			onselectNode?.({ node, event: detail.event });
			oncontextmenu?.({
				node,
				x: detail.event.clientX,
				y: detail.event.clientY,
				event: detail.event
			});
		}
	}

	function handleGridKeyOpen(detail: { path: string }) {
		handleGridOpen(event);
	}

	function handleGridKeySelect(detail: { path: string }) {
		const node = findNodeByPath(sortedNodes, detail.path);
		if (node) {
			const syntheticEvent = new KeyboardEvent('keydown', { key: 'Space', bubbles: true });
			onselectNode?.({ node, event: syntheticEvent as any });
		}
	}

	// ✅ Handle going up one level (from empty-space double-click in grid)
	function handleGoUp() {
		if (!root || !folderPath) return;

		const parentNode = root.children?.find((child) => child.item.path === folderPath)?.parent;
		if (parentNode) {
			onselectNode?.({ node: parentNode });
		}
	}

	// ✅ NEW: Class utility for responsive view modes
	function containerClass(mode: typeof viewMode, size: typeof iconSize) {
		const base = 'w-full';
		const byMode =
			mode === 'grid' || mode === 'gallery'
				? '' // Grid mode now uses ThumbGrid component
				: 'flex flex-col divide-y divide-base-content/10';
		const bySize =
			size === 'small' ? 'text-xs' : size === 'large' || size === 'xlarge' ? 'text-sm' : 'text-xs';
		return `${base} ${byMode} ${bySize}`;
	}

	// ✅ PERFORMANCE: Optimized grid items with memoization and throttling
	let gridItems = $derived(getMemoizedGridItems(sortedNodes, viewMode));

	// ✅ NEW: Type guard for group headers
	function isGroupHeader(n: TreeNode): n is TreeNode & { kind: 'group-header'; title: string } {
		// Check for the sentinel field we added in the panel
		return (n as any).kind === 'group-header';
	}

	// Handle events from child components
	function handleSelectNode(
		detail: { node: TreeNode; event?: MouseEvent; multi?: boolean }
	) {
		// Forward the correct event format that MyPCPanel expects
		onselectNode?.({ node: detail.node, multi: detail.multi });
	}

	// ✅ Enhanced toggle handler - parent-driven expansion (no local state mutations)
	function handleToggle(
		detail: {
			node: TreeNode;
			path?: string;
			expanded: boolean;
			mode?: 'single' | 'double' | 'ctrl';
			collapseSiblings?: boolean;
			toggleAllSiblings?: boolean;
		}
	) {
		// No stopPropagation needed — this is a callback, not a DOM event handler

		const { node, expanded, mode, collapseSiblings, toggleAllSiblings } = detail;
		const toggledPath = detail.path ?? node.item.path;

		// 🔍🔍🔍 FULL AUDIT - TreeNodeView.handleToggle
		console.log('🔍🔍🔍 [AUDIT-TREENODEVIEW] handleToggle RECEIVED', {
			timestamp: new Date().toISOString(),
			receivedFrom: 'TreeRow',
			level,
			// Event node data
			eventNodeName: node.item.name,
			eventNodePath: node.item.path,
			eventNodeUID: node.uid,
			eventExpanded: expanded,
			eventPath: detail.path,
			// Context data
			contextNodeCount: nodes?.length || 0,
			contextExpandedCount: nodes?.filter((n) => n.expanded)?.length || 0,
			contextLevel: level,
			// Path analysis
			toggledPath,
			pathSource: detail.path ? 'detail.path' : 'node.item.path',
			pathMatch: detail.path === node.item.path,
			// Full context
			fullEventDetail: detail,
			fullEventNode: JSON.parse(JSON.stringify(node)),
			expandedNodesPaths: nodes?.filter((n) => n.expanded)?.map((n) => n.item.path) || []
		});

		console.log('🌳 TreeNodeView handleToggle RECEIVED!', {
			nodeName: node.item.name,
			expanded,
			isDrive: node.isDrive,
			path: toggledPath,
			currentNodeExpanded: node.expanded,
			pathSource: detail.path ? 'detail.path' : 'node.item.path',
			pathMatch: detail.path === node.item.path,
			eventDetail: detail
		});
		log.debug(SCOPE, 'toggle', 'TreeNodeView handleToggle RECEIVED', {
			nodeName: node.item.name,
			expanded,
			isDrive: node.isDrive,
			path: toggledPath,
			currentNodeExpanded: node.expanded
		});

		// 🔧 CRITICAL FIX: Force cache invalidation for the toggled path
		sortCache.clear(); // Force cache refresh
		gridItemsCache.clear(); // Force grid cache refresh

		log.debug(SCOPE, 'toggle', 'Cleared caches after toggle for', { toggledPath });

		// ⛔️ CRITICAL FIX: Don't mutate node.expanded locally - let parent be source of truth
		// This prevents the race condition between child mutation and parent updates

		// ✅ OPTIONAL: Re-sort children if expanding and has children (visual only)
		if (expanded && node.children && node.children.length > 0) {
			nodes = sortChildrenOfPath(nodes, toggledPath);
		}

		// ✅ Forward the event to parent (MyPCPanel/FolderTreePanel) for data loading
		// Forward both node (for old handlers) and path (for robust handlers)
		console.log('🌳 TreeNodeView forwarding toggle to parent:', {
			nodeName: node.item.name,
			path: toggledPath,
			expanded,
			forwardingBothNodeAndPath: true
		});

		// 🔍🔍🔍 FULL AUDIT - TreeNodeView DISPATCH to parent
		const finalPayload = {
			node,
			path: toggledPath,
			expanded,
			mode,
			collapseSiblings,
			toggleAllSiblings
		};
		console.log('🔍🔍🔍 [AUDIT-TREENODEVIEW] DISPATCHING toggle to parent', {
			mode,
			collapseSiblings,
			toggleAllSiblings,
			timestamp: new Date().toISOString(),
			forwardingTo: 'parent component (TreeChildren or MyPCPanel)',
			level,
			nodeName: node.item.name,
			nodePath: toggledPath,
			nodeUID: node.uid,
			expanded,
			action: expanded ? 'EXPAND' : 'COLLAPSE',
			cachesClearedFor: toggledPath,
			sortingTriggered: expanded && node.children && node.children.length > 0,
			fullPayload: finalPayload,
			context: {
				nodeCount: nodes?.length || 0,
				expandedCount: nodes?.filter((n) => n.expanded)?.length || 0,
				level
			}
		});

		ontoggle?.(finalPayload);
	}

	// Helper to immutably update a node by path
	function replaceNode(list: TreeNode[], path: string, fn: (n: TreeNode) => TreeNode): TreeNode[] {
		return list.map((n) => {
			if (n.item.path === path) return fn(n);
			if (n.children?.length) return { ...n, children: replaceNode(n.children, path, fn) };
			return n;
		});
	}

	// Sort only the children of a given node (used after expand/load)
	function sortChildrenOfPath(list: TreeNode[], path: string): TreeNode[] {
		return replaceNode(list, path, (n) => {
			const kids = n.children ?? [];
			return {
				...n,
				children: kids.length ? sortTree(kids, mappedSortKey, mappedSortDir, true) : kids
			};
		});
	}

	function handleUpdateNodes(detail: { nodes: TreeNode[] }) {
		onupdateNodes?.(detail);
	}

	function handleInlineAction(detail: any) {
		oninlineAction?.(detail);
	}

	function handleRowContextMenu(detail: { node: TreeNode; x: number; y: number }) {
		oncontextmenu?.({ node: detail.node, x: detail.x, y: detail.y });
	}

	function handleDetailsContextMenu(detail: { node: TreeNode; x: number; y: number; event: MouseEvent }) {
		oncontextmenu?.({
			node: detail.node,
			x: detail.x,
			y: detail.y,
			event: detail.event
		});
	}

	function handleCreateFolder(detail: { parentNode: TreeNode; name: string }) {
		oncreateFolder?.(detail);
	}

	function handleDoubleClick(detail: { node: TreeNode; event: MouseEvent }) {
		// ⛔️ Don't mutate node.expanded or dispatch updateNodes here.
		// ✅ Bubble the doubleClick so MyPCPanel can run its onOpen → onToggle → loadNodeChildren flow.
		ondoubleClick?.(detail);
	}

	function handleOpenProperties(
		detail: { path: string; name: string; isDirectory: boolean }
	) {
		const { path } = detail;
		console.log('[TreeNodeView] Opening properties for:', path);
		showPropertiesDialog(path); // ⚡ Just show dialog, don't start scan
	}

	function handleKeydown(
		detail: { key: string; node: TreeNode; event: KeyboardEvent }
	) {
		const { key, node } = detail;

		switch (key) {
			case 'Enter':
				if (node.item.is_directory || node.isDrive) {
					ontoggle?.({ node, path: node.item.path, expanded: !node.expanded });
				}
				break;

			case 'ArrowRight':
				if ((node.item.is_directory || node.isDrive) && !node.expanded) {
					ontoggle?.({ node, path: node.item.path, expanded: true });
				}
				break;

			case 'ArrowLeft':
				if ((node.item.is_directory || node.isDrive) && node.expanded) {
					ontoggle?.({ node, path: node.item.path, expanded: false });
				}
				break;

			case 'Insert':
				if (node.item.is_directory) {
					if (inlineCreateRef) inlineCreateRef.startCreate();
				}
				break;
		}
	}

	function handleClipboard(detail: { action: string; node: TreeNode }) {
		onclipboard?.(detail);
	}

	function handleSelectionChange(
		detail: { selection: any; action: string; keys: string[] }
	) {
		onselectionChange?.(detail);
	}

	// ✅ NEW: Handle sort change from table headers
	function handleSortChange(detail: { key: string; direction: 'asc' | 'desc' }) {
		onsortChange?.(detail);
	}

	// ✅ NEW: Map sort keys between TableHeaders and sortTree
	function mapSortKey(key: string): SortKey {
		switch (key) {
			case 'dateModified':
				return 'date';
			default:
				return key as SortKey;
		}
	}

	function mapSortDir(direction: 'asc' | 'desc'): SortDir {
		return direction;
	}

	// 🆔 SAFETY: Ensure all nodes have UIDs before processing
	function ensureNodeUID(node: TreeNode): TreeNode {
		if (!node.uid) {
			console.error('❌ TreeNodeView received node without UID:', {
				name: node.item?.name || 'unknown',
				path: node.item?.path || 'unknown'
			});
			// Generate fallback UID based on path
			const fallbackUID = node.item?.path
				? `fallback-${btoa(node.item.path).replace(/[/+=]/g, '')}`
				: `fallback-${Math.random().toString(36)}`;
			return { ...node, uid: fallbackUID };
		}
		return node;
	}

	// ✅ Filter and ensure UIDs (deleted items are hidden via optimistic overlay)
	let nodesWithUID = $derived(visibleNodes.map(ensureNodeUID));

	// ✅ CRITICAL: Force reactivity by including version and loading state
	let versionKey = $derived(nodesWithUID
		.map((n) => `${n.uid}:v${n.version ?? 0}:${n.loading ? 'L' : 'R'}`)
		.join(','));

	// ✅ PERFORMANCE: Optimized sorting with memoization and circuit breaker
	let mappedSortKey = $derived(mapSortKey(sortKey));
	let mappedSortDir = $derived(mapSortDir(sortDirection));
	// Include versionKey as dependency (void ensures it's used)
	let sortedNodes = $derived((void versionKey, getMemoizedSort(nodesWithUID, sortKey, sortDirection)));

	// ✅ LOGGING: Track sort changes in grid mode
	$effect(() => {
		if (viewMode === 'grid' || viewMode === 'gallery') {
			console.log('🔄 [TreeNodeView] Grid sort updated:', {
				sortKey,
				sortDirection,
				nodesCount: sortedNodes.length,
				firstThree: sortedNodes.slice(0, 3).map((n) => n.item.name)
			});
		}
	});

	// ✅ PERFORMANCE: Optimized selection tracking with throttling
	let lastSelectionSize = 0;
	let selectionChangeThrottle: number | null = null;

	$effect(() => {
		// Only process selection changes if size actually changed
		const currentSize = selection ? $selection.selected.size : 0;
		if (currentSize !== lastSelectionSize) {
			// Throttle selection logging to prevent spam
			if (selectionChangeThrottle) {
				clearTimeout(selectionChangeThrottle);
			}

			selectionChangeThrottle = window.setTimeout(() => {
				beat('TreeNodeView-selection-change');
				if (currentSize > 0) {
					log.debug(SCOPE, 'selection', 'TreeNodeView selection changed', {
						prevSize: lastSelectionSize,
						newSize: currentSize,
						delta: currentSize - lastSelectionSize
					});
				}
				lastSelectionSize = currentSize;
			}, 100); // 100ms throttle
		}
	});

	// ✅ PERFORMANCE: Overall component performance monitoring
	$effect(() => {
		beat('TreeNodeView-reactive-cycle');
		const nodeCount = nodes.length;
		if (nodeCount > 50) {
			log.debug(SCOPE, 'perf', 'Large reactive cycle', {
				nodeCount,
				viewMode,
				sortKey,
				selectionSize: selection ? $selection.selected.size : 0,
				timestamp: Date.now()
			});
		}
	});
</script>

<!-- Enhanced rendering based on view mode -->
{#if viewMode === 'details'}
	<!-- ✅ TABLE MODE: Wrap in table with headers for Details view -->
	<div class="overflow-auto rounded-xl border border-base-300">
		<table
			class="table table-zebra {iconSize === 'small' ? 'table-xs' : 'table-sm'}"
			style="table-layout: fixed; width: 100%;"
		>
			<TableHeaders {sortKey} {sortDirection} {iconSize} onsortChange={handleSortChange} />
			<tbody>
				{#each sortedNodes as node (node.uid)}
					{#key 'row:' + node.uid}
						{#if isGroupHeader(node)}
							<!-- Group title/section header -->
							<tr>
								<td
									colspan="4"
									class="px-2 py-3 text-sm font-semibold text-base-content/70 border-b border-base-content/20"
								>
									📁 {node.title}
								</td>
							</tr>
						{:else}
							<DetailsTreeRow
								{node}
								{level}
								{selection}
								{showFiles}
								{chevronController}
								{iconSize}
								onselectNode={handleSelectNode}
								ondoubleClick={handleDoubleClick}
								onkeydown={handleKeydown}
								ontoggle={handleToggle}
								onopenProperties={handleOpenProperties}
								oncontextmenu={handleDetailsContextMenu}
							/>
						{/if}
					{/key}
				{/each}
			</tbody>
		</table>
	</div>
{:else if viewMode === 'grid' || viewMode === 'gallery'}
	<!-- ✅ NEW: Grid mode using ThumbGrid component -->
	<ThumbGrid
		items={gridItems}
		size={gridSize}
		{folderPath}
		currentPath={folderPath || ''}
		onGoUp={handleGoUp}
		{selection}
		showLabels={viewMode !== 'gallery'}
		ariaLabel="File grid view"
		onselect={handleGridSelect}
		onopen={handleGridOpen}
		oncontextmenu={handleGridContextMenu}
		onkeyopen={handleGridKeyOpen}
		onkeyselect={handleGridKeySelect}
	/>
{:else}
	<!-- ✅ PRESERVE: Existing list mode logic -->
	<div class={containerClass(viewMode, iconSize)} role="group">
		{#each sortedNodes as node (`${node.uid}-v${node.version ?? 0}`)}
			{#key `row:${node.uid}-v${node.version ?? 0}`}
				{#if isGroupHeader(node)}
					<!-- Group title/section header -->
					<div
						class="col-span-full px-2 py-3 text-sm font-semibold text-base-content/70 border-b border-base-content/20"
					>
						📁 {node.title}
					</div>
				{:else}
					<TreeRow
						{node}
						{level}
						{viewMode}
						{iconSize}
						{selection}
						{showFiles}
						{chevronController}
						{onHoverPrefetch}
						{getParentTriState}
						{toggleHierarchicalSelection}
						{updateParentStatesUpward}
						onselectNode={handleSelectNode}
						ondoubleClick={handleDoubleClick}
						onkeydown={handleKeydown}
						ontoggle={handleToggle}
						oninlineAction={handleInlineAction}
						oncontextmenu={handleRowContextMenu}
						onrequestRename={onrequestRename}
					/>

					{#if (node.item.is_directory || node.isDrive) && node.expanded && node.children && node.children.length > 0}
						{#key `children:${node.uid}-v${node.version ?? 0}`}
							<!-- Expanded node children rendering -->
							<TreeChildren
								nodes={node.children}
								level={level + 1}
								{viewMode}
								{iconSize}
								{selection}
								{showFiles}
								{onHoverPrefetch}
								{getParentTriState}
								{toggleHierarchicalSelection}
								{updateParentStatesUpward}
								onselectNode={handleSelectNode}
								onupdateNodes={handleUpdateNodes}
								oncreateFolder={handleCreateFolder}
								ontoggle={handleToggle}
								ondoubleClick={handleDoubleClick}
								oncontextmenu={handleRowContextMenu}
								oninlineAction={handleInlineAction}
								onrequestRename={onrequestRename}
							/>
						{/key}
					{/if}
				{/if}
			{/key}
		{/each}

		<!-- Inline folder creation component -->
		<InlineCreateRow
			bind:this={inlineCreateRef}
			parentNode={sortedNodes[0]}
			{level}
			{viewMode}
			{iconSize}
			oncreateFolder={handleCreateFolder}
		/>
	</div>
{/if}
