<script lang="ts">
		import type { IconSize } from '$lib/P2/store/view.store';

	let {
		size = 'medium',
		disabled = false,
		onchange,
	}: {
		size?: IconSize;
		disabled?: boolean;
		onchange?: (detail: IconSize) => void;
	} = $props();

	function setSize(next: IconSize) {
		if (disabled || size === next) return;
		size = next;
		onchange?.(size);
	}

	function onKeydown(e: KeyboardEvent) {
		if (disabled) return;
		const order: IconSize[] = ['large', 'medium', 'small'];
		const ix = order.indexOf(size);
		if (e.key === 'ArrowRight') {
			setSize(order[(ix + 1) % order.length]);
			e.preventDefault();
		} else if (e.key === 'ArrowLeft') {
			setSize(order[(ix - 1 + order.length) % order.length]);
			e.preventDefault();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="join" role="group" aria-label="Icon size" onkeydown={onKeydown}>
	<!-- Large -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={size === 'large'}
		aria-pressed={size === 'large'}
		title="Large"
		onclick={() => setSize('large')}
		{disabled}
	>
		<!-- large square outline (visual emphasis) -->
		<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
			<rect x="3" y="3" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" />
		</svg>
		<span class="ml-1 hidden sm:inline">L</span>
	</button>

	<!-- Medium -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={size === 'medium'}
		aria-pressed={size === 'medium'}
		title="Medium"
		onclick={() => setSize('medium')}
		{disabled}
	>
		<!-- medium square -->
		<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
			<rect x="4" y="4" width="16" height="16" />
		</svg>
		<span class="ml-1 hidden sm:inline">M</span>
	</button>

	<!-- Small -->
	<button
		type="button"
		class="btn btn-sm join-item"
		class:btn-active={size === 'small'}
		aria-pressed={size === 'small'}
		title="Small"
		onclick={() => setSize('small')}
		{disabled}
	>
		<!-- small square -->
		<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
			<rect x="6" y="6" width="12" height="12" />
		</svg>
		<span class="ml-1 hidden sm:inline">S</span>
	</button>
</div>
