<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-preset-tile.svelte
PURPOSE: Single preset/component tile in the carousel row.
CRITICAL:
  1) Active tile = blue border (border-primary/60 bg-primary/12).
  2) Star top-right: gold filled = isFavorite, outline = not.
  3) Component badge 'C' bottom-left when kind === 'component'.
  4) Click → onactivate. Right-click → oncontextmenu with pointer event.
====================================================================
-->
<script lang="ts">
	import PdfShapeSvgRenderer from './pdf-shape-svg-renderer.svelte';
	import { llog } from '$lib/system/logging/llog';
	import type { PdfCarouselItem } from '../presets/pdf-preset-types';

	interface Props {
		item: PdfCarouselItem;
		isActive: boolean;
		editModeActive?: boolean;
		/** when set and isActive, render thumbnail from this item instead of item (live preview) */
		previewItem?: PdfCarouselItem | null;
		onactivate: (id: string) => void;
		oncontextmenu: (item: PdfCarouselItem, e: MouseEvent) => void;
		ontogglefavorite: (id: string) => void;
	}

	let { item, isActive, editModeActive = false, previewItem = null, onactivate, oncontextmenu, ontogglefavorite }: Props = $props();
</script>

<!-- 🔍 SEARCH: "pdf-preset-tile" - individual preset button in carousel row -->
<!-- 🕐 CHANGED: 2026-06-11 — reduced to 36×32 to fit 212px popup -->
<button
	type="button"
	class="relative w-[36px] h-[32px] rounded-[4px] border flex items-center justify-center p-0 shrink-0 transition-all duration-100 overflow-visible
		{isActive && editModeActive
			? 'border-primary bg-primary/12 shadow-inner preset-edit-pulse'
			: isActive
				? 'border-primary/60 bg-primary/12 shadow-inner'
				: 'border-base-300/70 bg-base-100 hover:border-primary/30 hover:bg-primary/5'}"
	onclick={() => onactivate(item.id)}
	oncontextmenu={(e) => {
			e.preventDefault();
			/* LLOG-T:CTX:start */
			llog('PT', 'RCL', item.id, 'T:CTX tile right-click fired x=' + e.clientX + ' y=' + e.clientY);
			/* LLOG-T:CTX:end */
			oncontextmenu(item, e);
		}}
	aria-pressed={isActive}
	aria-label={item.name}
	title={item.name}
>
	<!-- SVG thumbnail — uses previewItem when available so tile updates live on controller changes -->
	<PdfShapeSvgRenderer item={isActive && previewItem ? previewItem : item} width={36} height={32} />

	<!-- Favorite star top-right — span used (not button) to avoid nested interactive elements -->
	<!-- 🔍 SEARCH: "pdf-preset-tile favorite star" -->
	<span
		role="button"
		tabindex="0"
		class="absolute -top-1 -right-1 w-4 h-4 flex items-center justify-center rounded-full z-10 transition-opacity cursor-pointer
			{item.isFavorite ? 'opacity-100' : 'opacity-0 group-hover:opacity-60 hover:!opacity-100'}"
		onclick={(e) => { e.stopPropagation(); ontogglefavorite(item.id); }}
		onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); ontogglefavorite(item.id); } }}
		aria-label={item.isFavorite ? 'Remove favorite' : 'Add favorite'}
		title={item.isFavorite ? 'Remove favorite' : 'Add favorite'}
	>
		<svg class="w-3 h-3" viewBox="0 0 16 16" fill={item.isFavorite ? '#F59E0B' : 'none'} stroke={item.isFavorite ? '#F59E0B' : '#9CA3AF'} stroke-width="1.5" aria-hidden="true">
			<path d="M8 1.5l1.854 3.757 4.146.602-3 2.924.708 4.128L8 10.75l-3.708 2.161.708-4.128-3-2.924 4.146-.602z" stroke-linejoin="round"/>
		</svg>
	</span>

	<!-- Component 'C' badge bottom-left -->
	{#if item.kind === 'component'}
		<span class="absolute bottom-0 left-0 text-[8px] font-bold text-primary/70 bg-primary/10 px-[2px] rounded-br-[3px] leading-tight pointer-events-none" aria-hidden="true">C</span>
	{/if}
</button>

<style>
	/* 🕐 CHANGED: 2026-06-12 00:00 — animated border for active tile in edit mode */
	/* 🔍 SEARCH: "preset-edit-pulse" - slow border fade animation when parent popup is in edit mode */
	:global(.preset-edit-pulse) {
		animation: presetEditPulse 2s ease-in-out infinite;
	}
	@keyframes presetEditPulse {
		0%, 100% { border-color: oklch(var(--p) / 0.45); box-shadow: none; }
		50%       { border-color: oklch(var(--p)); box-shadow: 0 0 0 2px oklch(var(--p) / 0.25); }
	}
</style>
