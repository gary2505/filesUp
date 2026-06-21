<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-dock-zone.svelte
USED BY: pdf-v2-toolbar.svelte, pdf-v2-statusbar.svelte
PURPOSE: Generic drop target. Accepts widgetSlots array — supports pager, zoom, or both in one zone.
CRITICAL: always renders — width controlled by CSS so Svelte {#if} doesn't remount.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { llog } from '$lib/system/logging/llog';

	type DockBar = 'toolbar' | 'statusbar';
	type DockPos = 'left' | 'center' | 'right';

	// 🔍 SEARCH: "pdf-v2 dock zone widget slot" - one entry per dockable widget (pager, zoom, ...)
	interface WidgetSlot {
		activeDock: { bar: DockBar; pos: DockPos };
		isDragging: boolean;
		isFloating?: boolean; // when true, widget is in floating overlay — hide from dock zone
		widget: Snippet;
	}

	interface Props {
		bar: DockBar;
		pos: DockPos;
		widgetSlots: WidgetSlot[];
		class?: string;
	}

	let { bar, pos, widgetSlots, class: cls = '' }: Props = $props();

	// 🔍 SEARCH: "pdf-v2 dock zone active" - slots whose widget is currently docked here (not floating)
	let activeSlots = $derived(widgetSlots.filter(s => !s.isFloating && s.activeDock.bar === bar && s.activeDock.pos === pos));
	let hasActive = $derived(activeSlots.length > 0);
	let hasDragging = $derived(widgetSlots.some(s => s.isDragging));
	let hovering = $state(false);

	// 🔍 SEARCH: "pdf-v2 dock zone hasDragging trace" - confirms prop reactivity reaches zones
	$effect(() => {
		if (hasDragging) llog('V2DZ','DR',`${bar}:${pos}`,`hasDragging=true slots=${widgetSlots.length}`);
		else llog('V2DZ','DR',`${bar}:${pos}`,'hasDragging=false');
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	data-dock-bar={bar}
	data-dock-pos={pos}
	onmouseenter={() => { if (hasDragging) { hovering = true; llog('V2DZ','ME',`${bar}:${pos}`,'enter'); } }}
	onmouseleave={() => (hovering = false)}
	class="flex items-center justify-center gap-0.5 rounded-sm transition-all duration-100
		{hasActive
			? 'px-0.5'
			: hasDragging
				? 'min-w-12 px-1 border border-dashed'
				: 'w-0 overflow-hidden p-0'}
		{hovering && hasDragging
			? 'border-primary bg-primary/15'
			: hasDragging && !hasActive
				? 'border-base-content/30'
				: ''}
		{cls}"
>
	{#if hasActive}
		<!-- 🔍 SEARCH: "pdf-v2 dock zone render" - renders active widgets; shows placeholder when being dragged out -->
		{#each activeSlots as slot (slot)}
			{#if slot.isDragging}
				<!-- widget is in the ghost — show empty slot hint -->
				<span class="text-[9px] opacity-20 select-none italic px-1">···</span>
			{:else}
				{@render slot.widget()}
			{/if}
		{/each}
	{:else if hasDragging}
		<span class="text-[9px] opacity-40 select-none">drop</span>
	{/if}
</div>
