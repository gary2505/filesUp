<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-preset-context-menu.svelte
PURPOSE: Right-click context menu on preset tiles.
CRITICAL:
  1) Fixed position at cursor; closes on Escape, outside click, any action.
  2) Delete disabled if meta.locked.
  3) Add submenu shows registry objects filtered by activeTool.
  4) Remove event listeners onDestroy.
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { llog } from '$lib/system/logging/llog';
	import type { PdfCarouselItem, PdfPreset } from '../presets/pdf-preset-types';
	import type { PdfPresetStore } from '../presets/pdf-preset-store.svelte';
	import type { PdfRegistryObject } from '../presets/pdf-preset-types';

	interface Props {
		item: PdfCarouselItem;
		x: number;
		y: number;
		activeTool: string;
		store: PdfPresetStore;
		registryObjects: PdfRegistryObject[];
		onclose: () => void;
		onedit: (item: PdfCarouselItem) => void;
		oncreatecomponent: () => void;
		onadd: (key: string) => void;
	}

	let { item, x, y, activeTool, store, registryObjects, onclose, onedit, oncreatecomponent, onadd }: Props = $props();

	let menuEl = $state<HTMLDivElement | null>(null);
	let addSubOpen = $state(false);
	let confirmDelete = $state(false);

	const isLocked = $derived(item.meta.locked);
	// 🔍 SEARCH: "pdf context menu reset to default" - show reset row only when built-in/default entries are missing
	const canResetToDefault = $derived(store.hasDeletedBaseItems(activeTool));

	// 🔍 SEARCH: "pdf-preset-context-menu position" - clamp to viewport
	const menuX = $derived(Math.min(x, window.innerWidth  - 170));
	const menuY = $derived(Math.min(y, window.innerHeight - 260));
	// 🕐 CHANGED: 2026-06-12 00:00 — flip Add preset submenu when near right edge
	// 🔍 SEARCH: "pdf preset context submenu flip" - open submenu left if right side would overflow
	// CRITICAL for next agent: submenu must stay fully visible; prefer right side unless viewport overflow forces left.
	const addSubOpenLeft = $derived((menuX + 160 + 150) > (window.innerWidth - 8));

	function closeAll(): void { onclose(); }

	function onClickOutside(e: MouseEvent): void {
		if (menuEl && !menuEl.contains(e.target as Node)) closeAll();
	}

	function onEscape(e: KeyboardEvent): void {
		if (e.key === 'Escape') { e.stopPropagation(); closeAll(); }
	}

	onMount(() => {
		/* LLOG-T:CTX:start */
		llog('CM', 'MNT', item.id, 'T:CTX context-menu mounted x=' + x + ' y=' + y + ' tool=' + activeTool);
		/* LLOG-T:CTX:end */
		// 🔍 SEARCH: "pdf-preset-context-menu teleport" - move to body to escape backdrop-filter containing block
		// backdrop-blur-sm on parent popup creates a new containing block; fixed children position relative to it.
		if (menuEl) document.body.appendChild(menuEl);
		requestAnimationFrame(() => menuEl?.focus());
		document.addEventListener('mousedown', onClickOutside, true);
		document.addEventListener('keydown', onEscape, true);
	});

	onDestroy(() => {
		menuEl?.remove(); // clean up from body
		document.removeEventListener('mousedown', onClickOutside, true);
		document.removeEventListener('keydown', onEscape, true);
	});

	function doAdd(key: string): void { onadd(key); closeAll(); }
	function doEdit(): void { onedit(item); closeAll(); }
	function doDuplicate(): void { store.duplicateItem(item.id); closeAll(); }
	function doFavorite(): void { store.toggleFavorite(item.id); closeAll(); }
	function doDelete(): void {
		if (!confirmDelete) { confirmDelete = true; return; }
		store.deleteItem(item.id);
		closeAll();
	}
	// 🔍 SEARCH: "pdf context menu doResetToDefault" - restore deleted base/default presets for active tool
	// CRITICAL for next agent: keep this conditional via canResetToDefault to avoid showing non-actionable menu row.
	function doResetToDefault(): void {
		store.resetToolDeletedBaseItems(activeTool);
		closeAll();
	}
	function doCreateComponent(): void { oncreatecomponent(); closeAll(); }
</script>

<!-- 🔍 SEARCH: "pdf-preset-context-menu template" - floating context menu -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={menuEl}
	class="fixed z-[9000] bg-base-100 border border-base-300 rounded-[6px] shadow-xl py-1 min-w-[160px] text-[12px] outline-none"
	style="left:{menuX}px; top:{menuY}px;"
	tabindex="-1"
	role="menu"
	aria-label="Preset options"
