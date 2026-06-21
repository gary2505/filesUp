<!--
FILE: src/lib/features/compare/CompareStatusBar.svelte
PURPOSE: Status bar stats for the active/last compare session.
-->
<script lang="ts">
	import StatusBarSection from '$lib/features/statusbar/status-bar-section.svelte';
	import { compareStore } from './compare-store.svelte';

	// With runes, access compareStore properties directly
	let hasAnything = $derived(compareStore.active || compareStore.phase === 'completed' || compareStore.phase === 'cancelled' || compareStore.phase === 'error');
	let hasTotals = $derived(compareStore.totals.total > 0);
	let statusText = $derived(compareStore.phase === 'error'
		? `Compare error · ${compareStore.error ?? ''}`
		: hasTotals
			? `Total ${compareStore.totals.total} · Same ${compareStore.totals.same} · Diff ${compareStore.totals.diff} · L ${compareStore.totals.leftOnly} · R ${compareStore.totals.rightOnly}`
			: compareStore.active
				? `Comparing… ${compareStore.progress.scanned} scanned · ${compareStore.progress.hashed} hashed`
				: 'Compare');

	let pathLine = $derived(compareStore.leftPath && compareStore.rightPath
		? `L: ${compareStore.leftPath} · R: ${compareStore.rightPath}`
		: '');

	let scanLine = $derived(hasTotals
		? `${compareStore.progress.scanned} scanned · ${compareStore.progress.hashed} hashed`
		: '');

	let tooltip = $derived(compareStore.phase === 'error'
		? (compareStore.error ?? 'Comparison failed')
		: hasTotals
			? `${statusText}\n${pathLine}\n${scanLine}`
			: 'Comparison in progress');
</script>

{#if hasAnything}
	<StatusBarSection text={statusText} icon="⚖️" {tooltip} />
{/if}
