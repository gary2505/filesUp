<!--
====================================================================
FILE: src/lib/P3/parts/TreeRow.svelte
LINES: 797
USED BY: src/lib/P3/FolderTreePanel.svelte | NOT USED (dead/legacy)
PURPOSE: Renders a single row (file/folder) in P3 FolderTreePanel list view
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
		import { onMount, onDestroy } from 'svelte';
	import { createDebugLogger } from '$lib/system/index';
	import { createClickController } from '$lib/system/ux-controller/click-controller';
	import { folderBadges } from '$lib/P3/parts/folderBadges';
	import { formatItemTooltip } from '$lib/P3/utils/tooltipFormatter';
	import { getCached } from '$lib/folderTree/properties/folder-stats-cache';
	import {
		folderStatsVersion,
		requestFolderStats,
		cancelHoverScan
	} from '$lib/folderTree/properties/folder-stats-store';
	import { normalizePathId } from '$lib/shared/path-id';
	import CompareStatusBadge from '$lib/features/compare/CompareStatusBadge.svelte';
	import { getNodeForAbsPath } from '$lib/features/compare/compare-adapter';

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
		viewMode = 'list',
		iconSize = 'medium',
		onselectNode,
		ondoubleClick,
		onkeydown,
		ontoggle,
		ontoggleGroupExpand,
		oncontextmenu,
		onrequestRename,
		onrenameCommit,
		onrenameCancel,
		oninlineAction,
		onnode,
		onaction,
		onpath,
		onname,
		onisDir,
		ondropItems,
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
		viewMode?: 'list' | 'grid' | 'gallery' | 'details';
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		onselectNode?: (detail: { node: TreeNode; event?: MouseEvent; multi?: boolean; clickedName?: boolean }) => void;
		ondoubleClick?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		onkeydown?: (detail: { key: string; node: TreeNode; event: KeyboardEvent }) => void;
		ontoggle?: (detail: { node: TreeNode; path?: string; expanded: boolean }) => void;
		ontoggleGroupExpand?: (detail: { groupId: string }) => void;
		oncontextmenu?: (detail: { node: TreeNode; x: number; y: number }) => void;
		onrequestRename?: (detail: { node: TreeNode; reason: 'button' | 'keyboard' }) => void;
		onrenameCommit?: (detail: { node: TreeNode; newName: string }) => void;
		onrenameCancel?: (detail: { node: TreeNode; reason: 'empty' | 'unchanged' | 'manual' }) => void;
		oninlineAction?: (detail: any) => void;
		onnode?: (detail: TreeNode) => void;
		onaction?: (detail: ToolbarAction) => void;
		onpath?: (detail: string) => void;
		onname?: (detail: string) => void;
		onisDir?: (detail: boolean) => void;
		ondropItems?: (detail: { sourcePaths: string[]; targetPath: string; operation: 'copy' | 'move' }) => void;
	} = $props();

	// Check if this is a group header (special row for grouping mode)
	let isGroupHeader = $derived((node?.item as any)?.kind === 'group');

	// Badge for folder updates (shows "+N" after paste)
	let badge = $derived($folderBadges.get(node?.item?.path));
	let isRenameTarget = $derived(!!renamePath && node?.item?.path === renamePath);

	// Compare badge (shows status when comparison is active)
	let compareNode = $derived(node?.item?.path ? getNodeForAbsPath(node.item.path, 'right') : null);

	// Calculate tri-state for folders with children
	let triState = $state<'checked' | 'mixed' | 'unchecked'>('unchecked');
	let isFocused = $state(false);

	// Normalize this row's path once (reacts when node changes)
	let rowIdN = $derived(node?.item?.path ? normalizePathId(node.item.path) : null);

	// Debug: log when rowIdN changes (disabled for performance)
	// $: if (rowIdN) {
	//   console.log('[TreeRow P3] 📌 Row normalized ID:', rowIdN, 'for', node.item.name);
	// }

	// 🔍 SEARCH: "focus tracking" - Single reactive block with proper auto-subscription
	$effect(() => {
		// 🔑 This line creates Svelte's auto-subscription
		const sel = selection ? $selection : null;

		// Debug logs disabled for performance
		// console.log('[TreeRow P3] 🔍 Reactive block run:', {
		//   hasSelection: !!selection,
		//   hasSel: !!sel,
		//   rowIdN,
		//   nodeName: node?.item?.name,
		//   selFocusedId: sel?.focusedId
		// });

		// No selection or no row ID → reset state
		if (!sel || !rowIdN) {
			isFocused = false;

			if (!getParentTriState || !node.children || node.children.length === 0) {
				triState = 'unchecked';
			}
		} else {
			// Normalize focusedId
			const focusedIdN = sel.focusedId ? normalizePathId(sel.focusedId) : null;

			// Debug logs disabled for performance
			// console.log('[TreeRow P3] 🔍 Focus check:', {
			//   nodeName: node.item.name,
			//   rowIdN,
			//   focusedIdN,
			//   match: focusedIdN === rowIdN,
			//   wasFocused: isFocused
			// });

			// --- Focus ---
			const wasFocused = isFocused;
			isFocused = !!focusedIdN && focusedIdN === rowIdN;

			// Debug: CSS focus tracking
			if (wasFocused !== isFocused) {
				console.log('[TreeRow P3] 🎯 Focus changed:', {
					path: node.item.path,
					rowIdN,
					focusedIdN,
					isFocused,
					isEven,
					classes: `focused=${isFocused} zebra=${isEven}`
				});
			}

			// --- Tri-state (selection) ---
			if (getParentTriState && node.children && node.children.length > 0) {
				// Parent node – tri-state from children
				triState = getParentTriState(node);
			} else {
				// Leaf or no tri-state – direct selection
				const isSelected =
					typeof selection.isSelected === 'function'
						? selection.isSelected(node.item.path)
						: sel.selected?.has?.(node.item.path);

				triState = isSelected ? 'checked' : 'unchecked';
			}
		}
	});

	// Selection state for CSS class binding
	let isSelected = $derived(triState === 'checked' || triState === 'mixed');

	// PERFORMANCE: Removed reactive log (was firing 30-40× per scroll tick = 300+ logs/sec!)

	// 🔍 AUDIT: Track node prop changes in TreeRow
	// Removed verbose logging - use ExpandButton logs for spinner monitoring

	const debug = createDebugLogger('TreeRow');

	// Mount/destroy logs disabled for performance
	// onMount(() => {
	//   console.log('[TreeRow P3] 🟢 MOUNTED:', node?.item?.name, 'path:', node?.item?.path);
	// });

	// onDestroy(() => {
	//   console.log('[TreeRow P3] 🔴 DESTROYED:', node?.item?.name);
	// });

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
	// For folders: compact rows (auto height)
	// For files with thumbnails: match thumbnail size precisely
	let rowHeight = $state('auto');
	$effect(() => {
		if (node?.item?.is_directory || iconSize === 'small') {
			rowHeight = 'auto'; // Compact for folders and small size
		} else {
			// Files with medium/large/xlarge thumbnails need explicit height to match virtualRowHeight
			rowHeight = iconSize === 'xlarge' ? '4rem' : iconSize === 'large' ? '3.25rem' : '2.25rem';
		}
	});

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
	let hoverTimeout: ReturnType<typeof setTimeout> | null = null;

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
			ondropItems?.({ sourcePaths, targetPath, operation: e.ctrlKey ? 'copy' : 'move' });
		}
	}

	// 🚀 Click Controller - handles single/double click disambiguation
	const clickController = createClickController({
		onSingle: (ev: MouseEvent, ctx: { signal: AbortSignal }) => {
			const target = ev.target as HTMLElement;
			const nameText = target.closest('[data-name-text="true"]') as HTMLElement;
			const clickedNameText = !!nameText;
			onselectNode?.({ node, event: ev, clickedName: clickedNameText });
		},
		onDouble: (ev: MouseEvent, ctx: { signal: AbortSignal }) => {
			ondoubleClick?.({ node, event: ev });
		}
	});

	function handleClick(event: MouseEvent) {
		console.log('[TreeRow] handleClick:', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventTarget: event.target?.constructor?.name,
			eventType: event.type
		});
		debug.debug('ui', 'rowClick', 'TreeRow click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventTarget: event.target?.constructor?.name,
			eventType: event.type
		});
		console.log('[TreeRow] Dispatching selectNode event');
		onselectNode?.({ node, event });
	}

	function handleDoubleClick(event: MouseEvent) {
		debug.debug('ui', 'rowDoubleClick', 'TreeRow double click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventTarget: event.target?.constructor?.name,
			eventType: event.type
		});
		ondoubleClick?.({ node, event });
	}

	function handleKeydown(event: KeyboardEvent) {
		debug.debug('ui', 'rowKeydown', 'TreeRow keydown', {
			key: event.key,
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			ctrlKey: event.ctrlKey,
			shiftKey: event.shiftKey
		});
		onkeydown?.({ key: event.key, node, event });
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
		const rowNodePath = node.item.path;

		// 🔍🔍🔍 FULL AUDIT - TreeRow.handleExpandClick
		console.log('🔍🔍🔍 [AUDIT-TREEROW] handleExpandClick RECEIVED', {
			timestamp: new Date().toISOString(),
			receivedFrom: 'ExpandButton',
			level,
			// Event data
			eventPath,
			eventExpanded: expanded,
			eventNodeName: toggledNode.item.name,
			eventNodePath: toggledNode.item.path,
			eventNodeUID: toggledNode.uid,
			// Row node data
			rowNodeName: node.item.name,
			rowNodePath: node.item.path,
			rowNodeUID: node.uid,
			rowNodeExpanded: node.expanded,
			// Path matching analysis
			pathsMatch: eventPath === rowNodePath,
			eventHasPath: !!eventPath,
			allPathsMatch: eventPath === rowNodePath && eventPath === toggledNode.item.path,
			potentialStale: eventPath !== rowNodePath ? 'ROW_NODE_STALE' : null,
			// Full event detail
			fullEventDetail: detail,
			// Full nodes
			fullToggleNode: JSON.parse(JSON.stringify(toggledNode)),
			fullRowNode: JSON.parse(JSON.stringify(node))
		});

		debug.debug('tree', 'expandClickReceived', 'TreeRow received expand click', {
			eventPath,
			rowNodePath,
			toggledNodePath: toggledNode.item.path,
			expanded,
			level,
			pathsMatch: eventPath === rowNodePath,
			eventHasPath: !!eventPath,
			allPathsMatch: eventPath === rowNodePath && eventPath === toggledNode.item.path,
			potentialStale: eventPath !== rowNodePath ? 'ROW_NODE_STALE' : null,
			timestamp: performance.now()
		});

		// 🔍 PATH FORWARDING DEBUG: Track path sources and potential staleness
		console.log('🔄 [TreeRow] handleExpandClick path analysis:', {
			eventPath,
			rowNodePath,
			pathsMatch: eventPath === rowNodePath,
			eventHasPath: !!eventPath,
			toggledNodePath: toggledNode.item.path,
			allPathsMatch: eventPath === rowNodePath && eventPath === toggledNode.item.path,
			potentialStale: eventPath !== rowNodePath ? 'ROW_NODE_STALE' : null
		});

		// Preserve exact path from ExpandButton, don't use potentially stale node.item.path
		const toggledPath = eventPath ?? toggledNode.item.path;

		debug.debug('tree', 'expandClickForward', 'TreeRow forwarding expand click', {
			finalPath: toggledPath,
			source: eventPath ? 'preserved_from_event' : 'fallback_to_toggled_node',
			forwardingTo: 'parent_via_dispatch',
			expanded,
			timestamp: performance.now()
		});

		console.log('🔄 [TreeRow] Path forwarding decision:', {
			finalPath: toggledPath,
			source: eventPath ? 'preserved_from_event' : 'fallback_to_toggled_node',
			forwardingTo: 'parent_via_dispatch'
		});

		// 🔍🔍🔍 FULL AUDIT - TreeRow DISPATCH to parent
		const forwardPayload = {
			node: toggledNode,
			path: toggledPath,
			expanded,
			mode,
			collapseSiblings,
			toggleAllSiblings
		};
		console.log('🔍🔍🔍 [AUDIT-TREEROW] DISPATCHING toggle to parent', {
			timestamp: new Date().toISOString(),
			forwardingTo: 'parent component (TreeNodeView or TreeChildren)',
			level,
			nodeName: toggledNode.item.name,
			mode,
			collapseSiblings,
			toggleAllSiblings,
			nodePath: toggledPath,
			nodeUID: toggledNode.uid,
			expanded,
			action: expanded ? 'EXPAND' : 'COLLAPSE',
			pathSource: eventPath ? 'preserved_from_event' : 'fallback_to_toggled_node',
			originalEventPath: eventPath,
			finalPath: toggledPath,
			fullPayload: forwardPayload,
			rowContext: {
				rowNodeName: node.item.name,
				rowNodePath: node.item.path,
				rowLevel: level
			}
		});

		// Forward toggle to parent - let parent manage state
		ontoggle?.(forwardPayload);
	}

	function handleNameClick(event: CustomEvent) {
		// Check for Ctrl/Cmd key for multi-select
		const mouseEvent = event.detail.event;
		const multi = mouseEvent && (mouseEvent.ctrlKey || mouseEvent.metaKey);
		debug.debug('ui', 'nameClick', 'TreeRow name click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			multi,
			ctrlKey: mouseEvent?.ctrlKey,
			metaKey: mouseEvent?.metaKey
		});
		onselectNode?.({ node, event: mouseEvent, multi });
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
		oninlineAction?.({ node, action, path, name, isDir });
	}

	function handleNameDoubleClick(event: CustomEvent) {
		const mouseEvent = event.detail.event;
		debug.debug('ui', 'nameDoubleClick', 'TreeRow name double click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventType: mouseEvent?.type
		});
		ondoubleClick?.({ node, event: mouseEvent });
	}

	function handleIconClick(detail: { selection: any; action: string; keys: string[] }) {
		// No-op: IconSelect already calls selection.toggle() directly.
		// Calling onselectNode here would override the toggle with selection.set().
		debug.debug('ui', 'iconClick', 'TreeRow icon click (no-op)', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name
		});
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
					ontoggleGroupExpand?.({ groupId: node.item.path });
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault();
						ontoggleGroupExpand?.({ groupId: node.item.path });
					}
				}}
				aria-expanded={node.expanded}
				aria-label="Toggle group"
			>
				<svg
					class="group-header-chevron"
					class:expanded={node.expanded}
					width="16"
					height="16"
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
		class:zebra={isEven}
		class:selected={isSelected}
		class:focused={isFocused}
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
			oncontextmenu?.({ node, x: e.clientX, y: e.clientY });
		}}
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
	>
		{#key `${node.uid}-${node.version ?? 0}-${node.loading}`}
			<ExpandButton {node} {showFiles} {chevronController} ontoggle={handleExpandClick} />
		{/key}

		<IconSelect
			{node}
			{selection}
			{triState}
			{toggleHierarchicalSelection}
			{updateParentStatesUpward}
			title={tooltip}
onselectionChange={handleIconClick}
		/>

		<NameCellWithThumb
			path={node.item.path}
			name={node.item.name}
			isDir={node.item.is_directory}
			size={thumbnailSize}
			{iconSize}
			isDrive={!!node.isDrive}
			isRenaming={isRenameTarget}
			{renameToken}
			{badge}
			title={tooltip}
			oninlineAction={handleInlineAction}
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
		width: 16px;
		height: 16px;
		color: hsl(var(--bc) / 0.9);
		transition: transform 0.2s ease;
		cursor: pointer;
		flex-shrink: 0;
	}

	.group-header-chevron.expanded {
		transform: rotate(90deg);
	}

	.group-header-title {
		text-transform: uppercase;
		letter-spacing: 0.5px;
		font-size: 0.75rem;
	}
</style>
