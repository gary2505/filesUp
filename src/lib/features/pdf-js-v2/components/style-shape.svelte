<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/style-shape.svelte
PURPOSE: Shape section adapter for shared PDF style popup orchestration.
CRITICAL:
  1) This is a pure pass-through to preserve existing shape popup behavior.
  2) Controller remains source of truth for all style state.
  3) No additional logic here — refactor-only wrapper.
====================================================================
-->
<script lang="ts">
	import PdfV2ShapeStylePopup from './pdf-v2-shape-style-popup.svelte';
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';

	type PolygonMode = 'regular' | 'free';

	interface Props {
		controller: PdfAnnotationController;
		polygonSides?: number;
		polygonMode?: PolygonMode;
		anchorRect?: DOMRect | null;
		onclose: () => void;
	}

	let {
		controller,
		polygonSides = $bindable(6),
		polygonMode = $bindable<PolygonMode>('regular'),
		anchorRect = null,
		onclose,
	}: Props = $props();
</script>

<PdfV2ShapeStylePopup
	{controller}
	bind:polygonSides
	bind:polygonMode
	{anchorRect}
	{onclose}
/>
