<!--
-------------------------------------------------------------------------------
lib/P3/FolderTree.svelte
-------------------------------------------------------------------------------

USED BY:
  - src/lib/layout/tabs/Tab1Layout.svelte (main P3 panel in 3-panel layout)
  - src/lib/layout/tabs/Tab2Layout.svelte (standalone panel view)

PURPOSE:
  Main file browser panel (P3) - the production orchestrator for displaying
  folder contents in a virtualized tree/list/grid view. Handles file operations,
  selection, navigation, context menus, rename, sorting, grouping filters,
  undo/redo, clipboard, and keyboard shortcuts.

TRIGGER:
  - Mounted by Tab1Layout/Tab2Layout when P3 panel is active
  - folderPath prop change triggers navigation to new folder
  - User interactions: clicks, keyboard, context menu, drag-drop

EVENT FLOW:
  1. Parent sets folderPath/folderName props ? navigateTo() loads folder
  2. tree.store populates nodes ? order.store computes visible list
  3. VirtualListHost renders TreeRow/TreeRowDets for each visible node
  4. User actions dispatch events ? handlers call file-ops/clipboard/history
  5. Context menu actions routed through handleContextMenuAction()
  6. Selection/rename/delete operations update stores ? reactive UI refresh

FUNCTIONS (43 total):
  Navigation:       navigateTo, goBack, goForward, hardRefresh
  Selection:        toggleAllVisibleSelection, snapshotSelectionPaths, ensureSingleSelection
  Rename:           beginInlineRename, handleRenameRequest, handleRenameCommit, handleRenameCancel
                    handleRenameConflictCancel, handleRenameConflictReplace
  Context Menu:     handleRightClick, handleEmptySpaceContextMenu, handleContextMenuAction
  File Operations:  finalizeNewItemCreation, buildDirEntriesFor, showPropertiesDialog
  Keyboard:         handlePanelKeyDown, handleGlobalPaste, handleRowKeydown
  Events:           onToggle, onSelectNode, onDoubleClick, handleSortChange
  Utilities:        matchesGroupingFilters, buildFlatVisibleNodes, findNodeByPath,
                    getNodeFromCache, calculateLevel, isEditableTarget
  UI:               focusTree, forceVirtualLayoutRefresh, captureTreeMetrics,
                    showAccessDeniedPopup, closeAccessDeniedModal, appendNotification
  Inline Toolbar:   handleInlineToolbarAction, handleOpenProperties

