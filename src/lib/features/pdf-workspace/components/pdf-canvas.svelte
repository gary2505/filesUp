<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/features/pdf-workspace/components/pdf-canvas.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/features/pdf-workspace/pdf-workspace.svelte

PURPOSE:
  PDF viewing surface for the workspace.
  Currently hosts the existing browser PDF renderer while the workspace shell is introduced.

TRIGGER:
  - Mounted inside PdfWorkspace for PDF previews

CRITICAL:
  - Single swap point for future pdf.js rendering
  - Keep sizing and overflow behavior stable for P3 preview layout
═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { llog, clearLlog } from '$lib/system/logging/llog';
  import PdfAnnotationLayer from './pdf-annotation-layer.svelte';
  import { getSetting, setSetting } from '$lib/features/settings/settings';
  import {
	extractPdfPageFormFields,
	extractPdfPageTextSnapshot,
    loadPdfDocument,
    renderPdfPage,
    startRenderPdfPage,
    resolvePdfScale,
    stripPdfViewerHash,
    type LoadedPdfDocument,
	type PdfPageFormField,
	type PdfPageTextSnapshot
  } from '../services/pdf-renderer';
  import type { PdfAnnotation, PdfAnnotationTool } from '../types/pdf-annotations';

  interface Props {
    srcUrl: string;
    zoomHash?: string;
    onPageCountChange?: (pageCount: number) => void;
	selectedPage?: number;
	annotationTool?: PdfAnnotationTool;
  annotationColor?: string;
  annotationStrokeWidth?: number;
	annotations?: PdfAnnotation[];
  formValues?: Record<string, string | boolean | string[]>;
  selectedAnnotationId?: string | null;
	onSelectPage?: (pageNumber: number) => void;
  onSelectAnnotation?: (annotationId: string | null) => void;
	onAddAnnotation?: (annotation: Omit<PdfAnnotation, 'id'>) => void;
  onUpdateAnnotation?: (annotationId: string, updates: Partial<Omit<PdfAnnotation, 'id' | 'pageNumber'>>) => void;
	onDeleteAnnotation?: (annotationId: string) => void;
  onFormFieldsChange?: (fields: PdfPageFormField[]) => void;
  onFormValueChange?: (fieldId: string, value: string | boolean | string[]) => void;
  onSignatureFieldRequest?: (field: PdfPageFormField) => void;
  pageImageExportRequestId?: number;
  pageImageExportPage?: number;
  onPageImageExport?: (result: { requestId: number; pageNumber: number; base64Data?: string; error?: string }) => void;
  searchQuery?: string;
  searchMatches?: Record<number, number>;
	activeSearchHitIndex?: number;
	onSearchStateChange?: (state: { matches: Record<number, number>; hitPages: number[] }) => void;
  onCurrentPageChange?: (pageNumber: number) => void;
  }

  // 🔍 SEARCH: "PdfPageView status" — lifecycle state for lazy render, cancel, virtual DOM
  type PdfPageRenderStatus = 'idle' | 'queued' | 'rendering' | 'rendered' | 'error';
  type PdfPageView = {
    pageNumber: number;
    width: number;
    height: number;
    status: PdfPageRenderStatus;
    renderedZoom?: string; // zoom hash at last successful render — used by skip guard (Rule 11)
    renderHandle?: { cancel: () => void };
  };

  type PdfRenderRequest = {
    signature: string;
    documentHandle: LoadedPdfDocument;
    containerWidth: number;
    containerHeight: number;
    zoomHash: string;
    pageNumbers: number[];       // canvased pages at request creation time (for initial render)
    allWindowPageNums: number[]; // full render window (stable signature base + cleanup pass target)
  };

  type PdfSearchHighlightRect = {
    x: number;
    y: number;
    width: number;
    height: number;
  };

	type PdfSearchHit = {
		hitIndex: number;
		rects: PdfSearchHighlightRect[];
	};

  let {
    srcUrl,
    zoomHash = 'page-fit',
    onPageCountChange,
	selectedPage = 1,
	annotationTool = 'none',
  annotationColor = '#fde047',
  annotationStrokeWidth = 0.006,
	annotations = [],
  formValues = {},
  selectedAnnotationId = null,
	onSelectPage,
  onSelectAnnotation,
	onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onFormFieldsChange,
  onFormValueChange,
  onSignatureFieldRequest,
  pageImageExportRequestId = 0,
	pageImageExportPage = 1,
	onPageImageExport,
  searchQuery = '',
  searchMatches = {},
  activeSearchHitIndex = 0,
  onSearchStateChange,
  onCurrentPageChange
  }: Props = $props();

  let viewportEl: HTMLDivElement | null = $state(null);
  let pageViews = $state<PdfPageView[]>([]);
  let errorMessage = $state<string | null>(null);
  let isLoading = $state(true);
  let isRendering = $state(false);
  let loadedDocument: LoadedPdfDocument | null = $state(null);
  let hasCompletedInitialRender = $state(false);
  let pendingVisibilityRefresh = $state(false);
  let renderTick = $state(0);
  let renderRequest = $state<PdfRenderRequest | null>(null);
  // 🔍 SEARCH: "pdf currentPageNumber" - most-visible page tracked by IO; drives last-page save (Rule 14-16)
  let currentPageNumber = $state(1);
  let savePageTimer: ReturnType<typeof setTimeout> | null = null;

  // 🔍 SEARCH: "pdf last page settings key" - per-file key (filename only) for restoring scroll position
  function getPdfLastPageKey(url: string): string {
    const name = url.split('/').pop()?.split('?')[0] ?? url;
    return name; // used as key in pdfLastPages map
  }

  const canvasByPage = new Map<number, HTMLCanvasElement>();
  // 🔍 SEARCH: "pdf docUrl derived" - strips zoom hash from srcUrl so load $effect only fires when the actual document changes, not on every zoom preset change
  // CRITICAL for next agent: do NOT read srcUrl directly in the load $effect — that re-triggers a full reload on every zoom change.
  const docUrl = $derived(stripPdfViewerHash(srcUrl));
  let loadSeq = 0;
  let renderSeq = 0;       // incremented by runner only; planner uses renderSeq+1 as rseq in logs
  let ffSeqCounter = 0;  // 🔍 SEARCH: "pdf FA seq counter" - separate from renderSeq so FA increments don't skew planner rseq in llog
  let tsSeqCounter = 0;  // 🔍 SEARCH: "pdf TS seq counter" - separate from renderSeq so TS increments don't skew planner rseq in llog
  // 🔍 SEARCH: "pdf canvas mount tick" - increments when a canvas registers so planner can react to new canvases after RF
  // CRITICAL for next agent: must be $state so the planner $effect tracks it as a dep; plain let would not retrigger the planner
  let canvasMountTick = $state(0);
  let resizeObserver: ResizeObserver | null = null;
  let resizeRaf: ReturnType<typeof setTimeout> | number = 0;
  const sectionByPage = new Map<number, HTMLElement>();
  // 🔍 SEARCH: "pdf IntersectionObserver lazy render" - only renders pages visible in viewport ± buffer
  // CRITICAL for next agent: visiblePageNums is a plain Set mutated SYNCHRONOUSLY in the IO callback; it is NOT $state and does not trigger effects.
  // CRITICAL for next agent: stableVisiblePageNums is the $state snapshot the planner + mountedPageNums must read; it only updates via the flush effect when !isRendering.
  // CRITICAL for next agent: Do NOT let the planner read visiblePageNums directly — renderTick reruns from ResizeObserver would see a different window mid-render and cancel the active pass.
  const pageBySection = new WeakMap<HTMLElement, number>();
  let visiblePageNums: Set<number> = new Set();
  // 🔍 SEARCH: "pdf stableVisiblePageNums" | "pdf visibility snapshot" - stable reactive snapshot published only when !isRendering so render signatures stay constant during a pass
  // CRITICAL for next agent:
  // 1) Initialized with Set([1]) so page 1 renders before the first IO batch fires.
  // 2) Only the flush $effect below may write this; never write it from IO or it defeats the guard.
  // 3) Do-not-break rule: if you bypass this and read visiblePageNums directly in the planner, the ResizeObserver 150ms debounce will produce RS→RC churn for every mounted PDF.
  let stableVisiblePageNums = $state<Set<number>>(new Set([1]));
  let visibilityVersion = $state(0);
  let visibilityObserver: IntersectionObserver | null = null;
  let visibilityDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  const pageTextCache = new Map<number, PdfPageTextSnapshot>();
  const pageFormFieldCache = new Map<number, PdfPageFormField[]>();
  let textCacheVersion = $state(0);
  let formFieldCacheVersion = $state(0);
  // 🔍 SEARCH: "pdf form field reactive snapshot" - derives a page-indexed form field map so the template stays reactive to incremental extraction without calling the parent callback synchronously.
  // CRITICAL for next agent:
  // 1) formFieldCacheVersion gates re-derivation so the snapshot updates exactly when a new page's fields are cached.
  // 2) Do not replace this with direct pageFormFieldCache reads in the template — the Map itself is not $state.
  // 3) Do-not-break rule: this derived must never call onFormFieldsChange — that call belongs in the async body only.
  const cachedFormFieldsByPage = $derived.by(() => {
    void formFieldCacheVersion;
    return new Map(pageFormFieldCache);
  });
  let searchHighlights = $state<Record<number, PdfSearchHit[]>>({});
	const searchHitElementByIndex = new Map<number, HTMLElement>();

  const LARGE_PDF_VIRTUALIZATION_THRESHOLD = 10;
  const SMALL_PDF_RENDER_BUFFER = 5;
  const LARGE_PDF_RENDER_BUFFER = 3;
  const PDF_RENDER_CONCURRENCY = 2;
  const PDF_BACKGROUND_SCAN_YIELD_EVERY = 3;

  // 🔍 SEARCH: "pdf page skeleton fallback dims" - first rendered page dimensions used as placeholder size for unrendered pages
  // CRITICAL for next agent: use firstPageW/firstPageH as fallback so skeleton matches real page size instead of 1x1px
  const firstPageW = $derived(pageViews.find((p) => p.width > 0)?.width ?? 0);
  const firstPageH = $derived(pageViews.find((p) => p.height > 0)?.height ?? 0);

  // 🔍 SEARCH: "pdf canvas virtualization" - only mount canvases for visible ±10 pages for PDFs above the large-file threshold
  // CRITICAL for next agent:
  // 1) Pages outside mountedPageNums get a plain div placeholder sized to page.width/height (no canvas, no annotations).
  // 2) When a page re-enters the virtual window its canvas mounts fresh — registerCanvas resets status to 'idle' so it re-renders.
  // 3) Virtualization now activates for PDFs with >10 pages; small PDFs keep all canvases mounted.
  const CANVAS_VIRTUAL_BUFFER = 10;
  const mountedPageNums = $derived.by(() => {
    const total = pageViews.length;
    if (total <= LARGE_PDF_VIRTUALIZATION_THRESHOLD) return null; // null = all pages mounted (no virtualization)
    const visible = stableVisiblePageNums; // 🔍 SEARCH: "pdf mountedPageNums stable" - reads stable snapshot so canvas mount window doesn't thrash during active render
    if (visible.size === 0) return new Set([1, 2, 3]);
    const sorted = [...visible].sort((a, b) => a - b);
    const lo = Math.max(1, (sorted[0] ?? 1) - CANVAS_VIRTUAL_BUFFER);
    const hi = Math.min(total, (sorted[sorted.length - 1] ?? 1) + CANVAS_VIRTUAL_BUFFER);
    const result = new Set<number>();
    for (let i = lo; i <= hi; i++) result.add(i);
    return result;
  });

  /**
   * What: Yields back to the browser between non-critical PDF background work chunks.
   * Why: Large PDFs can have hundreds of pages, so scans must not monopolize the main thread.
   * Input: None.
   * Output: Promise that resolves on the next task turn.
   * Side effects: Allows pending UI work and scroll/paint updates to run first.
   */
  function yieldPdfBackgroundWork(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  /**
   * What: Builds the currently relevant page window for rendering based on visibility plus a small buffer.
   * Why: Large PDFs must render only the visible neighborhood instead of the entire document.
   * Input: Snapshot of all page views.
   * Output: Ordered page views that belong to the active render window.
   * Side effects: None.
   */
  function getPdfRenderWindow(allViews: PdfPageView[]): PdfPageView[] {
    const visible = stableVisiblePageNums; // 🔍 SEARCH: "pdf render window stable" - reads stableVisiblePageNums not live visiblePageNums
    if (visible.size === 0) return allViews.slice(0, 1); // first load: render page 1 before IO fires
    const sorted = [...visible].sort((a, b) => a - b);
    const lazyBuffer = allViews.length > LARGE_PDF_VIRTUALIZATION_THRESHOLD
      ? LARGE_PDF_RENDER_BUFFER
      : SMALL_PDF_RENDER_BUFFER;
    const lo = Math.max(1, (sorted[0] ?? 1) - lazyBuffer);
    const hi = Math.min(allViews.length, (sorted[sorted.length - 1] ?? 1) + lazyBuffer);
    return allViews.filter((pageView) => pageView.pageNumber >= lo && pageView.pageNumber <= hi);
  }

  /**
   * What: Orders page numbers so the current visible focus renders/scans first and the rest trail behind.
   * Why: First useful content should appear before expensive background work on deep documents.
   * Input: Page numbers that still need work.
   * Output: Stable prioritized page number list.
   * Side effects: None.
   */
  function prioritizePdfPageNumbers(pageNumbers: number[]): number[] {
    if (pageNumbers.length <= 1) return pageNumbers;
    const focus = currentPageNumber > 0 ? currentPageNumber : 1;
    return [...pageNumbers].sort((left, right) => {
      if (left === 1 && right !== 1) return -1;
      if (right === 1 && left !== 1) return 1;
      const leftDelta = Math.abs(left - focus);
      const rightDelta = Math.abs(right - focus);
      return leftDelta === rightDelta ? left - right : leftDelta - rightDelta;
    });
  }

  /**
   * What: Builds a scan order that favors the currently visible/focused pages before the rest.
   * Why: Text/form extraction should help the current reading window first instead of brute-forcing all pages in order.
   * Input: Full page number list.
   * Output: Prioritized page number sequence for background extraction.
   * Side effects: None.
   */
  function getPdfPriorityScanOrder(pageNumbers: number[]): number[] {
    const prioritized = new Set<number>();
    const pushPage = (pageNumber: number) => {
      if (pageNumber >= 1 && pageNumber <= pageNumbers.length) prioritized.add(pageNumber);
    };
    const visible = [...stableVisiblePageNums].sort((a, b) => a - b);
    if (visible.length > 0) {
      const lo = Math.max(1, (visible[0] ?? 1) - 2);
      const hi = Math.min(pageNumbers.length, (visible[visible.length - 1] ?? 1) + 2);
      for (let pageNumber = lo; pageNumber <= hi; pageNumber += 1) pushPage(pageNumber);
    } else {
      const focus = currentPageNumber > 0 ? currentPageNumber : 1;
      for (let pageNumber = Math.max(1, focus - 2); pageNumber <= Math.min(pageNumbers.length, focus + 2); pageNumber += 1) {
        pushPage(pageNumber);
      }
    }
    for (const pageNumber of prioritizePdfPageNumbers(pageNumbers)) pushPage(pageNumber);
    return [...prioritized];
  }

  /**
   * What: Renders one PDF page into its mounted canvas for the active request.
   * Why: The render runner needs a cancellable, page-scoped unit of work to support bounded concurrency.
   * Input: Active render request, page number, and shared cancel-handle map.
   * Output: Promise that resolves after the page finishes rendering or is skipped.
   * Side effects: Mutates pageView status/size, touches canvas pixels, and registers cancel callbacks.
   */
  async function renderPdfRequestPage(
    request: PdfRenderRequest,
    pageNumber: number,
    activeRenderCancels: Map<number, () => void>,
    currentRenderSeq: number,
    isCancelled: () => boolean
  ): Promise<boolean> {
    const pageView = untrack(() => pageViews.find((candidate) => candidate.pageNumber === pageNumber));
    if (!pageView) return false;

    const canvas = canvasByPage.get(pageNumber);
    if (!canvas) return false;

    // 🔍 SEARCH: "pdf skip-guard untrack" - MUST use untrack: pageView.status/.renderedZoom are $state props; reading them in the sync preamble of renderPdfRequestPage (called before the first await in the runner IIFE) adds them as deps of the runner $effect. When pageView.status later changes to 'rendered' (from async context), Svelte re-runs the runner → phantom RC+RS churn.
    if (untrack(() => pageView.status === 'rendered' && pageView.renderedZoom === request.zoomHash)) return false;

    pageView.status = 'rendering';
    logPC('PS', `rseq=${currentRenderSeq} p=${pageNumber} rendering`); // T:PDF12 page-status — diagnose render churn
    const getPageStartedAt = performance.now();
    const page = await request.documentHandle.document.getPage(pageNumber);
    const getPageDt = Math.round(performance.now() - getPageStartedAt);
    if (getPageDt > 100) logPC('GP', `rseq=${currentRenderSeq} p=${pageNumber} dt=${getPageDt}ms`); // T:PDF12 getPage slow
    if (isCancelled()) {
      page.cleanup();
      return false;
    }

    const scale = resolvePdfScale(page, request.containerWidth, request.containerHeight, request.zoomHash);
    const renderHandle = startRenderPdfPage(page, canvas, scale);
    activeRenderCancels.set(pageNumber, renderHandle.cancel);
    try {
      const rendered = await renderHandle.result;
      activeRenderCancels.delete(pageNumber);
      if (isCancelled()) {
        page.cleanup();
        return false;
      }
      pageView.width = rendered.width;
      pageView.height = rendered.height;
      // 🔍 SEARCH: "pdf pageView status rendered" - mark page rendered so skip guard works on next re-render (Rule 6)
      // CRITICAL for next agent:
      // 1) Width/height and renderedZoom must update together so repeated requests can be skipped safely.
      // 2) Do not leave pages stuck at "rendering" after success or later requests will mis-detect dirty work.
      // 3) Page 1 keeps first-paint priority so the viewer becomes useful quickly on large PDFs.
      pageView.status = 'rendered';
      pageView.renderedZoom = request.zoomHash;
      hasCompletedInitialRender = true;
      logPC('PS', `rseq=${currentRenderSeq} p=${pageNumber} rendered`); // T:PDF12 page-status

      if (pageNumber === 1) performance.mark('pdf-first-rendered'); // Rule 17
      return true;
    } catch (error) {
      activeRenderCancels.delete(pageNumber);
      if (isCancelled()) {
        page.cleanup();
        return false;
      }
      pageView.status = 'error';
      throw error;
    } finally {
      page.cleanup();
    }
  }

  /* LLOG-T:PDF12:start */
  let _logPCFile = '';
  let _llogSeq = 0; // 🔍 SEARCH: "pdf llog seq" - monotonic counter per logPC call; gaps in llog output confirm IPC drops
  function logPC(ev: string, n: string, ctx?: string) { const _u = ctx ?? docUrl ?? ''; const _f = (_u.split('/').pop()?.split('?')[0] ?? _u).slice(-32); const _c = _f !== _logPCFile ? (_logPCFile = _f, _f) : '-'; llog('PC', ev, _c, `T:PDF12 s=${++_llogSeq} ${n}`); }
  function resetLogPC() { clearLlog(); _logPCFile = ''; _llogSeq = 0; }
  /* LLOG-T:PDF12:end */

  function formFieldStyle(field: PdfPageFormField): string {
    return [
      `left:${field.x * 100}%`,
      `top:${field.y * 100}%`,
      `width:${field.width * 100}%`,
      `height:${field.height * 100}%`
    ].join(';');
  }

  function getRenderedFormFieldValue(field: PdfPageFormField): string | boolean | string[] {
    const storedValue = formValues[field.id];
    if (field.kind === 'checkbox') {
      return typeof storedValue === 'boolean' ? storedValue : Boolean(field.checked);
    }
  if (field.kind === 'choice' && field.multiSelect) {
    if (Array.isArray(storedValue)) {
      return storedValue.filter((entry): entry is string => typeof entry === 'string');
    }
    if (Array.isArray(field.value)) {
      return field.value;
    }
    return typeof storedValue === 'string' && storedValue ? [storedValue] : [];
  }
    return typeof storedValue === 'string' ? storedValue : field.value ?? '';
  }

  function isRenderedRadioChecked(field: PdfPageFormField): boolean {
	if (field.kind !== 'radio') return false;
	return String(getRenderedFormFieldValue(field)) === (field.buttonValue ?? '');
  }

  // 🔍 SEARCH: "pdf choice widget selection" - resolves the current selected export values for choice widgets, including multi-select list boxes.
  // CRITICAL for next agent:
  // 1) Multi-select values stay as string arrays so DOM option selection can be driven without lossy joins.
  // 2) Single-select choice widgets still normalize down to a one-item array for simpler selection checks.
  // 3) Do-not-break rule: never coerce checkbox/radio state through this helper or widget types will bleed together.
  function getRenderedChoiceValues(field: PdfPageFormField): string[] {
    if (field.kind !== 'choice') return [];
    const renderedValue = getRenderedFormFieldValue(field);
    if (Array.isArray(renderedValue)) return renderedValue;
    return typeof renderedValue === 'string' && renderedValue ? [renderedValue] : [];
  }

  function isRenderedChoiceSelected(field: PdfPageFormField, optionValue: string): boolean {
    return getRenderedChoiceValues(field).includes(optionValue);
  }

  function getSignatureFieldLabel(field: PdfPageFormField): string {
    if (field.kind !== 'signature') return 'Sign here';
    const value = Array.isArray(field.value) ? field.value[0] : field.value;
    if (typeof value === 'string' && value.trim()) {
      return 'Signed';
    }
    return field.readOnly ? 'Signature field' : 'Sign here';
  }

  function boxStyle(box: PdfSearchHighlightRect): string {
    return [
      `left:${box.x * 100}%`,
      `top:${box.y * 100}%`,
      `width:${box.width * 100}%`,
      `height:${box.height * 100}%`
    ].join(';');
  }

  function registerSearchHit(node: HTMLElement, hitIndex: number) {
    if (hitIndex >= 0) {
      searchHitElementByIndex.set(hitIndex, node);
    }
    return {
      update(nextHitIndex: number) {
        if (hitIndex >= 0) {
          searchHitElementByIndex.delete(hitIndex);
        }
        hitIndex = nextHitIndex;
        if (hitIndex >= 0) {
          searchHitElementByIndex.set(hitIndex, node);
        }
      },
      destroy() {
        if (hitIndex >= 0) {
          searchHitElementByIndex.delete(hitIndex);
        }
      }
    };
  }

  // 🔍 SEARCH: "pdf queueRender debounce" - 150ms coalesces resize bursts; longer than RAF to prevent rseq=1 cancel from ResizeObserver firing after loadedDocument change
  // CRITICAL for next agent: do NOT shorten below 100ms — ResizeObserver fires 80-100ms after load; RAF (~16ms) was too short
  function queueRender(): void {
    clearTimeout(resizeRaf);
    resizeRaf = setTimeout(() => {
      renderTick += 1;
      logPC('RZ', `tick=${renderTick} rendering=${isRendering}`); // T:PDF12 resize-triggered replan — diagnose 10s CPU spike
    }, 150) as unknown as number;
  }

  async function replaceLoadedDocument(nextDocument: LoadedPdfDocument | null): Promise<void> {
    const previousDocument = loadedDocument;
    loadedDocument = nextDocument;
    if (!previousDocument || previousDocument === nextDocument) return;
    await previousDocument.destroy();
  }

  // 🔍 SEARCH: "pdf registerCanvas action" - registers canvas in map; NO queueRender on mount (render $effect fires from loadedDocument change)
  // CRITICAL for next agent:
  // 1) Do NOT add queueRender() back to the initial mount — it causes double render (rseq cancel) on every load.
  // 2) queueRender() is only needed in update() for virtual-scroll page-number swaps.
  // 3) Render effect finds canvases in canvasByPage because DOM mutations run before effects during await tick().
  function registerCanvas(node: HTMLCanvasElement, pageNumber: number) {
    canvasByPage.set(pageNumber, node);
    canvasMountTick += 1; // 🔍 SEARCH: "pdf canvas mount tick signal" - notify planner that a new canvas is available; planner uses this to re-render pages mounted after RF
    // Reset status on (re)mount — canvas is blank so rendered-skip guard must not fire for this page
    const pv = untrack(() => pageViews.find(p => p.pageNumber === pageNumber));
    if (pv && pv.status === 'rendered') { pv.status = 'idle'; pv.renderedZoom = undefined; }
    return {
      update(nextPageNumber: number) {
        canvasByPage.delete(pageNumber);
        pageNumber = nextPageNumber;
        canvasByPage.set(pageNumber, node);
        queueRender(); // re-render when page slot changes (virtual scroll)
      },
      destroy() {
        canvasByPage.delete(pageNumber);
      }
    };
  }

  function registerPageSection(node: HTMLElement, pageNumber: number) {
    sectionByPage.set(pageNumber, node);
    pageBySection.set(node, pageNumber);
    visibilityObserver?.observe(node);
    return {
      destroy() {
        sectionByPage.delete(pageNumber);
        visibilityObserver?.unobserve(node);
        visiblePageNums.delete(pageNumber);
      }
    };
  }

  // 🔍 SEARCH: "pdf selected page scroll guard" | "pdf passive sync loop" - only programmatic selection jumps should scroll the main PDF viewport
  // CRITICAL for next agent:
  // 1) selectedPage can mirror the IO-derived currentPageNumber; when they already match, scrolling again creates a feedback loop.
  // 2) Explicit nav still works because selectedPage differs from currentPageNumber until the viewport catches up.
  // 3) Do-not-break rule: keep the equality guard or passive page-sync will restart render/visibility churn on large PDFs.
  $effect(() => {
    const currentSelectedPage = selectedPage;
    const section = sectionByPage.get(currentSelectedPage);
    if (!section || currentSelectedPage === currentPageNumber) return;
    section.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // 🔍 SEARCH: "pdf canvas image export" - exports the rendered page canvas as PNG base64 for Convert actions without involving the backend renderer again
  // CRITICAL for next agent:
  // 1) This exports the rendered page canvas only; overlay DOM (search/annotation boxes) is not burned into the PNG.
  // 2) Request IDs prevent stale exports from older user actions from being handled as current output.
  // 3) Do-not-break rule: export failures must report through the callback instead of throwing into the component lifecycle.
  $effect(() => {
    const requestId = pageImageExportRequestId;
    const pageNumber = pageImageExportPage;
    if (!requestId || pageNumber <= 0) return;
    const canvas = canvasByPage.get(pageNumber);
    if (!canvas) {
      onPageImageExport?.({ requestId, pageNumber, error: 'Page canvas is not ready yet' });
      return;
    }

    try {
      const dataUrl = canvas.toDataURL('image/png');
      const base64Data = dataUrl.split(',')[1] ?? '';
      if (!base64Data) {
        onPageImageExport?.({ requestId, pageNumber, error: 'Could not encode page image' });
        return;
      }
      onPageImageExport?.({ requestId, pageNumber, base64Data });
    } catch (error) {
      onPageImageExport?.({
        requestId,
        pageNumber,
        error: error instanceof Error ? error.message : 'Could not export page image'
      });
    }
  });

	$effect(() => {
		const currentHitIndex = activeSearchHitIndex;
		const activeHitEl = searchHitElementByIndex.get(currentHitIndex);
		if (!activeHitEl) return;
		activeHitEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

  $effect(() => {
    const host = viewportEl;
    if (!host || typeof ResizeObserver === 'undefined') return;

    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(() => {
      queueRender();
    });
    resizeObserver.observe(host);

    return () => {
      resizeObserver?.disconnect();
      resizeObserver = null;
    };
  });

  // 🔍 SEARCH: "pdf IntersectionObserver lazy render" - fires when pages scroll into viewport, triggers incremental render
  // CRITICAL for next agent: rootMargin pre-renders pages before they're fully visible; visibilityVersion is only bumped after debounce + render settle
  $effect(() => {
    const host = viewportEl;
    if (!host || typeof IntersectionObserver === 'undefined') return;

    visibilityObserver?.disconnect();
    visibilityObserver = new IntersectionObserver(
      (entries) => {
        let changed = false;
        // 🔍 SEARCH: "pdf IO most-visible page" - track page with highest intersection ratio as currentPageNumber (Rule 14)
        let maxRatio = 0;
        let mostVisible = 0;
        for (const entry of entries) {
          const pageNum = pageBySection.get(entry.target as HTMLElement);
          if (pageNum === undefined) continue;
          if (entry.isIntersecting) {
            if (!visiblePageNums.has(pageNum)) { visiblePageNums.add(pageNum); changed = true; }
            if (entry.intersectionRatio > maxRatio) { maxRatio = entry.intersectionRatio; mostVisible = pageNum; }
          } else {
            if (visiblePageNums.has(pageNum)) { visiblePageNums.delete(pageNum); changed = true; }
          }
        }
        // Update currentPageNumber + debounce-save to localStorage (Rules 14-16)
        if (mostVisible > 0 && mostVisible !== currentPageNumber) {
          currentPageNumber = mostVisible;
          logPC('IO', `page=${mostVisible}`); // T:PDF12 IO page change — diagnose FA restart churn
          onCurrentPageChange?.(mostVisible);
          if (savePageTimer) clearTimeout(savePageTimer);
          const urlToSave = docUrl ?? '';
          savePageTimer = setTimeout(() => {
            if (urlToSave) {
              const key = getPdfLastPageKey(urlToSave);
              void getSetting<Record<string, number>>('pdfLastPages', {}).then((map) => {
                void setSetting('pdfLastPages', { ...map, [key]: currentPageNumber });
              }).catch(() => {});
            }
          }, 3000);
        }
        // 🔍 SEARCH: "pdf visibility debounce" | "isRendering IO guard" - delays IO re-render: 500ms while rendering (let current render finish), 60ms at rest (user scroll)
        // CRITICAL for next agent:
        // 1) visiblePageNums still updates synchronously, but visibilityVersion is armed only after debounce so startup IO jitter coalesces.
        // 2) pendingVisibilityRefresh lets the latest visible set wait until the current render fully settles.
        // 3) Do NOT bypass the pending+flush path or startup observe() churn will reintroduce RS/RC storms.
        if (changed) {
          if (visibilityDebounceTimer) clearTimeout(visibilityDebounceTimer);
          visibilityDebounceTimer = setTimeout(() => {
            visibilityDebounceTimer = null;
            pendingVisibilityRefresh = true;
          }, 60);
        }
      },
      { root: host, rootMargin: '600px 0px' }
    );
    for (const section of sectionByPage.values()) {
      visibilityObserver.observe(section);
    }
    return () => {
      visibilityObserver?.disconnect();
      visibilityObserver = null;
      visiblePageNums = new Set();
      stableVisiblePageNums = new Set([1]);
      pendingVisibilityRefresh = false;
      if (visibilityDebounceTimer) { clearTimeout(visibilityDebounceTimer); visibilityDebounceTimer = null; }
    };
  });

  // 🔍 SEARCH: "pdf visibility refresh flush" | "pdf pendingVisibilityRefresh" - publishes the stable visibility snapshot only when no render is active
  // CRITICAL for next agent:
  // 1) This is the ONLY writer of stableVisiblePageNums and visibilityVersion after load.
  // 2) The `!isRendering` guard is what prevents RS→RC churn: IO can keep mutating visiblePageNums freely, but the planner only sees the new window after the current pass completes.
  // 3) Do-not-break rule: never bump visibilityVersion or write stableVisiblePageNums outside this effect or the render-stability contract breaks.
  $effect(() => {
    const renderActive = isRendering;
    const hasPendingRefresh = pendingVisibilityRefresh;
    if (renderActive || !hasPendingRefresh) return;
    pendingVisibilityRefresh = false;
    stableVisiblePageNums = new Set(visiblePageNums);
    visibilityVersion += 1;
    logPC('FV', `vv=${visibilityVersion} stable=${[...stableVisiblePageNums].sort((a,b)=>a-b).slice(0,6).join(',')} rendering=${renderActive}`); // T:PDF12 flush-visibility — diagnose 10s CPU spike
  });

  $effect(() => {
    const nextSrcUrl = docUrl;
    const nextZoomHash = zoomHash; // capture at effect-sync time for page-1 placeholder measurement
    let cancelled = false;
    const currentLoadSeq = ++loadSeq;

    errorMessage = null;
    isLoading = true;
    isRendering = false;
    hasCompletedInitialRender = false;
    pendingVisibilityRefresh = false;
    stableVisiblePageNums = new Set([1]);
    onPageCountChange?.(0);
    resetLogPC(); // T:PDF12 — clear llog + reset filename tracker on each new load
    logPC('LS', `seq=${currentLoadSeq} src=${nextSrcUrl ? nextSrcUrl.split('/').pop()?.split('?')[0]?.slice(-24) ?? 'set' : 'null'}`); // T:PDF12

    void (async () => {
      // 🔍 SEARCH: "pdf load effect untrack replaceLoadedDocument" - prevents loadedDocument from becoming a reactive dep of the load $effect.
      // CRITICAL for next agent:
      // 1) replaceLoadedDocument reads loadedDocument synchronously before its first await, which runs inside the load $effect's reactive tracking window.
      // 2) Without untrack, writing loadedDocument=nextDocument later would re-trigger the load effect → infinite loop.
      // 3) Do-not-break rule: the untrack only suppresses the dep read; the write still propagates to other effects (render, form-field) that legitimately depend on loadedDocument.
      await untrack(() => replaceLoadedDocument(null));
      pageViews = [];
      canvasByPage.clear();
  		pageTextCache.clear();
    pageFormFieldCache.clear();
    searchHighlights = {};
    searchHitElementByIndex.clear();
  		textCacheVersion += 1;
    formFieldCacheVersion += 1;
    onFormFieldsChange?.([]);

      if (!nextSrcUrl) {
        isLoading = false;
        return;
      }

      try {
        const t0 = performance.now();
        const nextDocument = await loadPdfDocument(nextSrcUrl);
        performance.mark('pdf-load-done'); // Rule 17
        logPC('LD', `seq=${currentLoadSeq} dt=${Math.round(performance.now()-t0)}ms pages=${nextDocument.document.numPages}`, nextSrcUrl); // T:PDF12
        if (cancelled || currentLoadSeq !== loadSeq) {
          await nextDocument.destroy();
          return;
        }

        await replaceLoadedDocument(nextDocument);
        const nextPageCount = nextDocument.document.numPages;
        // 🔍 SEARCH: "pdf page-1 placeholder measure" — measure page 1 immediately so all placeholder heights are stable before rendering
        // CRITICAL for next agent: defaultW/defaultH are page-1 dimensions used as fallback; individual pages update their own width/height after render
        let defaultW = 0;
        let defaultH = 0;
        try {
          const p1 = await nextDocument.document.getPage(1);
          performance.mark('pdf-first-page-ready'); // Rule 17
          const vp = p1.getViewport({ scale: 1 });
          const containerWidth = Math.max(220, (viewportEl?.clientWidth ?? 500) - 48);
          const containerHeight = Math.max(320, (viewportEl?.clientHeight ?? 700) - 48);
          const p1Scale = resolvePdfScale(p1, containerWidth, containerHeight, nextZoomHash);
          const p1vp = p1.getViewport({ scale: p1Scale });
          defaultW = Math.floor(p1vp.width);
          defaultH = Math.floor(p1vp.height);
          void vp;
          p1.cleanup();
        } catch { /* fallback to 0 — skeleton will use firstPageW/firstPageH derived */ }
        pageViews = Array.from({ length: nextPageCount }, (_, index) => ({
          pageNumber: index + 1,
          width: defaultW,
          height: defaultH,
          status: 'idle' as PdfPageRenderStatus
        }));
        performance.mark('pdf-pageviews-ready'); // Rule 17
        onPageCountChange?.(nextPageCount);
        await tick();

        if (cancelled || currentLoadSeq !== loadSeq) {
          return;
        }

        isLoading = false;
        logPC('LF', `seq=${currentLoadSeq} pages=${nextPageCount}`); // T:PDF12
        // 🔍 SEARCH: "pdf restore last page" - restore last-viewed page scroll position on reopen (Rule 16)
        try {
          const savedKey = getPdfLastPageKey(nextSrcUrl);
          const map = await getSetting<Record<string, number>>('pdfLastPages', {});
          const savedPage = map?.[savedKey] ?? 1;
          if (typeof savedPage === 'number' && !isNaN(savedPage) && savedPage > 1 && savedPage <= nextPageCount) {
            currentPageNumber = savedPage;
            onCurrentPageChange?.(savedPage);
            const section = sectionByPage.get(savedPage);
            section?.scrollIntoView({ block: 'start' });
          }
        } catch {}
        // 🔍 SEARCH: "pdf load LF no-queueRender" - render $effect fires from loadedDocument change; queueRender() here caused rseq=1 cancel + rseq=2 double render
      } catch (error) {
        if (cancelled || currentLoadSeq !== loadSeq) return;
        errorMessage = error instanceof Error ? error.message : 'Could not load PDF.';
        onPageCountChange?.(0);
        isLoading = false;
        logPC('LX', `seq=${currentLoadSeq} err=${error instanceof Error ? error.message.slice(0,60) : 'unknown'}`); // T:PDF12
      }
    })();

    return () => {
      cancelled = true;
      logPC('LC', `seq=${currentLoadSeq}`); // T:PDF12
    };
  });

  // 🔍 SEARCH: "pdf render request planner" | "pdf render signature guard" - builds an idempotent render request so unchanged visibility/layout noise does not restart rendering
  // CRITICAL for next agent:
  // 1) Only issue a new render request when the effective work-set actually changed.
  // 2) Keep the signature driven by actual visible work; virtual canvas remounts already call queueRender() in update().
  // 3) Do-not-break rule: duplicate renderTick/visibility churn with identical inputs must not cancel the current render pass.

  // 🔍 SEARCH: "pdf getPage prefetch" - pre-warms pdf.js internal page-decode cache so runner's first getPage() calls return immediately instead of stalling 137-266ms
  // CRITICAL for next agent: pdf.js caches PDFPageProxy internally; calling getPage() then cleanup() keeps structural data but frees rendering resources.
  // Do NOT await this — it must be fire-and-forget so the runner starts rendering immediately.
  function prefetchPdfRenderWindow(documentHandle: LoadedPdfDocument, pageNums: number[]): void {
    for (const pn of pageNums) {
      void documentHandle.document.getPage(pn).then((p) => { p.cleanup(); }).catch(() => {});
    }
  }

  // T:PDF12 — dep tracker for PL event: which dep triggered each planner re-run?
  let _plPrevDoc: typeof loadedDocument = null;
  let _plPrevHost: typeof viewportEl = null;
  let _plPrevZoom = '';
  let _plPrevTick = -1;
  let _plPrevVis = -1;
  let _plPrevUrl = '';
  let _plPrevStable = stableVisiblePageNums;
  let _plPrevMountTick = -1; // 🔍 SEARCH: "pdf dep tracker mount" - tracks canvasMountTick to detect new canvas availability in planner logs
  let _plPrevPending = false;  // 🔍 SEARCH: "pdf dep tracker pending" - tracks pendingVisibilityRefresh to catch flush-effect → planner interactions
  $effect(() => {
    const documentHandle = loadedDocument;
    const host = viewportEl;
    const currentZoomHash = zoomHash;
    const currentRenderTick = renderTick;
    const pageSignature = untrack(() => pageViews.map((page) => page.pageNumber).join('|'));
    const currentVisibilityVersion = visibilityVersion; // 🔍 SEARCH: "pdf lazy render trigger" - re-fire on scroll
    const currentStable = stableVisiblePageNums; // explicit dep read (also read inside getPdfRenderWindow)
    const currentMountTick = canvasMountTick; // 🔍 SEARCH: "pdf planner mount dep" - re-fire when new canvas available so runner can pick up late-mounted pages
    const currentPending = pendingVisibilityRefresh; // 🔍 SEARCH: "pdf planner pending dep" - explicit dep so flush→planner interaction appears as triggers=pending in llog
    void currentRenderTick;
    void currentVisibilityVersion;
    // T:PDF12 — log which dep triggered this planner run
    {
      const triggers: string[] = [];
      if (documentHandle !== _plPrevDoc) triggers.push('doc');
      if (host !== _plPrevHost) triggers.push('host');
      if (currentZoomHash !== _plPrevZoom) triggers.push('zoom');
      if (currentRenderTick !== _plPrevTick) triggers.push('tick');
      if (currentVisibilityVersion !== _plPrevVis) triggers.push('vis');
      if (docUrl !== _plPrevUrl) triggers.push('url');
      if (currentStable !== _plPrevStable) triggers.push('stable');
      if (currentMountTick !== _plPrevMountTick) triggers.push('mount');
      if (currentPending !== _plPrevPending) triggers.push('pending');
      _plPrevDoc = documentHandle; _plPrevHost = host; _plPrevZoom = currentZoomHash;
      _plPrevTick = currentRenderTick; _plPrevVis = currentVisibilityVersion;
      _plPrevUrl = docUrl; _plPrevStable = currentStable; _plPrevMountTick = currentMountTick;
      _plPrevPending = currentPending;
      logPC('PL', `rseq=${renderSeq+1} triggers=${triggers.join('+') || '?'} vis=${currentVisibilityVersion} tick=${currentRenderTick} mt=${currentMountTick} pending=${currentPending} stable=${[...currentStable].join(',')}`);
    }

    if (!documentHandle || !host || !pageSignature) {
      renderRequest = null;
      return;
    }

    // 🔍 SEARCH: "pdf pagesNeedingRender untrack" | "pdf window signature stable" - ALL window computation inside untrack to prevent proxy .pageNumber reads from creating hidden deps
    // CRITICAL for next agent:
    // 1) getPdfRenderWindow MUST be inside untrack — it reads allViews[i].pageNumber on reactive proxies. Outside untrack, Svelte 5 tracks each proxy and re-triggers the planner when ANY pageViews item changes (even .width/.height writes), causing triggers=? phantom re-runs.
    // 2) stableVisiblePageNums dep is captured EXPLICITLY above (const currentStable = stableVisiblePageNums), so moving getPdfRenderWindow inside untrack does NOT lose that dep.
    // 3) Signature uses SORTED page numbers from the FULL render window (all pages, not just canvased subset). This keeps the signature stable while canvases mount progressively, eliminating phantom RC+RS churn.
    // 4) renderRequest.pageNumbers still uses only canvased pages (actually renderable now). renderRequest.allWindowPageNums is the full window for the runner cleanup pass.
    // 5) Do-not-break rule: hasAnyWork, status, renderedZoom reads must stay inside untrack or every status write triggers the planner.
    const { allWindowNums, windowPagesWithCanvas, hasAnyWork } = untrack(() => {
      const allViews = [...pageViews];
      const renderWindow = getPdfRenderWindow(allViews);
      const allNums = renderWindow.map((pv) => pv.pageNumber).sort((a, b) => a - b);
      const wpc = renderWindow.filter((pageView) => canvasByPage.has(pageView.pageNumber));
      const work = wpc.some((pageView) => !(pageView.status === 'rendered' && pageView.renderedZoom === currentZoomHash));
      return { allWindowNums: allNums, windowPagesWithCanvas: wpc, hasAnyWork: work };
    });

    if (!hasAnyWork || windowPagesWithCanvas.length === 0) {
      renderRequest = null;
      return;
    }

    const containerWidth = Math.max(220, host.clientWidth - 48);
    const containerHeight = Math.max(320, host.clientHeight - 48);
    // Prioritize within untrack so currentPageNumber changes don't trigger mid-render replanning
    const requestedPageNumbers = untrack(() => prioritizePdfPageNumbers(windowPagesWithCanvas.map((pageView) => pageView.pageNumber)));
    // Signature uses SORTED full-window pages (set identity) — canvased subset growth must NOT cause cancellation
    // CRITICAL for next agent: do NOT change sortedPageNums back to use only canvased pages — that reintroduces phantom RC+RS churn as canvases mount progressively
    const sortedPageNums = allWindowNums.join(','); // already sorted, full window
    const nextSignature = [
      docUrl,
      currentZoomHash,
      `${containerWidth}x${containerHeight}`,
      sortedPageNums
    ].join('|');

    // 🔍 SEARCH: "pdf renderRequest untrack self-dep guard" - MUST use untrack() here — reading renderRequest outside untrack creates a self-dep loop:
    // planner writes renderRequest → Svelte schedules planner rerun → triggers=? → sees new canvasByPage → different signature → RC+RS storm
    // CRITICAL for next agent: do NOT move this read outside untrack. The planner is the WRITER of renderRequest; it must not dep on its own output.
    if (untrack(() => renderRequest?.signature) === nextSignature) {
      // Same window. Check if new canvases appeared that the runner should handle.
      if (untrack(() => isRendering)) return; // runner active — its cleanup pass will render late-mounted canvases
      const prevCanvasedCount = untrack(() => renderRequest?.pageNumbers.length ?? 0);
      if (windowPagesWithCanvas.length <= prevCanvasedCount) return; // no new canvases since last request
      // Runner is done AND new canvases appeared — re-issue with expanded pageNumbers (no signature churn)
      logPC('RQ', `rseq=${renderSeq + 1} reason=mount-expand pages=${requestedPageNumbers.join(',').slice(0, 40)}`);
      prefetchPdfRenderWindow(documentHandle, allWindowNums);
      renderRequest = {
        signature: nextSignature,
        documentHandle,
        containerWidth,
        containerHeight,
        zoomHash: currentZoomHash,
        pageNumbers: requestedPageNumbers,
        allWindowPageNums: allWindowNums
      };
      return;
    }
    // T:PDF12 — log what changed in the signature to diagnose repeated RS/RC
    const prevParts = (untrack(() => renderRequest?.signature) ?? '').split('|');
    const nextParts = nextSignature.split('|');
    const reasons = ['docUrl','zoom','size','pages'].filter((_, i) => prevParts[i] !== nextParts[i]).join('+') || 'new';
    logPC('RQ', `rseq=${renderSeq + 1} reason=${reasons} size=${nextParts[2]} pages=${nextParts[3]?.slice(0, 40)}`);
    prefetchPdfRenderWindow(documentHandle, allWindowNums);
    renderRequest = {
      signature: nextSignature,
      documentHandle,
      containerWidth,
      containerHeight,
      zoomHash: currentZoomHash,
      pageNumbers: requestedPageNumbers,
      allWindowPageNums: allWindowNums
    };
  });

  // 🔍 SEARCH: "pdf render runner concurrency" | "pdf first page priority" - runs page 1 first and keeps buffered rendering bounded so stale work cancels fast
  // CRITICAL for next agent:
  // 1) Only the request effect above may enqueue work; this runner just executes the latest request.
  // 2) Page 1 is rendered first synchronously when present, then the remaining window runs with low bounded concurrency.
  // 3) Do-not-break rule: cleanup must cancel every active RenderTask or pdf.js will complain about multi-render collisions.
  $effect(() => {
    const request = renderRequest;
    if (!request) return;

    let cancelled = false;
    const activeRenderCancels = new Map<number, () => void>();
    const currentRenderSeq = ++renderSeq;
    isRendering = true;
    errorMessage = null;
    const renderStartedAt = performance.now();
    const totalPages = untrack(() => pageViews.length);
    logPC('RS', `rseq=${currentRenderSeq} zoom=${request.zoomHash} pages=${totalPages}`); // T:PDF12

    void (async () => {
      try {
        const orderedPageNumbers = request.pageNumbers;
        const firstPageNumbers = orderedPageNumbers.includes(1) ? [1] : orderedPageNumbers.slice(0, 1);
        const remainingPageNumbers = orderedPageNumbers.filter((pageNumber) => !firstPageNumbers.includes(pageNumber));

        for (const pageNumber of firstPageNumbers) {
          if (cancelled || renderRequest?.signature !== request.signature) return;
          const didRenderFirstPage = await renderPdfRequestPage(request, pageNumber, activeRenderCancels, currentRenderSeq, () => cancelled || renderRequest?.signature !== request.signature);
          if (didRenderFirstPage && !cancelled && renderRequest?.signature === request.signature) {
            logPC('RP', `rseq=${currentRenderSeq} p=${pageNumber}/${request.pageNumbers.length} first`, docUrl); // T:PDF12
          }
        }

        if (remainingPageNumbers.length > 0) {
          let nextIndex = 0;
          let lastBufferedPageRendered = 0;
          const workers = Array.from({ length: Math.min(PDF_RENDER_CONCURRENCY, remainingPageNumbers.length) }, async () => {
            while (!cancelled && renderRequest?.signature === request.signature) {
              const pageNumber = remainingPageNumbers[nextIndex];
              nextIndex += 1;
              if (!pageNumber) return;
              const didRenderPage = await renderPdfRequestPage(request, pageNumber, activeRenderCancels, currentRenderSeq, () => cancelled || renderRequest?.signature !== request.signature);
              if (didRenderPage) lastBufferedPageRendered = pageNumber;
            }
          });
          await Promise.all(workers);
          if (lastBufferedPageRendered > 0 && !cancelled && renderRequest?.signature === request.signature) {
            logPC('RP', `rseq=${currentRenderSeq} p=${lastBufferedPageRendered}/${request.pageNumbers.length} buffered`, docUrl); // T:PDF12
          }
        }

        // 🔍 SEARCH: "pdf runner cleanup pass" - render pages that got canvases DURING this run (were in window but not yet canvased when renderRequest was issued)
        // CRITICAL for next agent:
        // 1) request.allWindowPageNums is the full render window at request creation time.
        // 2) request.pageNumbers are the canvased pages that were rendered in the main loop above.
        // 3) This pass covers the gap: pages that became canvased WHILE the runner was active (template re-render caught up).
        // 4) The stable signature guarantees this request stays valid if no new FV/zoom/scroll fired.
        if (!cancelled && renderRequest?.signature === request.signature) {
          const initialSet = new Set(request.pageNumbers);
          const lateMounted = request.allWindowPageNums.filter((pn) => !initialSet.has(pn) && canvasByPage.has(pn));
          if (lateMounted.length > 0) {
            logPC('RP', `rseq=${currentRenderSeq} cleanup-pass late=${lateMounted.join(',')}`, docUrl); // T:PDF12
            for (const pn of lateMounted) {
              if (cancelled || renderRequest?.signature !== request.signature) break;
              await renderPdfRequestPage(request, pn, activeRenderCancels, currentRenderSeq, () => cancelled || renderRequest?.signature !== request.signature);
            }
          }
        }
      } catch (error) {
        if (cancelled || renderRequest?.signature !== request.signature) return;
        errorMessage = error instanceof Error ? error.message : 'Could not render PDF.';
      } finally {
        if (!cancelled && renderRequest?.signature === request.signature) {
          isRendering = false;
          logPC('RF', `rseq=${currentRenderSeq} dt=${Math.round(performance.now() - renderStartedAt)}ms`); // T:PDF12
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const cancelRender of activeRenderCancels.values()) cancelRender();
      activeRenderCancels.clear();
      logPC('RC', `rseq=${currentRenderSeq}`); // T:PDF12
    };
  });

  onDestroy(() => {
    clearTimeout(resizeRaf);
    if (savePageTimer) clearTimeout(savePageTimer);
    resizeObserver?.disconnect();
    visibilityObserver?.disconnect();
    visibilityObserver = null;
    canvasByPage.clear();
	sectionByPage.clear();
    pageTextCache.clear();
		pageFormFieldCache.clear();
		searchHighlights = {};
		searchHitElementByIndex.clear();
    textCacheVersion += 1;
    onPageCountChange?.(0);
		onFormFieldsChange?.([]);
		onSearchStateChange?.({ matches: {}, hitPages: [] });
    void replaceLoadedDocument(null);
  });

  // 🔍 SEARCH: "pdf form field cache window" - scans form widgets only for the active visibility window, then expands incrementally as the user scrolls
  // CRITICAL for next agent:
  // 1) Whole-document widget scans on a 255-page PDF are too expensive to run immediately after load.
  // 2) pageFormFieldCache keeps already-scanned pages hot, so future window scans only pay for newly visited pages.
  // 3) Do-not-break rule: still publish ALL cached fields to the parent callback or off-screen filled values will disappear.
  $effect(() => {
  const documentHandle = loadedDocument;
  const pageSignature = pageViews.map((page) => page.pageNumber).join('|');
  const currentVisibilityVersion = visibilityVersion;
  void currentVisibilityVersion;
  if (!documentHandle || !pageSignature) return;

  let cancelled = false;
  const ffSeq = ++ffSeqCounter; // T:PDF12 separate counter — does not skew planner rseq numbering
  void (async () => {
    const scanWindow = getPdfRenderWindow(untrack(() => [...pageViews]));
    // 🔍 SEARCH: "pdf FA untrack prioritize" - MUST be untrack: prioritizePdfPageNumbers reads currentPageNumber ($state)
    // CRITICAL for next agent: without untrack, IO page changes re-trigger FA on every scroll → restart loop
    const scanOrder = untrack(() => prioritizePdfPageNumbers(scanWindow.map((page) => page.pageNumber)));
    if (scanOrder.length === 0) return;
    const uncachedPages = scanOrder.filter((p) => !pageFormFieldCache.has(p));
    // 🔍 SEARCH: "pdf FA uncached skip" - skip scan entirely when all pages already cached
    if (uncachedPages.length === 0) return;
    logPC('FA', `ffseq=${ffSeq} scan=${scanOrder.length} uncached=${uncachedPages.length}`); // T:PDF12 form-field scan start — diagnose 10s CPU spike
    // 🔍 SEARCH: "pdf FA concurrent getPage" - fires ALL uncached page decodes in parallel so total wait = max(decode_times), not Σ
    // CRITICAL for next agent:
    // 1) getPage() is the slow part (first-time pdf.js decode, 820ms+/page); extractPdfPageFormFields is fast
    // 2) Parallel fire shares in-flight decodes with the render runner (same pdf.js internal promise cache)
    // 3) Do NOT move these inside the loop below — that serializes decodes back to sequential (Σ) and loses the parallel benefit
    if (cancelled) return;
    const pagePromises = new Map(uncachedPages.map((pn) => [pn, documentHandle.document.getPage(pn)]));
    let processedSinceYield = 0;
    let scanned = 0;
    for (const pageNumber of scanOrder) {
      if (cancelled) return;
      if (pageFormFieldCache.has(pageNumber)) continue;
      const page = await pagePromises.get(pageNumber)!;
      if (cancelled) {
        page.cleanup();
        return;
      }
      const fields = await extractPdfPageFormFields(page, pageNumber);
      if (cancelled) {
        page.cleanup();
        return;
      }
      pageFormFieldCache.set(pageNumber, fields);
      // 🔍 SEARCH: "pdf FA batch formFieldCacheVersion" - bump ONCE per yield batch, not per page
      // CRITICAL for next agent: per-page bump causes N derived recomputations + N template rerenders for N pages scanned
      page.cleanup();
      processedSinceYield += 1;
      scanned += 1;
      if (processedSinceYield >= PDF_BACKGROUND_SCAN_YIELD_EVERY) {
        processedSinceYield = 0;
        formFieldCacheVersion += 1; // bump once per batch (every PDF_BACKGROUND_SCAN_YIELD_EVERY pages)
        await yieldPdfBackgroundWork();
      }
    }
    // 🔍 SEARCH: "pdf form fields batch notify" - called ONCE after all pages scanned to avoid PW|FS storm (per-page call = N calls with 0 fields each)
    // CRITICAL for next agent:
    // 1) Do NOT move this back inside the loop — that causes one FS call per page render (~580ms intervals) with nextFields=0 for every call.
    // 2) Do NOT move into synchronous $effect — async context prevents reactive dep registration (effect_update_depth_exceeded).
    // 3) Guard with !cancelled so partial-scan aborts don't emit stale field sets.
    if (!cancelled) {
      if (scanned > 0) formFieldCacheVersion += 1; // final bump for any remainder pages not covered by batch bumps above
      logPC('FD', `ffseq=${ffSeq} scanned=${scanned} total=${pageFormFieldCache.size}`); // T:PDF12 form-field scan done
      onFormFieldsChange?.(Array.from(pageFormFieldCache.values()).flat());
    }
  })();

  return () => {
    cancelled = true;
  };
  });

  $effect(() => {
    const documentHandle = loadedDocument;
    const currentQuery = searchQuery.trim();
    const pageSignature = pageViews.map((page) => page.pageNumber).join('|');
    const currentVisibilityVersion = visibilityVersion;
    void currentVisibilityVersion;
    if (!documentHandle || !currentQuery || !pageSignature) return;

    let cancelled = false;
    const tsSeq = ++tsSeqCounter; // T:PDF12 separate counter — does not skew planner rseq numbering
    void (async () => {
      // 🔍 SEARCH: "pdf text scan untrack getPdfPriorityScanOrder" - MUST be untrack: reads stableVisiblePageNums + currentPageNumber ($state)
      // CRITICAL for next agent: without untrack, every IO page change re-triggers text scan → restarts from page 1 continuously
      const scanOrder = untrack(() => getPdfPriorityScanOrder(pageViews.map((page) => page.pageNumber)));
      const uncachedCount = scanOrder.filter((p) => !pageTextCache.has(p)).length;
      // 🔍 SEARCH: "pdf text scan uncached skip" - skip scan entirely when all pages already cached
      if (uncachedCount === 0) return;
      logPC('TS', `tsseq=${tsSeq} scan=${scanOrder.length} uncached=${uncachedCount}`); // T:PDF12 text scan start
      let processedSinceYield = 0;
      let scanned = 0;
      for (const pageNumber of scanOrder) {
        if (cancelled) return;
        if (pageTextCache.has(pageNumber)) continue;
        const page = await documentHandle.document.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }
		const textSnapshot = await extractPdfPageTextSnapshot(page);
		pageTextCache.set(pageNumber, textSnapshot);
        textCacheVersion += 1;
        page.cleanup();
        scanned += 1;
		processedSinceYield += 1;
		if (processedSinceYield >= PDF_BACKGROUND_SCAN_YIELD_EVERY) {
			processedSinceYield = 0;
			await yieldPdfBackgroundWork();
		}
      }
      if (!cancelled) logPC('TD', `tsseq=${tsSeq} scanned=${scanned} total=${pageTextCache.size}`); // T:PDF12 text scan done
    })();

    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const currentQuery = searchQuery.trim().toLowerCase();
    const currentVersion = textCacheVersion;
    const pageSignature = pageViews.map((page) => page.pageNumber).join('|');
    void currentVersion;
    if (!pageSignature) {
		searchHighlights = {};
		searchHitElementByIndex.clear();
		onSearchStateChange?.({ matches: {}, hitPages: [] });
      return;
    }
    if (!currentQuery) {
		searchHighlights = {};
		searchHitElementByIndex.clear();
		onSearchStateChange?.({ matches: {}, hitPages: [] });
      return;
    }

    const nextMatches: Record<number, number> = {};
		const nextHighlights: Record<number, PdfSearchHit[]> = {};
		const hitPages: number[] = [];
		let globalHitIndex = 0;
    for (const pageView of pageViews) {
		const textSnapshot = pageTextCache.get(pageView.pageNumber);
		const pageText = (textSnapshot?.text ?? '').toLowerCase();
      if (!pageText) continue;
			const matchedRanges: Array<{ start: number; end: number }> = [];
      let count = 0;
      let startIndex = 0;
      while (true) {
        const matchIndex = pageText.indexOf(currentQuery, startIndex);
        if (matchIndex === -1) break;
        count += 1;
				matchedRanges.push({ start: matchIndex, end: matchIndex + currentQuery.length });
        startIndex = matchIndex + currentQuery.length;
      }
      if (count > 0) {
        nextMatches[pageView.pageNumber] = count;
			const pageHits: PdfSearchHit[] = matchedRanges.map((range) => {
				const rects =
					textSnapshot?.items
						.filter((item) => item.width > 0 && item.height > 0)
						.filter((item) => item.start < range.end && item.end > range.start)
						.map((item) => ({
							x: item.x,
							y: item.y,
							width: item.width,
							height: item.height
						})) ?? [];
				const hit = {
					hitIndex: globalHitIndex,
					rects
				};
				hitPages.push(pageView.pageNumber);
				globalHitIndex += 1;
				return hit;
			});
			if (pageHits.length > 0) {
				nextHighlights[pageView.pageNumber] = pageHits;
			}
      }
    }
		searchHighlights = nextHighlights;
		onSearchStateChange?.({ matches: nextMatches, hitPages });
  });
</script>

<!-- 🔍 SEARCH: "pdf renderer swap point" - pdf.js canvas viewport mounted inside the dedicated pdf-workspace shell -->
<!-- CRITICAL for next agent: keep this component API stable (`srcUrl`, `zoomHash`, `onPageCountChange`) so thumbnails/search/selection can grow without changing P3 wiring. -->
<div bind:this={viewportEl} class="flex-1 overflow-auto bg-base-200/30">
  {#if errorMessage}
    <div class="flex h-full items-center justify-center p-6">
      <div class="max-w-md rounded-lg border border-error/30 bg-base-100 px-4 py-3 text-sm text-error shadow-sm">
        Failed to load PDF: {errorMessage}
      </div>
    </div>
  {:else if isLoading && pageViews.length === 0}
    <div class="flex h-full items-center justify-center p-6">
      <div class="w-full max-w-[420px] rounded-xl border border-base-300 bg-base-100/90 p-4 shadow-sm">
        <div class="mb-3 text-sm font-semibold">Loading PDF…</div>
        <div class="h-[420px] animate-pulse rounded-lg border border-dashed border-base-300 bg-base-200/60"></div>
      </div>
    </div>
  {:else}
    <div class="mx-auto flex min-h-full w-full max-w-[1400px] flex-col items-center gap-4 p-4">
      {#each pageViews as page (page.pageNumber)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <section use:registerPageSection={page.pageNumber} class="flex w-max max-w-none flex-col items-center gap-2" onclick={() => onSelectPage?.(page.pageNumber)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectPage?.(page.pageNumber); } }}>
            <div class="{page.width > 0 ? `rounded-lg border bg-white p-2 shadow-md ${page.pageNumber === selectedPage ? 'border-primary ring-1 ring-primary/30' : searchMatches[page.pageNumber] ? 'border-warning ring-1 ring-warning/30' : 'border-base-300'}` : ''}">
            <div class="relative {page.width === 0 ? 'animate-pulse rounded-lg bg-base-200' : ''}" style={`width:${Math.max(1, Math.floor(page.width || firstPageW || 280))}px;height:${Math.max(1, Math.floor(page.height || firstPageH || 360))}px`}>
              {#if mountedPageNums === null || mountedPageNums.has(page.pageNumber)}
              <canvas use:registerCanvas={page.pageNumber} class="block" aria-label={`PDF page ${page.pageNumber}`}></canvas>
          {#if searchHighlights[page.pageNumber]?.length}
          <div class="pointer-events-none absolute inset-0">
            {#each searchHighlights[page.pageNumber] as hit (`${page.pageNumber}-${hit.hitIndex}`)}
              {#if hit.rects[0]}
                <div
                  use:registerSearchHit={hit.hitIndex}
                  class="absolute rounded-[2px] {hit.hitIndex === activeSearchHitIndex ? 'border border-primary/70 bg-primary/30 shadow-[0_0_0_1px_rgba(59,130,246,0.35)_inset]' : 'border border-warning/40 bg-warning/25 shadow-[0_0_0_1px_rgba(245,158,11,0.20)_inset]'}"
                  style={boxStyle(hit.rects[0])}
                ></div>
              {/if}
              {#each hit.rects.slice(1) as matchRect, rectIndex (`${page.pageNumber}-${hit.hitIndex}-${rectIndex}-${matchRect.x}-${matchRect.y}`)}
                <div
                  class="absolute rounded-[2px] {hit.hitIndex === activeSearchHitIndex ? 'border border-primary/70 bg-primary/30 shadow-[0_0_0_1px_rgba(59,130,246,0.35)_inset]' : 'border border-warning/40 bg-warning/25 shadow-[0_0_0_1px_rgba(245,158,11,0.20)_inset]'}"
                  style={boxStyle(matchRect)}
                ></div>
              {/each}
            {/each}
          </div>
        {/if}
              <PdfAnnotationLayer
					pageNumber={page.pageNumber}
					tool={annotationTool}
                {annotationColor}
                {annotationStrokeWidth}
          {selectedAnnotationId}
					selected={page.pageNumber === selectedPage}
					annotations={annotations.filter((annotation) => annotation.pageNumber === page.pageNumber)}
					onSelectPage={onSelectPage}
          onSelectAnnotation={onSelectAnnotation}
					onAddAnnotation={onAddAnnotation}
          onUpdateAnnotation={onUpdateAnnotation}
					onDeleteAnnotation={onDeleteAnnotation}
				/>
        {#if cachedFormFieldsByPage.get(page.pageNumber)?.length}
          <div class="pointer-events-none absolute inset-0">
            {#each cachedFormFieldsByPage.get(page.pageNumber) ?? [] as field (field.id)}
              {#if field.kind === 'text'}
                <input
                  class="pointer-events-auto absolute rounded border border-primary/30 bg-white/85 px-1 text-[11px] shadow-sm outline-none focus:border-primary/60"
                  style={formFieldStyle(field)}
                  value={String(getRenderedFormFieldValue(field))}
                  disabled={field.readOnly}
                  onpointerdown={(event) => {
                    event.stopPropagation();
                    onSelectPage?.(page.pageNumber);
                  }}
                  onclick={(event) => event.stopPropagation()}
                  oninput={(event) =>
                    onFormValueChange?.(field.id, (event.currentTarget as HTMLInputElement).value)}
                  placeholder={field.required ? 'Required' : ''}
                />
              {:else if field.kind === 'checkbox'}
                <div
                  class="pointer-events-auto absolute flex items-center justify-center rounded border border-primary/30 bg-white/85 shadow-sm"
                  style={formFieldStyle(field)}
                  onpointerdown={(event) => {
                    event.stopPropagation();
                    onSelectPage?.(page.pageNumber);
                  }}
                  onclick={(event) => event.stopPropagation()}
                  onkeydown={(event) => event.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    class="checkbox checkbox-xs"
                    checked={Boolean(getRenderedFormFieldValue(field))}
                    disabled={field.readOnly}
                    aria-label={field.name || 'Checkbox'}
                    onchange={(event) =>
                      onFormValueChange?.(field.id, (event.currentTarget as HTMLInputElement).checked)}
                  />
                </div>
              {:else if field.kind === 'radio'}
        <div
          class="pointer-events-auto absolute flex items-center gap-1 overflow-hidden rounded border border-primary/30 bg-white/90 px-1 shadow-sm"
          style={formFieldStyle(field)}
          onpointerdown={(event) => {
            event.stopPropagation();
            onSelectPage?.(page.pageNumber);
          }}
          onclick={(event) => event.stopPropagation()}
          onkeydown={(event) => event.stopPropagation()}
        >
          <input
            type="radio"
            class="radio radio-xs"
            name={`${field.pageNumber}:${field.name}`}
            checked={isRenderedRadioChecked(field)}
            disabled={field.readOnly}
            aria-label={field.name}
            onchange={() => onFormValueChange?.(field.id, field.buttonValue ?? '')}
          />
          <span class="truncate text-[10px] leading-none text-base-content/70">{field.buttonValue ?? 'Option'}</span>
        </div>
      {:else if field.kind === 'choice'}
        <select
          class="pointer-events-auto absolute rounded border border-primary/30 bg-white/90 px-1 text-[11px] shadow-sm outline-none focus:border-primary/60"
          style={formFieldStyle(field)}
          multiple={Boolean(field.multiSelect)}
          size={field.multiSelect ? Math.min(Math.max(field.options?.length ?? 2, 2), 6) : undefined}
          disabled={field.readOnly}
          onpointerdown={(event) => {
            event.stopPropagation();
            onSelectPage?.(page.pageNumber);
          }}
          onclick={(event) => event.stopPropagation()}
          onchange={(event) => {
            const selectElement = event.currentTarget as HTMLSelectElement;
            if (field.multiSelect) {
              onFormValueChange?.(
                field.id,
                Array.from(selectElement.selectedOptions).map((option) => option.value)
              );
              return;
            }
            onFormValueChange?.(field.id, selectElement.value);
          }}
        >
          {#if !field.multiSelect}
            <option value="" selected={getRenderedChoiceValues(field).length === 0}>{field.required ? 'Select…' : '—'}</option>
          {/if}
          {#each field.options ?? [] as option (`${field.id}-${option.value}`)}
            <option value={option.value} selected={isRenderedChoiceSelected(field, option.value)}>{option.label}</option>
          {/each}
        </select>
      {:else}
        <button
          type="button"
          class="pointer-events-auto absolute rounded border border-primary/40 bg-primary/10 px-2 text-[10px] font-medium text-primary shadow-sm transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-70"
          style={formFieldStyle(field)}
          disabled={field.readOnly}
          onpointerdown={(event) => {
            event.stopPropagation();
            onSelectPage?.(page.pageNumber);
          }}
          onclick={(event) => {
            event.stopPropagation();
            onSignatureFieldRequest?.(field);
          }}
        >
          {getSignatureFieldLabel(field)}
        </button>
              {/if}
            {/each}
          </div>
        {/if}
        {#if searchMatches[page.pageNumber]}
          <div class="pointer-events-none absolute right-2 top-2 rounded-full bg-warning px-2 py-0.5 text-[10px] font-semibold text-warning-content shadow-sm">
            {searchMatches[page.pageNumber]} match{searchMatches[page.pageNumber] === 1 ? '' : 'es'}
          </div>
        {/if}
              {/if}
            </div>
          </div>
          {#if page.width > 0}
          <div class="text-[10px] font-mono uppercase tracking-wide opacity-60">Page {page.pageNumber}</div>
          {/if}
        </section>
      {/each}

      {#if isRendering && pageViews.length > 0}
        <div class="sticky bottom-3 rounded-full bg-base-100/90 px-3 py-1 text-xs shadow-sm">
          Rendering…
        </div>
      {/if}
    </div>
  {/if}
</div>
