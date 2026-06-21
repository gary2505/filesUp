<script lang="ts">

	let { onchange }: { onchange?: (detail: IconSize) => void; } = $props();
	import { onMount, onDestroy } from 'svelte';
	import { iconSize, setIconSize } from '$lib/P2/store/view.store';
	import type { IconSize } from '$lib/P2/store/view.store';
	import { onWindow, onDocument, DisposableBin } from '$lib/shared/eventRegistry';

	let dropdownOpen = $state(false);
	let buttonRef: HTMLButtonElement;
	let bin: DisposableBin | null = null;

	// Size mode options with icons
	const sizeModes: Array<{ value: IconSize; label: string; icon: string }> = [
		{ value: 'large', label: 'Large', icon: '🔳' },
		{ value: 'medium', label: 'Medium', icon: '⬜' },
		{ value: 'small', label: 'Small', icon: '▫️' }
	];

	let currentSize = $derived(sizeModes.find((size) => size.value === $iconSize) || sizeModes[1]);

	function selectSize(size: IconSize) {
		setIconSize(size);
		onchange?.(size);
		dropdownOpen = false;
	}

	function toggleDropdown() {
		dropdownOpen = !dropdownOpen;
	}

	function closeDropdown() {
		dropdownOpen = false;
	}

	// Close dropdown when clicking outside
	function handleClickOutside(event: MouseEvent) {
		if (buttonRef && !buttonRef.contains(event.target as Node)) {
			closeDropdown();
		}
	}

	// Handle keyboard navigation
	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			closeDropdown();
		}
	}

	onMount(() => {
		bin = new DisposableBin();
		bin.add(onDocument('click', handleClickOutside, { ns: 'SelectSizeModeControl' }));
		bin.add(onWindow('keydown', handleKeydown, { ns: 'SelectSizeModeControl' }));
	});

	onDestroy(() => {
		if (bin) {
			bin.dispose();
		}
	});
</script>

<!-- Global events now managed by singleton system in onMount -->

<div class="relative">
	<button
		id="SizeMode"
		bind:this={buttonRef}
		type="button"
		class="btn btn-sm btn-ghost gap-1 min-h-8 h-8 px-2"
		class:btn-active={dropdownOpen}
		onclick={toggleDropdown}
		aria-label="Select icon size"
		aria-expanded={dropdownOpen}
		aria-haspopup="listbox"
	>
		<span class="text-sm">{currentSize.icon}</span>
		<span class="text-xs hidden sm:inline">{currentSize.label}</span>
		<svg
			class="w-3 h-3 transition-transform"
			class:rotate-180={dropdownOpen}
			fill="none"
			stroke="currentColor"
			viewBox="0 0 24 24"
		>
			<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
		</svg>
	</button>

	{#if dropdownOpen}
		<div
			class="absolute top-full left-0 mt-1 bg-base-100 border border-base-300 rounded-lg shadow-lg z-50 min-w-32"
			role="listbox"
			aria-label="Icon size options"
		>
			{#each sizeModes as size}
				<button
					type="button"
					class="w-full px-3 py-2 text-left hover:bg-base-200 flex items-center gap-2 text-sm"
					class:bg-primary={size.value === $iconSize}
					class:text-primary-content={size.value === $iconSize}
					onclick={() => selectSize(size.value)}
					role="option"
					aria-selected={size.value === $iconSize}
				>
					<span class="text-base">{size.icon}</span>
					<span>{size.label}</span>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.rotate-180 {
		transform: rotate(180deg);
	}
</style>
