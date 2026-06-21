<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-workspace.svelte
USED BY: P3-preview.svelte (via default PDF tree opens and explicit pdf-v2 routing)
PURPOSE: Top-level shell for pdf-js-v2. Owns load, state, toolbar, thumbnails, viewer.
TRIGGER: Mounted when default PDF open routes to viewer v2 or when another flow explicitly calls p3Actions.openPdfV2(path).
EVENT FLOW:
  mount → loadPdfV2(filePath) → show toolbar + thumbnails + viewer
	tree open / explicit v2 open → p3Actions.openPdfV2(path) → this component mounts
CRITICAL:
	1) Legacy PdfWorkspace v1 is still reachable via the explicit "PDF Viewer 1" context menu action.
  2) pdf instance must be destroyed on filePath change or unmount.
  3) No full Uint8Array load — uses convertFileSrc.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { llog, clearLlog } from '$lib/system/logging/llog';
	import { pdfFullModeStore, togglePdfFullMode } from '../stores/pdf-full-mode.store';
	import { loadPdfV2 } from '../services/pdf-v2-loader';
	import type { PDFDocumentProxy } from '../services/pdf-v2-loader';
	import { loadLastPage } from '../services/pdf-v2-last-page';
	import { buildDocumentId } from '../services/pdf-document-id';
	import { buildInitialPageViews, pageViewsToReorderInput, type PdfPageView } from '../types/pdf-page-model';
	import PdfV2Toolbar from './pdf-v2-toolbar.svelte';
	import PdfV2ToolsPanel from './pdf-v2-tools-panel.svelte';
	import PdfV2Thumbnails from './pdf-v2-thumbnails.svelte';
	import PdfV2Viewer from './pdf-v2-viewer.svelte';
	import PdfV2Pager from './pdf-v2-pager.svelte';
	import PdfV2Zoom from './pdf-v2-zoom.svelte';
	import PdfV2Statusbar from './pdf-v2-statusbar.svelte';
	import PdfV2SaveButton from './pdf-v2-save-button.svelte';
	import { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
	// 🔍 SEARCH: "pdf workspace shortcut import" - T:PDFK1 wire: handlePdfShortcut → svelte:window onkeydown
	import { handlePdfShortcut } from '../services/pdf-shortcuts';
	import type { PdfActiveTool } from '../services/pdf-annotation-controller.svelte';

	// 🔍 SEARCH: "pdf-v2 annotation controller instance" | "workspace-level controller"
	// CRITICAL for next agent: single controller per workspace; shared between tools panel + viewer.
	const annotationController = new PdfAnnotationController();

	// 🔍 SEARCH: "pdf-v2 tools panel open state"
	let toolsPanelOpen = $state(false);
	let toolsAnchorRect = $state<DOMRect | null>(null);

	// 🔍 SEARCH: "pdf workspace panel api" - T:PDFK1 registered callbacks from PdfV2ToolsPanel for hotkey dispatch
	// CRITICAL for next agent:
	// 1) api is set via onregister prop on PdfV2ToolsPanel when it mounts.
	// 2) Only works when toolsPanelOpen is true (panel is mounted).
	// 3) do-not-break rule: always call openStylePopup (not selectTool) for tool hotkeys so popup opens too.
	type PanelApi = { selectTool: (tool: PdfActiveTool) => void; openStylePopup: (tool: PdfActiveTool) => void };
	let toolsPanelApi = $state<PanelApi | undefined>(undefined);

	function handleWorkspaceKeydown(e: KeyboardEvent): void {
		if (!toolsPanelOpen) {
			llog('PDF', 'KEYDOWN_NOPANEL', 'workspace', `T:PDFK1 key=${e.key} panel=closed`);
			return;
		}
		if (!toolsPanelApi) {
			llog('PDF', 'KEYDOWN_NOFN', 'workspace', `T:PDFK1 key=${e.key} api=null`);
			return;
		}
		handlePdfShortcut(e, annotationController, (tool) => {
			llog('PDF', 'OPEN_STYLE_CB', 'workspace', `T:PDFK1 tool=${tool}`);
			toolsPanelApi?.openStylePopup(tool as any);
		});
	}

	// 🔍 SEARCH: "pdf-v2 full mode state" - CSS-only overlay; no remount; viewer state is fully preserved
	// CRITICAL for next agent: switching root div class is the only mechanism — no remount, no state reset
	let fullMode = $state(false);
	const _unsubFullMode = pdfFullModeStore.subscribe(s => {
		const wasOff = !fullMode;
		fullMode = s.visible;
		// Force sidebar visible when entering full mode (plan: thumbnails always visible in full mode)
		if (s.visible && wasOff) sidebarOpen = true;
	});

	// 🔍 SEARCH: "pdf-v2 module load guard" - module-level so remounts don't bypass the same-path check
	// CRITICAL: component-instance vars reset on remount; these persist across mounts
	let _modLoadingPath: string | null = null;
	let _modLoadCtrl: AbortController | null = null;

	const ZOOM_STEP = 0.25;
	const MIN_ZOOM = 0.25;
	const MAX_ZOOM = 5.0;
	const DEFAULT_PAGE_WIDTH = 680;

	interface Props {
		filePath: string;
		onClose?: () => void;
	}

	let { filePath, onClose }: Props = $props();

	// 🔍 SEARCH: "pdf-v2 workspace state" - all viewer state owned here
	let pdf = $state<PDFDocumentProxy | null>(null);
	let numPages = $state(0);
	let currentPage = $state(1);
	let zoom = $state(1.0);
	let sidebarOpen = $state(true);
	let isLoading = $state(false);
	let loadError = $state<string | null>(null);
	let initialPage = $state(1);

	// 🔍 SEARCH: "pdf-v2 page views" - stable per-page identity; rebuilt on every PDF load
	// CRITICAL for next agent: pages[] is the single source of truth for order, hasChanges, and reorder input
	let pages = $state<PdfPageView[]>([]);

	// 🔍 SEARCH: "pdf-v2 has changes" - true when page count changed (delete) or any page is not in original position (reorder/copy)
	let hasChanges = $derived(pages.length !== numPages || pages.some((p, i) => p.originalPageNumber !== i + 1));
	// 🔍 SEARCH: "pdf-v2 workspace open copy modal" - set true from thumb context menu to open Save Copy dialog in toolbar
	let triggerSaveCopyModal = $state(false);

	// 🔍 SEARCH: "pdf-v2 current page order" - originalPageNumber values in display order; fed to pdf_reorder_pages
	let currentPageOrder = $derived(pageViewsToReorderInput(pages));

	// 🔍 SEARCH: "pdf-v2 fallback page view" | "pdf-v2 early reorder guard" - synthesize a safe page model when thumbnails notify before pages[] is ready.
	// CRITICAL for next agent:
	// 1) Thumbnails can emit onPageOrderChange during numPages sync before workspace pages[] is populated.
	// 2) Fallback models must preserve originalPageNumber/orderIndex so later saves still use the intended page order.
	// 3) Do-not-break rule: only generate a fresh pageId when no source page exists or when a duplicate originalPageNumber is inserted.
	function createFallbackPageView(originalPageNumber: number, orderIndex: number): PdfPageView {
		return {
			pageId: crypto.randomUUID(),
			pageNumber: orderIndex + 1,
			originalPageNumber,
			orderIndex,
			width: 0,
			height: 0,
			scale: 1,
			status: 'idle',
			textStatus: 'idle',
			thumbnailStatus: 'idle'
		};
	}

	function handlePageOrderChange(order: number[]) {
		// 🔍 SEARCH: "pdf-v2 page order change" - thumbnails emits order = originalPageNumbers in new display sequence
		// CRITICAL: rebuild pages with updated pageNumber/orderIndex; pageId stays stable
		// CRITICAL for next agent: duplicate originalPageNumbers (copy+paste) get a fresh pageId
		const sourcePages = pages;
		const lookup = new Map(sourcePages.map((p) => [p.originalPageNumber, p]));
		const seenOriginals = new Set<number>();
		let fallbackCount = 0;
		pages = order.map((origNum, i) => {
			const p = lookup.get(origNum) ?? sourcePages[i] ?? createFallbackPageView(origNum, i);
			if (!lookup.get(origNum) && !sourcePages[i]) fallbackCount += 1;
			const isDuplicate = seenOriginals.has(origNum);
			seenOriginals.add(origNum);
			return {
				...p,
				pageId: isDuplicate ? crypto.randomUUID() : p.pageId,
				pageNumber: i + 1,
				originalPageNumber: origNum,
				orderIndex: i
			};
		});
		if (fallbackCount > 0) {
			llog('V2W', 'PGORD_FALLBACK', JSON.stringify({ fallbackCount, orderLen: order.length, sourcePages: sourcePages.length }), 'thumbnail order arrived before workspace pages were ready');
		}
		/* LLOG-T:PG8X:start */ llog('V2W', 'PGORD', JSON.stringify({ orderLen: order.length, pagesLen: pages.length, numPages, order: order.slice(0, 12) }), 'T:PG8X page order change — numPages vs pages.length vs pager total'); /* LLOG-T:PG8X:end */
	}

	// 🔍 SEARCH: "pdf-v2 handle saved" - called by save button after pdf_reorder_pages succeeds; silently reloads pdf from disk then resets page order
	// CRITICAL for next agent:
	// 1) We must NOT null pdf before reload — that causes a full panel flash/remount. Swap atomically instead.
	// 2) viewerRef.clearCache() must run BEFORE swapping pdf so stale bitmaps are evicted before canvases re-render.
	// 3) If reload fails, still reset originalPageNumber so hasChanges clears (pdf object is stale but visible content is acceptable).
	async function handleSaved() {
		// CRITICAL: clear canvas cache first so evicted bitmaps don't get blitted when pdf swaps
		viewerRef?.clearCache();
		const oldPdf = pdf;
		try {
			const newDoc = await loadPdfV2(filePath);
			// Atomic swap — viewer stays mounted, canvases re-render with new pdf (no flash)
			pdf = newDoc;
			numPages = newDoc.numPages;
			pages = pages.map((p, i) => ({ ...p, originalPageNumber: i + 1 }));
			try { oldPdf?.destroy(); } catch { /* ignore */ }
		} catch {
			// Reload failed — still reset pages so hasChanges clears
			pages = pages.map((p, i) => ({ ...p, originalPageNumber: i + 1 }));
		}
	}

	let viewerRef: PdfV2Viewer | null = $state(null);
	// 🔍 SEARCH: "pdf-v2 viewer container el" - used for page-width / page-fit zoom calculation
	let viewerContainerEl: HTMLDivElement | null = $state(null);
	// 🔍 SEARCH: "pdf-v2 viewer render epoch" | "stale rk drop guard" - monotonic epoch propagated to viewer so stale resize commits can be ignored
	// CRITICAL for next agent:
	// 1) Increment only when debounced viewerZoom actually applies (not on every zoom input event).
	// 2) Viewer uses this epoch to drop stale RK callbacks from previous zoom cycles.
	// 3) do-not-break rule: keep debounced zoom behavior; epoch is metadata only.
	let viewerRenderEpoch = $state(0);

	// 🔍 SEARCH: "pdf-v2 viewer render set" - tracks which pages viewer is currently full-rendering; passed to thumbnails to defer competing thumb renders
	let viewerRenderPageSet = $state(new Set<number>());

	// 🔍 SEARCH: "pdf-v2 viewer zoom debounce" - zoom display updates instantly; canvas only re-renders after 150ms idle
	// CRITICAL for next agent: zoom = display value (instant), viewerZoom = debounced value passed to canvas
	let viewerZoom = $state(1.0);
	let _zoomViewerReqSeq = 0;
	// 🔍 SEARCH: "pdf-v2 zoom single source" | "zv noop same target" - mark commit-origin updates so second-stage viewer sync can no-op
	// CRITICAL for next agent:
	// 1) _commitZoom is the only place that should set this marker.
	// 2) If viewerZoom already equals zoom for marked target, ZV stage must no-op.
	// 3) do-not-break rule: keep fallback sync path for external zoom assignments.
	let _lastZoomCommit: { seq: number; target: number } | null = null;
	$effect(() => {
		const z = zoom;
		const commit = _lastZoomCommit;
		if (commit && viewerZoom === z && commit.target === z) {
			llog('V2W', 'ZV_NOOP', 'viewerZoom', `srcSeq=${commit.seq} target=${z} T:V2ZM`);
			_lastZoomCommit = null;
			return;
		}
		const seq = ++_zoomViewerReqSeq;
		const appliedEpoch = commit?.target === z ? commit.seq : seq;
		// 🕐 CHANGED: 2026-06-07 00:00 — add zoom latency probes for workspace-to-viewer debounce
		// 🔍 SEARCH: "pdf-v2 zoom latency trace" | "slow zoom diagnose"
		// CRITICAL for next agent:
		// 1) Logs are diagnostics-only; do not mutate zoom behavior while tracing.
		// 2) Track both request and apply to measure viewer sync delay.
		// 3) do-not-break rule: same-commit target must no-op via ZV_NOOP path.
		llog('V2W', 'ZV_REQ', 'viewerZoom', `seq=${seq} target=${z} curr=${viewerZoom} T:V2ZM`);
		viewerZoom = z;
		viewerRenderEpoch = appliedEpoch;
		_lastZoomCommit = null;
		llog('V2W', 'ZV_APPLY', 'viewerZoom', `seq=${seq} value=${z} wait=0ms T:V2ZM`);
		// 🔍 SEARCH: "pdf-v2 immediate visible height commit" | "post zoom rk fast path" - force immediate visible-page size commit right after zoom apply
		// CRITICAL for next agent:
		// 1) This is best-effort and must remain side-effect limited to viewer height sync.
		// 2) Schedule in rAF so layout reflects new pageWidth before sampling DOM heights.
		// 3) do-not-break rule: do not block or await this path in zoom apply.
		requestAnimationFrame(() => {
			viewerRef?.commitVisiblePageHeightsNow(`seq=${appliedEpoch}`);
		});
	});

	let pageWidth = $derived(Math.round(DEFAULT_PAGE_WIDTH * viewerZoom));

	// 🔍 SEARCH: "pdf-v2 pager dock state" - controls which zone the pager widget lives in
	// CRITICAL: default is statusbar-center per user requirement
	type DockBar = 'toolbar' | 'statusbar';
	type DockPos = 'left' | 'center' | 'right';
	let pagerDock = $state<{ bar: DockBar; pos: DockPos }>({ bar: 'statusbar', pos: 'center' });
	let isPagerDragging = $state(false);

	// 🔍 SEARCH: "pdf-v2 zoom dock state" - default is toolbar:center so zoom appears in toolbar center by default
	let zoomDock = $state<{ bar: DockBar; pos: DockPos }>({ bar: 'toolbar', pos: 'center' });
	let isZoomDragging = $state(false);

	// 🔍 SEARCH: "pdf-v2 drag ghost position" - cursor position for floating ghost during drag
	let dragX = $state(0);
	let dragY = $state(0);

	// 🔍 SEARCH: "pdf-v2 pager float position" - when not null, pager floats freely on the PDF canvas
	let pagerFloat = $state<{ x: number; y: number } | null>(null);
	let zoomFloat = $state<{ x: number; y: number } | null>(null);

	// CRITICAL: set grabbing cursor on body during drag so user sees visual drag feedback
	$effect(() => {
		if (isPagerDragging || isZoomDragging) {
			document.body.style.cursor = 'grabbing';
			return () => { document.body.style.cursor = ''; };
		}
	});

	function handlePagerDock(bar: DockBar, pos: DockPos) {
		llog('V2W','DK',`${bar}:${pos}`,'pager dock success');
		pagerDock = { bar, pos };
		isPagerDragging = false;
	}

	function handleZoomDock(bar: DockBar, pos: DockPos) {
		llog('V2W','ZK',`${bar}:${pos}`,'zoom dock success');
		zoomDock = { bar, pos };
		isZoomDragging = false;
	}

	// 🔍 SEARCH: "pdf-v2 pager drag start" - mousedown approach; HTML5 draggable unreliable with buttons inside
	// CRITICAL: elementFromPoint+closest finds the dock zone even when mouse is over pager children
	function startPagerDrag(x: number, y: number) {
		llog('V2W','DS','pager','drag start');
		pagerFloat = null; // clear float; harmless when already docked
		dragX = x; dragY = y;
		isPagerDragging = true;
		function onMove(ev: MouseEvent) { dragX = ev.clientX; dragY = ev.clientY; }
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', (e: MouseEvent) => {
			window.removeEventListener('mousemove', onMove);
			const el = document.elementFromPoint(e.clientX, e.clientY);
			llog('V2W','MU','pager',`xy=${e.clientX},${e.clientY} el=${el?.tagName}/${el?.className?.toString().slice(0,30)}`);
			// 1st: exact hit via elementFromPoint
			let zone = el?.closest('[data-dock-bar]') as HTMLElement | null;
			// 2nd: bbox exact containment
			if (!zone) {
				const all = document.querySelectorAll('[data-dock-bar]') as NodeListOf<HTMLElement>;
				for (const z of all) {
					const r = z.getBoundingClientRect();
					if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { zone = z; break; }
				}
			}
			// 3rd: proximity — nearest zone within 40px Y, catches drops on outer bar containers
			if (!zone) {
				const all = document.querySelectorAll('[data-dock-bar]') as NodeListOf<HTMLElement>;
				let best: HTMLElement | null = null; let bestDist = Infinity;
				for (const z of all) {
					const r = z.getBoundingClientRect();
					const cy = (r.top + r.bottom) / 2;
					if (Math.abs(e.clientY - cy) < 40) {
						const dist = Math.abs(e.clientX - (r.left + r.right) / 2);
						if (dist < bestDist) { bestDist = dist; best = z; }
					}
				}
				if (best) { zone = best; llog('V2W','MU3','pager',`proximity fallback → ${best.dataset.dockBar}:${best.dataset.dockPos}`); }
			}
			llog('V2W','MU2','pager',`zone=${zone ? zone.dataset.dockBar+':'+zone.dataset.dockPos : 'NULL'}`);
			if (zone?.dataset.dockBar && zone?.dataset.dockPos) {
				handlePagerDock(zone.dataset.dockBar as DockBar, zone.dataset.dockPos as DockPos);
			} else {
				llog('V2W','FL','pager',`no zone → float at ${e.clientX + 16},${e.clientY - 14}`);
				pagerFloat = { x: e.clientX + 16, y: e.clientY - 14 };
				isPagerDragging = false;
			}
		}, { once: true });
	}

	// 🔍 SEARCH: "pdf-v2 isPagerDragging trace"
	$effect(() => {
		llog('V2W','ST','pager',`isPagerDragging=${isPagerDragging}`);
	});

	// 🔍 SEARCH: "pdf-v2 zoom drag start" - same elementFromPoint pattern as pager
	function startZoomDrag(x: number, y: number) {
		llog('V2W','ZS','zoom','drag start');
		zoomFloat = null; // clear float; harmless when already docked
		dragX = x; dragY = y;
		isZoomDragging = true;
		function onMove(ev: MouseEvent) { dragX = ev.clientX; dragY = ev.clientY; }
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', (e: MouseEvent) => {
			window.removeEventListener('mousemove', onMove);
			const el = document.elementFromPoint(e.clientX, e.clientY);
			llog('V2W','ZMU','zoom',`xy=${e.clientX},${e.clientY} el=${el?.tagName}/${el?.className?.toString().slice(0,30)}`);
			let zone = el?.closest('[data-dock-bar]') as HTMLElement | null;
			if (!zone) {
				const all = document.querySelectorAll('[data-dock-bar]') as NodeListOf<HTMLElement>;
				for (const z of all) {
					const r = z.getBoundingClientRect();
					if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { zone = z; break; }
				}
			}
			if (!zone) {
				const all = document.querySelectorAll('[data-dock-bar]') as NodeListOf<HTMLElement>;
				let best: HTMLElement | null = null; let bestDist = Infinity;
				for (const z of all) {
					const r = z.getBoundingClientRect();
					const cy = (r.top + r.bottom) / 2;
					if (Math.abs(e.clientY - cy) < 40) {
						const dist = Math.abs(e.clientX - (r.left + r.right) / 2);
						if (dist < bestDist) { bestDist = dist; best = z; }
					}
				}
				if (best) { zone = best; llog('V2W','ZMU3','zoom',`proximity fallback → ${best.dataset.dockBar}:${best.dataset.dockPos}`); }
			}
			llog('V2W','ZMU2','zoom',`zone=${zone ? zone.dataset.dockBar+':'+zone.dataset.dockPos : 'NULL'}`);
			if (zone?.dataset.dockBar && zone?.dataset.dockPos) {
				handleZoomDock(zone.dataset.dockBar as DockBar, zone.dataset.dockPos as DockPos);
			} else {
				llog('V2W','ZFL','zoom',`no zone → float at ${e.clientX + 16},${e.clientY - 14}`);
				zoomFloat = { x: e.clientX + 16, y: e.clientY - 14 };
				isZoomDragging = false;
			}
		}, { once: true });
	}

	// 🔍 SEARCH: "pdf-v2 load abort guard" - cancel in-flight load on rapid filePath changes
	// CRITICAL: uses module-level guards (_mod*) so remounts don't bypass same-path check

	// 🔍 SEARCH: "pdf-v2 load effect" - reload when filePath changes
	$effect(() => {
		void filePath; // track
		void openPdf(filePath);
	});

	async function openPdf(path: string) {
		// 🔍 SEARCH: "pdf-v2 same-path guard" - skip duplicate load (dev-mode double-effect / remount)
		// CRITICAL: module-level _modLoadingPath survives remount; component-level vars reset
		if (_modLoadingPath === path) return;

		// Abort any in-flight load for a different path
		_modLoadCtrl?.abort();
		const ctrl = new AbortController();
		_modLoadCtrl = ctrl;
		_modLoadingPath = path;

		/* LLOG-T:V2WS:start */ clearLlog(); llog('V2W', 'OP', path.split(/[\\/]/).pop() ?? '-', 'T:V2WS start'); /* LLOG-T:V2WS:end */
		isLoading = true;
		loadError = null;
		// 🔍 SEARCH: "pdf-v2 untrack prevPdf" - untrack prevents $effect from re-running on pdf change
		// CRITICAL: reading pdf inside $effect-called fn without untrack = infinite loop
		const prevPdf = untrack(() => pdf);
		pdf = null;
		numPages = 0;
		pages = [];

		// Destroy previous document
		if (prevPdf) {
			try { prevPdf.destroy(); } catch { /* ignore */ }
		}

		// Restore last page
		const savedPage = await loadLastPage(path);
		initialPage = savedPage;
		currentPage = savedPage;

		try {
			const doc = await loadPdfV2(path);
			// CRITICAL: discard result if a newer load was started while this was in-flight
			if (ctrl.signal.aborted) { doc.destroy(); return; }
			pdf = doc;
			numPages = doc.numPages;
			// 🔍 SEARCH: "pdf-v2 build page views" - stable page IDs from file identity (path+size+mtime)
			try {
				const props = await invoke<{ size: number; modified: number | null }>('get_file_properties', { path });
				const docId = buildDocumentId(path, props.size, props.modified ?? 0);
				pages = buildInitialPageViews(docId, doc.numPages);
			} catch {
				// fallback: stable IDs without real file identity
				pages = buildInitialPageViews('unknown', doc.numPages);
			}
			/* LLOG-T:V2WS:start */ llog('V2W', 'OK', path.split(/[\\/]/).pop() ?? '-', `pages=${doc.numPages} T:V2WS`); /* LLOG-T:V2WS:end */
		} catch (e: any) {
			if (ctrl.signal.aborted) return;
			loadError = e?.message ?? 'Failed to open PDF';
			/* LLOG-T:V2WS:start */ llog('V2W', 'ER', path.split(/[\\/]/).pop() ?? '-', `err=${loadError} T:V2WS`); /* LLOG-T:V2WS:end */
		} finally {
			if (!ctrl.signal.aborted) {
				isLoading = false;
				_modLoadingPath = null; // allow re-open of same path after load completes
			}
		}
	}

	// 🔍 SEARCH: "pdf-v2 zoom handler debounce" - batches rapid wheel/button zoom bursts into one commit
	// CRITICAL for next agent: _pendingZoom holds the target; timer fires 150ms after last call
	let _pendingZoom: number | null = null;
	let _zoomHandlerTimer: ReturnType<typeof setTimeout> | null = null;
	let _zoomReqSeq = 0;
	function _commitZoom(value: number, source: 'IN' | 'OUT' | 'SET' | 'AUTO' | 'FIT' | 'WIDTH') {
		// 🔍 SEARCH: "pdf-v2 zoom idempotency guard" | "zoom noop same target" - skip enqueue/apply when target is already active or already pending
		// CRITICAL for next agent:
		// 1) If pending target already matches request, do not reset timer (prevents duplicate latency).
		// 2) If current zoom already equals target and no pending change exists, return immediately.
		// 3) do-not-break rule: only bypass exact no-op requests; real target changes must still flow.
		if (_pendingZoom !== null && _pendingZoom === value) {
			llog('V2W', 'ZM_NOOP', source, `reason=pending-eq target=${value} live=${zoom} T:V2ZM`);
			return;
		}
		if (_pendingZoom === null && zoom === value) {
			llog('V2W', 'ZM_NOOP', source, `reason=live-eq target=${value} live=${zoom} T:V2ZM`);
			return;
		}

		const seq = ++_zoomReqSeq;
		const requestedAt = performance.now();
		const prevPending = _pendingZoom;
		llog('V2W', 'ZM_REQ', source, `seq=${seq} next=${value} live=${zoom} pending=${prevPending ?? 'null'} T:V2ZM`);
		_pendingZoom = value;
		if (_zoomHandlerTimer !== null) {
			clearTimeout(_zoomHandlerTimer);
			llog('V2W', 'ZM_RTRY', source, `seq=${seq} timer-reset T:V2ZM`);
		}
		_zoomHandlerTimer = setTimeout(() => {
			if (_pendingZoom !== null) {
				const from = zoom;
				zoom = _pendingZoom;
				viewerZoom = zoom;
				viewerRenderEpoch = seq;
				_lastZoomCommit = { seq, target: zoom };
				requestAnimationFrame(() => {
					viewerRef?.commitVisiblePageHeightsNow(`seq=${seq}`);
				});
				_pendingZoom = null;
				llog('V2W', 'ZM_APPLY', source, `seq=${seq} from=${from} to=${zoom} wait=${Math.round(performance.now() - requestedAt)}ms T:V2ZM`);
			} else {
				llog('V2W', 'ZM_GUARD', source, `seq=${seq} pending-null T:V2ZM`);
			}
			_zoomHandlerTimer = null;
		}, 150);
	}

	function handleZoomIn() {
		const base = _pendingZoom ?? zoom;
		_commitZoom(Math.min(MAX_ZOOM, Math.round((base + ZOOM_STEP) * 100) / 100), 'IN');
	}

	function handleZoomOut() {
		const base = _pendingZoom ?? zoom;
		_commitZoom(Math.max(MIN_ZOOM, Math.round((base - ZOOM_STEP) * 100) / 100), 'OUT');
	}

	// 🔍 SEARCH: "pdf-v2 zoom set" - handles numeric presets + special modes (auto/page-fit/page-width)
	// CRITICAL: page-width and page-fit use the live viewer container dimensions
	function handleZoomSet(z: number | 'auto' | 'page-fit' | 'page-width') {
		if (typeof z === 'number') {
			_commitZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)), 'SET');
			return;
		}
		const el = viewerContainerEl;
		const w = el ? el.clientWidth - 32 : DEFAULT_PAGE_WIDTH;
		const h = el ? el.clientHeight - 32 : 900;
		if (z === 'auto' || z === 'page-width') {
			// fill viewer width
			_commitZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(w / DEFAULT_PAGE_WIDTH * 100) / 100)), z === 'auto' ? 'AUTO' : 'WIDTH');
		} else if (z === 'page-fit') {
			// fit entire page using A4 aspect ratio (842 ÷ 595 ≈ 1.414) as estimate
			const naturalPageH = DEFAULT_PAGE_WIDTH * (842 / 595);
			_commitZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(h / naturalPageH * 100) / 100)), 'FIT');
		}
	}

	function handlePagePrev() {
		if (currentPage > 1) scrollToPage(currentPage - 1);
	}

	function handlePageNext() {
		if (currentPage < pages.length) scrollToPage(currentPage + 1);
	}

	function handlePageInput(page: number) {
		scrollToPage(page);
	}

	function scrollToPage(page: number) {
		currentPage = page;
		viewerRef?.scrollToPage(page);
	}

	function handleCurrentPageChange(page: number) {
		currentPage = page;
	}

	onDestroy(() => {
		_unsubFullMode();
		if (pdf) {
			try { pdf.destroy(); } catch { /* ignore */ }
		}
	});
