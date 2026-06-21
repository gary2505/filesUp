<!--
FILE: src/lib/db1hub/query-lab/QueryTabs.svelte
PURPOSE: Tab bar for multi-query editor — add, close, rename tabs.
         Used inside QueryLab above the SQL textarea.
-->
<script lang="ts">
	import { queryTabs, activeTabId, newTab, closeTab, renameTab, type QueryTab } from '../stores/query-tabs.store';

	// 🔍 SEARCH: QueryTabs inline rename state
	let renamingId: string | null = $state(null);
	let renameValue: string = $state('');
	let renameInputEl: HTMLInputElement | undefined = $state();

	let tabs    = $derived($queryTabs);
	let current = $derived($activeTabId);

	function startRename(tab: QueryTab) {
		renamingId = tab.id;
		renameValue = tab.label;
		setTimeout(() => renameInputEl?.select(), 20);
	}

	function commitRename() {
		if (renamingId) {
			renameTab(renamingId, renameValue);
			renamingId = null;
		}
	}

	function handleRenameKey(e: KeyboardEvent) {
		if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
		if (e.key === 'Escape') { renamingId = null; }
	}
</script>

<div class="query-tabs flex items-end gap-0 overflow-x-auto bg-base-200 border-b border-base-300 flex-shrink-0">
	{#each tabs as tab (tab.id)}
		<div
			class="flex items-center group flex-shrink-0 border-r border-base-300 relative"
			class:bg-base-100={current === tab.id}
			class:border-b-0={current === tab.id}
		>
			<!-- Tab label / rename input -->
			{#if renamingId === tab.id}
				<input
					bind:this={renameInputEl}
					type="text"
					class="text-xs px-2 py-1.5 bg-transparent outline-none w-24 font-medium"
					bind:value={renameValue}
					onblur={commitRename}
					onkeydown={handleRenameKey}
					aria-label="Rename tab"
				/>
			{:else}
				<button
					class="text-xs px-3 py-1.5 whitespace-nowrap font-medium
						{current === tab.id ? 'text-base-content' : 'text-base-content/50 hover:text-base-content/80'}"
					onclick={() => activeTabId.set(tab.id)}
					ondblclick={() => startRename(tab)}
					title="Double-click to rename"
				>
					{tab.label}{tab.dirty ? ' ●' : ''}
				</button>
			{/if}

			<!-- Close button — only show on hover or if active -->
			{#if tabs.length > 1}
				<button
					class="btn btn-ghost w-4 h-4 min-h-0 p-0 text-xs opacity-0 group-hover:opacity-50 hover:!opacity-100 mr-1 flex-shrink-0"
					onclick={(e) => { e.stopPropagation(); closeTab(tab.id); }}
					title="Close tab"
					aria-label="Close {tab.label}"
				>×</button>
			{/if}
		</div>
	{/each}

	<!-- New tab button -->
	<button
		class="px-3 py-1.5 text-xs opacity-40 hover:opacity-80 transition-opacity flex-shrink-0"
		onclick={() => newTab()}
		title="New query tab (max 12)"
		aria-label="New tab"
	>+</button>

	<div class="flex-1"></div>
</div>
