<script lang="ts">

	let { onchange }: { onchange?: (detail: ViewMode) => void; } = $props();
	import { onMount, onDestroy } from 'svelte';
	import { viewMode, setViewMode } from '$lib/P2/store/view.store';
	import type { ViewMode } from '$lib/P2/store/view.store';
	import { onWindow, onDocument, DisposableBin } from '$lib/shared/eventRegistry';
	import { guardedViewChange } from '$lib/services/view-change-guard';

	let dropdownOpen = $state(false);
	let buttonRef: HTMLButtonElement;
	let bin: DisposableBin | null = null;

	// View mode options with icons
	const viewModes: Array<{ value: ViewMode; label: string; icon: string }> = [
		{ value: 'grid', label: 'Grid', icon: '🔲' },
		{ value: 'list', label: 'List', icon: '📝' },
		{ value: 'details', label: 'Details', icon: '📊' }
	];

	let currentMode = $derived(viewModes.find((mode) => mode.value === $viewMode) || viewModes[0]);

	async function selectMode(mode: ViewMode) {
		// Use guarded view change to prevent race conditions during active loads
		await guardedViewChange('P2', () => {
			setViewMode(mode);
			onchange?.(mode);
		});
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
		bin.add(onDocument('click', handleClickOutside, { ns: 'SelectViewModeControl' }));
		bin.add(onWindow('keydown', handleKeydown, { ns: 'SelectViewModeControl' }));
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
		id="ViewMode"
		bind:this={buttonRef}
		type="button"
		class="btn btn-sm btn-ghost gap-0 min-h-8 h-8 px-2"
		class:btn-active={dropdownOpen}
		onclick={toggleDropdown}
		aria-label="Select view mode"
		aria-expanded={dropdownOpen}
		aria-haspopup="listbox"
	>
		<span class="text-sm">{currentMode.icon}</span>
		<span class="text-xs hidden sm:inline">{currentMode.label}</span>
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
			class="absolute top-full left-0 mt-1 bg-base-100 border border-base-300 rounded-lg shadow-lg z-50 min-w-28"
			role="listbox"
			aria-label="View mode options"
		>
			{#each viewModes as mode}
				<button
					type="button"
					class="w-full px-2 py-1.5 text-left hover:bg-base-200 flex items-center gap-1 text-sm"
					class:bg-primary={mode.value === $viewMode}
					class:text-primary-content={mode.value === $viewMode}
					onclick={() => selectMode(mode.value)}
					role="option"
					aria-selected={mode.value === $viewMode}
				>
					<span class="text-base">{mode.icon}</span>
					<span>{mode.label}</span>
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