REPORT: Main P3 file browser panel orchestrating navigation, selection, file ops, and UI rendering.
-------------------------------------------------------------------------------
-->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import type { TreeNode, FileItem } from '$lib/shared/core-types';
	import { llog } from '$lib/system/logging/llog';
	import { get } from 'svelte/store';
	import { registerScrollContainer, compareModeCtrl } from '$lib/features/compare/compare-mode-controller.svelte';
	import { compareStore } from '$lib/features/compare/compare-store.svelte';
	const compareModeOn = $derived(compareModeCtrl.compareModeOn);

	// P3 Core
	import { tree, cmd } from '$lib/P3/store/tree.store';
	import { order } from '$lib/P3/store/tree.order';
	import * as scheduler from './services/scheduler';
	import * as quietUI from './services/quiet-ui';
	import { suspendThumbLoads, clearThumbnailQueue } from '$lib/folderTree/thumbnail/use-thumbnail';

	// Stores
	import { sortGroupStore } from '$lib/P3/store/sortGroup.store';
	import { viewState } from '$lib/P3/store/view.store';
	import { folderViewStore } from '$lib/P3/store/folderView.store';
	import { createSelection, activePanelSelectionCount } from '$lib/P3/store/selection.store';
	import { panelStateActions } from '$lib/features/sidepanel/side-panel-store';
	import {
		addBookmark,
		removeBookmark,
		isBookmarked,
		bookmarksStore
	} from '$lib/features/bookmarks/bookmarks-store';
	import { showPropertiesDialog as showPropertiesDialogStore } from '$lib/folderTree/properties/folder-properties-store';
	import { deletedItems } from '$lib/shared/deletedItems.store';
	import { activeFilters, clearAllFilters } from '$lib/P3/store/grouping.store';
	import type { GroupColumn } from '$lib/P3/store/grouping.store';
	import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
	import { statusBarActions, type SelectionDetails } from '$lib/features/statusbar/statusbar.store';

	// Navigation
	import { navHistory, type PanelId } from '$lib/P2/NavigationHistory/ephemeral';
	import {
		isEmptyListSpace,
		detectEmptySpaceAction,
		updateEmptyClickStamp,
		type EmptyClickStamp
	} from '$lib/shared/empty-space-detector';
	import { parentOf, folderName as extractFolderName } from '$lib/P3/NavigationHistory/pathUtils';
	import { invoke } from '@tauri-apps/api/core';

	// Global Selection Coordinator
	import { globalSelection } from '$lib/stores/globalSelection.store';
	import { activePanel, currentPanelFocus } from '$lib/features/tabs/active-panel-store';

	// Components (lazy loaded)
	import VirtualListHost from '$lib/components/virtual-list-host.svelte';
	import TreeRow from '$lib/P3/parts/TreeRow.svelte';
	import TreeRowDets from '$lib/P3/parts/TreeRowDets.svelte';
	import TableHeaders from '$lib/P3/parts/TableHeaders.svelte';
	import DetailsView from '$lib/P3/parts/DetailsView.svelte';
	import FolderTreeNavBar from '$lib/P3/controls/FolderTreeNavBar.svelte';
	import NotificationToast from '$lib/features/toast/notification-toast.svelte';
	import SelectAllControl from '$lib/P3/selection/SelectAllControl.svelte';
	import SortGroupControl from '$lib/folderTree/controls/sort-group-control.svelte';
	import ContextMenu, {
		type ContextTarget,
		type MenuAction
	} from '$lib/folderTree/contextMenu/ContextMenu.svelte';
	import ExampleZipDialog from '$lib/P3/parts/ExampleZipDialog.svelte';
	import { openGlobalPropertiesDialog } from '$lib/folderTree/properties/global-properties-dialog.store';
	import { openRenameConflictDialog } from '$lib/folderTree/dialogs/rename-conflict-dialog.store';
	import { openRenameErrorDialog } from '$lib/folderTree/dialogs/rename-error-dialog.store';
	import OpsToasts from '$lib/P3/parts/OpsToasts.svelte'; // Progress toasts for file operations
	import { createClipboardShortcutHandler } from '$lib/P3/services/shortcut-glue';

	// File Operations
	import * as fileOps from '$lib/P3/parts/fileOperations';
	import {
		createNewFolderInstant,
		createNewFileInstant,
		type DirEntry,
		type NewItemCreateResult
	} from '$lib/services/NewItemService';
	import {
		alertMissingSelection,
		handleCreationResult
	} from '$lib/folderTree/contextMenu/NewFolderCommand';
	import * as clipboard from '$lib/features/clipboard/clipboard-panel';
	import { clipboardStore } from '$lib/features/clipboard/clipboard-panel';
	import { globalClipboard, clearClipboard } from '$lib/features/clipboard/clipboard.store';
	import { canUndo, undoLast, lastAction } from '$lib/P3/parts/undo';
	import { showFolderBadge } from '$lib/P3/parts/folderBadges';
	import {
		detectContextHit,
		getMenuActions,
		type ContextHit
	} from '$lib/folderTree/contextMenu/contextHit';
	import {
		executeContextMenuAction,
		resolveCreationParent,
		type ActionContext
	} from '$lib/folderTree/contextMenu/contextMenuActions';
	import { createClipboardActions } from '$lib/P3/parts/folderTreePanelClipboard';
	import { createDeleteActions } from '$lib/P3/parts/folderTreePanelDelete';
	import { createNavigationActions } from '$lib/P3/parts/folderTreePanelNavigation';
	import { createRenameService } from '$lib/P3/parts/renameService';
	import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';
	import { normalizePathId } from '$lib/shared/path-id';
	import { suppressWatcherRefresh } from '$lib/services/fsWatcher';
	import { getCurrentOperation } from '$lib/P3/parts/operationLock';
	// P3 History service for undo/redo in context menu
	import {
		historyState as p3HistoryState,
		undoLatest as p3UndoLatest,
		redoLatest as p3RedoLatest
	} from '$lib/P3/services/history.service';

	// P3 Integration
	import { p3Actions } from '$lib/P3/Preview/stores/p3.store';
	import { kindOf } from '$lib/P3/Preview/filetypes';

	// Keyboard
	import { makeTreeNavOptionsN } from '$lib/keyboard/panels-nav-glue.normalized';
	import { createTreeKeyHandler } from '$lib/keyboard/key-navigation-helpers';

	// Utils
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { toast } from '$lib/shared/toast';
	import { notifyHint } from '$lib/shared/ui/notify';
	import { sessionActions, sessionState } from '$lib/system/operations/session-restore';
	import { isRestoringSession } from '$lib/system/operations/restoration-context';

	const log = createDebugLogger('P3-FolderTreePanel');
	const SCOPE = 'ui' as const;

	// Props
	let { panelId = 'P3', folderPath = '', folderName = '', navigationKey = 0, onnavigate, onpreview }: { panelId?: PanelId; folderPath?: string; folderName?: string; navigationKey?: number; onnavigate?: (path: string) => void; onpreview?: (path: string) => void } = $props();

	// Local state
	let loading = $state(false);
	let error = $state('');
	let currentPath = $state('');
	let currentFolderName = '';
	let navEpoch = 0;
	let requestId = 0;
	let sorting = $state(false);
	let lastSyncedFolderPath: string | null = null;

	const selection = createSelection();

	// Register with global selection coordinator
	globalSelection.registerPanel('P3', selection);

	let panelSelectedItems: Set<string> = $state(new Set<string>());
	let hasDeleteEligibleSelection = $state(false);

	interface DeleteFallbackSnapshot {
		target: HTMLElement | null;
		shiftKey: boolean;
		initialDefaultPrevented: boolean;
		panelHasFocus: boolean;
		selectionSize: number;
		hasSelection: boolean;
	}

	let pendingDeleteEvent: KeyboardEvent | null = null;
	let pendingDeleteContext: DeleteFallbackSnapshot | null = null;
	let handledDeleteEvent: KeyboardEvent | null = null;

	let selectedNode: TreeNode | null = null;
	let renamePath: string | null = $state(null);
	let renameToken = $state(0);
	let renameInFlight = false;
	let creatingNewItem = false; // Guard against double-click
	let isRenamingFlag = $derived(renamePath !== null || renameInFlight);
	let contextHit: ContextHit | null = $state(null);
	let contextMenuTarget: ContextTarget | null = $state(null);
	let contextMenuVisible = $state(false);

	// ?? SEARCH: "auto focus panel" - Focus panel when it becomes active for keyboard events
	// Guard to prevent duplicate focus/logging when activePanel store updates multiple times
	let lastFocusedPanel: string | null = null;
	$effect(() => {
		if (
			$activePanel.currentPanelFocus === panelId &&
			panelRoot &&
			typeof window !== 'undefined' &&
			lastFocusedPanel !== panelId
		) {
			lastFocusedPanel = panelId;

			requestAnimationFrame(() => {
				panelRoot?.focus({ preventScroll: true });
			});
		} else if ($activePanel.currentPanelFocus !== panelId && lastFocusedPanel === panelId) {
			// Clear the guard when focus moves away from this panel
			lastFocusedPanel = null;
		}
	});
	let contextMenuX = $state(0);
	let contextMenuY = $state(0);

	// ?? SEARCH: "P3 panel mode restoration" - Restore browse/preview mode from session on mount
	onMount(() => {
		if ($isRestoringSession) {
			const stored = $sessionState;
			const restoredMode = stored?.panels?.P3?.panelMode;
			if (restoredMode === 'browse' || restoredMode === 'preview') {
				p3Actions.setMode(restoredMode);
			}
		}
		
		// ?? SEARCH: "P3 navigation event listener" - Listen for session restoration navigation events
		const handleP3Navigate = (e: Event) => {
			const customEvent = e as CustomEvent<{ path: string; source: string }>;
			const { path, source } = customEvent.detail;
			navigateTo(path, extractFolderName(path), true, source);
		};
		
		const handleP3PanelModeRestore = (e: Event) => {
			const customEvent = e as CustomEvent<{ panelMode: 'browse' | 'preview' }>;
			const { panelMode } = customEvent.detail;
			p3Actions.setMode(panelMode);
		};
		
		window.addEventListener('p3:navigateTo', handleP3Navigate);
		window.addEventListener('p3:panelModeRestored', handleP3PanelModeRestore);
		
		return () => {
			window.removeEventListener('p3:navigateTo', handleP3Navigate);
			window.removeEventListener('p3:panelModeRestored', handleP3PanelModeRestore);
		};
	});

	// Rename conflict dialog state (pending node/name still needed locally for callbacks)
	let renameConflictPendingNode: TreeNode | null = null;
	let renameConflictPendingName = '';

	let virtualListRef: any = $state(null);
	let virtMountLogged = false;
	let TreeRowCmp: typeof TreeRow | null = TreeRow;
	let TreeRowDetsCmp: typeof TreeRowDets | null = TreeRowDets;
	let TableHeadersCmp: typeof TableHeaders | null = TableHeaders;
	let DetailsViewCmp: typeof DetailsView | null = DetailsView;
	let VirtualListHostCmp: any = VirtualListHost;

	let zipDialogOpen = $state(false);
	let zipJobId: string | undefined = $state(undefined);
	let zipSources: string[] = $state([]);
	let zipDestPath = $state('');
	let lastRenameParent = '';
	let lastRenameStamp = 0;

	// Notifications
	let notifications: Array<{ type: 'success' | 'error' | 'info' | 'warning'; message: string }> = $state([]);

	// Access denied modal
	let showAccessDeniedModal = $state(false);
	let accessDeniedPath = '';
	let accessDeniedMessage = $state('');

	let treeContainer: HTMLElement | null = null;
	let panelRoot: HTMLElement | null = null;

	// Sync scroll: register/unregister when compare mode toggles
	$effect(() => {
		if (compareModeOn && treeContainer) {
			registerScrollContainer('P3', treeContainer);
		} else {
			registerScrollContainer('P3', null);
		}
	});

	// ?? SEARCH: "virtual row height" - sync with TreeRow per icon size
	let virtualRowHeight = $state($viewState.size === 'xlarge' ? 64 : $viewState.size === 'large' ? 52 : $viewState.size === 'medium' ? 36 : 32);
	$effect(() => {
		virtualRowHeight = $viewState.size === 'xlarge' ? 64 : $viewState.size === 'large' ? 52 : $viewState.size === 'medium' ? 36 : 32;
	});

	// Subscriptions
	let visible = $derived($order.visible);
	let nodes = $derived($tree.nodes);
	let treeSelection = $derived($tree.selection);
	let expanded = $derived($tree.expanded);
	let targetIsExpanded = $state(false);

	let filterIsOnlyFiles = false; // Track isOnlyFiles state from grouping filters

	// ? Filter out deleted items (optimistic delete overlay)
	// Tier 1: Items stay in tree structure but hidden via overlay
	// Undo instantly removes overlay (no refresh needed)
	// Tier 2/3: Use traditional refresh approach (not overlay)
	let visibleFiltered: string[] = $derived.by(() => {
		const overlay = $deletedItems; // Explicit dependency

		return visible.filter((uid) => {
			const node = nodes[uid];
			if (!node) return true; // Keep if node not found
			return !deletedItems.isDeleted(node.item.path, overlay);
		});
	});

	// Helper function to check if item matches bucket filters
	function matchesGroupingFilters(
		node: TreeNode,
		filters: Map<GroupColumn, Set<string>>,
		onlyFiles: boolean
	): boolean {
		// If no filters active, show all items (ignore onlyFiles when no groups selected)
		if (filters.size === 0) return true;

		// Check if any buckets are actually selected
		let hasActiveBuckets = false;
		for (const buckets of filters.values()) {
			if (buckets.size > 0) {
				hasActiveBuckets = true;
				break;
			}
		}

		// If no buckets selected, show all items
		if (!hasActiveBuckets) return true;

		// Now check isOnlyFiles (only applies when groups are active)
		if (onlyFiles && node.item.is_directory) {
			return false;
		}

		// Check each active column filter
		for (const [column, bucketIds] of filters.entries()) {
			if (bucketIds.size === 0) continue;

			const itemName = node.item.name;

			if (column === 'name') {
				// Match name against bucket ranges
				const firstChar = itemName.trim().charAt(0).toUpperCase();
				let matchFound = false;

				for (const bucketId of bucketIds) {
					if (bucketId === 'A-C' && firstChar >= 'A' && firstChar <= 'C') {
						matchFound = true;
						break;
					}
					if (bucketId === 'D-F' && firstChar >= 'D' && firstChar <= 'F') {
						matchFound = true;
						break;
					}
					if (bucketId === 'G-I' && firstChar >= 'G' && firstChar <= 'I') {
						matchFound = true;
						break;
					}
					if (bucketId === 'J-L' && firstChar >= 'J' && firstChar <= 'L') {
						matchFound = true;
						break;
					}
					if (bucketId === 'M-O' && firstChar >= 'M' && firstChar <= 'O') {
						matchFound = true;
						break;
					}
					if (bucketId === 'P-R' && firstChar >= 'P' && firstChar <= 'R') {
						matchFound = true;
						break;
					}
					if (bucketId === 'S-U' && firstChar >= 'S' && firstChar <= 'U') {
						matchFound = true;
						break;
					}
					if (bucketId === 'V-X' && firstChar >= 'V' && firstChar <= 'X') {
						matchFound = true;
						break;
					}
					if (bucketId === 'Y-Z' && firstChar >= 'Y' && firstChar <= 'Z') {
						matchFound = true;
						break;
					}
					if (bucketId === '#' && firstChar >= '0' && firstChar <= '9') {
						matchFound = true;
						break;
					}
					if (
						bucketId === 'other' &&
						!(firstChar >= 'A' && firstChar <= 'Z') &&
						!(firstChar >= '0' && firstChar <= '9')
					) {
						matchFound = true;
						break;
					}
				}

				if (!matchFound) return false;
			}

			if (column === 'size') {
				// Match size against bucket ranges
				const itemSize = node.item.size;

				// Folders without calculated size
				if (node.item.is_directory && (itemSize === null || itemSize === undefined)) {
					// Skip if unspecified bucket is not selected
					if (!bucketIds.has('unspecified')) return false;
					continue;
				}

				// Files should always have size
				if (itemSize === null || itemSize === undefined || itemSize === 0) {
					if (!bucketIds.has('unspecified')) return false;
					continue;
				}

				const KB = 1024;
				const MB = 1024 * KB;
				const GB = 1024 * MB;

				let itemBucket = 'unspecified';
				if (itemSize <= 100 * KB) {
					itemBucket = '0-100k';
				} else if (itemSize <= 1000 * KB) {
					itemBucket = '100k-1m';
				} else if (itemSize <= 100 * MB) {
					itemBucket = '1m-100m';
				} else if (itemSize <= 10 * GB) {
					itemBucket = '100m-10g';
				} else {
					itemBucket = '10g-plus';
				}

				if (!bucketIds.has(itemBucket)) return false;
			}

			if (column === 'type') {
				// Match file type/extension
				const item = node.item as any;
				const itemType = node.item.is_directory
					? '(folder)'
					: item.ext && item.ext.length > 0
						? item.ext.toLowerCase()
						: '(no extension)';

				if (!bucketIds.has(itemType)) return false;
			}

			if (column === 'dateModified') {
				// Match date modified against time buckets
				const item = node.item as any;
				const mtime = item.mtime;
				if (!mtime) {
					if (!bucketIds.has('older')) return false;
					continue;
				}

				const now = Date.now();
				const diff = now - mtime;

				const HOUR = 60 * 60 * 1000;
				const DAY = 24 * HOUR;
				const WEEK = 7 * DAY;
				const MONTH = 30 * DAY;

				let itemBucket = 'older';
				if (diff <= HOUR) {
					itemBucket = 'lastHour';
				} else if (diff <= DAY) {
					itemBucket = 'today';
				} else if (diff <= WEEK) {
					itemBucket = 'lastWeek';
				} else if (diff <= MONTH) {
					itemBucket = 'lastMonth';
				} else {
					const itemDate = new Date(mtime);
					const nowDate = new Date(now);
					if (itemDate.getFullYear() === nowDate.getFullYear()) {
						itemBucket = 'thisYear';
					} else if (itemDate.getFullYear() === nowDate.getFullYear() - 1) {
						itemBucket = 'previousYear';
					}
				}

				if (!bucketIds.has(itemBucket)) return false;
			}
			// TODO: Add other column types (dateModified, size, type)
		}

		return true;
	}

	// ? Apply grouping filters (after deleted items filter)
	let visibleGroupFiltered: string[] = $derived.by(() => {
		const filters = $activeFilters;
		const onlyFiles = filterIsOnlyFiles;
		const isGroupMode = $sortGroupStore.mode === 'group';
		const showFiles = $sortGroupStore.groupShowFiles;
		const showFolders = $sortGroupStore.groupShowFolders;

		// Check if we need to apply any filtering
		const hasGroupingFilters = filters.size > 0 || onlyFiles;
		const hasTypeFilter = isGroupMode && (!showFiles || !showFolders);

		if (!hasGroupingFilters && !hasTypeFilter) {
			// No filters active - use all visible items
			return visibleFiltered;
		} else {
			// Apply grouping filters
			return visibleFiltered.filter((uid) => {
				const node = nodes[uid];
				if (!node) return true;

				// Apply folder/file type filter in group mode
				if (isGroupMode) {
					const isDirectory = node.item.is_directory;
					if (isDirectory && !showFolders) return false;
					if (!isDirectory && !showFiles) return false;
				}

				// Apply grouping bucket filters
				return matchesGroupingFilters(node, filters, onlyFiles);
			});
		}
	});

	// ? GPT5 APPROACH: Lightweight DTOs + stable nodes + explicit sequence tracking
	let flatVisibleNodes: Array<TreeNode & { _level: number }> = $state([]);
	let lastVisibleIds = '';
	let lastNodesVersion = 0;
	let renderKey = $state(''); // Force VirtualListHost to detect sequence changes
	let listRefreshToken = 0;
	let gridRefreshToken = $state(0);

	let lastListRefreshTokenApplied = -1;
	let lastDeletedCount = 0;
	let lastGroupFilterCount = 0;

	// Flat list memoization: prevent rebuilding for identical inputs
	let memoKey = '';
	let memoResult: Array<TreeNode & { _level: number }> | null = null;

	// ?? FIX: Microtask debounce for version changes (prevents triple rebuild)
	let pendingRebuild: { visibleKey: string; nodesVersion: number; refreshToken: number; deletedCount: number; groupFilterCount: number } | null = null;
	let rebuildScheduled = false;

	function scheduleRebuild(params: typeof pendingRebuild) {
		if (!params) return;
		pendingRebuild = params;
		if (!rebuildScheduled) {
			rebuildScheduled = true;
			queueMicrotask(executeRebuild);
		}
	}

	function executeRebuild() {
		rebuildScheduled = false;
		if (!pendingRebuild || !$tree.root) return;
		
		const { visibleKey, nodesVersion, refreshToken, deletedCount, groupFilterCount } = pendingRebuild;
		pendingRebuild = null;

		// GUARD: In compare mode, the unified list drives flatVisibleNodes
		if (compareModeCtrl.compareModeActive) return;

		// Check if anything actually changed
		const changes = {
			visibleKey: visibleKey !== lastVisibleIds,
			nodesVersion: nodesVersion !== lastNodesVersion,
			refreshToken: refreshToken !== lastListRefreshTokenApplied,
			deletedCount: deletedCount !== lastDeletedCount,
			groupFilterCount: groupFilterCount !== lastGroupFilterCount
		};
		const needsRebuild = changes.visibleKey || changes.refreshToken || changes.deletedCount || changes.groupFilterCount;
		
		if (!needsRebuild) {
			return;
		}

		// ?? FIX: Skip empty rebuild - no point building an empty list, wait for children
		if (visibleGroupFiltered.length === 0 && !changes.refreshToken && !changes.deletedCount) {
			lastNodesVersion = nodesVersion;
			lastListRefreshTokenApplied = refreshToken;
			// ?? FIX: Clear flatVisibleNodes to show "No items" instead of stale data
			flatVisibleNodes = [];
			memoKey = '';
			memoResult = null;
			return;
		}

		lastVisibleIds = visibleKey;
		lastNodesVersion = nodesVersion;
		lastListRefreshTokenApplied = refreshToken;
		lastDeletedCount = deletedCount;
		lastGroupFilterCount = groupFilterCount;

		// Memoization: check if inputs are identical to last build
		const newMemoKey = `${currentPath}::${visibleGroupFiltered.length}::${nodesVersion}::${deletedCount}::${groupFilterCount}`;
		if (newMemoKey === memoKey && memoResult) {
			log.debug(SCOPE, 'flatlist.memo-hit', 'Reused memoized flat list', {
				currentPath,
				itemCount: visibleGroupFiltered.length
			});
			flatVisibleNodes = memoResult;
		} else {
			const rebuildReason = memoKey ? `version=${nodesVersion} prevVersion=${lastNodesVersion}` : 'initial';
			const flatListBuildStart = performance.now();
			flatVisibleNodes = buildFlatVisibleNodes(visibleGroupFiltered, nodes);
			const flatListBuildDuration = Math.round(performance.now() - flatListBuildStart);
			memoKey = newMemoKey;
			memoResult = flatVisibleNodes;
		}

		renderKey = `${nodesVersion}-${visibleGroupFiltered.length}-${refreshToken}-${deletedCount}-${groupFilterCount}`;
	}

	// ─── Compare Mode: Build flatVisibleNodes from unified rows ───
	$effect(() => {
		if (!compareModeCtrl.compareModeActive) return;
		const unified = compareModeCtrl.visibleUnifiedRows;

		const rootPath = compareStore.rightPath;
		if (!rootPath) return;

		const normalizedRoot = rootPath.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');

		// Build path-to-node lookup from local tree
		const localPathMap = new Map<string, TreeNode>();
		for (const uid of Object.keys(nodes)) {
			const n = nodes[uid];
			if (n?.item?.path) {
				localPathMap.set(n.item.path.replace(/\\/g, '/').toLowerCase(), n);
			}
		}

		const expanded = compareModeCtrl.compareExpanded;
		const result: Array<TreeNode & { _level: number; _isPlaceholder?: boolean; _compareKey?: string }> = [];

		// Pre-compute which dirs have children in the unified set
		const dirsWithChildren = new Set<string>();
		for (const row of unified) {
			if (row.key.includes('/')) {
				const parentKey = row.key.slice(0, row.key.lastIndexOf('/'));
				dirsWithChildren.add(parentKey);
			}
		}

		for (const row of unified) {
			const existsOnRight = row.rightExists;
			const absPath = normalizedRoot + '/' + row.relPath;
			const localNode = localPathMap.get(absPath.toLowerCase());
			const level = (row.key.match(/\//g) || []).length + 1;
			// Give dirs a sentinel child so ExpandButton shows chevron
			const dirChildren = row.isDir && dirsWithChildren.has(row.key) ? ['__cmp'] : [];

			if (existsOnRight && localNode) {
				result.push({
					...localNode,
					_level: level,
					children: row.isDir ? dirChildren : localNode.children,
					expanded: row.isDir ? expanded.has(row.key) : false,
					_isPlaceholder: false,
					_compareKey: row.key
				} as any);
			} else if (existsOnRight) {
				// Exists on right side but not loaded in tree yet
				const meta = row.node.right;
				result.push({
					uid: `__cmp_right_${row.key}`,
					item: { name: row.name, path: rootPath.replace(/\\/g, '/') + '/' + row.relPath, is_directory: row.isDir, size: meta?.size ?? 0 },
					children: dirChildren,
					expanded: row.isDir ? expanded.has(row.key) : false,
					loading: false,
					isDrive: false,
					_level: level,
					_isPlaceholder: false,
					_compareKey: row.key
				} as any);
			} else {
				// Placeholder — doesn't exist on right side
				result.push({
					uid: `__cmp_ph_${row.key}`,
					item: { name: row.name, path: `__placeholder__/${row.relPath}`, is_directory: row.isDir, size: 0 },
					children: [],
					expanded: false,
					loading: false,
					isDrive: false,
					_level: level,
					_isPlaceholder: true,
					_compareKey: row.key
				} as any);
			}
		}

		flatVisibleNodes = result;
		renderKey = `cmp-${unified.length}-${expanded.size}`;
	});

	// Auto-recompare: when filesystem changes while compare mode is active,
	// re-run the comparison so create/delete/rename/paste are reflected.
	let _lastRecompareSignalP3 = '';
	$effect(() => {
		if (!compareModeCtrl.compareModeActive) return;
		const signal = `${$tree.version || 0}|${listRefreshToken}|${$deletedItems.size}`;
		if (_lastRecompareSignalP3 && signal !== _lastRecompareSignalP3) {
			compareStore.scheduleRecompare();
		}
		_lastRecompareSignalP3 = signal;
	});

	// ?? FIX: Early-exit memoization to skip scheduleRebuild when nothing changed
	let _lastRebuildKey = '';

	$effect(() => {
		const visibleKey = visibleGroupFiltered.join(',');
		const nodesVersion = $tree.version || 0;
		const refreshToken = listRefreshToken;
		const deletedCount = $deletedItems.size;
		const groupFilterCount = $activeFilters.size;

		if ($tree.root) {
			// ?? FIX: Early-exit if nothing changed (prevents wasted scheduleRebuild calls)
			const rebuildKey = `${visibleKey}|${nodesVersion}|${refreshToken}|${deletedCount}|${groupFilterCount}`;
			if (rebuildKey !== _lastRebuildKey) {
				_lastRebuildKey = rebuildKey;
				scheduleRebuild({ visibleKey, nodesVersion, refreshToken, deletedCount, groupFilterCount });
			}
		}
	});

	// SAFETY NET: If folder is loaded but flatVisibleNodes is empty, rebuild from $order.visible
	// ? Must apply overlay filter to avoid showing deleted items
	$effect(() => {
		if (
			!loading &&
			!error &&
			currentPath && // we are in some folder
			flatVisibleNodes.length === 0 && // nothing to render
			$order.visible &&
			$order.visible.length > 0 // but order store says there are items
		) {
			// Apply overlay filter before rebuilding (avoid showing deleted items)
			const overlayFiltered = $order.visible.filter((uid) => {
				const node = nodes[uid];
				if (!node) return true;
				return !deletedItems.isDeleted(node.item.path, $deletedItems);
			});

			// Only rebuild if there are actually non-deleted items to show
			if (overlayFiltered.length > 0) {
				console.warn(
					'[P3-FolderTreePanel] ?? Safety net: rebuilding flatVisibleNodes from $order.visible',
					{
						currentPath,
						visibleCount: $order.visible.length,
						overlayFilteredCount: overlayFiltered.length,
						nodes: Object.keys(nodes).length
					}
				);

				flatVisibleNodes = buildFlatVisibleNodes(overlayFiltered, nodes);
			}
		}
	});

	// ? CRITICAL FIX: Keep gridItems stable, only rebuild when nodes change (NOT selection)
	let gridItems: any[] = $state([]);
	let gridGroups: Array<{ header: string; items: any[] }> = $state([]);
	let lastFlatNodesForGrid = '';
	let lastGridRefreshTokenApplied = -1;

	// Only rebuild when NODES change (navigation/sort) or manual refresh is requested
	$effect(() => {
		const flatKey = flatVisibleNodes.map((n) => n.uid).join(',');
		const refreshToken = gridRefreshToken;

		const flatKeyChanged = flatKey !== lastFlatNodesForGrid;
		const tokenChanged = refreshToken !== lastGridRefreshTokenApplied;

		// ? FIX: Only rebuild when data actually changes (flatKeyChanged=true)
		// Skip rebuild when only token changed (rename operation) - props update automatically
		if (flatKeyChanged) {
			if (Math.random() < 0.05) {
				// console.log('[P3] ?? gridItems rebuild triggered:', { viewMode: $viewState.mode, keyChanged: flatKeyChanged, tokenChanged, nodeCount: flatVisibleNodes.length, refreshToken });
			}
			lastFlatNodesForGrid = flatKey;
			lastGridRefreshTokenApplied = refreshToken;

			// Build ungrouped items WITHOUT selection state (stable objects)
			gridItems = flatVisibleNodes.map((n) => ({
				path: n.item.path,
				name: n.item.name,
				isDirectory: n.item.is_directory || (n.item as any).kind === 'folder',
				size: n.item.size,
				modified: (n.item as any).modified || (n.item as any).mtime || (n.item as any).modifiedAt,
				created: (n.item as any).created || (n.item as any).ctime || (n.item as any).createdAt,
				ext: (n.item as any).ext
			}));

			// Build grouped items (for group mode)
			const tempGroups: Array<{ header: string; items: any[] }> = [];
			let currentGroup: { header: string; items: any[] } | null = null;

			for (const node of flatVisibleNodes) {
				if ((node.item as any).kind === 'group') {
					if (currentGroup) tempGroups.push(currentGroup);
					currentGroup = { header: node.item.name, items: [] };
				} else if (currentGroup) {
					currentGroup.items.push({
						path: node.item.path,
						name: node.item.name,
						selected: $selection.selected.has(node.item.path),
						isDirectory: node.item.is_directory || (node.item as any).kind === 'folder',
						size: node.item.size,
						modified:
							(node.item as any).modified ||
							(node.item as any).mtime ||
							(node.item as any).modifiedAt,
						created:
							(node.item as any).created ||
							(node.item as any).ctime ||
							(node.item as any).createdAt,
						ext: (node.item as any).ext
					});
				}
			}
			if (currentGroup) tempGroups.push(currentGroup);
			gridGroups = tempGroups;
		} else if (tokenChanged) {
			// Token changed but data is same - just update tracker, skip rebuild
			lastGridRefreshTokenApplied = refreshToken;
		}
	});

	// Log view state changes (reduced noise)
	let lastLoggedViewMode = '';
	$effect(() => {
		if (typeof window !== 'undefined') {
			const viewKey = `${$viewState.mode}:${$viewState.size}`;
			if (viewKey !== lastLoggedViewMode) {
				lastLoggedViewMode = viewKey;
				// ?? SEARCH: "restore focus on view mode change" - Restore focus when switching view modes
				// tick() waits for Svelte DOM reconciliation, then rAF ensures layout is painted
				tick().then(() => requestAnimationFrame(() => focusTree()));
			}
		}
	});

	function buildFlatVisibleNodes(
		visibleIds: string[],
		nodesMap: Record<string, TreeNode>
	): Array<TreeNode & { _level: number }> {
		// ? GPT5: Build levels map first (no node mutation)
		const levelByUid = new Map<string, number>();
		visibleIds.forEach((uid) => {
			const node = nodesMap[uid];
			if (node) {
				levelByUid.set(uid, calculateLevel(node, nodesMap));
			}
		});

		// ? Build fresh row DTOs (new objects every time sequence changes)
		// OPTIMIZATION: Attach folder stats to avoid duplicate getCached() calls in TreeRowDets
		const result = visibleIds
			.map((uid) => {
				// Handle synthetic group nodes (__group_0, __group_1, etc.)
				if (uid.startsWith('__group_')) {
					const groupIndex = parseInt(uid.replace('__group_', ''), 10);
					return {
						uid,
						id: uid,
						path: uid,
						name: `Group ${groupIndex}`, // Placeholder - could derive from groupKey + buckets
						kind: 'group',
						item: {
							path: uid,
							name: `Group ${groupIndex}`,
							is_directory: false,
							size: 0,
							kind: 'group'
						} as any,
						expanded: true,
						children: [],
						_level: 1,
						_cachedStats: null
					} as any;
				}

				const node = nodesMap[uid];
				if (!node) {
					console.warn('[P3] ?? Missing node in map:', uid);
					return null;
				}

				// Attach folder stats if directory (prevents repeated cache lookups in TreeRowDets)
				const cachedStats = node.item.is_directory ? getFolderStatsCached(node.item.path) : null;

				// Shallow spread creates NEW object identity ? triggers Svelte reactivity
				return {
					...node,
					_level: levelByUid.get(uid) || 1,
					_cachedStats: cachedStats // Attach stats to avoid duplicate getCached calls
				};
			})
			.filter(Boolean) as Array<TreeNode & { _level: number }>;

		return result;
	}

	// ? OPTIMIZED: Cache path-to-node lookup (O(1) instead of O(n))
	let pathToNodeCache = new Map<string, TreeNode>();
	let pathIdToNodeCache = new Map<string, TreeNode>();
	$effect(() => {
		pathToNodeCache.clear();
		pathIdToNodeCache.clear();
		for (const uid in nodes) {
			const node = nodes[uid];
			if (node?.item?.path) {
				pathToNodeCache.set(node.item.path, node);
				const normalizedId = normalizePathId(node.item.path);
				pathIdToNodeCache.set(normalizedId, node);
			}
		}
	});

	function getNodeFromCache(path: string): TreeNode | undefined {
		const direct = pathToNodeCache.get(path);
		if (direct) return direct;
		const normalizedId = normalizePathId(path);
		return pathIdToNodeCache.get(normalizedId);
	}

	function findNodeByPath(path: string): TreeNode | undefined {
		const cached = getNodeFromCache(path);
		if (cached) return cached;
		return flatVisibleNodes.find((n) => n.item.path === path);
	}

	const clipboardActions = createClipboardActions({
		getSelectedNode: () => selectedNode,
		getSelectionPaths: () => snapshotSelectionPaths(),
		getNodeFromCache,
		findNodeByPath,
		getCurrentPath: () => currentPath,
		refreshChildrenForPath: (path) => cmd.refreshChildrenForPath(path),
		refreshCurrentView: async () => {
			// ?? FIX: Full refresh of current folder view to show pasted items
			//       console.log('[P3] ?? refreshCurrentView called, refreshing:', currentPath);
			await navigateTo(currentPath, currentFolderName, true, 'refreshCurrentView', true);
		},
		navigateTo: async (path, name, force) => {
			await navigateTo(path, name || extractFolderName(path), true, 'clipboard-paste', force);
		},
		addItemsToRoot: (items) => cmd.addItemsToRoot(items),
		removePathsFromRoot: (paths) => cmd.removePathsFromRoot(paths),
		getAllVisiblePaths: () => flatVisibleNodes.map((n) => n.item.path),
		setFocusedId: (id: string) => {
			selection.setAnchor(id);
			// Also focus the DOM container so keyboard events work
			treeContainer?.focus();
		}
	});

	type InlineToolbarAction = 'rename' | 'copy' | 'cut' | 'paste' | 'delete' | 'bookmark';

	const { executeDeleteCommand } = createDeleteActions({
		logger: log,
		appendNotification,
		getSelectionPaths: () => {
			const current = get(selection);
			// ? Fallback: If no checkbox selections, use focusedId (keyboard navigation target)
			if (current?.selected && current.selected.size > 0) {
				return Array.from(current.selected);
			}
			return current?.focusedId ? [current.focusedId] : [];
		},
		clearSelection: () => {
			selection.clear();
		},
		getCurrentPath: () => currentPath,
		getCurrentFolderName: () => currentFolderName,
		refreshCurrentPath: () => navigateTo(currentPath, currentFolderName, true),
		getNodeFromCache,
		getVisibleIds: () => visibleGroupFiltered, // ? Current visible items list
		getFocusedId: () => get(selection)?.focusedId ?? null, // ? Current focused item
		setFocusedId: (id: string | null) => selection.setFocusedId(id ?? '') // ? Restore focus
	});

	const { goUp, handleBreadcrumbNavigate } = createNavigationActions({
		navigateTo,
		extractFolderName,
		getCurrentPath: () => currentPath
	});

	// Helper for ensuring single selection (used by rename service)
	function ensureSingleSelection(path: string) {
		if (!path) return;
		const currentSelection = get(selection);
		const alreadySingle =
			currentSelection.selected.size === 1 && currentSelection.selected.has(path);
		if (alreadySingle) {
			selection.setAnchor(path);
			return;
		}
		selection.set(path, true);
	}

	// Rename service - extracted rename workflow handlers
	// Temporary state for building dialog payloads before showing
	let pendingErrorType: 'duplicate' | 'osRestricted' = 'duplicate';
	let pendingErrorName = '';
	let pendingConflictName = '';
	let pendingConflictIsDir = false;

	const renameService = createRenameService({
		getCurrentPath: () => currentPath,
		getRenameInFlight: () => renameInFlight,
		getConflictPendingNode: () => renameConflictPendingNode,
		getConflictPendingName: () => renameConflictPendingName,
		setRenamePath: (path) => {
			renamePath = path;
		},
		incrementRenameToken: () => {
			renameToken += 1;
		},
		setRenameInFlight: (value) => {
			renameInFlight = value;
		},
		setSelectedNode: (node) => {
			selectedNode = node;
		},
		setContextMenuVisible: (visible) => {
			contextMenuVisible = visible;
		},
		setConflictVisible: (visible) => {
			if (visible) {
				// Open global dialog with accumulated state
				// Use arrow functions for late binding since renameService handlers defined below
				openRenameConflictDialog(
					pendingConflictName,
					pendingConflictIsDir,
					'P3',
					() => renameService.handleRenameConflictCancel(),
					() => renameService.handleRenameConflictReplace()
				);
			}
			// Close is handled by store callbacks
		},
		setConflictName: (name) => {
			pendingConflictName = name;
		},
		setConflictIsDir: (isDir) => {
			pendingConflictIsDir = isDir;
		},
		setConflictPendingNode: (node) => {
			renameConflictPendingNode = node;
		},
		setConflictPendingName: (name) => {
			renameConflictPendingName = name;
		},
		setErrorVisible: (visible) => {
			if (visible) {
				// Open global dialog with accumulated state
				openRenameErrorDialog(
					pendingErrorType,
					pendingErrorName,
					'P3',
					() => { renameToken += 1; } // onRevert callback
				);
			}
			// Close is handled by store
		},
		setErrorType: (type) => {
			pendingErrorType = type;
		},
		setErrorName: (name) => {
			pendingErrorName = name;
		},
		refreshChildrenForPath: (path) => cmd.refreshChildrenForPath(path),
		getNodeFromCache,
		selection,
		ensureSingleSelection,
		focusTree
	});

	// Destructure for easier access
	const {
		beginInlineRename,
		handleRenameRequest,
		handleRenameCancel,
		handleRenameConflictCancel,
		handleRenameConflictReplace,
		handleRenameCommit
	} = renameService;

	function calculateLevel(node: TreeNode, nodesMap: Record<string, TreeNode>): number {
		const state = $tree;
		const rootNode = state.root ? nodesMap[state.root] : null;
		const rootPath = rootNode?.item?.path;
		if (!rootPath) return 1;

		// Count path depth relative to root — O(1), no cache dependency
		const normalizedRoot = rootPath.replace(/\\/g, '/').replace(/\/$/, '');
		const normalizedNode = node.item.path.replace(/\\/g, '/');
		if (!normalizedNode.startsWith(normalizedRoot + '/')) return 1;

		const relative = normalizedNode.slice(normalizedRoot.length + 1);
		return (relative.match(/\//g) || []).length + 1;
	}

	function forceVirtualLayoutRefresh() {
		listRefreshToken += 1;
		gridRefreshToken += 1;
	}

	function captureTreeMetrics(label: string) {
		if (!treeContainer) return;

		const firstRow = treeContainer.querySelector<HTMLElement>('.tree-row');
		const rowHeightActual = firstRow ? firstRow.getBoundingClientRect().height : null;

		if (rowHeightActual && Math.abs(rowHeightActual - virtualRowHeight) >= 1) {
			const nextHeight = Math.max(24, Math.round(rowHeightActual));
			virtualRowHeight = nextHeight;
			if (typeof virtualListRef?.recompute === 'function') {
				virtualListRef.recompute();
			} else {
				forceVirtualLayoutRefresh();
			}
		}
	}

	function snapshotSelectionPaths(): string[] {
		const state = get(selection);
		return Array.from(state.selected);
	}

	function toggleAllVisibleSelection() {
		const paths = flatVisibleNodes.map((n) => n.item.path);
		if (paths.length === 0) return;

		const state = get(selection);
		const allSelected = paths.every((path) => state.selected.has(path));

		suspendThumbLoads(true);
		requestAnimationFrame(() => {
			if (allSelected) {
				selection.clear();
			} else {
				selection.selectAll(paths);
			}
			suspendThumbLoads(false);
		});
	}

	function isEditableTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el || typeof el.closest !== 'function') return false;
		return !!el.closest(
			'input, textarea, [contenteditable=""], [contenteditable="true"], [role="textbox"]'
		);
	}

	function logDeleteFallback(stage: string, details: Record<string, unknown>) {
		console.log('[P3 DeleteFallback]', stage, details);
	}

	// 🔍 SEARCH: "cross panel cleanup normalize" - source panel cleanup must compare paths
	// with normalized slashes/trailing separators so cut-paste removes only moved rows.
	function normalizeCrossPanelCleanupPath(path: string): string {
		return path.replace(/\//g, '\\').replace(/[\\/]+$/, '').toLowerCase();
	}

	onMount(() => {
		// Global Alt+Enter detector for debugging
		const handleAltEnterDebug = (event: KeyboardEvent) => {
			// Alt+Enter debug logging removed for performance
		};

		const handleDeleteKeyFallback = (event: KeyboardEvent) => {
			if (event.key !== 'Delete') return;

			const target = event.target as HTMLElement | null;
			const panelContainsFocus =
				!!panelRoot && !!document.activeElement && panelRoot.contains(document.activeElement);
			const snapshot: DeleteFallbackSnapshot = {
				target,
				shiftKey: event.shiftKey,
				initialDefaultPrevented: event.defaultPrevented,
				panelHasFocus: panelContainsFocus,
				selectionSize: panelSelectedItems.size,
				hasSelection: hasDeleteEligibleSelection
			};

			if (event.repeat) {
				logDeleteFallback('skip-repeat', {
					targetTag: target?.tagName ?? null,
					targetId: target?.id ?? null,
					targetClasses: target?.className ?? null,
					selectionSize: snapshot.selectionSize,
					hasSelection: snapshot.hasSelection,
					panelHasFocus: snapshot.panelHasFocus,
					shiftKey: snapshot.shiftKey
				});
				return;
			}

			pendingDeleteEvent = event;
			pendingDeleteContext = snapshot;
			handledDeleteEvent = null;
			console.log('[P3 DeleteFallback] SYNC: set handledDeleteEvent=null, scheduling setTimeout');

			// Use setTimeout(0) instead of queueMicrotask to run AFTER all sync handlers complete
			setTimeout(() => {
				console.log(
					'[P3 DeleteFallback] TIMEOUT: handledDeleteEvent=',
					handledDeleteEvent,
					'event=',
					event,
					'match=',
					handledDeleteEvent === event
				);
				if (pendingDeleteEvent !== event) {
					return;
				}

				const context = pendingDeleteContext;
				pendingDeleteEvent = null;
				pendingDeleteContext = null;

				const targetEl = context?.target ?? null;
				const details = {
					targetTag: targetEl?.tagName ?? null,
					targetId: targetEl?.id ?? null,
					targetClasses: targetEl?.className ?? null,
					selectionSize: context?.selectionSize ?? 0,
					hasSelection: context?.hasSelection ?? false,
					panelHasFocus: context?.panelHasFocus ?? false,
					shiftKey: context?.shiftKey ?? false,
					defaultPrevented: event.defaultPrevented
				};

				if (handledDeleteEvent === event) {
					logDeleteFallback('handled-by-panel', details);
					handledDeleteEvent = null;
					return;
				}

				if (get(currentPanelFocus) !== 'P3') {
					logDeleteFallback('skip-inactive-panel', {
						...details,
						currentPanelFocus: get(currentPanelFocus)
					});
					handledDeleteEvent = null;
					return;
				}

				// Double-check: if event.defaultPrevented, it was already handled
				if (event.defaultPrevented) {
					logDeleteFallback('skip-defaultPrevented', details);
					handledDeleteEvent = null;
					return;
				}

				if (event.defaultPrevented && context?.initialDefaultPrevented) {
					logDeleteFallback('skip-prevented', details);
					handledDeleteEvent = null;
					return;
				}

				if (isRenamingFlag) {
					logDeleteFallback('skip-renaming', details);
					handledDeleteEvent = null;
					return;
				}

				if (targetEl && isEditableTarget(targetEl)) {
					logDeleteFallback('skip-editable-target', details);
					handledDeleteEvent = null;
					return;
				}

				const isBodyTarget =
					!targetEl ||
					targetEl === document.body ||
					targetEl === document.documentElement ||
					!(targetEl instanceof HTMLElement); // window, null, or non-element targets
				const withinPanel =
					targetEl && targetEl instanceof Node
						? !!panelRoot && panelRoot.contains(targetEl)
						: false;

				if (!withinPanel && !isBodyTarget) {
					logDeleteFallback('skip-unrelated-target', details);
					handledDeleteEvent = null;
					return;
				}

				if (!hasDeleteEligibleSelection || panelSelectedItems.size === 0) {
					logDeleteFallback('skip-empty-selection', details);
					handledDeleteEvent = null;
					return;
				}

				// Skip if event was already handled by panel's keydown handler
				if (event.defaultPrevented) {
					logDeleteFallback('skip-already-handled', details);
					handledDeleteEvent = null;
					return;
				}

				logDeleteFallback('dispatching', details);
				void executeDeleteCommand(null, null, 'keyboard', {
					forceDeleteForever: context?.shiftKey ?? event.shiftKey
				});
				handledDeleteEvent = null;
			});
		};

		// ? Cross-panel handler: Navigate up if our currentPath is inside a deleted folder
		const handleFolderDeleted = (e: Event) => {
			const { folders, source } = (e as CustomEvent<{ folders: string[]; source: string }>).detail;
			// Only respond to events from the OTHER panel
			if (source === 'P3') return; // Ignore our own events
			
			const normalizedCurrent = currentPath.toLowerCase().replace(/[\\/]+$/, '');
			for (const deletedFolder of folders) {
				const normalizedDeleted = deletedFolder.toLowerCase().replace(/[\\/]+$/, '');
				// If currentPath IS the deleted folder or is INSIDE it, navigate up
				if (normalizedCurrent === normalizedDeleted || 
					normalizedCurrent.startsWith(normalizedDeleted + '\\') ||
					normalizedCurrent.startsWith(normalizedDeleted + '/')) {
					console.log('[P3] ?? Current folder deleted by P2, navigating up:', { currentPath, deletedFolder });
					goUp();
					return;
				}
			}
		};

		// Listen for undo/redo refresh events
		const handleRefreshRequired = async (e: Event) => {
			// Skip refresh if currently renaming to avoid closing the input
			if (renamePath) {
				console.log('[P3] ?? Skipping refresh-required during rename');
				return;
			}
			await navigateTo(currentPath, currentFolderName, true);
		};

		// ?? Targeted folder refresh (faster than full refresh)
		const handleRefreshFolders = async (e: Event) => {
			// Skip refresh if currently renaming to avoid closing the input
			if (renamePath) {
				// console.log('[P3] ?? Skipping refresh-folders during rename');
				return;
			}

			const customEvent = e as CustomEvent<{ folders: string[]; source?: string }>;
			const folders: string[] = customEvent.detail?.folders ?? [];
			const source = customEvent.detail?.source;
			const normalizePath = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');

			// ? RULE: Child panel refreshes only when folders are relevant to currentPath
			// P3 only refreshes if folder === currentPath OR folder is inside currentPath
			const normalizedCurrent = currentPath.toLowerCase().replace(/[\\/]+$/, '');
			const hasRelevantFolder = folders.some((f) => {
				const nf = f.toLowerCase().replace(/[\\/]+$/, '');
				// Exact match or folder is inside currentPath
				return nf === normalizedCurrent || nf.startsWith(normalizedCurrent + '\\') || nf.startsWith(normalizedCurrent + '/');
			});
			if (!hasRelevantFolder) {
				// console.log('[P3] Skipping refresh - folders not relevant to currentPath');
				return;
			}

			const isRenamingGlobal = typeof window !== 'undefined' && (window as any).__FILESUP_RENAMING__;
			if (source === 'watcher' && isRenamingGlobal) {
				return;
			}
			if (lastRenameStamp > 0 && Date.now() - lastRenameStamp < 2000 && !source) {
				return;
			}


			// ? Skip watcher refresh right after rename in this folder (item-renamed handles UI)
			if (source === 'watcher' && lastRenameParent) {
				const now = Date.now();
				if (now - lastRenameStamp < 2000) {
					const hasRenameParentMatch = folders.some(
						(f) => normalizePath(f) === lastRenameParent
					);
					if (hasRenameParentMatch) {
						//llog('P3-Refresh', 'SKIPPED - recent rename', 'parent=' + lastRenameParent);
						return;
					}
				}
			}
			if (source === 'watcher' && lastRenameStamp > 0 && Date.now() - lastRenameStamp < 2000) {
				//llog('P3-Refresh', 'SKIPPED - recent rename window', 'parent=' + lastRenameParent);
				return;
			}

			// ? Skip refresh if deleted items overlay is active (Tier 1 optimistic delete)
			// Only skip watcher-triggered refreshes, NOT user-initiated (F5/context menu)
			if ($deletedItems.size > 0 && source === 'watcher') {
				const normalizeForCompare = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
				for (const folder of folders) {
					const normalizedFolder = normalizeForCompare(folder);
					for (const deletedPath of $deletedItems) {
						const parentIdx = Math.max(deletedPath.lastIndexOf('\\'), deletedPath.lastIndexOf('/'));
						const parentPath = parentIdx > 0 ? deletedPath.slice(0, parentIdx) : '';
						if (normalizeForCompare(parentPath) === normalizedFolder) {
							console.log('[P3] ?? SKIPPED refresh - overlay active for:', folder);
							return;
						}
					}
				}
			}
			
			console.log('[P3] ?? handleRefreshFolders:', { folders, currentPath, viewMode: $viewState.mode, source });

			// Normalize paths for comparison (case-insensitive, no trailing slashes)
			const normalizedCurrentPath = normalizePath(currentPath);

			// For GRID view: Only refresh if a changed folder is INSIDE current folder (direct child changed)
			// OR if current folder is INSIDE the changed folder (ancestor structure changed)
			// For LIST/DETS view: Also refresh expanded nodes
			const isGridView = $viewState.mode === 'grid' || $viewState.mode === 'gallery';

			const shouldRefreshCurrent = folders.some((f) => {
				const normalizedFolder = normalizePath(f);

				if (isGridView) {
					// Grid: Refresh if:
					// 1. Current folder is directly in the list (e.g., item deleted from current)
					// 2. Changed folder is a DIRECT child of current (one level deep)
					const isCurrentFolder = normalizedCurrentPath === normalizedFolder;
					const childChanged =
						normalizedFolder.startsWith(normalizedCurrentPath + '\\') ||
						normalizedFolder.startsWith(normalizedCurrentPath + '/');
					// Direct child only (one level deep)
					const isDirectChild =
						childChanged &&
						!normalizedFolder.slice(normalizedCurrentPath.length + 1).includes('\\') &&
						!normalizedFolder.slice(normalizedCurrentPath.length + 1).includes('/');
					return isCurrentFolder || isDirectChild;
				} else {
					// List/Details: Refresh if exact match or current is inside changed folder
					return (
						normalizedCurrentPath === normalizedFolder ||
						normalizedCurrentPath.startsWith(normalizedFolder + '\\')
					);
				}
			});

			console.log('[P3] ?? shouldRefreshCurrent:', shouldRefreshCurrent, { normalizedCurrentPath, isGridView: $viewState.mode === 'grid' || $viewState.mode === 'gallery' });

			if (shouldRefreshCurrent) {
				console.log('[P3] ⚡ Refreshing current folder via event:', currentPath);
				/* LLOG-T:P3DBL:start */
				llog('P3', 'REFRESH-FOLDERS-NAV', currentPath, `T:P3DBL source=${source} reason=${(customEvent.detail as any)?.reason ?? '?'}`);
				/* LLOG-T:P3DBL:end */
				await navigateTo(currentPath, currentFolderName, true, 'refresh-folders-event', true);
				// Force grid items rebuild after navigation completes
				gridRefreshToken += 1;
			} else if (!($viewState.mode === 'grid' || $viewState.mode === 'gallery')) {
				// Only refresh tree nodes in list/details view (grid has no expanded nodes)
				for (const folder of folders) {
					// Check if this folder is currently expanded in the tree
					const node = getNodeFromCache(folder);
					console.log('[P3] ?? Checking expanded node for:', folder, 'expanded:', node?.expanded);
					if (node?.expanded) {
						console.log('[P3] ?? Refreshing expanded tree node for:', folder);
						await cmd.refreshChildrenForPath(folder);
					}
				}
			}

			// Notify that refresh is complete
			window.dispatchEvent(new CustomEvent('filesup:folders-refreshed'));
		};

		// ?? Efficient item rename (update name only, no reload)
		const handleItemRenamed = (e: Event) => {
			const customEvent = e as CustomEvent<{
				oldPath: string;
				newPath: string;
				newName: string;
				isDirectory: boolean;
			}>;
			const { oldPath, newPath, newName } = customEvent.detail;
			const beforeOld = getNodeFromCache(oldPath);
			const beforeNew = getNodeFromCache(newPath);

			// Update tree node name efficiently
			cmd.updateNodeName(oldPath, newPath, newName);
			listRefreshToken += 1;
			gridRefreshToken += 1;

			// Update selection if the renamed item was selected
			if ($selection.selected.has(oldPath)) {
				selection.remove(oldPath);
				selection.set(newPath, true);
			}

			// Update breadcrumb/currentPath if renamed folder IS our root or an ancestor
			const normOld = oldPath.toLowerCase().replace(/[\\/]+$/, '');
			const normCur = currentPath.toLowerCase().replace(/[\\/]+$/, '');
			if (normCur === normOld) {
				currentPath = newPath;
				currentFolderName = newName;
				panelStateActions.setCurrentFolder(panelId, newPath, 'folder');
				p3Actions.navigateTo(newPath); // ?? FIX: Sync p3Store
			} else if (normCur.startsWith(normOld + '\\') || normCur.startsWith(normOld + '/')) {
				const suffix = currentPath.slice(oldPath.replace(/[\\/]+$/, '').length);
				currentPath = newPath.replace(/[\\/]+$/, '') + suffix;
				currentFolderName = extractFolderName(currentPath);
				panelStateActions.setCurrentFolder(panelId, currentPath, 'folder');
				p3Actions.navigateTo(currentPath); // ?? FIX: Sync p3Store
			}

			const parentPath = parentOf(newPath || oldPath);
			lastRenameParent = parentPath ? parentPath.toLowerCase().replace(/[\\/]+$/, '') : '';
			lastRenameStamp = Date.now();
		};

		const handleItemCreated = (e: Event) => {
			const customEvent = e as CustomEvent<{
				path: string;
				name: string;
				kind: 'folder' | 'file';
				parentPath: string;
				source?: string;
				opId?: string;
				startedAtMs?: number;
			}>;
			const { path, name, kind, parentPath, source, opId, startedAtMs } = customEvent.detail;
			if (!path || !parentPath) return;
			const normalizePath = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
			if (normalizePath(currentPath) !== normalizePath(parentPath)) return;

			const lagMs = startedAtMs ? Math.max(0, Date.now() - startedAtMs) : -1;

			const item = {
				id: path,
				path,
				name,
				kind: kind === 'folder' ? 'folder' : 'file',
				is_directory: kind === 'folder',
				size: 0,
				ext: '',
				mime: '',
				mtime: Date.now(),
				ctime: Date.now(),
				modified: new Date().toISOString()
			};

			cmd.addItemsToRoot([item]);
			listRefreshToken += 1;
			gridRefreshToken += 1;
		};

		// ?? Clipboard menu event handlers (from navbar/statusbar floating menu)
		const handleClipboardMenuCopy = async () => {
			// Only handle if P3 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P3') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;
			await clipboardActions.handleCopyPaths(selectedPaths, 'clipboard-menu');
		};

		const handleClipboardMenuCut = async () => {
			// Only handle if P3 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P3') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;
			await clipboardActions.handleCutPaths(selectedPaths, 'clipboard-menu');
		};

		const handleClipboardMenuPaste = async () => {
			// Only handle if P3 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P3') return;
			if (!currentPath) return;
			await clipboardActions.handlePasteAction(null, null, 'clipboard-menu');
		};

		const handleClipboardMenuDelete = async (e: Event) => {
			// Only handle if P3 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P3') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;

			const customEvent = e as CustomEvent<{ shiftKey?: boolean }>;
			const shiftKey = customEvent.detail?.shiftKey ?? false;

			// Execute delete directly with shiftKey option
			await executeDeleteCommand(null, null, 'inline-toolbar', {
				forceDeleteForever: shiftKey
			});
		};

		// Rename event handler (from clipboard menu)
		const handleClipboardMenuRename = () => {
			// Only handle if P3 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P3') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;

			// If multiple selected, rename the last one
			const pathToRename = selectedPaths[selectedPaths.length - 1];

			// Set renamePath to trigger rename mode
			renamePath = pathToRename;
		};

		// 🔍 SEARCH: "P3 clipboard focus restore" | "filesup:clipboard-focus-restore"
		// CRITICAL for next agent:
		// 1) Clipboard clear/remove UI lives outside P3's tree and leaves focus on floating buttons unless we restore it.
		// 2) P3 keyboard shortcuts depend on focusTree()/panelRoot focus returning after those UI actions.
		// 3) Keep activePanel in sync before focusing so shortcut routing and blue-border state match.
		const restoreClipboardPanelFocus = () => {
			if (activePanel.get().currentPanelFocus !== 'P3') return;
			activePanel.setFocus('P3');
			requestAnimationFrame(() => focusTree());
		};

		const handleClipboardClear = () => {
			clipboard.clearClipboardLocal();
			restoreClipboardPanelFocus();
		};

		const handleClipboardFocusRestore = () => {
			restoreClipboardPanelFocus();
		};

		// Navigation event handler (from bookmarks bar)
		const handleNavigateToFolder = (e: Event) => {
			const { path, name } = (e as CustomEvent<{ path: string; name: string }>).detail;
			if (!path) return;
			navigateTo(path, name || path.split(/[\\/]/).pop() || path, false, 'bookmark-click');
		};

		// Collapse all tree nodes
		const handleCollapseAll = (e: Event) => {
			const targetPanel = (e as CustomEvent<{ panelId?: string }>).detail?.panelId;
			if (targetPanel && targetPanel !== panelId) return;
			cmd.collapseAll();
		};

		// Smart expand - expand small folders fully, big folders 1-3 levels
		const handleSmartExpand = async (e: Event) => {
			const { path, panelId: targetPanel } = (e as CustomEvent<{ path: string; panelId?: string }>).detail;
			if (!path) return;
			if (targetPanel && targetPanel !== panelId) return; // ignore events meant for other panels
			await smartExpandFolder(path);
		};

		window.addEventListener('keydown', handleAltEnterDebug, true);
		window.addEventListener('keydown', handleDeleteKeyFallback, true);
		window.addEventListener('keydown', handleGlobalPaste, true);
		window.addEventListener('keydown', handleGlobalKeyboard, true);
		window.addEventListener('filesup:refresh-required', handleRefreshRequired);
		window.addEventListener('filesup:refresh-folders', handleRefreshFolders);
		window.addEventListener('filesup:folder-deleted', handleFolderDeleted);
		window.addEventListener('filesup:item-renamed', handleItemRenamed);
		window.addEventListener('filesup:item-created', handleItemCreated);
		window.addEventListener('filesup:clipboard-copy', handleClipboardMenuCopy);
		window.addEventListener('filesup:clipboard-cut', handleClipboardMenuCut);
		window.addEventListener('filesup:clipboard-paste', handleClipboardMenuPaste);
		window.addEventListener('filesup:clipboard-delete', handleClipboardMenuDelete);
		window.addEventListener('filesup:clipboard-rename', handleClipboardMenuRename);
		window.addEventListener('filesup:clipboard-clear', handleClipboardClear);
		window.addEventListener('filesup:clipboard-focus-restore', handleClipboardFocusRestore);
		window.addEventListener('filesup:navigate-to-folder', handleNavigateToFolder);
		// Smart expand selected � expand only selected folders
		const handleSmartExpandSelected = async (e: Event) => {
			const selectedPaths = Array.from(get(selection).selected);
			const folderPaths = selectedPaths.filter((p) => {
				const treeState = tree.get();
				const node = Object.values(treeState.nodes).find((n) => n.item?.path === p);
				return node?.item?.is_directory;
			});
			if (!folderPaths.length) {
				toast.info('No folders selected');
				return;
			}
			for (const fp of folderPaths) {
				await smartExpandFolder(fp);
			}
		};

		window.addEventListener('filesup:collapse-all', handleCollapseAll);
		window.addEventListener('filesup:smart-expand', handleSmartExpand);
		window.addEventListener('filesup:smart-expand-selected', handleSmartExpandSelected);

		// Handle cross-panel move cleanup (Cut in P2 ? Paste in P3)
		const handleCrossPanelMoveCleanup = (e: Event) => {
			const { sourceFolders, movedPaths, fromPanel } = (e as CustomEvent<{ sourceFolders: string[]; movedPaths: string[]; fromPanel: string }>).detail;
			/* LLOG-T:P3DBL:start */
			llog('P3', 'CROSS-CLEANUP', currentPath, `T:P3DBL fromPanel=${fromPanel} shouldRemove=${sourceFolders.some(sf => normalizeCrossPanelCleanupPath(sf) === normalizeCrossPanelCleanupPath(currentPath))}`);
			/* LLOG-T:P3DBL:end */
			if (fromPanel === 'P3') return; // Event came from P3, ignore in P3
			
			const normalizedCurrent = normalizeCrossPanelCleanupPath(currentPath);
			const shouldRemove = sourceFolders.some(
				(sf) => normalizeCrossPanelCleanupPath(sf) === normalizedCurrent
			);
			
			
			if (shouldRemove) {
				cmd.removePathsFromRoot(movedPaths);
				listRefreshToken += 1;
				gridRefreshToken += 1;
			}
		};
		window.addEventListener('filesup:cross-panel-move-cleanup', handleCrossPanelMoveCleanup);

		return () => {
			window.removeEventListener('keydown', handleAltEnterDebug, true);
			window.removeEventListener('keydown', handleDeleteKeyFallback, true);
			window.removeEventListener('keydown', handleGlobalPaste, true);
			window.removeEventListener('keydown', handleGlobalKeyboard, true);
			window.removeEventListener('filesup:refresh-required', handleRefreshRequired);
			window.removeEventListener('filesup:refresh-folders', handleRefreshFolders);
			window.removeEventListener('filesup:folder-deleted', handleFolderDeleted);
			window.removeEventListener('filesup:item-renamed', handleItemRenamed);
			window.removeEventListener('filesup:item-created', handleItemCreated);
			window.removeEventListener('filesup:clipboard-copy', handleClipboardMenuCopy);
			window.removeEventListener('filesup:clipboard-cut', handleClipboardMenuCut);
			window.removeEventListener('filesup:clipboard-paste', handleClipboardMenuPaste);
			window.removeEventListener('filesup:clipboard-delete', handleClipboardMenuDelete);
			window.removeEventListener('filesup:clipboard-rename', handleClipboardMenuRename);
			window.removeEventListener('filesup:clipboard-clear', handleClipboardClear);
			window.removeEventListener('filesup:clipboard-focus-restore', handleClipboardFocusRestore);
			window.removeEventListener('filesup:navigate-to-folder', handleNavigateToFolder);
			window.removeEventListener('filesup:collapse-all', handleCollapseAll);
			window.removeEventListener('filesup:smart-expand', handleSmartExpand);
			window.removeEventListener('filesup:smart-expand-selected', handleSmartExpandSelected);
			window.removeEventListener('filesup:cross-panel-move-cleanup', handleCrossPanelMoveCleanup);
		};
	});

	const onClipboardShortcut = createClipboardShortcutHandler({
		getContext: () => ({
			selectedPaths: snapshotSelectionPaths(),
			currentPath
		}),
		isDisabled: (event) => isRenamingFlag || isEditableTarget(event.target),
		onCopy: async ({ selectedPaths }, signal) => {
			if (signal.aborted) return;
			await clipboardActions.handleCopyPaths(selectedPaths, 'keyboard');
		},
		onCut: async ({ selectedPaths }, signal) => {
			if (signal.aborted) return;
			await clipboardActions.handleCutPaths(selectedPaths, 'keyboard');
		},
		onPaste: async (_ctx, signal) => {
			if (signal.aborted) return;
			await clipboardActions.handlePasteAction(null, null, 'keyboard');
		}
	});

	// Global Ctrl+V handler - works even when panel doesn't have focus
	// This fixes the issue where Ctrl+V doesn't work after navigating to a folder without clicking
	function handleGlobalPaste(event: KeyboardEvent) {
		// Only handle Ctrl+V
		const ctrlPressed = event.ctrlKey || event.metaKey;
		if (!ctrlPressed || event.key.toLowerCase() !== 'v') return;

		// Only handle when P3 is the active panel
		if (get(currentPanelFocus) !== 'P3') return;

		// Skip if typing in an input field
		if (isEditableTarget(event.target)) return;

		// Skip if renaming
		if (isRenamingFlag) return;

		// Skip if no current path (no folder open)
		if (!currentPath) return;

		event.preventDefault();
		event.stopPropagation();
		clipboardActions.handlePasteAction(null, null, 'keyboard');
	}

	// ?? SEARCH: "global keyboard P3" - handles Ctrl+A and ESC when DOM focus is outside panel but P3 is visually active
	function handleGlobalKeyboard(event: KeyboardEvent) {
		// Skip if typing in an input field
		if (isEditableTarget(event.target)) return;

		// Skip if renaming
		if (isRenamingFlag) return;

		// Check visual panel focus from store - only handle if P3 is active
		const visualFocus = get(currentPanelFocus);
		if (visualFocus !== 'P3') return;

		// Handle Ctrl+A
		const ctrlPressed = event.ctrlKey || event.metaKey;
		if (ctrlPressed && event.key.toLowerCase() === 'a') {
			console.log('[P3] ?? Global Ctrl+A captured (visual focus: P3)');
			event.preventDefault();
			event.stopPropagation();

			// Ensure focus and visual state on P3
			if (panelRoot && !panelRoot.contains(document.activeElement)) {
				panelRoot.focus({ preventScroll: true });
			}
			activePanel.setFocus('P3');

			toggleAllVisibleSelection();
			return;
		}

		// Handle ESC to deselect all
		if (event.key === 'Escape') {
			const currentSelection = get(selection);
			if (currentSelection.selected.size > 0) {
				// console.log('[P3] ?? Global ESC captured ? deselect all (visual focus: P3)');
				event.preventDefault();
				selection.clear();
			}
			return;
		}
	}

	function handlePanelKeyDown(event: KeyboardEvent) {
		// console.log('[P3] ?? handlePanelKeyDown:', event.key, { ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey });

		if (!panelRoot) {
			// console.log('[P3] ?? No panelRoot, ignoring key');
			return;
		}
		if (get(currentPanelFocus) !== 'P3') {
			return;
		}
		const targetNode = event.target as Node | null;
		if (targetNode && !panelRoot.contains(targetNode)) {
			// console.log('[P3] ?? Event target not in panel, ignoring');
			return;
		}

		// Ctrl+Shift+R: Hard refresh (clear localStorage + reload)
		if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'R') {
			event.preventDefault();
			hardRefresh();
			return;
		}

		// Early check for Alt+Enter (BEFORE clipboard shortcuts which might preventDefault)
		if (
			event.altKey &&
			event.key === 'Enter' &&
			!isRenamingFlag &&
			!isEditableTarget(event.target)
		) {
			event.preventDefault();
			showPropertiesDialog(null);
			return;
		}

		onClipboardShortcut(event);
		if (event.defaultPrevented) return;
		if (isRenamingFlag || isEditableTarget(event.target)) return;

		const ctrlOrMeta = event.ctrlKey || event.metaKey;

		// Ctrl+Z: Undo
		if (ctrlOrMeta && event.key === 'z') {
			event.preventDefault();
			import('$lib/P3/services/history.service').then(async ({ undoLatest, historyState }) => {
				const state = get(historyState);
				if (state.canUndo) {
					await undoLatest();
				} else {
				}
			});
			return;
		}

		// Ctrl+Y: Redo
		if (ctrlOrMeta && event.key === 'y') {
			event.preventDefault();
			import('$lib/P3/services/history.service').then(async ({ redoLatest, historyState }) => {
				const state = get(historyState);
				if (state.canRedo) {
					await redoLatest();
				} else {
				}
			});
			return;
		}

		if (ctrlOrMeta && (event.key === 'a' || event.key === 'A')) {
			event.preventDefault();
			toggleAllVisibleSelection();
			return;
		}

		if (event.key === 'Delete') {
			handledDeleteEvent = event;
			event.preventDefault();
			if (event.repeat) return;
			void executeDeleteCommand(null, null, 'keyboard', {
				forceDeleteForever: event.shiftKey
			}).then(() => {
				// Restore focus after delete to ensure Ctrl+Z works
				requestAnimationFrame(() => focusTree());
			});
			return;
		}

		// ========================================================================
		// ?? Navigation Shortcuts (Windows Explorer-style)
		// ========================================================================

		// Alt+Up: Go to parent folder
		if (event.altKey && event.key === 'ArrowUp') {
			event.preventDefault();
			goUp();
			return;
		}

		// Alt+Left or Backspace: Go back in history
		if ((event.altKey && event.key === 'ArrowLeft') || event.key === 'Backspace') {
			event.preventDefault();
			goBack();
			return;
		}

		// Alt+Right: Go forward in history
		if (event.altKey && event.key === 'ArrowRight') {
			event.preventDefault();
			goForward();
			return;
		}

		// Alt+D: Focus address bar
		if (event.altKey && (event.key === 'd' || event.key === 'D')) {
			event.preventDefault();
			window.dispatchEvent(
				new CustomEvent('filesup:focus-addressbar', { detail: { panel: 'P3' } })
			);
			return;
		}

		// Ctrl+T: Open new tab with current path
		if (ctrlOrMeta && (event.key === 't' || event.key === 'T')) {
			event.preventDefault();
			window.dispatchEvent(new CustomEvent('filesup:new-tab'));
			return;
		}

		// In grid view, let ThumbGrid handle arrow key navigation
		if ($viewState.mode === 'grid' || $viewState.mode === 'gallery') {
			const isArrowKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key);
			if (isArrowKey) {
				console.log('[P3] ?? Grid view - letting ThumbGrid handle arrow key:', event.key);
				// Don't call treeKeyHandler, let event bubble to ThumbGrid
				return;
			}
		}

		// console.log('[P3] ?? Calling treeKeyHandler with key:', event.key);
		treeKeyHandler(event);
		// console.log('[P3] ? treeKeyHandler completed');
	}

	function focusTree(event?: MouseEvent) {
		if (event && event.button !== 0) return;
		panelRoot?.focus({ preventScroll: true });
	}

	// 🔍 SEARCH: "p3 pdf preferred viewer" - default tree/keyboard/grid open routes PDFs to viewer v2 while explicit menu actions can still open legacy v1.
	// CRITICAL for next agent: keep generic openPreview() as the legacy viewer path; only implicit open flows should route PDFs through openPdfV2().
	function openFileInPreferredViewer(path: string) {
		const fileKind = kindOf(path);
		if (fileKind === 'unknown') return;
		if (fileKind === 'pdf') {
			p3Actions.openPdfV2(path);
			return;
		}
		p3Actions.openPreview(path, 'P3');
	}

	// Keyboard navigation
	// ?? SEARCH: "keyboard navigation onOpen" - P3 Enter key handler for folders and files
	const baseTreeNavOptions = makeTreeNavOptionsN({
		selection,
		getRoots: () => flatVisibleNodes,
		onOpen: (normalizedId: string) => {
			// normalizedId is lowercase with forward slashes, need to find by comparison
			const node = flatVisibleNodes.find((n) => {
				const normalized = n.item.path.toLowerCase().replace(/\\/g, '/');
				return normalized === normalizedId;
			});

			if (!node) {
				console.log('[P3] ?? Enter key: node not found for normalized ID:', normalizedId);
				return;
			}

			if (node.item.is_directory) {
				// Folder: Navigate/expand
				console.log('[P3] ?? Enter on folder, navigating:', node.item.path);
				navigateTo(node.item.path, node.item.name);
			} else {
				// File: Open preview in P3 (refresh preview)
				console.log('[P3] ?? Enter on file, opening preview in P3:', node.item.path);
				openFileInPreferredViewer(node.item.path);
			}
		},
		isRenaming: () => isRenamingFlag,
		pageSize: () => {
			if (!panelRoot || !virtualRowHeight) return 10;
			return Math.max(1, Math.floor(panelRoot.clientHeight / virtualRowHeight) - 1);
		}
	});

	// Override getVisibleIds to return normalized flat list instead of tree traversal
	const treeNavOptions = {
		...baseTreeNavOptions,
		getVisibleIds: () => {
			// Return normalized IDs directly from flat list
			const ids = flatVisibleNodes.map((n) => normalizePathId(n.item.path));
			// console.log('[P3] ?? getVisibleIds:', ids);
			return ids;
		}
	};
	const treeKeyHandler = createTreeKeyHandler(treeNavOptions);

	// Selection state tracking (sync with selection store)
	let lastTreeNodesLength = 0;
	let lastSelectionString = '';
	let lastStatusBarPath = '';
	let reactiveUpdateLock = false;

	// ?? SEARCH: "keyboard scroll into view" - Auto-scroll to selected item on keyboard navigation
	let lastFocusedPath: string | undefined = undefined;
	$effect(() => {
		if (
			$selection.focusedId &&
			$selection.focusedId !== lastFocusedPath &&
			typeof window !== 'undefined'
		) {
			// Skip scroll during paste operations to prevent jump to bottom
			if (getCurrentOperation() === 'paste') {
				lastFocusedPath = $selection.focusedId;
			} else {
				const normalizedFocused = $selection.focusedId?.toLowerCase().replace(/\\/g, '/');

				if (normalizedFocused) {
					const index = flatVisibleNodes.findIndex(
						(n) => n.item.path.toLowerCase().replace(/\\/g, '/') === normalizedFocused
					);

					if (index >= 0) {
						lastFocusedPath = $selection.focusedId;

						// Use VirtualList API for scrolling with better offset
						requestAnimationFrame(() => {
							if (virtualListRef && typeof virtualListRef.scrollToIndex === 'function') {
								// 'auto' keeps item in view, better than 'nearest' for rapid key holds
								virtualListRef.scrollToIndex(index, 'auto');
							}
						});
					}
				}
			}
		}
	});

	$effect(() => {
		if (reactiveUpdateLock) return;

		const currentSelectionString = JSON.stringify([...$selection.selected].sort());
		const hasChanges =
			lastTreeNodesLength !== flatVisibleNodes.length ||
			lastSelectionString !== currentSelectionString ||
			lastStatusBarPath !== currentPath;

		if (hasChanges) {
			lastTreeNodesLength = flatVisibleNodes.length;
			lastSelectionString = currentSelectionString;
			lastStatusBarPath = currentPath;
			panelSelectedItems = new Set($selection.selected);
			// logDeleteFallback('selection-updated', {
			//   selectionSize: panelSelectedItems.size,
			//   previousHasSelection: hasDeleteEligibleSelection,
			// });
			hasDeleteEligibleSelection = panelSelectedItems.size > 0;

			// Update global selection coordinator
			globalSelection.updateCount('P3', panelSelectedItems.size);

			// Update global selection count for navbar clipboard menu
			activePanelSelectionCount.set(panelSelectedItems.size);

			// ?? Update status bar with selection details (file/folder breakdown)
			updateStatusBarSelection(panelSelectedItems);
		}
	});

	/**
	 * Compute selection details and update status bar
	 * Shows: "Selected N files M folders (X files Y folders)" for folder contents
	 */
	function updateStatusBarSelection(selectedPaths: Set<string>) {
		if (selectedPaths.size === 0) {
			statusBarActions.setSelection(0, flatVisibleNodes.length, 0);
			return;
		}

		let fileCount = 0;
		let folderCount = 0;
		let childFileCount = 0;
		let childFolderCount = 0;
		let totalSize = 0;

		for (const path of selectedPaths) {
			const node = getNodeFromCache(path);
			const isDir = node?.item?.is_directory ?? false;

			if (isDir) {
				folderCount++;
				// Get cached folder stats for child counts and size
				const stats = getFolderStatsCached(path)?.stats;
				if (stats) {
					childFileCount += stats.file_count ?? 0;
					childFolderCount += stats.folder_count ?? 0;
					totalSize += stats.size_bytes ?? 0;
				}
			} else {
				fileCount++;
				// Add file size
				totalSize += node?.item?.size ?? 0;
			}
		}

		const details: SelectionDetails = {
			fileCount,
			folderCount,
			childFileCount,
			childFolderCount,
			totalSize
		};

		statusBarActions.setSelection(selectedPaths.size, flatVisibleNodes.length, totalSize, details);
	}

	//  MOUNT GUARD: Prevent reactive navigation before registry initialized
	let isMounted = false;

	// Initialize
	onMount(async () => {
		cmd.initRegistry(panelId);
		isMounted = true; // ? Enable reactive navigation

		// Components already statically imported and assigned as defaults
		// (TreeRowCmp, TreeRowDetsCmp, TableHeadersCmp, DetailsViewCmp, VirtualListHostCmp)
		// ?? PERF FIX: Removed redundant lazy import() that re-loaded already-static modules (~3.4s wasted)

		// Initialize path if provided
		if (folderPath) {
			await navigateTo(folderPath, folderName || extractFolderName(folderPath));
		}

	});

	onDestroy(() => {
		cmd.clear();
		scheduler.cancelAll();
	});

	// Hard refresh: Clear all stored state and reload
	function hardRefresh() {
		window.location.reload();
	}

	// Smart Expand - expand small folders fully, big folders 1-3 levels
	/**
	 * Smart Expand - expands tree intelligently with constraints:
	 * - Max 5 screens worth of visible rows (~5 × viewport height / row height)
	 * - Skips files-only folders (folders with 0 subfolders)
	 * - Skips file-heavy folders (>10 files AND has subfolders)
	 */
	async function smartExpandFolder(path: string) {
		// Compare mode: expand using shared compare expansion state
		if (compareModeCtrl.compareModeActive) {
			const normalizedRoot = (compareStore.rightPath || '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
			const normalizedPath = path.replace(/\\/g, '/').toLowerCase();
			if (normalizedPath.startsWith(normalizedRoot + '/')) {
				const relKey = normalizedPath.slice(normalizedRoot.length + 1);
				compareModeCtrl.smartExpandCompare(relKey);
			}
			return;
		}

		const treeState = tree.get();
		const targetNode = Object.values(treeState.nodes).find((n) => n.item?.path === path);

		if (!targetNode) {
			statusBarActions.setMessage('Folder not found in the tree. It may not be loaded yet or removed.', 'warning', 5000);
			return;
		}

		// Get folder stats to determine size
		const cached = await getFolderStatsCached(path);
		const itemCount = (cached?.stats?.file_count ?? 0) + (cached?.stats?.folder_count ?? 0);

		// 5-screen cap: ~28 rows per screen � 5 = 140 visible rows max
		const ROW_HEIGHT_PX = 28;
		const SCREEN_COUNT = 5;
		const maxVisibleRows = Math.floor((window.innerHeight / ROW_HEIGHT_PX) * SCREEN_COUNT);
		let expandedRowCount = 0;

		// Thresholds for smart expand depth
		const SMALL_FOLDER_THRESHOLD = 50;
		const MEDIUM_FOLDER_THRESHOLD = 200;
		const LARGE_FOLDER_THRESHOLD = 500;

		let maxDepth: number;
		if (itemCount <= SMALL_FOLDER_THRESHOLD) {
			maxDepth = 10;
		} else if (itemCount <= MEDIUM_FOLDER_THRESHOLD) {
			maxDepth = 3;
		} else if (itemCount <= LARGE_FOLDER_THRESHOLD) {
			maxDepth = 2;
		} else {
			maxDepth = 1;
		}

		// Recursive expand with skip rules and row budget
		async function expandToDepth(nodeId: string, currentDepth: number): Promise<boolean> {
			if (currentDepth > maxDepth) return false;
			if (expandedRowCount >= maxVisibleRows) return false;

			const currentState = tree.get();
			const node = currentState.nodes[nodeId];
			if (!node || !node.item.is_directory) return false;

			// Load children first to check content
			await cmd.refreshChildrenForPath(node.item.path);
			const updatedState = tree.get();
			const updatedNode = updatedState.nodes[nodeId];
			if (!updatedNode?.children?.length) return false;

			// Analyze children: count files vs subfolders
			const children = updatedNode.children;
			let childFileCount = 0;
			let childFolderCount = 0;
			for (const child of children) {
				const childId = typeof child === 'string' ? child : (child as TreeNode).uid;
				const childNode = updatedState.nodes[childId];
				if (childNode?.item?.is_directory) childFolderCount++;
				else childFileCount++;
			}

			// Skip rule: files-only folder (no subfolders) � don't expand deeper
			if (childFolderCount === 0 && currentDepth > 1) return false;

			// Skip rule: file-heavy folder (>10 files AND has subfolders)
			if (childFileCount > 10 && childFolderCount > 0 && currentDepth > 1) return false;

			// Expand this node and count its children as visible rows
			cmd.expand(nodeId);
			expandedRowCount += children.length;

			// Recurse into child folders
			for (const child of children) {
				if (expandedRowCount >= maxVisibleRows) break;
				const childId = typeof child === 'string' ? child : (child as TreeNode).uid;
				const childNode = updatedState.nodes[childId];
				if (childNode?.item?.is_directory) {
					await expandToDepth(childId, currentDepth + 1);
				}
			}
			return true;
		}

		await expandToDepth(targetNode.uid, 1);
		statusBarActions.setMessage(`Expanded about ${expandedRowCount} rows`, 'info', 3000);;
	}

	// Navigation
	let lastNavPath: string | null = null;
	let lastNavSource: string | null = null;
	let isNavigating = false; // ?? FIX: Block reactive sort during navigation

	async function navigateTo(
		path: string,
		name: string,
		skipHistory: boolean = false,
		source: string = 'unknown',
		forceRefresh: boolean = false
	) {
		// De-duplicate guard: prevent double navigation to same path (unless forceRefresh)
		if (path === lastNavPath && !forceRefresh) {
			log.debug(SCOPE, 'navigate.skip-dup', 'Duplicate navigation prevented', {
				path,
				source,
				lastNavSource
			});
			return;
		}

		lastNavPath = path;
		lastNavSource = source;
		// Keep lastSyncedFolderPath in sync so the $effect doesn't re-trigger
		// when onpathChanged round-trips through the parent and updates folderPath prop
		lastSyncedFolderPath = path;

		const t0 = performance.now();
		const myEpoch = ++navEpoch;
		const myRequestId = ++requestId;

		log.debug(SCOPE, 'navigate', 'navigateTo called', { path, name, myEpoch, skipHistory, source });

		// Clear selection when navigating to different folder
		// Rule: No hidden selected items - only visible items can be selected
		if (path !== currentPath) {
			selection.clear();
			deletedItems.clear(); // Clear stale deleted items overlay on folder change
			//       console.log('[P3] ?? Selection cleared on navigation to new folder');
		}

		renamePath = null;
		renameInFlight = false;

		if (!path) {
			//       console.log('[P3] ? navigateTo aborted: empty path');
			log.warn(SCOPE, 'navigate.error', 'navigateTo called with empty path');
			return;
		}

		// Save current view state
		if (currentPath && currentPath !== path) {
			const currentViewState = get(viewState);
			const currentSortGroup = get(sortGroupStore);
			folderViewStore.setPreferences(currentPath, {
				viewMode: currentViewState.mode,
				iconSize: currentViewState.size,
				sortGroupMode: currentSortGroup.mode,
				sortKey: currentSortGroup.sortKey,
				groupKey: currentSortGroup.groupKey,
				direction: currentSortGroup.direction
			});

			// Clear grouping filters when navigating to a different folder
			clearAllFilters();
			filterIsOnlyFiles = false; // Also reset isOnlyFiles state
		}

		currentPath = path;
		currentFolderName = name;
		loading = true;
		error = '';

		// ?? CRITICAL: Update session state immediately when navigation starts (before async load)
		log.debug(SCOPE, 'navigate.start', 'Navigation starting for P3', { path, name, panelId });
		panelStateActions.setCurrentFolder(panelId, path, 'folder');
		// ?? FIX: Also update p3Store so p3CurrentPath derived store stays in sync
		p3Actions.navigateTo(path);
		log.debug(
			SCOPE,
			'navigate.session-early',
			'Session updated immediately with new current folder',
			{ path, panelId }
		);

		// Reset sort tracking when navigating to prevent sort loop
		lastMode = '';
		lastSortKey = '';
		lastSortDirection = '';
		lastGroupKey = '';

		// ?? SEARCH: "abort P3 thumbnails on navigation" - Clear queue and suspend loads
		// ? PERF: Suspend first (instant, blocks new requests), then clear async.
		// clearThumbnailQueue() was taking ~159ms synchronously � defer it so the
		// IPC call can start sooner. Queued loads can't proceed while suspended.
		suspendThumbLoads(true);
		queueMicrotask(() => clearThumbnailQueue());
		isNavigating = true; // ?? FIX: Block reactive sort during navigation
		virtMountLogged = false; // Reset per navigation for accurate timing

		try {
			await scheduler.latest('navigate', async (signal: AbortSignal) => {
				if (signal.aborted || myRequestId !== requestId) return;

				// ? PERF: Fire quietUI synchronously � don't await rAF (~173ms saved).
				// Navigation already manages thumbnails via suspendThumbLoads.
				quietUI.start();
				await cmd.initRoot(path);

				// ? Flush Svelte reactives so $order ? visible ? visibleGroupFiltered propagates
				await tick();

				// ? FIX 5: Dynamic cache sizing - adjust cache limit based on folder size
				const itemCount = $tree.nodes ? Object.keys($tree.nodes).length : 0;
				if (itemCount > 0) {
					const { setCacheLimit } = await import('$lib/folderTree/thumbnail/thumbnail.types');
					setCacheLimit(Math.max(400, itemCount + 50));
				}

				// ? PERF: Don't await quietUI.end() � rAF wait is unnecessary
				// during navigation since we control thumb/sort guards explicitly.
				quietUI.end();

				if (myRequestId === requestId) {
					const t1 = performance.now();

					// Only push to history if this is a NEW navigation (not back/forward)
					if (!skipHistory) {
						navHistory.push(panelId, path);
					}
					loading = false;

					// Apply current sort after navigation
					const currentSortSettings = get(sortGroupStore);
					lastMode = currentSortSettings.mode;
					lastSortKey = currentSortSettings.sortKey;
					lastSortDirection = currentSortSettings.direction;
					lastGroupKey = currentSortSettings.groupKey || 'none';

					const t2 = performance.now();
					// ? PERF: Skip redundant sort when backend already returned items in correct order
					// Rust backend returns items pre-sorted: folders-first + natural name order (natord::compare_ignore_case)
					const isDefaultSort = currentSortSettings.sortKey === 'name' 
						&& currentSortSettings.direction === 'asc' 
						&& currentSortSettings.mode === 'sort';
					if (isDefaultSort) {
						//llog('P3-Sort', 'NAV_SORT_SKIP', `key=${currentSortSettings.sortKey} (backend pre-sorted)`);
					} else {
						handleSortChange(currentSortSettings);
					}
					const t3 = performance.now();
					isNavigating = false; // ?? FIX: Re-enable reactive sort after nav complete

					// ? Performance monitoring: Single consolidated log per navigation
					const totalTime = t3 - t0;
					const loadTime = t1 - t0;
					const sortTime = t3 - t2;
					const icon = totalTime > 500 ? '??' : totalTime > 200 ? '??' : '?';

					log.info(SCOPE, 'navigation.complete', `${icon} Folder loaded`, {
						name,
						totalMs: Math.round(totalTime),
						loadMs: Math.round(loadTime),
						sortMs: Math.round(sortTime),
						itemCount
					});

					// ?? PERF FIX: Resume thumbnails immediately after nav complete
					suspendThumbLoads(false);
				}
			});
		} catch (err: any) {
			// ? Resume thumbnail loads on error too
			suspendThumbLoads(false);
			isNavigating = false; // ?? FIX: Re-enable reactive sort on error too

			if (myRequestId === requestId) {
				const errorMessage = err.message?.toLowerCase() || err.toString().toLowerCase();

				if (errorMessage.includes('access is denied') || errorMessage.includes('os error 5')) {
					showAccessDeniedPopup(path, name);
				} else {
					error = err.message || 'Failed to load folder';
					notifications = [...notifications, { type: 'error', message: error }];
				}
				loading = false;
			}
		}
	}

	function showAccessDeniedPopup(path: string, name: string) {
		accessDeniedPath = path;
		accessDeniedMessage = `Access denied to "${path}". This folder requires administrator privileges.`;
		showAccessDeniedModal = true;
	}

	function closeAccessDeniedModal() {
		showAccessDeniedModal = false;
		accessDeniedMessage = '';
		accessDeniedPath = '';
	}

	// Event handlers
	function onToggle(detail: any) {
		const { node } = detail;

		// Compare mode: use shared expansion state
		if (compareModeCtrl.compareModeActive && node?._compareKey) {
			compareModeCtrl.toggleCompareExpand(node._compareKey);
			return;
		}

		if (node?.uid) {
			scheduler.latest('expand', async (signal: AbortSignal) => {
				if (signal.aborted) return;
				await cmd.toggleExpand(node.uid);

				// ?? CRITICAL: Save expanded nodes to session after toggle completes
				await tick(); // Ensure DOM update completed
				const expandedPaths: string[] = [];
				for (const uid of expanded) {
					const expandedNode = nodes[uid];
					if (expandedNode?.item?.path) {
						expandedPaths.push(expandedNode.item.path);
					}
				}
				if (expandedPaths.length > 0) {
					sessionActions.setExpandedNodes('P3', expandedPaths);
					log.debug(SCOPE, 'save.expanded', 'P3 expanded nodes saved to session', {
						count: expandedPaths.length,
						paths: expandedPaths
					});
				}
			});
		}
	}

	// Windows Explorer-style selection behavior
	function onSelectNode(detail: any) {
		const { node, event: mouseEvent, clickedName } = detail;
		if (!node?.item?.path) return;

		const path = node.item.path;
		if (renamePath && renamePath !== path) {
			renamePath = null;
		}
		const isCtrl = mouseEvent?.ctrlKey || mouseEvent?.metaKey;
		const isShift = mouseEvent?.shiftKey;
		const targetEl = mouseEvent?.target as HTMLElement | null;
		const clickedRenameButton = !!targetEl?.closest('.rename-btn');
		const clickedRenameInput = !!targetEl?.closest('[data-rename-input="true"]');
		// Use passed flag from TreeRowDets if available, otherwise detect from DOM
		const clickedNameText = clickedName ?? !!targetEl?.closest('[data-name-text="true"]');

		// Update selected node for UI highlighting
		selectedNode = node;

		// Update the panel state with the selected folder context
		if (node.item.is_directory) {
			panelStateActions.setSelectedFolder('P3', node.item.path, 'folder');
		} else {
			panelStateActions.setSelectedFolder('P3', node.item.path, 'file_parent');
		}

		if (clickedRenameInput) {
			return;
		}

		const currentSelection = get(selection);
		const alreadySingleSelection =
			currentSelection.selected.size === 1 && currentSelection.selected.has(path);
		const canQuickRename =
			!isShift &&
			!isCtrl &&
			!clickedRenameButton &&
			clickedNameText &&
			alreadySingleSelection &&
			!isRenamingFlag &&
			!renameInFlight;

		if (canQuickRename) {
			beginInlineRename(node, 'button');
			return;
		}

		// Windows Explorer selection logic:
		if (isShift) {
			// Shift+click: range select from anchor to this item
			const visiblePaths = flatVisibleNodes.map((n) => n.item.path);
			selection.rangeTo(path, visiblePaths, false);
		} else if (isCtrl) {
			// Ctrl+click: toggle this item in selection (add/remove)
			selection.toggle(path, true);
		} else if (alreadySingleSelection) {
			// Click on already-selected row: toggle OFF (deselect)
			selection.clear();
		} else {
			// Single click: select ONLY this item (clear others)
			selection.set(path, true);
		}
	}

	function onDoubleClick(event: CustomEvent) {
		const { node } = event.detail;
		// console.log('[P3] onDoubleClick received:', {
		//   name: node?.item?.name,
		//   path: node?.item?.path,
		//   isDirectory: node?.item?.is_directory
		// });
		if (node?.item?.is_directory) {
			// console.log('[P3] Navigating to folder as root:', node.item.path);
			onnavigate?.(node.item.path);
			navigateTo(node.item.path, node.item.name);
		} else if (node?.item?.path) {
			// File double-click: Open preview in P3
			// console.log('[P3] Opening file preview in P3:', node.item.path);
			onpreview?.(node.item.path);
			openFileInPreferredViewer(node.item.path);
		}
	}

	function handleRowKeydown(
		detail: { key: string; node: TreeNode; event: KeyboardEvent }
	) {
		const { key, node, event: nativeEvent } = detail;
		if (key === 'F2') {
			nativeEvent?.preventDefault();
			beginInlineRename(node, 'keyboard');
		}
	}

	// Track last sort to prevent infinite loop
	let lastSortKey = '';
	let lastSortDirection = '';
	let lastGroupKey = '';
	let lastMode = '';
	let sortVersion = 0; // Force VirtualList refresh on sort

	// ?? FIX: Sort deduplication (700ms) to prevent duplicate reactive sorts
	let lastClickTime = 0;
	let lastClickTarget = '';
	let lastShowFiles = $sortGroupStore?.groupShowFiles;
	let lastShowFolders = $sortGroupStore?.groupShowFolders;

	// Reactive sort changes (only when sort settings actually change)
	$effect(() => {
		if ($sortGroupStore && typeof window !== 'undefined' && $tree.root) {
			// ?? FIX: Block reactive sort during navigation
			if (isNavigating) {
				//llog('P3-Sort', 'REACTIVE_SORT_BLOCKED', `isNavigating=true, skipping reactive sort`);
			} else {
				const currentSort = `${$sortGroupStore.mode}:${$sortGroupStore.sortKey}:${$sortGroupStore.direction}:${$sortGroupStore.groupKey || 'none'}`;
				const lastSort = `${lastMode}:${lastSortKey}:${lastSortDirection}:${lastGroupKey}`;

				// Check showFiles/showFolders changes (filter toggles, not sort)
				const showFilesChanged = $sortGroupStore.groupShowFiles !== lastShowFiles;
				const showFoldersChanged = $sortGroupStore.groupShowFolders !== lastShowFolders;
				lastShowFiles = $sortGroupStore.groupShowFiles;
				lastShowFolders = $sortGroupStore.groupShowFolders;

				if (showFilesChanged || showFoldersChanged) {
					// Filter toggle � skip sort, just let visible list update
					//llog('P3-Sort', 'FILTER_TOGGLE', `showFiles=${$sortGroupStore.groupShowFiles} showFolders=${$sortGroupStore.groupShowFolders}`);
				} else if (currentSort !== lastSort) {
					// ?? FIX: 700ms deduplication
					const now = Date.now();
					const target = `${$sortGroupStore.sortKey}:${$sortGroupStore.direction}`;
					if (now - lastClickTime < 700 && target === lastClickTarget) {
						//llog('P3-Sort', 'DEBOUNCE_SKIP', `duplicate click within 700ms`);
					} else {
						lastClickTime = now;
						lastClickTarget = target;
						lastMode = $sortGroupStore.mode;
						lastSortKey = $sortGroupStore.sortKey;
						lastSortDirection = $sortGroupStore.direction;
						lastGroupKey = $sortGroupStore.groupKey || 'none';
						handleSortChange($sortGroupStore);
					}
				}
			}
		}
	});

	let isResortingFlag = false;

	async function handleSortChange(sortSettings: any) {
		if (isResortingFlag) {
			return;
		}
		isResortingFlag = true;

		// ? Update sortGroupStore to sync with SortControl UI
		sortGroupStore.update((s) => ({
			...s,
			sortKey: sortSettings.sortKey || s.sortKey,
			direction: sortSettings.direction || s.direction,
			groupKey: sortSettings.groupKey || s.groupKey,
			mode: sortSettings.mode || s.mode
		}));

		// ? Suspend thumbnail loads during sort to prevent freeze
		suspendThumbLoads(true);

		const sortStart = performance.now();
		return scheduler.latest('resort', async (signal: AbortSignal) => {
			if (signal.aborted) {
				suspendThumbLoads(false);
				return;
			}

			try {
				sorting = true; // Disable scroll anchoring
				await quietUI.start();

				// 1) Apply sort to data (fast: ~1ms) - bumps tree.version, triggers visible rebuild
				await cmd.resortAllExpanded({
					sortKey: sortSettings.sortKey,
					direction: sortSettings.direction,
					groupKey: sortSettings.groupKey || 'none',
					mode: sortSettings.mode || 'sort',
					foldersFirst: true,
					caseInsensitive: true
				});
				sortVersion++; // Force Svelte reactivity

				// 2) Let Svelte flush DOM bindings
				await tick();

				// 3) Let layout settle one frame
				await new Promise((r) => requestAnimationFrame(() => r(undefined)));

				// 4) Reset scroll position for non-list views.
				// NOTE: For list mode, {#key renderKey} already recreated VirtualListHost
				// fresh at scrollTop=0, so resetToTop() is unnecessary. Calling it used to
				// set lastIndex=0 without recomputing the range ? blank screen.
				if (signal.aborted) return;

				// Wait for DOM to settle (prevents null container access)
				await tick();

				if (
					$viewState.mode === 'grid' ||
					$viewState.mode === 'gallery' ||
					$viewState.mode === 'details'
				) {
					const gridContainer = document.querySelector('.folder-tree-panel__tree .vhost');
					if (gridContainer) {
						(gridContainer as HTMLElement).scrollTop = 0;
					}
				}

				// 5) Final apply for observers to settle
				await quietUI.apply();

				// Performance monitoring with unified logger
				const sortTotal = performance.now() - sortStart;
				const itemCount = $tree.nodes ? Object.keys($tree.nodes).length : 0;

				// Use unified logger for sort performance
				import('$lib/system/logging/unified-logger').then(({ logger }) => {
					const sortData = {
						path: folderPath,
						key: sortSettings.sortKey,
						direction: sortSettings.direction,
						itemCount,
						durationMs: Math.round(sortTotal)
					};

					// Warn only on slow sorts (>300ms) with enough items (200+) to avoid tiny folder false positives
					if (sortTotal > 300 && itemCount >= 200) {
						logger.warn(
							{ scope: 'perf', component: 'P3', action: 'sort.slow' },
							'Sort took unusually long',
							sortData
						);
					} else {
						// Normal sorts at debug level
						logger.debug(
							{ scope: 'perf', component: 'P3', action: 'sort' },
							'Sort completed',
							sortData
						);
					}
				});
			} catch (err) {
				console.error('[P3] Sort change failed:', err);
			} finally {
				isResortingFlag = false; // ? FIX: Clear guard
				sorting = false; // Re-enable scroll anchoring
				await quietUI.end();
				// ? Resume thumbnail loads after sort completes
				requestAnimationFrame(() => {
					suspendThumbLoads(false);
				});
			}
		});
	}

	// Reactive path changes from parent (P1 ? P3 sync)
	// Trigger on folderPath OR navigationKey change (allows re-navigation to same folder)
	let lastNavigationKey = 0;
	$effect(() => {
		if (folderPath && typeof window !== 'undefined' && isMounted) {
			const pathChanged = folderPath !== lastSyncedFolderPath;
			const keyChanged = navigationKey !== lastNavigationKey;

			// Trigger navigation if path OR key changed
			if (pathChanged || keyChanged) {
				log.debug(SCOPE, 'navigation.triggered', 'Reactive navigation triggered', {
					folderPath,
					navigationKey,
					lastNavigationKey,
					pathChanged,
					keyChanged,
					isMounted
				});
				lastSyncedFolderPath = folderPath;
				lastNavigationKey = navigationKey;
				// Pass forceRefresh=true when navigationKey changed (same path, different key)
				const forceRefresh = keyChanged && !pathChanged;
				navigateTo(
					folderPath,
					folderName || extractFolderName(folderPath),
					false,
					'reactive-nav',
					forceRefresh
				);
			}
		}
	});

	// History navigation
	function goBack() {
		//     console.log('[P3] ?? goBack clicked:', { currentPath, historyState: $navHistory[panelId] });
		const prev = navHistory.commitBack(panelId);
		//     console.log('[P3] ?? commitBack returned:', prev);
		if (prev) {
			//       console.log('[P3] ?? Navigating back to:', prev);
			navigateTo(prev, extractFolderName(prev), true);
		} else {
			//       console.log('[P3] ? goBack: No previous path available');
		}
	}

	function goForward() {
		//     console.log('[P3] ?? goForward clicked:', { currentPath, historyState: $navHistory[panelId] });
		const next = navHistory.commitForward(panelId);
		//     console.log('[P3] ?? commitForward returned:', next);
		if (next) {
			//       console.log('[P3] ?? Navigating forward to:', next);
			navigateTo(next, extractFolderName(next), true);
		} else {
			//       console.log('[P3] ? goForward: No next path available');
		}
	}

	let navState = $derived($navHistory[panelId]);
	let canGoBack = $derived(navState?.back.length > 0);
	let canGoForward = $derived(navState?.forward.length > 0);

	// ============ Context Menu Handlers ============

	function handleRightClick(event: any, node: TreeNode | null = null) {
		//     console.log('[P3] ??? handleRightClick called:', { event, node: node?.item?.path });

		// Windows-style: right-click selects the item BEFORE opening context menu
		// Handle custom event from TreeRow (has { node, x, y })
		const isCustomEvent = event.node !== undefined;

		let hit: any;
		let targetPath: string | null;
		let isFolder: boolean;

		if (isCustomEvent) {
			// TreeRow custom event: use node directly
			targetPath = event.node?.item?.path || null;
			isFolder = event.node?.item?.is_directory || false;
			hit = {
				zone: targetPath ? 'name' : 'empty',
				itemPath: targetPath,
				isFolder
			};
			//       console.log('[P3] ??? Right-click (TreeRow):', { path: targetPath, isFolder });
		} else {
			// Real DOM event: detect hit zone
			hit = detectContextHit(event);
			targetPath = hit.itemPath || node?.item?.path || null;
			isFolder = hit.itemPath ? hit.isFolder : node?.item?.is_directory || false;
			//       console.log('[P3] ??? Right-click (DOM):', { zone: hit.zone, path: targetPath, isFolder });
		}

		contextHit = hit;

		// CRITICAL: Select the item FIRST (before menu opens) for Windows Explorer behavior
		if (targetPath && hit.zone !== 'empty') {
			const currentSelection = get(selection);
			const alreadySelected = currentSelection.selected.has(targetPath);
			//       console.log('[P3] ??? Before selection:', { targetPath, alreadySelected, currentSize: currentSelection.selected.size });

			if (alreadySelected) {
				selection.setAnchor(targetPath);
				//         console.log('[P3] ? Right-click on already selected item, preserving selection');
			} else {
				selection.set(targetPath, true); // Replace selection with this single item
				//         console.log('[P3] ? Right-click selected item:', targetPath);
			}

			// Verify selection was set
			const afterSelection = get(selection);
			//       console.log('[P3] ??? After selection:', { size: afterSelection.selected.size, hasTarget: afterSelection.selected.has(targetPath) });
		} else {
			//       console.log('[P3] ??? No selection (empty or no targetPath):', { targetPath, zone: hit.zone });
		}

		contextMenuTarget = targetPath
			? {
					path: targetPath,
					isFolder,
					isFile: !isFolder
				}
			: null;

		// Compute whether this folder is already expanded (for Smart Expand gray-out)
		if (isFolder && targetPath) {
			const treeState = tree.get();
			const targetNode = Object.values(treeState.nodes).find((n) => n.item?.path === targetPath);
			targetIsExpanded = targetNode ? treeState.expanded.has(targetNode.uid) : false;
		} else {
			targetIsExpanded = false;
		}

		contextMenuX = event.x || event.clientX;
		contextMenuY = event.y || event.clientY;
		contextMenuVisible = true;
	}

	// Handler for empty space context menu (also works when folder is empty)
	function handleEmptySpaceContextMenu(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();

		// Check if click landed on a tree row (not truly empty space)
		const target = event.target as HTMLElement;
		const rowEl = target.closest('.tree-row');
		if (rowEl) {
			const nodePath = rowEl.getAttribute('data-node-path');
			const isFolder = rowEl.getAttribute('data-is-folder') === 'true';
			if (nodePath) {
				const treeState = tree.get();
				const node = Object.values(treeState.nodes).find((n) => n.item?.path === nodePath);
				if (node) {
					handleRightClick({ node, x: event.clientX, y: event.clientY }, node);
					return;
				}
			}
		}

		// Truly empty space
		contextHit = {
			zone: 'empty',
			itemPath: null,
			isFolder: false
		};

		contextMenuTarget = null;
		targetIsExpanded = false;
		contextMenuX = event.clientX;
		contextMenuY = event.clientY;
		contextMenuVisible = true;
	}

	// Track clicks for double-click detection
	let lastEmptyClick: EmptyClickStamp | null = null;

	// Handler for empty space click - single click clears selection, double click goes up
	function handleEmptySpaceClick(event: MouseEvent) {
		try {
			// ? FIX: Check validity FIRST before logging
			if (
				!isEmptyListSpace(
					event,
					treeContainer,
					$viewState.mode,
					loading,
					!!error,
					flatVisibleNodes.length,
					'P3'
				)
			) {
				return; // Not empty space, skip
			}

			// console.log('[P3] ?? Empty space click detected at:', { x: event.clientX, y: event.clientY, currentPath });

			event.preventDefault();
			event.stopPropagation();

			const action = detectEmptySpaceAction(event, lastEmptyClick, { panelId: 'P3' });
			// console.log('[P3] ?? Click action:', action);

			if (action === 'double') {
				// console.log('[P3] ?? DOUBLE CLICK on empty space detected');
				const parent = parentOf(currentPath);
				// console.log('[P3] ?? Current path:', currentPath);
				// console.log('[P3] ?? Parent path:', parent);

				lastEmptyClick = null;

				if (!parent) {
					// console.log('[P3] ?? Already at root, cannot go up');
					return;
				}

				// console.log('[P3] ?? Calling goUp() to navigate to parent:', parent);
				try {
					goUp();
					// console.log('[P3] ? goUp() completed successfully');
				} catch (err) {
					console.error('[P3] ? goUp() threw error:', err);
					throw err;
				}
			} else {
				// console.log('[P3] ?? SINGLE CLICK on empty space - clearing selection');
				lastEmptyClick = updateEmptyClickStamp(event);
				selection.clear();
				// console.log('[P3] ? Selection cleared');
			}
		} catch (err) {
			console.error('[P3] ?? handleEmptySpaceClick threw exception:', err);
			console.error('[P3] ?? Error stack:', err instanceof Error ? err.stack : 'No stack trace');
		}
	}

	function appendNotification(entry: {
		type: 'success' | 'error' | 'info' | 'warning';
		message: string;
	}) {
		notifications = [...notifications.slice(-4), entry];
	}

	function showPropertiesDialog(target: ContextTarget | null) {
		// Determine what to show properties for
		let targetPath = '';
		let targetName = '';
		let targetIsDirectory = false;

		if (target?.path) {
			// From context menu target
			targetPath = target.path;
			targetName = target.path.split(/[/\\]/).pop() || target.path;
			targetIsDirectory = target.isFolder ?? false;
		} else if ($selection.selected.size === 1) {
			// From selection (single item) - Alt+Enter or keyboard shortcut
			//       console.log('[P3] Using selection');
			const selectedPath = Array.from($selection.selected)[0];
			const node = getNodeFromCache(selectedPath);
			if (node) {
				targetPath = node.item.path;
				targetName = node.item.name;
				targetIsDirectory = node.item.is_directory;
				//         console.log('[P3] Found node in cache:', { targetPath, targetName, targetIsDirectory });
			} else {
				console.warn('[P3] ?? Selected path not found in cache:', selectedPath);
			}
		} else if (selectedNode) {
			// Fallback to selectedNode (from hover/click)
			//       console.log('[P3] Using selectedNode (fallback)');
			targetPath = selectedNode.item.path;
			targetName = selectedNode.item.name;
			targetIsDirectory = selectedNode.item.is_directory;
		}

		if (!targetPath) {
			console.warn('[P3] ?? No target path found, showing warning');
			toast.warn('Select an item to view properties');
			return;
		}

		//     console.log('[P3] ? Opening properties for:', { targetPath, targetName, targetIsDirectory });
		openGlobalPropertiesDialog(targetPath, targetName, targetIsDirectory, 'P3');
	}

	function buildDirEntriesFor(parentPath: string): DirEntry[] {
		if (!parentPath) return [];
		const parentNode = getNodeFromCache(parentPath);
		const children = parentNode?.children ?? [];
		if (!children || children.length === 0) return [];

		return children.map(
			(child) =>
				({
					name: child.item?.name ?? '',
					path: child.item?.path,
					kind: (child.item as any)?.kind,
					isFile: !child.item?.is_directory,
					isFolder: !!child.item?.is_directory,
					is_directory: child.item?.is_directory,
					ext: (child.item as any)?.ext ?? null
				}) satisfies DirEntry
		);
	}

	async function finalizeNewItemCreation(
		parentPath: string,
		result: NewItemCreateResult,
		kind: 'folder' | 'file'
	) {
		const targetPath = result.path ?? null;

		if (!targetPath) {
			console.warn('[P3] New item creation succeeded without path info');
			return;
		}

		const parentNode = getNodeFromCache(parentPath);

		if (parentNode?.uid) {
			cmd.expand(parentNode.uid);
		}

		// ?? SEARCH: "early renamePath set" - Set renamePath BEFORE refreshChildrenForPath
		// This blocks any reactive refresh from remounting the grid before rename mode activates
		renamePath = targetPath;
		renameToken += 1;
		// console.log('[P3] ?? finalizeNewItemCreation - set renamePath EARLY:', targetPath);
		suppressWatcherRefresh([parentPath, targetPath], 5000);

		try {
			await cmd.refreshChildrenForPath(parentPath);
		} catch (err) {
			console.warn('[P3] Failed to refresh after creation', err);
			const { showWarningFolderRefreshAfterCreateFailed } = await import('$lib/features/ui/warning-modals');
			showWarningFolderRefreshAfterCreateFailed(parentPath, err);
		}

		await tick();
		await tick();

		const newNode = getNodeFromCache(targetPath) ?? null;

		// Set focusedId for blue border (arrow key nav starts here) without adding to selection (no checkbox)
		// Note: We don't call panelStateActions.setSelectedFolder here - that would trigger session save
		// Creating a new folder doesn't change navigation state, just visual focus
		selection.setFocusedId(targetPath);

		if (newNode) {
			// Skip selection to avoid checkbox showing instead of folder icon
			// Note: renamePath already set above, beginInlineRename will update token
			beginInlineRename(newNode, 'new-item', true);
			if (typeof window !== 'undefined') {
				const newName = result.name ?? targetPath.split(/[\\/]/).filter(Boolean).pop() ?? '';
				window.dispatchEvent(
					new CustomEvent('filesup:item-created', {
						detail: { path: targetPath, name: newName, kind, parentPath, source: 'P3' }
					})
				);
			}
			return;
		}

		// Node not found in cache - renamePath already set above
		// console.log('[P3] ?? finalizeNewItemCreation - node not in cache, renamePath already set');
		if (typeof window !== 'undefined') {
			const newName = result.name ?? targetPath.split(/[\\/]/).filter(Boolean).pop() ?? '';
			window.dispatchEvent(
				new CustomEvent('filesup:item-created', {
					detail: { path: targetPath, name: newName, kind, parentPath, source: 'P3' }
				})
			);
		}
	}

	function handleOpenProperties(
		detail: { path: string; name: string; isDirectory: boolean }
	) {
		const { path } = detail;
		//     console.log('[P3] Opening properties for:', path);
		showPropertiesDialogStore(path); // ? Just show dialog, don't start scan
	}

	// Handle group header collapse/expand toggle
	function handleToggleGroupExpand(detail: { groupId: string }) {
		const { groupId } = detail;
		console.log('[P3] ?? toggleGroupExpand event received:', { groupId });

		// Delegate to tree store command so groupExpandedState and version update consistently
		cmd.toggleGroupExpand(groupId);
	}

	async function handleInlineToolbarAction(
		detail: {
			node: TreeNode;
			action: InlineToolbarAction;
			path: string;
			name: string;
			isDir: boolean;
		}
	) {
		const { node: sourceNode, action, path, name, isDir } = detail;
		// console.log('[P3] handleInlineToolbarAction:', action, path);

		if (sourceNode) {
			selectedNode = sourceNode;
		}
		const target: ContextTarget = {
			path,
			isFolder: isDir,
			isFile: !isDir
		};

		try {
			switch (action) {
				case 'rename':
					// Inline action does not trigger rename; guard for completeness.
					return;
				case 'copy':
					await clipboardActions.handleCopyPaths([path], 'inline-toolbar');
					break;
				case 'cut':
					await clipboardActions.handleCutPaths([path], 'inline-toolbar');
					break;
				case 'paste':
					await clipboardActions.handlePasteAction(target, null, 'inline-toolbar');
					requestAnimationFrame(() => focusTree());
					break;
				case 'delete':
					await executeDeleteCommand(target, null, 'inline-toolbar');
					requestAnimationFrame(() => focusTree());
					break;
				case 'bookmark':
					if (isBookmarked(path)) {
						// Toggle off - remove bookmark
						const existing = bookmarksStore.findByPath(path);
						if (existing) removeBookmark(existing.id);
					} else {
						addBookmark({ path, name, isDir });
					}
					break;
				default:
					console.warn('[P3] Unknown inline toolbar action', { action, path });
			}
		} catch (error: any) {
			console.error('[P3] Inline toolbar action failed', { action, path, error });
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'common.action_failed' });
		}
	}

	async function handleContextMenuAction(
		detail: { action: MenuAction | 'cancel'; target: ContextTarget | null; ownerPanelId?: string | null }
	) {
		const { action, target } = detail;

		// Build action context with all dependencies
		const ctx: ActionContext = {
			currentPath,
			folderPath,
			contextHit,
			panelId,
			getSelection: () => $selection.selected,
			getClipboardStore: () => $clipboardStore,
			getViewState: () => $viewState,
			getNodeFromCache,
			getFlatVisibleNodes: () => flatVisibleNodes,
			clipboardActions,
			executeDeleteCommand,
			navigateTo,
			beginInlineRename,
			showPropertiesDialog,
			setViewState: (state) => viewState.set(state),
			focusTree,
			openZipDialog: (jobId, sources, destPath) => {
				zipJobId = jobId as `${string}-${string}-${string}-${string}-${string}`;
				zipSources = sources;
				zipDestPath = destPath;
				zipDialogOpen = true;
			},
			buildDirEntriesFor,
			finalizeNewItemCreation
		};

		// Execute action via extracted module
		const result = await executeContextMenuAction(action, target, ctx);

		// Close menu if action indicates
		if (result.closeMenu) {
			contextMenuVisible = false;
		}
	}

	function handlePanelDragOver(e: DragEvent) {
		e.preventDefault();
		e.dataTransfer!.dropEffect = e.ctrlKey ? 'copy' : 'move';
	}

	async function handlePanelDrop(e: DragEvent) {
		e.preventDefault();
		const pathsJson = e.dataTransfer?.getData('application/x-filesup-paths');
		if (pathsJson) {
			const sourcePaths = JSON.parse(pathsJson);
			const targetPath = currentPath; // Drop into current folder

			await handleDropItems(sourcePaths, targetPath, e.ctrlKey ? 'copy' : 'move');
		}
	}

	async function handleGridDragStart(
		detail: { event: DragEvent; path: string; selected: boolean }
	) {
		const { event, path, selected } = detail;
		const selectedPaths = Array.from($selection.selected);
		const pathsToDrag = selectedPaths.includes(path) ? selectedPaths : [path];

		event.dataTransfer?.setData('application/x-filesup-paths', JSON.stringify(pathsToDrag));
		event.dataTransfer!.effectAllowed = 'copyMove';
	}

	async function handleGridDrop(detail: { event: DragEvent; targetPath: string }) {
		const { event, targetPath } = detail;
		const pathsJson = event.dataTransfer?.getData('application/x-filesup-paths');
		if (pathsJson) {
			const sourcePaths = JSON.parse(pathsJson);
			await handleDropItems(sourcePaths, targetPath, event.ctrlKey ? 'copy' : 'move');
		}
	}

	// ?? SEARCH: "grid rename wrapper" - Wrapper for grid view rename events
	// ThumbGrid dispatches { path, newName } but handleRenameCommit expects { node, newName }
	function handleGridRenameCommit(detail: { path: string; newName: string }) {
		const { path, newName } = detail;
		if (!path || !newName) return;

		const node = getNodeFromCache(path);
		if (!node) {
			console.warn('[P3] ?? Grid rename: Node not found for path:', path);
			return;
		}

		// Create synthetic event matching handleRenameCommit signature
		handleRenameCommit(
			new CustomEvent('renameCommit', {
				detail: { node, newName }
			})
		);
	}

	function handleGridRenameCancel(
		detail: { path: string; reason: 'empty' | 'unchanged' | 'manual' }
	) {
		const { path, reason } = detail;
		if (!path) return;

		const node = getNodeFromCache(path);
		if (!node) {
			console.warn('[P3] ?? Grid rename cancel: Node not found for path:', path);
			// Still clear rename state even if node not found
			renamePath = null;
			return;
		}

		// Create synthetic event matching handleRenameCancel signature
		handleRenameCancel(
			new CustomEvent('renameCancel', {
				detail: { node, reason }
			})
		);
	}

	async function handleRowDrop(
		detail: { sourcePaths: string[]; targetPath: string; operation: 'copy' | 'move' }
	) {
		const { sourcePaths, targetPath, operation } = detail;
		await handleDropItems(sourcePaths, targetPath, operation);
	}

	async function handleDropItems(
		sourcePaths: string[],
		targetPath: string,
		operation: 'copy' | 'move'
	) {
		log.info(SCOPE, 'drop-items', `Dropping ${sourcePaths.length} items into ${targetPath}`, {
			operation
		});

		// Filter out dropping into self or subfolders
		const validSources = sourcePaths.filter((src) => {
			if (src === targetPath) return false;
			// Normalize paths for comparison
			const normSrc = src.replace(/\\/g, '/').replace(/\/$/, '');
			const normTarget = targetPath.replace(/\\/g, '/').replace(/\/$/, '');
			if (normSrc === normTarget) return false;
			if (normTarget.startsWith(normSrc + '/')) return false;
			return true;
		});

		if (validSources.length === 0) {
			log.warn(SCOPE, 'drop-items.invalid', 'No valid source paths for drop');
			return;
		}

		try {
			if (operation === 'move') {
				const { movePaths } = await import('./parts/fileOperations');
				await movePaths(validSources, targetPath);
			} else {
				const { copyPaths } = await import('./parts/fileOperations');
				await copyPaths(validSources, targetPath);
			}
			// Refresh panel after operation
			hardRefresh();
		} catch (error: any) {
			log.error(SCOPE, 'drop-items.failed', 'Failed to drop items', { error });
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'dragdrop.failed' });
		}
	}
