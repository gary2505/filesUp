<!-- Sort direction indicator for table headers -->
<script lang="ts">
	import type { SortKey, SortDir } from '../sort/types';

	let { sortKey, sortDir, me }: { sortKey: SortKey; sortDir: SortDir; me: SortKey } = $props();
</script>

{#if sortKey === me}
	<span class="inline-block ml-1 text-xs">
		{sortDir === 'asc' ? '▲' : '▼'}
	</span>
{/if}
