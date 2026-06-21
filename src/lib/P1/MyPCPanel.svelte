<!-- (Svelte)
====================================================================
FILE: src/lib/P1/MyPCPanel.svelte
LINES: ~2572
USED BY: src/lib/features/sidepanel/side-panel.svelte (P1 panel slot) | NOT USED (none)
PURPOSE: Main P1 folder navigation panel. Renders drive list, tree view, selection state, and handles clipboard, context menu, and folder expansion with bulletproof expand guards.
TRIGGER: Mounted by side-panel.svelte as P1 panel component.
EVENT FLOW: UI (Click/Keyboard) → TreeNodeView handlers → onToggle (with guardedExpand) → loadNodeChildren → folder-scan-service → tree state update
FUNCTIONS: loadDrives, loadNodeChildren, onToggle, handleSelectNode, handleDoubleClick, handleCreateFolder, selectAllInTree, handleContextMenu, handleClipboard
CRITICAL:
- Uses guardedExpand and singleFlight action gates to prevent race conditions during folder expansion.
- Clipboard state is global; operations must be serialized to prevent conflicts.
- P1 shows folders only (showFiles=false); large tree operations must use memoized caching.
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
		import PinnedFoldersSection from './PinnedFoldersSection.svelte';
	import TreeNodeView from '../folderTree/parts/tree-node-view.svelte';
	import { isTauriContext } from '$lib/shared/platform';
	import { getDrives } from '$lib/shared/fs.wrapped';
	import { invoke } from '@tauri-apps/api/core';

	import type {
		DriveInfo,
		FileItem,
		TreeNode,
		TreeItem as TItem
	} from '$lib/shared/core-types';
	import { treeSelection } from '$lib/P2/store/selection.store';
	import { globalSelection } from '$lib/stores/globalSelection.store';
	import {
		panelStates,
		panelStateActions,
		P1_State
	} from '$lib/features/sidepanel/side-panel-store';
	import { activePanel } from '$lib/features/tabs/active-panel-store';
	import { sessionActions } from '$lib/system/operations/session-restore';

	import { shouldIgnoreCtrlA } from '$lib/keyboard/commands/ctrlA';
	import { selectAllInTreeScope } from '$lib/keyboard/selection-helpers';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { request } from '$lib/system/async/request';
	import { CanceledError, TimeoutError } from '$lib/system/async/errors';
	import { createClickController } from '$lib/system/ux-controller/click-controller';
	import { makeAdaptiveController } from '$lib/system/ux-controller/dblclick-adaptive';
	import { sortTree } from '$lib/folderTree/sort/sortTree';

	// 🎯 NEW: Import bulletproof expand utilities
	import { guardedExpand, onAbortOnce } from '$lib/P1/parts/expandUtils';

	// 🎯 NEW: Import improved action gating
	import { singleFlight, forbidRapidRepeat } from '$lib/system/ux-controller/action-gate';

	// Clipboard operations
	import * as clipboard from '$lib/features/clipboard/clipboard-panel';
	import { toast } from '$lib/shared/toast';
	import { addBookmark, removeBookmark, isBookmarked, bookmarksStore } from '$lib/features/bookmarks/bookmarks-store';
	import { notifyHint } from '$lib/shared/ui/notify';
	import { recordInlineToolbarActionP1 } from '$lib/stores/inlineToolbar.store';
	import ContextMenu, { type ContextTarget } from '$lib/folderTree/contextMenu/ContextMenu.svelte';
	import { globalClipboard } from '$lib/features/clipboard/clipboard.store';
	import { p3Actions } from '$lib/P3/Preview/stores/p3.store';
	import { showPropertiesDialog } from '$lib/folderTree/properties/folder-properties-store';
	import { createNewFolderInstant } from '$lib/services/NewItemService';
	import * as fileOps from '$lib/P2/parts/fileOperations';
	import { getOSKey, normalizePinned, pinnedRaw } from '$lib/stores/pinned.store';
	import {
		createP1ContextMenuActionHandler,
		createP1PinnedToggler,
		openP1ContextMenu,
		hasExpandedNodesP1,
		collapseAllP1,
		dispatchSmartExpand,
		getTargetName
	} from '$lib/P1/contextMenu/p1ContextMenu';
	import { findNodeByPath as findNodeByPathRaw } from '$lib/P1/parts/treeSearch';

	// Delete operations - use same workflow as P2/P3
	import {
		createDeleteActions,
		type DeleteActionsContext
	} from '$lib/P2/parts/folderTreePanelDelete';
	import { get } from 'svelte/store';

	const log = createDebugLogger('MyPCPanel');
	const SCOPE = 'ui' as const;

	// 🎚️ DEBUG CONTROL: Set to true to enable verbose SUPER-DEBUG logs
	const ENABLE_SUPER_DEBUG = false;

	// P1 notification helper (simplified - no notification panel in P1)
	function appendNotification(entry: {
		type: 'success' | 'error' | 'info' | 'warning';
		message: string;
	}) {
		// For error type, use snackbar via notifyHint
		if (entry.type === 'error') {
			// Use generic 'common.action_failed' messageKey for now
			// In the future, could enhance to pass messageKey in entry
			notifyHint({ messageKey: 'common.action_failed' });
			console.error('[P1] Error notification:', entry.message);
		} else if (entry.type === 'warning') {
			toast.warn(entry.message);
		} else if (entry.type === 'success') {
			toast.success(entry.message);
		} else {
			toast.info(entry.message);
		}
	}

	// P1 selection paths helper
	function getP1SelectionPaths(): string[] {
		const sel = get(selection) as any;
		return sel?.selected ? Array.from(sel.selected) : [];
	}

	// P1 node cache lookup
	function getNodeFromCacheP1(path: string): TreeNode | undefined {
		// Search in treeNodes recursively
		function findNode(nodes: TreeNode[], targetPath: string): TreeNode | undefined {
			for (const node of nodes) {
				if (node.item.path.toLowerCase() === targetPath.toLowerCase()) {
					return node;
				}
				if (node.children?.length) {
					const found = findNode(node.children, targetPath);
					if (found) return found;
				}
			}
			return undefined;
		}
		return findNode(treeNodes, path);
	}

	// Delete actions - same as P2/P3 using runDeleteWorkflow
	const deleteActions = createDeleteActions({
		logger: log,
		appendNotification,
		getSelectionPaths: getP1SelectionPaths,
		clearSelection: () => {
			selection.clear();
			console.log('[P1] Selection cleared');
		},
		getCurrentPath: () => '', // P1 doesn't have a "current folder" like P2/P3
		getCurrentFolderName: () => 'This PC',
		refreshCurrentPath: async () => {
			// P1 refresh: reload drives
			await loadDrivesOnce();
		},
		getNodeFromCache: getNodeFromCacheP1
	});

	// Child mount probe (shows even when DEBUG is filtered)
	let pinnedSectionRef = $state<any | null>(null);
	let panelRoot: HTMLElement | null = null;
	let _loggedPinnedMount = false;
	$effect(() => {
		if (pinnedSectionRef && !_loggedPinnedMount) {
			log.info(SCOPE, 'mount', 'PinnedFoldersSection mounted');
			_loggedPinnedMount = true;
		}
	});

	// MyPC shows folders only
	const showFiles: boolean = false;
	let {
		panelId = 'P1',
		onfolderSelected = undefined as ((detail: { path: string; name: string; isDirectory: boolean; isDrive: boolean }) => void) | undefined,
		onselectionChange,
	}: {
		panelId?: string;
		onfolderSelected?: (detail: { path: string; name: string; isDirectory: boolean; isDrive: boolean }) => void;
		onselectionChange?: (detail: any) => void;
	} = $props();

	// Stores / local state (cast to any to avoid type frictions while we stabilize)
	const selection: any = treeSelection as any;
	let drives: DriveInfo[] = [];
	let treeNodes = $state<TreeNode[]>([]);

	// Context menu state (P1)
	let contextMenuTarget = $state<ContextTarget | null>(null);
	let contextMenuVisible = $state(false);
	let contextMenuX = $state(0);
	let contextMenuY = $state(0);

	const togglePinnedPath = createP1PinnedToggler({
		invoke,
		getOSKey,
		normalizePinned: normalizePinned as any,
		pinnedRaw: pinnedRaw as any,
		toast
	});

	// Pinned block collapse state
	let pinnedExpanded = $state<boolean>(true);

	// 🔄 Save pinnedExpanded state when it changes
	$effect(() => {
		if (pinnedExpanded !== undefined) {
			const sessionModule = import('$lib/system/operations/session-restore');
			sessionModule
				.then(({ sessionActions }) => {
					sessionActions.updatePanelState('P1', { pinnedExpanded });
				})
				.catch((err) =>
					log.warn(SCOPE, 'save.pinned', 'Failed to save pinnedExpanded', { error: err })
				);
		}
	});

	// 🆕 Auto-expansion state management
	let unsubscribePanel: () => void;
	let unsubscribeP1: () => void;
	let pendingExpandTarget: string | null = null;
	let isExpanding = false;

	// 🔍 SEARCH: "auto focus panel" - Focus panel when it becomes active for keyboard events
	$effect(() => {
		if ($activePanel.currentPanelFocus === panelId && panelRoot && typeof window !== 'undefined') {
			requestAnimationFrame(() => {
				if (panelRoot && !panelRoot.contains(document.activeElement)) {
					// 🔍 SEARCH: "P1 active focus panelRoot" | "tab to P1 keyboard target"
					// CRITICAL for next agent: P1 keyboard handling lives on panelRoot itself, so Tab-to-P1 must restore DOM focus to panelRoot when focus is outside the panel; unlike P2 there is no separate treeRoot target here.
					panelRoot.focus({ preventScroll: true });
				}
			});
		}
	});

	// �🚨 Drive loading guard to prevent duplicate loading
	let drivesLoading = false;
	let drivesLoaded = false;
	let drivesLoadInFlight: Promise<void> | null = null;
	let deferredDriveBootstrapScheduled = false;
	let driveBuildGeneration = 0;

	// Promise that resolves when the deferred bootstrap completes (drives available)
	let _driveReadyResolve: (() => void) | null = null;
	let driveReadyPromise: Promise<void> | null = null;

	/** Wait for drives to be available (from deferred bootstrap or already loaded). */
	function waitForDrives(): Promise<void> {
		if (drivesLoaded && treeNodes.length > 0) return Promise.resolve();
		if (driveReadyPromise) return driveReadyPromise;
		// Bootstrap not yet scheduled — trigger it and return the promise
		scheduleDeferredDriveBootstrap();
		return driveReadyPromise!;
	}

	// --- Enhanced single-flight loader using bulletproof utility ---
	function loadDrivesOnce(): Promise<void> {
		if (drivesLoaded && treeNodes.length > 0) {
			return Promise.resolve();
		}

		// HIGH-PRIO PERF FIX: collapse re-entrant calls while first load is still running
		if (drivesLoadInFlight) {
			return drivesLoadInFlight;
		}

		// Early-return guard before any downstream work/logging in loadDrivesInternal
		if (drivesLoading) {
			return Promise.resolve();
		}

		drivesLoadInFlight = singleFlight('loadDrives', async (): Promise<void> => {
			if (drivesLoaded && treeNodes.length > 0) {
				return;
			}
			if (drivesLoading) {
				return;
			}
			await loadDrivesInternal();
		}).finally(() => {
			drivesLoadInFlight = null;
		});

		return drivesLoadInFlight;
	}

	function deferTask(task: () => void) {
		if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
			(window as any).requestIdleCallback(() => task(), { timeout: 250 });
			return;
		}
		setTimeout(task, 0);
	}

	function scheduleDeferredDriveBootstrap() {
		if (deferredDriveBootstrapScheduled) return;
		deferredDriveBootstrapScheduled = true;

		// Create the ready promise for callers to await
		if (!driveReadyPromise) {
			driveReadyPromise = new Promise<void>((resolve) => { _driveReadyResolve = resolve; });
		}

		deferTask(() => {
			deferredDriveBootstrapScheduled = false;
			loadDrivesOnce()
				.then(() => { _driveReadyResolve?.(); _driveReadyResolve = null; })
				.catch((e) => { _driveReadyResolve?.(); _driveReadyResolve = null; console.error('[MyPCPanel] loadDrivesOnce failed:', e); });
		});
	}

	async function appendDriveNodesIncrementally(nodes: TreeNode[], generation: number) {
		const CHUNK_SIZE = 2;
		for (let i = 0; i < nodes.length; i += CHUNK_SIZE) {
			if (generation !== driveBuildGeneration) return;
			const chunk = nodes.slice(i, i + CHUNK_SIZE);
			treeNodes = [...treeNodes, ...chunk];
			await tick();
		}
	}

	// 🚀 Per-node expansion tracking and abort controllers
	const nodeExpansionStates = new Map<
		string,
		{ loading: boolean; abortController: AbortController }
	>();

	// 🎯 Load token system - prevents late responses from affecting wrong nodes
	let loadToken = 0;

	// 🆔 UID Registry: Truly stable UIDs with path normalization
	const uidByPath = new Map<string, string>();

	// 🔑 Panel instance ID for UID isolation (prevent cross-panel DOM conflicts)
	const myPCInstanceId = Math.random().toString(36).substr(2, 9);

	// 🔍 STARTUP DEBUGGING: Track initialization sequence
	let initializationStep = 'not-started';
	let initStartTime = performance.now();

	function logInitStep(step: string, details?: any) {
		const elapsed = performance.now() - initStartTime;
		console.log(`🚀 [INIT-${step.toUpperCase()}] ${elapsed.toFixed(1)}ms:`, details || '');
		initializationStep = step;
	}

	// Normalize path for consistent UID mapping
	function normalize(path: string): string {
		return path.toLowerCase().replace(/\//g, '\\').replace(/\\+/g, '\\').replace(/\\$/, '');
	}

	// Get or create stable UID for a path with panel isolation
	function uidFor(path: string): string {
		if (!path) {
			console.error('uidFor called with empty path:', path);
			return `mpc-${myPCInstanceId}-${crypto.randomUUID()}`; // Panel-specific fallback
		}
		const k = `${myPCInstanceId}-${normalize(path)}`;
		let id = uidByPath.get(k);
		if (!id) {
			id = `mpc-${myPCInstanceId}-${crypto.randomUUID()}`;
			uidByPath.set(k, id);
		}
		return id;
	}

	// Helper: Ensure node has valid UID
	function ensureUID(node: TreeNode): TreeNode {
		if (!node.uid) {
			console.error('❌ Node without UID detected:', {
				name: node.item?.name || 'unknown',
				path: node.item?.path || 'unknown',
				isDrive: node.isDrive,
				kind: (node as any).kind,
				hasChildren: !!node.children?.length
			});
			return { ...node, uid: uidFor(node.item?.path || 'fallback-' + crypto.randomUUID()) };
		}
		return node;
	}

	// 🔑 Generate a recursive key for the entire tree structure
	// This ensures Svelte re-renders when ANY node at ANY level changes its expanded state or children.
	// Why: The old key only tracked root-level nodes, causing UI desync when nested folders expanded.
	function getTreeKey(nodes: TreeNode[]): string {
		function buildKey(n: TreeNode): string {
			const baseKey = `${n.uid}:e${n.expanded ? 1 : 0}:c${n.children?.length || 0}`;
			if (n.children && n.children.length > 0) {
				const childKeys = n.children.map(buildKey).join(',');
				return `${baseKey}[${childKeys}]`;
			}
			return baseKey;
		}
		return nodes.map(buildKey).join('|');
	}

	// Support for file/folder renames (future-proofing)
	function moveUid(oldPath: string, newPath: string) {
		const oldK = normalize(oldPath);
		const newK = normalize(newPath);
		const id = uidByPath.get(oldK);
		if (id) {
			uidByPath.delete(oldK);
			uidByPath.set(newK, id);
		}
	}

	// 🔧 Pure Functions: Core Operations

	// Pure navigation function (idempotent)
	function navigateToP2(
		path: string,
		opts: { source: string; selectInP1?: boolean } = { source: 'click', selectInP1: true }
	) {
		log.info(SCOPE, 'navigation', 'P2 navigation', { path, source: opts.source });

		// Always dispatch - let parent decide if navigation is needed
		// (Removed guard: user may want to "refresh" by clicking same folder)
		const _folderDetail = {
			path,
			name: path.split('\\').pop() || path,
			isDirectory: true,
			isDrive: path.endsWith(':\\')
		};
		onfolderSelected?.(_folderDetail);
	}

	// Navigate to P3 panel (right panel) with optional source tracking
	function navigateToP3(
		path: string,
		opts: { source: string } = { source: 'click' }
	) {
		log.info(SCOPE, 'navigation', 'P3 navigation', { path, source: opts.source });

		// Open folder in P3 (sets browse mode, makes visible, and focuses)
		p3Actions.openFolder(path);
	}

	// � REMOVED: Old handleUnifiedExpansion and expandNodeWithConflictResolution
	// Now using chevronController with handleChevronToggle for race-condition-free chevron handling

	// Bulletproof node resolution
	function getNodeFromEvent(ev: MouseEvent): TreeNode | null {
		// Strategy 1: data-node-path attribute (immutable)
		const element = (ev.target as HTMLElement).closest('[data-node-path]');
		const path = element?.getAttribute('data-node-path');

		// Strategy 2: fallback to findNodeByPath (existing function)
		return path ? findNodeByPath(treeNodes, path) : null;
	}

	// 🚀 Ultra-Simple Click Handlers
	function handleSingleClick(ev: MouseEvent, ctx: { signal: AbortSignal }) {
		const node = getNodeFromEvent(ev);
		if (!node) return; // graceful no-op

		navigateToP2(node.item.path, { source: 'single-click' });
		log.info(SCOPE, 'click.single', 'Single click navigate P2', { path: node.item.path });
	}

	function handleDoubleClick(ev: MouseEvent, ctx: { signal: AbortSignal }) {
		const node = getNodeFromEvent(ev);
		if (!node) return; // graceful no-op

		// Files: ignore double-click (could open file instead)
		if (!node.item.is_directory && !(node as any).isDrive) {
			return; // or openFile(node.item.path)
		}

		navigateToP2(node.item.path, { source: 'double-click' });
		directExpandNode(node); // 🚀 Use direct expansion - bypasses loading guards
		log.info(SCOPE, 'click.double', 'Double click navigate+expand', { path: node.item.path });
	}

	const clickController = createClickController({
		onSingle: handleSingleClick,
		onDouble: handleDoubleClick
	});

	// 🚀 Chevron Adaptive Controller - handles chevron clicks with race protection
	const chevronController = makeAdaptiveController(250, {
		onSingle: async (ev: MouseEvent, ctx: { signal: AbortSignal }) => {
			console.log('🎯 [ChevronController] Single-click processing started');
			log.debug(SCOPE, 'chevron.click', 'ChevronController single-click handler triggered');

			// Extract path from the event target
			const button = (ev.target as HTMLElement).closest('[data-node-path]');
			const path = button?.getAttribute('data-node-path');

			if (!path) {
				console.warn('🎯 [ChevronController] No data-node-path found on chevron click');
				return;
			}

			if (ctx.signal.aborted) {
				console.log('🎯 [ChevronController] Single-click cancelled before execution');
				return;
			}

			console.log('🎯 [ChevronController] Processing chevron toggle for:', path);
			await handleChevronToggle(path, ctx.signal);
		},
		onDouble: async (ev: MouseEvent, ctx: { signal: AbortSignal }) => {
			// For chevrons, double-click does the same as single-click (just expand)
			console.log('🎯 [ChevronController] Double-click processing (same as single for chevrons)');
			if (!ctx.signal.aborted) {
				const button = (ev.target as HTMLElement).closest('[data-node-path]');
				const path = button?.getAttribute('data-node-path');
				if (path) await handleChevronToggle(path, ctx.signal);
			}
		}
	});

	// 🚀 Direct expansion function - bypasses loading guards for immediate expansion
	async function directExpandNode(node: TreeNode) {
		console.log('🚀 [directExpandNode] Expanding node:', node.item.path);
		log.debug(SCOPE, 'expand.direct', 'directExpandNode called', {
			path: node.item.path,
			name: node.item.name
		});

		if (!node.item.is_directory && !(node as any).isDrive) {
			console.log('🚀 [directExpandNode] Not a directory, skipping:', node.item.path);
			return;
		}

		// Force expansion regardless of current state
		await loadNodeChildren(node);
		console.log('🚀 [directExpandNode] Completed for:', node.item.path);
	}

	// ✅ Reactive logging to track treeNodes changes
	$effect(() => {
		if (treeNodes.length > 0) {
			const expandedNodes: string[] = [];
			function findExpanded(nodes: TreeNode[], prefix = '') {
				nodes.forEach((node) => {
					if (node.expanded) {
						expandedNodes.push(`${prefix}${node.item.name} (${node.item.path}) [uid: ${node.uid}]`);
					}
					if (node.children?.length) {
						findExpanded(node.children, prefix + '  ');
					}
				});
			}
			findExpanded(treeNodes);

			if (expandedNodes.length > 0) {
				console.log('🌳 [PATH-TRACKER] TreeNodes State - Currently Expanded:', expandedNodes);
			}
		}
	});

	// ✅ DEBUG: Track Svelte key changes for TreeNodeView re-rendering
	let svelteKey = $derived(treeNodes
		.map((n) => `${n.uid}:e${n.expanded ? 1 : 0}:c${n.children?.length || 0}`)
		.join(','));
	$effect(() => {
		console.log('🔑 [SVELTE-KEY] Key changed, TreeNodeView should re-render:', {
			newKey: svelteKey.length > 100 ? svelteKey.substring(0, 100) + '...' : svelteKey,
			nodeCount: treeNodes.length,
			expandedCount: treeNodes.filter((n) => n.expanded).length,
			keySegments: treeNodes.map((n) => ({
				name: n.item.name,
				uid: n.uid.slice(-8),
				expanded: n.expanded,
				childCount: n.children?.length || 0,
				keySegment: `${n.uid.slice(-8)}:e${n.expanded ? 1 : 0}:c${n.children?.length || 0}`
			}))
		});
	});

	const ctl = new AbortController();
	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

	// Cache for directory contents to avoid repeated loading
	const childrenCache = new Map<string, TreeNode[]>();

	onMount(() => {
		// 🔍 Debug system test
		log.debug(SCOPE, 'mount', 'MyPCPanel component mounted', {
			timestamp: new Date().toISOString(),
			showFiles,
			hasSmartDebug: true
		});

		// 🔥 Register P1 with globalSelection for toolbar integration
		globalSelection.registerPanel('P1', selection);

		// 🔥 Subscribe to selection changes and update globalSelection
		const unsubscribeSelection = selection.subscribe((sel: any) => {
			const count = sel?.selected?.size || 0;
			globalSelection.updateCount('P1', count);
		});

		queueMicrotask(() => {
			scheduleDeferredDriveBootstrap();
		});

		// 🔒 Restore P1 pinned section collapse state from session
		const handlePinnedExpandedRestored = (event: any) => {
			pinnedExpanded = event?.detail?.pinnedExpanded ?? true;
			log.debug(SCOPE, 'mount', 'P1 pinnedExpanded restored', { pinnedExpanded });
		};
		window.addEventListener('p1:pinnedExpandedRestored', handlePinnedExpandedRestored);

		// 🔒 Track last processed P1 selectedFolder to avoid re-triggering on unrelated store changes
		let lastP1SelectedFolder: string | null = null;

		// Listen to the combined store (but don't schedule expansions - P1_State handles that)
		unsubscribePanel = panelStates.subscribe((st: any) => {
			// Keep subscription active for other potential uses, but removed duplicate scheduling
			const p1 = st?.P1 ?? {};
			const target = p1.selectedFolder ?? p1.selectedFolderPath;
			if (target) {
				console.log(
					'🔧 [MyPCPanel] panelStates change detected:',
					target,
					'(no scheduling - P1_State handles expansion)'
				);
			}
		});

		// ALSO listen directly to P1_State (this is what your own code uses elsewhere)
		// 🔒 FIX: Only schedule expand if selectedFolder ACTUALLY changed (not on unrelated P2/P3 state changes)
		unsubscribeP1 = P1_State.subscribe((p: any) => {
			const target = p?.selectedFolder;
			if (target && target !== lastP1SelectedFolder) {
				console.log('🔧 [MyPCPanel] P1_State.selectedFolder CHANGED → schedule expand to', target);
				lastP1SelectedFolder = target;
				scheduleExpand(target);
			}
		});

		// 🏷️ Listen for item rename events (efficient update without reload)
		const handleItemRenamed = (e: Event) => {
			const customEvent = e as CustomEvent<{
				oldPath: string;
				newPath: string;
				newName: string;
				isDirectory: boolean;
			}>;
			const { oldPath, newPath, newName } = customEvent.detail;

			console.log('[P1] 🏷️ Item renamed event received', { oldPath, newPath, newName });

			// Update tree node recursively
			function updateNodeInTree(nodes: TreeNode[]): TreeNode[] {
				return nodes.map((node) => {
					if (node.item.path === oldPath) {
						// Found the node - update its path and name
						return {
							...node,
							item: { ...node.item, path: newPath, name: newName }
						};
					}
					if (node.children?.length) {
						// Check children recursively
						return { ...node, children: updateNodeInTree(node.children) };
					}
					return node;
				});
			}

			treeNodes = updateNodeInTree(treeNodes);

			// Update UID mapping
			moveUid(oldPath, newPath);
		};

		// 🗑️ Delete key handler for P1
		const handleDeleteKey = async (event: KeyboardEvent) => {
			if (event.key !== 'Delete') return;

			// Only handle if P1 is the active selection panel
			const state = globalSelection.getState();
			if (state.activeSelectionPanel !== 'P1') return;

			const paths = getP1SelectionPaths();
			if (paths.length === 0) return;

			event.preventDefault();
			event.stopPropagation();

			console.log('[P1] 🗑️ Delete key pressed, deleting:', paths.length, 'items');

			await deleteActions.executeDeleteCommand(null, null, 'keyboard', {
				forceDeleteForever: event.shiftKey
			});
		};

		const getP1ClipboardPaths = (): string[] => {
			const selectedPaths = getP1SelectionPaths();
			if (selectedPaths.length > 0) return selectedPaths;

			const fallbackPath = getFallbackPath();
			return fallbackPath ? [fallbackPath] : [];
		};

		// 🔍 SEARCH: "P1 clipboard shared events" | "filesup:clipboard-copy P1"
		// CRITICAL for next agent: P1 must listen to the shared clipboard events dispatched by the app shell, otherwise Ctrl+C/Ctrl+X/Ctrl+V fall through and behave like no panel handled them.
		const handleClipboardMenuCopy = async () => {
			if (activePanel.get().currentPanelFocus !== 'P1') return;

			const paths = getP1ClipboardPaths();
			if (paths.length === 0) return;

			await clipboard.handleCopyPaths(paths, 'P1-clipboard-menu');
		};

		const handleClipboardMenuCut = async () => {
			if (activePanel.get().currentPanelFocus !== 'P1') return;

			const paths = getP1ClipboardPaths();
			if (paths.length === 0) return;

			await clipboard.handleCutPaths(paths, 'P1-clipboard-menu');
		};

		const handleClipboardMenuPaste = async () => {
			if (activePanel.get().currentPanelFocus !== 'P1') return;

			const targetDir = getFallbackPath();
			if (!targetDir) return;

			const [, wait] = await clipboard.pasteAndWait({ targetDir });
			await wait;
		};

		// 🗑️ Clipboard menu delete handler
		const handleClipboardMenuDelete = async (e: Event) => {
			const state = globalSelection.getState();
			if (state.activeSelectionPanel !== 'P1') return;

			const paths = getP1SelectionPaths();
			if (paths.length === 0) return;

			const customEvent = e as CustomEvent<{ shiftKey?: boolean }>;
			const shiftKey = customEvent.detail?.shiftKey ?? false;

			console.log(
				'[P1] 🗑️ Clipboard delete requested, deleting:',
				paths.length,
				'items, permanent:',
				shiftKey
			);

			await deleteActions.executeDeleteCommand(null, null, 'inline-toolbar', {
				forceDeleteForever: shiftKey
			});
		};

		// 🔍 SEARCH: "P1 clipboard focus restore" | "filesup:clipboard-focus-restore"
		// CRITICAL for next agent:
		// 1) Clipboard clear/remove buttons can leave DOM focus on toolbar/snackbar controls instead of P1.
		// 2) P1 keyboard copy/cut flows depend on panelRoot owning focus again right after those actions.
		// 3) Keep activePanel synced before refocusing so global clipboard routing still sees P1 as active.
		const handleClipboardFocusRestore = () => {
			if (activePanel.get().currentPanelFocus !== 'P1') return;
			activePanel.setFocus('P1');
			requestAnimationFrame(() => {
				if (panelRoot) {
					panelRoot.focus({ preventScroll: true });
				}
			});
		};

		window.addEventListener('filesup:item-renamed', handleItemRenamed);
		window.addEventListener('keydown', handleDeleteKey, true);
		window.addEventListener('filesup:clipboard-copy', handleClipboardMenuCopy);
		window.addEventListener('filesup:clipboard-cut', handleClipboardMenuCut);
		window.addEventListener('filesup:clipboard-paste', handleClipboardMenuPaste);
		window.addEventListener('filesup:clipboard-delete', handleClipboardMenuDelete);
		window.addEventListener('filesup:clipboard-focus-restore', handleClipboardFocusRestore);

		return () => {
			unsubscribeSelection();
			window.removeEventListener('filesup:item-renamed', handleItemRenamed);
			window.removeEventListener('p1:pinnedExpandedRestored', handlePinnedExpandedRestored);
			window.removeEventListener('keydown', handleDeleteKey, true);
			window.removeEventListener('filesup:clipboard-copy', handleClipboardMenuCopy);
			window.removeEventListener('filesup:clipboard-cut', handleClipboardMenuCut);
			window.removeEventListener('filesup:clipboard-paste', handleClipboardMenuPaste);
			window.removeEventListener('filesup:clipboard-delete', handleClipboardMenuDelete);
			window.removeEventListener('filesup:clipboard-focus-restore', handleClipboardFocusRestore);
		};
	});

	onDestroy(() => {
		ctl.abort();
		unsubscribePanel?.();
		unsubscribeP1?.();
	});

	// 🚀 Chevron Toggle Handler - processes chevron clicks through adaptive controller
	async function handleChevronToggle(path: string, signal: AbortSignal) {
		// Test rapid-repeat detection
		if (!forbidRapidRepeat(`chevron:${path}`, 120)) {
			console.warn('⚠️ Chevron toggle blocked due to rapid repeat:', path);
			return;
		}

		log.debug(SCOPE, 'chevron.toggle', 'Processing chevron toggle', {
			path,
			timestamp: performance.now()
		});

		console.log('🎯 [handleChevronToggle] Started for path:', path);
		console.log('🔍 [CHEVRON-DEBUG] Current treeNodes state:', {
			nodeCount: treeNodes.length,
			paths: treeNodes.map((n) => ({ name: n.item.name, path: n.item.path, expanded: n.expanded })),
			targetPath: path
		});

		log.debug(SCOPE, 'chevron.toggle', 'handleChevronToggle called', { path });

		const node = findNodeByPath(treeNodes, path);
		if (!node) {
			console.warn('🎯 [handleChevronToggle] Node not found for path:', path);
			return;
		}

		if (signal.aborted) {
			console.log('🎯 [handleChevronToggle] Aborted before processing node:', path);
			return;
		}

		// Clear any pending auto-expansions when user manually clicks chevron
		if (pendingExpandTarget) {
			console.log('� [handleChevronToggle] Clearing pending auto-expand:', pendingExpandTarget);
			pendingExpandTarget = null;
		}

		console.log('🎯 [handleChevronToggle] Calling handleNewToggle for:', {
			nodeName: node.item.name,
			nodeUID: node.uid,
			expanded: !node.expanded,
			currentExpanded: node.expanded
		});

		// Use existing toggle logic
		try {
			await handleNewToggle({ node, path, expanded: !node.expanded });
			console.log('🎯 [handleChevronToggle] handleNewToggle completed successfully for:', path);
		} catch (error) {
			console.error('🚨 [handleChevronToggle] handleNewToggle failed for:', path, error);
			throw error; // Re-throw to maintain error behavior
		}

		console.log('🎯 [handleChevronToggle] Completed for:', path);
	}

	// �🆕 Expansion scheduler to prevent race conditions and collisions
	function scheduleExpand(target: string) {
		// 🚀 FIX: Don't auto-expand if user is actively clicking (any controller mutex)
		if (clickController.isBusy() || chevronController.isBusy()) {
			log.debug(SCOPE, 'expand.blocked', 'Auto-expand blocked', {
				target,
				clickBusy: clickController.isBusy(),
				chevronBusy: chevronController.isBusy()
			});
			return;
		}
		// 🔇 Reduced verbosity: Only log non-"This PC" expansions
		if (target !== 'This PC') {
			console.log('🚪 [AUTO-EXPAND] Scheduling expansion to:', target);
		}
		pendingExpandTarget = target;
		// 🔒 Capture current epoch when scheduling auto-expand
		pendingExpandEpoch = userEpoch;
		tryExpandSoon();
	}

	async function tryExpandSoon() {
		if (isExpanding) return;
		if (!pendingExpandTarget) return;

		// 🚀 FIX: Don't auto-expand if user is actively clicking (any controller mutex)
		if (clickController.isBusy() || chevronController.isBusy()) return;

		// 🔒 If user interacted after we scheduled, cancel this auto-expand
		if (pendingExpandEpoch != userEpoch) {
			pendingExpandTarget = null;
			return;
		}

		const isThisPC = pendingExpandTarget === 'This PC';

		// 🔇 Reduced verbosity: Only log non-"This PC" expansions
		if (!isThisPC) {
			console.log('🚪 [AUTO-EXPAND] Starting expansion for:', pendingExpandTarget);
		}

		// Make sure drives/roots exist — await the deferred bootstrap instead of eager load
		if (treeNodes.length === 0 && !drivesLoaded) {
			await waitForDrives();
			await tick();
		} else if (drivesLoaded && treeNodes.length === 0) {
			await tick();
		}

		const target = pendingExpandTarget;
		pendingExpandTarget = null;
		isExpanding = true;

		try {
			await expandToPath(target);
			if (!isThisPC) {
				console.log('🚪 [AUTO-EXPAND] Successfully completed expandToPath for:', target);
			}
		} catch (error) {
			console.error('🚪 [AUTO-EXPAND] Error during expandToPath:', error);
		} finally {
			isExpanding = false;

			// If something queued up while we were busy, run again
			if (pendingExpandTarget) {
				// 🔒 Check epoch again before chaining to next auto-expand
				if (pendingExpandEpoch != userEpoch) {
					pendingExpandTarget = null;
					return;
				}
				tryExpandSoon();
			}
		}
	}

	async function loadDrivesInternal() {
		console.log('🚀 [INIT] loadDrivesInternal() called');

		// 🚨 Guard against duplicate loading (should not happen with loadDrivesOnce, but safety)
		if (drivesLoading) {
			console.log('🚀 [INIT] ⏭️ SKIPPING - drives already loading');
			return;
		}

		if (drivesLoaded && treeNodes.length > 0) {
			//'P1_Drives', 'LOAD_INT_SKIP', '', 'drivesLoaded=true, SKIP');
			console.log('🚀 [INIT] ⏭️ SKIPPING - drives already loaded');
			return;
		}

		drivesLoading = true;

		log.debug(SCOPE, 'drives.load', 'Starting drive loading process', {
			isTauriContext: isTauriContext(),
			timestamp: performance.now()
		});

		try {
			if (!isTauriContext()) {
				console.log('🚀 [INIT] Using mock drives (non-Tauri environment)');
				// Use forward slashes in mocks to avoid backslash escaping issues, then normalize.
				const mocks: any[] = [
					{ name: 'Local Disk (C:)', path: 'C:/', drive_type: 'Fixed' },
					{ name: 'BOOT-REPAIR (D:)', path: 'D:/', drive_type: 'Removable' },
					{ name: 'USB Drive (F:)', path: 'F:/', drive_type: 'Removable' }
				];
				drives = mocks as any;
				log.debug(SCOPE, 'drives.mock', 'Using mock drives', { count: mocks.length });
			} else {
				console.log('🚀 [INIT] Loading real drives from Tauri backend...');
				drives = await getDrives();
				console.log(
					`🚀 [INIT] Successfully loaded ${drives.length} drives from backend:`,
					drives.map((d) => ({ name: d.name, path: d.path }))
				);
				log.debug(SCOPE, 'drives.loaded', 'Loaded real drives', {
					count: drives.length,
					driveNames: drives.map((d) => d.name)
				});
			}
		} catch (e) {
			console.log('❌ [INIT] Failed to get real drives, falling back to mock drives:', e);
			log.warn(SCOPE, 'drives.fallback', 'Failed to get real drives, using mock', {
				error: String(e)
			});
			drives = [
				{ name: 'Local Disk (C:)', path: 'C:/', drive_type: 'Fixed' } as any,
				{ name: 'BOOT-REPAIR (D:)', path: 'D:/', drive_type: 'Removable' } as any,
				{ name: 'USB Drive (F:)', path: 'F:/', drive_type: 'Removable' } as any
			];
		} finally {
			// 🚨 Always release the guard, even on error
			drivesLoading = false;
		}

		try {
			const generation = ++driveBuildGeneration;
			console.log('🚀 [INIT] Creating TreeNodes from drives...');
			const allDriveNodes = drives
				.filter((d: any) => d && d.path && d.name)
				.map((d: any) => {
					const path = toWinPath(d.path as string);
					const node = {
						uid: uidFor(path),
						item: { name: d.name as string, path, is_directory: true } as TItem,
						children: [],
						expanded: false,
						loading: false,
						isDrive: true
					};
					console.log(`🚀 [INIT] Created drive TreeNode: ${node.item.name} (${node.item.path})`);
					return node;
				});

			// 🚀 Mark ready after minimal shell state (first batch), stream the rest.
			const firstBatch = allDriveNodes.slice(0, 2);
			treeNodes = firstBatch;
			drivesLoaded = true;

			const remaining = allDriveNodes.slice(firstBatch.length);
			if (remaining.length > 0) {
				deferTask(() => {
					void appendDriveNodesIncrementally(remaining, generation);
				});
			}

			// Debug: Check all treeNodes have valid UIDs
			allDriveNodes.forEach((node, index) => {
				if (!node.uid) {
					console.error(`❌ TreeNode at index ${index} has no UID:`, node);
				}
			});
			console.log(
				'✅ [INIT] All drive TreeNodes created with UIDs:',
				allDriveNodes.map((n) => ({
					name: n.item.name,
					path: n.item.path,
					uid: n.uid,
					expanded: n.expanded,
					isDrive: n.isDrive
				}))
			);
			console.log('🚀 [INIT] Drive loading completed - drives are ready for user interaction');

			// 🚨 Already marked complete after minimal shell state
			console.log('🚀 [INIT] 🔓 Drive loading completed successfully');
		} catch (e) {
			console.error('❌ [INIT] Failed to create TreeNodes from drives:', e);
			drivesLoading = false; // Ensure guard is released on TreeNode creation failure
			throw e;
		}
	}

	// 🎯 Signal-aware wrapper for guardedExpand integration
	async function loadNodeChildrenWithSignal(node: TreeNode, signal?: AbortSignal) {
		return await loadNodeChildren(node, signal);
	}

	async function loadNodeChildren(node: TreeNode, externalSignal?: AbortSignal) {
		const path = node.item.path;
		// Use single-flight with path as key to prevent duplicate loads
		return await singleFlight(`loadNodeChildren:${path}`, async (): Promise<void> => {
			return await loadNodeChildrenInternal(node, externalSignal);
		});
	}

	async function loadNodeChildrenInternal(node: TreeNode, externalSignal?: AbortSignal) {
		const path = node.item.path;
		const currentToken = ++loadToken; // Generate unique token for this load operation

		// 🔍🔍🔍 FULL AUDIT - loadNodeChildren ENTRY
		console.log('🔍🔍🔍 [AUDIT-LOADCHILDREN] loadNodeChildren ENTRY - COMPLETE FS LOAD STATE', {
			timestamp: new Date().toISOString(),
			performanceNow: performance.now(),
			// Load request details
			requestedNodeName: node.item.name,
			requestedNodePath: path,
			requestedNodeUID: node.uid,
			requestedNodeType: node.item.is_directory ? 'directory' : 'file',
			requestedNodeSize: node.item.size,
			isDrive: node.isDrive,
			// Node state
			nodeExpanded: node.expanded,
			nodeLoading: node.loading,
			nodeChildrenCount: node.children?.length || 0,
			nodeChildren: node.children?.map((c) => ({ name: c.item.name, path: c.item.path })) || [],
			// Cache state
			hasCache: childrenCache.has(path),
			cachedChildrenCount: childrenCache.get(path)?.length || 0,
			allCachedPaths: Array.from(childrenCache.keys()),
			totalCacheSize: childrenCache.size,
			// Load tracking
			loadToken: currentToken,
			previousLoadToken: currentToken - 1,
			// Signal state
			hasExternalSignal: !!externalSignal,
			signalAborted: externalSignal?.aborted || false,
			// Full node dump
			fullNodeDump: JSON.parse(JSON.stringify(node)),
			// System state
			totalTreeNodes: treeNodes.length,
			expandedTreeNodes: treeNodes.filter((n) => n.expanded).length,
			loadingTreeNodes: treeNodes.filter((n) => n.loading).length
		});

		console.log('📦 [PATH-TRACKER] loadNodeChildren ENTRY:', {
			requestedNodeName: node.item.name,
			requestedNodePath: path,
			requestedNodeUID: node.uid,
			isDrive: node.isDrive,
			hasCache: childrenCache.has(path),
			nodeLoading: node.loading,
			loadToken: currentToken
		});

		log.debug(SCOPE, 'load.children', 'loadNodeChildren called', {
			name: node.item.name,
			path,
			isDrive: node.isDrive,
			hasCache: childrenCache.has(path),
			nodeLoading: node.loading
		});

		log.debug(SCOPE, 'load.children', 'loadNodeChildren called (duplicate check)', {
			name: node.item.name,
			path,
			isDrive: node.isDrive,
			hasCache: childrenCache.has(path)
		});

		// Use cache if available
		if (childrenCache.has(path)) {
			console.log('📦 [PATH-TRACKER] Using cached children for path:', path);
			log.debug(SCOPE, 'load.cache', 'Using cached children', { path });
			updateNode(path, (n) => ({
				...n,
				expanded: true,
				children: childrenCache.get(path)!,
				loading: false
			}));
			console.log('📦 [PATH-TRACKER] Cache expansion completed for:', path);
			return;
		}

		// Mark loading immutably
		console.log('📦 [PATH-TRACKER] Setting loading state for path:', path);
		log.debug(SCOPE, 'load.loading', 'Setting loading state', { path });
		updateNode(path, (n) => ({ ...n, loading: true }));

		try {
			// ✅ Use universal async system with proper cancellation and timeout
			// 🎯 Use external signal from guardedExpand if provided, otherwise use component signal
			const effectiveSignal = externalSignal || ctl.signal;

			// 🔍🔍🔍 FULL AUDIT - File System Request ENTRY
			console.log('🔍🔍🔍 [AUDIT-FS-REQUEST] Starting loadFolderContents request', {
				timestamp: new Date().toISOString(),
				performanceNow: performance.now(),
				requestPath: path,
				nodeName: node.item.name,
				nodeUID: node.uid,
				loadToken: currentToken,
				// Signal analysis
				hasExternalSignal: !!externalSignal,
				hasComponentSignal: !!ctl.signal,
				usingSignal: effectiveSignal === externalSignal ? 'external' : 'component',
				signalAborted: effectiveSignal.aborted,
				// Context
				isTauriEnvironment: isTauriContext(),
				hasInvokeFunction: typeof invoke === 'function',
				// Cache state
				willUseCache: childrenCache.has(path),
				cachedItemCount: childrenCache.get(path)?.length || 0
			});

			const result = await request.run(
				{ opName: 'fs.loadFolderContents', signal: effectiveSignal },
				async (signal) => {
					log.debug(SCOPE, 'load.start', 'Loading children for path', { path });

					// 🔍🔍🔍 FULL AUDIT - Inside FS Request Callback
					console.log('🔍🔍🔍 [AUDIT-FS-CALLBACK] Inside loadFolderContents callback', {
						timestamp: new Date().toISOString(),
						path,
						signalAborted: signal.aborted,
						signalReason: signal.reason
					});

					if (signal.aborted) {
						console.log('🔍🔍🔍 [AUDIT-FS-CALLBACK] Request aborted before FS call', {
							path,
							reason: signal.reason
						});
						throw new CanceledError();
					}

					// Check if invoke is available (more direct Tauri check)
					const hasInvoke = isTauriContext() && typeof invoke === 'function';
					log.debug(SCOPE, 'load.tauri', 'Tauri context and invoke availability for children', {
						hasInvoke
					});

					console.log('🔍🔍🔍 [AUDIT-FS-CALLBACK] Tauri availability check', {
						isTauriContext: isTauriContext(),
						hasInvoke,
						invokeType: typeof invoke
					});

					let children: TreeNode[] = [];

					if (!hasInvoke) {
						log.debug(SCOPE, 'load.mock', 'No Tauri, using browser mode mock data', { path });
						const base = ensureTrailingBackslash(path);
						const names = ['Program Files', 'Users', 'Windows'];
						children = names.map((name) => {
							const childPath = base + name;
							return {
								uid: uidFor(childPath),
								item: { name, path: childPath, is_directory: true } as TItem,
								children: [],
								expanded: false,
								loading: false,
								isDrive: false
							};
						});
					} else {
						log.debug(SCOPE, 'load.real', 'Tauri available, trying real directory listing', {
							path
						});
						try {
							// Use simple list_dir (folders only = fast enough for 149 items)
							const contents: FileItem[] = await invoke('list_dir', { path });
							log.debug(SCOPE, 'load.contents', 'Real directory contents loaded', {
								path,
								count: contents?.length || 0
							});

							if (Array.isArray(contents)) {
								const folders = contents
									.filter((i) => i && (i.kind === 'folder' || i.is_directory) && i.name && i.path)
									.sort((a, b) => collator.compare(a.name, b.name));
								log.debug(SCOPE, 'load.filter', 'Filtered folders count', {
									count: folders.length
								});

								children = folders.map((i) => ({
									uid: uidFor(i.path),
									item: {
										name: i.name,
										path: i.path,
										is_directory: true,
										size: i.size,
										mtime: i.mtime,
										ctime: i.ctime,
										modified: i.modified,
										isEmpty: (i as any).isEmpty,
										hasSubfolders: (i as any).hasSubfolders
									} as TItem,
									children: [],
									expanded: false,
									loading: false,
									isDrive: false
								}));
							} else {
								log.warn(
									SCOPE,
									'load.invalid',
									'Invalid directory contents response, using mock data'
								);
								const base = ensureTrailingBackslash(path);
								const names = ['Program Files', 'Users', 'Windows'];
								children = names.map((name) => {
									const childPath = base + name;
									return {
										uid: uidFor(childPath),
										item: { name, path: childPath, is_directory: true } as TItem,
										children: [],
										expanded: false,
										loading: false,
										isDrive: false
									};
								});
							}
						} catch (contentsError) {
							log.error(SCOPE, 'load.error', 'Failed to get real directory contents', {
								path,
								error: String(contentsError)
							});
							console.error('[MyPCPanel] getDirectoryContents error details:', {
								path,
								error: contentsError,
								errorMessage:
									contentsError instanceof Error ? contentsError.message : String(contentsError),
								errorStack: contentsError instanceof Error ? contentsError.stack : undefined
							});
							const base = ensureTrailingBackslash(path);
							const names = ['Program Files', 'Users', 'Windows'];
							children = names.map((name) => {
								const childPath = base + name;
								return {
									uid: uidFor(childPath),
									item: { name, path: childPath, is_directory: true } as TItem,
									children: [],
									expanded: false,
									loading: false,
									isDrive: false
								};
							});
						}
					}

					// 🔍🔍🔍 FULL AUDIT - FS Callback Return
					console.log('🔍🔍🔍 [AUDIT-FS-CALLBACK] Returning children from FS call', {
						timestamp: new Date().toISOString(),
						path,
						childrenCount: children.length,
						childrenNames: children.map((c) => c.item.name),
						childrenPaths: children.map((c) => c.item.path),
						allDirectories: children.filter((c) => c.item.is_directory).length,
						allFiles: children.filter((c) => !c.item.is_directory).length,
						firstFewChildren: children.slice(0, 5).map((c) => ({
							name: c.item.name,
							path: c.item.path,
							isDir: c.item.is_directory,
							uid: c.uid
						}))
					});

					return children;
				}
			);

			// 🔍🔍🔍 FULL AUDIT - FS Request Complete
			console.log('🔍🔍🔍 [AUDIT-FS-COMPLETE] loadFolderContents request completed', {
				timestamp: new Date().toISOString(),
				path,
				nodeName: node.item.name,
				nodeUID: node.uid,
				loadToken: currentToken,
				latestLoadToken: loadToken,
				isLatestRequest: currentToken === loadToken,
				resultChildrenCount: result.length,
				resultSuccess: true,
				requestDuration: `${performance.now()}ms (approx)`,
				childrenReceived: result.map((c) => ({ name: c.item.name, path: c.item.path, uid: c.uid }))
			});

			// 🎯 Token check: Only apply results if this is still the latest request
			if (currentToken !== loadToken) {
				console.log(
					'📦 [PATH-TRACKER] Discarding stale response for path:',
					path,
					'token:',
					currentToken,
					'latest:',
					loadToken
				);

				// 🔍🔍🔍 FULL AUDIT - Stale Request Discarded
				console.log('🔍🔍🔍 [AUDIT-FS-STALE] Discarding stale FS response', {
					timestamp: new Date().toISOString(),
					path,
					staleToken: currentToken,
					latestToken: loadToken,
					childrenCountDiscarded: result.length,
					reason: 'newer request superseded this one'
				});
				return;
			}

			console.log(
				'📦 [PATH-TRACKER] Caching and setting children for path:',
				path,
				'childCount:',
				result.length,
				'token:',
				currentToken
			);

			// Ensure all children have valid UIDs
			const childrenWithUID = result.map(ensureUID);

			// 🔍🔍🔍 FULL AUDIT - Cache & Tree Update
			console.log('🔍🔍🔍 [AUDIT-CACHE-UPDATE] Setting children in cache and tree', {
				timestamp: new Date().toISOString(),
				path,
				nodeName: node.item.name,
				nodeUID: node.uid,
				loadToken: currentToken,
				// Children details
				rawChildrenCount: result.length,
				processedChildrenCount: childrenWithUID.length,
				childrenNames: childrenWithUID.map((c) => c.item.name),
				childrenPaths: childrenWithUID.map((c) => c.item.path),
				childrenUIDs: childrenWithUID.map((c) => c.uid),
				// Cache state
				cacheSizeBefore: childrenCache.size,
				cacheKeysBefore: Array.from(childrenCache.keys()),
				willCacheFor: path,
				// Tree update details
				nodeUpdateFields: ['children', 'expanded', 'loading'],
				newExpanded: true,
				newLoading: false,
				newChildrenCount: childrenWithUID.length
			});

			childrenCache.set(path, childrenWithUID);

			console.log('🔍🔍🔍 [AUDIT-CACHE-UPDATE] Cache updated, now updating tree node', {
				timestamp: new Date().toISOString(),
				path,
				cacheSizeAfter: childrenCache.size,
				cacheKeysAfter: Array.from(childrenCache.keys())
			});

			log.debug(SCOPE, 'load.apply', 'Setting children and expanded state', {
				path,
				childCount: childrenWithUID.length
			});
			updateNode(path, (n) => ({
				...n,
				children: childrenWithUID,
				expanded: true,
				loading: false
			}));
			console.log('📦 [PATH-TRACKER] Children expansion completed for:', path);
			log.debug(SCOPE, 'load.complete', 'Directory data applied, node should be expanded now');
		} catch (e) {
			if (e instanceof CanceledError) {
				log.debug(SCOPE, 'load.cancel', 'Node children loading cancelled', { path });
				return; // Silent cancellation
			}
			if (e instanceof TimeoutError) {
				log.warn(SCOPE, 'load.timeout', 'Node children loading timed out', { path });
			} else {
				console.error('🔧 [MyPCPanel] loadNodeChildren error:', e);
				log.error(SCOPE, 'load.error', 'loadNodeChildren error', { error: String(e) });
			}
			// collapse on failure
			updateNode(path, (n) => ({ ...n, expanded: false }));
		} finally {
			updateNode(path, (n) => ({ ...n, loading: false }));
			log.debug(SCOPE, 'load.done', 'loadNodeChildren completed', { path });
		}
	}

	function toWinPath(p: string): string {
		return p.replace(/\//g, '\\');
	}
	function ensureTrailingBackslash(p: string): string {
		const w = toWinPath(p);
		return w.endsWith('\\') ? w : w + '\\';
	}
	function parentPathOf(p: string): string {
		const w = toWinPath(p);
		const idx = w.lastIndexOf('\\');
		return idx > 0 ? w.slice(0, idx) : w;
	}

	/**
	 * 🎯 Get parent path from a given path
	 */
	function getParentPathP1(path: string): string | null {
		const normalized = path.replace(/\//g, '\\');
		const lastSep = normalized.lastIndexOf('\\');

		// Drive root (e.g., "C:\") has no parent
		if (lastSep <= 2) return null;

		return normalized.substring(0, lastSep);
	}

	/**
	 * 🎯 Find all siblings of a node at the same level
	 */
	function findSiblingsP1(targetPath: string): TreeNode[] {
		const parentPath = getParentPathP1(targetPath);

		if (!parentPath) {
			// Root level - siblings are all root nodes (drives)
			return treeNodes;
		}

		// Find parent node and return its children
		const parent = findNodeByPath(treeNodes, parentPath);
		return parent?.children || [];
	}

	/**
	 * 🎯 Collapse all siblings of a target node
	 */
	function collapseSiblingsP1(targetPath: string) {
		console.log('🎯 [FOCUS MODE - P1] Collapsing siblings of:', targetPath);
		const siblings = findSiblingsP1(targetPath);

		siblings.forEach((sibling) => {
			if (sibling.item.path !== targetPath && sibling.expanded) {
				console.log(`  📍 [FOCUS - P1] Collapsing sibling: ${sibling.item.name}`);
				updateNode(sibling.item.path, (n) => ({ ...n, expanded: false }));
			}
		});
	}

	/**
	 * 🎯 Toggle all siblings to match target node's state
	 */
	function toggleAllSiblingsP1(targetPath: string, targetState: boolean) {
		console.log(`🎯 [TOGGLE-ALL MODE - P1] Setting all siblings to: ${targetState}`);
		const siblings = findSiblingsP1(targetPath);

		siblings.forEach((sibling) => {
			if (sibling.item.path !== targetPath) {
				console.log(`  📍 [TOGGLE-ALL - P1] Set sibling ${sibling.item.name} to: ${targetState}`);
				updateNode(sibling.item.path, (n) => ({ ...n, expanded: targetState }));
			}
		});
	}

	// Immutable deep update by path
	function updateNode(path: string, updater: (n: TreeNode) => TreeNode): void {
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] ===== updateNode ENTRY =====`);
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Target path: "${path}"`);
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Updater function type: ${typeof updater}`);
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Current treeNodes length: ${treeNodes.length}`);
		console.log('🔧 [PATH-TRACKER] updateNode called with path:', path);

		// 🔍🔍🔍 FULL AUDIT - updateNode ENTRY
		console.log('🔍🔍🔍 [AUDIT-UPDATENODE] updateNode ENTRY - TREE MUTATION STARTING', {
			timestamp: new Date().toISOString(),
			performanceNow: performance.now(),
			targetPath: path,
			updaterType: typeof updater,
			updaterName: updater.name || 'anonymous',
			// Tree state before update
			treeNodesCountBefore: treeNodes.length,
			treeNodePathsBefore: treeNodes.map((n) => n.item.path),
			expandedNodesBefore: treeNodes
				.filter((n) => n.expanded)
				.map((n) => ({ name: n.item.name, path: n.item.path })),
			loadingNodesBefore: treeNodes
				.filter((n) => n.loading)
				.map((n) => ({ name: n.item.name, path: n.item.path })),
			// Tree structure snapshot
			treeStructureBefore: treeNodes.map((n) => ({
				name: n.item.name,
				path: n.item.path,
				uid: n.uid,
				expanded: n.expanded,
				loading: n.loading,
				childrenCount: n.children?.length || 0
			}))
		});

		let nodeFound = false;
		let updateDetails = null;

		function recur(list: TreeNode[], depth = 0): TreeNode[] {
			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] recur called at depth ${depth}, list length: ${list.length}`);

			return list.map((n, index) => {
				if (ENABLE_SUPER_DEBUG)
					console.log(`🚀 [SUPER-DEBUG] Checking node ${index} at depth ${depth}:`);
				console.log(`  - name: "${n.item.name}"`);
				console.log(`  - path: "${n.item.path}"`);
				console.log(`  - uid: "${n.uid}"`);
				console.log(`  - expanded: ${n.expanded}`);
				console.log(`  - path matches target: ${n.item.path === path}`);

				if (n.item.path === path) {
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] ✅ FOUND TARGET NODE at depth ${depth}, index ${index}!`);
					nodeFound = true;

					const beforeState = {
						name: n.item.name,
						path: n.item.path,
						uid: n.uid,
						expanded: n.expanded,
						loading: n.loading,
						childrenCount: n.children?.length || 0,
						childrenPaths: n.children?.map((c) => c.item.path) || []
					};
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] Node state BEFORE updater:`, beforeState);

					const nodeClone = { ...n, children: [...(n.children || [])] };
					console.log(`� [SUPER-DEBUG] Created node clone for updater`);

					const updated = updater(nodeClone);
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] Updater function returned updated node`);

					const afterState = {
						name: updated.item.name,
						path: updated.item.path,
						uid: updated.uid,
						expanded: updated.expanded,
						loading: updated.loading,
						childrenCount: updated.children?.length || 0,
						childrenPaths: updated.children?.map((c) => c.item.path) || []
					};
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] Node state AFTER updater:`, afterState);

					updateDetails = {
						path,
						nodeName: n.item.name,
						nodeUID: n.uid,
						beforeExpanded: n.expanded,
						afterExpanded: updated.expanded,
						beforeChildrenCount: n.children?.length || 0,
						afterChildrenCount: updated.children?.length || 0,
						changeType:
							updated.expanded !== n.expanded
								? updated.expanded
									? 'EXPAND'
									: 'COLLAPSE'
								: 'NO_CHANGE',
						beforeState,
						afterState
					};

					console.log('🔧 [PATH-TRACKER] updateNode FOUND and updated node:', updateDetails);
					return updated;
				}

				if (n.children?.length) {
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] Node has ${n.children.length} children, recursing...`);
					const updatedChildren = recur(n.children, depth + 1);
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] Recursion completed for children of "${n.item.name}"`);
					return { ...n, children: updatedChildren };
				}

				if (ENABLE_SUPER_DEBUG)
					console.log(`🚀 [SUPER-DEBUG] Node has no children, returning unchanged`);
				return n;
			});
		}

		const beforeCount = treeNodes.length;
		const beforeTreeState = treeNodes.map((n) => ({
			name: n.item.name,
			path: n.item.path,
			uid: n.uid,
			expanded: n.expanded,
			childrenCount: n.children?.length || 0
		}));

		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Tree state BEFORE recur:`, beforeTreeState);

		treeNodes = recur(treeNodes);

		const afterTreeState = treeNodes.map((n) => ({
			name: n.item.name,
			path: n.item.path,
			uid: n.uid,
			expanded: n.expanded,
			childrenCount: n.children?.length || 0
		}));

		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Tree state AFTER recur:`, afterTreeState);
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Node found during search: ${nodeFound}`);

		if (!nodeFound) {
			console.error(`🚀 [SUPER-DEBUG] ❌ TARGET NODE NOT FOUND! Path "${path}" not found in tree`);
			console.error(
				`🚀 [SUPER-DEBUG] Available paths:`,
				treeNodes.flatMap((n) => [n.item.path, ...(n.children?.map((c) => c.item.path) || [])])
			);
		}

		console.log(
			'🔧 [PATH-TRACKER] updateNode completed - treeNodes updated, count:',
			beforeCount,
			'->',
			treeNodes.length
		);

		// �🔍🔍 FULL AUDIT - updateNode COMPLETE
		console.log('🔍🔍🔍 [AUDIT-UPDATENODE] updateNode COMPLETED - TREE MUTATION FINISHED', {
			timestamp: new Date().toISOString(),
			targetPath: path,
			nodeFound,
			treeCountBefore: beforeCount,
			treeCountAfter: treeNodes.length,
			treeCountChanged: beforeCount !== treeNodes.length,
			// State comparison
			beforeTreeState,
			afterTreeState,
			// Update details
			updateDetails,
			// Node search results
			nodeFoundInTree: nodeFound,
			searchFailed: !nodeFound
		});

		// �🐛 DEBUG: Log all expanded nodes after update
		const expandedNodes: string[] = [];
		function findExpanded(list: TreeNode[], depth = 0) {
			for (const n of list) {
				if (n.expanded) {
					expandedNodes.push(
						'  '.repeat(depth) +
							`${n.item.name} (${n.item.path}) [expanded: ${n.expanded}, children: ${n.children?.length || 0}]`
					);
					if (n.children?.length) findExpanded(n.children, depth + 1);
				}
			}
		}
		findExpanded(treeNodes);
		console.log('🐛 [DEBUG] All expanded nodes after updateNode:', expandedNodes);
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] ===== updateNode COMPLETE =====`);
	}

	/**
	 * Remove a node by path from the tree (for delete operations)
	 */
	function removeNodeByPath(targetPath: string): void {
		console.log('[P1] 🗑️ removeNodeByPath called for:', targetPath);

		function removeFromList(list: TreeNode[]): TreeNode[] {
			return list
				.filter((n) => n.item.path.toLowerCase() !== targetPath.toLowerCase())
				.map((n) => {
					if (n.children?.length) {
						return { ...n, children: removeFromList(n.children) };
					}
					return n;
				});
		}

		const beforeCount = treeNodes.length;
		treeNodes = removeFromList(treeNodes);
		console.log('[P1] 🗑️ removeNodeByPath completed:', {
			beforeCount,
			afterCount: treeNodes.length
		});
	}

	// 🆕 helper: find a node by path (recursive) - 🐛 FIXED: Path-aware search
	function findNodeByPath(list: TreeNode[], targetPath: string): TreeNode | null {
		return findNodeByPathRaw(list, targetPath, ENABLE_SUPER_DEBUG);
	}

	// 🆕 helper: Windows-safe join that mirrors your nodes' path style
	function joinWin(parent: string, child: string): string {
		if (!parent) return child;
		if (parent.endsWith('\\')) return parent + child;
		return parent + '\\' + child;
	}

	// 🆕 expand one node (load children if needed) using your existing loader
	async function ensureExpanded(path: string): Promise<TreeNode | null> {
		const node = findNodeByPath(treeNodes, path);
		if (!node) return null;
		if (!node.expanded) {
			await loadNodeChildren(node); // this sets expanded:true + children:[] immutably
		}
		return node;
	}

	// 🆕 Timing-resilient expandToPath with proper child lookup after parent expansion
	async function expandToPath(targetPath: string) {
		if (!targetPath) return;
		console.log('🔧 [MyPCPanel] expandToPath called:', targetPath);

		// Ensure drive exists
		const m = /^[A-Za-z]:\\/.exec(targetPath);
		if (!m) return;
		const driveRoot = m[0];

		// Expand drive
		let driveNode = findNodeByPath(treeNodes, driveRoot);
		if (!driveNode) {
			console.log('🔧 [MyPCPanel] Drive not found, awaiting deferred bootstrap:', driveRoot);
			await waitForDrives();
			await tick();
			driveNode = findNodeByPath(treeNodes, driveRoot);
			if (!driveNode) return;
		}
		await ensureExpanded(driveRoot);
		await tick();

		// Walk segments
		const rest = targetPath.slice(driveRoot.length).split('\\').filter(Boolean);
		let current = driveRoot;

		for (const seg of rest) {
			const parentPath = current;
			current = joinWin(current, seg);

			// Parent must be expanded so its children are present
			await ensureExpanded(parentPath);
			await tick();

			// Re-lookup child AFTER expanding parent (previous lookup may be null)
			let childNode = findNodeByPath(treeNodes, current);
			if (!childNode) {
				// give the UI/state a moment
				await tick();
				childNode = findNodeByPath(treeNodes, current);
			}
			if (childNode && !childNode.expanded) {
				await ensureExpanded(current);
				await tick();
			}
		}

		console.log('🔧 [MyPCPanel] expandToPath completed for:', targetPath);
	}

	// Inline action handler (copy/cut/delete/bookmark from kebab menu)
	async function handleInlineAction(
		detail: { action: string; path: string; name: string; isDir: boolean }
	) {
		const { action, path, isDir } = detail;
		console.log('[P1] 📋 handleInlineAction ENTRY:', { action, path, isDir });

		try {
			switch (action) {
				case 'copy': {
					console.log('[P1] 📋 Calling clipboard.handleCopyPaths:', [path]);
					const copied = await clipboard.handleCopyPaths([path], 'P1-inline');
					if (copied) {
						recordInlineToolbarActionP1('copy');
						console.log('[P1] ✅ Copy completed');
					}
					break;
				}
				case 'cut': {
					console.log('[P1] ✂️ Calling clipboard.handleCutPaths:', [path]);
					const cut = await clipboard.handleCutPaths([path], 'P1-inline');
					if (cut) {
						recordInlineToolbarActionP1('cut');
						console.log('[P1] ✅ Cut completed');
					}
					break;
				}
				case 'delete': {
					console.log('[P1] 🗑️ Delete requested for:', path);

					// Use same delete workflow as P2/P3 - handles:
					// - 3-tier progress system
					// - Confirmation dialogs
					// - Windows Shell API for trash
					// - Permanent delete option
					// - Undo support
					const target = {
						path,
						isFolder: isDir,
						isFile: !isDir
					};

					const deleted = await deleteActions.executeDeleteCommand(
						target,
						null, // no hit context in P1
						'inline-toolbar'
					);

					if (deleted) {
						// ✅ Don't remove from tree - deletedItems overlay hides the item
						// This allows Undo to restore instantly by removing from overlay
						// (Same approach as P2/P3 Tier 1 delete)
						recordInlineToolbarActionP1('delete');
						console.log('[P1] ✅ Delete completed via workflow (item hidden via overlay)');
					}
					break;
				}
				case 'bookmark': {
					const { name } = detail;
					if (isBookmarked(path)) {
						const existing = bookmarksStore.findByPath(path);
						if (existing) removeBookmark(existing.id);
					} else {
						addBookmark({ path, name, isDir });
					}
					break;
				}
				default:
					console.warn('[P1] Unknown inline action:', action);
			}
		} catch (error: any) {
			console.error('[P1] ❌ Inline action failed:', error);
			notifyHint({ messageKey: 'common.action_failed' });
		}
	}

	async function refreshNodeChildren(path: string) {
		childrenCache.delete(path);
		const node = findNodeByPath(treeNodes, path);
		if (node) {
			await loadNodeChildren(node);
		}
	}

	async function refreshDrives() {
		childrenCache.clear();
		drivesLoaded = false;
		treeNodes = [];
		driveReadyPromise = null;
		_driveReadyResolve = null;
		await loadDrivesOnce();
	}

	const handleContextMenuOpen = (detail: { node: TreeNode; x: number; y: number }) => {
		openP1ContextMenu(
			detail.node,
			detail.x,
			detail.y,
			(target) => (contextMenuTarget = target),
			(x, y) => {
				contextMenuX = x;
				contextMenuY = y;
			},
			(visible) => (contextMenuVisible = visible)
		);
	};

	function handleEmptySpaceContextMenu(event: MouseEvent) {
		const targetEl = event.target as HTMLElement | null;
		if (targetEl?.closest?.('[data-node-path]')) return;
		event.preventDefault();
		event.stopPropagation();
		contextMenuTarget = null;
		contextMenuX = event.clientX;
		contextMenuY = event.clientY;
		contextMenuVisible = true;
	}

	function getFallbackPath(): string | null {
		const sel = get(selection) as any;
		const selected = sel?.selected ? (Array.from(sel.selected) as string[]) : [];
		if (selected.length) return selected[0] ?? null;
		const state = get(P1_State as any) as any;
		return state?.selectedFolder ?? state?.selectedFolderPath ?? treeNodes[0]?.item.path ?? null;
	}

	const handleContextMenuAction = createP1ContextMenuActionHandler({
		getSelectionPaths: () => {
			const sel = get(selection) as any;
			return sel?.selected ? Array.from(sel.selected) : [];
		},
		getFallbackPath,
		clipboard,
		deleteActions,
		navigateToP2,
		navigateToP3,
		showPropertiesDialog,
		getTargetName,
		togglePinnedPath,
		fileOps,
		createNewFolderInstant,
		refreshNodeChildren,
		refreshDrives,
		dispatchSmartExpand,
		collapseAll: () => {
			treeNodes = collapseAllP1(treeNodes);
		},
		setContextMenuVisible: (visible) => (contextMenuVisible = visible),
		toast
	});

	function isFolder(n: TreeNode) {
		return (n as any).isDrive || n.item.is_directory;
	}

	// 🔒 Epoch counter to cancel auto-expands after any user toggle/click
	let userEpoch = 0;
	let pendingExpandEpoch = 0; // epoch captured when scheduling auto-expand

	async function handleNewToggle(
		ev: {
			node: TreeNode;
			path?: string;
			expanded?: boolean;
			mode?: 'single' | 'double' | 'ctrl';
			collapseSiblings?: boolean;
			toggleAllSiblings?: boolean;
		}
	) {
		console.log(`🚀🚀🚀 [SUPER-DEBUG] ===== handleNewToggle STARTED ===== 🚀🚀🚀`);

		const mode = ev.mode || 'single';
		const shouldCollapseSiblings = ev.collapseSiblings || false;
		const shouldToggleAllSiblings = ev.toggleAllSiblings || false;

		console.log('🎯 [CLICK MODE] Detected:', {
			mode,
			collapseSiblings: shouldCollapseSiblings,
			toggleAllSiblings: shouldToggleAllSiblings
		});

		// 🔍🔍🔍 ULTIMATE FULL AUDIT - MyPCPanel.handleNewToggle ENTRY
		console.log('🔍🔍🔍 [AUDIT-MYPCPANEL] handleNewToggle ENTRY - COMPLETE SYSTEM STATE', {
			timestamp: new Date().toISOString(),
			performanceNow: performance.now(),
			// Component instance
			myPCInstanceId,
			// User interaction tracking
			previousUserEpoch: userEpoch,
			willIncrementTo: userEpoch + 1,
			// Event analysis
			eventObjectType: typeof ev,
			eventDetailType: typeof ev,
			eventDetailKeys: Object.keys(ev || {}),
			eventDetailPath: ev?.path,
			eventDetailExpanded: ev?.expanded,
			mode,
			collapseSiblings: shouldCollapseSiblings,
			toggleAllSiblings: shouldToggleAllSiblings,
			// Event node analysis
			eventNodeName: ev.node?.item?.name,
			eventNodePath: ev.node?.item?.path,
			eventNodeUID: ev.node?.uid,
			eventNodeExpanded: ev.node?.expanded,
			eventNodeLoading: ev.node?.loading,
			eventNodeIsDrive: ev.node?.isDrive,
			eventNodeChildrenCount: ev.node?.children?.length || 0,
			// Tree state before processing
			treeNodesCount: treeNodes.length,
			treeNodesPaths: treeNodes.map((n) => n.item.path),
			// Cache state
			childrenCacheKeys: Object.keys(childrenCache),
			childrenCacheSize: Object.keys(childrenCache).length,
			currentLoadToken: loadToken,
			// Store state snapshot
			storeState: {
				expandedNodeCount: treeNodes.filter((n) => n.expanded).length,
				loadingNodeCount: treeNodes.filter((n) => n.loading).length
			},
			// Full event detail
			completeEventDetail: JSON.parse(JSON.stringify(ev))
		});

		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Event object type:`, typeof ev);
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Event detail type:`, typeof ev);
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Event detail keys:`, Object.keys(ev || {}));
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Complete event detail:`, JSON.stringify(ev, null, 2));

		// 🔒 Increment epoch on every user interaction to cancel pending auto-expands
		const prevUserEpoch = userEpoch;
		userEpoch++;
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🔒 [SUPER-DEBUG] User epoch changed: ${prevUserEpoch} → ${userEpoch} (cancels any pending auto-expands)`
			);

		console.log(`🚀 [MyPCPanel-${myPCInstanceId}] handleNewToggle ENTRY - Raw event details:`, {
			'detail.path': ev?.path,
			'detail.node?.item?.path': ev.node?.item?.path,
			'detail.node?.item?.name': ev.node?.item?.name,
			'detail.node?.uid': ev.node?.uid,
			'detail.expanded': ev?.expanded
		});

		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Current treeNodes length before processing:`, treeNodes.length);
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] treeNodes structure:`,
				treeNodes.map((n) => ({
					name: n.item.name,
					path: n.item.path,
					uid: n.uid,
					expanded: n.expanded,
					hasChildren: !!n.children?.length,
					childrenCount: n.children?.length || 0
				}))
			);
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] First treeNode children (if any):`,
				treeNodes[0]?.children?.map((c) => ({
					name: c.item.name,
					path: c.item.path,
					uid: c.uid,
					expanded: c.expanded
				}))
			);

		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Current childrenCache keys:`, Array.from(childrenCache.keys()));
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Current loadToken:`, loadToken);

		// ✅ Always resolve by path first to avoid stale node references
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Starting path resolution...`);
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] ev?.path value:`,
				ev?.path,
				`(type: ${typeof ev?.path})`
			);
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] ev.node?.item?.path value:`,
				ev.node?.item?.path,
				`(type: ${typeof ev.node?.item?.path})`
			);
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] ev.node object:`,
				ev.node
					? {
							uid: ev.node.uid,
							item: ev.node.item,
							expanded: ev.node.expanded,
							loading: ev.node.loading,
							hasChildren: !!ev.node.children?.length
						}
					: 'NULL'
			);

		const pathFromDetail = ev?.path;
		const pathFromNode = ev.node?.item?.path;
		const path = pathFromDetail ?? pathFromNode;

		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Path resolution results:`);
		console.log(`  - pathFromDetail: "${pathFromDetail}"`);
		console.log(`  - pathFromNode: "${pathFromNode}"`);
		console.log(`  - final path: "${path}"`);
		console.log(
			`  - path source: ${pathFromDetail ? 'detail.path' : 'detail.node.item.path'}`
		);

		console.log('🚀 [CHEVRON-DEBUG] Path resolution:', {
			finalPath: path,
			pathSource: ev?.path ? 'detail.path' : 'detail.node.item.path',
			'ev?.path': ev?.path,
			'ev.node?.item?.path': ev.node?.item?.path
		});

		if (!path) {
			console.error(
				`🚀 [SUPER-DEBUG] ❌ CRITICAL: No path resolved! Both sources are null/undefined`
			);
			console.error(`🚀 [SUPER-DEBUG] This will cause findNodeByPath to fail`);
			return;
		}

		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] ===== STARTING NODE SEARCH ===== `);
		console.log('🔍 [CHEVRON-DEBUG] About to search for node with path:', path);
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Search target path: "${path}" (length: ${path?.length})`);
		console.log(
			'🔍 [CHEVRON-DEBUG] Current treeNodes root level:',
			treeNodes.map((n) => ({ name: n.item.name, path: n.item.path, expanded: n.expanded }))
		);
		// 🔍 DEBUG: Log canExpand logic for "inetpub" or other empty folders
		treeNodes.forEach((n, idx) => {
			const childrenLen = n.children?.length || 0;
			const canExpandCalc = !!childrenLen || n.isDrive;
			if (
				n.item.name.toLowerCase() === 'inetpub' ||
				(canExpandCalc && childrenLen === 0 && !n.isDrive)
			) {
				console.log(`[P1 canExpand] 📍 Folder "${n.item.name}":`, {
					name: n.item.name,
					path: n.item.path,
					isDrive: n.isDrive,
					expanded: n.expanded,
					loading: n.loading,
					children: n.children,
					childrenLength: childrenLen,
					childrenIsArray: Array.isArray(n.children),
					isEmpty: (n.item as any).isEmpty,
					has_isEmpty_field: 'isEmpty' in n.item,
					canExpand: canExpandCalc
				});
			}
		});

		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] Detailed treeNodes before search:`,
				treeNodes.map((n, idx) => ({
					index: idx,
					name: n.item.name,
					path: n.item.path,
					uid: n.uid,
					expanded: n.expanded,
					loading: n.loading,
					isDrive: n.isDrive,
					canExpand: !!n.children?.length || n.isDrive,
					childrenCount: n.children?.length || 0,
					childrenPaths: n.children?.map((c) => c.item.path) || []
				}))
			);

		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] Calling findNodeByPath(treeNodes, "${path}")...`);
		const nodeSearchStartTime = performance.now();
		const node = findNodeByPath(treeNodes, path);
		const nodeSearchEndTime = performance.now();
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] findNodeByPath completed in ${nodeSearchEndTime - nodeSearchStartTime}ms`
			);

		if (!node) {
			console.error(`🚀 [SUPER-DEBUG] ❌ CRITICAL: findNodeByPath returned NULL/UNDEFINED`);
			console.error('🏠 [CHEVRON-DEBUG] ❌ CRITICAL: Node not found for path:', path);
			console.error('🏠 [CHEVRON-DEBUG] This is the root cause of wrong expansion!');
			console.error(
				`🚀 [SUPER-DEBUG] Search failed - available paths in tree:`,
				treeNodes.flatMap((n) => [n.item.path, ...(n.children?.map((c) => c.item.path) || [])])
			);
			return;
		}

		if (ENABLE_SUPER_DEBUG) {
			console.log(`🚀 [SUPER-DEBUG] ✅ findNodeByPath SUCCESS - found node:`);
			console.log(`  - node.item.name: "${node.item.name}"`);
			console.log(`  - node.item.path: "${node.item.path}"`);
			console.log(`  - node.uid: "${node.uid}"`);
			console.log(`  - node.expanded: ${node.expanded}`);
			console.log(`  - node.loading: ${node.loading}`);
			console.log(`  - node.isDrive: ${node.isDrive}`);
			console.log(`  - node.children?.length: ${node.children?.length || 0}`);
		}

		// Silent - node found (controlled by ENABLE_SUPER_DEBUG flag)

		const { expanded } = ev;
		console.log('🏠 MyPCPanel handleNewToggle called:', {
			nodePath: path,
			nodeName: node.item.name,
			nodeUID: node.uid,
			expanded,
			nodeExpanded: node.expanded,
			isFolder: isFolder(node),
			loading: node.loading,
			pathSource: ev.path ? 'detail.path' : 'node.item.path'
		});
		log.debug(SCOPE, 'toggle', 'handleNewToggle called', {
			nodePath: path,
			nodeName: node.item.name,
			expanded,
			nodeExpanded: node.expanded,
			isFolder: isFolder(node),
			loading: node.loading
		});

		if (!isFolder(node) || node.loading) {
			return;
		}
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] ===== EXPANSION OPERATION LOGIC =====`);
		if (ENABLE_SUPER_DEBUG)
			console.log(
				`🚀 [SUPER-DEBUG] ev.expanded value: ${expanded} (type: ${typeof expanded})`
			);
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] node.expanded current state: ${node.expanded}`);
		if (ENABLE_SUPER_DEBUG)
			console.log(`🚀 [SUPER-DEBUG] node.loading current state: ${node.loading}`);
		if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] isFolder(node): ${isFolder(node)}`);

		if (expanded === false) {
			// 🔍 SEARCH: "P1 panel activation" - set P1 as active panel on expand/collapse
			activePanel.setFocus('P1');
			console.log('🎯 [P1-FOCUS] P1 panel activated on collapse:', path);

			// Don't select checkbox on collapse (Windows Explorer behavior)
			console.log('🎯 [P1-SELECTION] Collapse without checkbox selection:', path);

			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] ===== COLLAPSE BRANCH (expanded === false) =====`);
			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] About to call updateNode for collapse on path: "${path}"`);
			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] Node before collapse update:`, {
					name: node.item.name,
					path: node.item.path,
					expanded: node.expanded,
					uid: node.uid
				});

			updateNode(path, (n) => {
				if (ENABLE_SUPER_DEBUG)
					console.log(`🚀 [SUPER-DEBUG] updateNode callback executing for collapse:`, {
						oldNode: { name: n.item.name, path: n.item.path, expanded: n.expanded, uid: n.uid },
						newExpanded: false
					});
				return { ...n, expanded: false };
			});

			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] updateNode called for collapse, now waiting for tick...`);
			await tick(); // 🚀 CRITICAL: Force DOM update before next interaction
			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] Collapse tick completed, DOM should be updated`);
			console.log('🔄 [MyPCPanel] Collapse DOM update completed for:', path);

			// 🎯 Handle special modes for collapse operations
			if (shouldToggleAllSiblings) {
				console.log('🎯 [TOGGLE-ALL MODE - P1] Collapsing all siblings');
				toggleAllSiblingsP1(path, false); // Collapse all siblings to match
				await tick(); // Ensure sibling updates render
			}
		} else if (expanded === true) {
			// 🔍 SEARCH: "P1 panel activation" - set P1 as active panel on expand/collapse
			activePanel.setFocus('P1');
			console.log('🎯 [P1-FOCUS] P1 panel activated on expand:', path);

			// Don't select checkbox on expand (Windows Explorer behavior)
			console.log('🎯 [P1-SELECTION] Expand without checkbox selection:', path);

			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] ===== EXPAND BRANCH (expanded === true) =====`);
			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] About to enter guardedExpand for path: "${path}"`);
			if (ENABLE_SUPER_DEBUG)
				console.log(`🚀 [SUPER-DEBUG] Node before expand:`, {
					name: node.item.name,
					path: node.item.path,
					expanded: node.expanded,
					uid: node.uid,
					childrenCount: node.children?.length || 0
				});

			try {
				// 🎯 BULLETPROOF: Use guardedExpand to prevent overlapping operations and wrong node targeting
				const expandResult = await guardedExpand(path, async (signal) => {
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] ===== INSIDE guardedExpand CALLBACK =====`);
					console.log('🔒 [GUARDED-EXPAND] Starting protected expansion for:', path);
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] AbortSignal in guardedExpand:`, {
							aborted: signal.aborted,
							reason: signal.reason
						});

					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] About to call loadNodeChildrenWithSignal...`);
					const loadStartTime = performance.now();

					// Convert existing loadNodeChildren to accept AbortSignal
					await loadNodeChildrenWithSignal(node, signal);

					const loadEndTime = performance.now();
					if (ENABLE_SUPER_DEBUG)
						console.log(
							`🚀 [SUPER-DEBUG] loadNodeChildrenWithSignal completed in ${loadEndTime - loadStartTime}ms`
						);
					if (ENABLE_SUPER_DEBUG)
						console.log(`🚀 [SUPER-DEBUG] Node after loadNodeChildren:`, {
							name: node.item.name,
							path: node.item.path,
							expanded: node.expanded,
							uid: node.uid,
							childrenCount: node.children?.length || 0,
							childrenPaths: node.children?.map((c) => c.item.path) || []
						});

					console.log('🔒 [GUARDED-EXPAND] Protected expansion completed for:', path);
					return true; // Explicitly return success
				});

				// ✅ CHECK: If guardedExpand returned undefined, it was blocked (rapid-repeat or mutex)
				if (expandResult === undefined) {
					console.log(
						`⚠️ [EXPAND-BLOCKED] Expansion blocked for ${path} - rapid-repeat or already in progress`
					);
					console.log(`⚠️ [EXPAND-BLOCKED] Node state unchanged:`, {
						name: node.item.name,
						expanded: node.expanded,
						loading: node.loading
					});
					return; // Exit early - don't claim success!
				}

				if (ENABLE_SUPER_DEBUG)
					console.log(
						`🚀 [SUPER-DEBUG] guardedExpand completed successfully, starting triple-tick UI sync...`
					);

				// 🎯 BULLETPROOF UI SYNC: Multiple tick cycles to ensure Svelte updates DOM
				if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] First tick...`);
				await tick(); // First tick: Let store updates propagate
				if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Second tick...`);
				await tick(); // Second tick: Let component props update
				if (ENABLE_SUPER_DEBUG) console.log(`🚀 [SUPER-DEBUG] Third tick...`);
				await tick(); // Third tick: Let DOM render complete
				if (ENABLE_SUPER_DEBUG)
					console.log(`🚀 [SUPER-DEBUG] Triple-tick UI synchronization completed`);
				console.log('🔄 [MyPCPanel] Expand DOM update completed for:', path);

				// 🎯 Handle special modes AFTER expansion
				if (shouldCollapseSiblings) {
					console.log('🎯 [FOCUS MODE - P1] Collapsing siblings after expansion');
					collapseSiblingsP1(path);
					await tick(); // Ensure sibling updates render
				} else if (shouldToggleAllSiblings) {
					console.log('🎯 [TOGGLE-ALL MODE - P1] Expanding all siblings');
					toggleAllSiblingsP1(path, true); // Expand all siblings to match
					await tick(); // Ensure sibling updates render
				}

				// 🎉 PROMINENT SUCCESS CONFIRMATION
				const expandedNodesList: string[] = [];
				function collectExpanded(nodes: TreeNode[], prefix = '') {
					nodes.forEach((n) => {
						if (n.expanded) {
							expandedNodesList.push(`${prefix}${n.item.name} (${n.item.path})`);
						}
						if (n.children?.length) {
							collectExpanded(n.children, prefix + '  ');
						}
					});
				}
				if (treeNodes.length) collectExpanded(treeNodes);

				// 🔧 FIX: Refetch node from updated tree to get accurate state (original `node` is stale)
				const updatedNode = findNodeByPath(treeNodes, path);

				console.log(
					`🎉✅ [EXPANSION-SUCCESS] ${node.item.name} at ${path} SUCCESSFULLY EXPANDED!`,
					{
						nodeName: node.item.name,
						path: path,
						expanded: true,
						childrenLoaded: updatedNode?.children?.length || 0, // Use updated node
						expandedNodes: expandedNodesList
					}
				);

				if (ENABLE_SUPER_DEBUG)
					console.log(`🚀 [SUPER-DEBUG] Final node state after full expansion:`, {
						name: updatedNode?.item.name || node.item.name,
						path: updatedNode?.item.path || node.item.path,
						expanded: updatedNode?.expanded ?? false, // Use updated node
						uid: updatedNode?.uid || node.uid,
						childrenCount: updatedNode?.children?.length || 0, // Use updated node
						childrenPaths: updatedNode?.children?.map((c) => c.item.path) || []
					});
			} catch (error) {
				console.error(`🚀 [SUPER-DEBUG] ❌ EXCEPTION in expand branch!`);
				console.error(`🚀 [SUPER-DEBUG] Error details:`, error);
				console.error('🚨 [MyPCPanel] Exception in expand branch for:', path, error);
				throw error;
			}
		} else {
			if (node.expanded) {
				updateNode(path, (n) => ({ ...n, expanded: false }));
				await tick(); // 🚀 CRITICAL: Force DOM update before next interaction
				console.log('🔄 [MyPCPanel] Toggle collapse DOM update completed for:', path);
			} else {
				try {
					await loadNodeChildren(node);
					await tick(); // 🚀 CRITICAL: Force DOM update after children loaded
					console.log('🔄 [MyPCPanel] Toggle expand DOM update completed for:', path);

					// 🎉 PROMINENT SUCCESS CONFIRMATION FOR TOGGLE EXPAND
					const toggleExpandedList: string[] = [];
					function collectToggleExpanded(nodes: TreeNode[], prefix = '') {
						nodes.forEach((n) => {
							if (n.expanded) {
								toggleExpandedList.push(`${prefix}${n.item.name} (${n.item.path})`);
							}
							if (n.children?.length) {
								collectToggleExpanded(n.children, prefix + '  ');
							}
						});
					}
					if (treeNodes.length) collectToggleExpanded(treeNodes);

					console.log(
						`🎉✅ [TOGGLE-EXPANSION-SUCCESS] ${node.item.name} at ${path} SUCCESSFULLY EXPANDED!`,
						{
							nodeName: node.item.name,
							path: path,
							expanded: true,
							childrenLoaded: node.children?.length || 0,
							expandedNodes: toggleExpandedList
						}
					);

					// 🔄 CRITICAL: Save expanded nodes to session after toggle
					const allExpanded: string[] = [];
					function collectAllExpanded(nodes: TreeNode[]) {
						nodes.forEach((n) => {
							if (n.expanded) {
								allExpanded.push(n.item.path);
							}
							if (n.children?.length) {
								collectAllExpanded(n.children);
							}
						});
					}
					collectAllExpanded(treeNodes);

					if (allExpanded.length > 0 || toggleExpandedList.length === 0) {
						sessionActions.setExpandedNodes('P1', allExpanded);
						log.debug(SCOPE, 'save.expanded', 'P1 expanded nodes saved to session', {
							count: allExpanded.length,
							paths: allExpanded
						});
					}
				} catch (error) {
					console.error('🚨 [MyPCPanel] Exception in toggle expand branch for:', path, error);
					throw error;
				}
			}
		}
	}

	// Legacy event handlers - simplified to direct actions
	async function onOpen(detail: { node: TreeNode; item: FileItem }) {
		const { node } = detail;
		if (!node.item.is_directory && !(node as any).isDrive) return;

		navigateToP2(node.item.path, { source: 'legacy-onOpen' });
		directExpandNode(node); // 🚀 Use direct expansion
	}

	function handleNewSelectNode(detail: { node: TreeNode; multi?: boolean }) {
		const { node, multi } = detail;
		if (!node) return;

		selectP1Node(node.item.path, 'tree-select', !!multi);
	}

	async function handleNewDoubleClick(detail: { node: TreeNode; event: MouseEvent }) {
		const { node } = detail;
		if (!node) return;

		// Only act on folders/drives
		if (!(node.item?.is_directory || (node as any).isDrive)) return;

		// P1 behavior: Navigate to P2 AND toggle expand/collapse in P1
		navigateToP2(node.item.path, { source: 'legacy-doubleclick' });

		try {
			// Toggle: collapse if already expanded, else expand
			if (node.expanded) {
				console.log('🗂️ [P1] Dblclick → collapse + navigate to P2:', node.item.path);
				updateNode(node.item.path, (n) => ({ ...n, expanded: false }));
				await tick();
			} else {
				console.log('🗂️ [P1] Dblclick → expand + navigate to P2:', node.item.path);
				await directExpandNode(node);
			}
		} catch (err) {
			console.error('❌ [P1] Double-click toggle failed:', err);
		}
	}

	function handleSelectionChange(
		detail: { selection: typeof selection; action?: string; keys: string[] }
	) {
		const { selection: selectionStore, action, keys } = detail;
		log.debug(SCOPE, 'selection', 'Selection changed', { action, count: keys.length });
		onselectionChange?.({ action, keys, selection: selectionStore });
	}

	function isInteractiveKeyboardTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el) return false;
		return !!el.closest(
			'input, textarea, select, button, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="dialog"]'
		);
	}

	function getVisibleP1Nodes(nodes: TreeNode[]): TreeNode[] {
		const visible: TreeNode[] = [];

		function walk(branch: TreeNode[]) {
			const sortedBranch = sortTree(branch, 'name', 'asc', true);
			for (const node of sortedBranch) {
				visible.push(node);
				if (node.expanded && node.children?.length) {
					walk(node.children);
				}
			}
		}

		walk(nodes);
		return visible;
	}

	function focusP1TreeRow(path: string) {
		requestAnimationFrame(() => {
			const rows = panelRoot?.querySelectorAll<HTMLElement>('[data-node-path]') ?? [];
			const row = Array.from(rows).find((el) => el.getAttribute('data-node-path') === path);
			row?.focus({ preventScroll: true });
			row?.scrollIntoView({ block: 'nearest' });
		});
	}

	function selectP1Node(path: string, source: string, multi = false, shouldNavigate = true) {
		const targetNode = findNodeByPath(treeNodes, path);
		if (!targetNode) return;

		// 🔍 SEARCH: "P1 arrow key navigation" | "P1 visible tree order"
		// CRITICAL for next agent: P1 Up/Down navigation is panel-level and must update both selection store focus and real DOM row focus without navigating P2; only click/open flows should trigger P2 loading from this helper.
		if (multi) {
			selection.toggle(path);
		} else {
			selection.set(path);
		}

		if (shouldNavigate) {
			navigateToP2(path, { source });
		}
		focusP1TreeRow(path);
	}

	function handleP1VerticalNavigation(event: KeyboardEvent) {
		if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (isInteractiveKeyboardTarget(event.target)) return;

		const visibleNodes = getVisibleP1Nodes(treeNodes);
		if (visibleNodes.length === 0) return;

		const currentPath =
			$selection.focusedId ||
			$selection.last ||
			$P1_State.selectedFolder ||
			visibleNodes[0]?.item.path ||
			null;

		const currentIndex = currentPath
			? visibleNodes.findIndex((node) => node.item.path === currentPath)
			: -1;

		let nextIndex = currentIndex;
		switch (event.key) {
			case 'ArrowDown':
				nextIndex = currentIndex >= 0 ? Math.min(currentIndex + 1, visibleNodes.length - 1) : 0;
				break;
			case 'ArrowUp':
				nextIndex = currentIndex >= 0 ? Math.max(currentIndex - 1, 0) : 0;
				break;
			case 'Home':
				nextIndex = 0;
				break;
			case 'End':
				nextIndex = visibleNodes.length - 1;
				break;
		}

		const nextNode = visibleNodes[nextIndex];
		if (!nextNode) return;

		event.preventDefault();
		event.stopPropagation();
		selectP1Node(nextNode.item.path, `keyboard-${event.key.toLowerCase()}`, false, false);
	}

	function handlePanelKeydown(event: KeyboardEvent) {
		handleP1VerticalNavigation(event);
		if (event.defaultPrevented) return;

		const isCtrlA =
			(event.ctrlKey || event.metaKey) &&
			(event.key.toLowerCase() === 'a' || event.code === 'KeyA');
		if (!isCtrlA) return;
		if (shouldIgnoreCtrlA(event, '.mypc-panel')) return;

		event.preventDefault();
		event.stopPropagation();

		const focusedPath =
			$P1_State.selectedFolder || ($selection as any)?.last || treeNodes[0]?.item.path;
		try {
			selectAllInTreeScope?.(selection as any, treeNodes as any, focusedPath as string);
		} catch (err) {
			const drive =
				treeNodes.find((d) => (focusedPath as string)?.startsWith(d.item.path)) ?? treeNodes[0];
			if (drive) selection.replace?.(drive.children.map((c) => c.item.path));
		}
	}

	function onPinnedFolderSelected(detail: { path: string; name?: string; isDirectory?: boolean; isPinned?: boolean }) {
		const { path, name } = detail;
		panelStateActions.setSelectedFolder('P1', path, 'folder');
		log.debug(SCOPE, 'pinned', 'Pinned folder selected', { path, name });
	}
