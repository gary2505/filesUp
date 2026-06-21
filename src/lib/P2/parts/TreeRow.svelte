<!--
====================================================================
FILE: src/lib/P2/parts/TreeRow.svelte
LINES: 815
USED BY: src/lib/P2/FolderTreePanel.svelte | NOT USED (dead/legacy)
PURPOSE: Renders a single row (file/folder) in P2 FolderTreePanel list view
TRIGGER: Imported by FolderTreePanel.svelte, rendered for each node in list
EVENT FLOW: UI → FolderTreePanel → TreeRow → events/selection → parent
FUNCTIONS: (component, no exports)
CRITICAL: High perf, zebra/selection/focus, no heavy init
====================================================================
-->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import ExpandButton from './ExpandButton.svelte';
	import IconSelect from '$lib/folderTree/parts/IconSelect.svelte';
	import NameCellWithThumb from '$lib/folderTree/cells/NameCellWithThumb.svelte';
	import { onMount } from 'svelte';
	import { createDebugLogger } from '$lib/system/index';
	import { createClickController } from '$lib/system/ux-controller/click-controller';
	import { folderBadges } from '$lib/P2/parts/folderBadges';
	import { formatItemTooltip } from '$lib/P2/utils/tooltipFormatter';
	import { getCached } from '$lib/folderTree/properties/folder-stats-cache';
	import {
		folderStatsVersion,
		requestFolderStats,
		cancelHoverScan
	} from '$lib/folderTree/properties/folder-stats-store';
	import { normalizePathId } from '$lib/shared/path-id';
	import CompareStatusBadge from '$lib/features/compare/CompareStatusBadge.svelte';
	import { getNodeForAbsPath } from '$lib/features/compare/compare-adapter';
	import { p3PreviewPath } from '$lib/P3/Preview/stores/p3.store';

	type ToolbarAction = 'rename' | 'copy' | 'cut' | 'paste' | 'delete' | 'bookmark';

	// P2 version - optimized for performance (no mount logs, no heavy initialization)

	let {
		node,
		level = 1,
		isEven = false,
		selection = null,
		showFiles = true,
		chevronController = null,
		onHoverPrefetch = null,
		renamePath = null,
		renameToken = 0,
		getParentTriState = null,
		toggleHierarchicalSelection = null,
		updateParentStatesUpward = null,
		clipUnselectCb = null as ((path: string, kind: 'folder' | 'file') => void) | null,
		viewMode = 'list',
		iconSize = 'medium',
		onToggle = undefined as ((d: any) => void) | undefined,
		onToggleGroupExpand = undefined as ((d: any) => void) | undefined,
		onSelectNode = undefined as ((d: any) => void) | undefined,
		onDoubleClick = undefined as ((d: any) => void) | undefined,
		onTreeContextMenu = undefined as ((d: any) => void) | undefined,
		onRequestRename = undefined as ((d: any) => void) | undefined,
		onRenameCommit = undefined as ((d: any) => void) | undefined,
		onRenameCancel = undefined as ((d: any) => void) | undefined,
		onInlineAction = undefined as ((d: any) => void) | undefined,
		onRowKeydown = undefined as ((d: any) => void) | undefined,
		onDropItems = undefined as ((d: any) => void) | undefined,
	}: {
		node: TreeNode;
		level?: number;
		isEven?: boolean;
		selection?: any;
		showFiles?: boolean;
		chevronController?: any;
		onHoverPrefetch?: ((node: TreeNode) => void) | null;
		renamePath?: string | null;
		renameToken?: number;
		getParentTriState?: ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null;
		toggleHierarchicalSelection?: ((nodePath: string) => void) | null;
		updateParentStatesUpward?: ((childPath: string) => void) | null;
		clipUnselectCb?: ((path: string, kind: 'folder' | 'file') => void) | null;
		viewMode?: 'list' | 'grid' | 'gallery' | 'details';
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		onToggle?: (d: any) => void;
		onToggleGroupExpand?: (d: any) => void;
		onSelectNode?: (d: any) => void;
		onDoubleClick?: (d: any) => void;
		onTreeContextMenu?: (d: any) => void;
		onRequestRename?: (d: any) => void;
		onRenameCommit?: (d: any) => void;
		onRenameCancel?: (d: any) => void;
		onInlineAction?: (d: any) => void;
		onRowKeydown?: (d: any) => void;
		onDropItems?: (d: any) => void;
	} = $props();

	// Check if this is a group header (special row for grouping mode)
	let isGroupHeader = $derived((node?.item as any)?.kind === 'group');



	// Badge for folder updates (shows "+N" after paste)
	let badge = $derived($folderBadges.get(node?.item?.path));
	let isRenameTarget = $derived(!!renamePath && node?.item?.path === renamePath);

	// Compare badge (shows status when comparison is active)
	let compareNode = $derived(node?.item?.path ? getNodeForAbsPath(node.item.path, 'left') : null);

	// Calculate tri-state for folders with children
	let triState = $state<'checked' | 'mixed' | 'unchecked'>('unchecked');
	let isFocused = $state(false);
	let rowIdN = $derived(node?.item?.path ? normalizePathId(node.item.path) : null);

	$effect(() => {
		const sel = selection ? $selection : null;


		if (!sel || !rowIdN) {
			isFocused = false;
			if (!getParentTriState || !node.children || node.children.length === 0) {
				triState = 'unchecked';
			}
		} else {
			const focusedIdN = sel.focusedId ? normalizePathId(sel.focusedId) : null;
			isFocused = !!focusedIdN && focusedIdN === rowIdN;

			// 🔍 SEARCH: "directory tri-state render" - directories must respect checked/mixed
			// even before or after child nodes mount, otherwise first-expand state renders stale.
			if (getParentTriState && node.item.is_directory) {
				triState = getParentTriState(node);
			} else {
				const isSelected = sel.selected?.has?.(node.item.path) ?? false;
				triState = isSelected ? 'checked' : 'unchecked';
			}
		}
	});

	// Selection state for CSS class binding
	let isSelected = $derived(triState === 'checked' || triState === 'mixed');
	// Preview active: highlight in P2 when this file is open in P3 preview
	let isPreviewActive = $derived(!node.item.is_directory && $p3PreviewPath != null && $p3PreviewPath.toLowerCase() === node.item.path?.toLowerCase());

	// PERFORMANCE: Removed reactive log (was firing 30-40× per scroll tick = 300+ logs/sec!)

	// 🔍 AUDIT: Track node prop changes in TreeRow
	// Removed verbose logging - use ExpandButton logs for spinner monitoring

	const debug = createDebugLogger('TreeRow');

	// Debug component lifecycle
	onMount(() => {
		debug.debug('ui', 'treeRowMount', 'TreeRow component mounted', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			level,
			showFiles
		});
	});

	// Map iconSize to InlineThumb size format
	let thumbnailSize = $derived<'xs' | 'sm' | 'md' | 'lg'>(
		iconSize === 'small'
			? 'xs'
			: iconSize === 'medium'
				? 'sm'
				: iconSize === 'large'
					? 'md'
					: 'lg'
	);

	// Dynamic row height based on icon size and item type
	let rowHeight = $derived(
		(node?.item?.is_directory || iconSize === 'small')
			? 'auto'
			: iconSize === 'xlarge' ? '4rem' : iconSize === 'large' ? '3.25rem' : '2.25rem'
	);

	// (Svelte 5: reactive dependency tracking is automatic — no-op removed)

	// Tooltip with full file/folder info (reactive to folderStatsVersion)
	let tooltip = $state('');
	$effect(() => {
		// Subscribe to folderStatsVersion to trigger re-render when any folder stats update
		const _version = $folderStatsVersion;

		if (node?.item) {
			const folderStats = node.item.is_directory ? getCached(node.item.path)?.stats : null;
			tooltip = formatItemTooltip(node.item, folderStats);
		} else {
			tooltip = '';
		}
	});

	// Hover handler for folder stats prefetch and child prefetching
	function handleMouseEnter() {
		if (node?.item?.is_directory) {
			// Request folder stats on hover (debounced)
			requestFolderStats(node.item.path, 'hover');
			// Also trigger child prefetch if available
			if (onHoverPrefetch && !node.expanded) {
				onHoverPrefetch(node);
			}
		}
	}

	function handleMouseLeave() {
		if (node?.item?.is_directory) {
			// Cancel pending hover scan
			cancelHoverScan(node.item.path);
		}
	}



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
			const _d = { sourcePaths, targetPath, operation: e.ctrlKey ? 'copy' : 'move' } as const;
			onDropItems?.(_d);
		}
	}

	// 🚀 Click Controller - handles single/double click disambiguation
	const clickController = createClickController({
		onSingle: (ev: MouseEvent, ctx: { signal: AbortSignal }) => {
			const target = ev.target as HTMLElement;
			const nameText = target.closest('[data-name-text="true"]') as HTMLElement;
			const clickedNameText = !!nameText;
			const _d1 = { node, event: ev, clickedName: clickedNameText };
			onSelectNode?.(_d1);
		},
		onDouble: (ev: MouseEvent, ctx: { signal: AbortSignal }) => {
			const _d2 = { node, event: ev };
			onDoubleClick?.(_d2);
		}
	});

	function handleKeydown(event: KeyboardEvent) {
		debug.debug('ui', 'rowKeydown', 'TreeRow keydown', {
			key: event.key,
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			ctrlKey: event.ctrlKey,
			shiftKey: event.shiftKey
		});
		const _d5 = { key: event.key, node, event };
		onRowKeydown?.(_d5);
	}

	function handleExpandClick(
		detail: {
			node: TreeNode;
			path?: string;
			expanded: boolean;
			mode?: 'single' | 'double' | 'ctrl';
			collapseSiblings?: boolean;
			toggleAllSiblings?: boolean;
		}
	) {
		const { node: toggledNode, expanded, mode, collapseSiblings, toggleAllSiblings } = detail;
		const eventPath = detail.path;

		// Preserve exact path from ExpandButton, don't use potentially stale node.item.path
		const toggledPath = eventPath ?? toggledNode.item.path;

		const forwardPayload = {
			node: toggledNode,
			path: toggledPath,
			expanded,
			mode,
			collapseSiblings,
			toggleAllSiblings
		};

		// Forward toggle to parent - let parent manage state
		onToggle?.(forwardPayload);
	}

	function handleNameClick(detail: { event?: MouseEvent }) {
		// Check for Ctrl/Cmd key for multi-select
		const mouseEvent = detail.event;
		const multi = mouseEvent && (mouseEvent.ctrlKey || mouseEvent.metaKey);
		debug.debug('ui', 'nameClick', 'TreeRow name click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			multi,
			ctrlKey: mouseEvent?.ctrlKey,
			metaKey: mouseEvent?.metaKey
		});
		const _d6 = { node, event: mouseEvent, multi };
		onSelectNode?.(_d6);
	}

	function handleInlineAction(
		detail: { action: ToolbarAction; path: string; name: string; isDir: boolean }
	) {
		const { action, path, name, isDir } = detail;
		debug.debug('ui', 'inlineAction', 'TreeRow inline toolbar action', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			action,
			targetPath: path,
			targetName: name,
			isDir
		});
		const _d7 = { node, action, path, name, isDir };
		onInlineAction?.(_d7);
	}

	function handleNameDoubleClick(detail: { event?: MouseEvent }) {
		const mouseEvent = detail.event;
		debug.debug('ui', 'nameDoubleClick', 'TreeRow name double click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventType: mouseEvent?.type
		});
		const _d8 = { node, event: mouseEvent };
		onDoubleClick?.(_d8);
	}

	function handleIconClick(detail: { selection: any; action: string; keys: string[] }) {
		// No-op: IconSelect already calls selection.toggle() directly.
		// Calling onSelectNode here would override the toggle with selection.set().
		debug.debug('ui', 'iconClick', 'TreeRow icon click (no-op)', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			action: detail.action
		});
	}

	function handleRenameRequest(detail: { reason: 'button' | 'keyboard' }) {
		if (isGroupHeader) return;
		const _d10 = { node, reason: detail.reason };
		onRequestRename?.(_d10);
	}

	function handleRenameCommit(detail: { newName: string }) {
		if (isGroupHeader) return;
		const _d11 = { node, newName: detail.newName };
		onRenameCommit?.(_d11);
	}

	function handleRenameCancel(detail: { reason: 'empty' | 'unchanged' | 'manual' }) {
		if (isGroupHeader) return;
		const _d12 = { node, reason: detail.reason };
		onRenameCancel?.(_d12);
	}

	// Format functions for tooltip
	function formatBytes(bytes?: number): string {
		if (!bytes || bytes === 0) return '';
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	function formatDate(timestamp?: number): string {
		if (!timestamp) return '—';
		const date = new Date(timestamp);
		const month = date.getMonth() + 1;
		const day = date.getDate();
		const year = date.getFullYear();
		const hours = date.getHours().toString().padStart(2, '0');
		const minutes = date.getMinutes().toString().padStart(2, '0');
		return `${month}/${day}/${year} ${hours}:${minutes}`;
	}

	function getFileType(): string {
		if (node.item.is_directory) return 'Folder';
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
	let tooltipText = $derived([
		`Name: ${node.item.name}`,
		`Type: ${getFileType()}`,
		node.item.size ? `Size: ${formatBytes(node.item.size)}` : null,
		`Modified: ${getModifiedDate()}`,
		`Created: ${getCreatedDate()}`
	]
		.filter(Boolean)
		.join('\n'));
</script>

{#if isGroupHeader}
	<!-- GROUP HEADER: Special styling for group mode headers -->
	<div
		class="tree-row group-header"
		role="heading"
		aria-level={level}
		data-node-path={node.item.path}
	>
		<div class="group-header-content">
			<button
				class="group-header-chevron-btn"
				type="button"
				onclick={(e) => {
					e.stopPropagation();
			const _dg1 = { groupId: node.item.path };
				onToggleGroupExpand?.(_dg1);
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault();
						const _dg2 = { groupId: node.item.path };
						onToggleGroupExpand?.(_dg2);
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
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
				</svg>
			</button>
			<span class="group-header-title">{node.item.name}</span>
		</div>
	</div>
{:else}
	<!-- NORMAL ROW: File or folder item -->
	<div
		class="tree-row"
		class:focused={isFocused}
		class:zebra={isEven}
		class:selected={isSelected}
		class:preview-active={isPreviewActive}
		class:node-loading={node.loading}
		style="padding-left: {level * 10}px; height: {rowHeight};"
		role="treeitem"
		tabindex="-1"
		title={tooltipText}
		aria-selected={triState === 'checked' ? 'true' : 'false'}
		draggable="true"
		ondragstart={handleDragStart}
		ondragover={handleDragOver}
		ondragleave={handleDragLeave}
		ondrop={handleDrop}
		onmouseenter={handleMouseEnter}
		onmouseleave={handleMouseLeave}
		data-node-path={node.item.path}
		data-hit-zone="name"
		data-item-path={node.item.path}
		data-is-folder={node.item.is_directory}
		onkeydown={handleKeydown}
		oncontextmenu={(e) => {
			e.preventDefault();
			e.stopPropagation(); // Prevent bubbling to container's empty space handler
			const _dc = { node, x: e.clientX, y: e.clientY };
			onTreeContextMenu?.(_dc);
		}}
		onclick={(e) => {
			const target = e.target as HTMLElement;
			// Ignore clicks on ExpandButton or IconSelect hit-zone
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
	>
		{#key `${node.uid}-${node.version ?? 0}-${node.loading}`}
			<ExpandButton {node} {chevronController} ontoggle={handleExpandClick} />
		{/key}

		<IconSelect
			{node}
			{selection}
			{triState}
			{toggleHierarchicalSelection}
			{updateParentStatesUpward}
			{clipUnselectCb}
			title={tooltip}
			onselectionChange={handleIconClick}
		/>

		<NameCellWithThumb
			path={node.item.path}
			name={node.item.name}
			isDir={node.item.is_directory}
			size={thumbnailSize}
			collapseKebabInPreview={true}
			{iconSize}
			isDrive={!!node.isDrive}
			isRenaming={isRenameTarget}
			{renameToken}
			{badge}
			title={tooltip}
			oninlineAction={(d) => handleInlineAction(d)}
			onrequestRename={handleRenameRequest}
			onsubmitRename={handleRenameCommit}
			oncancelRename={handleRenameCancel}
		/>

	</div>
{/if}

<style>
	.tree-row {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 4px;
		margin: 0;
		cursor: pointer;
		border-radius: 2px;
		transition: background-color 0.15s;
		border-bottom: 1px solid oklch(var(--b3));
		background-clip: padding-box;
		/* 🔍 SEARCH: "tree-row-contain" - contain:layout+style limits browser layout scope per row;
		   CRITICAL for next agent: without contain, any property change in one row triggers
		   ancestor relayout. With contain:layout style the browser can isolate each row's
		   layout and skip global reflow — reduces main-thread cost during 137-row reconciliation. */
		contain: layout style;
	}

	.tree-row.zebra {
		background: oklch(var(--b2));
	}

	/* 1. Hover on non-selected rows → b3 background */
	.tree-row:not(.selected):hover {
		background: oklch(var(--b3));
	}

	/* 4. Selected (not active) → blue background, no border */
	.tree-row.selected {
		background: var(--row-selected-bg);
	}

	/* 5. Hover on selected (but NOT focused) → darker blue */
	.tree-row.selected:hover:not(.focused) {
		background: var(--row-selected-hover-bg);
	}

	/* 2. Active/keyboard focus (not selected) → b3 bg + b4 border */
	.tree-row.focused:not(.selected) {
		background: oklch(var(--b3)) !important;
		outline: 2px solid oklch(var(--b4));
		outline-offset: -2px;
	}

	/* 3. Selected AND active → blue bg + blue border */
	.tree-row.focused.selected {
		background: var(--row-selected-bg);
		outline: 2px solid oklch(var(--p));
		outline-offset: -2px;
	}

	/* Hover on focused+selected → same as other selected rows */
	.tree-row.focused.selected:hover {
		background: var(--row-selected-hover-bg);
	}

	/* Preview active → blue ring to show this file is open in P3 */
	.tree-row.preview-active {
		outline: 1px solid oklch(var(--p) / 0.8);
		outline-offset: -1px;
	}

	.tree-row:focus {
		outline: 2px solid oklch(var(--bc) / 0.3);
		outline-offset: -2px;
	}

	/* ✅ Prevent accidental clicks on checkbox during chevron transitions */
	.tree-row.node-loading :global(.icon-select) {
		pointer-events: none;
	}

	/* ⚡ Virtual list already handles DOM windowing — no content-visibility needed */

	/* GROUP HEADER STYLES */
	.group-header {
		padding: 10px !important;
		background: hsl(var(--b2) / 0.5);
		border-bottom: 1px solid hsl(var(--b3));
		margin: 4px 0;
	}

	.group-header-content {
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 600;
		font-size: 0.875rem;
		color: hsl(var(--bc) / 0.7);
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
		letter-spacing: 0.5px;
		font-size: 0.75rem;
	}
</style>
