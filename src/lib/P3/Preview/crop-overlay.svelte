<!--
====================================================================
FILE: src/lib/P3/Preview/crop-overlay.svelte
USED BY: src/lib/P3/Preview/P3-preview.svelte
PURPOSE: Interactive crop selection overlay rendered on top of image.
         Crop rect stored in natural pixels; zoom-independent.
         Toolbar is NOT here — it lives in global-crop-toolbar.svelte
         (Dialog Pattern Rules).
TRIGGER: Mounted when cropMode=true in image preview
FUNCTIONS: apply, cancel, pointerToNat, applyAspectRatio
CRITICAL:
  - Crop rect always in natural image pixels (not screen pixels)
  - Overlay is absolute inside a relative wrapper matching image dims
  - Enter=apply, Esc=cancel — must stopPropagation to avoid preview handlers
  - aspectRatio read from cropToolbarStore; hasSelection written to store
====================================================================
-->

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { cropToolbarStore, updateCropSelection, type AspectRatio } from './crop-toolbar.store';

	export interface CropRect {
		x: number;
		y: number;
		w: number;
		h: number;
	}

	interface Props {
		zoom: number;
		natW: number;
		natH: number;
		onApply: (rect: CropRect) => void;
		onCancel: () => void;
		applied?: boolean;
		onUndo?: () => void;
	}

	let { zoom, natW, natH, onApply, onCancel, applied = false, onUndo }: Props = $props();

	// aspectRatio driven by global crop toolbar store
	let aspectRatio: AspectRatio = $state('free');
	const unsub = cropToolbarStore.subscribe((s) => { aspectRatio = s.aspectRatio; });
	onDestroy(unsub);

	// Crop rect in natural pixels
	let cropX = $state(0);
	let cropY = $state(0);
	let cropW = $state(0);
	let cropH = $state(0);
	let hasSelection = $state(false);

	// Sync hasSelection to store so global toolbar can react
	$effect(() => { updateCropSelection(hasSelection); });

	// Screen-space positions (derived from natural + zoom)
	let sCropX = $derived(cropX * zoom);
	let sCropY = $derived(cropY * zoom);
	let sCropW = $derived(cropW * zoom);
	let sCropH = $derived(cropH * zoom);

	// Drag state
	type DragKind = 'create' | 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';
	let dragging = false;
	let dragKind: DragKind = 'create';
	let dragStartX = 0; // pointer offsetX at drag start (screen px)
	let dragStartY = 0; // pointer offsetY at drag start (screen px)
	let dragStartCrop = { x: 0, y: 0, w: 0, h: 0 }; // natural px at drag start

	const HANDLE_HIT = 10; // px hitbox half-size for handles (screen px)

	function clamp(v: number, lo: number, hi: number) {
		return Math.max(lo, Math.min(hi, v));
	}

	function getRatioValue(): number {
		switch (aspectRatio) {
			case 'original': return natW > 0 && natH > 0 ? natW / natH : 1;
			case '1:1':  return 1;
			case '2:1':  return 2;
			case '4:5':  return 4 / 5;
			case '2:3':  return 2 / 3;
			case '3:2':  return 3 / 2;
			case '4:3':  return 4 / 3;
			case '16:9': return 16 / 9;
			case '9:16': return 9 / 16;
			default:     return 1;
		}
	}

	function applyAspectRatio(w: number, h: number, fromCorner: string): { w: number; h: number } {
		if (aspectRatio === 'free') return { w, h };
		const ratio = getRatioValue();
		// Use width as primary axis unless dragging a vertical-only handle
		if (fromCorner === 'n' || fromCorner === 's') {
			return { w: h * ratio, h };
		}
		return { w, h: w / ratio };
	}

	function getDragKindAt(sx: number, sy: number): DragKind {
		if (!hasSelection || cropW <= 0 || cropH <= 0) return 'create';
		const x1 = sCropX, y1 = sCropY, x2 = sCropX + sCropW, y2 = sCropY + sCropH;
		const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
		const H = HANDLE_HIT;

		if (Math.abs(sx - x1) < H && Math.abs(sy - y1) < H) return 'nw';
		if (Math.abs(sx - x2) < H && Math.abs(sy - y1) < H) return 'ne';
		if (Math.abs(sx - x1) < H && Math.abs(sy - y2) < H) return 'sw';
		if (Math.abs(sx - x2) < H && Math.abs(sy - y2) < H) return 'se';
		if (Math.abs(sx - mx) < H && Math.abs(sy - y1) < H) return 'n';
		if (Math.abs(sx - mx) < H && Math.abs(sy - y2) < H) return 's';
		if (Math.abs(sx - x1) < H && Math.abs(sy - my) < H) return 'w';
		if (Math.abs(sx - x2) < H && Math.abs(sy - my) < H) return 'e';
		if (sx > x1 && sx < x2 && sy > y1 && sy < y2) return 'move';
		return 'create';
	}

	function getCursor(kind: DragKind): string {
		switch (kind) {
			case 'nw': case 'se': return 'nwse-resize';
			case 'ne': case 'sw': return 'nesw-resize';
			case 'n': case 's': return 'ns-resize';
			case 'e': case 'w': return 'ew-resize';
			case 'move': return 'move';
			default: return 'crosshair';
		}
	}

	let overlayEl: HTMLDivElement | null = $state(null);

	function onPointerDown(e: PointerEvent) {
		e.preventDefault();
		e.stopPropagation();
		if (e.button !== 0) return;

		const sx = e.offsetX;
		const sy = e.offsetY;

		dragKind = getDragKindAt(sx, sy);
		dragStartX = sx;
		dragStartY = sy;
		dragStartCrop = { x: cropX, y: cropY, w: cropW, h: cropH };
		dragging = true;
		overlayEl?.setPointerCapture(e.pointerId);

		if (dragKind === 'create') {
			hasSelection = false;
			cropX = clamp(sx / zoom, 0, natW);
			cropY = clamp(sy / zoom, 0, natH);
			cropW = 0;
			cropH = 0;
			// Save AFTER setting cropX/cropY so dc.x/dc.y is the click origin
			dragStartCrop = { x: cropX, y: cropY, w: 0, h: 0 };
		}
	}

	function onPointerMove(e: PointerEvent) {
		e.stopPropagation();
		if (!dragging) {
			if (overlayEl) overlayEl.style.cursor = getCursor(getDragKindAt(e.offsetX, e.offsetY));
			return;
		}

		const dx = (e.offsetX - dragStartX) / zoom; // natural px delta
		const dy = (e.offsetY - dragStartY) / zoom;
		const shiftLock = e.shiftKey;
		const dc = dragStartCrop;

		if (dragKind === 'create') {
			const endX = clamp(e.offsetX / zoom, 0, natW);
			const endY = clamp(e.offsetY / zoom, 0, natH);
			let rawW = endX - dc.x;
			let rawH = endY - dc.y;
			if (shiftLock || aspectRatio !== 'free') {
				const ratio = aspectRatio === 'free' ? 1 : getRatioValue();
				if (shiftLock && aspectRatio === 'free') {
					const s = Math.sign(rawW) * Math.sign(rawH) >= 0 ? Math.min(Math.abs(rawW), Math.abs(rawH)) : Math.min(Math.abs(rawW), Math.abs(rawH));
					rawW = Math.sign(rawW) * s;
					rawH = Math.sign(rawH) * s;
				} else {
					rawH = rawW / ratio;
				}
			}
			if (rawW < 0) { cropX = clamp(dc.x + rawW, 0, natW); cropW = Math.abs(rawW); }
			else { cropX = dc.x; cropW = clamp(rawW, 0, natW - cropX); }
			if (rawH < 0) { cropY = clamp(dc.y + rawH, 0, natH); cropH = Math.abs(rawH); }
			else { cropY = dc.y; cropH = clamp(rawH, 0, natH - cropY); }
			hasSelection = cropW > 1 && cropH > 1;
		} else if (dragKind === 'move') {
			cropX = clamp(dc.x + dx, 0, natW - dc.w);
			cropY = clamp(dc.y + dy, 0, natH - dc.h);
			cropW = dc.w;
			cropH = dc.h;
		} else {
			// Handle resize
			let nx = dc.x, ny = dc.y, nw = dc.w, nh = dc.h;
			if (dragKind === 'nw' || dragKind === 'w' || dragKind === 'sw') {
				nx = clamp(dc.x + dx, 0, dc.x + dc.w - 1);
				nw = dc.x + dc.w - nx;
			}
			if (dragKind === 'ne' || dragKind === 'e' || dragKind === 'se') {
				nw = clamp(dc.w + dx, 1, natW - dc.x);
			}
			if (dragKind === 'nw' || dragKind === 'n' || dragKind === 'ne') {
				ny = clamp(dc.y + dy, 0, dc.y + dc.h - 1);
				nh = dc.y + dc.h - ny;
			}
			if (dragKind === 'sw' || dragKind === 's' || dragKind === 'se') {
				nh = clamp(dc.h + dy, 1, natH - dc.y);
			}
			if (aspectRatio !== 'free' || shiftLock) {
				const r = applyAspectRatio(nw, nh, dragKind);
				nw = r.w; nh = r.h;
			}
			cropX = nx; cropY = ny; cropW = nw; cropH = nh;
		}
	}

	function onPointerUp(e: PointerEvent) {
		e.stopPropagation();
		dragging = false;
		overlayEl?.releasePointerCapture(e.pointerId);
		if (cropW < 2 || cropH < 2) { hasSelection = false; }
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.repeat) return;
		if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); apply(); }
		if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
	}

	/** Called by global toolbar "Apply" button (exposes crop rect to onApply callback). */
	export function apply() {
		if (!hasSelection || cropW < 2 || cropH < 2) {
			return;
		}
		const rect = {
			x: Math.round(cropX),
			y: Math.round(cropY),
			w: Math.round(cropW),
			h: Math.round(cropH)
		};
		onApply(rect);
	}

	// 🔍 SEARCH: "aspect ratio live update" - adjusts crop area only on ratio button change
	// Intent: Avoid drag-time feedback loop by normalizing once when aspect ratio changes.
	let _lastAppliedAspectRatio: AspectRatio = 'free';
	$effect(() => {
		const ar = aspectRatio;
		if (ar === _lastAppliedAspectRatio) return;
		_lastAppliedAspectRatio = ar;
		if (ar === 'free' || !hasSelection || cropW < 2) return;
		const ratio = getRatioValue();
		if (ratio <= 0) return;
		// Keep center of current crop, scale to fit image while maintaining ratio
		const cx = cropX + cropW / 2;
		const cy = cropY + cropH / 2;
		let nw = cropW;
		let nh = nw / ratio;
		if (nh > natH) { nh = natH; nw = nh * ratio; }
		if (nw > natW) { nw = natW; nh = nw / ratio; }
		cropW = nw;
		cropH = nh;
		cropX = clamp(cx - nw / 2, 0, natW - nw);
		cropY = clamp(cy - nh / 2, 0, natH - nh);
	});

	// ── Exposed functions (called via store callbacks from global toolbar) ────
	/** Called by global toolbar "Clear" button. */
	export function clearSelection() {
		hasSelection = false;
		cropW = 0;
		cropH = 0;
	}

	// 🔍 SEARCH: "init crop selection" - auto-initialize crop area to 90% of image
	// Intent: Set crop area to 10% less than image (5% margin on all sides) for immediate editing
	/** Initialize crop selection to 10% smaller than image (5% margin). */
	export function initCropSelection() {
		if (natW <= 0 || natH <= 0) return;
		const margin = 0.05; // 5% margin on each side = 10% less total
		cropW = natW * (1 - 2 * margin);
		cropH = natH * (1 - 2 * margin);
		cropX = natW * margin;
		cropY = natH * margin;
		hasSelection = true;
	}

	// 🔍 SEARCH: "auto init on mount" - fires once when image dimensions arrive, sets default crop
	// Intent: Overlay mounts after cropMode=true so init must happen here, not from parent
	let _autoInitDone = false;
	let _lastOverlaySig = '';
	$effect(() => {
		// 🔍 SEARCH: "overlay props guard" - skip logging before auto-init, run init on first valid dims
		if (!_autoInitDone && natW > 0 && natH > 0) {
			_autoInitDone = true;
			initCropSelection();
		}
		if (!_autoInitDone) return;
		const sig = `${natW}|${natH}|${zoom}|${applied}|${_autoInitDone}`;
		if (sig === _lastOverlaySig) return;
		_lastOverlaySig = sig;
	});
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- Overlay sits inside the relative wrapper, exactly on top of the image -->
<div
	bind:this={overlayEl}
	class="absolute inset-0 z-10"
	style="cursor: crosshair;"
	role="application"
	aria-label="Crop selection area"
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
>
	<!-- Dark mask: top -->
	{#if hasSelection}
		<div class="absolute bg-black/50 pointer-events-none"
			style="left:0;top:0;right:0;height:{sCropY}px;"></div>
		<!-- bottom -->
		<div class="absolute bg-black/50 pointer-events-none"
			style="left:0;top:{sCropY+sCropH}px;right:0;bottom:0;"></div>
		<!-- left -->
		<div class="absolute bg-black/50 pointer-events-none"
			style="left:0;top:{sCropY}px;width:{sCropX}px;height:{sCropH}px;"></div>
		<!-- right -->
		<div class="absolute bg-black/50 pointer-events-none"
			style="left:{sCropX+sCropW}px;top:{sCropY}px;right:0;height:{sCropH}px;"></div>

		<!-- Crop border -->
		<div class="absolute border-2 border-white pointer-events-none box-border"
			style="left:{sCropX}px;top:{sCropY}px;width:{sCropW}px;height:{sCropH}px;">

			<!-- Rule-of-thirds grid -->
			<div class="absolute inset-0 opacity-40 pointer-events-none">
				<div class="absolute border-l border-white/60" style="left:33.33%;top:0;bottom:0;"></div>
				<div class="absolute border-l border-white/60" style="left:66.66%;top:0;bottom:0;"></div>
				<div class="absolute border-t border-white/60" style="top:33.33%;left:0;right:0;"></div>
				<div class="absolute border-t border-white/60" style="top:66.66%;left:0;right:0;"></div>
			</div>

			<!-- 8 resize handles -->
			{#each [
				{ k:'nw', s:'left:-7px;top:-7px;cursor:nwse-resize' },
				{ k:'n',  s:'left:calc(50% - 7px);top:-7px;cursor:ns-resize' },
				{ k:'ne', s:'right:-7px;top:-7px;cursor:nesw-resize' },
				{ k:'e',  s:'right:-7px;top:calc(50% - 7px);cursor:ew-resize' },
				{ k:'se', s:'right:-7px;bottom:-7px;cursor:nwse-resize' },
				{ k:'s',  s:'left:calc(50% - 7px);bottom:-7px;cursor:ns-resize' },
				{ k:'sw', s:'left:-7px;bottom:-7px;cursor:nesw-resize' },
				{ k:'w',  s:'left:-7px;top:calc(50% - 7px);cursor:ew-resize' },
			] as h}
				<div class="absolute w-[14px] h-[14px] bg-white border border-white/80 rounded-[2px]"
					style={h.s}></div>
			{/each}
		</div>

		<!-- Size badge -->
		<div class="absolute pointer-events-none bg-black/70 text-white text-[10px] px-1 rounded"
			style="left:{sCropX}px;top:{Math.max(0, sCropY - 20)}px;">
			{Math.round(cropW)} × {Math.round(cropH)}
		</div>
	{/if}
</div>

