<!--
====================================================================
FILE: src/lib/folderTree/parts/sort-chevron.svelte
LINES: 18
USED BY: src/lib/folderTree/parts/TableHeaders.svelte | NOT USED (dead/legacy)
PURPOSE: Renders a chevron (▲▼) for sort direction in legacy TableHeaders (P1)
TRIGGER: Imported by TableHeaders.svelte, rendered for each sortable column
EVENT FLOW: UI → TableHeaders → sort-chevron → chevron display
FUNCTIONS: (component, no exports)
CRITICAL: Legacy only, not used in P2/P3, safe to delete if TableHeaders unused
====================================================================
-->
<script lang="ts">
	import type { SortKey, SortDir } from '../sort/sortTree';

	let { sortKey, sortDir, me }: { sortKey: SortKey; sortDir: SortDir; me: SortKey } = $props();
</script>

{#if sortKey === me}
	<span class="inline-block ml-1 text-xs">
		{sortDir === 'asc' ? '▲' : '▼'}
	</span>
{/if}
