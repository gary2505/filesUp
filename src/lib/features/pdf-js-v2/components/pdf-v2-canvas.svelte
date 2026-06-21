<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-canvas.svelte
USED BY: pdf-v2-viewer.svelte, pdf-v2-thumb-canvas.svelte
PURPOSE: Renders one PDF page to canvas. Cancels render on unmount.
CRITICAL:
  1) Must call renderTask.cancel() via AbortController on cleanup — CPU will burn otherwise.
  2) Must set canvas.width=1, canvas.height=1 on cleanup to free GPU memory.
  3) Do NOT call pdf.cleanup() while render is active (PDF.js throws).
  4) DPR capped at 1.5 — higher values waste GPU for minimal visual gain.
-->
<script lang="ts">
	import { llog } from '$lib/system/logging/llog';
	import type { PDFDocumentProxy } from '../services/pdf-v2-loader';
	import type { PageViewCache } from '../services/pdf-v2-page-cache';

	const MAX_DPR = 1.5;

	interface Props {
		pdf: PDFDocumentProxy;
		pageNumber: number;
		cssWidth: number;
		thumbnail?: boolean;
		active?: boolean;
		onRendered?: (pageNumber: number, cssHeight: number) => void;
		cache?: PageViewCache;
		waitForReady?: (pageNumber: number, cssWidth: number) => Promise<void>;
	}

	let {
		pdf,
		pageNumber,
		cssWidth,
		thumbnail = false,
		active = false,
		onRendered,
		cache,
		waitForReady
	}: Props = $props();

	let canvas: HTMLCanvasElement | null = $state(null);
	let rendered = $state(false);
	let _lastCssWidth: number | null = null;

	// 🔍 SEARCH: "pdf-v2 thumb shell height" | "pdf-v2 thumb top gap" | "pdf-v2 bottom dark gap" - collapse thumbnail shell after render so selection hugs the visible page
	// CRITICAL for next agent:
	// 1) Thumbnail placeholder height is only for pre-render stability; keeping it after render creates dark top/bottom gutters
	// 2) Full-page viewer keeps the centered wrapper behavior; do not reuse thumbnail shell classes for non-thumbnails
	// 3) Wrapper must stay relative so the loading overlay still covers the thumbnail area before first paint
	// 4) Selected/hover/focus borders in pdf-v2-thumbnails.svelte assume this shell collapses to page size after render
	const thumbPlaceholderHeight = $derived(thumbnail ? Math.round(cssWidth * 1.41) : 0);
	const thumbShellClass = $derived(
		thumbnail ? 'relative inline-block align-top' : 'relative flex items-center justify-center'
	);
	const thumbShellStyle = $derived(
		thumbnail
			? rendered
				? `width:${cssWidth}px;`
				: `width:${cssWidth}px; min-height:${thumbPlaceholderHeight}px;`
			: ''
	);

	// 🔍 SEARCH: "pdf-v2 canvas render effect" - render + cancel lifecycle
	// CRITICAL: cleanup MUST abort render and free canvas memory
	$effect(() => {
		if (!canvas || !pdf) return;

		const el = canvas;
		const ctrl = new AbortController();
		rendered = false;
		const prevCssWidth = _lastCssWidth;
		const zoomRefresh = !thumbnail && prevCssWidth !== null && prevCssWidth !== cssWidth;
		_lastCssWidth = cssWidth;
		// 🕐 CHANGED: 2026-06-07 00:00 — add canvas trigger probe for zoom-refresh diagnosis
		// 🔍 SEARCH: "pdf-v2 canvas trigger probe" | "zoom page refresh trace"
		// CRITICAL for next agent:
		// 1) This probe must stay side-effect free (logging only).
		// 2) zoomRefresh=1 means cssWidth changed between renders, typically from zoom.
		// 3) do-not-break rule: do not alter cache/render/cancel control flow.
		llog('V2C', 'RT', String(pageNumber), `cssW=${cssWidth} prev=${prevCssWidth ?? 'na'} zrf=${zoomRefresh ? 1 : 0} thumb=${thumbnail ? 1 : 0} T:V2ZM`);

		// 🔍 SEARCH: "pdf-v2 cache hit" - blit cached bitmap instead of re-running PDF.js render
		// CRITICAL: only for full pages (not thumbs); cssWidth mismatch = zoom changed = cache miss
		if (!thumbnail) {
			const hit = cache?.get(pageNumber, cssWidth);
			if (hit) {
				el.width = hit.bitmap.width;
				el.height = hit.bitmap.height;
				el.style.width = cssWidth + 'px';
				el.style.height = hit.cssHeight + 'px';
				const ctx = el.getContext('2d');
				if (ctx) {
					ctx.drawImage(hit.bitmap, 0, 0);
					rendered = true;
					onRendered?.(pageNumber, hit.cssHeight);
					/* LLOG-T:V2CV:start */ llog('V2C', 'RH', String(pageNumber), `cssW=${cssWidth} T:V2CV`); /* LLOG-T:V2CV:end */
				}
				return () => {
					ctrl.abort();
					el.width = 1;
					el.height = 1;
				};
			}
			llog('V2C', 'RMISS', String(pageNumber), `cssW=${cssWidth} thumb=0 T:V2ZM`);
		}

		const startRender = () => {
		/* LLOG-T:V2CV:start */ llog('V2C', 'RE', String(pageNumber), `thumb=${thumbnail} T:V2CV`); /* LLOG-T:V2CV:end */

		(async () => {
			try {
				const page = await pdf.getPage(pageNumber);

				if (ctrl.signal.aborted) {
					page.cleanup?.();
					return;
				}

				const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
				const baseVp = page.getViewport({ scale: 1 });
				const scale = (cssWidth / baseVp.width) * dpr;
				const viewport = page.getViewport({ scale });

				const cssHeight = Math.floor(viewport.height / dpr);

				el.width = Math.floor(viewport.width);
				el.height = Math.floor(viewport.height);
				el.style.width = cssWidth + 'px';
				el.style.height = cssHeight + 'px';

				const ctx = el.getContext('2d');
				if (!ctx || ctrl.signal.aborted) {
					page.cleanup?.();
					return;
				}

				const task = page.render({ canvasContext: ctx, viewport } as any);

				const onAbort = () => task.cancel();
				ctrl.signal.addEventListener('abort', onAbort, { once: true });

				try {
					await task.promise;
					rendered = true;
					if (!thumbnail) cache?.touch(pageNumber, el, cssWidth, cssHeight);
					onRendered?.(pageNumber, cssHeight);
					/* LLOG-T:V2CV:start */ llog('V2C', 'RK', String(pageNumber), `h=${cssHeight} thumb=${thumbnail} T:V2CV`); /* LLOG-T:V2CV:end */
				} catch (e: any) {
					if (e?.name !== 'RenderingCancelledException') {
						/* LLOG-T:V2CV:start */ llog('V2C', 'RF', String(pageNumber), `err=${e?.name} T:V2CV`); /* LLOG-T:V2CV:end */
						console.warn('[pdf-v2-canvas] render error', pageNumber, e);
					}
				} finally {
					ctrl.signal.removeEventListener('abort', onAbort);
					page.cleanup?.();
				}
			} catch (e: any) {
				if (!ctrl.signal.aborted) {
					console.warn('[pdf-v2-canvas] getPage error', pageNumber, e);
				}
			}
		})();
		}; // end startRender

		// 🔍 SEARCH: "pdf-v2 render readiness wait" | "rmiss wait signal" - replace fixed debounce with shared readiness promise
		// CRITICAL for next agent:
		// 1) Await only for full pages; thumbnails stay immediate.
		// 2) Re-check cache after readiness wait before doing foreground render.
		// 3) do-not-break rule: if wait path fails or no hit, always continue to startRender fallback.
		const runWithReadiness = async () => {
			if (!thumbnail && waitForReady) {
				const started = performance.now();
				await waitForReady(pageNumber, cssWidth);
				const waited = Math.round(performance.now() - started);
				llog('V2C', 'RWAIT', String(pageNumber), `ms=${waited} cssW=${cssWidth} mode=ready-signal T:V2ZM`);
				if (ctrl.signal.aborted) return;
				const warmHit = cache?.get(pageNumber, cssWidth);
				if (warmHit) {
					el.width = warmHit.bitmap.width;
					el.height = warmHit.bitmap.height;
					el.style.width = cssWidth + 'px';
					el.style.height = warmHit.cssHeight + 'px';
					const ctx = el.getContext('2d');
					if (ctx) {
						ctx.drawImage(warmHit.bitmap, 0, 0);
						rendered = true;
						onRendered?.(pageNumber, warmHit.cssHeight);
						llog('V2C', 'RH', String(pageNumber), `cssW=${cssWidth} src=prewarm T:V2CV`);
						return;
					}
				}
			}
			startRender();
		};
		void runWithReadiness();

		return () => {
			llog('V2C', 'RCLS', String(pageNumber), `cssW=${cssWidth} rendered=${rendered ? 1 : 0} T:V2ZM`);
			ctrl.abort();
			// 🔍 SEARCH: "pdf-v2 canvas free gpu" - width=1 releases GPU texture memory
			el.width = 1;
			el.height = 1;
		};
	});
</script>

<div
	class={thumbShellClass}
	style={thumbShellStyle}
>
	<canvas
		bind:this={canvas}
		class="block {thumbnail ? 'rounded-sm' : 'shadow-md'} {active && thumbnail
			? 'ring-2 ring-cyan-400 ring-offset-1'
			: ''}"
	></canvas>

	{#if !rendered}
		<div
			class="absolute inset-0 flex items-center justify-center text-xs opacity-25 bg-base-200 {thumbnail
				? 'rounded-sm'
				: ''}"
			aria-hidden="true"
		>
			{pageNumber}
		</div>
	{/if}
</div>