>
	<!-- Add -->
	<div class="relative">
		<button
			type="button"
			class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2"
			onclick={() => { addSubOpen = !addSubOpen; }}
			role="menuitem"
		>
			<svg class="w-3.5 h-3.5 shrink-0 opacity-60" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="8" y1="2" x2="8" y2="14"/><line x1="2" y1="8" x2="14" y2="8"/></svg>
			<span class="flex-1">Add preset…</span>
			<svg class="w-3 h-3 opacity-50" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 2L8 6L4 10"/></svg>
		</button>
		{#if addSubOpen}
			<div class="absolute top-0 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 min-w-[140px] z-[9001] {addSubOpenLeft ? 'right-full mr-1' : 'left-full ml-1'}">
				{#each registryObjects as obj (obj.id)}
					<button type="button" class="w-full text-left px-3 py-1.5 hover:bg-base-200 transition-colors" onclick={() => doAdd(obj.key)} role="menuitem">{obj.label}</button>
				{/each}
			</div>
		{/if}
	</div>

	<hr class="my-1 border-base-300/60"/>

	<!-- Edit -->
	<button type="button" class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" onclick={doEdit} role="menuitem">
		<svg class="w-3.5 h-3.5 shrink-0 opacity-60" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2l3 3-8 8H3v-3z"/></svg>
		<span>Edit…</span>
	</button>

	<!-- Duplicate -->
	<button type="button" class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" onclick={doDuplicate} role="menuitem">
		<svg class="w-3.5 h-3.5 shrink-0 opacity-60" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="8" height="9" rx="1"/><path d="M3 11V2h9"/></svg>
		<span>Duplicate</span>
	</button>

	<!-- Favorite -->
	<button type="button" class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" onclick={doFavorite} role="menuitem">
		<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill={item.isFavorite ? '#F59E0B' : 'none'} stroke={item.isFavorite ? '#F59E0B' : 'currentColor'} stroke-width="1.5" aria-hidden="true">
			<path d="M8 1.5l1.854 3.757 4.146.602-3 2.924.708 4.128L8 10.75l-3.708 2.161.708-4.128-3-2.924 4.146-.602z" stroke-linejoin="round"/>
		</svg>
		{item.isFavorite ? 'Remove favorite' : 'Add to favorites'}
	</button>

	<hr class="my-1 border-base-300/60"/>

	<!-- Create component -->
	<button type="button" class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" onclick={doCreateComponent} role="menuitem">
		<svg class="w-3.5 h-3.5 shrink-0 opacity-60" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="5" width="6" height="6" rx="1"/><rect x="9" y="5" width="6" height="6" rx="1"/><line x1="4" y1="2" x2="12" y2="2"/><line x1="4" y1="2" x2="4" y2="5"/><line x1="12" y1="2" x2="12" y2="5"/></svg>
		<span>Create component…</span>
	</button>

	{#if canResetToDefault}
		<hr class="my-1 border-base-300/60"/>

		<!-- Reset to Default -->
		<button type="button" class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" onclick={doResetToDefault} role="menuitem">
			<svg class="w-3.5 h-3.5 shrink-0 opacity-60" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9"/><path d="M2.5 3.5v2.7h2.7"/></svg>
			<span>Reset to Default</span>
		</button>
	{/if}

	<hr class="my-1 border-base-300/60"/>

	<!-- Delete -->
	<button
		type="button"
		class="w-full text-left px-3 py-1.5 transition-colors flex items-center gap-2
			{isLocked
				? 'opacity-30 cursor-not-allowed text-base-content/50'
				: confirmDelete
					? 'bg-error/10 text-error font-medium hover:bg-error/20'
					: 'hover:bg-error/10 hover:text-error'}"
		onclick={doDelete}
		disabled={isLocked}
		title={isLocked ? 'Built-in preset cannot be deleted' : confirmDelete ? 'Click again to confirm delete' : 'Delete'}
		role="menuitem"
	>
		<!-- 🔍 SEARCH: "pdf-preset-context-menu delete icon" - trash icon for delete row -->
		<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M2.5 4h11"/>
			<path d="M6 2.5h4"/>
			<path d="M4 4l.7 8.1c.05.55.5.9 1.05.9h4.5c.55 0 1-.35 1.05-.9L12 4"/>
			<path d="M6.5 6.5v4"/>
			<path d="M9.5 6.5v4"/>
		</svg>
		<span>{confirmDelete ? 'Confirm delete?' : 'Delete'}</span>
	</button>
</div>
