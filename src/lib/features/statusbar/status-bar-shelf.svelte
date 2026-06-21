<!-- src/lib/components/status/StatusBarShelf.svelte -->
<script lang="ts">
	import { shelvedDocs, restoreDoc, closeDoc } from '$lib/stores/openDocs';

	let docs = $derived($shelvedDocs);

	function restore(id: string) {
		restoreDoc(id);
	}

	function close(id: string) {
		closeDoc(id);
	}
</script>

<div class="border-t border-base-300 bg-base-200 px-2 py-1 flex gap-1 flex-wrap">
	{#if docs.length === 0}
		<!-- <div class="opacity-50 text-xs">Shelf is empty</div> -->
	{:else}
		{#each docs as d}
			<div class="join">
				<button
					class="btn btn-xs btn-outline join-item"
					title={d.path}
					onclick={() => restore(d.id)}
				>
					{d.title}
				</button>
				<button
					class="btn btn-xs btn-outline join-item"
					aria-label="Close"
					onclick={() => close(d.id)}
				>
					✕
				</button>
			</div>
		{/each}
	{/if}
</div>
