<!--
FILE: src/lib/db1hub/shell/CommandPalette.svelte
PURPOSE: Ctrl+K command palette — search packs, connections, recent queries, actions.
         Keyboard-navigable with ArrowUp/Down + Enter.
-->
<script lang="ts">
	import { cmdOpen, cmdQuery, cmdItems, cmdCursor, closeCommandPalette, getFiltered, type CommandItem } from '../stores/command-palette.store';

	// 🔍 SEARCH: CommandPalette keyboard nav + filtering
	let inputEl: HTMLInputElement | undefined = $state();
	let query    = $derived($cmdQuery);
	let items    = $derived($cmdItems);
	let cursor   = $derived($cmdCursor);
	let filtered = $derived(getFiltered(items, query));

	// Focus input when opened
	$effect(() => {
		if ($cmdOpen) {
			setTimeout(() => inputEl?.focus(), 30);
		}
	});

	// Reset cursor when filter changes
	$effect(() => {
		if (filtered) cmdCursor.set(0);
	});

	function handleInput(e: Event) {
		cmdQuery.set((e.currentTarget as HTMLInputElement).value);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') { e.preventDefault(); closeCommandPalette(); return; }
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			cmdCursor.update((c) => Math.min(c + 1, filtered.length - 1));
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			cmdCursor.update((c) => Math.max(c - 1, 0));
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const item = filtered[cursor];
			if (item) item.action();
		}
	}

	function execute(item: CommandItem) {
		item.action();
	}

	// Group items by category for display
	type Category = 'Pack' | 'Connection' | 'Query' | 'Action';
	const categoryOrder: Category[] = ['Pack', 'Connection', 'Query', 'Action'];

	let groups = $derived(() => {
		const map = new Map<Category, CommandItem[]>();
		for (const item of filtered) {
			const group = map.get(item.category) ?? [];
			group.push(item);
			map.set(item.category, group);
		}
		return categoryOrder.filter((c) => map.has(c)).map((c) => ({ category: c, items: map.get(c)! }));
	});

	// Flat index for cursor tracking across groups
	let flatFiltered = $derived(filtered);
</script>

{#if $cmdOpen}
	<!-- Backdrop -->
	<div
		class="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-start justify-center pt-24"
		role="button"
		tabindex="-1"
		aria-label="Close command palette"
		onclick={closeCommandPalette}
		onkeydown={(e) => e.key === 'Escape' && closeCommandPalette()}
	>
		<!-- Palette panel -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			class="bg-base-100 border border-base-300 rounded-xl shadow-2xl w-full max-w-xl overflow-hidden"
			role="dialog"
			tabindex="-1"
			aria-label="Command palette"
			onclick={(e) => e.stopPropagation()}
			onkeydown={handleKeydown}
		>
			<!-- Search input -->
			<div class="flex items-center gap-2 px-4 py-3 border-b border-base-300">
				<span class="opacity-40 text-sm">⌕</span>
				<input
					bind:this={inputEl}
					type="text"
					value={query}
					oninput={handleInput}
					placeholder="Search packs, connections, queries, actions…"
					class="flex-1 bg-transparent text-sm outline-none placeholder:opacity-30"
					aria-label="Command search"
				/>
				<kbd class="kbd kbd-xs opacity-30">Esc</kbd>
			</div>

			<!-- Results -->
			<div class="max-h-96 overflow-y-auto">
				{#if flatFiltered.length === 0}
					<div class="px-4 py-6 text-center text-sm opacity-30">No results for "{query}"</div>
				{:else}
					{#each groups() as group}
						<div class="px-3 pt-2 pb-0.5 text-xs font-semibold opacity-30 uppercase tracking-widest">
							{group.category}
						</div>
						{#each group.items as item}
							{@const idx = flatFiltered.indexOf(item)}
							<button
								class="flex items-center gap-3 w-full px-3 py-2 text-left transition-colors
									{idx === cursor ? 'bg-primary/10 text-primary' : 'hover:bg-base-200'}"
								onclick={() => execute(item)}
								onmouseenter={() => cmdCursor.set(idx)}
							>
								<span class="w-5 text-center opacity-50 flex-shrink-0 text-sm">{item.icon ?? '·'}</span>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-medium truncate">{item.label}</div>
									{#if item.description}
										<div class="text-xs opacity-40 truncate">{item.description}</div>
									{/if}
								</div>
							</button>
						{/each}
					{/each}
				{/if}
			</div>

			<!-- Footer hint -->
			<div class="flex items-center gap-3 px-4 py-2 border-t border-base-300 text-xs opacity-30">
				<span><kbd class="kbd kbd-xs">↑↓</kbd> navigate</span>
				<span><kbd class="kbd kbd-xs">↵</kbd> execute</span>
				<span><kbd class="kbd kbd-xs">Esc</kbd> close</span>
			</div>
		</div>
	</div>
{/if}
