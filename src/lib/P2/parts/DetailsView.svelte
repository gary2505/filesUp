<!-- Details View - Table with sortable headers (P2 version) -->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import { onMount, onDestroy } from 'svelte';
	import { llog } from '$lib/system/logging/llog';
	import type { GroupColumn } from '$lib/P2/store/grouping.store';

	const HIDE_DATE_COLUMN_WIDTH = 450;
	let detailsContainer = $state<HTMLDivElement | null>(null);
	let hideDateColumn = $state(false);
	let detailsResizeObserver: ResizeObserver | null = null;

	let {
		flatVisibleNodes = [] as Array<TreeNode & { _level: number }>,
		groupKey = '',
		mode = 'sort' as 'sort' | 'group',
		selection = null as any,
		sortKey = 'name',
		sortDirection = 'asc' as 'asc' | 'desc',
		iconSize = 'medium' as 'small' | 'medium' | 'large' | 'xlarge',
		TreeRowDetsCmp = null as any,
		TableHeadersCmp = null as any,
		loading = false,
		renamePath = null as string | null,
		renameToken = 0,
		folderPath = '',
		getParentTriState = null as ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null,
		toggleHierarchicalSelection = null as ((nodePath: string) => void) | null,
		updateParentStatesUpward = null as ((childPath: string) => void) | null,
		clipUnselectCb = null as ((path: string, kind: 'folder' | 'file') => void) | null,
		ontoggle,
		ontoggleGroupExpand,
		onselectNode,
		ondoubleClick,
		oncontextmenu,
		onrequestRename,
		onrenameCommit,
		onrenameCancel,
		onkeydown,
		oninlineAction,
		onopenProperties,
		onsortChange,
		onfiltersChanged,
		ondropItems,
		panelElement = null as HTMLElement | null,
	}: {
		flatVisibleNodes?: Array<TreeNode & { _level: number }>;
		groupKey?: string;
		mode?: 'sort' | 'group';
		selection?: any;
		sortKey?: string;
		sortDirection?: 'asc' | 'desc';
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		TreeRowDetsCmp?: any;
		TableHeadersCmp?: any;
		loading?: boolean;
		renamePath?: string | null;
		renameToken?: number;
		folderPath?: string;
		getParentTriState?: ((node: TreeNode) => 'checked' | 'mixed' | 'unchecked') | null;
		toggleHierarchicalSelection?: ((nodePath: string) => void) | null;
		updateParentStatesUpward?: ((childPath: string) => void) | null;
		clipUnselectCb?: ((path: string, kind: 'folder' | 'file') => void) | null;
		ontoggle?: (detail: any) => void;
		ontoggleGroupExpand?: (detail: { groupId: string }) => void;
		onselectNode?: (detail: any) => void;
		ondoubleClick?: (detail: any) => void;
		oncontextmenu?: (detail: any) => void;
		onrequestRename?: (detail: any) => void;
		onrenameCommit?: (detail: any) => void;
		onrenameCancel?: (detail: any) => void;
		onkeydown?: (detail: any) => void;
		oninlineAction?: (detail: any) => void;
		onopenProperties?: (detail: { path: string; name: string; isDirectory: boolean }) => void;
		onsortChange?: (detail: { sortKey: string; direction: 'asc' | 'desc'; groupKey: string; mode: string }) => void;
		onfiltersChanged?: (detail: { column: GroupColumn; activeBuckets: Set<string> }) => void;
		ondropItems?: (detail: any) => void;
		panelElement?: HTMLElement | null;
	} = $props();

	$effect(() => {
		const groupHeaders = flatVisibleNodes.filter((n) => (n.item as any)?.kind === 'group');
		// console.log('[DetailsView] 📊 VISIBLE GROUPS:', {
		//   totalNodes: flatVisibleNodes.length,
		//   groupCount: groupHeaders.length,
		//   groups: groupHeaders.map(g => ({
		//     id: g.item.path,
		//     name: g.item.name,
		//     expanded: g.expanded
		//   }))
		// });
	});

	function handleSortChange(
		e: CustomEvent<{ key: string; direction: 'asc' | 'desc' }> | { key: string; direction: 'asc' | 'desc' }
	) {
		const payload = e && typeof e === 'object' && 'detail' in e ? e.detail : e;
		if (!payload || typeof payload !== 'object') return;
		const { key, direction } = payload;
		if (!key || (direction !== 'asc' && direction !== 'desc')) return;
		// ✅ FIX: Preserve current mode and groupKey when just changing sort direction
		onsortChange?.({
			sortKey: key,
			direction,
			groupKey: groupKey || key, // Keep current groupKey, or use sort key if none
			mode: mode // Preserve current mode (sort or group)
		});
	}

	function handleFiltersChanged(
		detail: { column: GroupColumn; activeBuckets: Set<string> }
	) {
		// Re-dispatch to parent for filtering logic
		onfiltersChanged?.(detail);
	}

	// 🔍 SEARCH: "details view render timing" - track render performance for details view
	onMount(() => {
		requestAnimationFrame(() => {
		});
	});

	$effect(() => {
		const el = detailsContainer;
		const panel = panelElement;
		if (!el && !panel) return;

		function measure() {
			const width = panel?.clientWidth ?? el?.clientWidth ?? 0;
			hideDateColumn = width > 0 && width < HIDE_DATE_COLUMN_WIDTH;
		}

		measure();

		if (typeof ResizeObserver === 'undefined') return;
		detailsResizeObserver?.disconnect();
		detailsResizeObserver = new ResizeObserver(() => measure());
		if (panel) detailsResizeObserver.observe(panel);
		if (el && el !== panel) detailsResizeObserver.observe(el);

		requestAnimationFrame(() => measure());

		return () => {
			detailsResizeObserver?.disconnect();
			detailsResizeObserver = null;
		};
	});

	onDestroy(() => {
		detailsResizeObserver?.disconnect();
		detailsResizeObserver = null;
	});
