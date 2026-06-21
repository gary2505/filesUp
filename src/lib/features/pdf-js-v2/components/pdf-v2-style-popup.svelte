<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-style-popup.svelte
PURPOSE: Shared orchestrator entry for PDF tool style popups.
CRITICAL:
	1) Router mounts shape/text/line/dash-line/arrow sections from one entry surface.
  2) Controller remains source of truth; this file only delegates props/events.
  3) Tools panel should mount this file instead of tool-specific popup files.
====================================================================
-->
<script lang="ts">
	import StyleShape from './style-shape.svelte';
	import StyleText from './style-text.svelte';
	import StyleLine from './style-line.svelte';
	import StyleArrow from './style-arrow.svelte';
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';

	type StyleMode = 'shape' | 'text' | 'line' | 'dash-line' | 'arrow';
	type PolygonMode = 'regular' | 'free';

	interface Props {
		controller: PdfAnnotationController;
		mode: StyleMode;
		polygonSides?: number;
		polygonMode?: PolygonMode;
		anchorRect?: DOMRect | null;
		isTextToolActive?: boolean;
		onclose: () => void;
	}

	let {
		controller,
		mode,
		polygonSides = $bindable(6),
		polygonMode = $bindable<PolygonMode>('regular'),
		anchorRect = null,
		isTextToolActive = false,
		onclose,
	}: Props = $props();
</script>

{#if mode === 'shape'}
	<StyleShape
		{controller}
		bind:polygonSides
		bind:polygonMode
		{anchorRect}
		{onclose}
	/>
{:else if mode === 'text'}
	<StyleText
		{controller}
		{anchorRect}
		{isTextToolActive}
		{onclose}
	/>
{:else if mode === 'line' || mode === 'dash-line'}
	<StyleLine
		{controller}
		{mode}
		{anchorRect}
		{onclose}
	/>
{:else if mode === 'arrow'}
	<StyleArrow
		{controller}
		{anchorRect}
		{onclose}
	/>
{/if}
