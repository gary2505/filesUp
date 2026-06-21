<!--
FILE: src/lib/P3/Preview/drawing/toolbar/toolbar-properties.svelte
USED BY: drawing-toolbar-v2.svelte
PURPOSE: Context-sensitive inline property controls (size, opacity, fill, arrowhead, font).
TRIGGER: Shown below active tab in toolbar when active tool has supported properties.
EVENT FLOW: slider/checkbox input → controller setters → next item render.
FUNCTIONS: size presets + slider, opacity slider, fill toggle, arrowhead toggle, font presets
CRITICAL:
- Adapts to active tool via tool registry supportedProperties.
- Keep controls compact to fit in the toolbar panel width.
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from '../drawing-controller.svelte';
	import { getToolById, type ToolPropertyKey } from '../tools/tool-registry';

	interface Props {
		controller: DrawingController;
	}

	let { controller }: Props = $props();

	const fontPresets = [12, 16, 24, 32, 48];
	const gradientPresets = [
		{ id: 'fg-bg', label: 'FG→BG' },
		{ id: 'fg-transparent', label: 'FG→Tr' },
		{ id: 'black-white', label: 'B→W' },
		{ id: 'white-transparent', label: 'W→Tr' }
	] as const;

	let opacityInputEl = $state<HTMLInputElement | undefined>(undefined);
	let opacityError = $state(false);
	let activeProperties: ToolPropertyKey[] = $derived.by(() => {
		const toolId = controller.activeTool;
		const entry = getToolById(toolId);
		return entry?.properties ?? [];
	});

	function has(key: ToolPropertyKey): boolean {
		return activeProperties.includes(key);
	}
</script>

