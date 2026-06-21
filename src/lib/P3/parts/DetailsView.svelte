<!-- Details View - Table with sortable headers (P2 version) -->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import { onMount } from 'svelte';
	import { llog } from '$lib/system/logging/llog';
	import type { GroupColumn } from '../store/grouping.store';

	let {

		flatVisibleNodes = [],
		selection = null,
		sortKey = 'name',
		sortDirection = 'asc',
		iconSize = 'medium',
		TreeRowDetsCmp = null,
		TableHeadersCmp = null,
		loading = false,
		renamePath = null,
		renameToken = 0,
		folderPath = '',
	ontoggle,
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
	ondropItems,
	onfiltersChanged,
}: {
		flatVisibleNodes: Array<TreeNode & { _level: number }>;
		selection: any;
		sortKey: string;
		sortDirection: 'asc' | 'desc';
		iconSize: 'small' | 'medium' | 'large' | 'xlarge';
		TreeRowDetsCmp: any;
		TableHeadersCmp: any;
		loading: boolean;
		renamePath: string | null;
		renameToken: number;
		folderPath: string;
		ontoggle?: (detail: any) => void;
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
} = $props();

	function handleSortChange(e: any) {
		const { key, direction } = e;
		onsortChange?.({
			sortKey: key,
			direction,
			groupKey: '', // Details view doesn't use grouping
			mode: 'sort'
		});
	}

	function handleFiltersChanged(
		detail: { column: GroupColumn; activeBuckets: Set<string> }
	) {
		// Re-dispatch to parent for filtering logic
		onfiltersChanged?.(detail);
	}

	onMount(() => {
		requestAnimationFrame(() => {
		});
	});
</script>

{#if loading}
	<div class="flex items-center justify-center h-32">
		<span class="loading loading-spinner loading-lg"></span>
	</div>
{:else if TreeRowDetsCmp && TableHeadersCmp}
	<div class="h-full overflow-y-auto overflow-x-hidden rounded-xl border border-base-300">
		<table class="table table-zebra table-sm w-full" style="table-layout: fixed;">
			<TableHeadersCmp
				{sortKey}
				{sortDirection}
				{folderPath}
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
						showFiles={true}
						chevronController={null}
						{renamePath}
						{renameToken}
						ontoggle={(detail: any) => ontoggle?.(detail)}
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
