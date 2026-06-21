<!-- View Mode Controls - Clean Integration -->
<script lang="ts">

	let { onrefreshView, oncreateFolder }: { onrefreshView?: () => void;
	oncreateFolder?: () => void; } = $props();
	import { viewMode, iconSize, setViewMode, setIconSize } from '$lib/P2/store/view.store';
	import { treeSelection } from '$lib/P2/store/selection.store';
	import { sortGroupStore } from '$lib/P2/store/sortGroup.store';
	import SortGroupControl from '$lib/folderTree/controls/sort-group-control.svelte';

	// View mode options
	const viewModes = ['list', 'grid', 'gallery', 'details'] as const;
	const sizeOptions = [
		{ value: 'xlarge', label: 'XL - Extra-large' },
		{ value: 'large', label: 'L - Large' },
		{ value: 'medium', label: 'M - Medium' },
		{ value: 'small', label: 'S - Small' }
	] as const;

	function handleViewModeChange(mode: (typeof viewModes)[number]) {
		setViewMode(mode);
		onrefreshView?.();
	}

	function handleIconSizeChange(size: (typeof sizeOptions)[number]['value']) {
		setIconSize(size);
		onrefreshView?.();
	}

	function handleRefresh() {
		onrefreshView?.();
	}

	function handleCreateFolder() {
		oncreateFolder?.();
	}

	function clearSelection() {
		treeSelection.clear();
	}

	// Get selection stats
	let selectionCount = $derived($treeSelection.selected.size);
	let hasSelection = $derived(selectionCount > 0);
</script>

<div class="view-controls">
	<!-- Left side: View mode and size controls -->
	<div class="control-group">
		<!-- View Mode Toggle -->
		<div class="btn-group">
			{#each viewModes as mode}
				<button
					class="btn btn-sm"
					class:btn-active={$viewMode === mode}
					onclick={() => handleViewModeChange(mode)}
					title="Switch to {mode} view"
				>
					{#if mode === 'list'}
						<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
							<path d="M3 6h18v2H3V6zm0 5h18v2H3v-2zm0 5h18v2H3v-2z" />
						</svg>
					{:else if mode === 'grid'}
						<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
							<path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z" />
						</svg>
					{:else if mode === 'gallery'}
						<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
							<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
						</svg>
					{:else if mode === 'details'}
						<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
							<path d="M4 6h16v2H4V6zm0 5h16v6H4v-6zm0 11h16v2H4v-2z" />
						</svg>
					{/if}
				</button>
			{/each}
		</div>

		<!-- Icon Size Controls (only for grid/details) -->
		{#if $viewMode !== 'list'}
			<div class="ml-2 flex items-center gap-2">
				<span class="text-xs opacity-60">Size</span>
				<select
					class="select select-xs"
					value={$iconSize}
					onchange={(e) =>
						handleIconSizeChange((e.target as HTMLSelectElement).value as any)}
				>
					{#each sizeOptions as option}
						<option value={option.value}>{option.label}</option>
					{/each}
				</select>
			</div>
		{/if}
	</div>

	<!-- Center: Sort/Group Control -->
	<div class="control-group">
		<SortGroupControl store={sortGroupStore} />
	</div>

	<!-- Right side: Action buttons -->
	<div class="control-group">
		<!-- Selection info -->
		{#if hasSelection}
			<div class="selection-info">
				<span class="text-sm opacity-70">
					{selectionCount} selected
				</span>
				<button class="btn btn-ghost btn-xs" onclick={clearSelection} title="Clear selection">
					✕
				</button>
			</div>
		{/if}

		<!-- Action buttons -->
		<div class="btn-group">
			<button
				class="btn btn-sm btn-ghost"
				onclick={handleCreateFolder}
				title="Create new folder"
				aria-label="Create new folder"
			>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
					<path
						d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z"
					/>
					<path d="M12 11v6m-3-3h6" />
				</svg>
			</button>

			<button
				class="btn btn-sm btn-ghost"
				onclick={handleRefresh}
				title="Refresh view"
				aria-label="Refresh view"
			>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
					<path
						d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
					/>
				</svg>
			</button>
		</div>
	</div>
</div>

<style>
	.view-controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 8px 12px;
		border-bottom: 1px solid oklch(var(--b3));
		background: oklch(var(--b1));
		gap: 12px;
		min-height: 44px;
	}

	.control-group {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.btn-group {
		display: flex;
		align-items: center;
	}

	.btn-group .btn {
		border-radius: 0;
		border-right: 1px solid oklch(var(--b3));
	}

	.btn-group .btn:first-child {
		border-top-left-radius: var(--rounded-btn, 0.5rem);
		border-bottom-left-radius: var(--rounded-btn, 0.5rem);
	}

	.btn-group .btn:last-child {
		border-top-right-radius: var(--rounded-btn, 0.5rem);
		border-bottom-right-radius: var(--rounded-btn, 0.5rem);
		border-right: none;
	}

	.selection-info {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 8px;
		background: oklch(var(--p) / 0.1);
		border-radius: var(--rounded-btn, 0.5rem);
	}

	.ml-2 {
		margin-left: 8px;
	}
</style>
