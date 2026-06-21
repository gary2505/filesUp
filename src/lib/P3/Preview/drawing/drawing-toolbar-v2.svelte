<!--
FILE: src/lib/P3/Preview/drawing/drawing-toolbar-v2.svelte
USED BY: P3-preview.svelte
PURPOSE: Unified drawing toolbar — replaces both drawing-toolbar.svelte and drawing-properties.svelte.
TRIGGER: Rendered while preview draw mode is active.
EVENT FLOW: tool click → controller | drag grip → reposition panel.
FUNCTIONS: Drag positioning, close button, renders draw tools + properties + colors.
CRITICAL:
- Combines toolbar + properties into one floating panel.
- Drag handle to reposition.
- Anchors near image left edge on first render.
- Close button hides toolbar panel (draw mode can stay active).
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from './drawing-controller.svelte';
	import type { Document3DSelectionMode } from './document-model';
	import ToolbarTabDraw from './toolbar/toolbar-tab-draw.svelte';
	import ToolbarProperties from './toolbar/toolbar-properties.svelte';
	import ToolbarColors from './toolbar/toolbar-colors.svelte';
	import StylePopup from './style-popup.svelte';

	interface Props {
		controller: DrawingController;
		anchorEl?: HTMLImageElement | null;
		stylePopupAnchorX?: number | null;
		stylePopupAnchorY?: number | null;
		stylePopupOpenSignal?: number;
		showStylePopup?: boolean;
		showStructureTab?: boolean;
		onOpenStyleTab?: (() => void) | null;
		onOpenStructureTab?: (() => void) | null;
		onClose: () => void;
	}

	let {
		controller,
		anchorEl = null,
		stylePopupAnchorX = null,
		stylePopupAnchorY = null,
		stylePopupOpenSignal = 0,
		showStylePopup = true,
		showStructureTab = true,
		onOpenStyleTab = null,
		onOpenStructureTab = null,
		onClose
	}: Props = $props();

	// 🔍 SEARCH: "local style open tick" - incremented by ToolbarTabDraw shape tool click to open StylePopup
	let localStyleOpenTick = $state(0);

	// ── Orientation ──────────────────────────────────────────────────
	type DrawOrientation = 'v' | 'h';
	let tbOrientation: DrawOrientation = $state('v');

	function toggleOrientation(): void {
		tbOrientation = tbOrientation === 'v' ? 'h' : 'v';
		queueMicrotask(() => {
			const next = clampToViewport(tbX, tbY);
			tbX = next.x;
			tbY = next.y;
		});
	}

	let activeEditPlaneId = $derived(controller.workspaceActiveEditPlane?.id ?? 'screen');
	let active3DSelectionMode = $derived(controller.workspaceSelection3D?.mode ?? 'profile');
	let extrudePhase = $derived(controller.workspaceExtrude3D?.phase ?? 'idle');
	let extrudeDepth = $derived(controller.workspaceExtrude3D?.depth ?? 0);

	function on3DSelectionModeChange(event: Event): void {
		const value = (event.currentTarget as HTMLSelectElement | null)?.value ?? 'profile';
		const mode: Document3DSelectionMode = value === 'body' ? 'body' : 'profile';
		controller.set3DSelectionMode(mode);
	}

	function onStartExtrude(): void {
		void controller.begin3DExtrudeFlow();
	}

	function onCommitExtrude(): void {
		void controller.commit3DExtrudeFlow();
	}

	function onCancelExtrude(): void {
		controller.cancel3DExtrudeFlow();
	}

	// ── Drag positioning ─────────────────────────────────────────────
	let panelEl: HTMLDivElement | null = $state(null);
	let tbX = $state(12);
	let tbY = $state(12);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let positionedFromAnchor = $state(false);

	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function clampToViewport(x: number, y: number): { x: number; y: number } {
		const rect = panelEl?.getBoundingClientRect();
		const w = rect?.width ?? 120;
		const h = rect?.height ?? 300;
		const margin = 4;
		return {
			x: clamp(x, margin, window.innerWidth - w - margin),
			y: clamp(y, margin, window.innerHeight - h - margin)
		};
	}

	function placeNearImageLeft(): void {
		if (!anchorEl || positionedFromAnchor) return;
		const container = anchorEl.closest('[role="application"]') as HTMLElement | null;
		const c = (container ?? anchorEl).getBoundingClientRect();
		if (c.width <= 0) return;
		const targetX = c.left + 28;
		const targetY = c.top + 28;
		const next = clampToViewport(targetX, targetY);
		tbX = next.x;
		tbY = next.y;
		positionedFromAnchor = true;
	}

	function onGripPointerDown(e: PointerEvent): void {
		if (!panelEl) return;
		dragging = true;
		const rect = panelEl.getBoundingClientRect();
		dragOffX = e.clientX - rect.left;
		dragOffY = e.clientY - rect.top;
		panelEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
		positionedFromAnchor = true;
	}

	function onPanelPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		tbX = next.x;
		tbY = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	function onPanelPointerUp(e: PointerEvent): void {
		if (!dragging) return;
		dragging = false;
		const next = clampToViewport(tbX, tbY);
		tbX = next.x;
		tbY = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	$effect(() => {
		if (!anchorEl) return;
		placeNearImageLeft();
	});
</script>

<div
	bind:this={panelEl}
	class="draw-toolbar-panel fixed z-40 card bg-base-100/95 shadow-lg border border-base-300 backdrop-blur-sm select-none"
	style={`left:${tbX}px; top:${tbY}px;${tbOrientation === 'v' ? ' width: 90px;' : ' width: auto;'}`}
	onpointermove={onPanelPointerMove}
	onpointerup={onPanelPointerUp}
	role="toolbar"
	aria-label="Drawing toolbar"
	tabindex="-1"
>
	<!-- Header: drag grip + close -->
	<div class="flex items-center justify-between px-1.5 pt-1 pb-0.5">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="cursor-grab active:cursor-grabbing flex items-center gap-1 flex-1 select-none"
			onpointerdown={onGripPointerDown}
		>
			<button
				class="text-xs opacity-50 hover:opacity-100 leading-none p-0 border-none bg-transparent cursor-pointer"
				onclick={toggleOrientation}
				onpointerdown={(e) => e.stopPropagation()}
				title={tbOrientation === 'v' ? 'Switch to horizontal layout' : 'Switch to vertical layout'}
				aria-label="Toggle toolbar orientation"
			>⠿</button>
			<span class="text-[10px] font-medium opacity-60">Draw</span>
			{#if activeEditPlaneId !== 'screen'}
				<span class="badge badge-warning badge-xs">RO</span>
			{/if}
		</div>
		{#if controller.is3DViewing}
			<div class="flex items-center gap-1 mr-1" onpointerdown={(e) => e.stopPropagation()} role="group" aria-label="3D selection mode control">
				<span class="text-[9px] opacity-60">3D</span>
				<select
					class="select select-xs h-5 min-h-5 w-[74px] px-1"
					value={active3DSelectionMode}
					onchange={on3DSelectionModeChange}
					title="3D selection mode"
					aria-label="3D selection mode"
				>
					<option value="profile">Profile</option>
					<option value="body">Body</option>
				</select>
			</div>
			<div class="flex items-center gap-1 mr-1" onpointerdown={(e) => e.stopPropagation()} role="group" aria-label="3D extrude controls">
				{#if extrudePhase === 'preview'}
					<button class="btn btn-xs h-5 min-h-5 px-1" onclick={() => controller.adjust3DExtrudeDepthBy(-20)} title="Decrease extrude depth">-</button>
					<button class="btn btn-xs h-5 min-h-5 px-1" onclick={() => controller.adjust3DExtrudeDepthBy(20)} title="Increase extrude depth">+</button>
					<button class="btn btn-xs btn-primary h-5 min-h-5 px-1" onclick={onCommitExtrude} title="Apply extrude">Apply</button>
					<button class="btn btn-xs h-5 min-h-5 px-1" onclick={onCancelExtrude} title="Cancel extrude">✕</button>
					<span class="text-[9px] opacity-65">{extrudeDepth}</span>
				{:else}
					<button class="btn btn-xs h-5 min-h-5 px-1" onclick={onStartExtrude} title="Start extrude from current 3D selection">Extrude</button>
				{/if}
			</div>
		{/if}
		<button
			class="btn btn-ghost btn-xs w-5 h-5 min-h-5 p-0 opacity-50 hover:opacity-100"
			title="Close draw toolbar"
			aria-label="Close draw toolbar"
			onclick={onClose}
		>
			<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<line x1="18" y1="6" x2="6" y2="18" />
				<line x1="6" y1="6" x2="18" y2="18" />
			</svg>
		</button>
	</div>

	<!-- Tool content -->
	<!-- 🔍 SEARCH: "toolbar tab content overflow" - overflow:visible prevents tooltip pseudo-element clipping (z-index rule 7) -->
	<div class="px-1.5 pt-1.5 pb-0.5 overflow-visible">
		<ToolbarTabDraw
			{controller}
			horizontal={tbOrientation === 'h'}
			onOpenStylePopup={() => {
				localStyleOpenTick++;
				onOpenStyleTab?.();
			}}
		/>
	</div>

	<!-- Divider + Colors + Properties (vertical mode only) -->
	{#if tbOrientation === 'v'}
	<div class="px-1.5 pb-1.5">
		<ToolbarColors {controller} />
		<ToolbarProperties {controller} />
	</div>
	{/if}
</div>

{#if showStylePopup}
	<StylePopup
		{controller}
		anchorX={stylePopupAnchorX ?? tbX}
		anchorY={stylePopupAnchorY ?? tbY}
		openSignal={stylePopupOpenSignal + localStyleOpenTick}
		{showStructureTab}
		onOpenStructureTab={onOpenStructureTab}
	/>
{/if}
