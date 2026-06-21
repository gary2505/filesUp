<!-- Details Tree Row - Table row with hierarchy and columns (P2 version) -->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import ExpandButton from './ExpandButton.svelte';
	import IconSelect from '$lib/folderTree/parts/IconSelect.svelte';
	import NameCellWithThumb from '$lib/folderTree/cells/NameCellWithThumb.svelte';
	import { onMount, onDestroy } from 'svelte';
	import { createClickController } from '$lib/system/ux-controller/click-controller';
	import { createDebugLogger } from '$lib/system/index';
	import {
		getCached as getFolderStatsCached,
		setCached as setFolderStatsCached
	} from '$lib/folderTree/properties/folder-stats-cache';
	import {
		folderStatsVersion,
		requestFolderStats,
		cancelHoverScan
	} from '$lib/folderTree/properties/folder-stats-store';
	import {
		startLightweightBackgroundScan,
		cancelBackgroundFolderScan
	} from '$lib/folderTree/properties/folder-properties-store';
	import { subscribeFolderScan } from '$lib/folderTree/properties/folder-scan-service';
	import { columnWidthsStore } from '../store/columnWidths.store';
	import { formatItemTooltip } from '$lib/P2/utils/tooltipFormatter';
	import { fontSize as fontSizeSetting } from '$lib/features/settings/settings-store';
	import {
		getBaseFontSize,
		getAdjustedFontSize,
		fontSizeToString,
		type FontSizeSetting
	} from '$lib/shared/fontSizeUtils';
	import { normalizePathId } from '$lib/shared/path-id';
	import CompareStatusBadge from '$lib/features/compare/CompareStatusBadge.svelte';
	import { getNodeForAbsPath } from '$lib/features/compare/compare-adapter';
	import { compareStore } from '$lib/features/compare/compare-store.svelte';
	import { compareModeCtrl } from '$lib/features/compare/compare-mode-controller.svelte';
	const compareModeActive = $derived(compareModeCtrl.compareModeActive);
	import { llog } from '$lib/system/logging/llog';
	import { appSettings } from '$lib/features/settings/settings-store';
	import type { NodeStatus } from '$lib/features/compare/compare-types';
	import { p3PreviewPath } from '$lib/P3/Preview/stores/p3.store';

	type ToolbarAction = 'rename' | 'copy' | 'cut' | 'paste' | 'delete' | 'bookmark';

	// P2 version - for details view with columns

	let {
		node,
		level = 1,
		selection = null,
		chevronController = null,
		onHoverPrefetch = null,
		renamePath = null,
		renameToken = 0,
		getParentTriState = null,
		toggleHierarchicalSelection = null,
		updateParentStatesUpward = null,
		clipUnselectCb = null as ((path: string, kind: 'folder' | 'file') => void) | null,
		viewMode = 'details',
		hideDateColumn = false,
		iconSize = 'medium',
		onselectNode = null,
		ondoubleClick = null,
		onkeydown = null,
		ontoggle = null,
		ontoggleGroupExpand = null,
		oncontextmenu = null,
		onrequestRename = null,
		onrenameCommit = null,
		onrenameCancel = null,
		oninlineAction = null,
		onopenProperties = null,
		ondropItems = null,
	}: {
		node: TreeNode;
		level?: number;
		selection?: any;
		chevronController?: any;
		onHoverPrefetch?: ((node: TreeNode) => void) | null;
		renamePath?: string | null;
		renameToken?: number;
		getParentTriState?: ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null;
		toggleHierarchicalSelection?: ((nodePath: string) => void) | null;
		updateParentStatesUpward?: ((childPath: string) => void) | null;
		clipUnselectCb?: ((path: string, kind: 'folder' | 'file') => void) | null;
		viewMode?: 'list' | 'grid' | 'gallery' | 'details';
		hideDateColumn?: boolean;
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		onselectNode?: ((detail: { node: TreeNode; event: MouseEvent | KeyboardEvent; multi?: boolean; clickedName?: boolean }) => void) | null;
		ondoubleClick?: ((detail: { node: TreeNode; event: MouseEvent }) => void) | null;
		onkeydown?: ((detail: { key: string; node: TreeNode; event: KeyboardEvent }) => void) | null;
		ontoggle?: ((detail: { node: TreeNode; path?: string; expanded: boolean; mode?: string; collapseSiblings?: boolean; toggleAllSiblings?: boolean }) => void) | null;
		ontoggleGroupExpand?: ((detail: { groupId: string }) => void) | null;
		oncontextmenu?: ((detail: { node: TreeNode; x: number; y: number }) => void) | null;
		onrequestRename?: ((detail: { node: TreeNode; reason: 'button' | 'keyboard' }) => void) | null;
		onrenameCommit?: ((detail: { node: TreeNode; newName: string }) => void) | null;
		onrenameCancel?: ((detail: { node: TreeNode; reason: 'empty' | 'unchanged' | 'manual' }) => void) | null;
		oninlineAction?: ((detail: { node: TreeNode; action: ToolbarAction; path: string; name: string; isDir: boolean }) => void) | null;
		onopenProperties?: ((detail: { path: string; name: string; isDirectory: boolean }) => void) | null;
		ondropItems?: ((detail: { sourcePaths: string[]; targetPath: string; operation: 'copy' | 'move' }) => void) | null;
	} = $props();

	let baseColSpan = $derived(hideDateColumn ? 3 : 4);
	let groupColSpan = $derived(compareModeActive ? baseColSpan + 1 : baseColSpan);

	// Check if this is a group header
	let isGroupHeader = $derived((node?.item as any)?.kind === 'group');
	let isPlaceholder = $derived(!!(node as any)?._isPlaceholder);
	/** True when this placeholder's missing file/folder was found in the Windows Recycle Bin */
	let isRecycleBinDeleted = $derived.by(() => {
		if (!isPlaceholder) return false;
		const key = (node as any)?._compareKey;
		if (!key) return false;
		const cn = compareStore.nodes.get(key);
		return !!cn?.inRecycleBin;
	});

	// Compare badge (shows status when comparison is active)
	// Runes automatically track compareStore.keys.length changes
	let compareNode = $derived(compareStore.keys.length > 0 && node?.item?.path ? getNodeForAbsPath(node.item.path, 'left') : null);

	// Diagnostic: log first 3 compareNode updates
	let logCount = 0;
	$effect(() => {
		if (compareNode && logCount < 3) {
			logCount++;
		}
	});

	// Compare Tip column: symbol + delta + color + tooltip (only in compare mode)
	let tipSymbol = $derived(compareNode ? getTipSymbol(compareNode.status) : '');
	let tipDelta = $derived(compareNode ? getDeltaLabel(compareNode) : '');
	let tipColor = $derived(compareNode ? getTipColor(compareNode.status) : '');
	let tipTooltip = $derived(compareNode ? getTipTooltip(compareNode) : '');
	let compareRowBg = $derived(compareNode && compareModeActive ? getCompareRowBg(compareNode.status) : '');

	function getTipSymbol(status: NodeStatus): string {
		switch (status) {
			case 'same': return '=';
			case 'diff': case 'type-mismatch': return '≠';
			case 'left-only': return 'L+';
			case 'right-only': return 'R+';
			case 'error': case 'conflict': return '!';
			default: return '';
		}
	}

	function getDeltaLabel(cn: { status: NodeStatus; left?: { size?: number }; right?: { size?: number }; isDir: boolean }): string {
		if (cn.status === 'same') return '';
		if (cn.status === 'left-only') return '';
		if (cn.status === 'right-only') return '';
		if (cn.status === 'error' || cn.status === 'conflict') return '';
		// Modified: show size delta (keep ≤8 chars)
		const ls = cn.left?.size ?? 0;
		const rs = cn.right?.size ?? 0;
		const delta = ls - rs;
		if (delta === 0) return '';
		const sign = delta > 0 ? '+' : '';
		return sign + formatDeltaBytesShort(delta);
	}

	function formatDeltaBytesShort(bytes: number): string {
		const abs = Math.abs(bytes);
		if (abs === 0) return '0';
		if (abs < 1024) return `${bytes}B`;
		if (abs < 1048576) return `${(bytes / 1024).toFixed(1)}K`;
		if (abs < 1073741824) return `${(bytes / 1048576).toFixed(1)}M`;
		return `${(bytes / 1073741824).toFixed(1)}G`;
	}

	function getTipColor(status: NodeStatus): string {
		switch (status) {
			case 'same': return '';
			case 'diff': case 'type-mismatch': return '#eab308'; /* yellow */
			case 'left-only': return '#3b82f6'; /* blue */
			case 'right-only': return '#22c55e'; /* green */
			case 'error': case 'conflict': return 'var(--cmp-error)';
			default: return '';
		}
	}

	function getTipTooltip(cn: { status: NodeStatus; left?: { size?: number }; right?: { size?: number }; isDir: boolean }): string {
		if (cn.status === 'same') return 'Same';
		if (cn.status === 'left-only') return 'New (exists only on left)';
		if (cn.status === 'right-only') return 'Missing (exists only on right)';
		if (cn.status === 'error') return 'Error reading';
		const ls = cn.left?.size ?? 0;
		const rs = cn.right?.size ?? 0;
		const delta = ls - rs;
		const sign = delta >= 0 ? '+' : '';
		return `Modified · ΔSize ${sign}${formatDeltaBytes(delta)}`;
	}

	function formatDeltaBytes(bytes: number): string {
		const abs = Math.abs(bytes);
		if (abs < 1024) return `${bytes}B`;
		if (abs < 1048576) return `${(bytes / 1024).toFixed(1)}KB`;
		return `${(bytes / 1048576).toFixed(1)}MB`;
	}

	function getCompareRowBg(status: NodeStatus): string {
		switch (status) {
			case 'diff': case 'type-mismatch': return '#eab308'; /* yellow */
			case 'left-only': return '#3b82f6'; /* blue */
			case 'right-only': return '#22c55e'; /* green */
			case 'error': case 'conflict': return 'var(--cmp-error)';
			default: return '';
		}
	}

	$effect(() => {
		if (isGroupHeader) {
			// console.log('[TreeRowDets] 🎯 GROUP HEADER RENDERED:', {
			//   groupId: node.item.path,
			//   groupName: node.item.name,
			//   expanded: node.expanded,
			//   childCount: node.children?.length ?? 0,
			//   level
			// });
		}
	});

	let isRenameTarget = $derived(!!renamePath && node?.item?.path === renamePath);

	// Calculate tri-state for folders with children
	let triState: 'checked' | 'mixed' | 'unchecked' = $state('unchecked');
	let isFocused = $state(false);
	let rowIdN = $derived(node?.item?.path ? normalizePathId(node.item.path) : null);

	$effect(() => {
		const sel = selection ? $selection : null;

		if (!sel || !rowIdN) {
			isFocused = false;
			if (!getParentTriState || !node.children || node.children.length === 0) {
				triState = 'unchecked';
			}
			if (node.item.is_directory) {
				//llog('TreeRowDets', 'EFFECT_SKIP', `path=${node.item.path}|hasSel=${!!sel}|hasRowIdN=${!!rowIdN}|childrenLen=${node.children?.length ?? 0}`);
			}
		} else {
			const focusedIdN = sel.focusedId ? normalizePathId(sel.focusedId) : null;
			isFocused = !!focusedIdN && focusedIdN === rowIdN;

			// 🔍 SEARCH: "directory tri-state render" - details rows must mirror list rows so
			// mixed parents render immediately on first expand and after child uncheck.
			if (getParentTriState && node.item.is_directory) {
				triState = getParentTriState(node);
			} else {
				const isSelected = sel.selected?.has?.(node.item.path) ?? false;
				triState = isSelected ? 'checked' : 'unchecked';
			}
		}
	});

	// Selection state for CSS class binding
	let isSelected = $derived((triState as 'checked' | 'mixed' | 'unchecked') === 'checked' || (triState as 'checked' | 'mixed' | 'unchecked') === 'mixed');
	// Preview active: highlight in P2 when this file is open in P3 preview
	let isPreviewActive = $derived(!node.item.is_directory && $p3PreviewPath != null && $p3PreviewPath.toLowerCase() === node.item.path?.toLowerCase());

	const debug = createDebugLogger('TreeRowDets');
	const log = debug; // Alias for compatibility
	const SCOPE = 'ui' as const;

	let thumbnailSize: 'xs' | 'sm' | 'md' | 'lg' = $derived(
		iconSize === 'small'
			? 'xs'
			: iconSize === 'medium'
				? 'sm'
				: iconSize === 'large'
					? 'md'
					: 'lg'
	);

	// Dynamic font sizes based on fontSize setting and iconSize
	let nameFontSize: string = $state('');
	let secondaryFontSize: string = $state('');
	$effect(() => {
		// Get base font size from settings
		const baseFontSize = getBaseFontSize($fontSizeSetting as unknown as FontSizeSetting);

		// Get adjusted sizes based on icon size
		const sizes = getAdjustedFontSize(baseFontSize, iconSize);
		nameFontSize = fontSizeToString(sizes.name);
		secondaryFontSize = fontSizeToString(sizes.secondary);
	});

	// Tooltip with full file/folder info (reactive to folderStatsVersion)
	let tooltip = $state('');
	$effect(() => {
		// Subscribe to folderStatsVersion to trigger re-render when any folder stats update
		const _version = $folderStatsVersion;

		if (node?.item) {
			// Use pre-attached stats if available (from buildFlatVisibleNodes)
			const folderStats = node.item.is_directory
				? (node as any)._cachedStats?.stats || getFolderStatsCached(node.item.path)?.stats
				: null;
			tooltip = formatItemTooltip(node.item, folderStats);
		} else {
			tooltip = '';
		}
	});

	// ✅ Reactive: Update folder size when cache version changes (e.g., after Properties recalculation)
	$effect(() => {
		const _version = $folderStatsVersion;
		if (node?.item?.is_directory && !isGroupHeader && !folderSizeLoading && node.item.path) {
			const cached = getFolderStatsCached(node.item.path);
			if (cached) {
				const newLabel = formatBytes(cached.stats.size_bytes);
				if (newLabel !== folderSizeLabel) {
					folderSizeLabel = newLabel;
					folderFileCount = cached.stats.file_count;
					folderFolderCount = cached.stats.folder_count;
				}
			}
		}
	});

	// ✅ Folder size state (display only - scanning done via Properties dialog)
	let folderSizeLabel: string = $state('');
	let folderSizeLoading = $state(false);
	let folderFileCount: number = $state(0);
	let folderFolderCount: number = $state(0);
	let lastNodePath: string | null = $state(null);
	let activeScanId: string | null = null; // Track active scan for cleanup
	let unlistenScan: (() => void) | null = null; // ✅ Direct subscription cleanup

	// ⚡ OPTION 3: IntersectionObserver for deferring off-screen scans
	let rowElement = $state<HTMLTableRowElement | null>(null);
	let hasBeenVisible = $state(false);
	let observer: IntersectionObserver | null = null;

	// Svelte 5: props are inherently reactive, no dependency tracking needed

	function handleDragStart(e: DragEvent) {
		if (isRenameTarget) {
			e.preventDefault();
			return;
		}

		const selectedPaths = selection ? Array.from($selection.selected) : [node.item.path];
		const pathsToDrag = selectedPaths.includes(node.item.path) ? selectedPaths : [node.item.path];

		e.dataTransfer?.setData('application/x-filesup-paths', JSON.stringify(pathsToDrag));
		e.dataTransfer!.effectAllowed = 'copyMove';
	}

	function handleDragOver(e: DragEvent) {
		if (node.item.is_directory) {
			e.preventDefault();
			e.dataTransfer!.dropEffect = e.ctrlKey ? 'copy' : 'move';
			(e.currentTarget as HTMLElement).classList.add('drag-over');
		}
	}

	function handleDragLeave(e: DragEvent) {
		(e.currentTarget as HTMLElement).classList.remove('drag-over');
	}

	function handleDrop(e: DragEvent) {
		(e.currentTarget as HTMLElement).classList.remove('drag-over');
		if (!node.item.is_directory) return;

		e.preventDefault();
		const pathsJson = e.dataTransfer?.getData('application/x-filesup-paths');
		if (pathsJson) {
			const sourcePaths = JSON.parse(pathsJson);
			const targetPath = node.item.path;
			ondropItems?.({ sourcePaths, targetPath, operation: e.ctrlKey ? 'copy' : 'move' });
		}
	}

	function handleSizeClick(event: MouseEvent) {
		console.log(`[FolderSize] 🖱️ Size column clicked for: ${node.item.path}`, {
			name: node.item.name,
			is_directory: node.item.is_directory,
			current_label: folderSizeLabel
		});
		event.stopPropagation();
		onopenProperties?.({
			path: node.item.path,
			name: node.item.name,
			isDirectory: node.item.is_directory
		});
	}

	const clickController = createClickController({
		onSingle: (e: MouseEvent) => {
			const multi = e.ctrlKey || e.metaKey;
			const target = e.target as HTMLElement;

			// 🔍 DETAILED CLICK DEBUG
			// console.log('[TreeRowDets] 🖱️ CLICK DEBUG:', { fileName: node.item.name, targetTag: target.tagName, targetClass: target.className, targetText: target.textContent?.substring(0, 30), hasDataAttr: target.hasAttribute('data-name-text'), targetHTML: target.outerHTML?.substring(0, 200) });

			// 🔍 SEARCH: "rename click detection" - check if clicked on name text
			const nameTextEl = target.closest('[data-name-text="true"]') as HTMLElement;
			const clickedNameText = !!nameTextEl;
			const clickedRenameInput = !!target.closest('[data-rename-input="true"]');

			console.log('[TreeRowDets] 🎯 Click target analysis:', {
				clickedNameText,
				foundElement: nameTextEl
					? {
							tag: nameTextEl.tagName,
							class: nameTextEl.className,
							text: nameTextEl.textContent?.substring(0, 30),
							width: nameTextEl.offsetWidth
						}
					: null,
				clickX: e.offsetX,
				clickY: e.offsetY
			});

			// Log cell and name widths
			const nameCell = target.closest('.name-column') as HTMLElement;
			if (nameCell && nameTextEl) {
				console.log('[TreeRowDets] 📏 Width check:', {
					cellWidth: nameCell.offsetWidth,
					nameWidth: nameTextEl.offsetWidth,
					clickedNameText,
					fileName: node.item.name
				});
			}

			// Don't process if clicked rename input
			if (clickedRenameInput) return;

			onselectNode?.({
				node,
				event: e,
				multi,
				clickedName: clickedNameText // Pass flag to parent
			});
		},
		onDouble: (e: MouseEvent) => {
			ondoubleClick?.({ node, event: e });
		}
	});

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			const multi = event.ctrlKey || event.metaKey;
			onselectNode?.({ node, event: event as any, multi });
		}
		onkeydown?.({ key: event.key, node, event });
	}

	function handleExpandClick(detail: { node: TreeNode; path?: string; expanded: boolean; mode?: string; collapseSiblings?: boolean; toggleAllSiblings?: boolean }) {
		const { node: toggledNode, expanded, mode, collapseSiblings, toggleAllSiblings } = detail;
		const toggledPath = detail.path ?? toggledNode.item.path;

		const forwardPayload = {
			node: toggledNode,
			path: toggledPath,
			expanded,
			mode,
			collapseSiblings,
			toggleAllSiblings
		};

		ontoggle?.(forwardPayload);
	}

	function handleNameClick(detail: { event: MouseEvent }) {
		const mouseEvent = detail.event;
		const multi = mouseEvent && (mouseEvent.ctrlKey || mouseEvent.metaKey);
		onselectNode?.({ node, event: mouseEvent, multi });
	}

	function handleNameDoubleClick(detail: { event: MouseEvent }) {
		const mouseEvent = detail.event;
		ondoubleClick?.({ node, event: mouseEvent });
	}

	function handleIconClick(_detail: { selection: any; action: string; keys: string[] }) {
		// Selection was already toggled in the store directly by IconSelect.
		// Do NOT call onselectNode here — it would override the toggle with selection.set().
	}

	function handleInlineAction(
		detail: { action: ToolbarAction; path: string; name: string; isDir: boolean }
	) {
		const { action, path, name, isDir } = detail;
		debug.debug('ui', 'inlineAction', 'TreeRowDets inline toolbar action', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			action,
			targetPath: path,
			targetName: name,
			isDir
		});
		oninlineAction?.({ node, action, path, name, isDir });
	}

	function handleRenameRequest(detail: { reason: 'button' | 'keyboard' }) {
		if (isGroupHeader) return;
		onrequestRename?.({ node, reason: detail.reason });
	}

	function handleRenameCommit(detail: { newName: string }) {
		if (isGroupHeader) return;
		onrenameCommit?.({ node, newName: detail.newName });
	}

	function handleRenameCancel(detail: { reason: 'empty' | 'unchanged' | 'manual' }) {
		if (isGroupHeader) return;
		onrenameCancel?.({ node, reason: detail.reason });
	}

	function handleMouseEnter() {
		// Hover prefetch for folder expansion
		if (onHoverPrefetch && node?.item?.is_directory && !node.expanded) {
			onHoverPrefetch(node);
		}
		// Request folder stats scan on hover (debounced)
		if (node?.item?.is_directory) {
			requestFolderStats(node.item.path, 'hover');
		}
	}

	function handleMouseLeave() {
		if (node?.item?.is_directory) {
			cancelHoverScan(node.item.path);
		}
	}

	// Format functions for columns
	function formatBytes(bytes?: number): string {
		if (bytes === undefined || bytes === null) return '';
		if (bytes === 0) return '0 B'; // ✅ Show "0 B" for empty folders
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	// ✅ NEW: Get folder mtime for cache validation
	function getFolderMtimeMs(): number {
		const item = node?.item as any;
		if (!item) return 0;
		const timestamp = item.mtime || item.modified || item.modifiedAt || item.dateModified;
		if (!timestamp) return 0;
		const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
		return ms;
	}

	// Reset folder size display state
	async function resetFolderSizeState() {
		// ✅ Clean up direct subscription first
		if (unlistenScan) {
			unlistenScan();
			unlistenScan = null;
		}

		// Cancel active background scan if any (includes GPS/listener cleanup)
		if (activeScanId) {
			console.log(`[FolderSize] 🛑 Cancelling scan on navigation: ${activeScanId}`);
			try {
				await cancelBackgroundFolderScan(activeScanId);
			} catch (error) {
				console.warn(`[FolderSize] Failed to cancel scan:`, error);
			}
			activeScanId = null;
		}

		folderSizeLoading = false;
		folderSizeLabel = '';
		folderFileCount = 0;
		folderFolderCount = 0;
	}

	onMount(() => {
		// ⚡ OPTION 3: Set up IntersectionObserver to defer folder size scans for off-screen rows
		observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting && !hasBeenVisible) {
						hasBeenVisible = true;
						// Trigger folder size calculation when row first becomes visible
						if (node?.item?.is_directory && viewMode === 'details' && !isGroupHeader) {
							ensureFolderSize();
						}
						// Stop observing after first visibility
						observer?.disconnect();
						observer = null;
						break;
					}
				}
			},
			{
				root: null, // viewport
				threshold: 0.1 // trigger when 10% visible
			}
		);

		if (rowElement) {
			observer.observe(rowElement);
		}
	});

	onDestroy(() => {
		observer?.disconnect();
		observer = null;
		// ✅ Clean up direct scan subscription
		if (unlistenScan) {
			unlistenScan();
			unlistenScan = null;
		}
	});

	// ✅ Ensure folder size (cache-first, NO AUTO SCAN - user must open Properties)
	async function ensureFolderSize() {
		if (!node?.item?.is_directory || isGroupHeader) return;
		if (viewMode !== 'details') return;

		const path = node.item.path;
		if (!path) return;

		// ✅ Check piggybacked isEmpty flag FIRST (from readDir, zero extra I/O)
		if ((node.item as any).isEmpty === true) {
			folderSizeLabel = '0 B';
			folderFileCount = 0;
			folderFolderCount = 0;

			// Cache the result
			setFolderStatsCached(
				path,
				{
					size_bytes: 0,
					size_on_disk_bytes: 0,
					file_count: 0,
					folder_count: 0,
					max_depth: 0,
					image_count: 0,
					music_count: 0,
					document_count: 0,
					video_count: 0
				},
				getFolderMtimeMs() || Date.now()
			);

			return;
		}

		// ✅ Check cache - if exists, show it
		// OPTIMIZATION: Try pre-attached stats first (from buildFlatVisibleNodes)
		const preAttached = (node as any)._cachedStats;
		const cached = preAttached || getFolderStatsCached(path);

		if (cached) {
			log.debug(SCOPE, 'size.cached', 'Using cached folder size', {
				path,
				size_bytes: cached.stats.size_bytes,
				source: preAttached ? 'pre-attached' : 'cache-lookup'
			});
			folderSizeLabel = formatBytes(cached.stats.size_bytes);
			folderFileCount = cached.stats.file_count;
			folderFolderCount = cached.stats.folder_count;
			return;
		}

		// ✅ NO CACHE: Auto-start BACKGROUND scan for visible folders (no dialog)
		folderSizeLoading = true;

		// ✅ Start lightweight scan with DIRECT subscription (no shared state pollution)
		try {
			const scanId = await startLightweightBackgroundScan(path);
			if (scanId) {
				activeScanId = scanId;

				// ✅ Subscribe directly to THIS scan's events
				unlistenScan = await subscribeFolderScan(scanId, (progress) => {
					const terminal = progress.done || progress.cancelled || !!progress.error;

					if (progress.done && !progress.cancelled && !progress.error) {
						// Scan complete - update display
						// Cache the result
						setFolderStatsCached(path, progress.stats, getFolderMtimeMs() || Date.now());

						// Update display
						folderSizeLabel = formatBytes(progress.stats.size_bytes);
						folderFileCount = progress.stats.file_count;
						folderFolderCount = progress.stats.folder_count;
						folderSizeLoading = false;
						activeScanId = null;
					} else if (terminal) {
						// Cancelled or error - stop loading
						folderSizeLoading = false;
						activeScanId = null;
					}

					// Clean up subscription after terminal event
					if (terminal && unlistenScan) {
						unlistenScan();
						unlistenScan = null;
					}
				});
			}
		} catch (error) {
			console.error(`[FolderSize] ❌ Failed to start background scan:`, error);
			folderSizeLoading = false;
		}
	}

	// ✅ Retry scan on click (when stuck in loading state) - now just opens Properties
	function retryFolderScan() {
		if (!node?.item?.is_directory) return;

		console.log(`[FolderSize] 🔄 Opening properties for: ${node.item.name}`);
		handleSizeClick(new MouseEvent('click'));
	}

	// 🗑️ OLD: Reactive block for shared store removed - now using direct subscription per row

	// ✅ Reactive: track node changes and cleanup old scans
	$effect(() => {
		const nodePath = node?.item?.path ?? null;

		// Component reused by virtual list for another row → reset state
		if (nodePath !== lastNodePath) {
			if (lastNodePath !== null) {
				resetFolderSizeState();
			}
			lastNodePath = nodePath;
			hasBeenVisible = false; // Reset visibility flag for new node
		}

		// ⚡ OPTION 3: Don't immediately call ensureFolderSize() here
		// IntersectionObserver will call it when row becomes visible
		// This prevents expensive scans for off-screen folders
		if (!node?.item?.is_directory) {
			folderSizeLabel = '';
			folderSizeLoading = false;
		}
	});

	function formatDate(timestamp?: number): string {
		if (!timestamp) return '—';
		const date = new Date(timestamp);
		const month = date.getMonth() + 1;
		const day = date.getDate();
		const year = date.getFullYear().toString().slice(-2); // 2-digit year
		const hours = date.getHours().toString().padStart(2, '0');
		const minutes = date.getMinutes().toString().padStart(2, '0');
		return `${month}/${day}/${year} ${hours}:${minutes}`;
	}

	function getFileType(): string {
		if (node.item.is_directory || (node.item as any).kind === 'folder') return 'Folder';
		const name = node.item.name;
		const ext = name.split('.').pop()?.toLowerCase();
		if (!ext) return 'File';
		return ext.toUpperCase() + ' file';
	}

	function getModifiedDate(): string {
		const item = node.item as any;
		const timestamp = item.mtime || item.modified || item.modifiedAt || item.dateModified;

		if (timestamp) {
			const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
			return formatDate(ms);
		}
		return '—';
	}

	function getCreatedDate(): string {
		const item = node.item as any;
		const timestamp = item.ctime || item.created || item.createdAt || item.dateCreated;

		if (timestamp) {
			const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
			return formatDate(ms);
		}
		return '—';
	}

	// Build tooltip with file details
	let tooltipText = $derived(node.item.is_directory
		? [
				`📁 ${node.item.name}`,
				folderSizeLabel ? `Size: ${folderSizeLabel}` : null,
				folderFileCount > 0 || folderFolderCount > 0
					? `Contents: ${folderFileCount} files, ${folderFolderCount} folders`
					: null,
				`Modified: ${getModifiedDate()}`
			]
				.filter(Boolean)
				.join('\n')
		: [
				`Name: ${node.item.name}`,
				`Type: ${getFileType()}`,
				node.item.size ? `Size: ${formatBytes(node.item.size)}` : null,
				`Modified: ${getModifiedDate()}`,
				`Created: ${getCreatedDate()}`
			]
				.filter(Boolean)
				.join('\n')
	);