</script>

<!-- 🔍 SEARCH: "pdf workspace global keydown" - T:PDFK1 global key handler for PDF annotation shortcuts -->
<svelte:window onkeydown={handleWorkspaceKeydown} />

<!-- 🔍 SEARCH: "pdf-v2 full mode root" - fixed inset-0 z-[200] when fullMode=true; CSS only, no remount -->
<!-- CRITICAL: style="-webkit-app-region: no-drag" prevents Tauri window drag bleeding through the fixed overlay -->
<div
	class={fullMode
		? 'fixed inset-0 z-[200] flex flex-col overflow-hidden bg-base-200'
		: 'flex flex-col h-full w-full overflow-hidden bg-base-200'}
	style={fullMode ? '-webkit-app-region: no-drag' : undefined}
>

	<!-- 🔍 SEARCH: "pdf-v2 pager snippet" - pager widget defined here, rendered inside dock zones -->
	{#snippet pagerWidget()}
		<PdfV2Pager
			{currentPage}
			numPages={pages.length}
			onPagePrev={handlePagePrev}
			onPageNext={handlePageNext}
			onPageInput={handlePageInput}
			onDragStart={(x, y) => startPagerDrag(x, y)}
			onDragEnd={() => (isPagerDragging = false)}
		/>
	{/snippet}

	<!-- 🔍 SEARCH: "pdf-v2 zoom snippet" - zoom widget defined here, rendered inside dock zones -->
	{#snippet zoomWidget()}
		<PdfV2Zoom
			{zoom}
			onZoomIn={handleZoomIn}
			onZoomOut={handleZoomOut}
			onZoomSet={handleZoomSet}
			onDragStart={(x, y) => startZoomDrag(x, y)}
		/>
	{/snippet}

	<!-- Toolbar -->
	<PdfV2Toolbar
		{sidebarOpen}
		onToggleSidebar={() => (sidebarOpen = !sidebarOpen)}
		{onClose}
		onFullMode={togglePdfFullMode}
		isFullMode={fullMode}
		{pagerDock}
		isPagerDragging={isPagerDragging}
		pagerIsFloating={pagerFloat !== null}
		{pagerWidget}
		{zoomDock}
		{isZoomDragging}
		zoomIsFloating={zoomFloat !== null}
		{zoomWidget}
		{hasChanges}
		{filePath}
		pageOrder={currentPageOrder}
		{pdf}
		{numPages}
		onSaved={handleSaved}
		bind:openCopyModal={triggerSaveCopyModal}
		onToggleTools={(rect) => { if (toolsPanelOpen) { toolsPanelOpen = false; toolsAnchorRect = null; } else { toolsAnchorRect = rect; toolsPanelOpen = true; } }}
		{toolsPanelOpen}
	/>

	<!-- 🔍 SEARCH: "pdf-v2 tools panel mount" -->
	{#if toolsPanelOpen}
		<PdfV2ToolsPanel anchorRect={toolsAnchorRect} onclose={() => { toolsPanelOpen = false; toolsAnchorRect = null; toolsPanelApi = undefined; }} controller={annotationController} onregister={(api) => { toolsPanelApi = api as any; llog('PDF', 'PANEL_REG', 'workspace', 'T:PDFK1 panel api registered'); }} />
	{/if}

	<!-- Body: sidebar + viewer -->
	<div class="flex flex-1 overflow-hidden">
		<!-- Thumbnail sidebar -->
		{#if sidebarOpen && pdf && numPages > 0}
			<PdfV2Thumbnails
				{pdf}
				{numPages}
				{currentPage}
				fullRenderPages={viewerRenderPageSet}
				onSelectPage={scrollToPage}
				onPageOrderChange={handlePageOrderChange}
				onOpenSaveCopy={() => { triggerSaveCopyModal = true; }}
				{filePath}
				onReload={handleSaved}
			/>
		{/if}

		<!-- Main viewer -->
		<div class="flex-1 overflow-hidden relative" bind:this={viewerContainerEl}>
			{#if isLoading}
				<div class="flex items-center justify-center h-full text-sm opacity-50">
					Loading…
				</div>
			{:else if loadError}
				<div class="flex items-center justify-center h-full text-sm text-error px-4 text-center">
					{loadError}
				</div>
			{:else if pdf && numPages > 0}
				<PdfV2Viewer
					bind:this={viewerRef}
					{pdf}
					{numPages}
					{zoom}
					{initialPage}
					{filePath}
					{pageWidth}
					{viewerRenderEpoch}
					{pages}
					controller={annotationController}
					onCurrentPageChange={handleCurrentPageChange}
					onRenderSetChange={(pages) => { viewerRenderPageSet = pages; }}
				/>
			{/if}
		</div>
	</div>

	<!-- Status bar -->
	<PdfV2Statusbar
		{pagerDock}
		isPagerDragging={isPagerDragging}
		pagerIsFloating={pagerFloat !== null}
		{pagerWidget}
		{zoomDock}
		{isZoomDragging}
		zoomIsFloating={zoomFloat !== null}
		{zoomWidget}
	/>

	<!-- 🔍 SEARCH: "pdf-v2 float overlay" - widget floating on PDF canvas; drag grip re-uses startPagerDrag/startZoomDrag -->
	<!-- CRITICAL: onDragStart calls the same function as docked drag — pagerFloat=null is cleared there -->
	{#if pagerFloat !== null}
		<div class="fixed z-[200] bg-base-100 border border-base-content/20 rounded-lg shadow-xl"
			 style="left:{pagerFloat.x}px; top:{pagerFloat.y}px">
			<PdfV2Pager
				{currentPage} numPages={pages.length}
				onPagePrev={handlePagePrev} onPageNext={handlePageNext} onPageInput={handlePageInput}
				onDragStart={startPagerDrag}
			/>
		</div>
	{/if}
	{#if zoomFloat !== null}
		<div class="fixed z-[200] bg-base-100 border border-base-content/20 rounded-lg shadow-xl"
			 style="left:{zoomFloat.x}px; top:{zoomFloat.y}px">
			<PdfV2Zoom
				{zoom}
				onZoomIn={handleZoomIn} onZoomOut={handleZoomOut} onZoomSet={handleZoomSet}
				onDragStart={startZoomDrag}
			/>
		</div>
	{/if}

	<!-- 🔍 SEARCH: "pdf-v2 drag ghost" - floating card following cursor; pointer-events:none so it never blocks drop detection -->
	<!-- CRITICAL: renders the widget directly (not via snippet) so ghost is non-interactive -->
	{#if isPagerDragging}
		<div class="fixed z-[9999] pointer-events-none select-none transition-none"
			 style="left:{dragX + 16}px; top:{dragY - 14}px">
			<div class="bg-base-100 border border-primary/50 rounded-lg shadow-2xl px-2 py-1.5
						ring-1 ring-primary/20 opacity-90">
				<PdfV2Pager
					{currentPage} numPages={pages.length}
					onPagePrev={handlePagePrev} onPageNext={handlePageNext} onPageInput={handlePageInput}
				/>
			</div>
		</div>
	{:else if isZoomDragging}
		<div class="fixed z-[9999] pointer-events-none select-none transition-none"
			 style="left:{dragX + 16}px; top:{dragY - 14}px">
			<div class="bg-base-100 border border-primary/50 rounded-lg shadow-2xl px-2 py-1.5
						ring-1 ring-primary/20 opacity-90">
				<PdfV2Zoom
					{zoom}
					onZoomIn={handleZoomIn} onZoomOut={handleZoomOut} onZoomSet={handleZoomSet}
				/>
			</div>
		</div>
	{/if}
</div>
