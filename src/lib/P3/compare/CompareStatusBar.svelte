<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/compare/CompareStatusBar.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Bottom status bar showing comparison results summary.
  "Comparison: 95% identical · 123 files differ (left:47 · right:32)"

USED BY:
  - src/lib/P3/P3Panel.svelte

PATTERN:
  - Svelte 5 WITHOUT runes (traditional $: reactive)
  - DaisyUI styling

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import {
		compareActive,
		compareStats,
		compareLoading,
		comparePhase,
		compareProgress,
		compareError
	} from './store';

	// Reactive state from store
	let active = $derived($compareActive);
	let stats = $derived($compareStats);
	let isLoading = $derived($compareLoading);
	let phase = $derived($comparePhase);
	let progress = $derived($compareProgress);
	let error = $derived($compareError);

	// Calculate percentage identical
	let identicalPercent = $derived.by(() => {
		if (!stats || stats.total === 0) return 0;
		return Math.round((stats.same / stats.total) * 100);
	});

	// Format the status text
	let statusText = $derived.by(() => {
		if (error) return `Error: ${error}`;

		if (isLoading) {
			if (phase === 'scanning-left') return 'Scanning left folder...';
			if (phase === 'scanning-right') return 'Scanning right folder...';
			const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
			if (phase === 'comparing') return `Comparing... ${pct}%`;
			return 'Loading...';
		}

		if (!active) return '';
		if (!stats) return 'No comparison data';

		const parts: string[] = [];
		parts.push(`${identicalPercent}% identical`);

		if (stats.different > 0) {
			parts.push(`${stats.different} files differ`);
		}

		const leftRight: string[] = [];
		if (stats.leftOnly > 0) leftRight.push(`left:${stats.leftOnly}`);
		if (stats.rightOnly > 0) leftRight.push(`right:${stats.rightOnly}`);

		if (leftRight.length > 0) {
			parts.push(`(${leftRight.join(' · ')})`);
		}

		return `Comparison: ${parts.join(' · ')}`;
	});

	// Get status color class
	let statusClass = $derived.by(() => {
		if (error) return 'text-error';
		if (isLoading) return 'text-info';
		if (identicalPercent === 100) return 'text-success';
		if (identicalPercent >= 80) return 'text-success/80';
		if (identicalPercent >= 50) return 'text-warning';
		return 'text-error/80';
	});
</script>

{#if active}
	<div
		class="compare-status-bar w-full h-6 px-3 flex items-center justify-between
           bg-base-200 border-t border-base-300 text-xs"
	>
		<!-- Status text -->
		<div class="flex items-center gap-2">
			{#if isLoading}
				<span class="loading loading-spinner loading-xs"></span>
			{/if}
			<span class={statusClass}>{statusText}</span>
		</div>

		<!-- Stats badges -->
		{#if stats && !isLoading}
			<div class="flex items-center gap-1.5">
				<div class="badge badge-sm badge-ghost" title="Total items compared">
					{stats.total} items
				</div>

				{#if stats.same > 0}
					<div class="badge badge-sm badge-success badge-outline" title="Identical items">
						✓ {stats.same}
					</div>
				{/if}

				{#if stats.different > 0}
					<div class="badge badge-sm badge-warning badge-outline" title="Different items">
						≠ {stats.different}
					</div>
				{/if}

				{#if stats.leftOnly > 0}
					<div class="badge badge-sm badge-info badge-outline" title="Only in left (P2)">
						← {stats.leftOnly}
					</div>
				{/if}

				{#if stats.rightOnly > 0}
					<div class="badge badge-sm badge-secondary badge-outline" title="Only in right (P3)">
						→ {stats.rightOnly}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Progress bar during loading -->
		{#if isLoading && progress.total > 0}
			<div class="w-24">
				<progress class="progress progress-info w-full h-1" value={progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0} max="100"
				></progress>
			</div>
		{/if}
	</div>
{/if}

<style>
	.compare-status-bar {
		flex-shrink: 0;
	}
</style>