</script>

{#if isGroupHeader}
	<!-- GROUP HEADER: Special row for group mode (Windows 11–style) -->
	<tr class="group-header">
		<td class="group-header-cell" colspan={groupColSpan}>
			<div class="group-header-content" style="padding-left: {(level - 1) * 20}px;">
				<button
					class="group-header-chevron-btn"
					type="button"
					onclick={(e) => {
						e.stopPropagation();
						console.log('[TreeRowDets] 🔘 Group chevron CLICKED:', {
							groupId: node.item.path,
							currentNodeExpanded: node.expanded,
						willDispatchToggle: true
					});
						requestAnimationFrame(() => {
							console.log('[TreeRowDets] 🔘 After dispatch:', {
								groupId: node.item.path,
								nodeExpandedAfter: node.expanded
							});
						});
					}}
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault();
						console.log('[TreeRowDets] ⌨️ Group chevron KEY:', {
							groupId: node.item.path,
							currentExpanded: node.expanded
						});
						ontoggleGroupExpand?.({ groupId: node.item.path });
					}
					}}
					aria-expanded={node.expanded}
					aria-label="Toggle group"
				>
					<svg
						class="group-header-chevron"
						class:expanded={node.expanded}
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M9 5l7 7-7 7"
						/>
					</svg>
				</button>
				<span class="group-header-title">
					{node.item.name}
				</span>
			</div>
		</td>
	</tr>
{:else if isPlaceholder}
	<!-- PLACEHOLDER ROW: Item only exists on other side -->
	<tr class="tree-row placeholder-row" style="opacity: {isRecycleBinDeleted ? 0.8 : 0.3}; pointer-events: none;">
		<td class="name-column px-2 py-1" style="height: 28px; width: {$columnWidthsStore.name}%; min-width: 100px;">
			<div style="padding-left: {(level - 1) * 20}px; display: flex; align-items: center; gap: 6px; min-width: 0;">
				<!-- spacer matching ExpandButton width (16px + 4px margin-right) -->
				<span style="width: 16px; margin-right: 4px; flex-shrink: 0;"></span>
				<!-- gray folder/file icon — matching IconSelect wrapper (20px + 6px margin-right) -->
				<span style="display: flex; align-items: center; justify-content: center; width: 20px; margin-right: 6px; flex-shrink: 0;">
				{#if node.item.is_directory}
					<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="oklch(var(--bc) / 0.4)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
				{:else}
					<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="oklch(var(--bc) / 0.4)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
				{/if}
				</span>
				<span class="text-xs truncate" style="{isRecycleBinDeleted ? 'text-decoration: line-through; color: oklch(var(--bc) / 0.5);' : 'color: oklch(var(--bc) / 0.4);'}">{node.item.name}</span>
			</div>
		</td>
		{#if !hideDateColumn}
			<td class="date-column" style="width: {$columnWidthsStore.dateModified}%;"></td>
		{/if}
		<td class="size-column" style="width: {$columnWidthsStore.size}%;"></td>
		<td class="type-column" style="width: {$columnWidthsStore.type}%;"></td>
		{#if compareModeActive}
		<td
			class="tip-column text-center text-xs font-mono"
			style="width: 60px; min-width: 60px; max-width: 60px; border-left: 1px solid oklch(var(--bc) / 0.2); {tipColor ? `color: ${tipColor}; background-color: color-mix(in srgb, ${tipColor} 10%, transparent);` : ''}"
			title={tipTooltip}
		>
			<span class="font-bold">{tipSymbol}</span>
		</td>
		{/if}
	</tr>
{:else}
	<!-- NORMAL ROW: File or folder item with columns -->
	<tr
		bind:this={rowElement}
		class="tree-row hover"
		class:focused={isFocused}
		class:selected={isSelected}
		class:preview-active={isPreviewActive}
		class:node-loading={node.loading}
		style={compareRowBg ? `background-color: color-mix(in srgb, ${compareRowBg} 12%, transparent); --cmp-new: ${$appSettings.compareNewColor}; --cmp-missing: ${$appSettings.compareMissingColor}; --cmp-modified: ${$appSettings.compareModifiedColor}; --cmp-error: ${$appSettings.compareErrorColor};` : ''}
		data-node-path={node.item.path}
		tabindex="-1"
		aria-selected={triState === 'checked' ? 'true' : 'false'}

		draggable="true"
		ondragstart={handleDragStart}
		ondragover={handleDragOver}
		ondragleave={handleDragLeave}
		ondrop={handleDrop}
		onkeydown={handleKeydown}
		onclick={(e) => {
			const target = e.target as HTMLElement;
			if (target.closest('.expand-btn')) return;
			if (target.closest('[data-hit-zone="icon"]')) return;
			clickController.onClick(e);
		}}
		ondblclick={(e) => {
			const target = e.target as HTMLElement;
			if (target.closest('.expand-btn')) return;
			if (target.closest('[data-hit-zone="icon"]')) return;
			clickController.onDoubleClick(e);
		}}
		oncontextmenu={(e) => {
			e.preventDefault();
			e.stopPropagation(); // Prevent bubbling to container's empty space handler
			oncontextmenu?.({ node, x: e.clientX, y: e.clientY });
		}}
		onmouseenter={handleMouseEnter}
		onmouseleave={handleMouseLeave}
	>
		<!-- Name Column with hierarchy indentation -->
		<td
			class="name-column"
			title={tooltipText}
			style="width: {$columnWidthsStore.name}%; min-width: 100px;"
		>
			<div
				style="padding-left: {(level - 1) *
					20}px; display: flex; align-items: center; gap: 6px; min-width: 0;"
			>
				{#key `${node.uid}-${node.version ?? 0}-${node.loading}`}
					<div title={node.item.is_directory ? tooltipText : ''}>
						<ExpandButton
							{node}
							{folderSizeLabel}
							{chevronController}
							ontoggle={handleExpandClick}
						/>
					</div>
				{/key}

				<IconSelect
					{node}
					{selection}
					{triState}
					{toggleHierarchicalSelection}
					{updateParentStatesUpward}
					{clipUnselectCb}
					title={tooltip}
					onselectionChange={(detail) => handleIconClick(detail)}
				/>

				<div class="name-cell-wrapper">
					<!-- Don't forward click/dblclick - row controller handles them -->
					<NameCellWithThumb
						path={node.item.path}
						name={node.item.name}
						isDir={node.item.is_directory}
						size={thumbnailSize}
						{iconSize}
						title={tooltip}
						isDrive={!!node.isDrive}
						isRenaming={isRenameTarget}
						{renameToken}
						showInlineActions={false}
						oninlineAction={(d) => handleInlineAction(d)}
						onrequestRename={(detail) => handleRenameRequest(detail)}
						onsubmitRename={(detail) => handleRenameCommit(detail)}
						oncancelRename={(detail) => handleRenameCancel(detail)}
					/>

					</div>
			</div>
		</td>

		<!-- Date Modified Column -->
		{#if !hideDateColumn}
			<td
				class="date-column opacity-90"
				style="width: {$columnWidthsStore.dateModified}%; min-width: 120px; font-size: {secondaryFontSize};"
			>
				{getModifiedDate()}
			</td>
		{/if}

		<!-- Size Column -->
		<td
			class="size-column text-right opacity-80 cursor-pointer hover:text-primary transition-colors"
			style="width: {$columnWidthsStore.size}%; min-width: 80px; font-size: {secondaryFontSize};"
			onclick={handleSizeClick}
			title="Click to open properties"
		>
			{#if node.item.is_directory}
				{#if folderSizeLabel}
					{folderSizeLabel}
				{:else if folderSizeLoading}
					<button
						class="opacity-50 hover:opacity-100 cursor-pointer"
						onclick={(e) => { e.stopPropagation(); retryFolderScan(); }}
						title="Click to retry scan (scan might be stuck)"
					>
						…
					</button>
				{/if}
			{:else}
				{formatBytes(node.item.size)}
			{/if}
		</td>

		<!-- Type Column with Kebab Menu -->
		<td
			class="type-column opacity-80"
			style="width: {$columnWidthsStore.type}%; min-width: 24px; max-width: 120px; font-size: {secondaryFontSize};"
		>
			<div class="type-column-content">
				<span class="type-text">{getFileType()}</span>
				<!-- Kebab menu only -->
				<NameCellWithThumb
					path={node.item.path}
					name={node.item.name}
					isDir={node.item.is_directory}
					size="xs"
					showInlineActions={true}
					renderOnlyKebab={true}
					autoExpandWhenNoPrimary={true}
					collapseKebabInPreview={true}
					title={tooltip}
					oninlineAction={(d) => handleInlineAction(d)}
					onclick={handleNameClick}
					ondblclick={handleNameDoubleClick}
				/>
			</div>
		</td>
		{#if compareModeActive && compareNode}
		<td
			class="tip-column text-center text-xs font-mono"
			style="width: 60px; min-width: 60px; max-width: 60px; border-left: 1px solid oklch(var(--bc) / 0.2); {tipColor ? `color: ${tipColor}; background-color: color-mix(in srgb, ${tipColor} 10%, transparent);` : ''}"
			title={tipTooltip}
		>
			<span class="font-bold">{tipSymbol}</span>{#if tipDelta}<span class="ml-0.5 opacity-90">{tipDelta}</span>{/if}
		</td>
		{:else if compareModeActive}
		<td class="tip-column" style="width: 60px; min-width: 60px; max-width: 60px; border-left: 1px solid oklch(var(--bc) / 0.2);"></td>
		{/if}
	</tr>
{/if}

<style>
	.tree-row {
		cursor: pointer;
		transition: background-color 0.15s;
	}

	/* 1. Hover (not selected) → b3 background, but respect zebra striping */
	.tree-row:hover:not(.selected) {
		background: oklch(var(--b3));
	}

	/* Don't override zebra stripes on hover - keep darker background */
	:global(.table-zebra) .tree-row:nth-child(even):hover:not(.selected) {
		background: oklch(var(--b2)); /* keep zebra bg on hover */
	}

	/* 4. Selected (not active) → blue background, no border */
	.tree-row.selected {
		background: var(--row-selected-bg);
	}

	/* 5. Hover on selected (but NOT focused) → darker blue */
	.tree-row.selected:hover:not(.focused) {
		background: var(--row-selected-hover-bg);
	}

	/* Preview active → blue ring to show this file is open in P3 */
	.tree-row.preview-active {
		outline: 1px solid oklch(var(--p) / 0.8);
		outline-offset: -1px;
	}

	.tree-row:global(.drag-over) {
		background: oklch(var(--p) / 0.4) !important;
		outline: 2px dashed oklch(var(--p));
	}

	.tree-row:focus {
		outline: 2px solid oklch(var(--p));
		outline-offset: -2px;
	}

	.tree-row.node-loading :global(.icon-select) {
		pointer-events: none;
	}

	/* GROUP HEADER STYLES */
	.group-header {
		background: hsl(var(--b2) / 0.9);
		cursor: default;
	}

	.group-header-cell {
		padding: 4px 0;
		border: 0;
		border-bottom: 2px solid hsl(var(--b3));
	}

	.tree-row td {
		border-top: 0;
		border-bottom: 2px solid hsl(var(--b3));
		border-left: 0;
		border-right: 0;
		padding: 1px 4px;
		vertical-align: middle;
		line-height: 1;
	}

	.group-header-content {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		font-weight: 600;
		font-size: 0.75rem;
		color: hsl(var(--bc) / 0.9);
		width: 100%;
		user-select: text;
	}

	.group-header-chevron-btn {
		display: flex;
		align-items: center;
		background: transparent;
		border: none;
		cursor: pointer;
		padding: 0;
		margin: 0;
	}

	.group-header-chevron {
		width: 14px;
		height: 14px;
		transition: transform 0.2s ease;
		cursor: pointer;
		flex-shrink: 0;
		stroke: #3b82f6; /* blue-500 */
	}

	.group-header-chevron.expanded {
		transform: rotate(90deg);
	}

	.group-header-title {
		letter-spacing: 0.08em;
	}

	/* COLUMN STYLES - Synced with TableHeaders via store */
	.name-column {
		overflow: hidden;
	}

	.name-cell-wrapper {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.date-column {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.size-column {
		white-space: nowrap;
	}

	.type-column {
		white-space: nowrap;
		overflow: visible;
	}

	.type-column-content {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		width: 100%;
		overflow: visible;
	}

	.type-text {
		flex: 0 0 auto;
	}

	/* 2. Active/keyboard focus (not selected) → b3 bg + b4 border */
	tr.focused:not(.selected) {
		background: oklch(var(--b3)) !important;
		outline: 2px solid oklch(var(--b4));
		outline-offset: -2px;
	}

	/* 3. Selected AND active → blue bg + blue border */
	tr.focused.selected {
		background: var(--row-selected-bg);
		outline: 2px solid oklch(var(--p));
		outline-offset: -2px;
	}

	/* Hover on focused+selected → same as other selected rows */
	tr.focused.selected:hover {
		background: var(--row-selected-hover-bg);
	}
</style>
