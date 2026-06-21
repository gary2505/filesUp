/**
 * FILE: src/lib/P3/Preview/use-zoom.svelte.ts
 * Zoom controller — all zoom state & operations for the preview component.
 * Uses Svelte 5 class-runes pattern; instantiate once per component.
 *
 * USED BY: P3-preview.svelte, preview-toolbar.svelte
 */

export class ZoomController {
	zoom          = $state(1);
	defaultZoom   = $state(1);
	natW          = $state(0);
	natH          = $state(0);
	zoomBackStack = $state<number[]>([]);
	zoomFwdStack  = $state<number[]>([]);

	canZoomBack    = $derived(this.zoomBackStack.length > 0);
	canZoomForward = $derived(this.zoomFwdStack.length > 0);
	isAtFit  = $derived(Math.abs(this.zoom - this.defaultZoom) < 0.01 && Math.abs(this.defaultZoom - 1) >= 0.01);
	isAt100  = $derived(Math.abs(this.zoom - 1) < 0.01);

	private memory = new Map<string, number>();
	private stepZoomLevels = [0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 7];

	constructor(
		private containerEl: () => HTMLDivElement | null,
		private currentPath: () => string | null
	) {}

	clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

	setZoom(v: number, saveToMemory = true, pushHistory = true) {
		const prev = this.zoom;
		this.zoom = Math.min(7, Math.max(0.05, v));
		if (pushHistory && Math.abs(this.zoom - prev) > 0.001) {
			this.zoomBackStack = [...this.zoomBackStack, prev].slice(-50);
			this.zoomFwdStack  = [];
		}
		const path = this.currentPath();
		if (saveToMemory && path) {
			if (Math.abs(this.zoom - this.defaultZoom) > 0.001) this.memory.set(path, this.zoom);
			else this.memory.delete(path);
		}
	}

	zoomBack() {
		if (!this.canZoomBack) return;
		const prev = this.zoomBackStack.at(-1)!;
		this.zoomFwdStack  = [...this.zoomFwdStack, this.zoom].slice(-50);
		this.zoomBackStack = this.zoomBackStack.slice(0, -1);
		this.setZoom(prev, true, false);
	}

	zoomForward() {
		if (!this.canZoomForward) return;
		const next = this.zoomFwdStack.at(-1)!;
		this.zoomBackStack = [...this.zoomBackStack, this.zoom].slice(-50);
		this.zoomFwdStack  = this.zoomFwdStack.slice(0, -1);
		this.setZoom(next, true, false);
	}

	// 🔍 SEARCH: "step zoom levels" - keyboard step-zoom jumps through preset zoom stops instead of fixed deltas
	// CRITICAL: 1) Step zoom must move to the next/previous preset around the current zoom. 2) Preserve history by routing through setZoom.
	stepZoom(direction: 1 | -1) {
		const levels = this.stepZoomLevels;
		const current = this.zoom;
		if (direction > 0) {
			const next = levels.find((level) => level > current + 0.001);
			this.setZoom(next ?? levels[levels.length - 1]);
			return;
		}
		for (let i = levels.length - 1; i >= 0; i -= 1) {
			const level = levels[i];
			if (level < current - 0.001) {
				this.setZoom(level);
				return;
			}
		}
		this.setZoom(levels[0]);
	}

	// 🔍 SEARCH: "default preview fit" - new images should open using full viewport fit instead of width-biased smart fit
	// CRITICAL: 1) defaultZoom must fit both width and height on first load. 2) Saved per-file zoom still overrides this default.
	computeFitToScreen(w: number, h: number): number {
		const el = this.containerEl();
		if (!el) return 1;
		const vw = el.clientWidth || 1;
		const vh = el.clientHeight || 1;
		return Math.min(7, Math.min(vw / Math.max(1, w), vh / Math.max(1, h)));
	}

	fitToScreen() {
		const el = this.containerEl();
		if (!el || !this.natW || !this.natH) return;
		const sh = el.clientHeight / this.natH;
		this.setZoom(this.natW * sh <= el.clientWidth ? sh : el.clientWidth / this.natW);
	}
	fitToWidth()  { const el = this.containerEl(); if (el && this.natW) this.setZoom(el.clientWidth  / this.natW); }
	fitToHeight() { const el = this.containerEl(); if (el && this.natH) this.setZoom(el.clientHeight / this.natH); }

	// 🔍 SEARCH: "wheel zoom step" - mouse wheel and touchpad pinch share zoom stepping rules
	// CRITICAL: 1) Plain wheel stays at 0.02. 2) Ctrl+wheel and touchpad pinch stay at 0.01 with no ctrl+shift special case.
	handleWheel(e: WheelEvent) {
		if (e.shiftKey) return;
		e.preventDefault();
		const dir  = e.deltaY < 0 ? 1 : -1;
		const step = e.ctrlKey ? 0.01 : 0.02;
		this.setZoom(this.zoom + dir * step);
	}

	onImageLoad(img: HTMLImageElement, path: string | null) {
		this.natW = img.naturalWidth;
		this.natH = img.naturalHeight;
		requestAnimationFrame(() => {
			const fit  = this.computeFitToScreen(img.naturalWidth, img.naturalHeight);
			this.defaultZoom = fit;
			const saved = path ? this.memory.get(path) : undefined;
			this.zoom = saved !== undefined ? saved : fit;
		});
	}

	zoomToRegion(x: number, y: number, w: number, h: number) {
		const el = this.containerEl();
		if (!el || !this.natW || !this.natH) return;
		const vw = Math.max(1, el.clientWidth);
		const vh = Math.max(1, el.clientHeight);
		const newZoom = this.clamp(Math.min(vw / Math.max(1, w), vh / Math.max(1, h)) * 0.95, 0.05, 7);
		this.setZoom(newZoom);
		requestAnimationFrame(() => {
			if (!el) return;
			el.scrollLeft = this.clamp((x + w / 2) * newZoom - vw / 2, 0, Math.max(0, this.natW * newZoom - vw));
			el.scrollTop  = this.clamp((y + h / 2) * newZoom - vh / 2, 0, Math.max(0, this.natH * newZoom - vh));
		});
	}

	resetForNewPath(newPath: string | null) {
		const saved = newPath ? this.memory.get(newPath) : undefined;
		this.zoom          = saved !== undefined ? saved : 1;
		this.defaultZoom   = 1;
		this.natW          = 0;
		this.natH          = 0;
		this.zoomBackStack = [];
		this.zoomFwdStack  = [];
	}
}