</script>

<section class="mypc-panel" data-testid="mypc-panel-root">
	<div
		class="panel-content"
		role="tree"
		tabindex="0"
		onkeydown={handlePanelKeydown}
		oncontextmenu={handleEmptySpaceContextMenu}
		bind:this={panelRoot}
	>
		{#if !showFiles}
			<section class="pinned-block" aria-label="Pinned folders" data-testid="pinned-block">
				<!-- Pinned header with chevron toggle -->
				<div class="pinned-header">
					<button
						type="button"
						class="chevron-button"
						onclick={() => (pinnedExpanded = !pinnedExpanded)}
						aria-label={pinnedExpanded ? 'Collapse pinned folders' : 'Expand pinned folders'}
						aria-expanded={pinnedExpanded}
					>
						<svg class="chevron-icon" viewBox="0 0 20 20" fill="currentColor">
							{#if pinnedExpanded}
								<!-- Expanded: v chevron -->
								<path
									fill-rule="evenodd"
									d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
									clip-rule="evenodd"
								/>
							{:else}
								<!-- Collapsed: > chevron -->
								<path
									fill-rule="evenodd"
									d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z"
									clip-rule="evenodd"
								/>
							{/if}
						</svg>
					</button>
					<h4 class="section-title">Pinned</h4>
				</div>

				{#if pinnedExpanded}
					<PinnedFoldersSection
						bind:this={pinnedSectionRef}
						onpinnedFolderSelected={onPinnedFolderSelected}
					/>
				{/if}
			</section>

			{#if treeNodes.length === 0}
				<div class="p-3 text-center text-base-content/50 text-xs">No drive detected</div>
			{:else}
				<div class="folder-tree">
					{#key getTreeKey(treeNodes)}
						<TreeNodeView
							nodes={treeNodes.map(ensureUID)}
							level={1}
							{selection}
							{showFiles}
							{chevronController}
							onselectNode={handleNewSelectNode}
							ondoubleClick={handleNewDoubleClick}
							onselectionChange={handleSelectionChange}
							ontoggle={handleNewToggle}
								oninlineAction={handleInlineAction}
								oncontextmenu={handleContextMenuOpen}
						/>
					{/key}
				</div>
			{/if}
		{/if}
	</div>
</section>

<!-- P1 Context Menu -->
{#if contextMenuVisible}
	{@const hasSelection = $selection.selected.size > 0}
	{@const clipState = $globalClipboard}
	{@const hasClipboard = (clipState?.items?.length || 0) > 0}
	{@const hasExpandedNodes = hasExpandedNodesP1(treeNodes)}
	<ContextMenu
		visible={contextMenuVisible}
		x={contextMenuX}
		y={contextMenuY}
		target={contextMenuTarget}
		ownerPanelId="P1"
		canPaste={hasClipboard}
		showCopy={true}
		showCut={true}
		showPaste={true}
		showDelete={true}
		showRename={true}
		showCancel={true}
		showPermanentDelete={true}
		showCollapseAll={hasExpandedNodes}
		showEmptySelectionGroup={false}
		showNewFolder={true}
		showNewFile={false}
		hasSelection={hasSelection}
		onaction={(d: any) => { void handleContextMenuAction({ detail: d } as any); }}
		onclose={() => (contextMenuVisible = false)}
	/>
{/if}

<style>
	.mypc-panel {
		user-select: none;
		display: flex;
		flex-direction: column;
	}
	.panel-content {
		display: flex;
		flex-direction: column;
		height: 100%;
		overflow-y: auto; /* ✅ Enable scrollbar when content exceeds panel height */

		/* Thin scrollbar - Firefox */
		scrollbar-width: thin;
		scrollbar-color: hsl(var(--bc) / 0.2) transparent;
	}

	/* Thin scrollbar - Webkit (Chrome, Safari, Edge) */
	.panel-content::-webkit-scrollbar {
		width: 2px;
	}

	.panel-content::-webkit-scrollbar-track {
		background: transparent;
	}

	.panel-content::-webkit-scrollbar-thumb {
		background-color: hsl(var(--bc) / 0.2);
		border-radius: 2px;
	}

	.panel-content::-webkit-scrollbar-thumb:hover {
		background-color: hsl(var(--bc) / 0.35);
	}

	.panel-content::-webkit-scrollbar-thumb:active {
		background-color: hsl(var(--bc) / 0.5);
	}
	.folder-tree {
		padding: 6px 6px 8px;
	}
	.pinned-block {
		border-bottom: 1px solid hsl(var(--b3));
		background: hsl(var(--b1));
	}

	.pinned-header {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 8px 6px 6px 6px;
	}

	.chevron-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		padding: 0;
		background: none;
		border: none;
		cursor: pointer;
		color: hsl(var(--bc) / 0.6);
		transition:
			color 0.15s ease,
			transform 0.15s ease;
		flex-shrink: 0;
	}

	.chevron-button:hover {
		color: hsl(var(--bc) / 0.9);
	}

	.chevron-button:active {
		transform: scale(0.95);
	}

	.chevron-icon {
		width: 12px;
		height: 12px;
		pointer-events: none;
	}

	.section-title {
		font-size: 0.72rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: hsl(var(--bc) / 0.7);
		user-select: none;
	}
</style>