{#if activeProperties.length > 0}
	<div class="flex flex-col gap-1.5 pt-0.5 border-t border-base-300/50">
		<!-- Width: number input + Enter to apply and focus opacity -->
		{#if has('size')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0">{(controller.activeTool === 'brush' || controller.activeTool === 'eraser') ? 'Size' : 'Width'}</span>
				<input
					type="number"
				class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
					min="1"
					max="99"
					value={controller.strokeWidth}
					oninput={(e) => {
						const v = Number((e.target as HTMLInputElement).value);
						if (v >= 1) controller.setWidthManual(v);
					}}
					onkeydown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							opacityInputEl?.focus();
						}
					}}
					title={(controller.activeTool === 'brush' || controller.activeTool === 'eraser') ? 'Size (px). Press Enter to move to Opacity.' : 'Stroke width (px). Press Enter to move to Opacity.'}
				/>
			</div>
		{/if}

		{#if controller.is3DViewing && has('size') && controller.hasSelectedFlatDepthControl}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0">Depth</span>
				<input
					type="range"
					class="flex-1 min-w-0"
					min="0"
					max={Math.max(0.0005, controller.selectedFlatDepthMax)}
					step="0.0005"
					value={controller.selectedFlatDepth ?? 0}
					oninput={(e) => controller.setSelectedFlatDepth(Number((e.target as HTMLInputElement).value))}
					title="3D depth"
				/>
				<input
					type="number"
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center w-14 shrink-0"
					min="0"
					max={Math.max(0.0005, controller.selectedFlatDepthMax)}
					step="0.001"
					value={controller.selectedFlatDepth ?? 0}
					oninput={(e) => controller.setSelectedFlatDepth(Number((e.target as HTMLInputElement).value))}
					title="3D depth"
				/>
			</div>
		{/if}

		<!-- Hardness: brush/pen only (Shift+[ / Shift+] to adjust) -->
		{#if has('hardness')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0">Hard</span>
				<input
					type="number"
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
					min="5"
					max="100"
					value={Math.round(controller.brushHardness * 100)}
					oninput={(e) => {
						const v = Number((e.target as HTMLInputElement).value);
						if (v >= 5 && v <= 100) controller.setBrushHardness(v / 100);
					}}
					title="Brush hardness 5–100%. Shift+[ to decrease, Shift+] to increase."
				/>
				<span class="text-[10px] opacity-50">%</span>
			</div>
		{/if}

		<!-- Font size: number input (text tool) -->
		{#if has('fontSize')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0">Size</span>
				<input
					type="number"
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
					min="6"
					max="200"
					value={controller.fontSize}
					oninput={(e) => {
						const v = Number((e.target as HTMLInputElement).value);
						if (v >= 6) controller.setFontSize(v);
					}}
					title="Font size (px)"
				/>
			</div>
		{/if}

		<!-- Opacity: number input + warning -->
		{#if has('opacity')}
			<div class="flex flex-col gap-0.5">
				<div class="flex items-center gap-1">
					<span class="text-[10px] opacity-60 w-7 shrink-0">Opacity</span>
					<input
						bind:this={opacityInputEl}
						type="number"
						class={`bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0 ${opacityError ? 'ring-1 ring-error text-error' : ''}`}
						min="1"
						max="100"
						value={Math.round(controller.opacity * 100)}
						oninput={(e) => {
							const v = Number((e.target as HTMLInputElement).value);
							opacityError = v > 100;
							if (v >= 1 && v <= 100) controller.setOpacity(v / 100);
						}}
						title="Opacity 1–100%"
					/>
				</div>
				{#if opacityError}
					<span class="text-[10px] text-error pl-11">Maximum: 100%</span>
				{/if}
			</div>
		{/if}

		<!-- Gradient options moved under foreground color controls in toolbar-colors.svelte -->

		<!-- Fill Tolerance: Low / Medium / High dropdown (fill-bucket) -->
		{#if has('fillTolerance') && (controller.fillMode === 'bucket' || controller.fillMode === 'smart')}
			<div class="flex items-center gap-0.5">
				<div class="tooltip tooltip-right shrink-0" data-tip="Tolerance: controls how similar a color must be to the clicked color. Higher = fills a wider range of similar shades.">
					<span class="text-[10px] opacity-60 w-6 block cursor-help">Tol.</span>
				</div>
				<select
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 flex-1 min-w-0 cursor-pointer"
					value={controller.fillTolerance === 16 ? 'low' : controller.fillTolerance === 72 ? 'high' : 'medium'}
					onchange={(e) => {
						const v = (e.target as HTMLSelectElement).value;
						controller.setFillTolerance(v === 'low' ? 16 : v === 'high' ? 72 : 40);
					}}
				>
					<option value="low">Low</option>
					<option value="medium">Medium</option>
					<option value="high">High</option>
				</select>
			</div>
		{/if}

		<!-- Contiguous fill mode toggle (fill-bucket) -->
		{#if has('fillContiguous') && controller.fillMode === 'bucket'}
			<div class="flex items-center gap-1">
				<div class="tooltip tooltip-right shrink-0" data-tip="Contiguous: On = fill only connected items near the click. Off = fill all matching colors across the image.">
					<span class="text-[10px] opacity-60 w-7 block cursor-help">Cont.</span>
				</div>
				<label class="label cursor-pointer justify-start items-center py-0 gap-2">
					<input
						type="checkbox"
						class="toggle toggle-primary toggle-xs"
						checked={controller.fillContiguous}
						onchange={(e) => controller.setFillContiguous((e.target as HTMLInputElement).checked)}
					/>
				</label>
			</div>
		{/if}

		{#if controller.activeTool === 'fill-bucket' && (controller.fillMode === 'bucket' || controller.fillMode === 'smart')}
			<div class="grid grid-cols-2 gap-1">
				<label class="flex items-center gap-1 text-[10px] cursor-pointer" title="Use visible colors from all layers/items when detecting fill targets.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillAllLayers} onchange={(e) => controller.setFillAllLayers((e.target as HTMLInputElement).checked)} />
					<span>All Layers</span>
				</label>
				<label class="flex items-center gap-1 text-[10px] cursor-pointer" title="Allow fill spread through diagonal connections.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillDiagonalNeighbors} onchange={(e) => controller.setFillDiagonalNeighbors((e.target as HTMLInputElement).checked)} />
					<span>Diagonal</span>
				</label>
				<label class="flex items-center gap-1 text-[10px] cursor-pointer" title="Respect transparency when matching and applying fill.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillAlphaAware} onchange={(e) => controller.setFillAlphaAware((e.target as HTMLInputElement).checked)} />
					<span>Alpha-aware</span>
				</label>
				<label class="flex items-center gap-1 text-[10px] cursor-pointer" title="Show fill preview before commit. Click again to apply.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillPreviewEnabled} onchange={(e) => controller.setFillPreviewEnabled((e.target as HTMLInputElement).checked)} />
					<span>Preview</span>
				</label>
				<label class="col-span-2 flex items-center gap-1 text-[10px] cursor-pointer" title="Restrict fill to current selection when selection exists.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillSelectionOnly} onchange={(e) => controller.setFillSelectionOnly((e.target as HTMLInputElement).checked)} />
					<span>Selection only</span>
				</label>
				{#if controller.fillMode === 'smart'}
					<div class="col-span-2 border-t border-base-300/50 mt-0.5 pt-1 grid grid-cols-2 gap-1">
						<div class="flex items-center gap-1 col-span-1" title="Higher strength expands smart region matching around the clicked area.">
							<span class="text-[10px] opacity-60 w-7 shrink-0">Str</span>
							<input
								type="number"
								class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
								min="0"
								max="100"
								value={Math.round(controller.smartFillStrength * 100)}
								oninput={(e) => controller.setSmartFillStrength(Number((e.target as HTMLInputElement).value) / 100)}
							/>
						</div>
						<div class="flex items-center gap-1 col-span-1" title="Feather softens/expands candidate search region.">
							<span class="text-[10px] opacity-60 w-7 shrink-0">Fth</span>
							<input
								type="number"
								class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
								min="0"
								max="100"
								value={Math.round(controller.smartFillFeather * 100)}
								oninput={(e) => controller.setSmartFillFeather(Number((e.target as HTMLInputElement).value) / 100)}
							/>
						</div>
						<label class="col-span-2 flex items-center gap-1 text-[10px] cursor-pointer" title="Keep stronger boundaries while expanding smart fill regions.">
							<input type="checkbox" class="checkbox checkbox-xs" checked={controller.smartFillPreserveEdges} onchange={(e) => controller.setSmartFillPreserveEdges((e.target as HTMLInputElement).checked)} />
							<span>Preserve edges</span>
						</label>
					</div>
				{/if}
			</div>
		{/if}

		{#if controller.activeTool === 'fill-bucket' && controller.fillMode === 'gradient'}
			<div class="grid grid-cols-2 gap-1">
				<div class="flex items-center gap-1 col-span-1">
					<span class="text-[10px] opacity-60 w-7 shrink-0">Angle</span>
					<input
						type="number"
						class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
						value={Math.round(controller.activeGradientAngle)}
						oninput={(e) => controller.setActiveGradientAngle(Number((e.target as HTMLInputElement).value))}
					/>
				</div>
				<div class="flex items-center gap-1 col-span-1">
					<span class="text-[10px] opacity-60 w-7 shrink-0">Len</span>
					<input
						type="number"
						class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
						value={Math.round(controller.activeGradientLength || 0)}
						oninput={(e) => controller.setActiveGradientLength(Number((e.target as HTMLInputElement).value))}
					/>
				</div>
				<div class="flex items-center gap-1 col-span-1">
					<span class="text-[10px] opacity-60 w-7 shrink-0">Type</span>
					<select
						class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 flex-1 min-w-0 cursor-pointer"
						value={controller.gradientType}
						onchange={(e) => controller.setGradientType((e.target as HTMLSelectElement).value as any)}
					>
						<option value="linear">Linear</option>
						<option value="radial">Radial</option>
						<option value="angle">Angle</option>
						<option value="reflected">Reflected</option>
						<option value="diamond">Diamond</option>
					</select>
				</div>
				<div class="flex items-center gap-1 col-span-1">
					<span class="text-[10px] opacity-60 w-7 shrink-0">Preset</span>
					<select
						class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 flex-1 min-w-0 cursor-pointer"
						onchange={(e) => controller.applyGradientPreset((e.target as HTMLSelectElement).value as any)}
					>
						{#each gradientPresets as p}
							<option value={p.id}>{p.label}</option>
						{/each}
					</select>
				</div>
				<label class="col-span-2 flex items-center gap-1 text-[10px] cursor-pointer" title="Reduce visible banding in gradients.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.gradientDither} onchange={(e) => controller.setGradientDither((e.target as HTMLInputElement).checked)} />
					<span>Dither</span>
				</label>
				<label class="col-span-2 flex items-center gap-1 text-[10px] cursor-pointer" title="Restrict fill to current selection when selection exists.">
					<input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillSelectionOnly} onchange={(e) => controller.setFillSelectionOnly((e.target as HTMLInputElement).checked)} />
					<span>Selection only</span>
				</label>
			</div>
		{/if}

		<!-- Angle Snap: Line / Arrow tools only -->
		{#if has('angleSnap')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0" title="Snap lines to 0°, N°, 90° and related angles. Shift always applies snap as a live modifier.">Snap</span>
				<select
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 flex-1 min-w-0 cursor-pointer"
					value={controller.angleSnapStep}
					onchange={(e) => controller.setAngleSnapStep(Number((e.target as HTMLSelectElement).value) as 0|15|30|45|60|90)}
					title="Snap lines to 0°, N°, 90° and related angles. Off: hold Shift to snap temporarily."
				>
					<option value={0}>Off</option>
					<option value={15}>15°</option>
					<option value={30}>30°</option>
					<option value={45}>45°</option>
					<option value={60}>60°</option>
					<option value={90}>90°</option>
				</select>
			</div>
		{/if}

		<!-- Length Snap: soft magnetic snap to common lengths (screen px) -->
		{#if has('lengthSnap')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0" title="Magnetically snap line length to common values (±6 px tolerance). Hold Alt while drawing to bypass.">Len</span>
				<select
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 flex-1 min-w-0 cursor-pointer"
					value={controller.lengthSnapStep}
					onchange={(e) => controller.setLengthSnapStep(Number((e.target as HTMLSelectElement).value) as 0|50|100|200)}
					title="Soft snap to multiples of this length. Off = no length snapping. Hold Alt to bypass while drawing."
				>
					<option value={0}>Off</option>
					<option value={50}>50 px</option>
					<option value={100}>100 px</option>
					<option value={200}>200 px</option>
				</select>
			</div>
		{/if}

		{#if has('lineTolerance')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-7 shrink-0" title="Endpoint snap distance in screen px for continue/close behavior.">Tol</span>
				<input
					type="number"
					class="bg-base-200 hover:bg-base-300 focus:bg-base-300 rounded outline-none h-5 min-h-5 text-[10px] px-1 text-center flex-1 min-w-0"
					min="1"
					max={Math.max(1, controller.lineEndpointToleranceMaxPx)}
					value={controller.getLineEndpointTolerancePx()}
					oninput={(e) => {
						const v = Number((e.target as HTMLInputElement).value);
						if (Number.isFinite(v)) controller.setLineEndpointTolerancePx(v);
					}}
					title="Endpoint snap distance in screen px for continue and loop close behavior."
				/>
			</div>
		{/if}

		<!-- Fill toggle (rect/ellipse) -->
		{#if has('fill')}
			<label class="flex items-center gap-1 cursor-pointer">
				<input
					type="checkbox"
					class="checkbox checkbox-xs border-success"
					style="--chkbg: white; --chkfg: green;"
					checked={controller.fillEnabled}
					onchange={(e) => controller.setFillEnabled((e.target as HTMLInputElement).checked)}
				/>
				<span class="text-[10px]">Fill</span>
			</label>
		{/if}

		<!-- Arrowhead toggle -->
		{#if has('arrowHead')}
			<label class="flex items-center gap-1 cursor-pointer">
				<input
					type="checkbox"
					class="checkbox checkbox-xs"
					checked={controller.arrowHead}
					onchange={(e) => (controller.arrowHead = (e.target as HTMLInputElement).checked)}
				/>
				<span class="text-[10px]">Arrowhead</span>
			</label>
		{/if}
	</div>
{/if}
