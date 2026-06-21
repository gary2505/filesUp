<!--
====================================================================
FILE: src/lib/features/navbars/explorer-nav-bar.svelte
LINES: 78
USED BY: NOT USED (dead/legacy)
PURPOSE: Specialized navigation bar for file explorer with sorting controls, hidden file toggle, and new folder creation
TRIGGER: Not currently triggered - component exists but not integrated into any layout
EVENT FLOW: UI → sort/hidden toggle handlers → local state updates → no dispatch (component not used)
FUNCTIONS: handleSortChange, toggleHidden, handleNewFolder
CRITICAL:
- Component appears complete but not integrated into Tab1Layout (explorer mode)
- Extends BaseNavBar with file explorer specific controls
- Uses i18n for all UI text labels
====================================================================
-->
<script lang="ts">
	import BaseNavBar from './top-nav-bar.svelte';
	import { tFallback } from '$lib/features/languages/i18n';

	// Explorer-specific state - keep sort functionality
	let sortBy: 'name' | 'date' | 'size' | 'type' = $state('name');
	let sortOrder: 'asc' | 'desc' = $state('asc');
	let showHidden = $state(false);

	function handleSortChange(sort: 'name' | 'date' | 'size' | 'type') {
		if (sortBy === sort) {
			sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
		} else {
			sortBy = sort;
			sortOrder = 'asc';
		}
		console.log('[ExplorerNavBar] Sort changed:', sortBy, sortOrder);
	}

	function toggleHidden() {
		showHidden = !showHidden;
		console.log('[ExplorerNavBar] Show hidden files:', showHidden);
	}

	function handleNewFolder() {
		console.log('[ExplorerNavBar] New folder requested');
	}
</script>

<BaseNavBar title={$tFallback('explorer.title')} extraClasses="bg-primary/5">
	<!-- Left side: File operations -->
	{#snippet left()}
	<div class="flex items-center gap-2 ml-4">
		<button
			class="btn btn-sm btn-primary"
			onclick={handleNewFolder}
			title={$tFallback('explorer.newFolder')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M12 6v6m0 0v6m0-6h6m-6 0H6"
				/>
			</svg>
			{$tFallback('explorer.newFolder')}
		</button>
	</div>
	{/snippet}

	<!-- Center: Sort controls -->
	{#snippet center()}
	<div class="flex items-center gap-4">
		<!-- Sort Controls -->
		<div class="flex items-center gap-1">
			<span class="text-sm font-medium">{$tFallback('explorer.sortBy')}:</span>
			<div class="dropdown">
				<div tabindex="0" role="button" class="btn btn-xs btn-ghost">
					{$tFallback(`explorer.sort.${sortBy}`)}
					{#if sortOrder === 'desc'}↓{:else}↑{/if}
				</div>
				<ul class="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-32">
					<li>
						<button onclick={() => handleSortChange('name')}
							>{$tFallback('explorer.sort.name')}</button
						>
					</li>
					<li>
						<button onclick={() => handleSortChange('date')}
							>{$tFallback('explorer.sort.date')}</button
						>
					</li>
					<li>
						<button onclick={() => handleSortChange('size')}
							>{$tFallback('explorer.sort.size')}</button
						>
					</li>
					<li>
						<button onclick={() => handleSortChange('type')}
							>{$tFallback('explorer.sort.type')}</button
						>
					</li>
				</ul>
			</div>
		</div>
	</div>
	{/snippet}

	<!-- Right side: Additional options -->
	{#snippet right()}
	<div class="flex items-center gap-2">
		<label class="label cursor-pointer gap-2">
			<span class="label-text text-sm">{$tFallback('explorer.showHidden')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-sm"
				checked={showHidden}
				onchange={toggleHidden}
			/>
		</label>
	</div>
	{/snippet}
</BaseNavBar>
