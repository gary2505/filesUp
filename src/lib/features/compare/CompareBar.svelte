<!--
====================================================================
FILE: src/lib/features/compare/ui/CompareBar.svelte
USED BY: src/lib/features/navbars/files-nav-bar.svelte
PURPOSE: Compact toolbar shown in files-nav-bar during compare mode.
         Replaces bookmarks bar with Exit/Rescan/Filter/Counts/Settings.
TRIGGER: Rendered when compareModeActive is true
====================================================================
-->
<script lang="ts">
	import { compareStore } from './compare-store.svelte';
	import { exitCompareMode, requestRescan } from './compare-mode-controller.svelte';
	import { p23Actions } from '$lib/stores/p23-panel.store';
	import { appSettings } from '$lib/features/settings/settings-store';
	import type { CompareFilter } from './compare-types';

	// With runes, access compareStore properties directly (they're reactive)
	let totals = $derived(compareStore.totals);
	let phase = $derived(compareStore.phase);
	let filter = $derived(compareStore.filter);
	let progress = $derived(compareStore.progress);
	let isRunning = $derived(phase === 'running' || phase === 'starting');

	const filterOptions: { value: CompareFilter; label: string }[] = [
		{ value: 'all', label: 'All' },
		{ value: 'diffs', label: 'Diffs' },
		{ value: 'same', label: 'Same' },
		{ value: 'left-only', label: 'L only' },
		{ value: 'right-only', label: 'R only' },
		{ value: 'errors', label: 'Errors' }
	];

	function handleExit() {
		exitCompareMode(false);
	}

	function handleRescan() {
		requestRescan();
		exitCompareMode();
	}

	function handleFilterChange(e: Event) {
		const val = (e.target as HTMLSelectElement).value as CompareFilter;
		compareStore.setFilter(val);
	}
</script>

<div class="compare-bar flex items-center gap-2 h-7 px-1 w-full text-xs select-none"
	style="
		--cmp-new: {$appSettings.compareNewColor};
		--cmp-missing: {$appSettings.compareMissingColor};
		--cmp-modified: {$appSettings.compareModifiedColor};
		--cmp-error: {$appSettings.compareErrorColor};
	"
>
	<!-- Exit -->
	<button
		class="btn btn-ghost btn-xs h-5 min-h-0 px-2 gap-1 text-error"
		onclick={handleExit}
		title="Exit Compare Mode"
	>
		✕ Exit
	</button>

	<div class="w-px h-4 bg-base-content/15"></div>

	<!-- Rescan -->
	<button
		class="btn btn-ghost btn-xs h-5 min-h-0 px-2 gap-1"
		onclick={handleRescan}
		title="Stop and reopen Compare panel with settings"
	>
		↻ Rescan
	</button>

	<div class="w-px h-4 bg-base-content/15"></div>

	<!-- Filter -->
	<select
		class="select select-xs h-5 min-h-0 text-xs bg-base-200 border-none focus:outline-none pr-5"
		value={filter}
		onchange={handleFilterChange}
	>
		{#each filterOptions as opt}
			<option value={opt.value}>{opt.label}</option>
		{/each}
	</select>

	<div class="w-px h-4 bg-base-content/15"></div>

	<!-- Counts -->
	{#if isRunning}
		<span class="opacity-70">Scanning… {progress.scanned} scanned · {progress.hashed} hashed</span>
	{:else if totals.total > 0}
		<span class="flex items-center gap-1.5 opacity-80">
			<span title="Same">{totals.same}=</span>
			<span title="Different" style="color: var(--cmp-modified)">{totals.diff}≠</span>
			<span title="Left only" style="color: var(--cmp-new)">L:{totals.leftOnly}</span>
			<span title="Right only" style="color: var(--cmp-missing)">R:{totals.rightOnly}</span>
			{#if totals.errors > 0}
				<span title="Errors" style="color: var(--cmp-error)">!{totals.errors}</span>
			{/if}
		</span>
	{/if}

	<!-- Spacer -->
	<div class="flex-1"></div>

	<!-- Phase indicator -->
	{#if isRunning}
		<span class="loading loading-spinner loading-xs opacity-50"></span>
	{:else if phase === 'completed'}
		<span class="opacity-50 text-success" title="Scan complete">✓</span>
	{:else if phase === 'error'}
		<span class="opacity-70 text-error" title={compareStore.error ?? 'Error'}>⚠</span>
	{/if}
</div>

<style>
	.compare-bar {
		font-variant-numeric: tabular-nums;
	}
</style>