</script>

{#if loading}
	<div class="flex items-center justify-center h-32">
		<span class="loading loading-spinner loading-lg"></span>
	</div>
{:else if TreeRowDetsCmp && TableHeadersCmp}
	<div class="h-full overflow-y-auto overflow-x-hidden rounded-xl border border-base-300" bind:this={detailsContainer}>
		<table class="table table-zebra table-sm w-full" style="table-layout: fixed;">
			<TableHeadersCmp
				{sortKey}
				{sortDirection}
				{folderPath}
				{hideDateColumn}
				onsortChange={handleSortChange}
				onfiltersChanged={handleFiltersChanged}
			/>
			<tbody>
				{#each flatVisibleNodes as node (node.uid)}
					<TreeRowDetsCmp
						{node}
						level={node._level}
						{selection}
						viewMode="details"
						{iconSize}
						{hideDateColumn}
						chevronController={null}
						{renamePath}
						{renameToken}
						{getParentTriState}
						{toggleHierarchicalSelection}
						{updateParentStatesUpward}
						{clipUnselectCb}
					ontoggle={(detail: any) => ontoggle?.(detail)}
					ontoggleGroupExpand={(detail: any) => ontoggleGroupExpand?.(detail)}
					onselectNode={(detail: any) => onselectNode?.(detail)}
					ondoubleClick={(detail: any) => ondoubleClick?.(detail)}
					oncontextmenu={(detail: any) => oncontextmenu?.(detail)}
					onrequestRename={(detail: any) => onrequestRename?.(detail)}
					onrenameCommit={(detail: any) => onrenameCommit?.(detail)}
					onrenameCancel={(detail: any) => onrenameCancel?.(detail)}
					onkeydown={(detail: any) => onkeydown?.(detail)}
					oninlineAction={(detail: any) => oninlineAction?.(detail)}
					onopenProperties={(detail: any) => onopenProperties?.(detail)}
					ondropItems={(detail: any) => ondropItems?.(detail)}
					/>
				{/each}
			</tbody>
		</table>
	</div>
{:else}
	<div class="flex items-center justify-center h-32 text-base-content/60">
		<div class="text-center">
			<div class="text-sm">Loading components...</div>
		</div>
	</div>
{/if}
