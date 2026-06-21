<!--
FILE: src/lib/P3/Preview/drawing/drawing-toolbar.svelte
USED BY: P3-preview.svelte
PURPOSE: Compact draggable draw tool palette with paint-like one-click switching + hotkey hints.
TRIGGER: Rendered only while preview draw mode is active.
EVENT FLOW: toolbar button → controller.setTool() → pointer draw logic in drawing-canvas.
FUNCTIONS: setTool actions via button clicks, drag handlers, orientation toggle
CRITICAL:
- Keep control compact (no side panel).
- Active tool must be visually obvious.
- Tooltips include name + hotkey.
- Toolbar supports horizontal/vertical layout (G ↔ V) and drag repositioning.
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from './drawing-controller.svelte';

	interface Props {
		controller: DrawingController;
			anchorEl?: HTMLImageElement | null;
		onClose: () => void;
	}

		let { controller, anchorEl = null, onClose }: Props = $props();

	type DrawOrientation = 'g' | 'v';
	let toolbarEl: HTMLDivElement | null = $state(null);
	let tbOrientation: DrawOrientation = $state('v');
	let tbX = $state(12);
	let tbY = $state(12);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let positionedFromAnchor = $state(false);
	let historyToggle: 'undo' | 'redo' = $state('undo');

	const tools = [
		{ key: 'select', label: 'Move', hotkey: 'V' },
		{ key: 'brush', label: 'Brush', hotkey: 'B' },
		{ key: 'eraser', label: 'Eraser', hotkey: 'E' },
		{ key: 'line', label: 'Line', hotkey: 'L' },
		{ key: 'arrow', label: 'Arrow', hotkey: 'A' },
		{ key: 'rect', label: 'Rect', hotkey: 'R' },
		{ key: 'ellipse', label: 'Ellipse', hotkey: 'O' },
		{ key: 'text', label: 'Text', hotkey: 'T' },
		{ key: 'picker', label: 'Picker', hotkey: 'I' }
	] as const;

	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function clampToViewport(x: number, y: number): { x: number; y: number } {
		const rect = toolbarEl?.getBoundingClientRect();
		const w = rect?.width ?? 320;
		const h = rect?.height ?? 56;
		const margin = 4;
		return {
			x: clamp(x, margin, window.innerWidth - w - margin),
			y: clamp(y, margin, window.innerHeight - h - margin)
		};
	}

	// 🔍 SEARCH: "draw toolbar anchor placement" - default vertical placement at image-left edge
	// Intent: Start toolbar where editing attention is highest and minimize cursor travel.
	function placeNearImageLeft(): void {
		if (!anchorEl || positionedFromAnchor) return;
		const r = anchorEl.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) return;
		const targetX = r.left + 8;
		const targetY = r.top + 28;
		const next = clampToViewport(targetX, targetY);
		tbX = next.x;
		tbY = next.y;
		positionedFromAnchor = true;
	}

	// 🔍 SEARCH: "drawing toolbar drag" - pointer drag handlers for floating draw toolbar
	// Intent: Match crop-toolbar mobility so user can move controls away from drawing target.
	function onGripPointerDown(e: PointerEvent): void {
		if (!toolbarEl) return;
		dragging = true;
		const rect = toolbarEl.getBoundingClientRect();
		dragOffX = e.clientX - rect.left;
		dragOffY = e.clientY - rect.top;
		toolbarEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
		positionedFromAnchor = true;
	}

	function onToolbarPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		tbX = next.x;
		tbY = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	function onToolbarPointerUp(e: PointerEvent): void {
		if (!dragging) return;
		dragging = false;
		const next = clampToViewport(tbX, tbY);
		tbX = next.x;
		tbY = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	// 🔍 SEARCH: "drawing toolbar orientation toggle" - switch between horizontal and vertical tool layout
	// Intent: Provide G↔V toolbar mode to adapt for left/right screen space while drawing.
	function toggleOrientation(): void {
		tbOrientation = tbOrientation === 'g' ? 'v' : 'g';
		queueMicrotask(() => {
			const next = clampToViewport(tbX, tbY);
			tbX = next.x;
			tbY = next.y;
		});
	}

	function canUndoRedo(): boolean {
		return controller.canUndo || controller.canRedo;
	}

	function runUndoRedo(): void {
		if (!canUndoRedo()) return;
		if (historyToggle === 'undo') {
			if (controller.canUndo) controller.undo();
			else if (controller.canRedo) controller.redo();
			historyToggle = 'redo';
			return;
		}
		if (controller.canRedo) controller.redo();
		else if (controller.canUndo) controller.undo();
		historyToggle = 'undo';
	}

	$effect(() => {
		if (!anchorEl) return;
		placeNearImageLeft();
	});
</script>


<div
	bind:this={toolbarEl}
	class="fixed z-40 card bg-base-100/95 shadow-lg border border-base-300 backdrop-blur-sm select-none"
	style={`left:${tbX}px; top:${tbY}px;`}
	onpointermove={onToolbarPointerMove}
	onpointerup={onToolbarPointerUp}
	role="toolbar"
	aria-label="Draw controls"
	tabindex="-1"
>
	<div class="p-1.5 flex gap-1"
		class:flex-row={tbOrientation === 'g'}
		class:items-center={tbOrientation === 'g'}
		class:flex-col={tbOrientation === 'v'}
		class:items-stretch={tbOrientation === 'v'}
	>
			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title={tbOrientation === 'g' ? 'Switch toolbar to Vertical layout (G → V)' : 'Switch toolbar to Horizontal layout (V → G)'} aria-label="Toggle toolbar orientation" onclick={toggleOrientation}>⠿</button>
			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0 opacity-50 hover:opacity-100" title="Close draw toolbar" aria-label="Close draw toolbar" onclick={onClose}>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<line x1="18" y1="6" x2="6" y2="18" />
					<line x1="6" y1="6" x2="18" y2="18" />
				</svg>
			</button>

		<!-- 🔍 SEARCH: "drawing toolbar tools" - compact one-click tool switcher in draw mode -->
		<!-- Intent: Keep paint-like speed with visible active state and hotkey memory. -->
			{#each tools as tool}
				<button
					class={`btn btn-xs w-7 h-7 min-h-7 p-0 ${controller.activeTool === tool.key ? 'btn-primary' : 'btn-ghost'}`}
					onclick={() => controller.setTool(tool.key)}
					aria-label={`${tool.label} (${tool.hotkey})`}
					title={`${tool.label} (${tool.hotkey})`}
				>
					{#if tool.key === 'select'}
						<!-- Move: 4-direction cross arrows -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M12 2v20M2 12h20"/>
							<path d="M12 2l-3 3M12 2l3 3"/>
							<path d="M12 22l-3-3M12 22l3-3"/>
							<path d="M2 12l3-3M2 12l3 3"/>
							<path d="M22 12l-3-3M22 12l-3 3"/>
						</svg>
					{:else if tool.key === 'brush'}
						<!-- Paintbrush -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M18.37 2.63a2.12 2.12 0 0 1 3 3L14 13l-4 1 1-4z"/>
							<path d="M9 14c-2 2-3 4-3 6 0 1 1 2 3 2s3-.5 3-2c0-1.5-1-3-3-6"/>
						</svg>
					{:else if tool.key === 'eraser'}
						<!-- Eraser -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M20 20H7L3 16c-.8-.8-.8-2 0-2.8L14.6 1.6c.8-.8 2-.8 2.8 0l4 4c.8.8.8 2 0 2.8L12 18"/>
							<path d="M6 12l6 6"/>
						</svg>
					{:else if tool.key === 'line'}
						<!-- Diagonal line -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
							<line x1="5" y1="19" x2="19" y2="5"/>
						</svg>
					{:else if tool.key === 'arrow'}
						<!-- Arrow line -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<line x1="5" y1="19" x2="19" y2="5"/>
							<path d="M13 5h6v6"/>
						</svg>
					{:else if tool.key === 'rect'}
						<!-- Rectangle -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
							<rect x="3" y="5" width="18" height="14" rx="1"/>
						</svg>
					{:else if tool.key === 'ellipse'}
						<!-- Ellipse -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
							<ellipse cx="12" cy="12" rx="10" ry="7"/>
						</svg>
					{:else if tool.key === 'text'}
						<!-- Text T with baseline -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M6 4h12"/>
							<path d="M12 4v16"/>
							<path d="M8 20h8"/>
						</svg>
					{:else if tool.key === 'picker'}
						<!-- Eyedropper -->
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M2 22l1-1h3l9-9"/>
							<path d="M15 12l-8.5 8.5"/>
							<path d="M16 8l-4 4"/>
							<path d="M18.5 2.5a2.12 2.12 0 0 1 3 3l-2 2-3-3z"/>
						</svg>
					{/if}
				</button>
			{/each}

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" onclick={() => controller.clear()} title="Clear all" aria-label="Clear all">
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M12 2L10 8H4l5 4-2 6 5-4 5 4-2-6 5-4h-6L12 2z" fill="none" stroke="none"/>
					<!-- broom bristles -->
					<path d="M7 14l-3 8h4l1-4"/>
					<path d="M10 14l0 8"/>
					<path d="M13 14l1 4h4l-3-8" stroke-width="0" fill="none"/>
					<path d="M13 14l0 8"/>
					<path d="M16 14l2 8"/>
					<!-- broom head -->
					<rect x="5" y="12" width="13" height="3" rx="1"/>
					<!-- handle -->
					<line x1="11.5" y1="2" x2="11.5" y2="12"/>
				</svg>
			</button>
			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0 disabled:bg-transparent disabled:border-transparent disabled:shadow-none disabled:opacity-40" onclick={runUndoRedo} disabled={!canUndoRedo()} title={historyToggle === 'undo' ? 'Undo/Redo toggle (Ctrl/Cmd+Z)' : 'Redo/Undo toggle (Ctrl/Cmd+Shift+Z)'} aria-label="Undo redo toggle">
				{#if historyToggle === 'undo'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 14l-4-4 4-4"/><path d="M5 10h8a6 6 0 1 1 0 12h-1"/></svg>
				{:else}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 14l4-4-4-4"/><path d="M19 10h-8a6 6 0 1 0 0 12h1"/></svg>
				{/if}
			</button>
	</div>
</div>
