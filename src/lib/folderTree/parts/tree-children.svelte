<!-- (Svelte)
====================================================================
FILE: src/lib/folderTree/parts/tree-children.svelte
LINES: ~143
USED BY: src/lib/folderTree/parts/TreeNodeView.svelte | NOT USED (none)
PURPOSE: Recursive tree children renderer. Renders nested nodes and delegates all event handling to parent via event forwarding.
TRIGGER: Mounted by TreeNodeView when a directory node is expanded.
EVENT FLOW: UI → Child Events (selectNode, toggle, etc.) → stopPropagation → dispatch → parent (TreeNodeView)
FUNCTIONS: handleSelectNode, handleUpdateNodes, handleCreateFolder, handleToggle, handleDoubleClick, handleInlineAction, handleContextMenu
CRITICAL:
- Strictly forwards all child events without mutation to maintain parent-driven state.
- Event.stopPropagation() prevents double-handling in recursive tree structures.
- No local state management; purely a structural/rendering component.
====================================================================
-->
<!-- Tree Children - Recursive Rendering -->
<script lang="ts">
	// @ts-nocheck - suppress recursive $$render type inference issues in Svelte
	import type { TreeNode } from '$lib/shared/core-types';
	import TreeNodeView from '$lib/folderTree/parts/tree-node-view.svelte';
	let {
		nodes = [],
		level = 1,
		showFiles = true,
		viewMode = 'list',
		iconSize = 'medium',
		selection = null,
		onHoverPrefetch = null,
		getParentTriState = null,
		toggleHierarchicalSelection = null,
		updateParentStatesUpward = null,
		onselectNode,
		onupdateNodes,
		oncreateFolder,
		ontoggle,
		ondoubleClick,
		oncontextmenu,
		oninlineAction,
		onrequestRename,
	}: {
		nodes: TreeNode[];
		level: number;
		showFiles: boolean;
		viewMode: 'list' | 'grid' | 'gallery' | 'details';
		iconSize: 'small' | 'medium' | 'large' | 'xlarge';
		selection: any;
		onHoverPrefetch: ((node: TreeNode) => void) | null;
		getParentTriState: ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null;
		toggleHierarchicalSelection: ((nodePath: string) => void) | null;
		updateParentStatesUpward: ((childPath: string) => void) | null;
		onselectNode?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		onupdateNodes?: (detail: { nodes: TreeNode[] }) => void;
		oncreateFolder?: (detail: { parentNode: TreeNode; name: string }) => void;
		ontoggle?: (detail: { node: TreeNode; path?: string; expanded: boolean }) => void;
		ondoubleClick?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		oncontextmenu?: (detail: { node: TreeNode; x: number; y: number; event?: MouseEvent }) => void;
		oninlineAction?: (detail: any) => void;
		onrequestRename?: (detail: any) => void;
	} = $props();

	// Forward events to parent
	function handleSelectNode(detail: any) {
		onselectNode?.(detail);
	}

	function handleUpdateNodes(detail: any) {
		onupdateNodes?.(detail);
	}

	function handleCreateFolder(detail: any) {
		oncreateFolder?.(detail);
	}

	function handleToggle(detail: any) {
		const { node, path, expanded } = detail;

		// 🔍🔍🔍 FULL AUDIT - TreeChildren.handleToggle
		console.log('🔍🔍🔍 [AUDIT-TREECHILDREN] handleToggle RECEIVED & FORWARDING', {
			timestamp: new Date().toISOString(),
			receivedFrom: 'TreeNodeView',
			forwardingTo: 'parent component (MyPCPanel or TreeNodeView)',
			currentLevel: level,
			// Event data
			nodeName: node?.item.name,
			nodePath: node?.item.path,
			nodeUID: node?.uid,
			eventPath: path,
			expanded,
			action: expanded ? 'EXPAND' : 'COLLAPSE',
			// Path analysis
			hasPath: !!path,
			pathSource: path
				? path === node?.item.path
					? 'matches_node'
					: 'different_from_node'
				: 'missing',
			pathMatch: path === node?.item.path,
			// Context
			childrenCount: nodes?.length || 0,
			// Full event
			fullEventDetail: detail,
			forwardingIntact: true
		});

		console.log('📂 TreeChildren handleToggle received, forwarding up:', {
			nodeName: node?.item.name,
			path: path,
			expanded: expanded,
			hasPath: !!path,
			pathSource: path
				? path === node?.item.path
					? 'matches_node'
					: 'different_from_node'
				: 'missing',
			forwardingIntact: true
		});
		ontoggle?.(detail);
		console.log('📂 TreeChildren dispatched toggle to parent - event forwarded unchanged');
	}

	function handleDoubleClick(detail: any) {
		ondoubleClick?.(detail);
	}

	function handleContextMenu(detail: any) {
		oncontextmenu?.(detail);
	}

	function handleInlineAction(detail: any) {
		console.log('[TreeChildren] 📋 Inline action forwarding:', detail);
		oninlineAction?.(detail);
	}
</script>

<div class="tree-children">
	{#each nodes as child (`${child.uid}-v${child.version ?? 0}`)}
		{#key `child:${child.uid}-v${child.version ?? 0}`}
			<TreeNodeView
				nodes={[child]}
				{level}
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
				oncontextmenu={handleContextMenu}
				oninlineAction={handleInlineAction}
				onrequestRename={onrequestRename}
			/>
		{/key}
	{/each}
</div>

<style>
	.tree-children {
		display: flex;
		flex-direction: column;
	}
</style>
