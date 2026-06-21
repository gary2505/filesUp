<script lang="ts">
	import { onMount, onDestroy } from 'svelte';

	type AnyItem = any;

	let {
		items = [],
		value = '',
		placeholder = 'Choose…',
		lang = 'en',
		dir = 'ltr',
		className = '',
		style = undefined,
		ariaLabel = undefined,
		onchange = undefined
	}: {
		items: AnyItem[];
		value: string | number | null;
		placeholder: string;
		lang: string;
		dir: 'ltr' | 'rtl' | 'auto';
		className: string;
		style: string | undefined;
		ariaLabel: string | undefined;
		onchange?: ((value: string | number | null) => void) | undefined;
	} = $props();


	let rootEl: HTMLDivElement | null = $state(null);
	let open = $state(false);

	function getItemValue(item: AnyItem): string {
		if (typeof item === 'string' || typeof item === 'number') return String(item);
		if (item && typeof item === 'object') {
			if (item.value != null) return String(item.value);
			if (item.id != null) return String(item.id);
		}
		return '';
	}

	function getItemLabel(item: AnyItem): string {
		if (typeof item === 'string' || typeof item === 'number') return String(item);
		if (item && typeof item === 'object') {
			return item.label ?? item.name ?? item.title ?? item.value ?? '';
		}
		return '';
	}

	function isItemDisabled(item: AnyItem): boolean {
		return !!(item && typeof item === 'object' && item.disabled);
	}

	let normalizedItems = $derived(Array.isArray(items) ? items : []);

	// Ensure selectedValue updates when value prop changes
	let selectedValue = $state('');
	$effect(() => {
		selectedValue = value == null ? '' : String(value);
	});

	// Explicitly recompute selectedLabel when selectedValue or normalizedItems change
	let selectedLabel = $derived((() => {
		const currentValue = selectedValue;
		if (!currentValue) return '';
		const found = normalizedItems.find((item) => getItemValue(item) === currentValue);
		return found ? getItemLabel(found) : '';
	})());

	function toggleOpen() {
		open = !open;
	}

	function close() {
		open = false;
	}

	function selectItem(val: string) {
		// Update internal state immediately for instant feedback
		selectedValue = val;
		close();
		onchange?.(val);
	}

	function handleButtonKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			open = true;
		}
		if (event.key === 'Escape') {
			close();
		}
	}

	function handleClickOutside(e: MouseEvent) {
		if (!rootEl) return;
		if (!rootEl.contains(e.target as Node)) {
			open = false;
		}
	}

	onMount(() => {
		window.addEventListener('click', handleClickOutside, true);
	});

	onDestroy(() => {
		window.removeEventListener('click', handleClickOutside, true);
	});
</script>

<div bind:this={rootEl} class={`relative block ${className}`.trim()} {style} {lang} {dir}>
	<!-- Trigger button -->
	<button
		type="button"
		class="btn btn-sm btn-outline w-full min-h-[2.25rem] flex flex-row flex-nowrap items-center justify-between gap-2"
		onclick={(e) => { e.stopPropagation(); toggleOpen(); }}
		onkeydown={handleButtonKeydown}
		aria-label={ariaLabel}
		aria-haspopup="listbox"
		aria-expanded={open}
	>
		<span class="truncate text-left flex-1 min-w-0">
			{#if selectedLabel}
				{selectedLabel}
			{:else}
				<span class="opacity-60">{placeholder}</span>
			{/if}
		</span>
		<!-- Chevron icon -->
		<svg
			class="w-3 h-3 shrink-0 transition-transform"
			viewBox="0 0 20 20"
			aria-hidden="true"
			style={`transform: rotate(${open ? 180 : 0}deg);`}
		>
			<path
				d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 10.94l3.71-3.71a.75.75 0 1 1 1.06 1.06l-4.24 4.24a.75.75 0 0 1-1.06 0L5.21 8.29a.75.75 0 0 1 .02-1.08z"
				fill="currentColor"
			/>
		</svg>
	</button>

	{#if open}
		<!-- Dropdown menu -->
		<ul
			class="menu menu-sm bg-base-100 rounded-box shadow-lg mt-1 absolute z-[79] left-0 right-0 max-h-60 overflow-y-auto overflow-x-hidden min-w-[10rem] p-1"
			role="listbox"
		>
			{#each normalizedItems as item (getItemValue(item))}
				{#if getItemValue(item) !== ''}
					<li class="whitespace-nowrap compact overflow-hidden">
						<button
							type="button"
							class="flex flex-nowrap w-full justify-between items-center px-3 py-1 text-sm gap-2 whitespace-nowrap min-h-0 h-auto overflow-hidden"
							class:selected={getItemValue(item) === selectedValue}
							disabled={isItemDisabled(item)}
						onclick={(e) => { e.stopPropagation(); !isItemDisabled(item) && selectItem(getItemValue(item)); }}
						>
							<span class="flex-1 text-left overflow-hidden text-ellipsis"
								>{getItemLabel(item)}</span
							>
							{#if getItemValue(item) === selectedValue}
								<span class="text-xs opacity-70 shrink-0">✓</span>
							{/if}
						</button>
					</li>
				{/if}
			{/each}

			{#if normalizedItems.length === 0}
				<li class="px-3 py-1 text-xs opacity-60 overflow-hidden">No options</li>
			{/if}
		</ul>
	{/if}
</div>

<style>
	button.selected {
		font-weight: 600;
	}
</style>
