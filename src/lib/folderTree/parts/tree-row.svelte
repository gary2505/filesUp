<!--
====================================================================
FILE: src/lib/folderTree/parts/tree-row.svelte
LINES: 443
USED BY: src/lib/folderTree/parts/TreeNodeView.svelte |(legacy, P1 only)
PURPOSE: Renders a single tree row (folder/file) for legacy TreeNodeView (P1 panel)
TRIGGER: Imported by TreeNodeView.svelte, rendered for each node in tree
EVENT FLOW: UI → TreeNodeView → TreeRow → events/selection → parent
FUNCTIONS: (component, no exports)
CRITICAL: Not used in P2/P3; safe to delete if P1/TreeNodeView is unused
====================================================================
-->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import ExpandButton from './expand-button.svelte';
	import IconSelect from './IconSelect.svelte';
	import NameCell from './name-cell.svelte';
	import NameCellWithThumbP1 from '../cells/NameCellWithThumbP1.svelte';
		import { createClickController } from '$lib/system/ux-controller/click-controller';
	import { createDebugLogger } from '$lib/system/index';

	let {
		node,
		level = 1,
		selection = null,
		showFiles = true,
		chevronController = null,
		onHoverPrefetch = null,
		getParentTriState = null,
		toggleHierarchicalSelection = null,
		updateParentStatesUpward = null,
		viewMode = 'list',
		iconSize = 'medium',
		onselectNode,
		ondoubleClick,
		onkeydown,
		ontoggle,
		oninlineAction,
		onrequestRename,
		oncontextmenu,
	}: {
		node: TreeNode;
		level?: number;
		selection?: any;
		showFiles?: boolean;
		chevronController?: any;
		onHoverPrefetch?: ((node: TreeNode) => void) | null;
		getParentTriState?: ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null;
		toggleHierarchicalSelection?: ((nodePath: string) => void) | null;
		updateParentStatesUpward?: ((childPath: string) => void) | null;
		viewMode?: 'list' | 'grid' | 'gallery' | 'details';
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		onselectNode?: (detail: { node: TreeNode; event?: MouseEvent; multi?: boolean; clickedName?: boolean }) => void;
		ondoubleClick?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		onkeydown?: (detail: { key: string; node: TreeNode; event: KeyboardEvent }) => void;
		ontoggle?: (detail: { node: TreeNode; path?: string; expanded: boolean }) => void;
		oninlineAction?: (detail: any) => void;
		onrequestRename?: (detail: any) => void;
		oncontextmenu?: (detail: { node: TreeNode; x: number; y: number; event: MouseEvent }) => void;
	} = $props();

	// Calculate tri-state for folders with children
	let triState: 'checked' | 'mixed' | 'unchecked' = $state('unchecked');
	let isFocused = $state(false);

	// ✅ Proper Svelte auto-subscription: $selection drives selectionValue
	let selectionValue = $derived(selection ? $selection : null);

	// Normalize this row's path once (reacts when node changes)
	let normalizedPath = $derived(node?.item?.path ? node.item.path.toLowerCase().replace(/\\/g, '/') : null);

	// Recompute focus whenever selectionValue or node path changes
	$effect(() => {
		const focusedId = selectionValue?.focusedId
			? selectionValue.focusedId.toLowerCase().replace(/\\/g, '/')
			: null;

		const wasFocused = isFocused;
		isFocused = !!focusedId && !!normalizedPath && focusedId === normalizedPath;

		if (!wasFocused && isFocused) {
			console.log('[TreeRow] 🎯 Row gained focus:', {
				name: node.item.name,
				path: node.item.path,
				normalizedPath,
				focusedId: selectionValue.focusedId
			});
		}
	});

	// Recompute tri-state whenever selectionValue or node changes
	$effect(() => {
		if (!selectionValue) {
			triState = 'unchecked';
		} else if (getParentTriState && node.children && node.children.length > 0) {
			triState = getParentTriState(node);
		} else {
			// Leaf node or no tri-state function - use basic selection
			const isSelected =
				typeof selection?.isSelected === 'function'
					? selection.isSelected(node.item.path)
					: selectionValue.selected?.has?.(node.item.path);

			triState = isSelected ? 'checked' : 'unchecked';
		}
	});

	// 🔍 AUDIT: Track node prop changes in TreeRow
	// Removed verbose logging - use ExpandButton logs for spinner monitoring

	const debug = createDebugLogger('TreeRow');
	// Map iconSize to InlineThumb size format
	let thumbnailSize: 'xs' | 'sm' | 'md' | 'lg' = $derived(
		iconSize === 'small'
			? 'xs'
			: iconSize === 'medium'
				? 'sm'
				: iconSize === 'large'
					? 'md'
					: 'lg'
	);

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

	function handleInlineAction(detail: any) {
		console.log('[TreeRow] 📋 Inline action forwarding:', detail);
		oninlineAction?.(detail);
	}

	function handleContextMenu(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		oncontextmenu?.({ node, x: event.clientX, y: event.clientY, event });
	}

	function handleExpandClick(
		detail: {
			node: TreeNode;
			path?: string;
			expanded: boolean;
			mode?: string;
			collapseSiblings?: boolean;
			toggleAllSiblings?: boolean;
		}
	) {
		// ✅ SAFE: No longer check global `event` - param is `detail` directly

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

	function handleNameClick(detail: { event: MouseEvent }) {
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
		onselectNode?.({ node, event: mouseEvent, multi });
	}

	function handleNameDoubleClick(detail: { event: MouseEvent }) {
		const mouseEvent = detail.event;
		debug.debug('ui', 'nameDoubleClick', 'TreeRow name double click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventType: mouseEvent?.type
		});
		ondoubleClick?.({ node, event: mouseEvent });
	}

	function handleIconClick(detail: { event?: MouseEvent }) {
		debug.debug('ui', 'iconClick', 'TreeRow icon click', {
			nodePath: node?.item?.path,
			nodeName: node?.item?.name,
			eventType: detail.event?.type
		});
		onselectNode?.({ node, event: detail.event });
	}

	// ✅ PHASE 2: Handle hover for prefetching
	function handleMouseEnter() {
		if (onHoverPrefetch && node?.item?.is_directory && !node.expanded) {
			onHoverPrefetch(node);
		}
	}