</script>

<div
	class="folder-tree-panel"
	bind:this={panelRoot}
	role="tree"
	aria-label="Folder tree"
	tabindex="0"
	onkeydown={handlePanelKeyDown}
	onmousedown={focusTree}
	ondragover={handlePanelDragOver}
	ondrop={handlePanelDrop}
>
	<div class="folder-tree-panel__navbar">
		<FolderTreeNavBar
			{panelId}
			{currentPath}
			{canGoBack}
			{canGoForward}
			totalFolders={flatVisibleNodes.filter((n) => n.item.is_directory).length}
			totalFiles={flatVisibleNodes.filter((n) => !n.item.is_directory).length}
			selectedFolders={(() => {
				const pathToNode = new Map(flatVisibleNodes.map((n) => [n.item.path, n]));
				return new Set(
					[...panelSelectedItems].filter((path) => {
						const node = pathToNode.get(path);
						return node?.item?.is_directory;
					})
				);
			})()}
			selectedFiles={(() => {
				const pathToNode = new Map(flatVisibleNodes.map((n) => [n.item.path, n]));
				return new Set(
					[...panelSelectedItems].filter((path) => {
						const node = pathToNode.get(path);
						return node?.item && !node.item.is_directory;
					})
				);
			})()}
			onback={goBack}
			onforward={goForward}
			onup={goUp}
			onnavigate={(detail: any) => handleBreadcrumbNavigate(detail)}
			onselect={(detail: any) => {
				const { mode } = detail;
				if (mode === 'all') {
					// ? FIX: Suspend thumbnails + simple RAF (GPT5 pattern)
					const paths = flatVisibleNodes.map((n) => n.item.path);
					//         console.log('[P3] Select all:', paths.length);

					suspendThumbLoads(true);
					selection.replace(paths);

					// Resume after one frame to let grid rebuild
					requestAnimationFrame(() => suspendThumbLoads(false));
				} else if (mode === 'folders') {
					const paths = flatVisibleNodes.filter((n) => n.item.is_directory).map((n) => n.item.path);
					//         console.log('[P3] Select folders:', paths.length);

					suspendThumbLoads(true);
					selection.replace(paths);
					requestAnimationFrame(() => suspendThumbLoads(false));
				} else if (mode === 'files') {
					const paths = flatVisibleNodes
						.filter((n) => !n.item.is_directory)
						.map((n) => n.item.path);
					//         console.log('[P3] Select files:', paths.length);

					suspendThumbLoads(true);
					selection.replace(paths);
					requestAnimationFrame(() => suspendThumbLoads(false));
				} else if (mode === 'none') {
					selection.clear();
				}
			}}
			onnewFolder={async () => {
				// Guard against double-click creating duplicate folders
				if (creatingNewItem) return;
				creatingNewItem = true;
				try {
					// Create new folder in current path
					const parentFolder = currentPath;
					if (!parentFolder) {
						alertMissingSelection();
						return;
					}
					suppressWatcherRefresh([parentFolder], 5000);
					const entries = buildDirEntriesFor(parentFolder);
					const creation = await createNewFolderInstant(parentFolder, entries);
					const result = handleCreationResult(creation, 'folder');
					if (!result) return;
					await finalizeNewItemCreation(parentFolder, result, 'folder');
				} finally {
					creatingNewItem = false;
				}
			}}
			onnewFolderNamed={async (detail) => {
				// Create folder with specified name
				const parentFolder = currentPath;
				if (!parentFolder) {
					alertMissingSelection();
					return;
				}
				suppressWatcherRefresh([parentFolder], 5000);
				const { createFolderOnDisk } = await import('$lib/services/NewItemService');
				const creation = await createFolderOnDisk(parentFolder, detail.name);
				const result = handleCreationResult(creation, 'folder');
				if (!result) return;
				await finalizeNewItemCreation(parentFolder, result, 'folder');
			}}
			onnewFile={async (detail) => {
				// Create file with specified name
				const parentFolder = currentPath;
				if (!parentFolder) {
					alertMissingSelection();
					return;
				}
				suppressWatcherRefresh([parentFolder], 5000);
				const { createFileOnDisk } = await import('$lib/services/NewItemService');
				const creation = await createFileOnDisk(parentFolder, detail.name);
				const result = handleCreationResult(creation, 'file');
				if (!result) return;
				await finalizeNewItemCreation(parentFolder, result, 'file');
			}}
			onnewTemplate={async (detail) => {
				// Create file from template
				const parentFolder = currentPath;
				if (!parentFolder) {
					alertMissingSelection();
					return;
				}
				suppressWatcherRefresh([parentFolder], 5000);
				const templateNames: Record<string, string> = {
					txt: 'NewTextDoc.txt',
					odt: 'NewDocument.odt',
					zip: 'NewArchive.zip'
				};
				const fileName = templateNames[detail.template] || 'Newfile.txt';
				const { createFileOnDisk } = await import('$lib/services/NewItemService');
				const creation = await createFileOnDisk(parentFolder, fileName);
				const result = handleCreationResult(creation, 'file');
				if (!result) return;
				await finalizeNewItemCreation(parentFolder, result, 'file');
			}}
		/>
	</div>

	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="folder-tree-panel__tree"
		role="region"
		aria-label="File list"
		oncontextmenu={handleEmptySpaceContextMenu}
		onclick={handleEmptySpaceClick}
		onkeydown={(e) => {
			if (e.key === 'Enter' || e.key === ' ') handleEmptySpaceClick(e as any);
		}}
		bind:this={treeContainer}
		tabindex="0"
	>
		{#if loading}
			<div class="flex items-center justify-center h-32">
				<span class="loading loading-spinner loading-lg"></span>
			</div>
		{:else if error}
			<div class="flex items-center justify-center h-32 text-error">
				<div class="text-center">
					<div class="text-sm">{error}</div>
				</div>
			</div>
		{:else if flatVisibleNodes.length > 0}
			<!-- flatVisibleNodes populated, rendering virtual list -->
			<!-- Debug log removed for performance -->
			{#if $viewState.mode === 'list'}
				<!-- List View: VirtualList + TreeRow -->
				{#key renderKey}
					{#if TreeRowCmp && VirtualListHostCmp}
						<VirtualListHostCmp
							bind:this={virtualListRef}
							class={sorting ? 'is-sorting' : ''}
							items={flatVisibleNodes}
							rowHeight={virtualRowHeight}
							columns={1}
							columnsAuto={false}
							overscanScreens={4.0}
							keyProp="uid"
							logDebug={true}
							onrangechange={(detail: any) => {
								if (!virtMountLogged) {
									virtMountLogged = true;
								}
							}}
							let:visible={visibleNodes}
						>
							{#each visibleNodes as node, index (index)}
								<TreeRowCmp
									{node}
									level={node._level}
									isEven={index % 2 === 0}
									{selection}
									viewMode="list"
									iconSize={$viewState.size}
									showFiles={true}
									chevronController={null}
									{renamePath}
									{renameToken}
									ontoggle={onToggle}
									ontoggleGroupExpand={handleToggleGroupExpand}
									onselectNode={onSelectNode}
									ondoubleClick={(detail: any) => {
										const n = detail.node;
										if (n?.item?.is_directory) {
											navigateTo(n.item.path, n.item.name);
										} else if (n?.item?.path) {
											// File double-click: open preview if supported
											openFileInPreferredViewer(n.item.path);
										}
									}}
									oncontextmenu={(detail: any) => {
										handleRightClick(detail, node);
									}}
									onrequestRename={(detail: any) => handleRenameRequest({ detail } as any)}
									onrenameCommit={(detail: any) => handleRenameCommit({ detail } as any)}
									onrenameCancel={(detail: any) => handleRenameCancel({ detail } as any)}
									oninlineAction={handleInlineToolbarAction}
									onkeydown={handleRowKeydown}
									ondropItems={(detail: any) => handleRowDrop({ detail } as any)}
								/>
							{/each}
						</VirtualListHostCmp>
					{/if}
				{/key}
			{:else if $viewState.mode === 'details'}
				<!-- Details View: Extracted component -->
				{#if DetailsViewCmp}
					<DetailsViewCmp
						{flatVisibleNodes}
						{selection}
						sortKey={$sortGroupStore.sortKey}
						sortDirection={$sortGroupStore.direction}
						iconSize={$viewState.size}
						{TreeRowDetsCmp}
						{TableHeadersCmp}
						{loading}
						{renamePath}
						{renameToken}
						folderPath={currentPath || ''}
						ontoggle={onToggle}
						onselectNode={onSelectNode}
						ondoubleClick={(detail: any) => {
							const n = detail.node;
							if (n?.item?.is_directory) {
								navigateTo(n.item.path, n.item.name);
							} else if (n?.item?.path) {
								// File double-click: open preview if supported
								openFileInPreferredViewer(n.item.path);
							}
						}}
						oncontextmenu={(detail: any) => {
							handleRightClick(detail, detail.node);
						}}
						onsortChange={(detail) => {
							handleSortChange(detail);
						}}
						onfiltersChanged={(detail: any) => {
							console.log('?? [P3] Group filters changed:', detail);

							// Update isOnlyFiles state from event
							if (detail.isOnlyFiles !== undefined) {
								filterIsOnlyFiles = detail.isOnlyFiles;
								console.log('?? [P3] isOnlyFiles updated:', filterIsOnlyFiles);
							}

							// Filters will automatically apply via reactive statements
						}}
						onrequestRename={(detail: any) => handleRenameRequest({ detail } as any)}
						onrenameCommit={(detail: any) => handleRenameCommit({ detail } as any)}
						onrenameCancel={(detail: any) => handleRenameCancel({ detail } as any)}
						oninlineAction={handleInlineToolbarAction}
						onkeydown={handleRowKeydown}
						onopenProperties={(detail: { path: string; isDirectory: boolean }) => {
							showPropertiesDialog({
								path: detail.path,
								isFolder: detail.isDirectory,
								isFile: !detail.isDirectory
							});
							handleOpenProperties(detail as { path: string; name: string; isDirectory: boolean });
						}}
						ondropItems={(detail) => handleRowDrop({ detail } as any)}
					/>
				{/if}
			{:else if $viewState.mode === 'grid' || $viewState.mode === 'gallery'}
				{(() => {
					// console.log('[P3] ?? GRID VIEW RENDERING:', { mode: $viewState.mode, itemCount: gridItems.length, hasItems: gridItems.length > 0 });
					return '';
				})()}
				<!-- Grid View: ThumbGrid with optional group headers -->
				{#await import('$lib/folderTree/thumbnail/thumb-grid.svelte')}
					{(() => {
						// console.log('[P3] ? Loading ThumbGrid module...');
						return '';
					})()}
					<div class="flex items-center justify-center h-32">
						<span class="loading loading-spinner loading-md"></span>
					</div>
				{:then ThumbGridModule}
					{(() => {
						// console.log('[P3] ? ThumbGrid module loaded:', { hasDefault: !!ThumbGridModule.default, module: ThumbGridModule });
						return '';
					})()}
					{@const ThumbGridCmp = ThumbGridModule.default || ThumbGridModule}
					{@const gridSize =
						$viewState.size === 'small'
							? 'S'
							: $viewState.size === 'medium'
								? 'M'
								: $viewState.size === 'large'
									? 'L'
									: 'XL'}

					<!-- Check if we have group headers (grouped mode) -->
					{@const hasGroups = flatVisibleNodes.some((n) => (n.item as any).kind === 'group')}

					{#if hasGroups}
						{#key 'grouped-' + gridRefreshToken}
							<!-- GROUPED GRID: Render sections with headers (MEMOIZED) -->
							<div class="grouped-grid-container">
								{#each gridGroups as group}
									<div class="grid-group-section">
										<div class="grid-group-header">
											<span class="grid-group-icon">??</span>
											<span class="grid-group-title">{group.header}</span>
											<span class="grid-group-count">({group.items.length})</span>
										</div>
										<ThumbGridCmp
											items={group.items}
											size={gridSize}
											folderPath={currentPath}
											{currentPath}
											onGoUp={goUp}
											{selection}
											{renamePath}
											{renameToken}
											showLabels={$viewState.mode !== 'gallery'}
											onselect={(detail: any) => {
																								const { path, mode, desiredSelected } = detail;
												if (!path) return;
												// Handle selection modes: single, toggle, range
												if (mode === 'toggle') {
													selection.toggle(path, true);
												} else if (mode === 'single') {
													// ? Respect desiredSelected flag for toggle-off behavior
													if (desiredSelected) {
														selection.replace([path]);
													} else {
														selection.remove(path);
													}
												} else if (mode === 'range') {
													// Range selection handled by parent
													selection.toggle(path, true);
												}
											}}
											onkeyselect={(detail: any) => {
												console.log('[P3 Grid Grouped] ?? keyselect event:', detail.path);
												selection.toggle(detail.path, true);
												selection.setFocusedId(detail.path);
											}}
											onkeyopen={(detail: any) => {
												console.log('[P3 Grid Grouped] ?? keyopen event:', detail.path);
												const path = detail.path;
												const item = group.items.find((i) => i.path === path);
												if (item?.isDirectory) {
													const name = path.split(/[\\/]/).pop() || path;
													navigateTo(path, name);
												} else if (path) {
													openFileInPreferredViewer(path);
												}
											}}
											onnavigate={(detail: any) => {
												const { path, isDirectory } = detail;
												if (isDirectory) {
													const name = path.split(/[\\/]/).pop() || path;
													navigateTo(path, name);
												} else if (path) {
													// File double-click: open preview if supported
													openFileInPreferredViewer(path);
												}
											}}
											ondragstart={handleGridDragStart}
											ondrop={handleGridDrop}
											onsubmitRename={handleGridRenameCommit}
											oncancelRename={handleGridRenameCancel}
										/>
									</div>
								{/each}
							</div>
						{/key}
					{:else}
						{#key 'grid-' + gridRefreshToken}
							<!-- UNGROUPED GRID: Single ThumbGrid (MEMOIZED) -->
							{(() => {
								// [Noisy log removed]
								return '';
							})()}
							<ThumbGridCmp
								items={gridItems}
								size={gridSize}
								folderPath={currentPath}
								{currentPath}
								onGoUp={goUp}
								{selection}
								{renamePath}
								{renameToken}
								showLabels={$viewState.mode !== 'gallery'}
								onselect={(detail: any) => {
																		const { path, mode, desiredSelected } = detail;
									if (!path) return;
									// Handle selection modes: single, toggle, range
									if (mode === 'toggle') {
										selection.toggle(path, true);
									} else if (mode === 'single') {
										// ? Respect desiredSelected flag for toggle-off behavior
										if (desiredSelected) {
											selection.replace([path]);
										} else {
											selection.remove(path);
										}
									} else if (mode === 'range') {
										// Range selection handled by parent
										selection.toggle(path, true);
									}
								}}
								onkeyselect={(detail: any) => {
									console.log('[P3 Grid] ?? keyselect event:', detail.path);
									selection.toggle(detail.path, true);
									selection.setFocusedId(detail.path);
								}}
								onkeyopen={(detail: any) => {
									console.log('[P3 Grid] ?? keyopen event:', detail.path);
									const path = detail.path;
									const item = gridItems.find((i) => i.path === path);
									if (item?.isDirectory) {
										const name = path.split(/[\\/]/).pop() || path;
										navigateTo(path, name);
									} else if (path) {
										openFileInPreferredViewer(path);
									}
								}}
								onnavigate={(detail: any) => {
									const { path, isDirectory } = detail;
									if (isDirectory) {
										const name = path.split(/[\\/]/).pop() || path;
										navigateTo(path, name);
									} else if (path) {
										// File double-click: open preview if supported
										openFileInPreferredViewer(path);
									}
								}}
								ondragstart={handleGridDragStart}
								ondrop={handleGridDrop}
								onsubmitRename={handleGridRenameCommit}
								oncancelRename={handleGridRenameCancel}
							/>
						{/key}
					{/if}
				{/await}
			{/if}
		{:else}
			<!-- flatVisibleNodes is empty -->
			{#if false}{console.log('[P3-FolderTreePanel] ? Empty state:', {
					flatVisibleNodesLength: flatVisibleNodes.length,
					loading,
					error,
					visibleLength: visible.length,
					visibleFilteredLength: visibleFiltered.length,
					visibleGroupFilteredLength: visibleGroupFiltered.length
				})}{/if}
			<div class="flex items-center justify-center h-32 text-base-content/60">
				<div class="text-center">
					<div class="text-sm">This folder is empty or filtered out by view settings</div>
					<div class="text-xs mt-2 opacity-70">Try adjusting filters or grouping options</div>
				</div>
			</div>
		{/if}
	</div>
</div>

<!-- Context Menu -->
{#if contextMenuVisible && contextHit}
	{@const hasSelection = $selection.selected.size > 0}
	{@const clipState = $globalClipboard}
	{@const hasClipboard = (clipState?.items?.length || 0) > 0}
	{@const hasExpandedNodes = flatVisibleNodes.some((n) => n.expanded)}
	{@const menuActions = getMenuActions(contextHit, hasSelection, hasClipboard)}
	<ContextMenu
		visible={contextMenuVisible}
		x={contextMenuX}
		y={contextMenuY}
		target={contextMenuTarget}
		ownerPanelId={panelId}
		canPaste={hasClipboard}
		showCopy={menuActions.showCopy}
		showCut={menuActions.showCut}
		showPaste={menuActions.showPaste}
		showDelete={menuActions.showDelete}
		showRename={menuActions.showRename}
		showCancel={menuActions.showCancel}
		showPermanentDelete={menuActions.showPermanentDelete}
		showCollapseAll={hasExpandedNodes}
		targetIsExpanded={targetIsExpanded}
		hasSelection={hasSelection}
		customHistoryState={p3HistoryState}
		customUndoLatest={p3UndoLatest}
		customRedoLatest={p3RedoLatest}
		onaction={handleContextMenuAction}
		onclose={() => (contextMenuVisible = false)}
	/>
{:else if contextMenuVisible}
	{@const clipState = $globalClipboard}
	{@const hasClipboard = (clipState?.items?.length || 0) > 0}
	{@const hasSelection = $selection.selected.size > 0}
	{@const hasExpandedNodes = flatVisibleNodes.some((n) => n.expanded)}
	<ContextMenu
		visible={contextMenuVisible}
		x={contextMenuX}
		y={contextMenuY}
		target={contextMenuTarget}
		ownerPanelId={panelId}
		canPaste={hasClipboard}
		showPermanentDelete={hasSelection}
		showCollapseAll={hasExpandedNodes}
		targetIsExpanded={targetIsExpanded}
		hasSelection={hasSelection}
		customHistoryState={p3HistoryState}
		customUndoLatest={p3UndoLatest}
		customRedoLatest={p3RedoLatest}
		onaction={handleContextMenuAction}
		onclose={() => (contextMenuVisible = false)}
	/>
{/if}

<!-- ZIP Progress Dialog -->
{#if zipDialogOpen}
	<ExampleZipDialog
		bind:open={zipDialogOpen}
		jobId={zipJobId ?? ''}
		sources={zipSources}
		destZip={zipDestPath}
		includeParent={true}
		ondone={() => {
			//         console.log('[P3] ZIP done event received');
			const fileName = zipDestPath
				? zipDestPath.split(/[\\/]/).pop() || 'ZIP archive'
				: 'ZIP archive';
			toast.success(`Created ${fileName}`);
			zipDialogOpen = false;
			zipSources = [];
			zipDestPath = '';
			zipJobId = undefined;
			navigateTo(currentPath, currentFolderName, true);
		}}
		onerror={(e) => {
			console.error('[P3] ZIP error event received:', e);
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'zip.create_failed' });
			zipDialogOpen = false;
			zipSources = [];
			zipDestPath = '';
			zipJobId = undefined;
		}}
		oncanceled={() => {
			//         console.log('[P3] ZIP canceled event received');
			toast.info('ZIP creation canceled');
			zipDialogOpen = false;
			zipSources = [];
			zipDestPath = '';
			zipJobId = undefined;
		}}
	/>
{/if}

<!-- Rename dialogs are now global (rendered in Tab1Layout) -->

<!-- Undo Button (if enabled) -->
{#if $canUndo && $lastAction}
	<div class="fixed bottom-4 left-4 z-[35]">
		<button
			class="btn btn-sm btn-primary gap-2"
			onclick={() => {
				undoLast();
				toast.info(`Undo: ${$lastAction?.label}`);
			}}
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				class="h-4 w-4"
				fill="none"
				viewBox="0 0 24 24"
				stroke="currentColor"
			>
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
				/>
			</svg>
			Undo {$lastAction.label}
		</button>
	</div>
{/if}

{#if showAccessDeniedModal}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="font-bold text-lg">Access Denied</h3>
			<p class="py-4">{accessDeniedMessage}</p>
			<div class="modal-action">
				<button class="btn" onclick={closeAccessDeniedModal}>OK</button>
			</div>
		</div>
	</div>
{/if}

<!-- Grouping Controls Modal removed - GroupingControls.svelte deleted -->

<NotificationToast
	{notifications}
	onclose={(detail) => {
		const idx = detail?.index ?? 0;
		notifications = notifications.filter((_, i) => i !== idx);
	}}
/>

<!-- Progress toasts for file operations (copy/paste/move) -->
<OpsToasts />

<style>
	.folder-tree-panel {
		display: flex;
		flex-direction: column;
		flex: 1 1 auto; /* Make it a flex child that can grow/shrink */
		min-height: 0; /* critical for nested flex + virtualization */
		height: 100%;
		width: 100%;
		outline: none; /* Remove focus border when panel receives focus */
	}

	.folder-tree-panel__navbar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem;
		border-bottom: 1px solid var(--border-color, #e5e7eb);
		flex: 0 0 auto;
	}

	.folder-tree-panel__tree {
		flex: 1 1 auto;
		min-height: 0; /* critical: allow the tree area to actually get height inside flex */
		height: 0; /* forces flexbox to allocate remaining space (Windows Explorer pattern) */
		overflow: auto;
		position: relative;
		outline: none; /* Remove focus outline */

		/* Thin scrollbar - Firefox */
		scrollbar-width: thin;
		scrollbar-color: hsl(var(--bc) / 0.2) transparent;
	}

	/* Thin scrollbar - Webkit (Chrome, Safari, Edge) */
	.folder-tree-panel__tree::-webkit-scrollbar {
		width: 2px;
		height: 2px;
	}

	.folder-tree-panel__tree::-webkit-scrollbar-track {
		background: transparent;
	}

	.folder-tree-panel__tree::-webkit-scrollbar-thumb {
		background-color: hsl(var(--bc) / 0.2);
		border-radius: 2px;
	}

	.folder-tree-panel__tree::-webkit-scrollbar-thumb:hover {
		background-color: hsl(var(--bc) / 0.35);
	}

	.folder-tree-panel__tree::-webkit-scrollbar-thumb:active {
		background-color: hsl(var(--bc) / 0.5);
	}

	/* GROUPED GRID STYLES */
	:global(.grouped-grid-container) {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 8px;
	}

	:global(.grid-group-section) {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	:global(.grid-group-header) {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		background: hsl(var(--b2) / 0.5);
		border-bottom: 2px solid hsl(var(--b3));
		border-radius: 4px 4px 0 0;
		font-weight: 600;
		font-size: 0.875rem;
		color: hsl(var(--bc) / 0.7);
		position: sticky;
		top: 0;
		z-index: 10;
		backdrop-filter: blur(8px);
	}

	:global(.grid-group-icon) {
		font-size: 1.1rem;
	}

	:global(.grid-group-title) {
		text-transform: uppercase;
		letter-spacing: 0.5px;
		font-size: 0.75rem;
		flex: 1;
	}

	:global(.grid-group-count) {
		font-size: 0.7rem;
		color: hsl(var(--bc) / 0.5);
		font-weight: normal;
	}
</style>
