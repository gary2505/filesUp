<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-viewer.svelte
USED BY: pdf-v2-workspace.svelte
PURPOSE: Main scroll area with virtual page list.
CRITICAL:
  1) All page slots are sized divs (max 1000 cheap DOM nodes).
  2) Canvas only mounts for pages in renderPageSet (max 3 at a time).
  3) IntersectionObserver drives visible page detection — not scroll math.
  4) Scroll direction tracked for ahead-page prioritization.
  5) prefetchPagesIdle called on idle after render window updates.
EVENT FLOW:
  IO fires → update visiblePages → getPageRenderPlan → renderPageSet updated → canvas mounts/unmounts
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { llog } from '$lib/system/logging/llog';
	import PdfV2Canvas from './pdf-v2-canvas.svelte';
	import PdfV2AnnotationOverlay from './pdf-v2-annotation-overlay.svelte';
	import type { PDFDocumentProxy } from '../services/pdf-v2-loader';
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
	import { getPageRenderPlan, getPagePrefetchPlan } from '../services/pdf-v2-render-plan';
	import { prefetchPagesIdle, resetPrefetch } from '../services/pdf-v2-prefetch';
	import { saveLastPage } from '../services/pdf-v2-last-page';
	import { PageViewCache } from '../services/pdf-v2-page-cache';

	// Estimated page height — updated after page 1 renders
	const ESTIMATED_PAGE_HEIGHT = 842; // A4 at 72dpi approx
	const SAVE_DEBOUNCE_MS = 2000;

	interface Props {
		pdf: PDFDocumentProxy;
		numPages: number;
		zoom: number;
		initialPage: number;
		filePath: string;
		pageWidth: number;
		renderEpoch?: number;
		// 🔍 SEARCH: "pdf-v2 viewer page order" - reordered pages from workspace; originalPageNumber drives canvas fetch
		// CRITICAL for next agent: display position (1..N) is used for IO/scroll/heights; originalPageNumber for PDF.js fetch
		pages?: Array<{ originalPageNumber: number }>;
		onCurrentPageChange: (page: number) => void;
		// 🔍 SEARCH: "pdf-v2 render set change" - notifies parent which pages are currently full-rendering
		// CRITICAL for next agent: thumbnails uses this to defer thumb renders until full render finishes
		onRenderSetChange?: (pages: Set<number>) => void;
		// 🔍 SEARCH: "pdf-v2 viewer annotation controller" | "annotation overlay prop"
		controller?: PdfAnnotationController | null;
	}

	let { pdf, numPages, zoom, initialPage, filePath, pageWidth, renderEpoch = 0, pages, onCurrentPageChange, onRenderSetChange, controller = null }: Props =
		$props();

	let scrollEl: HTMLDivElement | null = $state(null);

	// Per-page measured heights (filled as pages render)
	let pageHeights = $state<number[]>(Array(numPages + 1).fill(ESTIMATED_PAGE_HEIGHT));

	// 🔍 SEARCH: "pdf-v2 render set" - max 3 canvases alive at any time
	let visiblePages = $state<number[]>([initialPage]);
	let renderPageSet = $state(new Set<number>([initialPage]));
	let scrollDirection = $state<'down' | 'up'>('down');
	let lastScrollTop = 0;

	let saveTimer: ReturnType<typeof setTimeout> | null = null;
	let currentPage = $state(initialPage);

	// 🔍 SEARCH: "pdf-v2 intersection observer pages" - tracks which pages enter/leave viewport
	let io: IntersectionObserver | null = null;
	const pageEls = new Map<number, HTMLElement>();

	// 🔍 SEARCH: "pdf-v2 page cache instance" - LRU ImageBitmap cache; skips re-render on scroll-back
	// CRITICAL: pageCache is created once per viewer mount (re-created when pdf changes via parent {#if pdf})
	const pageCache = new PageViewCache();
	const visibleSet = new Set<number>([initialPage]);
	let _lastZoomProbe = '';
	let _lastRenderSetProbe = '';
	let _latestRenderEpoch = 0;
	let _coalesceKey: string | null = null;
	let _coalescePendingDisplayPages = new Set<number>();
	let _coalesceFlushPromise: Promise<void> | null = null;
	// 🔍 SEARCH: "pdf-v2 rk batch flush" | "render resize batch commit" - coalesce per-page RK callbacks into one frame commit
	// CRITICAL for next agent:
	// 1) RK callbacks can arrive per-page in separate turns; flush once per frame to avoid staggered reconciliation.
	// 2) Stale entries (epoch/width mismatch) must be dropped at flush time as a second guard.
	// 3) do-not-break rule: keep final write as a single pageHeights assignment.
	let _rkFlushRaf: number | null = null;
	const _rkPendingByPage = new Map<number, { cssHeight: number; sourceWidth: number; sourceEpoch: number }>();

	function getOriginalPageNumber(displayPage: number): number {
		return pages ? (pages[displayPage - 1]?.originalPageNumber ?? displayPage) : displayPage;
	}

	// 🔍 SEARCH: "pdf-v2 visible prewarm" | "zoom width prewarm" - prewarm render cache for current visible/render pages at new width
	// CRITICAL for next agent:
	// 1) Triggered by width/epoch/render-window updates; skips when cache already warm or already in-flight.
	// 2) Keep scope bounded to renderPageSet (max 3) so prewarm cost cannot explode.
	// 3) do-not-break rule: prewarm is opportunistic; foreground render remains fallback.
	$effect(() => {
		void pdf;
		void pageWidth;
		void renderEpoch;
		const renderSetSig = Array.from(renderPageSet).join(',');
		void renderSetSig;
		const targetDisplayPages = Array.from(renderPageSet).slice(0, 3);
		if (targetDisplayPages.length === 0) return;
		const targetPdfPages = targetDisplayPages.map(getOriginalPageNumber);
		llog('V2V', 'CW_PRE', 'viewer', `w=${pageWidth} e=${_latestRenderEpoch} pages=${targetPdfPages.join(',')} T:V2ZM`);
		for (const page of targetPdfPages) {
			void pageCache.prewarm(pdf, page, pageWidth);
		}
	});

	// 🔍 SEARCH: "pdf-v2 canvas readiness wait" | "cache prewarm gate" - shared readiness signal used by canvases after RMISS
	// CRITICAL for next agent:
	// 1) Waits only on active prewarm promise for the exact page+width key.
	// 2) Never throws; canvas always has direct render fallback.
	// 3) do-not-break rule: keep this await lightweight (no extra rendering work here).
	async function waitForRenderReady(pageNumber: number, cssWidth: number): Promise<void> {
		if (cssWidth !== pageWidth) return;
		// 🔍 SEARCH: "pdf-v2 zoom rebuild coalescer" | "visible invalidation batch"
		// CRITICAL for next agent:
		// 1) Collect invalidations across pages for the same zoom epoch/width and flush once.
		// 2) Flush only kicks off prewarm work; UI path must not block on full batch completion.
		// 3) do-not-break rule: if coalescer is unavailable, keep existing per-page wait fallback.
		const key = `${_latestRenderEpoch}:${cssWidth}`;
		if (_coalesceKey !== key) {
			_coalesceKey = key;
			_coalescePendingDisplayPages = new Set<number>();
			_coalesceFlushPromise = null;
		}
		const displayPage = pages ? (pages.findIndex((p) => p.originalPageNumber === pageNumber) + 1) || pageNumber : pageNumber;
		_coalescePendingDisplayPages.add(displayPage);

		if (_coalesceFlushPromise === null) {
			_coalesceFlushPromise = Promise.resolve().then(() => {
				const targetsDisplay = new Set<number>([
					...Array.from(renderPageSet),
					...Array.from(_coalescePendingDisplayPages)
				]);
				_coalescePendingDisplayPages.clear();
				const targetPdfPages = Array.from(targetsDisplay)
					.slice(0, 6)
					.map(getOriginalPageNumber);
				llog('V2V', 'RB_COAL', 'viewer', `w=${cssWidth} e=${_latestRenderEpoch} pages=${targetPdfPages.join(',')} T:V2ZM`);
				for (const p of targetPdfPages) void pageCache.prewarm(pdf, p, cssWidth);
			});
		}

		// 🔍 SEARCH: "pdf-v2 readiness wait cap" | "zoom freeze guard"
		// CRITICAL for next agent:
		// 1) Never block visible page render on long/offscreen prewarm completion.
		// 2) Wait at most MAX_READY_WAIT_MS for page-specific warm hit, then fallback render continues.
		// 3) do-not-break rule: keep cache hit fast-path intact; this only caps wait latency.
		const MAX_READY_WAIT_MS = 90;
		const started = performance.now();
		let timedOut = false;
		await Promise.race([
			pageCache.waitFor(pageNumber, cssWidth),
			new Promise<void>((resolve) => {
				setTimeout(() => {
					timedOut = true;
					resolve();
				}, MAX_READY_WAIT_MS);
			})
		]);
		const waitMs = Math.round(performance.now() - started);
		if (waitMs > 0) llog('V2V', 'CW_WAIT', String(pageNumber), `w=${cssWidth} ms=${waitMs} timeout=${timedOut ? 1 : 0} e=${_latestRenderEpoch} T:V2ZM`);
	}

	$effect(() => {
		_latestRenderEpoch = renderEpoch;
	});

	function updateRenderWindow() {
		const visible = [...visibleSet].sort((a, b) => a - b);
		visiblePages = visible;

		// Current page = middle of visible range
		if (visible.length > 0) {
			const mid = visible[Math.floor(visible.length / 2)];
			if (mid !== currentPage) {
				currentPage = mid;
				onCurrentPageChange(mid);

				// Debounced save last page
				if (saveTimer) clearTimeout(saveTimer);
				saveTimer = setTimeout(() => {
					void saveLastPage(filePath, mid);
				}, SAVE_DEBOUNCE_MS);
			}
		}

		const renderPages = getPageRenderPlan({
			visiblePages: visible,
			direction: scrollDirection,
			totalPages: numPages
		});
		// 🔍 SEARCH: "pdf-v2 render cap" - hard cap 3 canvases regardless of IO visible set size
		// CRITICAL: never exceed 3 — GPU/RAM cost multiplies fast; getPageRenderPlan already slices but enforce here too
		const capped = renderPages.slice(0, 3);
		renderPageSet = new Set(capped);
		onRenderSetChange?.(renderPageSet);
		const renderProbe = `${capped.join(',')}|${currentPage}|${pageWidth}`;
		if (renderProbe !== _lastRenderSetProbe) {
			_lastRenderSetProbe = renderProbe;
			// 🕐 CHANGED: 2026-06-07 00:00 — add render-window probe for zoom refresh diagnosis
			// 🔍 SEARCH: "pdf-v2 render window probe" | "zoom refresh source"
			// CRITICAL for next agent:
			// 1) Log only when render set signature changes to avoid event storms.
			// 2) Keep this probe lightweight (ids/counts only, no large JSON payloads).
			// 3) do-not-break rule: renderPageSet assignment order must remain unchanged.
			llog('V2V', 'RW_SET', 'render', `vis=${visible.join(',')} cap=${capped.join(',')} zoom=${zoom} w=${pageWidth} T:V2ZM`);
		}

		// Idle prefetch next 10 page objects
		const prefetchPages = getPagePrefetchPlan(currentPage, numPages, 10);
		void prefetchPagesIdle(pdf, prefetchPages);
	}

	$effect(() => {
		const probe = `${zoom}|${pageWidth}`;
		if (probe === _lastZoomProbe) return;
		_lastZoomProbe = probe;
		llog('V2V', 'ZW_PROP', 'viewer', `zoom=${zoom} pageWidth=${pageWidth} T:V2ZM`);
	});

	function setupIO() {
		io?.disconnect();
		visibleSet.clear();
		visibleSet.add(initialPage);

		io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					const page = Number((e.target as HTMLElement).dataset.page);
					if (e.isIntersecting) {
						visibleSet.add(page);
					} else {
						visibleSet.delete(page);
					}
				}
				updateRenderWindow();
			},
			{ root: scrollEl, rootMargin: '200px 0px', threshold: 0.01 }
		);

		for (const [, el] of pageEls) {
			io.observe(el);
		}
	}

	function trackScroll() {
		if (!scrollEl) return;
		const newTop = scrollEl.scrollTop;
		scrollDirection = newTop >= lastScrollTop ? 'down' : 'up';
		lastScrollTop = newTop;
	}

	// 🔍 SEARCH: "pdf-v2 viewer keydown" - arrow keys scroll the viewer; prevents P2 from stealing events when viewer is clicked
	// CRITICAL for next agent: viewer div must have tabindex=0 and onclick=focus so keys land here, not P2
	const LINE_PX = 60; // 3 lines of ~20px each
	// 🔍 SEARCH: "pdf-v2 viewer click focus guard" | "annotation overlay keeps focus"
	// CRITICAL for next agent:
	// 1) Clicking the annotation overlay must NOT bounce focus back to the scroll viewer.
	// 2) The overlay needs to keep focus so Escape/Delete shortcuts stay local to the selected annotation.
	// 3) do-not-break rule: non-annotation clicks still focus the viewer so arrow/page keys keep scrolling the PDF.
	function handleViewerClick(e: MouseEvent): void {
		const target = e.target;
		if (target instanceof Element && target.closest('.pdf-annotation-overlay-root')) return;
		scrollEl?.focus({ preventScroll: true });
	}

	function handleViewerKeydown(e: KeyboardEvent) {
		if (!scrollEl) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			e.stopPropagation();
			const delta = e.key === 'ArrowDown' ? LINE_PX : -LINE_PX;
			scrollEl.scrollBy({ top: delta, behavior: 'smooth' });
			//llog('V2V', 'KEY_SCROLL', { key: e.key, delta, scrollTop: scrollEl.scrollTop }, 'viewer arrow key scroll');
		} else if (e.key === 'PageDown') {
			e.preventDefault();
			e.stopPropagation();
			scrollEl.scrollBy({ top: scrollEl.clientHeight * 0.9, behavior: 'smooth' });
		} else if (e.key === 'PageUp') {
			e.preventDefault();
			e.stopPropagation();
			scrollEl.scrollBy({ top: -scrollEl.clientHeight * 0.9, behavior: 'smooth' });
		} else if (e.key === 'Home') {
			e.preventDefault();
			e.stopPropagation();
			scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
			//llog('V2V', 'KEY_HOME', {}, 'viewer Home key — scroll to top');
		} else if (e.key === 'End') {
			e.preventDefault();
			e.stopPropagation();
			scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' });
			//llog('V2V', 'KEY_END', {}, 'viewer End key — scroll to bottom');
		}
	}

	function observePage(el: HTMLElement, page: number) {
		pageEls.set(page, el);
		io?.observe(el);
	}

	// 🔍 SEARCH: "pdf-v2 stale rk guard" | "zoom epoch resize guard" - drop stale height commits from older zoom cycles
	// CRITICAL for next agent:
	// 1) Only accept RK when source epoch matches current render epoch.
	// 2) Width mismatch means stale callback from previous cssWidth; must be ignored.
	// 3) do-not-break rule: accepted commits still update pageHeights exactly as before.
	function onPageRendered(pageNumber: number, cssHeight: number, sourceWidth: number, sourceEpoch: number) {
		if (sourceEpoch !== _latestRenderEpoch || sourceWidth !== pageWidth) {
			llog('V2V', 'RK_DROP', String(pageNumber), `srcE=${sourceEpoch} currE=${_latestRenderEpoch} srcW=${sourceWidth} currW=${pageWidth} T:V2ZM`);
			return;
		}
		if (cssHeight <= 0) return;
		_rkPendingByPage.set(pageNumber, { cssHeight, sourceWidth, sourceEpoch });
		if (_rkFlushRaf !== null) return;
		_rkFlushRaf = requestAnimationFrame(() => {
			_rkFlushRaf = null;
			if (_rkPendingByPage.size === 0) return;
			const next = [...pageHeights];
			let changed = 0;
			for (const [page, pending] of _rkPendingByPage) {
				if (pending.sourceEpoch !== _latestRenderEpoch || pending.sourceWidth !== pageWidth) {
					llog('V2V', 'RK_DROP', String(page), `srcE=${pending.sourceEpoch} currE=${_latestRenderEpoch} srcW=${pending.sourceWidth} currW=${pageWidth} T:V2ZM`);
					continue;
				}
				if (next[page] !== pending.cssHeight) {
					next[page] = pending.cssHeight;
					changed += 1;
				}
			}
			_rkPendingByPage.clear();
			if (changed > 0) {
				pageHeights = next;
				llog('V2V', 'RK_BATCH', 'viewer', `changed=${changed} w=${pageWidth} e=${_latestRenderEpoch} T:V2ZM`);
			}
		});
	}

	// 🔍 SEARCH: "pdf-v2 immediate visible height commit" | "post zoom rk fast path" - sample DOM heights for visible pages immediately after zoom apply
	// CRITICAL for next agent:
	// 1) This is a fast sync path; it does not replace normal canvas RK updates.
	// 2) Only visible pages are sampled to keep cost bounded.
	// 3) do-not-break rule: never mutate renderPageSet or scroll state here.
	export function commitVisiblePageHeightsNow(reason = 'manual') {
		const candidatePages = (visiblePages.length ? visiblePages : [...visibleSet]).slice(0, 6);
		if (candidatePages.length === 0) return;
		let changed = 0;
		const next = [...pageHeights];
		for (const page of candidatePages) {
			const el = pageEls.get(page);
			if (!el) continue;
			const rect = el.getBoundingClientRect();
			const h = Math.max(0, Math.round(rect.height));
			if (h > 0 && next[page] !== h) {
				next[page] = h;
				changed += 1;
			}
		}
		if (changed > 0) {
			pageHeights = next;
			llog('V2V', 'RK_NOW', 'viewer', `changed=${changed} vis=${candidatePages.join(',')} w=${pageWidth} e=${_latestRenderEpoch} why=${reason} T:V2ZM`);
		}
	}

	// 🔍 SEARCH: "pdf-v2 viewer clear cache" - called by workspace after save+reload so stale bitmaps are evicted before new pdf renders
	// CRITICAL: call this before swapping pdf to ensure cache misses on all visible canvases → fresh renders from new pdf
	export function clearCache() {
		llog('V2V', 'VC_CLR', 'cache', 'clearCache called (pdf refresh path) T:V2ZM');
		pageCache.clear();
	}

	// Scroll to a specific page by summing heights
	export function scrollToPage(page: number) {
		if (!scrollEl) return;
		let top = 0;
		for (let i = 1; i < page; i++) {
			top += (pageHeights[i] ?? ESTIMATED_PAGE_HEIGHT) + 16; // 16 = gap
		}
		scrollEl.scrollTop = top;
	}

	onMount(() => {
		// 🔍 SEARCH: "pdf-v2 eager render on mount" - kick off initial page render immediately, before IO fires
		// CRITICAL for next agent: without this, first RE waits ~130ms for IO async callback; this cuts it to ~0ms
		visibleSet.clear();
		visibleSet.add(initialPage);
		updateRenderWindow();

		setupIO();
		// Scroll to initial page after mount; also auto-focus so arrow keys work immediately
		requestAnimationFrame(() => {
			if (initialPage > 1) scrollToPage(initialPage);
			// 🔍 SEARCH: "pdf-v2 viewer auto-focus" - focus on mount so Up/Down keys work without clicking viewer first
			scrollEl?.focus({ preventScroll: true });
			//llog('V2V', 'AUTO_FOCUS', { initialPage }, 'viewer auto-focused on mount');
		});
	});

	onDestroy(() => {
		io?.disconnect();
		resetPrefetch();
		pageCache.clear();
		if (saveTimer) clearTimeout(saveTimer);
		if (_rkFlushRaf !== null) cancelAnimationFrame(_rkFlushRaf);
		_rkFlushRaf = null;
		_rkPendingByPage.clear();
	});

	// Re-setup IO when pdf or numPages change
	$effect(() => {
		void pdf;
		void numPages;
		void renderEpoch;
		llog('V2V', 'IO_RST', 'viewer', `numPages=${numPages} zoom=${zoom} T:V2ZM`);
		setupIO();
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={scrollEl}
	class="flex-1 overflow-y-auto overflow-x-auto bg-base-300 h-full outline-none"
	tabindex="0"
	onscroll={trackScroll}
	onclick={handleViewerClick}
	onkeydown={handleViewerKeydown}
>
	<!-- All page slots — cheap divs, canvas only for renderPageSet -->
	<div class="flex flex-col items-center py-4 gap-4">
		{#each Array.from({ length: numPages }, (_, i) => i + 1) as page (page)}
			{@const ph = pageHeights[page] ?? ESTIMATED_PAGE_HEIGHT}
			{@const origPage = getOriginalPageNumber(page)}
			<div
				data-page={page}
				use:observePage={page}
				style={`width:${pageWidth}px; min-height:${ph}px;`}
				class="relative bg-white shadow-lg"
			>
				{#if renderPageSet.has(page)}
					<!-- 🔍 SEARCH: "pdf-v2 canvas gate" - only 1-3 canvases alive at any time -->
					<PdfV2Canvas
						{pdf}
						pageNumber={origPage}
						cssWidth={pageWidth}
						onRendered={(_, h) => onPageRendered(page, h, pageWidth, renderEpoch)}
						cache={pageCache}
						waitForReady={waitForRenderReady}
					/>
				{:else}
					<!-- Placeholder — sized div, no canvas, no GPU cost -->
					<div
						class="flex items-center justify-center text-xs opacity-20 select-none"
						style={`width:${pageWidth}px; height:${ph}px;`}
					>
						{page}
					</div>
				{/if}
				<!-- 🔍 SEARCH: "pdf-v2 annotation overlay mount" | "per-page annotation layer" -->
				<!-- CRITICAL for next agent: overlay mounted on every page slot (not just rendered ones) so annotations persist when page scrolls out of renderPageSet -->
				{#if controller}
					<PdfV2AnnotationOverlay
						{controller}
						pageNumber={page}
						pageWidthPx={pageWidth}
						pageHeightPx={pageHeights[page] ?? ESTIMATED_PAGE_HEIGHT}
					/>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	/* Custom action for use:observePage */
	div[data-page] {
		contain: layout;
	}
</style>
