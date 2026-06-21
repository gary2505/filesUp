<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/compare/CompareFilter.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Filter select for comparison results.
  All | Same | Diff | Left | Right

USED BY:
  - src/lib/P3/compare/P3Toolbar.svelte

PATTERN:
  - Svelte 5 WITHOUT runes (traditional $: reactive)
  - DaisyUI select component
  - Re-filters on change (no rescan)

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { compareFilter, compareStats } from './store';
	import type { CompareFilter } from './types';

	// Reactive binding
	let currentFilter = $derived($compareFilter);
	let stats = $derived($compareStats);

	function handleFilterChange(e: Event) {
		const target = e.target as HTMLSelectElement;
		compareFilter.set(target.value as CompareFilter);
	}
</script>

<div class="flex flex-col items-center gap-1 w-full px-1">
	<span class="text-[9px] opacity-60 uppercase tracking-wider">Filter</span>

	<select
		class="select select-xs w-full max-w-[44px] text-[10px] px-1"
		value={currentFilter}
		onchange={handleFilterChange}
	>
		<option value="all" title="Show all items in both folders">All</option>
		<option value="same" title="Show only identical items">Same</option>
		<option value="diff" title="Show only items that are missing or different">Diff</option>
		<option value="left" title="Show items that exist only in the left folder (P2)">Left</option>
		<option value="right" title="Show items that exist only in the right folder (P3)">Right</option>
	</select>

	<!-- Count badge -->
	{#if stats}
		<div class="badge badge-xs badge-ghost text-[9px]">
			{#if currentFilter === 'all'}
				{stats.total}
			{:else if currentFilter === 'same'}
				{stats.same}
			{:else if currentFilter === 'diff'}
				{stats.different}
			{:else if currentFilter === 'left'}
				{stats.leftOnly}
			{:else if currentFilter === 'right'}
				{stats.rightOnly}
			{/if}
		</div>
	{/if}
</div>

<style>
	select {
		text-align: center;
		text-align-last: center;
	}
</style>
