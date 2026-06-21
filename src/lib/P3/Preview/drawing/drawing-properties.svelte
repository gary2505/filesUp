<!--
FILE: src/lib/P3/Preview/drawing/drawing-properties.svelte
USED BY: P3-preview.svelte
PURPOSE: Compact contextual property strip for draw mode (color/width/opacity + tool-specific options).
TRIGGER: Rendered while draw mode is active.
EVENT FLOW: property input → controller setters → next draft/item render.
FUNCTIONS: preset clicks and range/input bindings
CRITICAL:
- Always expose stroke color, width, opacity in draw mode.
- Keep interaction one-click and keyboard-friendly.
- Text/shape specific controls appear contextually.
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from './drawing-controller.svelte';

	interface Props {
		controller: DrawingController;
	}

	let { controller }: Props = $props();
	const widthPresets = [2, 4, 6, 8, 12, 16, 24, 32];
	const fontPresets = [12, 16, 20, 24, 32, 40];
	const commonColors = ['#00000000', '#000000', '#ffffff', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899'];
</script>

<div class="absolute top-3 right-3 z-40 card bg-base-100/95 shadow-lg border border-base-300 backdrop-blur-sm max-w-[30rem]">
	<div class="card-body p-2 gap-2">
		<!-- 🔍 SEARCH: "drawing properties always" - core stroke controls always visible in draw mode -->
		<!-- Intent: Keep high-frequency styling controls one click away. -->
		<div class="flex items-center gap-2 flex-wrap">
			<div class="join">
				<input
					type="color"
					class="join-item input input-sm w-10 p-1"
					value={controller.strokeColor}
					oninput={(e) => controller.setStrokeColor((e.target as HTMLInputElement).value)}
					title="Stroke color"
				/>
				<input
					type="color"
					class="join-item input input-sm w-10 p-1"
					value={controller.fillColor}
					oninput={(e) => controller.setFillColor((e.target as HTMLInputElement).value)}
					title="Fill color"
				/>
				<button class="join-item btn btn-sm btn-ghost" onclick={() => controller.swapColors()} title="Swap colors (X)">⇄</button>
			</div>

			<div class="join">
				{#each widthPresets as w}
					<button
						class={`join-item btn btn-sm ${controller.strokeWidth === w ? 'btn-primary' : 'btn-ghost'}`}
						onclick={() => controller.setWidth(w)}
						title={`${(controller.activeTool === 'brush' || controller.activeTool === 'eraser') ? 'Size' : 'Width'} ${w}px`}
					>{w}</button>
				{/each}
			</div>
		</div>

		<div class="flex items-center gap-2 flex-wrap">
			<span class="text-xs opacity-70">{(controller.activeTool === 'brush' || controller.activeTool === 'eraser') ? 'Size' : 'Width'}</span>
			<input type="range" class="range range-xs w-28" min="1" max="64" value={controller.strokeWidth} oninput={(e) => controller.setWidth(Number((e.target as HTMLInputElement).value))} />
			<span class="text-xs opacity-70">Opacity</span>
			<input type="range" class="range range-xs w-28" min="0.05" max="1" step="0.05" value={controller.opacity} oninput={(e) => controller.setOpacity(Number((e.target as HTMLInputElement).value))} />
			<span class="badge badge-ghost">{Math.round(controller.opacity * 100)}%</span>
		</div>

		<div class="flex items-center gap-1 flex-wrap">
			{#each commonColors as c}
				<button
					class={`btn btn-xs ${controller.strokeColor === c ? 'btn-primary' : 'btn-ghost'}`}
					style={`background:${c}; color:${c === '#ffffff' ? '#111' : '#fff'}; border-color: rgba(0,0,0,.2);`}
					onclick={() => controller.setStrokeColor(c)}
					title={c}
				>•</button>
			{/each}
		</div>

		{#if controller.activeTool === 'rect' || controller.activeTool === 'ellipse'}
			<div class="flex items-center gap-2">
				<label class="label cursor-pointer gap-2 py-0">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillEnabled} onchange={(e) => controller.setFillEnabled((e.target as HTMLInputElement).checked)} />
					<span class="label-text text-xs">Fill</span>
				</label>
			</div>
		{/if}

		{#if controller.activeTool === 'arrow'}
			<div class="flex items-center gap-2">
				<label class="label cursor-pointer gap-2 py-0">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.arrowHead} onchange={(e) => (controller.arrowHead = (e.target as HTMLInputElement).checked)} />
					<span class="label-text text-xs">Arrowhead</span>
				</label>
			</div>
		{/if}

		{#if controller.activeTool === 'text'}
			<div class="flex items-center gap-2">
				<span class="text-xs opacity-70">Font</span>
				<div class="join">
					{#each fontPresets as fs}
						<button class={`join-item btn btn-sm ${controller.fontSize === fs ? 'btn-primary' : 'btn-ghost'}`} onclick={() => controller.setFontSize(fs)}>{fs}</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>
</div>