</script>

<div
	class="tree-row"
	class:selected={triState === 'checked' || triState === 'mixed'}
	class:focused={isFocused}
	class:node-loading={node.loading}
	style="padding-left: {(level - 1) * 10}px;"
	role="treeitem"
	tabindex="-1"
	aria-selected={triState === 'checked' ? 'true' : 'false'}
	data-node-path={node.item.path}
	onkeydown={handleKeydown}
	oncontextmenu={handleContextMenu}
	onclick={(e) => {
		const target = e.target as HTMLElement;
		if (target.closest('.expand-btn')) return;
		clickController.onClick(e);
	}}
	ondblclick={(e) => {
		const target = e.target as HTMLElement;
		if (target.closest('.expand-btn')) return;
		clickController.onDoubleClick(e);
	}}
	onmouseenter={handleMouseEnter}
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
	/>

	<NameCellWithThumbP1
		path={node.item.path}
		name={node.item.name}
		isDir={node.item.is_directory}
		size={thumbnailSize}
		showInlineActions={true}
		oninlineAction={handleInlineAction}
		onrequestRename={onrequestRename}
	/>
</div>

<style>
	.tree-row {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 4px;
		margin: 1px 0;
		cursor: pointer;
		border-radius: 2px;
		transition: background-color 0.15s;
	}

	.tree-row:hover,
	.tree-row:focus-visible {
		background: oklch(var(--b2));
	}

	.tree-row.selected {
		background: oklch(var(--p) / 0.1);
	}

	.tree-row.selected:hover,
	.tree-row.selected:focus-visible {
		background: oklch(var(--p) / 0.1);
	}

	/* 🔑 Keyboard focus highlight (Windows Explorer style) */
	.tree-row.focused {
		background: oklch(var(--b2));
		outline: 1px solid oklch(var(--p) / 0.5);
		outline-offset: -1px;
	}

	/* Selected AND focused */
	.tree-row.selected.focused {
		background: oklch(var(--p) / 0.1);
		outline: 2px solid oklch(var(--p));
		outline-offset: -2px;
	}

	.tree-row:focus {
		outline: 2px solid oklch(var(--p));
		outline-offset: -2px;
	}

	/* ✅ Prevent accidental clicks on checkbox during chevron transitions */
	.tree-row.node-loading :global(.icon-select) {
		pointer-events: none;
	}
</style>
