<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/Preview/NavigatorOverlay.svelte
USED BY: P3Preview.svelte
PURPOSE: Minimap/navigator overlay — thumbnail + draggable viewport rect.
TRIGGER: Mounted inside image preview container; receives scroll/zoom props.
FUNCTIONS: jumpToMinimapPoint, onMiniPointerDown/Move/Up, updateVisibilityAndRect
CRITICAL:
  - Uses rAF for rect updates (never sync with scroll)
  - Canvas thumbnail drawn once per image src, not per zoom change
  - Auto-fades after 1.5s idle; pinned = always visible
═══════════════════════════════════════════════════════════════════════════════
-->

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { setNavigatorVisible } from './stores/navigator-overlay.store';

	// 🔍 SEARCH: "navigator props" - Svelte 5 runes $props; pinned is bindable
	interface Props {
		containerEl?: HTMLDivElement | null;
		imgEl?: HTMLImageElement | null;
		natW?: number;
		natH?: number;
		zoom?: number;
		isPanning?: boolean;
		pinned?: boolean;
		zoomToRegion?: ((x: number, y: number, w: number, h: number) => void) | null;
		onSingleClick?: (() => void) | null;
		onDoubleClick?: (() => void) | null;
	}
	let {
		containerEl = null,
		imgEl = null,
		natW = 0,
		natH = 0,
		zoom = 1,
		isPanning = false,
		pinned = $bindable(false),
		zoomToRegion = null,
		onSingleClick = null,
		onDoubleClick = null
	}: Props = $props();

	// 🔍 SEARCH: "minimap size presets" - S/M/L minimap dimensions
	type SizePreset = 'S' | 'M' | 'L';
	const SIZE_MAP: Record<SizePreset, { w: number; h: number }> = {
		S: { w: 140, h: 100 },
		M: { w: 200, h: 140 },
		L: { w: 280, h: 196 }
	};

	let sizePreset: SizePreset = $state('M');
	let opacity: number = $state(85); // 0-100
	// Corner: tr=top-right, tl=top-left, br=bottom-right, bl=bottom-left
	type Corner = 'tr' | 'tl' | 'br' | 'bl';
	let corner: Corner = $state('br');

	let MAX_W = $derived(SIZE_MAP[sizePreset].w);
	let MAX_H = $derived(SIZE_MAP[sizePreset].h);

	let boxEl: HTMLDivElement | null = $state(null);
	let canvasEl: HTMLCanvasElement | null = $state(null);
	let contextMenuEl: HTMLDivElement | null = $state(null);

	let show = $state(false);
	// Auto-unpin and hide when the image no longer overflows the container
	$effect(() => {
		if (!pinned || !containerEl || !natW || !natH) return;
		const vw = containerEl.clientWidth || 1;
		const vh = containerEl.clientHeight || 1;
		if (natW * zoom <= vw + 2 && natH * zoom <= vh + 2) {
			pinned = false;
			visible = false;
		}
	});
	// 🔍 SEARCH: "minimap fade" - auto-fade after idle; pinned keeps opacity
	let visible = $state(false); // CSS opacity driven
	let fadeTimer: ReturnType<typeof setTimeout> | null = null;
	let showContextMenu = $state(false);
	let ctxMenuX = $state(0);
	let ctxMenuY = $state(0);

	let miniScale = $state(1);
	let miniW = $state(0);
	let miniH = $state(0);

	let rectX = $state(0);
	let rectY = $state(0);
	let rectW = $state(0);
	let rectH = $state(0);

	let dragging = false;
	// 🔍 SEARCH: "shift drag selection" - Shift+drag on minimap to zoom to region
	let selecting = $state(false);
	let selStartX = 0;
	let selStartY = 0;
	let selX = $state(0);
	let selY = $state(0);
	let selW = $state(0);
	let selH = $state(0);
	let raf = 0;
	let drewForSrc: string | null = null;

	function clamp(v: number, lo: number, hi: number) {
		return Math.max(lo, Math.min(hi, v));
	}

	// 🔍 SEARCH: "minimap fade timer" - auto-hide after 1.5s idle; interaction resets timer
	function armFadeTimer() {
		if (pinned) { visible = true; return; }
		if (fadeTimer) clearTimeout(fadeTimer);
		visible = true;
		fadeTimer = setTimeout(() => {
			if (!dragging && !pinned) visible = false;
		}, 1500);
	}

	function recomputeMiniSize() {
		if (!natW || !natH) return;
		miniScale = Math.min(MAX_W / natW, MAX_H / natH, 1);
		miniW = Math.max(1, Math.round(natW * miniScale));
		miniH = Math.max(1, Math.round(natH * miniScale));
		if (canvasEl) {
			if (canvasEl.width !== miniW) canvasEl.width = miniW;
			if (canvasEl.height !== miniH) canvasEl.height = miniH;
		}
	}

	function drawThumbnailIfNeeded() {
		if (!canvasEl || !imgEl || !imgEl.complete || !natW || !natH) return;
		if (drewForSrc === imgEl.src && canvasEl.width === miniW && canvasEl.height === miniH) return;
		const ctx = canvasEl.getContext('2d');
		if (!ctx) return;
		ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(imgEl, 0, 0, canvasEl.width, canvasEl.height);
		drewForSrc = imgEl.src;
	}

	function updateVisibilityAndRect() {
		if (!containerEl || !natW || !natH) {
			show = false;
			setNavigatorVisible(false, pinned);
			return;
		}
		const vw = Math.max(1, containerEl.clientWidth);
		const vh = Math.max(1, containerEl.clientHeight);
		const scaledW = natW * zoom;
		const scaledH = natH * zoom;

		const needsNav = scaledW > vw * 1.05 || scaledH > vh * 1.05 || zoom > 1.01;
		const wasShow = show;
		show = pinned || isPanning || dragging || selecting || needsNav;
		// Only arm the fade-in on active user interaction (scroll handler calls its own armFadeTimer).
		// This prevents the navigator from flashing on every image load.
		if (show && (isPanning || dragging || selecting)) armFadeTimer();
		setNavigatorVisible(show && visible, pinned);
		if (!show) return;

		recomputeMiniSize();
		drawThumbnailIfNeeded();

		const visX = containerEl.scrollLeft / zoom;
		const visY = containerEl.scrollTop / zoom;
		const visW = vw / zoom;
		const visH = vh / zoom;

		rectX = clamp(visX * miniScale, 0, Math.max(0, miniW - 1));
		rectY = clamp(visY * miniScale, 0, Math.max(0, miniH - 1));
		rectW = clamp(visW * miniScale, 1, miniW);
		rectH = clamp(visH * miniScale, 1, miniH);
		if (rectX + rectW > miniW) rectX = Math.max(0, miniW - rectW);
		if (rectY + rectH > miniH) rectY = Math.max(0, miniH - rectH);
	}

	function scheduleUpdate() {
		cancelAnimationFrame(raf);
		raf = requestAnimationFrame(updateVisibilityAndRect);
	}

	function jumpToMinimapPoint(clientX: number, clientY: number) {
		if (!containerEl || !boxEl || !natW || !natH) return;
		const r = boxEl.getBoundingClientRect();
		const mx = clamp(clientX - r.left, 0, miniW);
		const my = clamp(clientY - r.top, 0, miniH);
		const imgX = mx / miniScale;
		const imgY = my / miniScale;
		const vw = Math.max(1, containerEl.clientWidth);
		const vh = Math.max(1, containerEl.clientHeight);
		const scaledW = natW * zoom;
		const scaledH = natH * zoom;
		let targetSL = clamp(imgX * zoom - vw / 2, 0, Math.max(0, scaledW - vw));
		let targetST = clamp(imgY * zoom - vh / 2, 0, Math.max(0, scaledH - vh));
		containerEl.scrollLeft = targetSL;
		containerEl.scrollTop = targetST;
	}

	function onMiniPointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		if (!boxEl) return;
		// Shift+drag = zoom to region
		if (e.shiftKey && zoomToRegion) {
			selecting = true;
			e.preventDefault();
			(boxEl as HTMLDivElement).setPointerCapture(e.pointerId);
			const r = boxEl.getBoundingClientRect();
			selStartX = clamp(e.clientX - r.left, 0, miniW);
			selStartY = clamp(e.clientY - r.top, 0, miniH);
			selX = selStartX; selY = selStartY; selW = 0; selH = 0;
			armFadeTimer();
			return;
		}
		dragging = true;
		e.preventDefault();
		(boxEl as HTMLDivElement).setPointerCapture(e.pointerId);
		jumpToMinimapPoint(e.clientX, e.clientY);
		scheduleUpdate();
		armFadeTimer();
	}

	function onMiniPointerMove(e: PointerEvent) {
		if (selecting && boxEl) {
			e.preventDefault();
			const r = boxEl.getBoundingClientRect();
			const mx = clamp(e.clientX - r.left, 0, miniW);
			const my = clamp(e.clientY - r.top, 0, miniH);
			selX = Math.min(selStartX, mx);
			selY = Math.min(selStartY, my);
			selW = Math.abs(mx - selStartX);
			selH = Math.abs(my - selStartY);
			return;
		}
		if (!dragging) return;
		e.preventDefault();
		jumpToMinimapPoint(e.clientX, e.clientY);
	}

	function onMiniPointerUp(e: PointerEvent) {
		if (selecting) {
			selecting = false;
			e.preventDefault();
			try { (boxEl as HTMLDivElement).releasePointerCapture(e.pointerId); } catch {}
			if (zoomToRegion && selW >= 6 && selH >= 6) {
				zoomToRegion(selX / miniScale, selY / miniScale, selW / miniScale, selH / miniScale);
			} else {
				jumpToMinimapPoint(e.clientX, e.clientY);
			}
			selW = 0; selH = 0;
			scheduleUpdate();
			armFadeTimer();
			return;
		}
		if (!dragging) return;
		dragging = false;
		e.preventDefault();
		try { (boxEl as HTMLDivElement).releasePointerCapture(e.pointerId); } catch {}
		scheduleUpdate();
		armFadeTimer();
	}

	function onMiniClick(): void {
		if (dragging || selecting) return;
		onSingleClick?.();
	}

	function onMiniDoubleClick(e: MouseEvent): void {
		e.preventDefault();
		e.stopPropagation();
		onDoubleClick?.();
	}

	// 🔍 SEARCH: "minimap context menu" - right-click to set corner/size/opacity
	function onContextMenu(e: MouseEvent) {
		e.preventDefault();
		ctxMenuX = e.clientX;
		ctxMenuY = e.clientY;
		showContextMenu = true;
	}

	function closeContextMenu() {
		showContextMenu = false;
	}

	// Sync pinned → always visible
	$effect(() => {
		if (pinned) { visible = true; if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; } }
	});

	// Keep rectangle synced while scrolling.
	let cleanupScroll: (() => void) | null = null;
	$effect(() => {
		cleanupScroll?.();
		cleanupScroll = null;
		if (!containerEl) return;
		const onScroll = () => { scheduleUpdate(); armFadeTimer(); };
		containerEl.addEventListener('scroll', onScroll, { passive: true });
		cleanupScroll = () => containerEl?.removeEventListener('scroll', onScroll);
	});

	// Also update when container resizes.
	let cleanupRO: (() => void) | null = null;
	$effect(() => {
		cleanupRO?.();
		cleanupRO = null;
		if (!containerEl) return;
		const ro = new ResizeObserver(() => scheduleUpdate());
		ro.observe(containerEl);
		cleanupRO = () => ro.disconnect();
	});

	// Update on reactive inputs.
	$effect(() => {
		void natW; void natH; void zoom; void isPanning; void imgEl; void sizePreset;
		scheduleUpdate();
	});

	// Close context menu on outside click
	$effect(() => {
		if (!showContextMenu) return;
		const handler = (e: MouseEvent) => {
			if (contextMenuEl && !contextMenuEl.contains(e.target as Node)) closeContextMenu();
		};
		window.addEventListener('mousedown', handler);
		return () => window.removeEventListener('mousedown', handler);
	});

	onDestroy(() => {
		cleanupScroll?.();
		cleanupRO?.();
		cancelAnimationFrame(raf);
		if (fadeTimer) clearTimeout(fadeTimer);
		setNavigatorVisible(false, false);
	});

	// 🔍 SEARCH: "minimap corner positioning" - CSS class per corner setting
	const CORNER_CLASS: Record<Corner, string> = {
		tr: 'top-3 right-3',
		tl: 'top-3 left-3',
		br: 'bottom-3 right-3',
		bl: 'bottom-3 left-3'
	};
