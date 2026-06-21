// FILE: src/lib/features/pdf-js-v2/services/pdf-v2-page-cache.ts
// USED BY: pdf-v2-viewer.svelte → pdf-v2-canvas.svelte
// PURPOSE: LRU ImageBitmap cache — max 10 entries, evicts oldest and closes GPU bitmaps on eviction.
// CRITICAL: Firefox DEFAULT_CACHE_SIZE=10. Do NOT raise this without measuring RAM.

// 🔍 SEARCH: "pdf-v2 lru cache" - ImageBitmap snapshots; skips re-render for cached pages
// CRITICAL: cache key includes cssWidth — zoom change auto-invalidates (cssWidth changes with zoom)

import type { PDFDocumentProxy } from './pdf-v2-loader';

const MAX = 10;

export interface CacheEntry {
	bitmap: ImageBitmap;
	cssWidth: number;
	cssHeight: number;
}

export class PageViewCache {
	private order: number[] = [];
	private entries = new Map<number, CacheEntry>();
	private inflight = new Map<string, Promise<void>>();

	private key(page: number, cssWidth: number): string {
		return `${page}:${cssWidth}`;
	}

	private async storeBitmap(page: number, source: HTMLCanvasElement, cssWidth: number, cssHeight: number): Promise<void> {
		const bitmap = await createImageBitmap(source);
		const old = this.entries.get(page);
		if (old) old.bitmap.close();
		this.entries.set(page, { bitmap, cssWidth, cssHeight });
		this.order = this.order.filter((p) => p !== page);
		this.order.push(page);
		this._evict();
	}

	// Call after successful render — snapshots canvas pixel data into an ImageBitmap.
	// CRITICAL: createImageBitmap copies pixel data at call time; safe even if canvas is freed after.
	touch(page: number, canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number): void {
		this.storeBitmap(page, canvas, cssWidth, cssHeight)
			.catch(() => {
				/* ignore — bitmap creation fails if GPU context is lost */
			});
	}

	// 🔍 SEARCH: "pdf-v2 cache prewarm" | "pdf-v2 readiness promise" - pre-render page bitmap for target width and expose in-flight readiness
	// CRITICAL for next agent:
	// 1) Prewarm is width-specific (same key as runtime cache hit rules).
	// 2) Never throw from prewarm/wait paths — caller falls back to normal render.
	// 3) do-not-break rule: prewarm must not mutate caller-visible control flow beyond filling cache.
	prewarm(pdf: PDFDocumentProxy, page: number, cssWidth: number, maxDpr = 1.5): Promise<void> {
		const hit = this.entries.get(page);
		if (hit && hit.cssWidth === cssWidth) return Promise.resolve();

		const k = this.key(page, cssWidth);
		const existing = this.inflight.get(k);
		if (existing) return existing;

		const task = (async () => {
			try {
				const pdfPage = await pdf.getPage(page);
				const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
				const baseVp = pdfPage.getViewport({ scale: 1 });
				const scale = (cssWidth / baseVp.width) * dpr;
				const viewport = pdfPage.getViewport({ scale });
				const cssHeight = Math.floor(viewport.height / dpr);

				const canvas = document.createElement('canvas');
				canvas.width = Math.floor(viewport.width);
				canvas.height = Math.floor(viewport.height);
				const ctx = canvas.getContext('2d');
				if (!ctx) {
					pdfPage.cleanup?.();
					return;
				}

				const renderTask = pdfPage.render({ canvasContext: ctx, viewport } as any);
				await renderTask.promise;
				await this.storeBitmap(page, canvas, cssWidth, cssHeight);
				pdfPage.cleanup?.();
				canvas.width = 1;
				canvas.height = 1;
			} catch {
				/* ignore — normal foreground render is fallback */
			}
		})();

		this.inflight.set(k, task);
		void task.finally(() => {
			if (this.inflight.get(k) === task) this.inflight.delete(k);
		});
		return task;
	}

	waitFor(page: number, cssWidth: number): Promise<void> {
		return this.inflight.get(this.key(page, cssWidth)) ?? Promise.resolve();
	}

	// Returns cached entry only if cssWidth matches (same zoom level), null otherwise.
	get(page: number, cssWidth: number): CacheEntry | null {
		const entry = this.entries.get(page);
		if (!entry || entry.cssWidth !== cssWidth) return null;
		return entry;
	}

	private _evict(): void {
		while (this.order.length > MAX) {
			const oldest = this.order.shift()!;
			const entry = this.entries.get(oldest);
			if (entry) entry.bitmap.close();
			this.entries.delete(oldest);
		}
	}

	remove(page: number): void {
		const entry = this.entries.get(page);
		if (entry) entry.bitmap.close();
		this.entries.delete(page);
		this.order = this.order.filter((p) => p !== page);
		for (const k of [...this.inflight.keys()]) {
			if (k.startsWith(`${page}:`)) this.inflight.delete(k);
		}
	}

	clear(): void {
		for (const entry of this.entries.values()) {
			entry.bitmap.close();
		}
		this.entries.clear();
		this.order = [];
		this.inflight.clear();
	}
}
