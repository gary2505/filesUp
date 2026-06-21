<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-preset-row.svelte
PURPOSE: Preset carousel row with left/right arrows and navigation dots.
CRITICAL:
  1) Arrows + dots shown ONLY when totalPages > 1.
  2) Keyboard ArrowLeft/ArrowRight on focused wrapper.
  3) Context menu rendered in portal to avoid z-index clipping.
  4) Loading skeleton: 5 grey placeholder tiles.
  5) Empty state with + button when no presets.
  6) onDestroy: remove portal node.
====================================================================
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { llog } from '$lib/system/logging/llog';
	import PdfPresetTile from './pdf-preset-tile.svelte';
	import PdfPresetContextMenu from './pdf-preset-context-menu.svelte';
	import PdfPresetEditorDialog from './pdf-preset-editor-dialog.svelte';
	import PdfComponentEditorDialog from './pdf-component-editor-dialog.svelte';
	import type { PdfPresetStore } from '../presets/pdf-preset-store.svelte';
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
	import type { PdfCarouselItem, PdfPreset, PdfComponent } from '../presets/pdf-preset-types';
	import { getRegistryByTool } from '../presets/pdf-shape-registry';
	import { CAROUSEL_PAGE_SIZE } from '../presets/pdf-preset-store.svelte';

	interface Props {
		store: PdfPresetStore;
		controller: PdfAnnotationController;
		activeTool: string;
		oneditrequest?: (item: PdfCarouselItem) => void;
		editModeActive?: boolean;
		/** when set, the active tile renders from this item instead of stored data (live preview) */
		previewItem?: PdfCarouselItem | null;
	}

	let { store, controller, activeTool, oneditrequest, editModeActive = false, previewItem = null }: Props = $props();

	// ── Derived per-tool state ────────────────────────────────────────────────
	const pageItems    = $derived(store.getPageItems(activeTool));
	const totalPages   = $derived(store.getTotalPages(activeTool));
	const currentPage  = $derived(store.getCarouselPage(activeTool));
	const activeId     = $derived(store.getActivePresetId(activeTool));
	const allItems     = $derived(store.getToolItems(activeTool));
	const showNav      = $derived(totalPages > 1);
	const registryObjs = $derived(getRegistryByTool(activeTool));

	// ── Context menu state ───────────────────────────────────────────────────
	let ctxItem     = $state<PdfCarouselItem | null>(null);
	let ctxX        = $state(0);
	let ctxY        = $state(0);
	let ctxOpen     = $state(false);

	// ── Editor dialog state ──────────────────────────────────────────────────
	let editPreset  = $state<PdfPreset | null>(null);
	let editComp    = $state<PdfComponent | null>(null);
	let addDropOpen = $state(false);

	// ── Portal for context menu ───────────────────────────────────────────────
	let portalEl: HTMLDivElement | null = null;
	function getPortal(): HTMLDivElement {
		if (!portalEl) {
			portalEl = document.createElement('div');
			portalEl.style.cssText = 'position:fixed;top:0;left:0;z-index:9999;pointer-events:none;';
			document.body.appendChild(portalEl);
		}
		return portalEl;
	}

	onDestroy(() => { portalEl?.remove(); portalEl = null; });

	// ── Activate preset ──────────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf-preset-row activate" - set active + apply to controller
	function activateItem(id: string): void {
		store.setActivePreset(id, activeTool);
		const item = allItems.find(i => i.id === id);
		if (!item) return;
		if (item.kind === 'preset') controller.applyPreset(item as PdfPreset);
		else controller.applyComponentPreset(item as PdfComponent);
	}

	// ── Context menu ─────────────────────────────────────────────────────────
	function openCtx(item: PdfCarouselItem, e: MouseEvent): void {
		/* LLOG-T:CTX:start */
		llog('PR', 'CTX', item.id, 'T:CTX openCtx called x=' + e.clientX + ' y=' + e.clientY + ' ctxOpen-before=' + ctxOpen);
		/* LLOG-T:CTX:end */
		ctxItem = item;
		ctxX = e.clientX;
		// 🕐 CHANGED: 2026-06-12 00:00 — anchor context menu below preset tile row
		// 🔍 SEARCH: "pdf-preset-row contextmenu below tile" - keep menu below preset icon level
		// CRITICAL for next agent: Y anchor must stay tied to clicked tile bottom so menu never overlays the preset icons.
		const sourceEl = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
		const anchorBottomY = sourceEl ? Math.round(sourceEl.getBoundingClientRect().bottom + 6) : (e.clientY + 6);
		ctxY = Math.max(e.clientY, anchorBottomY);
		ctxOpen = true;
		/* LLOG-T:CTX:start */
		llog('PR', 'CTX', item.id, 'T:CTX ctxOpen set=true ctxItem=' + ctxItem?.id);
		/* LLOG-T:CTX:end */
	}

	function closeCtx(): void { ctxOpen = false; ctxItem = null; }

	// ── Add preset from registry ─────────────────────────────────────────────
	function onAddFromRegistry(key: string): void {
		addDropOpen = false;
		closeCtx();
		const preset = store.addPreset(key, activeTool);
		if (preset) controller.applyPreset(preset);
	}

	// ── Edit ─────────────────────────────────────────────────────────────────
	function onEditItem(item: PdfCarouselItem): void {
		closeCtx();
		// 🕐 CHANGED: 2026-06-12 00:00 — route edit to parent popup when oneditrequest is provided
		// 🔍 SEARCH: "pdf-preset-row oneditrequest" - skip internal dialog when parent handles edit mode
		// CRITICAL for next agent: when oneditrequest is set, do NOT set editPreset/editComp — parent owns edit mode.
		if (oneditrequest) { oneditrequest(item); return; }
		if (item.kind === 'preset')     editPreset = item as PdfPreset;
		else if (item.kind === 'component') editComp = item as PdfComponent;
	}

	function onSavePreset(updated: PdfPreset): void {
		store.updatePreset(updated.id, updated);
		// 🕐 CHANGED: 2026-06-12 00:00 — re-apply active preset after edit-save
		// 🔍 SEARCH: "pdf preset row save reapply active" - keep controller draw defaults in sync with edited active preset
		// CRITICAL for next agent: editing an active preset must refresh controller style state immediately (no tile re-click required).
		if (activeId === updated.id) controller.applyPreset(updated);
		editPreset = null;
	}

	function onSaveComponent(updated: PdfComponent): void {
		if (store.components.find(c => c.id === updated.id)) store.updateComponent(updated.id, updated);
		else store.addComponent(updated);
		editComp = null;
	}

	// ── Keyboard ─────────────────────────────────────────────────────────────
	function onKeydown(e: KeyboardEvent): void {
		if (e.key === 'ArrowLeft')  { e.preventDefault(); store.setCarouselPage(activeTool, currentPage - 1); }
		if (e.key === 'ArrowRight') { e.preventDefault(); store.setCarouselPage(activeTool, currentPage + 1); }
		if (e.key === 'Escape' && ctxOpen) { e.stopPropagation(); closeCtx(); }
	}
