<script lang="ts">
		import type { ViewMode } from '$lib/P2/store/view.store';

	let {
		mode = 'grid',
		disabled = false,
		onchange,
	}: {
		mode?: ViewMode;
		disabled?: boolean;
		onchange?: (detail: ViewMode) => void;
	} = $props();

	function setMode(next: ViewMode) {
		if (disabled || mode === next) return;
		mode = next;
		onchange?.(mode);
	}

	// Keyboard support: ArrowLeft/ArrowRight to switch
	function onKeydown(e: KeyboardEvent) {
		if (disabled) return;
		const order: ViewMode[] = ['gallery', 'grid', 'list', 'details'];
		const ix = order.indexOf(mode);
		if (e.key === 'ArrowRight') {
			setMode(order[(ix + 1) % order.length]);
			e.preventDefault();
		} else if (e.key === 'ArrowLeft') {
			setMode(order[(ix - 1 + order.length) % order.length]);
			e.preventDefault();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="join" role="group" aria-label="View type" onkeydown={onKeydown}>
	<!-- Gallery -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={mode === 'gallery'}
		aria-pressed={mode === 'gallery'}
		title="Gallery"
		onclick={() => setMode('gallery')}
		{disabled}
	>
		<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
			<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
		</svg>
		<span class="hidden sm:inline">Gallery</span>
	</button>

	<!-- Grid -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={mode === 'grid'}
		aria-pressed={mode === 'grid'}
		title="Grid"
		onclick={() => setMode('grid')}
		{disabled}
	>
		<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
			<path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z" />
		</svg>
		<span class="hidden sm:inline">Grid</span>
	</button>

	<!-- List -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={mode === 'list'}
		aria-pressed={mode === 'list'}
		title="List"
		onclick={() => setMode('list')}
		{disabled}
	>
		<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
			<path d="M4 6h16v2H4zM4 11h16v2H4zM4 16h16v2H4z" />
		</svg>
		<span class="hidden sm:inline">List</span>
	</button>

	<!-- Details -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={mode === 'details'}
		aria-pressed={mode === 'details'}
		title="Details"
		onclick={() => setMode('details')}
		{disabled}
	>
		<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
			<path d="M3 5h18v14H3zM8 7v10M16 7v10" fill="none" stroke="currentColor" stroke-width="2" />
		</svg>
		<span class="hidden sm:inline">Details</span>
	</button>
</div>

<style>
	/* Optional: tighter spacing on small screens */
</style>