</script>

{#if show}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="absolute z-40 select-none pointer-events-auto transition-opacity duration-500 {CORNER_CLASS[corner]}"
		style="opacity: {visible ? opacity / 100 : 0};"
		onmouseenter={armFadeTimer}
	>

		<div class="relative rounded-md border border-base-300 bg-base-100/80 backdrop-blur shadow-lg p-1">
			<!-- Pin toggle -->
			<button
				class="btn btn-ghost btn-xs btn-circle absolute -top-2 -right-2 z-10"
				onclick={() => (pinned = !pinned)}
				title={pinned ? 'Unpin navigator (M)' : 'Pin navigator (M)'}
				aria-label="Pin navigator"
			>
				{pinned ? '📌' : '📍'}
			</button>

			<!-- Click/drag + right-click surface (Shift+drag = zoom to region) -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div
				bind:this={boxEl}
				class="relative overflow-hidden rounded {selecting ? 'cursor-crosshair' : 'cursor-pointer'}"
				style={`width:${miniW}px; height:${miniH}px;`}
				role="button"
				tabindex="0"
				onpointerdown={onMiniPointerDown}
				onpointermove={onMiniPointerMove}
				onpointerup={onMiniPointerUp}
				onclick={onMiniClick}
				ondblclick={onMiniDoubleClick}
				onkeydown={(e) => {
					if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault();
						onMiniClick();
					}
				}}
				oncontextmenu={onContextMenu}
			>
				<canvas bind:this={canvasEl} class="block"></canvas>
				<!-- Visible rect + dim mask -->
				<div
					class="absolute border-2 border-primary rounded-sm pointer-events-none"
					style={`left:${rectX}px; top:${rectY}px; width:${rectW}px; height:${rectH}px; box-shadow: 0 0 0 9999px rgba(0,0,0,0.25);`}
				></div>
				<!-- Shift+drag selection rect -->
				{#if selW > 0 && selH > 0}
					<div
						class="absolute border border-warning bg-warning/20 pointer-events-none"
						style={`left:${selX}px; top:${selY}px; width:${selW}px; height:${selH}px;`}
					></div>
				{/if}
			</div>
		</div>
	</div>

	<!-- 🔍 SEARCH: "minimap context menu" - corner/size/opacity options -->
	{#if showContextMenu}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			bind:this={contextMenuEl}
			class="fixed z-[200] bg-base-100 border border-base-300 rounded-lg shadow-xl p-2 min-w-[160px] text-xs select-none"
			style="left:{ctxMenuX}px; top:{ctxMenuY}px;"
			onkeydown={(e) => e.key === 'Escape' && closeContextMenu()}
		>
			<!-- Corner -->
			<div class="text-base-content/50 font-semibold px-1 mb-1">Position</div>
			<div class="grid grid-cols-2 gap-1 mb-2">
				<button class="btn btn-xs {corner === 'tl' ? 'btn-primary' : 'btn-ghost'} justify-start" onclick={() => { corner = 'tl'; closeContextMenu(); }}>↖ Top-left</button>
				<button class="btn btn-xs {corner === 'tr' ? 'btn-primary' : 'btn-ghost'} justify-start" onclick={() => { corner = 'tr'; closeContextMenu(); }}>↗ Top-right</button>
				<button class="btn btn-xs {corner === 'bl' ? 'btn-primary' : 'btn-ghost'} justify-start" onclick={() => { corner = 'bl'; closeContextMenu(); }}>↙ Bottom-left</button>
				<button class="btn btn-xs {corner === 'br' ? 'btn-primary' : 'btn-ghost'} justify-start" onclick={() => { corner = 'br'; closeContextMenu(); }}>↘ Bottom-right</button>
			</div>
			<!-- Size -->
			<div class="text-base-content/50 font-semibold px-1 mb-1">Size</div>
			<div class="flex gap-1 mb-2">
				<button class="btn btn-xs flex-1 {sizePreset === 'S' ? 'btn-primary' : 'btn-ghost'}" onclick={() => { sizePreset = 'S'; closeContextMenu(); }}>S</button>
				<button class="btn btn-xs flex-1 {sizePreset === 'M' ? 'btn-primary' : 'btn-ghost'}" onclick={() => { sizePreset = 'M'; closeContextMenu(); }}>M</button>
				<button class="btn btn-xs flex-1 {sizePreset === 'L' ? 'btn-primary' : 'btn-ghost'}" onclick={() => { sizePreset = 'L'; closeContextMenu(); }}>L</button>
			</div>
			<!-- Opacity -->
			<div class="text-base-content/50 font-semibold px-1 mb-1">Opacity: {opacity}%</div>
			<input
				type="range" min="30" max="100" step="5"
				class="range range-xs range-primary w-full mb-1"
				bind:value={opacity}
			/>
			<div class="flex gap-1 mt-1">
				<button class="btn btn-xs btn-ghost flex-1" onclick={closeContextMenu}>Close</button>
			</div>
		</div>
	{/if}
{/if}

