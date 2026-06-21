<!--
FILE: src/lib/P3/Preview/drawing/toolbar/toolbar-colors.svelte
USED BY: drawing-toolbar-v2.svelte
PURPOSE: FG/BG color boxes with Photoshop-style overlapping swatches and swap button.
TRIGGER: Always visible in the toolbar properties area.
EVENT FLOW: color input → controller.setStrokeColor/setFillColor, swap button → controller.swapColors().
FUNCTIONS: color inputs, swap button
CRITICAL:
- FG swatch overlaps BG swatch at offset (Photoshop layout).
- Swap button triggers swapColors() and the X hotkey also routes here.
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from '../drawing-controller.svelte';
	import ColorMiniPalette from '../color-mini-palette.svelte';
	import { llog } from '$lib/system/logging/llog';

	interface Props {
		controller: DrawingController;
	}

	let { controller }: Props = $props();

	const commonColors = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899'];

	let fgPaletteOpen = $state(false);
	let fgAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let bgAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let paletteTarget = $state<'fg' | 'bg'>('fg');
	let fgBtnEl: HTMLButtonElement | null = $state(null);
	let bgBtnEl: HTMLButtonElement | null = $state(null);

	function openFgPalette() {
		if (!fgBtnEl) return;
		if (fgPaletteOpen && paletteTarget === 'fg') { fgPaletteOpen = false; return; }
		const rect = fgBtnEl.getBoundingClientRect();
		paletteTarget = 'fg';
		fgAnchorRect = { left: rect.left, bottom: rect.bottom + 4 };
		fgPaletteOpen = true;
		
	}

	function openBgPalette() {
		if (!bgBtnEl) return;
		if (fgPaletteOpen && paletteTarget === 'bg') { fgPaletteOpen = false; return; }
		const rect = bgBtnEl.getBoundingClientRect();
		paletteTarget = 'bg';
		bgAnchorRect = { left: rect.left, bottom: rect.bottom + 4 };
		fgPaletteOpen = true;
		
	}
</script>