</script>

<!-- 🔍 SEARCH: "pdf-preset-row root" - carousel row with tiles, arrows, dots -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="pdf-preset-row group"
	tabindex="0"
	onkeydown={onKeydown}
	role="toolbar"
	aria-label="Shape presets"
>
	<!-- Tiles row -->
	<div class="flex items-center gap-1 px-2 pt-1 pb-0.5 min-h-[40px]">
		{#if store.isLoading}
			<!-- Loading skeleton -->
			{#each Array(CAROUSEL_PAGE_SIZE) as _, i (i)}
				<div class="w-[36px] h-[32px] rounded-[4px] bg-base-300/50 animate-pulse shrink-0"></div>
			{/each}
		{:else if pageItems.length === 0}
			<!-- Empty state -->
			<div class="flex-1 flex items-center justify-center gap-2 py-1">
				<span class="text-[11px] text-base-content/40">No presets</span>
				<button
					type="button"
					class="btn btn-xs btn-ghost text-primary/70 h-6 min-h-6 px-2 text-[11px]"
					onclick={() => { addDropOpen = true; }}
					aria-label="Add preset"
				>+ Add</button>
			</div>
		{:else}
			<!-- Arrow left -->
			{#if showNav}
				<button
					type="button"
					class="btn btn-ghost btn-xs p-0 w-5 h-5 min-h-5 rounded-[3px] flex items-center justify-center shrink-0 disabled:opacity-20"
					disabled={currentPage === 0}
					onclick={() => store.setCarouselPage(activeTool, currentPage - 1)}
					aria-label="Previous presets"
				>
					<svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 2L4 6L8 10"/></svg>
				</button>
			{/if}

			<!-- Tiles -->
			{#each pageItems as item (item.id)}
				<PdfPresetTile
					{item}
					isActive={item.id === activeId}
					{editModeActive}
					previewItem={item.id === activeId ? previewItem : null}
					onactivate={activateItem}
					oncontextmenu={openCtx}
					ontogglefavorite={(id) => store.toggleFavorite(id)}
				/>
			{/each}

			<!-- Arrow right -->
			{#if showNav}
				<button
					type="button"
					class="btn btn-ghost btn-xs p-0 w-5 h-5 min-h-5 rounded-[3px] flex items-center justify-center shrink-0 disabled:opacity-20"
					disabled={currentPage >= totalPages - 1}
					onclick={() => store.setCarouselPage(activeTool, currentPage + 1)}
					aria-label="Next presets"
				>
					<svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 2L8 6L4 10"/></svg>
				</button>
			{/if}
		{/if}
	</div>

	<!-- Dots -->
	{#if showNav && !store.isLoading}
		<div class="flex justify-center gap-[3px] pb-0.5">
			{#each Array(totalPages) as _, i (i)}
				<button
					type="button"
					class="w-[6px] h-[6px] rounded-full transition-colors {i === currentPage ? 'bg-primary/70' : 'bg-base-300'}"
					onclick={() => store.setCarouselPage(activeTool, i)}
					aria-label={`Page ${i + 1}`}
				></button>
			{/each}
		</div>
	{/if}

	<!-- Add registry dropdown (inline, not portal) -->
	{#if addDropOpen && registryObjs.length > 0}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="absolute z-[800] mt-1 left-3 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 min-w-[140px]"
			onkeydown={(e) => { if (e.key === 'Escape') addDropOpen = false; }}
		>
			{#each registryObjs as obj (obj.id)}
				<button
					type="button"
					class="w-full text-left px-3 py-1.5 text-[12px] hover:bg-base-200 transition-colors"
					onclick={() => onAddFromRegistry(obj.key)}
				>{obj.label}</button>
			{/each}
			<hr class="my-1 border-base-300/60"/>
			<button type="button" class="w-full text-left px-3 py-1.5 text-[12px] hover:bg-base-200 text-base-content/50" onclick={() => addDropOpen = false}>Cancel</button>
		</div>
	{/if}
</div>

<!-- Context menu (portal) -->
{#if ctxOpen && ctxItem}
	<PdfPresetContextMenu
		item={ctxItem}
		x={ctxX}
		y={ctxY}
		{activeTool}
		{store}
		registryObjects={registryObjs}
		onclose={closeCtx}
		onedit={onEditItem}
		oncreatecomponent={() => { closeCtx(); editComp = { id: '', kind: 'component', tool: activeTool, name: 'New Component', isFavorite: false, sortOrder: 0, children: [], boundingBox: { width: 120, height: 80 }, meta: { builtIn: false, locked: false } } as PdfComponent; }}
		onadd={onAddFromRegistry}
	/>
{/if}

<!-- Preset editor dialog -->
{#if editPreset}
	<PdfPresetEditorDialog
		preset={editPreset}
		onsave={onSavePreset}
		oncancel={() => { editPreset = null; }}
	/>
{/if}

<!-- Component editor dialog -->
{#if editComp !== null}
	<PdfComponentEditorDialog
		component={editComp}
		{activeTool}
		onsave={onSaveComponent}
		oncancel={() => { editComp = null; }}
	/>
{/if}
