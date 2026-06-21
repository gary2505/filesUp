<!--
-------------------------------------------------------------------------------
FILE: src/lib/P2/FolderTreePanel.svelte
-------------------------------------------------------------------------------

USED BY:
  - src/lib/layout/tabs/Tab1Layout.svelte (main P2 panel in 3-panel layout)
  - src/lib/layout/tabs/Tab2Layout.svelte (standalone panel view)

PURPOSE:
  Main file browser panel (P2) - the production orchestrator for displaying
  folder contents in a virtualized tree/list/grid view. Handles file operations,
  selection, navigation, context menus, rename, sorting, grouping filters,
  undo/redo, clipboard, and keyboard shortcuts.

TRIGGER:
  - Mounted by Tab1Layout/Tab2Layout when P2 panel is active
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
  UI:               focusTree (was focusTree), forceVirtualLayoutRefresh, captureTreeMetrics,
                    showAccessDeniedPopup, closeAccessDeniedModal, appendNotification
  Inline Toolbar:   handleInlineToolbarAction, handleOpenProperties

REPORT: Main P2 file browser panel orchestrating navigation, selection, file ops, and UI rendering.
-------------------------------------------------------------------------------
-->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import type { TreeNode, FileItem } from '$lib/shared/core-types';
	import { get } from 'svelte/store';
	import { appSettings } from '$lib/features/settings/settings-store';
	import { registerScrollContainer, compareModeCtrl } from '$lib/features/compare/compare-mode-controller.svelte';
	import { compareStore } from '$lib/features/compare/compare-store.svelte';
	const compareModeOn = $derived(compareModeCtrl.compareModeOn);

	// P2 Core
	import {
		tree,
		cmd,
		loadRecursiveItemsSeparated,
		setRootItemsFromSeparated,
		clearRecursiveCache,
		treeModeWarning,
		loadingProgress,
		loadMoreChildren,
		childrenPagination,
		paginationVersion,
		LOAD_AHEAD_ROWS,
		HUGE_FOLDER_THRESHOLD,
		reloadChildrenSorted,
		reloadChildrenFiltered
	} from './store/tree.store';
	import { order, loadMoreItems, resetPagination } from './store/tree.order';
	import * as scheduler from './services/scheduler';
	import * as quietUI from './services/quiet-ui';
	import { suspendThumbLoads, clearThumbnailQueue } from '$lib/folderTree/thumbnail/use-thumbnail';
	import { setCacheLimit } from '$lib/folderTree/thumbnail/thumbnail.types';

	// Stores
	import { sortGroupStore } from '$lib/P2/store/sortGroup.store';
	import { viewState } from '$lib/P2/store/view.store';
	import { folderViewStore } from '$lib/P2/store/folderView.store';
	import { createSelection, activePanelSelectionCount } from '$lib/P2/store/selection.store';
	import { globalSelection } from '$lib/stores/globalSelection.store';
	import { panelStateActions } from '$lib/features/sidepanel/side-panel-store';
	import {
		addBookmark,
		removeBookmark,
		isBookmarked,
		bookmarksStore
	} from '$lib/features/bookmarks/bookmarks-store';
	import { estimatePathsBytesDetailed } from '$lib/P2/parts/sizeEstimator';
	import { showPropertiesDialog as showPropertiesDialogStore } from '$lib/folderTree/properties/folder-properties-store';
	import { deletedItems } from '$lib/shared/deletedItems.store';
	import { activeFilters, clearAllFilters } from '$lib/P2/store/grouping.store';
	import type { GroupColumn } from '$lib/P2/store/grouping.store';
	import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
	import { suppressHoverScans } from '$lib/folderTree/properties/folder-stats-store';
	import { activePanel } from '$lib/features/tabs/active-panel-store';
	import { currentPanelFocus } from '$lib/features/tabs/active-panel-store';
	import { statusBarActions, type SelectionDetails } from '$lib/features/statusbar/statusbar.store';

	// Navigation
	import { navHistory, type PanelId } from '$lib/P2/NavigationHistory/ephemeral';
	import { parentOf, folderName as extractFolderName } from '$lib/P2/NavigationHistory/pathUtils';
	import {
		isEmptyListSpace,
		detectEmptySpaceAction,
		updateEmptyClickStamp,
		type EmptyClickStamp
	} from '$lib/shared/empty-space-detector';

	// Components (lazy loaded)
	import VirtualListHost from '$lib/components/virtual-list-host.svelte';
	import TreeRow from '$lib/P2/parts/TreeRow.svelte';
	import TreeRowDets from '$lib/P2/parts/TreeRowDets.svelte';
	import TableHeaders from '$lib/P2/parts/TableHeaders.svelte';
	import DetailsView from '$lib/P2/parts/DetailsView.svelte';
	import FolderTreeNavBar from '$lib/P2/controls/FolderTreeNavBar.svelte';
	import NotificationToast from '$lib/features/toast/notification-toast.svelte';
	import SelectAllControl from '$lib/folderTree/selection/select-all-control.svelte';
	import SortGroupControl from '$lib/folderTree/controls/sort-group-control.svelte';
	import ContextMenu, {
		type ContextTarget,
		type MenuAction
	} from '$lib/folderTree/contextMenu/ContextMenu.svelte';
	import ExampleZipDialog from '$lib/P2/parts/ExampleZipDialog.svelte';
	import { openGlobalPropertiesDialog } from '$lib/folderTree/properties/global-properties-dialog.store';
	import { openRenameConflictDialog } from '$lib/folderTree/dialogs/rename-conflict-dialog.store';
	import { openRenameErrorDialog } from '$lib/folderTree/dialogs/rename-error-dialog.store';
	import OpsToasts from '$lib/P2/parts/OpsToasts.svelte'; // Progress toasts for file operations
	import { createClipboardShortcutHandler } from '$lib/P2/services/shortcut-glue';

	// File Operations
	import * as fileOps from '$lib/P2/parts/fileOperations';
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
	import { globalClipboard, clearClipboard, getClipboard, removeClipboardItem } from '$lib/features/clipboard/clipboard.store';
	import { showClipboardUpdateModal } from '$lib/features/clipboard/ClipboardUpdateModal.svelte';
	import { canUndo, undoLast, lastAction } from '$lib/P2/parts/undo';
	import { showFolderBadge } from '$lib/P2/parts/folderBadges';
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
	import { createClipboardActions } from '$lib/P2/parts/folderTreePanelClipboard';
	import { createDeleteActions } from '$lib/P2/parts/folderTreePanelDelete';
	import { createNavigationActions } from '$lib/P2/parts/folderTreePanelNavigation';
	import { createDragDropActions } from '$lib/P2/parts/folderTreePanelDragDrop';
	import { createRenameService } from '$lib/P2/parts/renameService';
	import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';
	import { normalizePathId } from '$lib/shared/path-id';
	import { suppressWatcherRefresh } from '$lib/services/fsWatcher';

	// P3 Integration
	import { p3Actions } from '$lib/P3/Preview/stores/p3.store';
	import { p3PreviewPath } from '$lib/P3/Preview/stores/p3.store';
	import { kindOf } from '$lib/P3/Preview/filetypes';

	// Keyboard
	import { makeTreeNavOptionsN } from '$lib/keyboard/panels-nav-glue.normalized';
	import { createTreeKeyHandler } from '$lib/keyboard/key-navigation-helpers';

	// Utils
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { llog } from '$lib/system/logging/llog';
	import { toast } from '$lib/shared/toast';
	import { notifyHint } from '$lib/shared/ui/notify';
	import { sessionActions } from '$lib/system/operations/session-restore';

	const log = createDebugLogger('P2-FolderTreePanel');
	const SCOPE = 'ui' as const;

	// Props
	let {
		panelId = 'P2',
		folderPath = '',
		folderName = '',
		navigationKey = 0,
		onpathChanged,
		onfolderSelected
	}: {
		panelId: PanelId;
		folderPath: string;
		folderName: string;
		navigationKey: number;
		onpathChanged?: (data: { path: string; name: string; displayPath: string }) => void;
		onfolderSelected?: (data: { path: string; name: string; isDirectory: boolean }) => void;
	} = $props();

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
	globalSelection.registerPanel('P2', selection);

	let panelSelectedItems: Set<string> = $state(new Set<string>());
	let hasDeleteEligibleSelection = $state(false);
	let selectionSizeRequestId = 0;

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
	let isRenamingFlag = $derived(renamePath !== null || renameInFlight);
	let contextHit: ContextHit | null = $state(null);
	let contextMenuTarget: ContextTarget | null = $state(null);
	let contextMenuVisible = $state(false);

	// ?? SEARCH: "auto focus panel" - Focus panel when it becomes active for keyboard events
	// Re-focuses the real keyboard target whenever the store marks this panel as active.
	$effect(() => {
		if ($activePanel.currentPanelFocus === panelId && panelRoot && typeof window !== 'undefined') {
			requestAnimationFrame(() => {
				if (panelRoot && !panelRoot.contains(document.activeElement)) {
					// ðŸ” SEARCH: "P2 active focus treeRoot" | "tab to P2 arrows"
					// CRITICAL for next agent: P2 arrow-key navigation is bound to treeRoot, not panelRoot, so active-panel focus restoration must prefer treeRoot or Tab-to-P2 will show the blue border but keyboard navigation will be dead.
					if (treeRoot) {
						focusTree();
					} else {
						panelRoot.focus({ preventScroll: true });
					}
				}
			});
		}
	});
	let contextMenuX = $state(0);
	let contextMenuY = $state(0);

	// Debug: track contextMenuTarget changes
	// $: console.log('[P2] ?? contextMenuTarget changed:', contextMenuTarget);

	// Rename conflict dialog state (pending node/name still needed locally for callbacks)
	let renameConflictPendingNode: TreeNode | null = null;
	let renameConflictPendingName = '';

	let virtualListRef: any = $state(null);
	let virtMountLogged = false; // reset per navigation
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
	let notifications: Array<{ type: 'success' | 'error' | 'info' | 'warning'; message: string }> =
		$state([]);

	// Access denied modal
	let showAccessDeniedModal = $state(false);
	let accessDeniedPath = '';
	let accessDeniedMessage = $state('');

	let treeContainer: HTMLElement | null = null;
	let panelRoot = $state<HTMLElement | null>(null);
	let lastTreeViewMode = '';
	let lastPreviewOpen = false;

	// Sync scroll: register/unregister when compare mode toggles
	$effect(() => {
		if (compareModeCtrl.compareModeOn && treeContainer) {
			registerScrollContainer('P2', treeContainer);
		} else {
			registerScrollContainer('P2', null);
		}
	});

	$effect(() => {
		if (!treeContainer) return;
		const mode = $viewState.mode;
		const previewOpen = $p3PreviewPath != null;
		const modeChanged = mode !== lastTreeViewMode;
		const previewChanged = previewOpen !== lastPreviewOpen;
		const shouldClampHorizontal = mode === 'list' || mode === 'grid' || mode === 'gallery';

		if (shouldClampHorizontal && (modeChanged || previewChanged) && treeContainer.scrollLeft > 0) {
			treeContainer.scrollLeft = 0;
			requestAnimationFrame(() => {
				if (!treeContainer) return;
				if (treeContainer.scrollLeft !== 0) {
					treeContainer.scrollLeft = 0;
				}
			});
		}

		lastTreeViewMode = mode;
		lastPreviewOpen = previewOpen;
	});

	// ðŸ” SEARCH: "virtual row height" - sync with TreeRow per icon size
	let virtualRowHeight = $state($viewState.size === 'xlarge' ? 64 : $viewState.size === 'large' ? 52 : $viewState.size === 'medium' ? 36 : 32);
	$effect(() => {
		virtualRowHeight = $viewState.size === 'xlarge' ? 64 : $viewState.size === 'large' ? 52 : $viewState.size === 'medium' ? 36 : 32;
	});

	// Subscriptions
	let visible = $derived($order.visible);
	let totalAvailable = $derived($order.totalAvailable);
	let hasMoreItems = $derived($order.hasMore);
	// 🔍 SEARCH: "p2-backend-total" | "p2-pagination-version" - backend total + hasMore reactivity
	// CRITICAL for next agent: childrenPagination is a plain Map (NOT reactive); paginationVersion
	//   increments on every childrenPagination.set() so $derived re-runs correctly.
	let backendTotal = $derived((() => { const _v = $paginationVersion; return childrenPagination.get(currentPath)?.total ?? null; })());
	let backendHasMore = $derived((() => { const _v = $paginationVersion; return childrenPagination.get(currentPath)?.hasMore ?? false; })());
	// 🔍 SEARCH: "p2-evicted-offset" - startOffset for VLH when front items are evicted (200K+ folders)
	let evictedOffset = $derived((() => { const _v = $paginationVersion; return childrenPagination.get(currentPath)?.evictedOffset ?? 0; })());
	// CRITICAL for next agent: hasMorePending includes backend hasMore for paginated folders
	let hasMorePending = $derived($order.hasMore || backendHasMore);

	// Infinite scroll: load more when scrolling near bottom
	let lastLoadTime = 0;
	let lastVirtualRangeIndex = -1;
	let lastVirtPageLogTime = 0;
	// 🔍 SEARCH: "p2-virt-range-throttle" - rAF throttle for onVirtualRangeChange
	// CRITICAL for next agent:
	// 1) Without throttle every pixel of scroll fires Svelte reconcile on 120 TreeRowCmp nodes → LONG_TASKs
	// 2) _rafPending coalesces rapid scroll events into one rAF callback (≤16ms cadence)
	// 3) _pendingRangeDetail always holds the LATEST detail so we never process stale data
	let _rafPending = false;
	let _pendingRangeDetail: { firstIndex: number; lastIndex: number; topPad: number; cols: number } | null = null;
	function onVirtualRangeChange(detail: { firstIndex: number; lastIndex: number; topPad: number; cols: number }) {
		_pendingRangeDetail = detail;
		if (_rafPending) return;
		_rafPending = true;
		requestAnimationFrame(() => {
			_rafPending = false;
			const d = _pendingRangeDetail;
			if (d) { _pendingRangeDetail = null; _onVirtualRangeChangeFlushed(d); }
		});
	}
	function _onVirtualRangeChangeFlushed(detail: { firstIndex: number; lastIndex: number; topPad: number; cols: number }) {
const { lastIndex } = detail;
if (!virtMountLogged) {
virtMountLogged = true;
}
if (lastVirtualRangeIndex !== lastIndex) {
lastVirtualRangeIndex = lastIndex;
const now = performance.now();
if (now - lastVirtPageLogTime >= 200) {
lastVirtPageLogTime = now;
// 🔍 SEARCH: "p2-virt-range" - scroll position trace for load-more debug
const pag = childrenPagination.get(currentPath);
const virtCapActive = backendHasMore;
llog('P2T', 'VIRT_RANGE', currentPath, `lastIdx=${lastIndex} loaded=${pag?.loadedCount ?? '?'} total=${pag?.total ?? '?'} hasMore=${pag?.hasMore ?? '?'} backendTotal=${backendTotal} virtCap=${virtCapActive ? flatVisibleNodes.length : 'off'}`);
}
}
// 🔍 SEARCH: "p2-scroll-threshold" - fire backend IPC fetch 96 rows before end of loaded data
// CRITICAL for next agent: threshold must use loadedCount from pagination, NOT flatVisibleNodes.length
const pagination = childrenPagination.get(currentPath);
const loadedCount = pagination?.loadedCount ?? flatVisibleNodes.length;
// 🔍 SEARCH: "p2-overscroll" - lastIndex > loadedCount means user scrolled into unloaded zone (white screen territory)
// CRITICAL for next agent: this fires when virtualCount=backendTotal but items not yet loaded → empty viewport in VLH
if (lastIndex > loadedCount && backendHasMore) {
	llog('P2T', 'OVERSCROLL', currentPath, `lastIdx=${lastIndex} loadedCount=${loadedCount} total=${backendTotal} gap=${lastIndex - loadedCount}`);
}
const threshold = loadedCount - LOAD_AHEAD_ROWS;
if (lastIndex >= threshold) {
// 🔍 SEARCH: "scroll-trigger-guard" - skip redundant trigger when fully loaded
// CRITICAL for next agent: early return prevents redundant SCROLL_TRIGGER on fully-loaded lists
if (!hasMorePending && !backendHasMore) return;
const now = performance.now();
const timeSinceLastLoad = now - lastLoadTime;
llog('P2T', 'SCROLL_TRIGGER', currentPath, `lastIdx=${lastIndex} threshold=${threshold} dt=${timeSinceLastLoad.toFixed(0)}ms hasMorePending=${hasMorePending} backendHasMore=${backendHasMore}`);
lastLoadTime = now;
// JS-side pagination: increase visible window
if (hasMorePending) {
loadMoreItems();
}
// 🔍 SEARCH: "p2-pagination-state" - backend pagination: fetch next IPC chunk
// CRITICAL for next agent:
// 1) guard backendHasMoreNow — prevents phantom LOAD_MORE_CALL when hasMore=false
// 2) 500ms cooldown prevents duplicate IPC calls during fast scroll (12× READDIR_MORE_SKIP)
// 3) rAF throttle on onVirtualRangeChange already reduces frequency; this is a safety net
const rootId = $tree.root;
const backendHasMoreNow = childrenPagination.get(currentPath)?.hasMore ?? false;
if (rootId && backendHasMoreNow && timeSinceLastLoad >= 500) {
llog('P2T', 'LOAD_MORE_CALL', currentPath, `rootId=${rootId}`);
loadMoreChildren(rootId);
}
}
}
	let nodes = $derived($tree.nodes);
	let treeSelection = $derived($tree.selection);
	let expanded = $derived($tree.expanded);
	let targetIsExpanded = $state(false);

	let filterIsOnlyFiles = false; // Track isOnlyFiles state from grouping filters

	// ? Filter out deleted items (optimistic delete overlay)
	// Tier 1: Items stay in tree structure but hidden via overlay
	// Undo instantly removes overlay (no refresh needed)
	// Tier 2/3: Use traditional refresh approach (not overlay)
	let visibleFiltered = $derived(
		visible.filter((uid) => {
			const node = nodes[uid];
			if (!node) return true;
			return !deletedItems.isDeleted(node.item.path, $deletedItems);
		})
	);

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
				// Match name against bucket ranges (matches getGroupInfo in tree.sort-index.ts)
				const firstChar = itemName.trim().charAt(0).toUpperCase();
				const charCode = firstChar.charCodeAt(0);
				let matchFound = false;

				for (const bucketId of bucketIds) {
					// NEW ranges: A-D, E-H, I-L, M-P, Q-T, U-Z (matches insertGroupHeaders)
					if (bucketId === 'A-D' && charCode >= 65 && charCode <= 68) {
						matchFound = true;
						break;
					}
					if (bucketId === 'E-H' && charCode >= 69 && charCode <= 72) {
						matchFound = true;
						break;
					}
					if (bucketId === 'I-L' && charCode >= 73 && charCode <= 76) {
						matchFound = true;
						break;
					}
					if (bucketId === 'M-P' && charCode >= 77 && charCode <= 80) {
						matchFound = true;
						break;
					}
					if (bucketId === 'Q-T' && charCode >= 81 && charCode <= 84) {
						matchFound = true;
						break;
					}
					if (bucketId === 'U-Z' && charCode >= 85 && charCode <= 90) {
						matchFound = true;
						break;
					}
					if (bucketId === '0-9' && firstChar >= '0' && firstChar <= '9') {
						matchFound = true;
						break;
					}
					if (
						bucketId === 'other' &&
						!(charCode >= 65 && charCode <= 90) &&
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

				// console.log('[P2] ?? SIZE FILTER CHECK:', { name: node.item.name, isDirectory: node.item.is_directory, size: itemSize, sizeType: typeof itemSize, bucketIds: Array.from(bucketIds) });

				// Folders without calculated size
				if (node.item.is_directory && (itemSize === null || itemSize === undefined)) {
					// console.log('[P2] ?? ? Folder with no size, checking unspecified bucket');
					// Skip if unspecified bucket is not selected
					if (!bucketIds.has('unspecified')) {
						// console.log('[P2] ?? ? REJECTED: unspecified not selected');
						return false;
					}
					// console.log('[P2] ?? ? ACCEPTED: unspecified selected');
					continue;
				}

				// Files should always have size
				if (itemSize === null || itemSize === undefined) {
					// console.log('[P2] ?? ? Item with no size, checking unspecified');
					if (!bucketIds.has('unspecified')) {
						// console.log('[P2] ?? ? REJECTED: unspecified not selected');
						return false;
					}
					// console.log('[P2] ?? ? ACCEPTED: unspecified selected');
					continue;
				}

				const KB = 1024;
				const MB = 1024 * KB;
				const GB = 1024 * MB;

				let itemBucket = 'unspecified';
				if (itemSize === 0) {
					itemBucket = 'empty';
				} else if (itemSize < 10 * KB) {
					itemBucket = 'tiny';
				} else if (itemSize < 100 * KB) {
					itemBucket = 'small';
				} else if (itemSize < 1 * MB) {
					itemBucket = 'medium';
				} else if (itemSize < 16 * MB) {
					itemBucket = 'large';
				} else if (itemSize < 128 * MB) {
					itemBucket = 'veryLarge';
				} else if (itemSize < 1 * GB) {
					itemBucket = 'huge';
				} else {
					itemBucket = 'massive';
				}

				// console.log('[P2] ?? ? Calculated bucket:', itemBucket);

				if (!bucketIds.has(itemBucket)) {
					// console.log('[P2] ?? ? REJECTED: bucket not selected');
					return false;
				}
				// console.log('[P2] ?? ? ACCEPTED: bucket selected');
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
	let visibleGroupFiltered = $derived.by(() => {
		const filters = $activeFilters;
		const onlyFiles = filterIsOnlyFiles;
		const isGroupMode = $sortGroupStore.mode === 'group';
		const showFiles = $sortGroupStore.groupShowFiles;
		const showFolders = $sortGroupStore.groupShowFolders;

		const hasGroupingFilters = filters.size > 0 || onlyFiles;
		const hasTypeFilter = isGroupMode && (!showFiles || !showFolders);

		if (!hasGroupingFilters && !hasTypeFilter) {
			return visibleFiltered;
		}

		return visibleFiltered.filter((uid) => {
			const node = nodes[uid];
			if (!node) return true;
			if ((node.item as any).is_group_header || (node.item as any).kind === 'group') return true;

			if (isGroupMode) {
				const isDirectory = node.item.is_directory;
				if (isDirectory && !showFolders) return false;
				if (!isDirectory && !showFiles) return false;
			}

			return matchesGroupingFilters(node, filters, onlyFiles);
		});
	});

	// ?? +Tree Mode: Load recursive items when groupRecursive is enabled
	let recursiveLoading = false;
	let lastRecursivePath = '';
	let lastRecursiveState = false;

	$effect(() => {
		const isGroupMode = $sortGroupStore.mode === 'group';
		const isRecursive = $sortGroupStore.groupRecursive;
		const path = currentPath;

		// Only trigger when switching TO recursive mode or when path changes while in recursive mode
		if (isGroupMode && isRecursive && path) {
			const stateChanged = lastRecursiveState !== isRecursive || lastRecursivePath !== path;

			if (stateChanged && !recursiveLoading) {
				lastRecursiveState = isRecursive;
				lastRecursivePath = path;
				recursiveLoading = true;

				// console.log('[P2] ?? +Tree mode activated, loading recursive items:', path);

				loadRecursiveItemsSeparated(path)
					.then(async (result) => {
						// console.log('[P2] ?? Loaded', result.totalCount, 'recursive items (folders:', result.folders.length, ', files:', result.files.length + ')');

						// Get current sort settings from store
						const storeState = $sortGroupStore;
						const sortSettings = {
							sortKey: storeState.sortKey,
							direction: storeState.direction,
							groupKey: storeState.groupKey || 'none',
							mode: storeState.mode || 'sort',
							foldersFirst: true,
							caseInsensitive: true,
							groupShowFolders: storeState.groupShowFolders ?? true,
							groupShowFiles: storeState.groupShowFiles ?? true
						};

						await setRootItemsFromSeparated(result.folders, result.files, sortSettings);
						recursiveLoading = false;

						// Log state after update
						// setTimeout(() => {
						// console.log('[P2] ?? After setRootItemsFromSeparated:', { visibleCount: visible.length, nodesCount: Object.keys(nodes).length });
						// }, 100);
					})
					.catch((err) => {
						console.error('[P2] ?? Failed to load recursive items:', err);
						recursiveLoading = false;
					});
			}
		} else if (!isRecursive && lastRecursiveState) {
			// Switched OFF +Tree mode - reload normal items
			console.log('[P2] ?? +Tree mode deactivated, reloading normal items');
			lastRecursiveState = false;
			lastRecursivePath = '';
			clearRecursiveCache();
			treeModeWarning.set(null); // Clear any limit warning

			// Trigger a refresh to reload normal items
			if (currentPath) {
				cmd.initRoot(currentPath);
			}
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

	// ðŸ” SEARCH: "level-cache" - cache computed levels per UID; cleared on path change
	// calculateLevel is O(1) but called for every item every rebuild â€” cache avoids redundant calls
	let levelCache = new Map<string, number>();
	let levelCachePath = '';

	// 🔍 SEARCH: "row-dto-cache" - memoize row DTOs by uid to preserve object identity for unchanged nodes
	type RowDto = TreeNode & { _level: number; _cachedStats: any };
	let rowDtoCache = new Map<string, { nodeRef: TreeNode; level: number; statsRef: any; dto: RowDto }>();
	let rowDtoCachePath = '';

	// Flat list memoization: prevent rebuilding for identical inputs
	let memoKey = '';
	let memoResult: Array<TreeNode & { _level: number }> | null = null;

	// ðŸ”§ FIX: Microtask debounce for version changes (prevents triple rebuild)
	let pendingRebuild: { visibleKey: string; nodesVersion: number; refreshToken: number; deletedCount: number; groupFilterCount: number } | null = null;
	let rebuildScheduled = false;

	function scheduleRebuild(params: typeof pendingRebuild) {
		if (!params) return;
		pendingRebuild = params;
		if (!rebuildScheduled) {
			rebuildScheduled = true;
			queueMicrotask(executeRebuild);
		} else {
			//llog('P2-Rebuild', 'REBUILD_BATCHED', 'already scheduled');
		}
	}

	function executeRebuild() {
		rebuildScheduled = false;
		if (!pendingRebuild || !$tree.root) {
			//llog('P2-Rebuild', 'EXECUTE_REBUILD_SKIP', `pending=${!!pendingRebuild} root=${!!$tree.root} path=${currentPath}`);
			return;
		}
		// 🔍 SEARCH: "p2-rebuild-pre-data-guard" - skip rebuild before IPC returns first batch
		// CRITICAL for next agent: childrenPagination.has(currentPath) is false until loadChildren() fires;
		// without this guard, version=1 triggers an empty rebuild 2000+ms before READDIR_DONE
		if (visibleGroupFiltered.length === 0 && !childrenPagination.has(currentPath)) {
			llog('P2T', 'REBUILD_SKIP_NO_DATA', currentPath, 'childrenPagination empty — IPC not returned yet');
			return;
		}
		// 🔍 SEARCH: "p2-rebuild-trace" - trace rebuild entry for freeze diagnosis
		llog('P2T', 'REBUILD_START', currentPath, `chunkAppend=${$tree.lastUpdateWasChunkAppend} vgfLen=${visibleGroupFiltered.length}`);
		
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
			//llog('P2-Rebuild', 'FLAT_LIST_SKIP_BATCHED', `v=${nodesVersion} (no changes after batching)`);
			return;
		}

		// ðŸ”§ FIX: Skip empty rebuild - no point building an empty list, wait for children
		if (visibleGroupFiltered.length === 0 && !changes.refreshToken && !changes.deletedCount) {
			// Update tracking so next rebuild with data detects the change
			lastNodesVersion = nodesVersion;
			lastListRefreshTokenApplied = refreshToken;
			// ðŸ”¥ FIX: Clear flatVisibleNodes to show "No items" instead of stale data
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
			const newFlatNodes = buildFlatVisibleNodes(visibleGroupFiltered, nodes);
			const flatListBuildDuration = Math.round(performance.now() - flatListBuildStart);
			memoKey = newMemoKey;
			memoResult = newFlatNodes;
			// 🔍 SEARCH: "p2-rebuild-trace" - log build duration for freeze diagnosis
			llog('P2T', 'REBUILD_DONE', currentPath, `dt=${flatListBuildDuration}ms items=${newFlatNodes.length} chunkAppend=${$tree.lastUpdateWasChunkAppend}`);

			// 🔍 SEARCH: "p2-chunk-mc" - MessageChannel yields browser paint before Svelte reconciliation
			// CRITICAL for next agent: rAF blocked paint because Svelte flushes synchronously within rAF callback;
			// MessageChannel fires as a macrotask AFTER the browser gets a chance to paint the current frame.
			// Intent: yield one paint frame before 137+ TreeRowCmp DOM updates → eliminates white-screen freeze.
			if ($tree.lastUpdateWasChunkAppend) {
				// 🔍 SEARCH: "p2-chunk-append-stagger" - stagger chunk appends same as initial load
				// CRITICAL for next agent:
				// 1) Without stagger, 256→512 diff causes 399ms+297ms LONG_TASKs (all new DOM nodes)
				// 2) First MC writes slice(0, INITIAL_BATCH) of the NEW full array — VLH diffs only that slice
				// 3) Second MC writes the full newFlatNodes — remaining new rows mount in separate macrotask
				const INITIAL_BATCH = 60;
				if (newFlatNodes.length - flatVisibleNodes.length > INITIAL_BATCH) {
					const firstBatch = newFlatNodes.slice(0, flatVisibleNodes.length + INITIAL_BATCH);
					const _ch = new MessageChannel();
					_ch.port1.onmessage = () => {
						llog('P2T', 'CHUNK_MC_FIRE', currentPath, `items=${firstBatch.length} (batch1 of ${newFlatNodes.length})`);
						flatVisibleNodes = firstBatch;
						const _ch2 = new MessageChannel();
						_ch2.port1.onmessage = () => {
							llog('P2T', 'CHUNK_MC_FIRE2', currentPath, `items=${newFlatNodes.length}`);
							flatVisibleNodes = newFlatNodes;
						};
						_ch2.port2.postMessage(null);
					};
					_ch.port2.postMessage(null);
				} else {
					const _ch = new MessageChannel();
					_ch.port1.onmessage = () => {
						llog('P2T', 'CHUNK_MC_FIRE', currentPath, `items=${newFlatNodes.length}`);
						flatVisibleNodes = newFlatNodes;
					};
					_ch.port2.postMessage(null);
				}
			} else {
				// 🔍 SEARCH: "p2-initial-mount-stagger" - split non-chunk-append render into 2 batches
				// CRITICAL for next agent:
				// 1) First MC write mounts INITIAL_BATCH rows (fast ~60ms); second MC mounts the rest
				// 2) renderKey changes synchronously below → VLH remounts with first batch already set
				// 3) Do NOT collapse into one write — that causes 519ms LONG_TASK for 120 rows
				const INITIAL_BATCH = 60;
				if (newFlatNodes.length > INITIAL_BATCH) {
					flatVisibleNodes = newFlatNodes.slice(0, INITIAL_BATCH);
					const _ch2 = new MessageChannel();
					_ch2.port1.onmessage = () => {
						llog('P2T', 'STAGGER_MC_FIRE', currentPath, `items=${newFlatNodes.length}`);
						flatVisibleNodes = newFlatNodes;
					};
					_ch2.port2.postMessage(null);
				} else {
					flatVisibleNodes = newFlatNodes;
				}
			}

			log.debug(SCOPE, 'flatlist.built', 'Built flat list', {
				inputCount: visibleGroupFiltered.length,
				outputCount: newFlatNodes.length,
				currentPath: currentPath
			});
		}

		// 🔍 SEARCH: "p2-chunk-append-flag" - skip renderKey reset when version bump is a chunk append
		// CRITICAL for next agent: renderKey change destroys VirtualListHost and resets scrollTop
		if (!$tree.lastUpdateWasChunkAppend) {
			renderKey = `${nodesVersion}-${visibleGroupFiltered.length}-${refreshToken}-${deletedCount}-${groupFilterCount}`;
			llog('P2T', 'RENDER_KEY_CHANGED', currentPath, `key=${renderKey}`);
		} else {
			llog('P2T', 'RENDER_KEY_SKIPPED', currentPath, `chunkAppend=true key=${renderKey}`);
		}
	}

	// Auto-recompare: when filesystem changes while compare mode is active,
	// re-run the comparison so create/delete/rename/paste are reflected.
	let _lastRecompareSignal = '';
	$effect(() => {
		if (!compareModeCtrl.compareModeActive) return;
		const signal = `${$tree.version || 0}|${listRefreshToken}|${$deletedItems.size}`;
		if (_lastRecompareSignal && signal !== _lastRecompareSignal) {
			compareStore.scheduleRecompare();
		}
		_lastRecompareSignal = signal;
	});

	// ðŸ”§ FIX: Early-exit memoization to skip scheduleRebuild when nothing changed
	let _lastRebuildKey = '';

	$effect(() => {
		const visibleKey = visibleGroupFiltered.join(',');
		const nodesVersion = $tree.version || 0;
		const refreshToken = listRefreshToken;
		const deletedCount = $deletedItems.size; // Track deleted items changes
		const groupFilterCount = $activeFilters.size; // Track grouping filter changes

		// Skip rebuild if tree root not initialized yet (prevent empty mount rebuild)
		if ($tree.root) {
			// ðŸ”§ FIX: Early-exit if nothing changed (prevents wasted scheduleRebuild calls)
			const rebuildKey = `${visibleKey}|${nodesVersion}|${refreshToken}|${deletedCount}|${groupFilterCount}`;
			if (rebuildKey !== _lastRebuildKey) {
				_lastRebuildKey = rebuildKey;
				scheduleRebuild({ visibleKey, nodesVersion, refreshToken, deletedCount, groupFilterCount });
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

		// Skip grid rebuild if tree root not initialized yet
		if ($tree.root && flatVisibleNodes.length > 0) {
			const flatKeyChanged = flatKey !== lastFlatNodesForGrid;
			const tokenChanged = refreshToken !== lastGridRefreshTokenApplied;
			
			// âœ… FIX: Only rebuild when data actually changes (flatKeyChanged=true)
			// Skip rebuild when only token changed (rename operation) - props update automatically
			if (flatKeyChanged) {
			const gridBuildStart = performance.now();
			if (Math.random() < 0.05) {
				// console.log('[P2] ?? gridItems rebuild triggered:', { viewMode: $viewState.mode, keyChanged: flatKeyChanged, tokenChanged, nodeCount: flatVisibleNodes.length, refreshToken });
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
			const gridBuildDuration = Math.round(performance.now() - gridBuildStart);
		} else if (tokenChanged) {
			// Token changed but data is same - just update tracker, skip rebuild
			lastGridRefreshTokenApplied = refreshToken;
		}
		}
	});

	// Log view state changes (reduced noise)
	let lastLoggedViewMode = '';
	$effect(() => {
		if (typeof window !== 'undefined') {
		const viewKey = `${$viewState.mode}:${$viewState.size}`;
		if (!lastLoggedViewMode) {
			// Immediate log - don't block on session load
			queueMicrotask(() => {
				//'P2-View', 'VIEW_REACTIVE_INIT', `mode=${$viewState.mode} size=${$viewState.size}`);
			});
			lastLoggedViewMode = viewKey;
		} else if (viewKey !== lastLoggedViewMode) {
			lastLoggedViewMode = viewKey;
			// ?? SEARCH: "restore focus on view mode change" - Restore focus when switching view modes
			// tick() waits for Svelte DOM reconciliation, then rAF ensures layout is painted
			tick().then(() => requestAnimationFrame(() => {
				focusTree();
			}));
		}
		}
	});

	function buildFlatVisibleNodes(
		visibleIds: string[],
		nodesMap: Record<string, TreeNode>
	): Array<TreeNode & { _level: number }> {
		// ðŸ” SEARCH: "level-cache" - clear level cache when root path changes
		if (levelCachePath !== currentPath) {
			levelCache.clear();
			levelCachePath = currentPath;
		}
		if (rowDtoCachePath !== currentPath) {
			rowDtoCache.clear();
			rowDtoCachePath = currentPath;
		}

		// ? GPT5: Build levels map first (no node mutation), using cache to avoid redundant calls
		const levelByUid = new Map<string, number>();
		visibleIds.forEach((uid) => {
			const node = nodesMap[uid];
			if (node) {
				if (!levelCache.has(uid)) {
					levelCache.set(uid, calculateLevel(node, nodesMap));
				}
				levelByUid.set(uid, levelCache.get(uid)!);
			}
		});

		// 🔍 SEARCH: "row-dto-cache" - return SAME object if node/level/stats unchanged
		// CRITICAL for next agent: preserving object identity for unchanged rows means Svelte
		// skips TreeRowCmp reconciliation for those rows — only new rows incur DOM work.
		const result = visibleIds
			.map((uid) => {
				const node = nodesMap[uid];
				if (!node) return null;

				const level = levelByUid.get(uid) || 1;
				const cachedStats = node.item.is_directory ? getFolderStatsCached(node.item.path) : null;

				const cached = rowDtoCache.get(uid);
				if (cached && cached.nodeRef === node && cached.level === level && cached.statsRef === cachedStats) {
					return cached.dto;
				}

				const dto = { ...node, _level: level, _cachedStats: cachedStats } as RowDto;
				rowDtoCache.set(uid, { nodeRef: node, level, statsRef: cachedStats, dto });
				return dto;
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

	// ðŸ” SEARCH: "live tree node lookup" - use store state for freshly expanded nodes because
	// flatVisible/path caches lag one reactive turn behind cmd.toggleExpand().
	// CRITICAL for next agent: first-expand checkbox sync must read from the live tree store,
	// not from flatVisibleNodes/getNodeFromCache, or the first load sees exp=0 kids=0.
	function getLiveTreeNode(nodePath: string, nodeUid?: string | null): TreeNode | undefined {
		const treeState = get(tree);
		if (nodeUid) {
			const byUid = treeState.nodes[nodeUid];
			if (byUid?.item?.path === nodePath) return byUid;
		}

		const normalizedId = normalizePathId(nodePath);
		return Object.values(treeState.nodes).find((candidate) => {
			const candidatePath = candidate?.item?.path;
			return candidatePath ? normalizePathId(candidatePath) === normalizedId : false;
		});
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
			console.log('[P2] ?? refreshCurrentView called, refreshing:', currentPath);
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
			// ? Fallback: If no checkbox selections, use focusedId
			if (current?.selected && current.selected.size > 0) {
				const paths = Array.from(current.selected).filter((path) => !path.startsWith('-'));
				return paths;
			}
			return current?.focusedId ? [current.focusedId] : [];
		},
		clearSelection: () => {
			selection.clear();
			// console.log('[P2] Selection cleared');
		},
		getCurrentPath: () => currentPath,
		getCurrentFolderName: () => currentFolderName,
		refreshCurrentPath: () => navigateTo(currentPath, currentFolderName, true),
		getNodeFromCache,
		getVisibleIds: () => visibleGroupFiltered,
		getFocusedId: () => get(selection)?.focusedId ?? null,
		setFocusedId: (id: string | null) => selection.setFocusedId(id),
		onPostDeleteFocusChange: (id: string | null) => {
			if (!id) {
				p3Actions.syncPreviewPath(null, 'P2');
				return;
			}

			const node = getNodeFromCache(id);
			if (node?.item?.is_directory) {
				p3Actions.syncPreviewPath(null, 'P2');
				return;
			}

			p3Actions.syncPreviewPath(node?.item?.path ?? null, 'P2');
		}
	});

	const { goUp, handleBreadcrumbNavigate } = createNavigationActions({
		navigateTo,
		extractFolderName,
		getCurrentPath: () => currentPath
	});

	// ?? Drag-and-Drop Actions (Tier System via Clipboard)
	const dragDropActions = createDragDropActions({
		clipboardActions,
		getSelectionPaths: () => Array.from($selection.selected),
		logger: log,
		logScope: SCOPE
	});

	// Wrap handlers with logging
	const handleRowDrop = (e: any) => {
		console.log('?? [P2 FolderTreePanel] handleRowDrop called', e);
		return dragDropActions.handleRowDrop(e);
	};

	const handleGridDragStart = (e: any) => {
		console.log('?? [P2 FolderTreePanel] handleGridDragStart called', e);
		return dragDropActions.handleGridDragStart(e);
	};

	const handleGridDrop = (e: any) => {
		console.log('?? [P2 FolderTreePanel] handleGridDrop called', e);
		return dragDropActions.handleGridDrop(e);
	};

	// ?? SEARCH: "grid rename wrapper" - Wrapper for grid view rename events
	// ThumbGrid dispatches { path, newName } but handleRenameCommit expects { node, newName }
	function handleGridRenameCommit(detail: { path: string; newName: string }) {
		const { path, newName } = detail;
		if (!path || !newName) return;

		const node = getNodeFromCache(path);
		if (!node) {
			console.warn('[P2] ?? Grid rename: Node not found for path:', path);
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
			console.warn('[P2] ?? Grid rename cancel: Node not found for path:', path);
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

	// ===== Hierarchical Selection Functions (Rule 2: 3-state checkboxes) =====

	// ?? SEARCH: "descendant paths recursion" - Get all descendant paths with cycle protection
	function getAllDescendantPaths(
		node: TreeNode,
		accumulator: string[] = [],
		visited: Set<string> = new Set()
	): string[] {
		const nodeId = node.item.path;
		if (visited.has(nodeId)) return accumulator; // Prevent circular recursion
		visited.add(nodeId);

		if (node.children) {
			for (const child of node.children) {
				accumulator.push(child.item.path);
				getAllDescendantPaths(child, accumulator, visited);
			}
		}
		return accumulator;
	}

	// ?? SEARCH: "tri-state memoization" - compute tri-state from live selection
	// NOTE: Cache removed â€” was causing stale results due to $effect ordering race
	//       (TreeRowDets $effect could read cached value before version-bump $effect ran)

	// Get tri-state for a parent node based on children selection
	function getParentTriState(node: TreeNode): 'checked' | 'mixed' | 'unchecked' {
		const currentSelection = get(selection);
		const path = node.item.path;

		let result: 'checked' | 'mixed' | 'unchecked';

		// Check partition state first
		if (currentSelection.partitioned.has(path)) {
			result = 'mixed';
		}
		// Check if fully selected
		else if (currentSelection.selected.has(path)) {
			result = 'checked';
		}
		// Check if any children are selected (makes it mixed)
		else if (node.children && node.children.length > 0) {
			const hasSelectedChild = node.children.some(
				(child) =>
					child?.item?.path && (
					currentSelection.selected.has(child.item.path) ||
					currentSelection.partitioned.has(child.item.path))
			);
			result = hasSelectedChild ? 'mixed' : 'unchecked';
		} else {
			result = 'unchecked';
		}

		// Log unexpected non-checked for folders with children ONLY when selection is active
		if (result !== 'checked' && node.children && node.children.length > 0 && currentSelection.selected.size > 0) {
			/* LLOG-T:FX1:start */
			llog(
				'P2',
				'TS',
				path,
				`T:FX1 tri=${result} kids=${node.children.length} sel=${currentSelection.selected.has(path) ? 1 : 0} part=${currentSelection.partitioned.has(path) ? 1 : 0}`
			);
			/* LLOG-T:FX1:end */
		}

		return result;
	}

	// ðŸ” SEARCH: clipboard-update-on-uncheck â€” show modal when unchecked item was in clipboard
	function checkClipboardOnUncheck(nodePath: string, nodeKind: 'folder' | 'file') {
		const clip = getClipboard();
		if (!clip.items.length) {
			return;
		}
		const clipPathsLower = new Set(clip.items.map((i) => i.path.toLowerCase()));
		if (!clipPathsLower.has(nodePath.toLowerCase())) return;

		const pref = get(appSettings).clipboardUpdateOnUnselect ?? 'ask';
		if (pref === 'keep') return;
		if (pref === 'remove') {
			removeClipboardItem(nodePath);
			return;
		}
		// 'ask'
		showClipboardUpdateModal([{ path: nodePath, kind: nodeKind }]);
	}

	// Toggle hierarchical selection (checkbox click on folder)
	function toggleHierarchicalSelection(nodePath: string) {
		let node = getNodeFromCache(nodePath);
		if (!node) {
			// Fallback: search flatVisibleNodes (cache may be stale after expand)
			node = flatVisibleNodes.find((n) => n.item.path === nodePath) ?? undefined;
		}
		if (!node) {
			// Last resort: just do a simple toggle since hierarchical failed
			selection.toggle(nodePath, true);
			return;
		}

		const children = getAllDescendantPaths(node);
		const currentState = getParentTriState(node);


		if (currentState === 'checked') {
			selection.unselectWithChildren(nodePath, children);
			// ðŸ” SEARCH: clipboard-update-on-uncheck
			checkClipboardOnUncheck(nodePath, node.item.is_directory ? 'folder' : 'file');
			updateParentStatesUpward(nodePath);
		} else {
			selection.selectWithChildren(nodePath, children);
			updateParentStatesUpward(nodePath);
		}
	}

	// ðŸ” SEARCH: "expand selected folder sync" - when a checked folder is expanded for the
	// first time, newly loaded descendants must inherit the checked state immediately.
	// CRITICAL for next agent: only sync fully checked folders here; partitioned folders must
	// keep unchecked children unchecked after collapse/re-expand.
	function syncExpandedFolderSelection(nodePath: string, nodeUid?: string | null) {
		const currentSelection = get(selection);
		/* LLOG-T:FX1:start */
		llog(
			'P2',
			'SX',
			nodePath,
			`T:FX1 enter sel=${currentSelection.selected.has(nodePath) ? 1 : 0} part=${currentSelection.partitioned.has(nodePath) ? 1 : 0}`
		);
		/* LLOG-T:FX1:end */
		if (
			!currentSelection.selected.has(nodePath) ||
			currentSelection.partitioned.has(nodePath)
		) {
			/* LLOG-T:FX1:start */
			llog(
				'P2',
				'SX',
				nodePath,
				`T:FX1 skip precond`
			);
			/* LLOG-T:FX1:end */
			return;
		}

		let node = getLiveTreeNode(nodePath, nodeUid ?? null);
		if (!node) node = getNodeFromCache(nodePath);
		if (!node) node = flatVisibleNodes.find((candidate) => candidate.item.path === nodePath);
		if (!node) {
			/* LLOG-T:FX1:start */
			llog('P2', 'SX', nodePath, 'T:FX1 skip no-node');
			/* LLOG-T:FX1:end */
			return;
		}

		const loadedDescendants = getAllDescendantPaths(node);
		/* LLOG-T:FX1:start */
		llog(
			'P2',
			'SX',
			nodePath,
			`T:FX1 nodeExp=${node.expanded ? 1 : 0} kids=${node.children?.length ?? 0} desc=${loadedDescendants.length}`
		);
		/* LLOG-T:FX1:end */
		if (loadedDescendants.length === 0) {
			/* LLOG-T:FX1:start */
			llog('P2', 'SX', nodePath, 'T:FX1 skip no-desc');
			/* LLOG-T:FX1:end */
			return;
		}

		selection.selectWithChildren(nodePath, loadedDescendants);
		const nextSelection = get(selection);
		/* LLOG-T:FX1:start */
		llog(
			'P2',
			'SX',
			nodePath,
			`T:FX1 apply sel=${nextSelection.selected.size} part=${nextSelection.partitioned.size} desc1=${loadedDescendants[0] ?? '-'}`
		);
		/* LLOG-T:FX1:end */
	}

	// Update parent states when child selection changes
	function updateParentStatesUpward(childPath: string) {
		// console.log('[Selection] ?? updateParentStatesUpward START:', { childPath });

		// Find parent by path manipulation
		const parentPath = childPath.split(/[\\/]/).slice(0, -1).join('\\');
		// console.log('[Selection] ?? Calculated parent path:', { childPath, parentPath });

		if (!parentPath) {
			// console.log('[Selection] ?? No parent path - reached root, stopping');
			return;
		}

		// Use getNodeFromCache to find parent by path
		const parentNode = getNodeFromCache(parentPath);
		console.log('[Selection] ?? Parent node lookup:', {
			parentPath,
			found: !!parentNode,
			hasChildren: !!parentNode?.children,
			childrenCount: parentNode?.children?.length || 0
		});

		if (!parentNode || !parentNode.children || parentNode.children.length === 0) {
			console.log('[Selection] ?? Parent not found or has no children, stopping');
			return;
		}

		// Get FRESH selection state after any updates
		const currentSelection = get(selection);
		console.log('[Selection] ?? Current selection state:', {
			selectedCount: currentSelection.selected.size,
			partitionedCount: currentSelection.partitioned.size,
			selectedPaths: Array.from(currentSelection.selected),
			partitionedPaths: Array.from(currentSelection.partitioned)
		});

		// Log all children
		console.log(
			'[Selection] ?? Parent children:',
			parentNode.children.map((c) => ({
				path: c.item.path,
				isSelected: currentSelection.selected.has(c.item.path),
				isPartitioned: currentSelection.partitioned.has(c.item.path)
			}))
		);

		// Check if all children are selected
		const allChildrenSelected = parentNode.children.every((child) =>
			currentSelection.selected.has(child.item.path)
		);

		// Check if any children are selected or partitioned
		const someChildrenSelected = parentNode.children.some(
			(child) =>
				currentSelection.selected.has(child.item.path) ||
				currentSelection.partitioned.has(child.item.path)
		);

		console.log('[Selection] ?? Parent state check:', {
			parentPath,
			allChildrenSelected,
			someChildrenSelected,
			childrenCount: parentNode.children.length,
			parentCurrentlySelected: currentSelection.selected.has(parentPath),
			parentCurrentlyPartitioned: currentSelection.partitioned.has(parentPath)
		});

		if (allChildrenSelected) {
			// All children selected ? mark parent as fully checked
			console.log('[Selection] ?? ACTION: All children selected ? marking parent as CHECKED');
			selection.clearPartition(parentPath);
			selection.add(parentPath, false);
			console.log('[Selection] ? Parent fully checked');
		} else if (someChildrenSelected) {
			// Some children selected ? mark parent as partition
			console.log('[Selection] ?? ACTION: Some children selected ? marking parent as PARTITION');
			selection.markAsPartitioned(parentPath);
			console.log('[Selection] ? Parent marked as partition');
		} else {
			// No children selected ? clear parent completely
			console.log('[Selection] ?? ACTION: No children selected ? clearing parent');
			selection.clearPartition(parentPath);
			selection.remove(parentPath);
			console.log('[Selection] ? Parent cleared');
		}

		// Recursively update grandparent
		console.log('[Selection] ?? Recursing to grandparent');
		updateParentStatesUpward(parentPath);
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
					'P2',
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
					'P2',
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
		focusTree: focusTree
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

		// Count path depth relative to root â€” O(1), no cache dependency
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
		if (!treeContainer) {
			console.log('[P2] ?? Tree metrics', { label, ready: false });
			return;
		}

		const firstRow = treeContainer.querySelector<HTMLElement>('.tree-row');
		const rowHeightActual = firstRow ? firstRow.getBoundingClientRect().height : null;

		if (rowHeightActual && Math.abs(rowHeightActual - virtualRowHeight) >= 1) {
			const nextHeight = Math.max(24, Math.round(rowHeightActual));
			console.log('[P2] ?? Row height mismatch detected, updating virtual height', {
				previous: virtualRowHeight,
				actual: rowHeightActual,
				next: nextHeight
			});
			virtualRowHeight = nextHeight;
			if (typeof virtualListRef?.recompute === 'function') {
				virtualListRef.recompute();
			} else {
				forceVirtualLayoutRefresh();
			}
		}

		console.log('[P2] ?? Tree metrics', {
			label,
			clientHeight: treeContainer.clientHeight,
			scrollHeight: treeContainer.scrollHeight,
			virtualScrollTop: virtualListRef?.scrollTop ?? null,
			itemCount: flatVisibleNodes.length,
			rowHeightConfigured: virtualRowHeight,
			rowHeightActual
		});
	}

	function snapshotSelectionPaths(): string[] {
		const state = get(selection);
		const paths = Array.from(state.selected);
		const partitionMarkers = Array.from(state.partitioned).map((p) => '-' + p);

		// Return partition markers + selected paths
		// Backend will skip "-" prefixed paths (they're metadata)
		const result = [...partitionMarkers, ...paths];

		console.log('[P2] Snapshot selection:', {
			selected: paths.length,
			partitioned: partitionMarkers.length,
			total: result.length
		});

		return result;
	}

	function toggleAllVisibleSelection() {
		const paths = flatVisibleNodes.map((n) => n.item.path);
		if (paths.length === 0) {
			return;
		}

		const state = get(selection);
		const allSelected = paths.every((path) => state.selected.has(path));


		suspendThumbLoads(true);
		if (allSelected) {
			selection.clear();
		} else {
			selection.selectAll(paths);
		}
		// Resume after one frame to let grid rebuild
		requestAnimationFrame(() => suspendThumbLoads(false));
	}

	function isEditableTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el || typeof el.closest !== 'function') return false;
		return !!el.closest(
			'input, textarea, [contenteditable=""], [contenteditable="true"], [role="textbox"]'
		);
	}

	function logDeleteFallback(stage: string, details: Record<string, unknown>) {
		console.log('[P2 DeleteFallback]', stage, details);
	}

	// ðŸ” SEARCH: "cross panel cleanup normalize" - source panel cleanup must compare paths
	// with normalized slashes/trailing separators so cut-paste removes only moved rows.
	function normalizeCrossPanelCleanupPath(path: string): string {
		return path.replace(/\//g, '\\').replace(/[\\/]+$/, '').toLowerCase();
	}

	onMount(() => {
		// Global Alt+Enter detector for debugging
		const handleAltEnterDebug = (event: KeyboardEvent) => {
			if (event.altKey && event.key === 'Enter') {
				console.log('[Global] ?? Alt+Enter detected at window level', {
					target: (event.target as HTMLElement)?.tagName,
					targetId: (event.target as HTMLElement)?.id,
					defaultPrevented: event.defaultPrevented,
					panelVisible: visible,
					panelHasFocus:
						panelRoot && document.activeElement && panelRoot.contains(document.activeElement)
				});
			}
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

			queueMicrotask(() => {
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

				if (get(currentPanelFocus) !== 'P2') {
					logDeleteFallback('skip-inactive-panel', {
						...details,
						currentPanelFocus: get(currentPanelFocus)
					});
					handledDeleteEvent = null;
					return;
				}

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
			if (source === 'P2') return; // Ignore our own events
			
			const normalizedCurrent = currentPath.toLowerCase().replace(/[\\/]+$/, '');
			for (const deletedFolder of folders) {
				const normalizedDeleted = deletedFolder.toLowerCase().replace(/[\\/]+$/, '');
				// If currentPath IS the deleted folder or is INSIDE it, navigate up
				if (normalizedCurrent === normalizedDeleted || 
					normalizedCurrent.startsWith(normalizedDeleted + '\\') ||
					normalizedCurrent.startsWith(normalizedDeleted + '/')) {
					console.log('[P2] ?? Current folder deleted by P3, navigating up:', { currentPath, deletedFolder });
					goUp();
					return;
				}
			}
		};

		// Listen for undo/redo refresh events
		const handleRefreshRequired = async (e: Event) => {
			// Skip refresh if currently renaming to avoid closing the input
			if (renamePath) {
				console.log('[P2] ?? Skipping refresh-required during rename');
				return;
			}
			console.log('[P2] ?? filesup:refresh-required event received, refreshing view');
			await navigateTo(currentPath, currentFolderName, true);
			console.log('[P2] ? View refreshed after undo/redo');
		};

		// ?? Targeted folder refresh (faster than full refresh)
		const handleRefreshFolders = async (e: Event) => {
			const customEvent = e as CustomEvent<{ folders: string[]; reason?: string; source?: string }>;

			// Skip refresh if currently renaming to avoid closing the input
			if (renamePath) {
				// console.log('[P2] ?? Skipping refresh-folders during rename');
				return;
			}

			const folders: string[] = customEvent.detail?.folders ?? [];
			const reason = customEvent.detail?.reason ?? 'unknown';
			const source = customEvent.detail?.source;
			const normalizePath = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
			const normalizedCurrent = normalizePath(currentPath);
			const hasExactMatch = folders.some((f) => normalizePath(f) === normalizedCurrent);
			const isSelfSource = source === 'P2';
			const isRenamingGlobal = typeof window !== 'undefined' && (window as any).__FILESUP_RENAMING__;
			if (source === 'watcher' && isRenamingGlobal) {
				return;
			}
			if (lastRenameStamp > 0 && Date.now() - lastRenameStamp < 2000 && !source) {
				return;
			}

			// ? RULE: Parent panel never refreshes when child items change
			// Cross-panel/watchers only refresh on exact currentPath match
			if (!isSelfSource && !hasExactMatch) {
				// console.log('[P2] Skipping refresh - non-self source without exact match');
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
						return;
					}
				}
			}


			// ? Skip refresh if deleted items overlay is active (Tier 1 optimistic delete)
			// Only skip watcher-triggered refreshes, NOT user-initiated (F5/context menu)
			if ($deletedItems.size > 0 && source === 'watcher') {
				// Check if any of the refresh folders match deleted item parents
				const normalizeForCompare = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
				for (const folder of folders) {
					const normalizedFolder = normalizeForCompare(folder);
					for (const deletedPath of $deletedItems) {
						const parentIdx = Math.max(deletedPath.lastIndexOf('\\'), deletedPath.lastIndexOf('/'));
						const parentPath = parentIdx > 0 ? deletedPath.slice(0, parentIdx) : '';
						if (normalizeForCompare(parentPath) === normalizedFolder) {
							//llog('P2-Refresh', 'SKIPPED - overlay active', folder);
							return;
						}
					}
				}
			}

			// ?? If reason is visibility settings change, always do full refresh
			if (reason === 'visibility-settings-changed') {
				// console.log('[P2] ?? CALLING navigateTo for visibility refresh:', currentPath);
				await navigateTo(currentPath, currentFolderName, true, 'visibility-settings-refresh', true);
				// console.log('[P2] ?? navigateTo COMPLETED');
				gridRefreshToken += 1;
				return;
			}

			// Normalize paths for comparison (case-insensitive, no trailing slashes)
			const normalizedCurrentPath = normalizedCurrent;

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

			if (shouldRefreshCurrent) {
				// console.log('[P2] ?? handleRefreshFolders -> navigateTo FULL REFRESH:', currentPath);
				// console.log('[P2] ?? Refreshing current folder via event:', currentPath);
				await navigateTo(currentPath, currentFolderName, true, 'refresh-folders-event', true);
				// Force grid items rebuild after navigation completes
				gridRefreshToken += 1;
			} else if (!isGridView) {
				// Only refresh tree nodes in list/details view (grid has no expanded nodes)
				for (const folder of folders) {
					// Check if this folder is currently expanded in the tree
					const node = getNodeFromCache(folder);
					if (node?.expanded) {
						console.log('[P2] ?? Refreshing expanded tree node for:', folder);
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
			} else if (normCur.startsWith(normOld + '\\') || normCur.startsWith(normOld + '/')) {
				const suffix = currentPath.slice(oldPath.replace(/[\\/]+$/, '').length);
				currentPath = newPath.replace(/[\\/]+$/, '') + suffix;
				currentFolderName = extractFolderName(currentPath);
				panelStateActions.setCurrentFolder(panelId, currentPath, 'folder');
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
			// Only handle if P2 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P2') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;
			await clipboardActions.handleCopyPaths(selectedPaths, 'clipboard-menu');
		};

		const handleClipboardMenuCut = async () => {
			// Only handle if P2 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P2') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;
			await clipboardActions.handleCutPaths(selectedPaths, 'clipboard-menu');
		};

		const handleClipboardMenuPaste = async () => {
			// Only handle if P2 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P2') return;
			if (!currentPath) return;
			await clipboardActions.handlePasteAction(null, null, 'clipboard-menu');
		};

		const handleClipboardMenuDelete = async (e: Event) => {
			// Only handle if P2 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P2') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;

			const customEvent = e as CustomEvent<{ shiftKey?: boolean }>;
			const shiftKey = customEvent.detail?.shiftKey ?? false;

			// console.log('[P2] ??? Clipboard delete handler', { shiftKey, detail: customEvent.detail });

			// Execute delete directly with shiftKey option
			await executeDeleteCommand(null, null, 'inline-toolbar', {
				forceDeleteForever: shiftKey
			});
		};

		// Rename event handler (from clipboard menu)
		const handleClipboardMenuRename = () => {
			// Only handle if P2 is the focused panel
			if (activePanel.get().currentPanelFocus !== 'P2') return;
			const selectedPaths = snapshotSelectionPaths();
			if (selectedPaths.length === 0) return;

			// If multiple selected, rename the last one
			const pathToRename = selectedPaths[selectedPaths.length - 1];

			// Set renamePath to trigger rename mode
			console.log('[P2] Rename: Starting rename for:', pathToRename);
			renamePath = pathToRename;
		};

		// ðŸ” SEARCH: "P2 clipboard focus restore" | "filesup:clipboard-focus-restore"
		// CRITICAL for next agent:
		// 1) Clipboard clear/remove buttons live outside the tree and steal DOM focus away from P2.
		// 2) Ctrl+C/Ctrl+X shortcuts in P2 require focusTree() to be restored after those UI actions finish.
		// 3) Keep the activePanel store aligned with DOM focus so visual active state and keyboard routing stay in sync.
		const restoreClipboardPanelFocus = () => {
			if (activePanel.get().currentPanelFocus !== 'P2') return;
			activePanel.setFocus('P2');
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
			console.log('[P2] Navigate to folder event:', { path, name });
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
		document.addEventListener('focusin', handleFocusSnapBack);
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
		// Smart expand selected ï¿½ expand only selected folders
		const handleSmartExpandSelected = async (e: Event) => {
			const selectedPaths = Array.from(get(selection).selected);
			const folderPaths = selectedPaths.filter((p) => {
				const treeState = get(tree);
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

		// Handle cross-panel move cleanup (Cut in P3 â†’ Paste in P2)
		const handleCrossPanelMoveCleanup = (e: Event) => {
			const { sourceFolders, movedPaths, fromPanel } = (e as CustomEvent<{ sourceFolders: string[]; movedPaths: string[]; fromPanel: string }>).detail;
			if (fromPanel === 'P2') return; // Event came from P2, ignore in P2
			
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
			document.removeEventListener('focusin', handleFocusSnapBack);
		};
	});

	// ?? SEARCH: "focus snap-back" - Snaps focus to P2 when focus escapes to a non-editable element while P2 is active
	function handleFocusSnapBack(event: FocusEvent) {
		const vf = get(currentPanelFocus);
		const tgt = event.target as HTMLElement | null;
		if (vf !== 'P2') return;
		if (!panelRoot) return;
		const target = event.target as Node | null;
		if (target && panelRoot.contains(target)) return; // focus stayed inside P2
		if (target && isEditableTarget(target as EventTarget)) return; // let user type in inputs
		// Focus escaped to a non-editable element outside P2 â€” snap back
		requestAnimationFrame(() => {
			if (get(currentPanelFocus) === 'P2' && panelRoot && !panelRoot.contains(document.activeElement)) {
				panelRoot.focus({ preventScroll: true });
			}
		});
	}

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

		// Only handle when P2 is the active panel
		if (get(currentPanelFocus) !== 'P2') return;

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

	// ?? SEARCH: "global keyboard" - handles Ctrl+A and ESC when DOM focus is outside panel but panel is visually active
	function handleGlobalKeyboard(event: KeyboardEvent) {
		// Skip if typing in an input field
		if (isEditableTarget(event.target)) return;

		// Skip if renaming
		if (isRenamingFlag) return;

		// Check visual panel focus from store
		const visualFocus = get(currentPanelFocus);

		// P3 active ? let P3 handle it
		if (visualFocus === 'P3') return;

		// Handle Ctrl+A for P1 or P2 visual focus
		const ctrlPressed = event.ctrlKey || event.metaKey;
		if (ctrlPressed && event.key.toLowerCase() === 'a') {
			// console.log('[P2] ?? Global Ctrl+A captured (visual focus:', visualFocus, ')');
			event.preventDefault();
			// ?? CRITICAL: stopPropagation prevents treeKeyHandler from running selectAllInTreeScopeN
			// which would clear selection by selecting children of the focused file node (empty list)
			event.stopPropagation();

			// Ensure focus and visual state on P2
			if (panelRoot && !panelRoot.contains(document.activeElement)) {
				panelRoot.focus({ preventScroll: true });
			}
			activePanel.setFocus('P2');

			toggleAllVisibleSelection();
			return;
		}

		// Handle ESC to deselect all
		if (event.key === 'Escape') {
			const currentSelection = get(selection);
			if (currentSelection.selected.size > 0) {
				// console.log('[P2] ?? Global ESC captured ? deselect all (visual focus:', visualFocus, ')');
				event.preventDefault();
				selection.clear();
			}
			return;
		}
	}

	// ==================== FOCUS MANAGEMENT ====================
	// NEW: Tree root reference (separate from panel root)
	let treeRoot: HTMLDivElement | null = null;


	// NEW: Focus tree root helper (called after menu closes or when clicking empty space)
	function focusTree() {
		const caller = new Error().stack?.split('\n')[2]?.trim()?.slice(0, 80) || '?';
		treeRoot?.focus({ preventScroll: true });
	}

	function markKeyboardTreeNavigation(event: KeyboardEvent) {
		if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
			return;
		}
		if (event.altKey || event.ctrlKey || event.metaKey) {
			return;
		}
		// ðŸ” SEARCH: "P2 keyboard hover refresh" | "hover scan suppress"
		// CRITICAL for next agent: keyboard tree navigation can move rows under a stationary mouse, which fires row mouseenter handlers and starts hover-driven folder scans; suppress those scans briefly after keyboard nav so ArrowUp/Down does not look like an auto-refresh.
		suppressHoverScans(350);
	}

	// NEW: Check if click target is interactive element (button, link, input, etc.)
	function isInteractiveTarget(t: EventTarget | null): boolean {
		const el = t as HTMLElement | null;
		if (!el) return false;
		return !!el.closest(
			'button,a[href],input,select,textarea,[role="button"],[contenteditable="true"]'
		);
	}

	// NEW: Click on tree background/empty area => focus tree (keyboard nav mode)
	function onTreePointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		if (isInteractiveTarget(e.target)) return;
		focusTree();
	}

	// NEW: Click on navbar background (not on controls) => focus tree
	function onNavbarPointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		const el = e.target as HTMLElement;
		const interactive = isInteractiveTarget(e.target);
		const vcRoot = el.closest?.('.new-view-control');
		if (interactive || vcRoot) return;
		focusTree();
	}

	// ==================== ACTION HELPERS ====================
	// Helper: Copy selected path(s) as text
	function copyAsPath() {
		const selectedPaths = Array.from($selection.selected);
		const selectedPath = selectedPaths[0] ?? '';
		const node = selectedPath ? getNodeFromCache(selectedPath) : null;
		const target: ContextTarget | null = selectedPath
			? {
					path: selectedPath,
					isFolder: !!node?.item?.is_directory,
					isFile: node ? !node.item?.is_directory : undefined
				}
			: currentPath
				? { path: currentPath, isFolder: true }
				: null;
		if (target) {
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
				focusTree: focusTree, // UPDATED: Use focusTree instead
				openZipDialog: (jobId, sources, destPath) => {
					zipJobId = jobId as `${string}-${string}-${string}-${string}-${string}`;
					zipSources = sources;
					zipDestPath = destPath;
					zipDialogOpen = true;
				},
				buildDirEntriesFor,
				finalizeNewItemCreation
			};
			void executeContextMenuAction('copy-as-path', target, ctx);
		}
	}

	// Helper: Select all visible items
	function selectAll() {
		// ? FIX: Suspend thumbnails + simple RAF (GPT5 pattern)
		const paths = flatVisibleNodes.map((n) => n.item.path);
		suspendThumbLoads(true);
		selection.replace(paths);
		// Resume after one frame to let grid rebuild
		requestAnimationFrame(() => suspendThumbLoads(false));
	}

	// Helper: Delete selected items
	function deleteSelected() {
		if ($selection.selected.size > 0) {
			void executeDeleteCommand(null, null, 'keyboard');
		}
	}

	// Helper: Undo last operation
	function undo() {
		console.log('[P2] Ctrl+Z pressed, triggering undo');
		import('$lib/P2/services/history.service').then(async ({ undoLatest, historyState }) => {
			const state = get(historyState);
			if (state.canUndo) {
				await undoLatest();
				console.log('[P2] ? Undo completed via keyboard');
			} else {
				console.log('[P2] ?? Nothing to undo');
			}
		});
	}

	// Helper: Redo last undone operation
	function redo() {
		console.log('[P2] Ctrl+Y pressed, triggering redo');
		import('$lib/P2/services/history.service').then(async ({ redoLatest, historyState }) => {
			const state = get(historyState);
			if (state.canRedo) {
				await redoLatest();
				console.log('[P2] ? Redo completed via keyboard');
			} else {
				console.log('[P2] ?? Nothing to redo');
			}
		});
	}

	// ==================== KEYBOARD SHORTCUTS ====================
	// NEW: Panel-wide shortcuts (capture phase) - works regardless of which element has focus
	function handlePanelShortcuts(event: KeyboardEvent) {
		if (!panelRoot) return;
		const targetNode = event.target as Node | null;
		if (targetNode && !panelRoot.contains(targetNode)) return;

		const ctrlOrMeta = event.ctrlKey || event.metaKey;

		// Ctrl+Shift+R hard refresh (always allowed)
		if (ctrlOrMeta && event.shiftKey && event.key === 'R') {
			event.preventDefault();
			console.log('[P2] Ctrl+Shift+R pressed, hard refresh');
			hardRefresh();
			return;
		}

		// From here: don't hijack typing/rename
		if (isRenamingFlag || isEditableTarget(event.target)) return;

		// Alt+Enter properties
		if (event.altKey && event.key === 'Enter') {
			event.preventDefault();
			console.log('[P2] Alt+Enter pressed, showing properties');
			showPropertiesDialog(null);
			return;
		}

		onClipboardShortcut(event);
		if (event.defaultPrevented) return;

		// Ctrl+Shift+C copy path
		if (ctrlOrMeta && event.shiftKey && (event.key === 'c' || event.key === 'C')) {
			event.preventDefault();
			copyAsPath();
			return;
		}

		// Undo/Redo
		if (ctrlOrMeta && event.key === 'z' || event.key === 'Z') {
			event.preventDefault();
			undo();
			return;
		}
		if (ctrlOrMeta && (event.key === 'y' || event.key === 'Y')) {
			event.preventDefault();
			redo();
			return;
		}

		// Select all
		if (ctrlOrMeta && event.key.toLowerCase() === 'a') {
			event.preventDefault();
			selectAll();
			return;
		}

		// Delete
		if (event.key === 'Delete') {
			event.preventDefault();
			deleteSelected();
			return;
		}

		// Navigation
		if (event.altKey && event.key === 'ArrowUp') {
			event.preventDefault();
			goUp();
			return;
		}
		if ((event.altKey && event.key === 'ArrowLeft') || event.key === 'Backspace') {
			event.preventDefault();
			if (canGoBack) goBack();
			return;
		}
		if (event.altKey && event.key === 'ArrowRight') {
			event.preventDefault();
			if (canGoForward) goForward();
			return;
		}

		// Alt+D: Focus address bar
		if (event.altKey && (event.key === 'd' || event.key === 'D')) {
			event.preventDefault();
			window.dispatchEvent(
				new CustomEvent('filesup:focus-addressbar', { detail: { panel: 'P2' } })
			);
			return;
		}

		// Ctrl+T: Open new tab
		if (ctrlOrMeta && (event.key === 't' || event.key === 'T')) {
			event.preventDefault();
			window.dispatchEvent(
				new CustomEvent('filesup:new-tab', { detail: { path: currentPath, panelId: 'P2' } })
			);
			return;
		}

		// IMPORTANT: Do NOT preventDefault for plain arrow keys here - let tree handle them
	}

	// DEPRECATED: Old combined keyboard handler (keeping for now, will remove after testing)
	function handlePanelKeyDown(event: KeyboardEvent) {
		if (!panelRoot) {
			return;
		}
		if (get(currentPanelFocus) !== 'P2') {
			return;
		}
		const targetNode = event.target as Node | null;
		if (targetNode && !panelRoot.contains(targetNode)) {
			return;
		}

		// Ctrl+Shift+R: Hard refresh (clear localStorage + reload)
		if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'R') {
			event.preventDefault();
			console.log('[P2] Ctrl+Shift+R pressed, hard refresh');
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
			console.log('[P2] Alt+Enter pressed, showing properties');
			showPropertiesDialog(null);
			return;
		}

		onClipboardShortcut(event);
		if (event.defaultPrevented) return;
		if (isRenamingFlag || isEditableTarget(event.target)) {
			return;
		}

		const ctrlOrMeta = event.ctrlKey || event.metaKey;

		// Ctrl+Shift+C: Copy as path
		if (ctrlOrMeta && event.shiftKey && (event.key === 'c' || event.key === 'C')) {
			event.preventDefault();
			const selectedPaths = Array.from($selection.selected);
			const selectedPath = selectedPaths[0] ?? '';
			const node = selectedPath ? getNodeFromCache(selectedPath) : null;
			const target: ContextTarget | null = selectedPath
				? {
						path: selectedPath,
						isFolder: !!node?.item?.is_directory,
						isFile: node ? !node.item?.is_directory : undefined
					}
				: currentPath
					? { path: currentPath, isFolder: true }
					: null;
			if (target) {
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
					focusTree: focusTree,
					openZipDialog: (jobId, sources, destPath) => {
						zipJobId = jobId as `${string}-${string}-${string}-${string}-${string}`;
						zipSources = sources;
						zipDestPath = destPath;
						zipDialogOpen = true;
					},
					buildDirEntriesFor,
					finalizeNewItemCreation
				};
				void executeContextMenuAction('copy-as-path', target, ctx);
			}
			return;
		}

		// Ctrl+Z: Undo
		if (ctrlOrMeta && event.key === 'z') {
			event.preventDefault();
			console.log('[P2] Ctrl+Z pressed, triggering undo');
			import('$lib/P2/services/history.service').then(async ({ undoLatest, historyState }) => {
				const state = get(historyState);
				if (state.canUndo) {
					await undoLatest();
					console.log('[P2] ? Undo completed via keyboard');
				} else {
					console.log('[P2] ?? Nothing to undo');
				}
			});
			return;
		}

		// Ctrl+Y: Redo
		if (ctrlOrMeta && event.key === 'y') {
			event.preventDefault();
			console.log('[P2] Ctrl+Y pressed, triggering redo');
			import('$lib/P2/services/history.service').then(async ({ redoLatest, historyState }) => {
				const state = get(historyState);
				if (state.canRedo) {
					await redoLatest();
					console.log('[P2] ? Redo completed via keyboard');
				} else {
					console.log('[P2] ?? Nothing to redo');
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
			console.log('[P2 DeleteKey] panel handler', {
				selectionSize: panelSelectedItems.size,
				hasDeleteEligibleSelection,
				shiftKey: event.shiftKey,
				targetTag: (event.target as HTMLElement | null)?.tagName ?? null
			});
			if (event.repeat) return;
			void executeDeleteCommand(null, null, 'keyboard', {
				forceDeleteForever: event.shiftKey
			}).then(() => {
				// Restore focus after delete to ensure Ctrl+Z works
				requestAnimationFrame(() => focusTree());
			});
			return;
		}

		// ?? SEARCH: "navigation shortcuts" - Alt+Arrow and Backspace navigation
		// Alt+Up: Go up one level
		if (event.altKey && event.key === 'ArrowUp') {
			event.preventDefault();
			console.log('[P2] Alt+Up pressed, going up');
			goUp();
			return;
		}

		// Alt+Left or Backspace: Go back
		if ((event.altKey && event.key === 'ArrowLeft') || event.key === 'Backspace') {
			event.preventDefault();
			console.log('[P2] Back navigation:', event.key);
			if (canGoBack) goBack();
			return;
		}

		// Alt+Right: Go forward
		if (event.altKey && event.key === 'ArrowRight') {
			event.preventDefault();
			console.log('[P2] Alt+Right pressed, going forward');
			if (canGoForward) goForward();
			return;
		}

		// Alt+D: Focus address bar
		if (event.altKey && (event.key === 'd' || event.key === 'D')) {
			event.preventDefault();
			console.log('[P2] Alt+D pressed, focusing address bar');
			window.dispatchEvent(
				new CustomEvent('filesup:focus-addressbar', { detail: { panel: 'P2' } })
			);
			return;
		}

		// Ctrl+T: Open new tab with current path
		if (ctrlOrMeta && (event.key === 't' || event.key === 'T')) {
			event.preventDefault();
			console.log('[P2] Ctrl+T pressed, opening new tab with path:', currentPath);
			window.dispatchEvent(
				new CustomEvent('filesup:new-tab', { detail: { path: currentPath, panelId: 'P2' } })
			);
			return;
		}

		// In grid view, let ThumbGrid handle arrow key navigation
		if ($viewState.mode === 'grid' || $viewState.mode === 'gallery') {
			const isArrowKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key);
			if (isArrowKey) {
				console.log('[P2] ?? Grid view - letting ThumbGrid handle arrow key:', event.key);
				// Don't call treeKeyHandler, let event bubble to ThumbGrid
				return;
			}
		}

		treeKeyHandler(event);
	}

	// NEW: Tree-specific keyboard handler (attached to tree-root only)
	function handleTreeKeyDown(event: KeyboardEvent) {
		// Don't hijack typing/rename
		if (isRenamingFlag || isEditableTarget(event.target)) return;
		markKeyboardTreeNavigation(event);

		// In grid view, let ThumbGrid handle arrow keys
		if ($viewState.mode === 'grid' || $viewState.mode === 'gallery') {
			const isArrowKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key);
			if (isArrowKey) {
				console.log('[P2] ?? Grid view - letting ThumbGrid handle arrow key:', event.key);
				return; // Let event bubble to ThumbGrid
			}
		}

		// Delegate to tree navigation handler (arrow keys, Enter, etc.)
		treeKeyHandler(event);
	}

	// DEPRECATED: Old focus function (will be removed)
	function focusPanelRoot(event?: MouseEvent) {
		if (event && event.button !== 0) return;
		// Skip focus if clicking on View control or other navbar buttons to prevent scroll jump
		if (event) {
			const target = event.target as HTMLElement;
			const isViewControl = target.closest('.new-view-control');
			const isNavbarButton = target.closest('.folder-tree-panel__navbar button');
			if (isViewControl || isNavbarButton) {
				//llog('P2-Focus', 'FOCUS_SKIP', `target=${target.className} isViewControl=${!!isViewControl}`);
				return;
			}
		}
		panelRoot?.focus({ preventScroll: true });
	}

	// 🔍 SEARCH: "p2 pdf preferred viewer" - default tree/keyboard/grid open routes PDFs to viewer v2 while explicit menu actions can still open legacy v1.
	// CRITICAL for next agent: keep generic openPreview() as the legacy viewer path; only implicit open flows should route PDFs through openPdfV2().
	function openFileInPreferredViewer(path: string) {
		const fileKind = kindOf(path);
		if (fileKind === 'unknown') return;
		if (fileKind === 'pdf') {
			p3Actions.openPdfV2(path);
			return;
		}
		p3Actions.openPreview(path, 'P2');
	}

	// Keyboard navigation
	// ?? SEARCH: "keyboard navigation onOpen" - P2 Enter key handler for folders and files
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
				console.log('[P2] ?? Enter key: node not found for normalized ID:', normalizedId);
				return;
			}

			if (node.item.is_directory) {
				// Folder: Navigate/expand
				console.log('[P2] ?? Enter on folder, navigating:', node.item.path);
				navigateTo(node.item.path, node.item.name);
			} else {
				// File: Open preview in P3
				console.log('[P2] ?? Enter on file, opening preview in P3:', node.item.path);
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
			// console.log('[P2] ?? getVisibleIds:', ids);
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
			const normalizedFocused = $selection.focusedId?.toLowerCase().replace(/\\/g, '/');

			// Skip scroll if this is a bulk selection (Ctrl+A) - focusedId is first item, no need to scroll
			if ($selection.mode === 'multi' && $selection.selected.size > 1) {
				lastFocusedPath = $selection.focusedId;
			} else if (normalizedFocused) {
				const index = flatVisibleNodes.findIndex(
					(n) => n.item.path.toLowerCase().replace(/\\/g, '/') === normalizedFocused
				);

				if (index >= 0) {
					lastFocusedPath = $selection.focusedId;

					// Use VirtualList API for scrolling with better offset
					requestAnimationFrame(() => {
						if (virtualListRef && typeof virtualListRef.scrollToIndex === 'function') {
							// 'nearest' only scrolls when item leaves viewport, with 3-row bottom padding
							virtualListRef.scrollToIndex(index, 'nearest');
						}
					});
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

			// Update global selection count for navbar clipboard menu
			activePanelSelectionCount.set(panelSelectedItems.size);
			globalSelection.updateCount('P2', panelSelectedItems.size);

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
			selectionSizeRequestId += 1;
			// ðŸ” SEARCH: "p2-backend-total" - use backendTotal for accurate "of N" count in status bar
			statusBarActions.setSelection(0, backendTotal ?? flatVisibleNodes.length, 0, undefined, hasMorePending ? flatVisibleNodes.length : undefined);
			return;
		}

		const selectedArray = [...selectedPaths];
		const allVisiblePaths = flatVisibleNodes.map((n) => n.item.path);
		const selectedLowerSet = new Set(selectedArray.map((p) => p.toLowerCase()));

		// ðŸ” SEARCH: "flattened size for status bar" - mirror flattenSelectionPaths logic
		// CRITICAL for next agent: keep a fully checked folder collapsed to its parent path,
		// but skip it once any visible descendant is unchecked so partial delete/copy/size stays exact.
		const effectivePaths: string[] = [];
		const sorted = [...selectedArray].sort((a, b) => a.length - b.length);
		for (const path of sorted) {
			const pathLower = path.toLowerCase();

			// Skip if covered by an already-included ancestor
			if (effectivePaths.some((a) => pathLower.startsWith(a.toLowerCase() + '\\') || pathLower.startsWith(a.toLowerCase() + '/'))) continue;

			// If this folder has any visible descendant NOT in selection â†’ partial parent, skip
			const node = getNodeFromCache(path);
			const isDir = node?.item?.is_directory ?? false;
			if (isDir && allVisiblePaths.length > 0) {
				const hasUnselectedDescendant = allVisiblePaths.some((vis) => {
					const visLower = vis.toLowerCase();
					if (!visLower.startsWith(pathLower + '\\') && !visLower.startsWith(pathLower + '/')) return false;
					return !selectedLowerSet.has(visLower);
				});
				if (hasUnselectedDescendant) continue; // CRITICAL: partial parent â€” children summed individually
			}

			effectivePaths.push(path);
		}

		let fileCount = 0;
		let folderCount = 0;
		let childFileCount = 0;
		let childFolderCount = 0;

		for (const path of effectivePaths) {
			const node = getNodeFromCache(path);
			const isDir = node?.item?.is_directory ?? false;
			if (isDir) {
				folderCount++;
				const stats = getFolderStatsCached(path)?.stats;
				if (stats) {
					childFileCount += stats.file_count ?? 0;
					childFolderCount += stats.folder_count ?? 0;
				}
			} else {
				fileCount++;
			}
		}

		const details: SelectionDetails = {
			fileCount,
			folderCount,
			childFileCount,
			childFolderCount,
			totalSize: 0
		};

		const requestId = ++selectionSizeRequestId;
		statusBarActions.setSelection(selectedPaths.size, flatVisibleNodes.length, 0, details);

		// CRITICAL for next agent: status bar size must use the effective flattened selection,
		// not folder cache totals, because unchecked expanded subfolders must be excluded.
		void estimatePathsBytesDetailed(effectivePaths)
			.then(({ totalBytes, items }) => {
				if (requestId !== selectionSizeRequestId) return;
				const resolvedDetails: SelectionDetails = {
					...details,
					totalSize: totalBytes
				};

				statusBarActions.setSelection(
					selectedPaths.size,
					flatVisibleNodes.length,
					totalBytes,
					resolvedDetails
				);
			})
			.catch((error) => {
				if (requestId !== selectionSizeRequestId) return;
			});
	}

	// Initialize
	onMount(async () => {
		cmd.initRegistry(panelId);

		// Initialize path if provided
		if (folderPath) {
			await navigateTo(folderPath, folderName || extractFolderName(folderPath));
		} else {
			//llog('P2-Mount', 'NO_FOLDER_PATH', 'folderPath prop is empty, no navigation');
		}

	});

	onDestroy(() => {
		cmd.clear();
		scheduler.cancelAll();
	});

	// Hard refresh: Clear all stored state and reload
	function hardRefresh() {
		console.log('[P2] ?? Hard refresh initiated...');
		window.location.reload();
	}

	// Smart Expand - expand small folders fully, big folders 1-3 levels
	/**
	 * Smart Expand - expands tree intelligently with constraints:
	 * - Max 5 screens worth of visible rows (~5 Ã— viewport height / row height)
	 * - Skips files-only folders (folders with 0 subfolders)
	 * - Skips file-heavy folders (>10 files AND has subfolders)
	 */
	async function smartExpandFolder(path: string) {
		// Compare mode: expand using shared compare expansion state
		if (compareModeCtrl.compareModeActive) {
			const normalizedRoot = (compareStore.leftPath || '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
			const normalizedPath = path.replace(/\\/g, '/').toLowerCase();
			if (normalizedPath.startsWith(normalizedRoot + '/')) {
				const relKey = normalizedPath.slice(normalizedRoot.length + 1);
				compareModeCtrl.smartExpandCompare(relKey);
			}
			return;
		}

		const treeState = get(tree);
		const targetNode = Object.values(treeState.nodes).find((n) => n.item?.path === path);

		if (!targetNode) {
			statusBarActions.setMessage('Folder not found in the tree. It may not be loaded yet or removed.', 'warning', 5000);
			return;
		}

		// Get folder stats to determine size
		const cached = await getFolderStatsCached(path);
		const itemCount = (cached?.stats?.file_count ?? 0) + (cached?.stats?.folder_count ?? 0);

		// 5-screen cap: ~28 rows per screen ï¿½ 5 = 140 visible rows max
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

			const currentState = get(tree);
			const node = currentState.nodes[nodeId];
			if (!node || !node.item.is_directory) return false;

			// Load children first to check content
			await cmd.refreshChildrenForPath(node.item.path);
			const updatedState = get(tree);
			const updatedNode = updatedState.nodes[nodeId];
			if (!updatedNode?.children?.length) return false;

			// Analyze children: count files vs subfolders
			const children = updatedNode.children;
			let childFileCount = 0;
			let childFolderCount = 0;
			for (const child of children) {
				const childNode = child;
				if (childNode?.item?.is_directory) childFolderCount++;
				else childFileCount++;
			}

			// Skip rule: files-only folder (no subfolders) ï¿½ don't expand deeper
			if (childFolderCount === 0 && currentDepth > 1) return false;

			// Skip rule: file-heavy folder (>10 files AND has subfolders)
			if (childFileCount > 10 && childFolderCount > 0 && currentDepth > 1) return false;

			// Expand this node and count its children as visible rows
			cmd.expand(nodeId);
			expandedRowCount += children.length;

			// Recurse into child folders
			for (const child of children) {
				if (expandedRowCount >= maxVisibleRows) break;
				const childNode = child;
				if (childNode?.item?.is_directory) {
					await expandToDepth(childNode.uid, currentDepth + 1);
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

	async function navigateTo(
		path: string,
		name: string,
		skipHistory: boolean = false,
		source: string = 'unknown',
		forceRefresh: boolean = false
	) {
		// De-duplicate guard: prevent double navigation to same path (unless forceRefresh)
		// 🔍 SEARCH: "p2 navigate dedup" - llog to trace restore skip
		(window as any).llog?.('P2-Nav', 'CALL', `path=${path}|last=${lastNavPath}|src=${source}|force=${forceRefresh}`, 'navigateTo entry');
		if (path === lastNavPath && !forceRefresh) {
			console.log('[P2-FolderTreePanel] ?? Skipping duplicate navigation', {
				path,
				source,
				lastNavSource
			});
			log.debug(SCOPE, 'navigate.skip-dup', 'Duplicate navigation prevented', {
				path,
				source,
				lastNavSource
			});
			(window as any).llog?.('P2-Nav', 'DEDUP_SKIP', `path=${path}|src=${source}`, 'same path blocked');
			return;
		}

		lastNavPath = path;
		lastNavSource = source;
		// Keep lastSyncedFolderPath in sync so the $effect doesn't re-trigger
		// when onpathChanged round-trips through the parent and updates the folderPath prop.
		lastSyncedFolderPath = path;
		isNavigating = true; // Block reactive sort during navigation
		virtMountLogged = false; // Reset per navigation for accurate timing
		lastVirtualRangeIndex = -1;
		const navStartTs = performance.now();

		const t0 = performance.now();
		const myEpoch = ++navEpoch;
		const myRequestId = ++requestId;

		log.debug(SCOPE, 'navigate', 'navigateTo called', { path, name, myEpoch, skipHistory, source });

		renamePath = null;
		renameInFlight = false;
		const previousPath = currentPath;

		if (!path) {
			console.log('[P2] ? navigateTo aborted: empty path');
			log.warn(SCOPE, 'navigate.error', 'navigateTo called with empty path');
			return;
		}

		// Save current view state
		if (previousPath && previousPath !== path) {
			const currentViewState = get(viewState);
			const currentSortGroup = get(sortGroupStore);
			folderViewStore.setPreferences(previousPath, {
				viewMode: currentViewState.mode,
				iconSize: currentViewState.size,
				sortGroupMode: currentSortGroup.mode,
				sortKey: currentSortGroup.sortKey,
				groupKey: currentSortGroup.groupKey,
				direction: currentSortGroup.direction
			});

			// Detect navigation direction: UP (parent) vs DOWN (child)
			const normalizedOld = previousPath.replace(/\\/g, '/').toLowerCase();
			const normalizedNew = path.replace(/\\/g, '/').toLowerCase();
			const isGoingUp =
				normalizedOld.startsWith(normalizedNew + '/') ||
				normalizedOld.startsWith(normalizedNew + '\\');

			if (isGoingUp) {
				// Going UP to parent folder ? reset to default sort by name
				console.log('[P2] ?? Navigating UP - resetting to default sort');
				sortGroupStore.update((s) => ({
					...s,
					mode: 'sort',
					sortKey: 'name',
					direction: 'asc'
				}));
			}
			// Going DOWN ? keep current grouping (no action needed)

			// Clear grouping filters when navigating to a different folder
			clearAllFilters();
			filterIsOnlyFiles = false; // Also reset isOnlyFiles state
			// console.log('[P2] ?? Cleared grouping filters on folder change');
		}

		currentPath = path;
		currentFolderName = name;
		loading = true;
		error = '';

		// ?? CRITICAL: Update session state immediately when navigation starts (before async load)
		panelStateActions.setCurrentFolder(panelId, path, 'folder');
		log.debug(
			SCOPE,
			'navigate.session-early',
			'Session updated immediately with new current folder',
			{ path }
		);

		// ðŸ” SEARCH: "P2 navigation clears stale selection" | "status bar current folder items"
		// CRITICAL for next agent:
		// 1) Selection store currentFolder tracking is not reliable because many selection mutations reset it to null.
		// 2) Compare against previousPath here so navigating to a different folder always clears hidden stale selections.
		// 3) Also clear deleted overlay here before async load so status bar and tree never keep the old folder state.
		if (previousPath !== path) {
			selection.clear();
			deletedItems.clear(); // Clear stale deleted items overlay on folder change
		}

		// Reset sort tracking when navigating to prevent sort loop
		lastMode = '';
		lastSortKey = '';
		lastSortDirection = '';
		lastGroupKey = '';

		// ðŸ” SEARCH: "abort thumbnails on navigation" - Clear queue and suspend loads
		// âš¡ PERF: Suspend first (instant, blocks new requests), then clear async.
		// clearThumbnailQueue() was taking ~159ms synchronously â€” defer it so the
		// IPC call can start sooner. Queued loads can't proceed while suspended.
		suspendThumbLoads(true);
		queueMicrotask(() => clearThumbnailQueue());

		try {
			await scheduler.latest('navigate', async (signal: AbortSignal) => {
				if (signal.aborted || myRequestId !== requestId) return;
				//P2-Nav', 'SCHEDULER_CALLBACK_START', `dt=${Math.round(performance.now() - navStartTs)}ms`);

				// âš¡ PERF: Fire quietUI synchronously â€” don't await rAF (~173ms saved).
				// Navigation already manages thumbnails via suspendThumbLoads.
				quietUI.start();
				// 🔍 SEARCH: "p2-force-refresh-cache-bust" | "pdf copy stale refresh" - force refresh must bypass cached children before initRoot reloads.
				// CRITICAL for next agent:
				// 1) forceRefresh is not only a duplicate-navigation bypass; it must invalidate cached listings too.
				// 2) Without this, manual refresh and filesup:refresh-folders can replay stale items after save-copy/new-file operations.
				// 3) Keep cache bust before cmd.initRoot(path) so loadChildren() goes back to disk immediately.
				if (forceRefresh) {
					await cmd.invalidateChildrenForPath(path, source || 'force-refresh');
				}
				await cmd.initRoot(path);

				// âš¡ Flush Svelte reactives so $order â†’ visible â†’ visibleGroupFiltered propagates
				await tick();

				// ? FIX 5: Dynamic cache sizing - adjust cache limit based on folder size
				// Use get(tree) instead of $tree to read latest synchronous state (reactive subscription may lag)
				const itemCount = get(tree).nodes ? Object.keys(get(tree).nodes).length : 0;
				if (itemCount > 0) {
					setCacheLimit(Math.max(400, itemCount + 50));
				}

				// âš¡ PERF: Don't await quietUI.end() â€” rAF wait is unnecessary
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
					lastShowFolders = currentSortSettings.groupShowFolders;
					lastShowFiles = currentSortSettings.groupShowFiles;

					const t2 = performance.now();
					const t3 = performance.now();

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

					// ðŸ‘‰ Immediate focus for keyboard nav (no delay)
					focusTree();
					
					// ðŸš€ PERF FIX: Resume thumbnails immediately after grid built
					suspendThumbLoads(false);
					
					// Unblock reactive sort (navigation complete)
					isNavigating = false;

					// Notify parent of path change
					onpathChanged?.({ path, name, displayPath: path });
				}
			});
		} catch (err: any) {
			// ? Resume thumbnail loads on error too
			suspendThumbLoads(false);
			isNavigating = false; // Unblock reactive sort on error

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
	function onToggle(event: CustomEvent) {
		const { node } = event.detail;

		// Compare mode: use shared expansion state
		if (compareModeCtrl.compareModeActive && (node as any)?._compareKey) {
			compareModeCtrl.toggleCompareExpand((node as any)._compareKey);
			return;
		}

		if (node?.uid) {
			scheduler.latest('expand', async (signal: AbortSignal) => {
				if (signal.aborted) return;
				/* LLOG-T:FX1:start */
				llog(
					'P2',
					'TG',
					node.item.path,
					`T:FX1 req uid=${node.uid} wasExp=${node.expanded ? 1 : 0} kids=${node.children?.length ?? 0}`
				);
				/* LLOG-T:FX1:end */
				await cmd.toggleExpand(node.uid);
				const toggledNode = getLiveTreeNode(node.item.path, node.uid) ?? getNodeFromCache(node.item.path);
				/* LLOG-T:FX1:start */
				llog(
					'P2',
					'TG',
					node.item.path,
					`T:FX1 done exp=${toggledNode?.expanded ? 1 : 0} kids=${toggledNode?.children?.length ?? 0}`
				);
				/* LLOG-T:FX1:end */
				if (toggledNode?.expanded) {
					syncExpandedFolderSelection(node.item.path, node.uid);
				}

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
					sessionActions.setExpandedNodes('P2', expandedPaths);
					log.debug(SCOPE, 'save.expanded', 'P2 expanded nodes saved to session', {
						count: expandedPaths.length,
						paths: expandedPaths
					});
				}
			});
		}
	}

	// Windows Explorer-style selection behavior
	function onSelectNode(eventOrDetail: any) {
		const detail = eventOrDetail?.detail ?? eventOrDetail;
		const { node, event: mouseEvent, clickedNameText: clickedName } = detail;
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
		// Use passed flag from TreeRowDets if available
		const clickedNameText = clickedName ?? !!targetEl?.closest('[data-name-text="true"]');

		// console.log('[P2] onSelectNode:', { path, isCtrl, isShift, currentSelectionSize: $selection.selected.size });

		// Update selected node for UI highlighting
		selectedNode = node;

		// Update the panel state with the selected folder context
		if (node.item.is_directory) {
			panelStateActions.setSelectedFolder('P2', node.item.path, 'folder');
		} else {
			panelStateActions.setSelectedFolder('P2', node.item.path, 'file_parent');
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
			console.log('[P2] ? Range selection to:', path);
		} else if (isCtrl) {
			// Ctrl+click: toggle this item in selection (add/remove)
			selection.toggle(path, true);
			console.log('[P2] ? Toggle selection:', path);
		} else if (alreadySingleSelection) {
			// Click on already-selected row: toggle OFF (deselect)
			selection.clear();
			console.log('[P2] âœ… Toggle off (already selected):', path);
		} else {
			// Single click: select ONLY this item (clear others)
			selection.set(path, true);
			// console.log('[P2] ? Single selection:', path);
		}
	}

	function onDoubleClick(event: CustomEvent) {
		const { node } = event.detail;
		console.log('[P2] ???? onDoubleClick received:', {
			name: node?.item?.name,
			path: node?.item?.path,
			isDirectory: node?.item?.is_directory
		});
		if (node?.item?.is_directory) {
			console.log('[P2] ?? Navigating to folder as root:', node.item.path);
			navigateTo(node.item.path, node.item.name);
			onfolderSelected?.({ path: node.item.path, name: node.item.name, isDirectory: true });
		} else if (node?.item?.path) {
			// File double-click: Open preview in P3
			console.log('[P2] ??? Opening file preview in P3:', node.item.path);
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

	// Track last sort to prevent infinite loop - start with actual store values to skip initial trigger
	let lastSortKey = '';
	let lastSortDirection = '';
	let lastGroupKey = '';
	let lastMode = '';
	let lastShowFolders: boolean | undefined = undefined;
	let lastShowFiles: boolean | undefined = undefined;
	let sortInitialized = false;
	let sortVersion = 0; // Force VirtualList refresh on sort

	// ?? OPTIMIZATION: Block reactive sort during navigation
	let isNavigating = false;

	// ?? OPTIMIZATION: Deduplication - prevent double-click redundant sorts
	let lastClickTime = 0;
	let lastClickTarget = '';

	// Reactive sort changes (only when sort settings actually change)
	$effect(() => {
		if ($sortGroupStore && typeof window !== 'undefined' && $tree.root) {
		// Prime on first run to suppress initial trigger
		if (!sortInitialized) {
			lastMode = $sortGroupStore.mode;
			lastSortKey = $sortGroupStore.sortKey;
			lastSortDirection = $sortGroupStore.direction;
			lastGroupKey = $sortGroupStore.groupKey || 'none';
			lastShowFolders = $sortGroupStore.groupShowFolders;
			lastShowFiles = $sortGroupStore.groupShowFiles;
			sortInitialized = true;
		} else {
			const currentSort = `${$sortGroupStore.mode}:${$sortGroupStore.sortKey}:${$sortGroupStore.direction}:${$sortGroupStore.groupKey || 'none'}:${$sortGroupStore.groupShowFolders}:${$sortGroupStore.groupShowFiles}`;
			const lastSort = `${lastMode}:${lastSortKey}:${lastSortDirection}:${lastGroupKey}:${lastShowFolders}:${lastShowFiles}`;

			if (currentSort !== lastSort) {
				// ?? OPTIMIZATION: Block reactive sort during navigation (prevents duplicate sort)
				if (isNavigating) {
					lastMode = $sortGroupStore.mode;
					lastSortKey = $sortGroupStore.sortKey;
					lastSortDirection = $sortGroupStore.direction;
					lastGroupKey = $sortGroupStore.groupKey || 'none';
					lastShowFolders = $sortGroupStore.groupShowFolders;
					lastShowFiles = $sortGroupStore.groupShowFiles;
				} else {

					// ?? OPTIMIZATION: Deduplication - prevent double-click redundant sorts
					const sortTarget = `${$sortGroupStore.sortKey}:${$sortGroupStore.direction}`;
					const now = Date.now();
					
					// Check if clicking same sort within 700ms (double-click protection)
					if (sortTarget === lastClickTarget && now - lastClickTime < 700) {
						//llog('P2-Sort', 'DEDUPE_SKIP', `duplicate click within 700ms`);
					} else {
						lastMode = $sortGroupStore.mode;
						lastSortKey = $sortGroupStore.sortKey;
						lastSortDirection = $sortGroupStore.direction;
						lastGroupKey = $sortGroupStore.groupKey || 'none';
						lastShowFolders = $sortGroupStore.groupShowFolders;
						lastShowFiles = $sortGroupStore.groupShowFiles;
						lastClickTime = now;
						lastClickTarget = sortTarget;

						// ?? IMMEDIATE SORT: No debounce, instant response
						handleSortChange($sortGroupStore);
					}
				}
			}
		}
	}
	});

	let isResortingFlag = false; // ? Guard against concurrent resort calls

	async function handleSortChange(sortSettings: any) {
		if (isResortingFlag) {
			return;
		}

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
		isResortingFlag = true;

		const sortStart = performance.now();
		return scheduler.latest('resort', async (signal: AbortSignal) => {
			if (signal.aborted) {
				suspendThumbLoads(false);
				return;
			}

			try {
				sorting = true; // Disable scroll anchoring
				await quietUI.start();

				// 🔍 SEARCH: "p2-backend-sort" - for huge folders, reload from backend with new sort
				// CRITICAL for next agent: only "name" sort is handled by Rust; other keys use JS AdaptiveSortManager
				// HUGE_FOLDER_THRESHOLD = 5000; backend sort only when folder has more items
				const isSortByName = sortSettings.sortKey === 'name' || !sortSettings.sortKey;
				const isHugeFolder = (backendTotal ?? 0) > HUGE_FOLDER_THRESHOLD;
				const rootId = $tree.root;

				// 🔍 SEARCH: "p2-backend-filter" - TODO-18: for huge folders with showFiles/showFolders toggle,
				// reload from backend with filterKind instead of JS-filtering 2048 items.
				// CRITICAL for next agent: only kind filter is supported here; bucket filters remain JS-side.
				const showFiles = sortSettings.groupShowFiles ?? true;
				const showFolders = sortSettings.groupShowFolders ?? true;
				const hasKindFilter = !showFiles || !showFolders;
				const filterKind: 'file' | 'folder' | undefined = hasKindFilter
					? showFiles ? 'file' : 'folder'
					: undefined;

				if (isHugeFolder && rootId) {
					if (hasKindFilter) {
						llog('P2', 'HUGE_FILTER_BACKEND', `backendTotal=${backendTotal} > ${HUGE_FOLDER_THRESHOLD}: reloading from backend filterKind=${filterKind}`);
						await reloadChildrenFiltered(rootId, undefined, filterKind);
					} else if (isSortByName) {
						llog('P2', 'HUGE_SORT_BACKEND', `backendTotal=${backendTotal} > ${HUGE_FOLDER_THRESHOLD}: reloading from backend sortKey=${sortSettings.sortKey} dir=${sortSettings.direction}`);
						await reloadChildrenSorted(rootId, sortSettings.sortKey ?? 'name', sortSettings.direction ?? 'asc');
					} else {
						// Non-name sort or no filter change — fall through to JS sort
						await cmd.resortAllExpanded({
							sortKey: sortSettings.sortKey,
							direction: sortSettings.direction,
							groupKey: sortSettings.groupKey || 'none',
							mode: sortSettings.mode || 'sort',
							foldersFirst: true,
							caseInsensitive: true,
							groupShowFolders: showFolders,
							groupShowFiles: showFiles
						});
					}
				} else {
					// 1) Apply sort to data (fast: ~1ms) - bumps tree.version, triggers visible rebuild
					await cmd.resortAllExpanded({
						sortKey: sortSettings.sortKey,
						direction: sortSettings.direction,
						groupKey: sortSettings.groupKey || 'none',
						mode: sortSettings.mode || 'sort',
						foldersFirst: true,
						caseInsensitive: true,
						groupShowFolders: showFolders,
						groupShowFiles: showFiles
					});
				}
				sortVersion++; // Force Svelte reactivity

				// 2) Let Svelte flush DOM bindings
				await tick();

				// 3) Let layout settle one frame
				await new Promise((r) => requestAnimationFrame(() => r(undefined)));

				// 4) Reset scroll position for non-list views.
				// NOTE: For list mode, {#key renderKey} already recreated VirtualListHost
				// fresh at scrollTop=0, so resetToTop() is unnecessary. Calling it used to
				// set lastIndex=0 without recomputing the range â†’ blank screen.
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
							{ scope: 'perf', component: 'P2', action: 'sort.slow' },
							'Sort took unusually long',
							sortData
						);
					} else {
						// Normal sorts at debug level
						logger.debug(
							{ scope: 'perf', component: 'P2', action: 'sort' },
							'Sort completed',
							sortData
						);
					}
				});
			} catch (err) {
				console.error('[P2] Sort change failed:', err);
			} finally {
				isResortingFlag = false; // ? Clear resort guard
				sorting = false; // Re-enable scroll anchoring
				await quietUI.end();
				// ? Resume thumbnail loads after sort completes
				requestAnimationFrame(() => {
					suspendThumbLoads(false);
				});
				// Save session after sort change completes
				sessionActions.saveSession().catch(err => console.error('[P2] Failed to save session after sort:', err));
			}
		});
	}

	// Reactive path changes from parent (P1 â†’ P2 sync)
	// Trigger on folderPath OR navigationKey change (allows re-navigation to same folder)
	// IMPORTANT: Do NOT read `currentPath` here â€” it would re-trigger the effect
	// when internal navigation (back/forward/dblclick) changes currentPath, causing
	// the $effect to override internal navigation with the stale folderPath prop.
	let lastNavigationKey = 0;
	$effect(() => {
		if (folderPath && typeof window !== 'undefined') {
			const pathChanged = folderPath !== lastSyncedFolderPath;
                        const keyChanged = navigationKey !== lastNavigationKey;
                        (window as any).llog?.('P2-Effect', 'FOLDER_PATH', `path=${folderPath}|lastSync=${lastSyncedFolderPath}|changed=${pathChanged||keyChanged}`, 'effect check');

			if (pathChanged || keyChanged) {
				log.debug(SCOPE, 'navigation.triggered', 'Reactive navigation triggered', {
					folderPath,
					navigationKey,
					lastNavigationKey,
					pathChanged,
					keyChanged
				});
				lastSyncedFolderPath = folderPath;
				lastNavigationKey = navigationKey;
				(window as any).llog?.('P2-Effect', 'TRIGGER_NAV', `path=${folderPath}`, 'calling navigateTo');
				(window as any).llog?.('P2-Effect', 'TRIGGER_NAV', `path=${folderPath}`, 'calling navigateTo');
                                navigateTo(folderPath, folderName || extractFolderName(folderPath), false);
			}
		}
	});

	// History navigation
	function goBack() {
		const t0 = performance.now();
		const prev = navHistory.commitBack(panelId);
		console.log('[P2] ?? commitBack returned:', prev);
		if (prev) {
			console.log('[P2] ?? Navigating back to:', prev);
			navigateTo(prev, extractFolderName(prev), true, 'history-back');
		} else {
			console.log('[P2] ? goBack: No previous path available');
		}
	}

	function goForward() {
		const next = navHistory.commitForward(panelId);
		console.log('[P2] ?? commitForward returned:', next);
		if (next) {
			console.log('[P2] ?? Navigating forward to:', next);
			navigateTo(next, extractFolderName(next), true, 'history-forward');
		} else {
			console.log('[P2] ? goForward: No next path available');
		}
	}

	let navState = $derived($navHistory[panelId]);
	let canGoBack = $derived(navState?.back.length > 0);
	let canGoForward = $derived(navState?.forward.length > 0);

	// ============ Context Menu Handlers ============

	// 🔍 SEARCH: "p2 context menu cursor position" | "normalize right click payload"
	// CRITICAL for next agent:
	// 1) P2 right-click can arrive as a DOM MouseEvent, a row detail `{ node, x, y }`, or a grid payload `{ path, event }`.
	// 2) Always resolve cursor coordinates from the deepest mouse event first so the menu opens near the pointer.
	// 3) do-not-break rule: list, details, and grid views must all flow through this same normalizer.
	const CONTEXT_MENU_JUMP_TRACE_ID = 'CMJ1';
	function resolveContextMenuPointer(event: any): { x: number; y: number } {
		const mouseEvent =
			event instanceof MouseEvent
				? event
				: event?.event instanceof MouseEvent
					? event.event
					: event?.detail?.event instanceof MouseEvent
						? event.detail.event
						: null;

		const x =
			typeof event?.x === 'number'
				? event.x
				: typeof event?.clientX === 'number'
					? event.clientX
					: mouseEvent?.clientX ?? 0;
		const y =
			typeof event?.y === 'number'
				? event.y
				: typeof event?.clientY === 'number'
					? event.clientY
					: mouseEvent?.clientY ?? 0;

		return { x, y };
	}

	function handleRightClick(event: any, node: TreeNode | null = null) {

		// Windows-style: right-click selects the item BEFORE opening context menu
		// Handle custom event from TreeRow (has { node, x, y })
		const eventPath = typeof event?.path === 'string' ? event.path : null;
		const cachedNode = eventPath ? getNodeFromCache(eventPath) : null;
		const isCustomEvent = event?.node !== undefined || !!eventPath;
		const pointer = resolveContextMenuPointer(event);

		let hit: any;
		let targetPath: string | null;
		let isFolder: boolean;

		if (isCustomEvent) {
			// TreeRow custom event: use node directly
			targetPath = event.node?.item?.path || eventPath || null;
			isFolder = event.node?.item?.is_directory ?? cachedNode?.item?.is_directory ?? false;
			hit = {
				zone: targetPath ? 'name' : 'empty',
				itemPath: targetPath,
				isFolder
			};
			// console.log('[P2] ??? Right-click (TreeRow):', { path: targetPath, isFolder });
		} else {
			// Real DOM event: detect hit zone
			hit = detectContextHit(event);
			targetPath = hit.itemPath || node?.item?.path || null;
			isFolder = hit.itemPath ? hit.isFolder : node?.item?.is_directory || false;
			// console.log('[P2] ??? Right-click (DOM):', { zone: hit.zone, path: targetPath, isFolder });
		}

		contextHit = hit;

		// ?? SEARCH: "right-click selection" - handle selection before context menu
		// CRITICAL: Select the item FIRST (before menu opens) for Windows Explorer behavior
		// Exception: Don't select folders on right-click (only files)
		if (targetPath && hit.zone !== 'empty' && !isFolder) {
			const currentSelection = get(selection);
			const alreadySelected = currentSelection.selected.has(targetPath);
			// console.log('[P2] ??? Before selection:', { targetPath, alreadySelected, currentSize: currentSelection.selected.size });

			if (alreadySelected) {
				selection.setAnchor(targetPath);
				// console.log('[P2] ? Right-click on already selected item, preserving selection');
			} else {
				selection.set(targetPath, true); // Replace selection with this single item
				// console.log('[P2] ? Right-click selected item:', targetPath);
			}
		} else if (isFolder) {
			// Don't select folders on right-click
			console.log('[P2] ??? Right-click on folder - no checkbox selection:', targetPath);

			// Verify selection was set
			const afterSelection = get(selection);
			// console.log('[P2] ??? After selection:', { size: afterSelection.selected.size, hasTarget: afterSelection.selected.has(targetPath) });
		} else {
			// console.log('[P2] ??? No selection (empty or no targetPath):', { targetPath, zone: hit.zone });
		}

		contextMenuTarget = targetPath
			? {
					path: targetPath,
					isFolder,
					isFile: !isFolder
				}
			: null;
		/* LLOG-T:CMJ1:start */ llog('P2', 'RC', targetPath ?? currentPath ?? '-', `T:${CONTEXT_MENU_JUMP_TRACE_ID} click=${pointer.x},${pointer.y} raw=${event?.x ?? event?.clientX ?? event?.event?.clientX ?? 'na'},${event?.y ?? event?.clientY ?? event?.event?.clientY ?? 'na'}`); /* LLOG-T:CMJ1:end */

		// Compute whether this folder is already expanded (for Smart Expand gray-out)
		if (isFolder && targetPath) {
			const treeState = get(tree);
			const targetNode = Object.values(treeState.nodes).find((n) => n.item?.path === targetPath);
			targetIsExpanded = targetNode ? treeState.expanded.has(targetNode.uid) : false;
			console.log('[P2] SMART_EXPAND_STATE', { path: targetPath, uid: targetNode?.uid, expanded: targetIsExpanded });
		} else {
			targetIsExpanded = false;
		}

		contextMenuX = pointer.x;
		contextMenuY = pointer.y;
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
			// Extract node info from the row's data attributes
			const nodePath = rowEl.getAttribute('data-node-path');
			const isFolder = rowEl.getAttribute('data-is-folder') === 'true';
			if (nodePath) {
				const treeState = get(tree);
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
					'P2'
				)
			) {
				return; // Not empty space, skip
			}

			console.log('[P2] ?? Empty space click detected at:', {
				x: event.clientX,
				y: event.clientY,
				currentPath
			});

			event.preventDefault();
			event.stopPropagation();

			const action = detectEmptySpaceAction(event, lastEmptyClick, { panelId: 'P2' });
			console.log('[P2] ?? Click action:', action);

			if (action === 'double') {
				// console.log('[P2] ?? DOUBLE CLICK on empty space detected');
				const parent = parentOf(currentPath);
				// console.log('[P2] ?? Current path:', currentPath);
				// console.log('[P2] ?? Parent path:', parent);

				lastEmptyClick = null;

				if (!parent) {
					// console.log('[P2] ?? Already at root, cannot go up');
					return;
				}

				// console.log('[P2] ?? Calling goUp() to navigate to parent:', parent);
				try {
					goUp();
					// console.log('[P2] ? goUp() completed successfully');
				} catch (err) {
					console.error('[P2] ? goUp() threw error:', err);
					throw err;
				}
			} else {
				// console.log('[P2] ?? SINGLE CLICK on empty space - clearing selection');
				lastEmptyClick = updateEmptyClickStamp(event);
				selection.clear();
				// console.log('[P2] ? Selection cleared');
			}
		} catch (err) {
			console.error('[P2] ?? handleEmptySpaceClick threw exception:', err);
			console.error('[P2] ?? Error stack:', err instanceof Error ? err.stack : 'No stack trace');
		}
	}

	function appendNotification(entry: {
		type: 'success' | 'error' | 'info' | 'warning';
		message: string;
	}) {
		notifications = [...notifications.slice(-4), entry];
	}

	function showPropertiesDialog(target: ContextTarget | null) {
		console.log('[P2] showPropertiesDialog called:', {
			target,
			selectedNode,
			selectionSize: $selection.selected.size,
			selection: Array.from($selection.selected)
		});

		// Determine what to show properties for
		let targetPath = '';
		let targetName = '';
		let targetIsDirectory = false;

		if (target?.path) {
			// From context menu target
			console.log('[P2] Using context menu target');
			targetPath = target.path;
			targetName = target.path.split(/[/\\]/).pop() || target.path;
			targetIsDirectory = target.isFolder ?? false;
		} else if ($selection.selected.size === 1) {
			// From selection (single item) - Alt+Enter or keyboard shortcut
			console.log('[P2] Using selection');
			const selectedPath = Array.from($selection.selected)[0];
			const node = getNodeFromCache(selectedPath);
			if (node) {
				targetPath = node.item.path;
				targetName = node.item.name;
				targetIsDirectory = node.item.is_directory;
				console.log('[P2] Found node in cache:', { targetPath, targetName, targetIsDirectory });
			} else {
				console.warn('[P2] ?? Selected path not found in cache:', selectedPath);
			}
		} else if (selectedNode) {
			// Fallback to selectedNode (from hover/click)
			console.log('[P2] Using selectedNode (fallback)');
			targetPath = selectedNode.item.path;
			targetName = selectedNode.item.name;
			targetIsDirectory = selectedNode.item.is_directory;
		}

		if (!targetPath) {
			console.warn('[P2] ?? No target path found, showing warning');
			toast.warn('Select an item to view properties');
			return;
		}

		console.log('[P2] ? Opening properties for:', { targetPath, targetName, targetIsDirectory });
		openGlobalPropertiesDialog(targetPath, targetName, targetIsDirectory, 'P2');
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
			console.warn('[P2] New item creation succeeded without path info');
			return;
		}

		// ?? SEARCH: "early rename lock" - Set renamePath early to block refresh-folders during creation
		// This prevents the directory watcher from triggering navigateTo and destroying the grid
		renamePath = targetPath;
		renameToken += 1;
		// console.log('[P2] ?? Early renamePath set to block refresh:', targetPath);
		suppressWatcherRefresh([parentPath, targetPath], 5000);

		const parentNode = getNodeFromCache(parentPath);
		// console.log('[P2] ?? Parent node:', { parentPath, parentNode: parentNode?.item?.name, uid: parentNode?.uid });

		if (parentNode?.uid) {
			cmd.expand(parentNode.uid);
		}

		try {
			await cmd.refreshChildrenForPath(parentPath);
			// console.log('[P2] ?? Children refreshed for:', parentPath);
		} catch (err) {
			console.warn('[P2] ?? Failed to refresh after creation', err);
			notifyHint({ messageKey: 'folder.refresh_after_create_failed' });
		}

		await tick();
		await tick();

		const newNode = getNodeFromCache(targetPath) ?? null;
		// Set focusedId for blue border (arrow key nav starts here) without adding to selection (no checkbox)
		// Note: We don't call panelStateActions.setSelectedFolder here - that would trigger session save
		// Creating a new folder doesn't change navigation state, just visual focus
		selection.setFocusedId(targetPath);

		// ?? Grid view now supports inline rename via ThumbTile
		if (newNode) {
			// Skip selection to avoid checkbox showing instead of folder icon
			beginInlineRename(newNode, 'new-item', true);
			if (typeof window !== 'undefined') {
				const newName = result.name ?? targetPath.split(/[\\/]/).filter(Boolean).pop() ?? '';
				window.dispatchEvent(
					new CustomEvent('filesup:item-created', {
						detail: { path: targetPath, name: newName, kind, parentPath, source: 'P2' }
					})
				);
			}
			return;
		}

		// renamePath already set above, just increment token again if no node found
		renameToken += 1;
		if (typeof window !== 'undefined') {
			const newName = result.name ?? targetPath.split(/[\\/]/).filter(Boolean).pop() ?? '';
			window.dispatchEvent(
				new CustomEvent('filesup:item-created', {
					detail: { path: targetPath, name: newName, kind, parentPath, source: 'P2' }
				})
			);
		}
	}

	function handleOpenProperties(
		detail: { path: string; name: string; isDirectory: boolean }
	) {
		const { path } = detail;
		console.log('[P2] Opening properties for:', path);
		showPropertiesDialogStore(path); // ? Just show dialog, don't start scan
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
		// console.log('[P2] handleInlineToolbarAction:', action, path);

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
					console.warn('[P2] Unknown inline toolbar action', { action, path });
			}
		} catch (error: any) {
			console.error('[P2] Inline toolbar action failed', { action, path, error });
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'common.action_failed' });
		}
	}

	// Handle group header collapse/expand toggle
	function handleToggleGroupExpand(detail: { groupId: string }) {
		const { groupId } = detail;
		console.log('[P2] ?? toggleGroupExpand event received:', { groupId });

		const beforeState = $tree.groupExpandedState.get(groupId) ?? true;
		console.log('[P2] ?? Before toggle:', {
			groupId,
			expanded: beforeState,
			version: $tree.version
		});

		// Delegate to tree store command so groupExpandedState and version update consistently
		cmd.toggleGroupExpand(groupId);

		// Check state after (next tick)
		requestAnimationFrame(() => {
			const afterState = $tree.groupExpandedState.get(groupId) ?? true;
			console.log('[P2] ?? After toggle:', {
				groupId,
				expanded: afterState,
				version: $tree.version
			});
		});
	}

	async function handleContextMenuAction(
		detail: { action: MenuAction | 'cancel'; target: ContextTarget | null }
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
			focusTree: focusTree,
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
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="folder-tree-panel"
	bind:this={panelRoot}
	role="region"
	aria-label="Folder panel"
	onkeydown={handlePanelShortcuts}
>
	<div
		class="folder-tree-panel__navbar"
		role="none"
		onpointerdown={onNavbarPointerDown}
	>
		<FolderTreeNavBar
			{currentPath}
			{canGoBack}
			{canGoForward}
			onViewControlClose={focusTree}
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
					const srcPaths = paths.filter(p => p.endsWith('\\src') || p.endsWith('\\src-tauri'));

					suspendThumbLoads(true);
					selection.replace(paths);
					const selAfter = get(selection);

					// Resume after one frame to let grid rebuild
					requestAnimationFrame(() => suspendThumbLoads(false));
				} else if (mode === 'folders') {
					const paths = flatVisibleNodes.filter((n) => n.item.is_directory).map((n) => n.item.path);

					suspendThumbLoads(true);
					selection.replace(paths);
					requestAnimationFrame(() => suspendThumbLoads(false));
				} else if (mode === 'files') {
					const paths = flatVisibleNodes
						.filter((n) => !n.item.is_directory)
						.map((n) => n.item.path);

					suspendThumbLoads(true);
					selection.replace(paths);
					requestAnimationFrame(() => suspendThumbLoads(false));
				} else if (mode === 'none') {
					selection.clear();
				}
			}}
			onnewFolder={async () => {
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

	<!-- NEW: Tree root with proper ARIA tree role for keyboard navigation -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		class="folder-tree-panel__tree"
		class:list-mode={$viewState.mode === 'list'}
		class:grid-mode={$viewState.mode === 'grid'}
		class:gallery-mode={$viewState.mode === 'gallery'}
		class:details-mode={$viewState.mode === 'details'}
		bind:this={treeRoot}
		role="tree"
		aria-label="File list"
		tabindex="0"
		onkeydown={handleTreeKeyDown}
		onpointerdown={onTreePointerDown}
		oncontextmenu={handleEmptySpaceContextMenu}
		onclick={handleEmptySpaceClick}
		bind:this={treeContainer}
	>
		{#if $treeModeWarning?.exceeded}
			<!-- +Tree mode large folder info -->
			<div class="alert alert-info py-2 px-3 text-xs mb-2 flex items-center gap-2">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="stroke-current shrink-0 h-4 w-4"
					fill="none"
					viewBox="0 0 24 24"
					><path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
					/></svg
				>
				<span
					>When you select the "+Tree" option, we scan the entire folder tree. "{$treeModeWarning.folderName ||
						'This folder'}" contains {$treeModeWarning.total.toLocaleString()} items, so this may take
					a while. Thanks for your patience.</span
				>
			</div>
		{/if}
		{#if $loadingProgress?.active}
			<!-- Progressive loading progress bar -->
			<div class="px-3 py-2 bg-base-200 border-b border-base-300">
				<div class="flex items-center gap-2 text-xs">
					<span class="loading loading-spinner loading-xs"></span>
					<span class="flex-1">
						{#if $loadingProgress.phase === 'processing'}
							Processing {$loadingProgress.current.toLocaleString()} of {$loadingProgress.total.toLocaleString()}
							items...
						{:else if $loadingProgress.phase === 'sorting'}
							Sorting and grouping...
						{:else}
							Loading...
						{/if}
					</span>
					<span class="text-base-content/60">
						{Math.round(($loadingProgress.current / $loadingProgress.total) * 100)}%
					</span>
				</div>
				<progress
					class="progress progress-primary w-full h-1 mt-1"
					value={$loadingProgress.current}
					max={$loadingProgress.total}
				></progress>
			</div>
		{/if}



		{#if loading}
			<div class="h-32"></div>
		{:else if error}
			<div class="flex items-center justify-center h-32 text-error">
				<div class="text-center">
					<div class="text-sm">{error}</div>
				</div>
			</div>
		{:else if flatVisibleNodes.length > 0}
			{#if $viewState.mode === 'list'}
				<!-- List View: VirtualList + TreeRow -->
				{#key renderKey}
					{#if TreeRowCmp && VirtualListHostCmp}
						<VirtualListHostCmp
							bind:this={virtualListRef}
							class={sorting ? 'is-sorting' : ''}
							items={flatVisibleNodes}
							virtualCount={
								// 🔍 SEARCH: "p2-virtual-count-cap" - cap virtualCount to loaded items while backendHasMore
								// CRITICAL for next agent: using backendTotal while loading causes white screen —
								// VLH allocates scroll height for all 1733 rows but only 256 are in items[].
								// User can scroll to row 280 → items.slice(280,280)=[] → empty viewport.
								// Cap to flatVisibleNodes.length so scroll height = loaded data only.
								// Scrollbar grows progressively as pages arrive. When fully loaded, use backendTotal.
								backendHasMore ? flatVisibleNodes.length : (backendTotal ?? undefined)
							}
					startOffset={evictedOffset || undefined}
							rowHeight={virtualRowHeight}
							columns={1}
							columnsAuto={false}
							overscanScreens={1.0}
							keyProp="uid"
							logDebug={true}
							onrangechange={onVirtualRangeChange}
							let:visible={visibleNodes}
						>
							{#each visibleNodes as node, index (node.uid ?? index)}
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
									{getParentTriState}
									{toggleHierarchicalSelection}
									{updateParentStatesUpward}
									clipUnselectCb={checkClipboardOnUncheck}
									onToggle={(d) => onToggle({ detail: d } as any)}
									onToggleGroupExpand={(d) => handleToggleGroupExpand({ detail: d } as any)}
									onSelectNode={(d) => onSelectNode({ detail: d } as any)}
									onDoubleClick={(d) => {
										const n = d.node;
										if (n?.item?.is_directory) {
											navigateTo(n.item.path, n.item.name);
										} else if (n?.item?.path) {
											openFileInPreferredViewer(n.item.path);
										}
									}}
									onTreeContextMenu={(d) => {
										handleRightClick(d, node);
									}}
									onRequestRename={(d) => handleRenameRequest({ detail: d } as any)}
									onRenameCommit={(d) => handleRenameCommit({ detail: d } as any)}
									onRenameCancel={(d) => handleRenameCancel({ detail: d } as any)}
									onInlineAction={(d) => handleInlineToolbarAction(d)}
									onRowKeydown={(d) => handleRowKeydown({ detail: d } as any)}
									onDropItems={(d) => handleRowDrop({ detail: d } as any)}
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
						groupKey={$sortGroupStore.groupKey}
						mode={$sortGroupStore.mode}
						panelElement={panelRoot}
						iconSize={$viewState.size}
						{TreeRowDetsCmp}
						{TableHeadersCmp}
						{loading}
						{renamePath}
						{renameToken}
						folderPath={currentPath || ''}
						{getParentTriState}
						{toggleHierarchicalSelection}
						{updateParentStatesUpward}
						clipUnselectCb={checkClipboardOnUncheck}
						ontoggle={(d: any) => onToggle({ detail: d } as any)}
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
							handleRightClick(detail, detail.node);
						}}
						onsortChange={(detail) => {
							handleSortChange(detail);
						}}
						onfiltersChanged={(detail: any) => {
							console.log('?? [P2] Group filters changed:', detail);

							// Update isOnlyFiles state from event
							if (detail.isOnlyFiles !== undefined) {
								filterIsOnlyFiles = detail.isOnlyFiles;
								console.log('?? [P2] isOnlyFiles updated:', filterIsOnlyFiles);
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
						ondropItems={(detail: any) => handleRowDrop({ detail } as any)}
					/> <!-- DetailsViewCmp -->
				{/if}
			{:else if $viewState.mode === 'grid' || $viewState.mode === 'gallery'}
				<!-- Grid View: ThumbGrid with optional group headers -->
				{#await import('$lib/folderTree/thumbnail/thumb-grid.svelte')}
					<div class="flex items-center justify-center h-32">
						<span class="loading loading-spinner loading-md"></span>
					</div>
				{:then ThumbGridModule}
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
												console.log('[P2 Grid Grouped] ?? keyselect event:', detail.path);
												selection.toggle(detail.path, true);
												selection.setFocusedId(detail.path);
											}}
											onkeyopen={(detail: any) => {
												console.log('[P2 Grid Grouped] ?? keyopen event:', detail.path);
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
											oncontextmenu={(detail: any) => {
												handleRightClick(detail, getNodeFromCache(detail?.path ?? ''));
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
								console.log(
									`[P2 Grid] Ungrouped mode: ${gridItems.length} items (size: ${gridSize})`
								);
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
									console.log('[P2 Grid] ?? keyselect event:', detail.path);
									selection.toggle(detail.path, true);
									selection.setFocusedId(detail.path);
								}}
								onkeyopen={(detail: any) => {
									console.log('[P2 Grid] ?? keyopen event:', detail.path);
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
								oncontextmenu={(detail: any) => {
									handleRightClick(detail, getNodeFromCache(detail?.path ?? ''));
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
			<div class="flex items-center justify-center h-32 text-base-content/60">
				<div class="text-center">
					<div class="text-sm">No items to display</div>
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
			console.log('[P2] ZIP done event received');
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
			console.error('[P2] ZIP error event received:', e);
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'zip.create_failed' });
			zipDialogOpen = false;
			zipSources = [];
			zipDestPath = '';
			zipJobId = undefined;
		}}
		oncanceled={() => {
			console.log('[P2] ZIP canceled event received');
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

<NotificationToast
	{notifications}
	onclose={(detail) => {
		const idx = detail?.index ?? 0;
		notifications = notifications.filter((_, i) => i !== idx);
	}}
/>

<!-- Progress toasts for file operations (copy/paste/move) -->
<OpsToasts />

<!-- Default export for TypeScript -->
export default FolderTreePanel;

<style>
	.folder-tree-panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		width: 100%;
		min-width: 0;
		overflow-x: hidden;
		outline: none; /* Remove focus border when panel receives focus */
	}

	/* NEW: Active panel indication - blue border when any element inside has focus */
	.folder-tree-panel:focus-within {
		outline: 2px solid var(--accent, #3b82f6);
		outline-offset: -2px;
	}

	.folder-tree-panel__navbar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem;
		min-width: 0;
		overflow: hidden;
		border-bottom: 1px solid var(--border-color, #e5e7eb);
	}

	.folder-tree-panel__navbar :global(.folder-tree-navbar) {
		width: 100%;
		min-width: 0;
		overflow: hidden;
	}

	.folder-tree-panel__tree {
		flex: 1;
		overflow-y: auto;
		position: relative;
		min-height: 200px; /* ?? FIX: Ensure minimum height for VirtualListHost viewport calculation */
		outline: none; /* Remove focus outline */

		/* Thin scrollbar - Firefox */
		scrollbar-width: thin;
		scrollbar-color: hsl(var(--bc) / 0.2) transparent;
	}

	.folder-tree-panel__tree.list-mode,
	.folder-tree-panel__tree.grid-mode,
	.folder-tree-panel__tree.gallery-mode {
		overflow-x: hidden;
	}

	.folder-tree-panel__tree.details-mode {
		overflow-x: auto;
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