<div class="flex flex-col gap-1.5">
	<!-- FG/BG overlapping color boxes -->
	<div class="flex items-center gap-1.5">
		<div class="relative w-12 h-12 shrink-0">
			<!-- Reset to defaults: toggles black/white ↔ white/black, bottom-left corner -->
			<button
				class="absolute bottom-0 left-0 w-3 h-3 p-0 z-[33] cursor-pointer"
				onclick={() => controller.toggleDefaultColors()}
				title="Toggle default colors (Alt+D)"
				aria-label="Toggle default colors"
			>
				{#if controller.strokeColor === '#ffffff' && controller.fillColor === '#000000'}
					<!-- currently white-on-top → show target: black-on-top -->
					<svg viewBox="0 0 12 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
						<rect x="4" y="4" width="8" height="8" fill="white" stroke="#888" stroke-width="1"/>
						<rect x="0" y="0" width="8" height="8" fill="black" stroke="#888" stroke-width="1"/>
					</svg>
				{:else}
					<!-- currently black-on-top (or other) → show target: white-on-top -->
					<svg viewBox="0 0 12 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
						<rect x="4" y="4" width="8" height="8" fill="black" stroke="#888" stroke-width="1"/>
						<rect x="0" y="0" width="8" height="8" fill="white" stroke="#888" stroke-width="1"/>
					</svg>
				{/if}
			</button>
			<!-- Swap FG/BG: curved arrow, top-right corner -->
			<button
				class="absolute top-0 right-0 w-3 h-3 p-0 z-[33] cursor-pointer opacity-70 hover:opacity-100"
				onclick={() => controller.swapColors()}
				title="Swap FG/BG (X)"
				aria-label="Swap colors"
			>
				<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="transform: rotate(180deg)">
					<path d="M13 3.5 A6 6 0 1 0 14 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>
					<polyline points="11,1 13,3.5 10.5,6" fill="currentColor" stroke="none"/>
				</svg>
			</button>
			<!-- BG swatch (behind, offset bottom-right) -->
			<span class="absolute bottom-0 right-0 z-[31]">
				<button
					bind:this={bgBtnEl}
					class={`w-8 h-8 rounded border border-base-300 p-0 cursor-pointer block ${controller.fillColor.length >= 9 && controller.fillColor.endsWith('00') ? 'fill-swatch-transparent' : ''}`}
					style={controller.fillColor.length >= 9 && controller.fillColor.endsWith('00') ? '' : `background-color:${controller.fillColor};`}
					title="Fill color"
					aria-label="Fill color"
					onclick={openBgPalette}
				></button>
			</span>
			<!-- FG swatch (in front, offset top-left) -->
			<span class="absolute top-0 left-0 z-[32]">
				<button
					bind:this={fgBtnEl}
					class="w-8 h-8 rounded border-2 border-base-content/30 p-0 cursor-pointer block"
					style={`background:${controller.strokeColor};`}
					title="Foreground color"
					aria-label="Stroke color"
					onclick={openFgPalette}
				></button>
			</span>
		</div>
	</div>

	<!-- Quick color palette row -->
	<div class="grid grid-cols-3 gap-0.5 relative z-[34]">
		{#each commonColors as c}
			<button
				class="w-4 h-4 rounded-full border border-base-300/50 cursor-pointer hover:scale-110 transition-transform"
				style={`background:${c};`}
				onclick={() => controller.setStrokeColor(c)}
				title={c}
				aria-label={`Set stroke color ${c}`}
			></button>
		{/each}
	</div>

	{#if controller.activeTool === 'fill-bucket' && controller.recentFillColors.length > 0}
		<div class="flex items-center gap-0.5 pt-0.5 border-t border-base-300/40">
			<span class="text-[10px] opacity-60 mr-1">Recent</span>
			{#each controller.recentFillColors.slice(0, 6) as c}
				<button
					class="w-3.5 h-3.5 rounded-full border border-base-300/60 cursor-pointer hover:scale-110 transition-transform"
					style={`background:${c};`}
					onclick={() => controller.setStrokeColor(c)}
					title={`Use recent fill ${c}`}
					aria-label={`Use recent fill color ${c}`}
				></button>
			{/each}
		</div>
	{/if}

	<!-- 🔍 SEARCH: "gradient properties under color circles" - gradient mode controls live under quick color palette -->
	<!-- Intent: Place Fill-Bucket gradient settings right below the 6-color control row. -->
	{#if controller.activeTool === 'fill-bucket' && controller.fillMode === 'gradient'}
		<div class="flex flex-col gap-1 border-t border-base-300/50 pt-1">
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0 text-left">Type</span>
				<select
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 flex-1 min-w-0 cursor-pointer"
					value={controller.gradientType}
					onchange={(e) => controller.setGradientType((e.target as HTMLSelectElement).value as 'linear' | 'radial')}
				>
					<option value="linear">Linear</option>
					<option value="radial">Radial</option>
				</select>
			</div>
			<div class="flex items-center justify-start gap-1">
				<label class="flex items-center justify-start gap-1.5 cursor-pointer w-full text-left">
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={controller.gradientReverse}
						onchange={(e) => controller.setGradientReverse((e.target as HTMLInputElement).checked)}
					/>
					<span class="text-[10px] text-left">Reverse</span>
				</label>
			</div>
		</div>
	{/if}
</div>

<ColorMiniPalette
	title={paletteTarget === 'fg' ? 'Foreground color' : 'Background color'}
	currentColor={paletteTarget === 'fg' ? controller.strokeColor : controller.fillColor}
	onchange={(c) => paletteTarget === 'fg' ? controller.setStrokeColor(c) : controller.setFillColor(c)}
	allowTransparent={paletteTarget === 'bg'}
	bind:open={fgPaletteOpen}
	anchorRect={paletteTarget === 'fg' ? fgAnchorRect : bgAnchorRect}
	onclose={() => { fgPaletteOpen = false; }}
/>

<style>
	.fill-swatch-transparent {
		background-color: #ffffff;
		background-image:
			linear-gradient(45deg, #d1d5db 25%, transparent 25%),
			linear-gradient(-45deg, #d1d5db 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #d1d5db 75%),
			linear-gradient(-45deg, transparent 75%, #d1d5db 75%);
		background-size: 8px 8px;
		background-position: 0 0, 0 4px, 4px -4px, -4px 0;
	}
</style>

