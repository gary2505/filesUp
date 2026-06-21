<!--
FILE: src/lib/P3/Preview/drawing/flat-depth-style-control.svelte
USED BY: src/lib/P3/Preview/drawing/style-popup.svelte
PURPOSE: Reusable style-popup row for editing selected flat-shape 3D depth.
TRIGGER: Rendered inside style popup when 3D mode + flat selection are active.
-->
<script lang="ts">
	import type { DrawingController } from './drawing-controller.svelte';

	interface Props {
		controller: DrawingController;
		templateEditMode?: boolean;
	}

	let { controller, templateEditMode = false }: Props = $props();
</script>

<!-- 🔍 SEARCH: "style popup 3d depth slider" | "flat shape depth properties" -->
<!-- CRITICAL for next agent:
1) This control edits persisted item.depth metadata used by canvas extrusion + pull/push handle.
2) Hidden during template edit mode to avoid mutating template defaults.
3) do-not-break rule: keep controller.selectedFlatDepth/setSelectedFlatDepth as single source of truth. -->
{#if !templateEditMode && controller.is3DViewing && controller.hasSelectedFlatDepthControl}
<div class="flex items-center gap-1 mt-1.5">
	<span class="text-[11px] opacity-80 w-10 shrink-0">Depth</span>
	<input
		type="range"
		class="flex-1 min-w-0 popup-slider"
		style={`--pct:${Math.max(0, Math.min(100, ((Math.max(0, controller.selectedFlatDepth ?? 0)) / Math.max(0.0005, controller.selectedFlatDepthMax)) * 100))}%`}
		min="0"
		max={Math.max(0.0005, controller.selectedFlatDepthMax)}
		step="0.0005"
		value={controller.selectedFlatDepth ?? 0}
		oninput={(e) => controller.setSelectedFlatDepth(Number((e.target as HTMLInputElement).value))}
	/>
	<input
		type="number"
		class="input input-xs w-12 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
		min="0"
		max={Math.max(0.0005, controller.selectedFlatDepthMax)}
		step="0.001"
		value={controller.selectedFlatDepth ?? 0}
		oninput={(e) => controller.setSelectedFlatDepth(Number((e.target as HTMLInputElement).value))}
	/>
</div>
{/if}
