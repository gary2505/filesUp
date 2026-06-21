<!--
FILE: src/lib/P3/Preview/drawing/workspace-rulers.svelte
USED BY: P3-preview.svelte
PURPOSE: Persistent workspace rulers (top horizontal + left vertical) showing image pixel coordinates.
         Supports cursor position indicators, drag-to-create guide lines, and configurable units.
TRIGGER: Visible when drawingController.rulersVisible === true.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { DrawingController } from './drawing-controller.svelte';

	interface Props {
		/** The scrollable container element that holds the image */
		containerEl: HTMLElement | null;
		/** The image element for position reference */
		imageEl: HTMLImageElement | null;
		/** Natural image width in pixels */
		natW: number;
		/** Natural image height in pixels */
		natH: number;
		/** Current zoom level */
		zoom: number;
		/** Drawing controller for guide management */
		controller: DrawingController;
	}

	let { containerEl, imageEl, natW, natH, zoom, controller }: Props = $props();

	const RULER_SIZE = 20;
	const CURSOR_COLOR = '#00d4ff';
	const GUIDE_MARKER_COLOR = '#00bcd4';

	let xCanvas: HTMLCanvasElement | null = $state(null);
	let yCanvas: HTMLCanvasElement | null = $state(null);
	let gCanvas: HTMLCanvasElement | null = $state(null);
	let rafId = 0;

	// Cursor position in image pixels (null = not over viewable area)
	let cursorImgX: number | null = $state(null);
	let cursorImgY: number | null = $state(null);

	// Drag state for creating guides
	let isDragging = false;
	let dragAxis: 'x' | 'y' = 'x';
	let dragPointerId = -1;

	// ── Unit conversion ──
	// Conversion factors: 1 image-px = factor * unit  (for scale mode uses controller.rulerScaleFactor)
	const PPI = 96; // assumed screen PPI for print conversions
	function pxToUnit(px: number): number {
		const unit = controller.rulerUnit;
		if (unit === 'px') return px;
		if (controller.rulerMode === 'scale') return px * controller.rulerScaleFactor;
		// Print mode conversions (assuming 96 PPI as web default)
		switch (unit) {
			case 'in': return px / PPI;
			case 'cm': return px / PPI * 2.54;
			case 'mm': return px / PPI * 25.4;
			case 'pt': return px * 0.75; // 1px = 0.75pt at 96ppi
			case 'ft': return px / PPI / 12;
			case 'yard': return px / PPI / 36;
			case 'm': return px / PPI * 0.0254;
			default: return px;
		}
	}

	function formatUnit(val: number): string {
		const unit = controller.rulerUnit;
		if (unit === 'px') return String(Math.round(val));
		if (val === 0) return '0';
		// For small decimal values show more precision
		if (Math.abs(val) < 1) return val.toFixed(2);
		if (Math.abs(val) < 10) return val.toFixed(1);
		return val.toFixed(Math.abs(val) < 100 ? 1 : 0);
	}

	// ── Background color presets ──
	function resolveRulerBgColor(value: string): string {
		switch (value) {
			case 'light': return '#dde2eb';
			case 'blue': return '#2d4769';
			case 'dark':
			default: return value || '#394457';
		}
	}

	function normalizeHex(value: string): string | null {
		const v = (value || '').trim().toLowerCase();
		if (/^#[0-9a-f]{6}$/.test(v)) return v;
		if (/^#[0-9a-f]{3}$/.test(v)) {
			return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
		}
		return null;
	}

	function shiftHex(value: string, delta: number): string {
		const hex = normalizeHex(value);
		if (!hex) return value;
		const r = Math.max(0, Math.min(255, parseInt(hex.slice(1, 3), 16) + delta));
		const g = Math.max(0, Math.min(255, parseInt(hex.slice(3, 5), 16) + delta));
		const b = Math.max(0, Math.min(255, parseInt(hex.slice(5, 7), 16) + delta));
		return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
	}

	function bgColors(): { bg: string; bgHighlight: string; baseline: string } {
		const bg = resolveRulerBgColor(controller.rulerBgColor);
		return {
			bg,
			bgHighlight: shiftHex(bg, 18),
			baseline: shiftHex(bg, -28)
		};
	}

	function textColors(): { tick: string; label: string } {
		const bg = resolveRulerBgColor(controller.rulerBgColor);
		const hex = normalizeHex(bg);
		if (!hex) return { tick: '#d4dbe6', label: '#ecf1f9' };
		const r = parseInt(hex.slice(1, 3), 16);
		const g = parseInt(hex.slice(3, 5), 16);
		const b = parseInt(hex.slice(5, 7), 16);
		const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
		return luminance > 0.6
			? { tick: '#364252', label: '#1c2633' }
			: { tick: '#b5c0d0', label: '#e6edf7' };
	}

	function getImageOffset() {
		if (!containerEl || !imageEl) return { imgLeft: 0, imgTop: 0, imgW: 0, imgH: 0, scrollLeft: 0, scrollTop: 0 };
		const cRect = containerEl.getBoundingClientRect();
		const iRect = imageEl.getBoundingClientRect();
		return {
			imgLeft: iRect.left - cRect.left + containerEl.scrollLeft,
			imgTop: iRect.top - cRect.top + containerEl.scrollTop,
			imgW: iRect.width,
			imgH: iRect.height,
			scrollLeft: containerEl.scrollLeft,
			scrollTop: containerEl.scrollTop
		};
	}

	/** Convert screen clientX/clientY to image-pixel coordinates */
	function screenToImagePx(clientX: number, clientY: number): { imgX: number; imgY: number } {
		if (!imageEl) return { imgX: -1, imgY: -1 };
		const iRect = imageEl.getBoundingClientRect();
		return {
			imgX: ((clientX - iRect.left) / iRect.width) * (natW || 1),
			imgY: ((clientY - iRect.top) / iRect.height) * (natH || 1)
		};
	}

	function pickStep(pxPerImagePx: number): number {
		const minScreenGap = 60;
		const rawStep = minScreenGap / pxPerImagePx;
		const niceSteps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
		for (const s of niceSteps) if (s >= rawStep) return s;
		return Math.ceil(rawStep / 1000) * 1000;
	}

	function scheduleRedraw(): void {
		cancelAnimationFrame(rafId);
		rafId = requestAnimationFrame(drawRulers);
	}

	function drawRulers(): void {
		const { imgLeft, imgTop, imgW, imgH, scrollLeft, scrollTop } = getImageOffset();
		if (!containerEl) return;
		const cW = containerEl.clientWidth;
		const cH = containerEl.clientHeight;
		const pxPerImagePxX = imgW / (natW || 1);
		const pxPerImagePxY = imgH / (natH || 1);
		const stepX = pickStep(pxPerImagePxX);
		const stepY = pickStep(pxPerImagePxY);
		const visImgLeft = imgLeft - scrollLeft;
		const visImgTop = imgTop - scrollTop;
		const guides = controller.guides;
		const { bg, bgHighlight, baseline } = bgColors();
		const { tick, label } = textColors();
		const fontSize = controller.rulerFontSize;
		const activeFontSize = Math.max(10, controller.rulerCursorFontSize);
		const fontStr = `${fontSize}px monospace`;

		if (gCanvas) {
			const dpr = window.devicePixelRatio || 1;
			gCanvas.width = Math.round(cW * dpr);
			gCanvas.height = Math.round(cH * dpr);
			gCanvas.style.width = cW + 'px';
			gCanvas.style.height = cH + 'px';
			const gctx = gCanvas.getContext('2d');
			if (gctx) {
				gctx.scale(dpr, dpr);
				gctx.clearRect(0, 0, cW, cH);
				if (
					controller.rulerCursorGuidesVisible &&
					controller.rulerCursorGuideWidth > 0 &&
					cursorImgX != null && cursorImgY != null &&
					cursorImgX >= 0 && cursorImgX <= natW &&
					cursorImgY >= 0 && cursorImgY <= natH
				) {
					const sx = visImgLeft + cursorImgX * pxPerImagePxX;
					const sy = visImgTop + cursorImgY * pxPerImagePxY;
					if (sx >= RULER_SIZE && sx <= cW && sy >= RULER_SIZE && sy <= cH) {
						gctx.save();
						gctx.globalAlpha = Math.max(0, Math.min(1, controller.rulerCursorGuideOpacity / 100));
						gctx.strokeStyle = controller.rulerCursorGuideColor || CURSOR_COLOR;
						gctx.lineWidth = controller.rulerCursorGuideWidth;
						gctx.setLineDash(getLineDash(controller.rulerCursorGuideType));
						gctx.beginPath();
						gctx.moveTo(sx, RULER_SIZE);
						gctx.lineTo(sx, cH);
						gctx.moveTo(RULER_SIZE, sy);
						gctx.lineTo(cW, sy);
						gctx.stroke();
						gctx.restore();
					}
				}
			}
		}

		// ── X ruler (horizontal, top) ──
		if (xCanvas) {
			const dpr = window.devicePixelRatio || 1;
			xCanvas.width = Math.round(cW * dpr);
			xCanvas.height = Math.round(RULER_SIZE * dpr);
			xCanvas.style.width = cW + 'px';
			xCanvas.style.height = RULER_SIZE + 'px';
			const ctx = xCanvas.getContext('2d');
			if (ctx) {
				ctx.scale(dpr, dpr);
				ctx.clearRect(0, 0, cW, RULER_SIZE);
				ctx.fillStyle = bg;
				ctx.fillRect(0, 0, cW, RULER_SIZE);

				const visImgRight = visImgLeft + imgW;
				ctx.fillStyle = bgHighlight;
				ctx.fillRect(Math.max(RULER_SIZE, visImgLeft), 0, Math.min(visImgRight, cW) - Math.max(RULER_SIZE, visImgLeft), RULER_SIZE);

				ctx.fillStyle = label;
				ctx.strokeStyle = tick;
				ctx.font = fontStr;
				ctx.textBaseline = 'top';
				ctx.textAlign = 'center';

				const startImagePx = Math.floor(Math.max(0, (scrollLeft - imgLeft) / pxPerImagePxX) / stepX) * stepX;
				const endImagePx = Math.min(natW, ((scrollLeft - imgLeft) + cW) / pxPerImagePxX);
				for (let imgPx = startImagePx; imgPx <= endImagePx; imgPx += stepX) {
					const screenX = visImgLeft + imgPx * pxPerImagePxX;
					if (screenX < RULER_SIZE - 1 || screenX > cW) continue;
					ctx.beginPath();
					ctx.moveTo(screenX, RULER_SIZE);
					ctx.lineTo(screenX, RULER_SIZE - 6);
					ctx.stroke();
					ctx.fillText(formatUnit(pxToUnit(imgPx)), screenX, 2);
				}
				ctx.strokeStyle = baseline;
				ctx.beginPath();
				ctx.moveTo(0, RULER_SIZE - 0.5);
				ctx.lineTo(cW, RULER_SIZE - 0.5);
				ctx.stroke();

				// Guide markers (downward-pointing triangles)
				for (const g of guides) {
					if (g.axis !== 'x') continue;
					const sx = visImgLeft + g.pos * pxPerImagePxX;
					if (sx < RULER_SIZE - 1 || sx > cW) continue;
					ctx.fillStyle = GUIDE_MARKER_COLOR;
					ctx.beginPath();
					ctx.moveTo(sx, RULER_SIZE);
					ctx.lineTo(sx - 4, RULER_SIZE - 7);
					ctx.lineTo(sx + 4, RULER_SIZE - 7);
					ctx.closePath();
					ctx.fill();
				}

				// Cursor position indicator
				if (cursorImgX != null && cursorImgX >= 0 && cursorImgX <= natW) {
					const sx = visImgLeft + cursorImgX * pxPerImagePxX;
					if (sx >= RULER_SIZE && sx <= cW) {
						ctx.strokeStyle = CURSOR_COLOR;
						ctx.lineWidth = 1;
						ctx.beginPath();
						ctx.moveTo(sx, 0);
						ctx.lineTo(sx, RULER_SIZE);
						ctx.stroke();
						const cursorLabel = formatUnit(pxToUnit(cursorImgX));
						ctx.font = `${activeFontSize}px monospace`;
						const pad = 3;
						const lw = ctx.measureText(cursorLabel).width + pad * 2;
						const lx = Math.min(Math.max(sx - lw / 2, RULER_SIZE), cW - lw);
						ctx.fillStyle = 'oklch(0.15 0.02 200)';
						ctx.fillRect(lx, 2, lw, activeFontSize + 2);
						ctx.fillStyle = CURSOR_COLOR;
						ctx.textBaseline = 'top';
						ctx.textAlign = 'left';
						ctx.fillText(cursorLabel, lx + pad, 3);
					}
				}
			}
		}

		// ── Y ruler (vertical, left) ──
		if (yCanvas) {
			const dpr = window.devicePixelRatio || 1;
			yCanvas.width = Math.round(RULER_SIZE * dpr);
			yCanvas.height = Math.round(cH * dpr);
			yCanvas.style.width = RULER_SIZE + 'px';
			yCanvas.style.height = cH + 'px';
			const ctx = yCanvas.getContext('2d');
			if (ctx) {
				ctx.scale(dpr, dpr);
				ctx.clearRect(0, 0, RULER_SIZE, cH);
				ctx.fillStyle = bg;
				ctx.fillRect(0, 0, RULER_SIZE, cH);

				const visImgBottom = visImgTop + imgH;
				ctx.fillStyle = bgHighlight;
				ctx.fillRect(0, Math.max(0, visImgTop), RULER_SIZE, Math.min(visImgBottom, cH) - Math.max(0, visImgTop));

				ctx.fillStyle = label;
				ctx.strokeStyle = tick;
				ctx.font = fontStr;

				const startImagePx = Math.floor(Math.max(0, (scrollTop - imgTop) / pxPerImagePxY) / stepY) * stepY;
				const endImagePx = Math.min(natH, ((scrollTop - imgTop) + cH) / pxPerImagePxY);
				for (let imgPx = startImagePx; imgPx <= endImagePx; imgPx += stepY) {
					const screenY = visImgTop + imgPx * pxPerImagePxY;
					if (screenY < -1 || screenY > cH) continue;
					ctx.beginPath();
					ctx.moveTo(RULER_SIZE, screenY);
					ctx.lineTo(RULER_SIZE - 6, screenY);
					ctx.stroke();
					ctx.save();
					ctx.translate(3, screenY + 2);
					ctx.rotate(-Math.PI / 2);
					ctx.textBaseline = 'top';
					ctx.textAlign = 'right';
					ctx.fillText(formatUnit(pxToUnit(imgPx)), 0, 0);
					ctx.restore();
				}
				ctx.strokeStyle = baseline;
				ctx.beginPath();
				ctx.moveTo(RULER_SIZE - 0.5, 0);
				ctx.lineTo(RULER_SIZE - 0.5, cH);
				ctx.stroke();

				// Guide markers (rightward-pointing triangles)
				for (const g of guides) {
					if (g.axis !== 'y') continue;
					const sy = visImgTop + g.pos * pxPerImagePxY;
					if (sy < -1 || sy > cH) continue;
					ctx.fillStyle = GUIDE_MARKER_COLOR;
					ctx.beginPath();
					ctx.moveTo(RULER_SIZE, sy);
					ctx.lineTo(RULER_SIZE - 7, sy - 4);
					ctx.lineTo(RULER_SIZE - 7, sy + 4);
					ctx.closePath();
					ctx.fill();
				}

				// Cursor position indicator
				if (cursorImgY != null && cursorImgY >= 0 && cursorImgY <= natH) {
					const sy = visImgTop + cursorImgY * pxPerImagePxY;
					if (sy >= 0 && sy <= cH) {
						ctx.strokeStyle = CURSOR_COLOR;
						ctx.lineWidth = 1;
						ctx.beginPath();
						ctx.moveTo(0, sy);
						ctx.lineTo(RULER_SIZE, sy);
						ctx.stroke();
						const cursorLabel = formatUnit(pxToUnit(cursorImgY));
						ctx.font = `${activeFontSize}px monospace`;
						ctx.save();
						const pad = 3;
						const lw = ctx.measureText(cursorLabel).width + pad * 2;
						const adjustedY = Math.min(Math.max(sy, lw / 2), cH - lw / 2);
						ctx.translate(2, adjustedY);
						ctx.rotate(-Math.PI / 2);
						ctx.fillStyle = 'oklch(0.15 0.02 200)';
						ctx.fillRect(-lw / 2, 0, lw, activeFontSize + 2);
						ctx.fillStyle = CURSOR_COLOR;
						ctx.textBaseline = 'top';
						ctx.textAlign = 'center';
						ctx.fillText(cursorLabel, 0, 1);
						ctx.restore();
					}
				}
			}
		}
	}

	function getLineDash(type: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): number[] {
		switch (type) {
			case 'dashed': return [6, 4];
			case 'dash-dot': return [8, 3, 1.5, 3];
			case 'dotted': return [1, 4];
			case 'center': return [10, 3, 2, 3];
			case 'phantom': return [10, 3, 2, 3, 2, 3];
			default: return [];
		}
	}

	// ── Global cursor tracking (via viewer parent that contains both rulers and scroll container) ──
	function onViewerPointerMove(e: PointerEvent): void {
		if (isDragging) return; // canvas handler manages cursor during drag
		const { imgX, imgY } = screenToImagePx(e.clientX, e.clientY);
		cursorImgX = imgX;
		cursorImgY = imgY;
		scheduleRedraw();
	}

	function onViewerPointerLeave(): void {
		if (isDragging) return;
		cursorImgX = null;
		cursorImgY = null;
		scheduleRedraw();
	}

	// ── Drag-from-ruler to create guide lines ──
	function onRulerPointerDown(axis: 'x' | 'y', e: PointerEvent): void {
		if (e.button !== 0) return;
		isDragging = true;
		dragAxis = axis;
		dragPointerId = e.pointerId;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const { imgX, imgY } = screenToImagePx(e.clientX, e.clientY);
		const rawPos = axis === 'x' ? imgX : imgY;
		const snappedPos = controller.softSnapGuidePos(rawPos, zoom, e.altKey);
		controller.draftGuide = { axis, pos: snappedPos };
		e.preventDefault();
	}

	function onCanvasPointerMove(axis: 'x' | 'y', e: PointerEvent): void {
		if (!isDragging) return;
		const { imgX, imgY } = screenToImagePx(e.clientX, e.clientY);
		cursorImgX = imgX;
		cursorImgY = imgY;
		const rawPos = axis === 'x' ? imgX : imgY;
		const snappedPos = controller.softSnapGuidePos(rawPos, zoom, e.altKey);
		controller.draftGuide = { axis, pos: snappedPos };
		scheduleRedraw();
	}

	function onCanvasPointerUp(axis: 'x' | 'y', e: PointerEvent): void {
		if (!isDragging || dragAxis !== axis) return;
		isDragging = false;
		(e.currentTarget as HTMLElement).releasePointerCapture(dragPointerId);
		const pos = controller.draftGuide?.pos ?? -1;
		const max = axis === 'x' ? natW : natH;
		controller.draftGuide = null;
		// Only create guide if cursor was dragged past the ruler into the viewport
		const canvas = e.currentTarget as HTMLElement;
		const rect = canvas.getBoundingClientRect();
		const inViewport = axis === 'x' ? e.clientY > rect.bottom : e.clientX > rect.right;
		if (inViewport && pos >= 0 && pos <= max) {
			controller.addGuide(axis, pos);
		}
	}

	// ── Effects for scroll / resize / zoom / guides changes ──
	$effect(() => {
		void zoom; void natW; void natH; void xCanvas; void yCanvas; void gCanvas;
		void controller.guides;
		void controller.rulerUnit; void controller.rulerFontSize; void controller.rulerBgColor;
		void controller.rulerCursorFontSize;
		void controller.rulerCursorGuidesVisible; void controller.rulerCursorGuideWidth; void controller.rulerCursorGuideType; void controller.rulerCursorGuideColor; void controller.rulerCursorGuideOpacity;
		void controller.rulerMode; void controller.rulerScaleFactor;
		scheduleRedraw();
	});

	$effect(() => {
		if (!containerEl) return;
		const viewer = containerEl.parentElement;
		if (!viewer) return;

		const scrollHandler = () => scheduleRedraw();
		containerEl.addEventListener('scroll', scrollHandler, { passive: true });
		viewer.addEventListener('pointermove', onViewerPointerMove);
		viewer.addEventListener('pointerleave', onViewerPointerLeave);

		return () => {
			containerEl!.removeEventListener('scroll', scrollHandler);
			viewer.removeEventListener('pointermove', onViewerPointerMove);
			viewer.removeEventListener('pointerleave', onViewerPointerLeave);
		};
	});

	let resizeObserver: ResizeObserver | null = null;
	$effect(() => {
		if (!containerEl) return;
		resizeObserver?.disconnect();
		resizeObserver = new ResizeObserver(() => scheduleRedraw());
		resizeObserver.observe(containerEl);
		return () => { resizeObserver?.disconnect(); resizeObserver = null; };
	});

	onDestroy(() => {
		cancelAnimationFrame(rafId);
		resizeObserver?.disconnect();
	});
</script>

<!-- X ruler (top) — drag down to create a vertical guide -->
<canvas
	bind:this={xCanvas}
	class="absolute top-0 left-0 z-[35]"
	style="height:{RULER_SIZE}px; cursor:col-resize;"
	onpointerdown={(e) => onRulerPointerDown('x', e)}
	onpointermove={(e) => onCanvasPointerMove('x', e)}
	onpointerup={(e) => onCanvasPointerUp('x', e)}
></canvas>

<!-- Cursor guide overlay (from cursor to X/Y axes) -->
<canvas
	bind:this={gCanvas}
	class="absolute top-0 left-0 z-[34] pointer-events-none"
></canvas>

<!-- Y ruler (left) — drag right to create a horizontal guide -->
<canvas
	bind:this={yCanvas}
	class="absolute top-0 left-0 z-[35]"
	style="width:{RULER_SIZE}px; top:{RULER_SIZE}px; cursor:row-resize;"
	onpointerdown={(e) => onRulerPointerDown('y', e)}
	onpointermove={(e) => onCanvasPointerMove('y', e)}
	onpointerup={(e) => onCanvasPointerUp('y', e)}
></canvas>

<!-- Corner square: settings gear button -->
<div class="absolute top-0 left-0 z-[36]" style="width:{RULER_SIZE}px;height:{RULER_SIZE}px;">
	<button
		type="button"
		class="w-full h-full flex items-center justify-center cursor-pointer hover:bg-info/20 transition-colors border-none p-0"
		style="background:{bgColors().bg};"
		onclick={(e) => { e.stopPropagation(); controller.requestOpenRulesPopup(); }}
		title="Ruler settings"
	>
		<span class="text-[11px] leading-none opacity-60 hover:opacity-100">⚙</span>
	</button>
</div>
