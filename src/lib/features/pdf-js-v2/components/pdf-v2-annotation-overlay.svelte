<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-annotation-overlay.svelte
USED BY: pdf-v2-viewer.svelte (one instance per page slot)
PURPOSE: SVG annotation layer over a single PDF page.
         Renders committed annotations + live draft while drawing.
         Full pointer state machine: draw / select / move / resize / rotate / marquee.
CRITICAL:
  1) Overlay is position:absolute inset-0 z-10 over the PdfV2Canvas.
	2) pointer-events:auto only when activeTool is 'shape'/'highlight', 'eraser', 'select', or 'text'.
  3) Coordinates are normalized 0-1 relative to THIS page's CSS dimensions.
  4) Do-not-break rule: never mutate controller.annotations directly — always use controller methods.
  5) SVG viewBox = "0 0 1 1" so all geometry uses normalized coords directly.
  6) Jitter gate uses screen-pixel clientX/clientY travel, NOT normalized deltas.
  7) Selection handles and draw phase are mutually exclusive — never shown simultaneously.
  8) Space key blocks draw/select; let scroll handler take over.
====================================================================
-->
<script lang="ts">
	import { llog } from '$lib/system/logging/llog';
	import type {
		PdfAnnotationController,
		PdfCornerRadiusHandle,
		PdfAnnotationRect,
		PdfResizeHandle,
	} from '../services/pdf-annotation-controller.svelte';

	interface Props {
		controller: PdfAnnotationController;
		pageNumber: number;
		pageWidthPx: number;
		pageHeightPx: number;
	}

	let { controller, pageNumber, pageWidthPx, pageHeightPx }: Props = $props();

	let overlayEl: HTMLDivElement | null = $state(null);
	// 🕐 CHANGED: 2026-06-08 00:00 — replace textarea with contenteditable; type widened
	// 🔍 SEARCH: "pdf text wysiwyg input element" - contenteditable div replaces textarea
	let textInputEl: HTMLElement | null = $state(null);

	// 🔍 SEARCH: "pdf overlay keyboard focus" | "selected annotation keyboard control"
	// CRITICAL for next agent:
	// 1) Delete/Backspace/Escape only work when the annotation overlay owns focus.
	// 2) Keep focus local to the clicked page overlay so P3/global key handlers do not steal selection keys.
	// 3) do-not-break rule: use preventScroll focus so zoom/scroll position never jumps during selection.
	function focusOverlay(): void {
		overlayEl?.focus({ preventScroll: true });
		/* LLOG-T:PDR6:start */
		llog('PA', 'KF', `page=${pageNumber}`, `T:${PDF_DRAW_TRACE_ID} KEY focusOverlay active=${document.activeElement === overlayEl ? 'overlay' : 'other'}`);
		/* LLOG-T:PDR6:end */
	}

	// ── Space-key pan guard ───────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf overlay space key guard" | "pan blocks draw"
	let spaceHeld = $state(false);

	// ── Pointer state machine ─────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf overlay pointer phase" | "draw move resize rotate marquee"
	// CRITICAL for next agent: exactly one mode active at a time.
	type PointerPhase =
		| { mode: 'idle' }
		| { mode: 'draw'; page: number }
		| { mode: 'move'; ids: string[]; lastNorm: { x: number; y: number }; moved: boolean; startClient: { x: number; y: number } }
		| { mode: 'resize'; id: string; handle: PdfResizeHandle; lastNorm: { x: number; y: number } }
		| { mode: 'radius'; id: string; handle: PdfCornerRadiusHandle }
		| { mode: 'rotate'; id: string; centerNorm: { x: number; y: number }; lastAngleDeg: number; startedAngleDeg: number }
		// 🔍 SEARCH: "pdf line endpoint drag phase" - drag ep1/ep2 to reposition line endpoint
		| { mode: 'lineEndpoint'; id: string; endpoint: 'ep1' | 'ep2' }
		| { mode: 'marquee'; startNorm: { x: number; y: number }; currentNorm: { x: number; y: number } };

	let phase = $state<PointerPhase>({ mode: 'idle' });
	let activePointerId = $state<number | null>(null);

	// Jitter gate for draw — screen px travel
	let _drawStartClient = { x: 0, y: 0 };
	let _drawJitterPassed = false;
	let _drawMaxDragPx = 0;
	let _drawPointerType = 'mouse';
	// 🕐 CHANGED: 2026-06-06 00:00 — add temporary rectangle draw trace logs
	// 🔍 SEARCH: "pdf draw temp logs" | "T:PDR6 rectangle trace"
	// Intent: trace pointer draw routing without noisy per-move spam so llog shows where rectangle creation is dropped.
	const PDF_DRAW_TRACE_ID = 'PDR6';
	function logPdfDraw(event: string, note: string, context = `page=${pageNumber}`): void {
		llog('PA', event, context, `T:${PDF_DRAW_TRACE_ID} ${note}`);
	}
	// 🔍 SEARCH: "pdf keyboard nudge trace" | "T:PDR6 KEY"
	// CRITICAL for next agent: key debug logs are temporary diagnostics for arrow-key movement/focus gates.
	function logPdfKey(event: string, note: string, context = `page=${pageNumber}`): void {
		llog('PA', event, context, `T:${PDF_DRAW_TRACE_ID} KEY ${note}`);
	}
	// 🔍 SEARCH: "pdf annotation overlay active check" | "pointer-events gate"
	const isDrawingActive = $derived(
		controller.activeTool === 'shape' ||
		controller.activeTool === 'whiteout' ||
		controller.activeTool === 'highlight' ||
		controller.activeTool === 'line' ||
		controller.activeTool === 'dash-line' ||
		controller.activeTool === 'arrow'
	);
	// 🕐 CHANGED: 2026-06-13 00:00 — eraser tool active gate for overlay hit-delete flow
	// 🔍 SEARCH: "pdf eraser active gate" | "eraser pointer capture"
	// CRITICAL for next agent:
	// 1) Eraser must capture overlay clicks even when select/draw are inactive.
	// 2) Eraser behavior is click-hit delete only; no drag/select side effects.
	// 3) do-not-break rule: keep draw/select/text tool gates unchanged.
	const isEraserActive = $derived(controller.activeTool === 'eraser');
	const isSelectActive  = $derived(controller.activeTool === 'select');
	// 🕐 CHANGED: 2026-06-07 00:10 — add text-tool overlay capture and inline editor focus flow
	// 🔍 SEARCH: "pdf text overlay capture" | "text editor focus"
	// Intent: the PDF text tool needs the same overlay ownership as shape/select so clicks can open inline text input and selected text can still move/resize without the viewer stealing focus.
	const isTextActive    = $derived(controller.activeTool === 'text');
	const capturePointers = $derived((isDrawingActive || isEraserActive || isSelectActive || isTextActive) && !spaceHeld);

	// Annotations for this page (sorted by zIndex via controller)
	const pageAnnotations = $derived(controller.annotationsForPage(pageNumber));
	const pageSvgAnnotations = $derived(pageAnnotations.filter((ann) => ann.type !== 'text'));
	const pageTextAnnotations = $derived(pageAnnotations.filter((ann) => ann.type === 'text'));

	// Draft (only on the page currently being drawn)
	const pageDraft = $derived(
		controller.isDrawing && controller.draftAnnotation?.pageNumber === pageNumber
			? controller.draftAnnotation
			: null
	);

	// 🔍 SEARCH: "pdf overlay viewport size registration" | "shape popup px size"
	// CRITICAL for next agent:
	// 1) Keep the controller informed about the current rendered page size so popup size editing can use px units.
	// 2) This must stay reactive to zoom / virtualization size changes.
	// 3) do-not-break rule: registration is view-only and must not affect draw/selection behavior.
	$effect(() => {
		controller.setPageViewportSize(pageNumber, pageWidthPx, pageHeightPx);
	});

	// 🕐 CHANGED: 2026-06-08 00:00 — focus contenteditable; set initial text; cursor to end
	// 🔍 SEARCH: "pdf text wysiwyg focus effect" - focus + seed innerText for edit-existing flow
	$effect(() => {
		if (!controller.isTextEditing) return;
		if (controller.textAnchor?.pageNumber !== pageNumber) return;
		const el = textInputEl;
		if (!el) return;
		// seed existing text for edit-existing flow (new input starts empty)
		if (controller.textDraftValue && el.innerText !== controller.textDraftValue) {
			el.innerText = controller.textDraftValue;
		}
		el.focus();
		// move caret to end
		const range = document.createRange();
		const sel = window.getSelection();
		range.selectNodeContents(el);
		range.collapse(false);
		sel?.removeAllRanges();
		sel?.addRange(range);
	});

	// Selected annotations on this page
	const pageSelectedIds = $derived(
		controller.selectedIds.filter(id =>
			controller.annotations.find(a => a.id === id && a.pageNumber === pageNumber)
		)
	);

	// Marquee rect in normalized coords
	const marqueeRect = $derived.by(() => {
		if (phase.mode !== 'marquee') return null;
		const s = phase.startNorm;
		const c = phase.currentNorm;
		return {
			x: Math.min(s.x, c.x),
			y: Math.min(s.y, c.y),
			w: Math.abs(c.x - s.x),
			h: Math.abs(c.y - s.y),
		};
	});

	// Cursor based on hover / phase
	let hoverHandle = $state<(PdfResizeHandle | PdfCornerRadiusHandle) | null>(null);
	let hoverAnnotationId = $state<string | null>(null);
	// 🔍 SEARCH: "pdf line endpoint hover" - tracks which ep circle is under pointer for cursor + hit feedback
	let hoverLineEndpoint = $state<{ id: string; endpoint: 'ep1' | 'ep2' } | null>(null);
	const RESIZE_HANDLE_KEYS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
	const RADIUS_HANDLE_KEYS = ['radius-nw', 'radius-ne', 'radius-se', 'radius-sw'] as const;

	const overlayStyle = $derived.by(() => {
		let cursor = 'default';
		// hover over a resize handle always wins so the user sees the <-> arrow even in draw mode
		if (phase.mode === 'resize')      cursor = handleCursor(phase.handle);
		else if (hoverHandle === 'rotate') cursor = 'grab';
		else if (hoverHandle)              cursor = handleCursor(hoverHandle);
		else if (phase.mode === 'move')   cursor = 'grabbing';
		else if (phase.mode === 'rotate') cursor = 'grabbing';
		else if (phase.mode === 'lineEndpoint') cursor = 'crosshair';
		// 🔍 SEARCH: "pdf line endpoint hover cursor" - crosshair when hovering endpoint circle
		else if (hoverLineEndpoint)        cursor = 'crosshair';
		// 🔍 SEARCH: "pdf drag cursor grab" | "annotation body hover cursor"
		// CRITICAL for next agent:
		// 1) When an annotation body is draggable, show an explicit drag affordance (`grab`/`grabbing`) instead of the generic draw crosshair.
		// 2) Resize/rotate handles still override the body cursor.
		// 3) do-not-break rule: empty-canvas draw/select fallback remains tool-driven below.
		else if (hoverAnnotationId) cursor = 'grab';
		else if (isDrawingActive)         cursor = 'crosshair';
		else if (isTextActive)            cursor = 'text';
		return `cursor:${cursor}; pointer-events:${capturePointers ? 'auto' : 'none'};`;
	});

	function drawDragStartThresholdPx(pointerType: string | null | undefined): number {
		return pointerType === 'touch' ? 6 : 4;
	}

	function drawKeepMinThresholdPx(pointerType: string | null | undefined): number {
		return pointerType === 'touch' ? 8 : 6;
	}

	function releaseOverlayPointerCapture(pointerId: number): void {
		if (!overlayEl) return;
		try {
			overlayEl.releasePointerCapture(pointerId);
		} catch {
			// Pointer capture may already be gone when Tauri/WebView ends the gesture.
		}
	}

	function handleCursor(h: PdfResizeHandle): string {
		const map: Record<string, string> = {
			nw: 'nw-resize', n: 'n-resize', ne: 'ne-resize',
			e: 'e-resize', se: 'se-resize', s: 's-resize',
			sw: 'sw-resize', w: 'w-resize',
			'radius-nw': 'ew-resize', 'radius-ne': 'ew-resize',
			'radius-se': 'ew-resize', 'radius-sw': 'ew-resize',
		};
		return map[h] ?? 'default';
	}

	function isCornerRadiusHandle(handle: PdfResizeHandle | PdfCornerRadiusHandle): handle is PdfCornerRadiusHandle {
		return String(handle).startsWith('radius-');
	}

	// 🔍 SEARCH: "pdf overlay whiteout rotate handle" - whiteout selection should not expose rotation handle
	// CRITICAL for next agent: only whiteout annotations suppress rotation; all other tools keep rotate behavior unchanged.
	function hasRotationHandle(ann: PdfAnnotationRect): boolean {
		return !ann.isWhiteout;
	}

	function normalizeAngleDeg(deg: number): number {
		return ((deg % 360) + 360) % 360;
	}

	function maybeSnapAngleDeg(deg: number, step: 15 | 45, toleranceDeg: number): number {
		const normalized = normalizeAngleDeg(deg);
		const snapped = Math.round(normalized / step) * step;
		const snappedNorm = normalizeAngleDeg(snapped);
		const diff = Math.min(Math.abs(normalized - snappedNorm), 360 - Math.abs(normalized - snappedNorm));
		return diff <= toleranceDeg ? snappedNorm : normalized;
	}

	// 🔍 SEARCH: "pdf overlay finalize pointer" | "window pointerup fallback"
	// CRITICAL for next agent:
	// 1) WebView/Tauri can occasionally drop overlay-scoped pointerup/pointercancel even after pointer capture.
	// 2) Finalizing through one shared helper keeps overlay + window fallback behavior identical.
	// 3) do-not-break rule: only the active captured pointer may end the current gesture.
	function finalizePointerPhase(kind: 'up' | 'cancel', pointerId: number, shiftKey = false): void {
		if (activePointerId !== null && pointerId !== activePointerId) return;
		releaseOverlayPointerCapture(pointerId);
		snapGuides = [];

		if (phase.mode === 'draw') {
			const keepThreshold = drawKeepMinThresholdPx(_drawPointerType);
			lineAxisGuides = [];
			if (_drawMaxDragPx <= keepThreshold) {
				if (kind === 'cancel') {
					/* LLOG-T:PDR6:start */ logPdfDraw('PC', `result=cancel drag=${_drawMaxDragPx.toFixed(1)} keep=${keepThreshold}`); /* LLOG-T:PDR6:end */
				} else {
					/* LLOG-T:PDR6:start */ logPdfDraw('UP', `result=cancel drag=${_drawMaxDragPx.toFixed(1)} keep=${keepThreshold}`); /* LLOG-T:PDR6:end */
				}
				controller.cancelDraw();
			} else {
				if (kind === 'cancel') {
					/* LLOG-T:PDR6:start */ logPdfDraw('PC', `result=commit drag=${_drawMaxDragPx.toFixed(1)} draft=${controller.draftAnnotation?.w.toFixed(4) ?? 'na'}x${controller.draftAnnotation?.h.toFixed(4) ?? 'na'}`); /* LLOG-T:PDR6:end */
				} else {
					/* LLOG-T:PDR6:start */ logPdfDraw('UP', `result=commit drag=${_drawMaxDragPx.toFixed(1)} draft=${controller.draftAnnotation?.w.toFixed(4) ?? 'na'}x${controller.draftAnnotation?.h.toFixed(4) ?? 'na'}`); /* LLOG-T:PDR6:end */
				}
				controller.commitDraw();
			}
			_drawMaxDragPx = 0;
			activePointerId = null;
			phase = { mode: 'idle' };
			return;
		}

		if (phase.mode === 'move') {
			if (phase.moved) controller.commitMove();
			activePointerId = null;
			phase = { mode: 'idle' };
			return;
		}

		if (phase.mode === 'resize') {
			controller.commitResize();
			activePointerId = null;
			phase = { mode: 'idle' };
			return;
		}

		if (phase.mode === 'radius') {
			controller.commitResize();
			activePointerId = null;
			phase = { mode: 'idle' };
			return;
		}

		if (phase.mode === 'rotate') {
			const current = controller.annotations.find((ann) => ann.id === phase.id);
			const before = normalizeAngleDeg(phase.startedAngleDeg);
			const after = normalizeAngleDeg(current?.rotation ?? phase.lastAngleDeg);
			if (Math.abs(after - before) > 0.0001) controller.commitRotate();
			activePointerId = null;
			phase = { mode: 'idle' };
			return;
		}

		// 🔍 SEARCH: "pdf line endpoint finalize" - commit history on pointer-up after endpoint drag
		if (phase.mode === 'lineEndpoint') {
			controller.commitMove();
			activePointerId = null;
			phase = { mode: 'idle' };
			return;
		}

		if (phase.mode === 'marquee') {
			const mr = marqueeRect;
			if (mr && (mr.w > 0.005 || mr.h > 0.005)) {
				const ids = annotationsInMarquee(mr.x, mr.y, mr.w, mr.h);
				if (shiftKey) {
					controller.selectMultiple([...new Set([...controller.selectedIds, ...ids])]);
				} else {
					controller.selectMultiple(ids);
				}
			}
			activePointerId = null;
			phase = { mode: 'idle' };
		}
	}

	// 🔍 SEARCH: "pdf overlay window pointer fallback" | "lost overlay pointerup"
	// CRITICAL for next agent: capture-phase window listeners are a safety net only; local overlay handlers still remain the primary path.
	$effect(() => {
		if (activePointerId === null || phase.mode === 'idle') return;
		const pointerId = activePointerId;
		const onWindowPointerUp = (e: PointerEvent): void => {
			if (e.pointerId !== pointerId) return;
			finalizePointerPhase('up', e.pointerId, e.shiftKey);
		};
		const onWindowPointerCancel = (e: PointerEvent): void => {
			if (e.pointerId !== pointerId) return;
			finalizePointerPhase('cancel', e.pointerId, e.shiftKey);
		};
		window.addEventListener('pointerup', onWindowPointerUp, true);
		window.addEventListener('pointercancel', onWindowPointerCancel, true);
		return () => {
			window.removeEventListener('pointerup', onWindowPointerUp, true);
			window.removeEventListener('pointercancel', onWindowPointerCancel, true);
		};
	});

	// ── Coord mapping ─────────────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf annotation coord map" | "mapClientToNorm"
	function mapToNorm(clientX: number, clientY: number): { x: number; y: number } {
		const rect = overlayEl?.getBoundingClientRect();
		if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
		return {
			x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
			y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
		};
	}

	// ── Handle geometry (screen px) ───────────────────────────────────────────
	// 🔍 SEARCH: "pdf overlay handle positions" | "resize handle screen coords"
	// CRITICAL: handles are in screen-px space; radius=6px; rotate offset 20px above top-center.
	const HANDLE_R = 6;
	const ROTATE_OFFSET_PX = 20;

	function cornerRadiusNorm(ann: PdfAnnotationRect): number {
		if (ann.type !== 'rounded-rect' || ann.cornerRadius <= 0) return 0;
		const shortSide = Math.max(0.001, Math.min(ann.w, ann.h));
		return Math.max(0, Math.min(shortSide * 0.5, (ann.cornerRadius / 100) * shortSide));
	}

	function getHandlePositions(ann: PdfAnnotationRect): Record<PdfResizeHandle | PdfCornerRadiusHandle, { x: number; y: number }> {
		const l = ann.x * pageWidthPx;
		const t = ann.y * pageHeightPx;
		const r = (ann.x + ann.w) * pageWidthPx;
		const b = (ann.y + ann.h) * pageHeightPx;
		const cx = (l + r) / 2;
		const cy = (t + b) / 2;
		const radiusNorm = cornerRadiusNorm(ann);
		return {
			nw: { x: l, y: t }, n: { x: cx, y: t },  ne: { x: r, y: t },
			w:  { x: l, y: cy },                       e: { x: r, y: cy },
			sw: { x: l, y: b }, s: { x: cx, y: b },   se: { x: r, y: b },
			'radius-nw': { x: (ann.x + radiusNorm) * pageWidthPx, y: t },
			'radius-ne': { x: (ann.x + ann.w - radiusNorm) * pageWidthPx, y: t },
			'radius-se': { x: r, y: (ann.y + ann.h - radiusNorm) * pageHeightPx },
			'radius-sw': { x: l, y: (ann.y + ann.h - radiusNorm) * pageHeightPx },
			rotate: { x: cx, y: t - ROTATE_OFFSET_PX },
		};
	}

	function hitHandle(clientX: number, clientY: number, ann: PdfAnnotationRect): (PdfResizeHandle | PdfCornerRadiusHandle) | null {
		const rect = overlayEl?.getBoundingClientRect();
		if (!rect) return null;
		const px = clientX - rect.left;
		const py = clientY - rect.top;
		const positions = getHandlePositions(ann);
		for (const [key, pos] of Object.entries(positions) as [(PdfResizeHandle | PdfCornerRadiusHandle), { x: number; y: number }][]) {
			if (isCornerRadiusHandle(key) && ann.type !== 'rounded-rect') continue;
			if (key === 'rotate' && !hasRotationHandle(ann)) continue;
			const r = key === 'rotate' ? 10 : isCornerRadiusHandle(key) ? HANDLE_R + 5 : HANDLE_R + 4; // extra hit area
			if (Math.hypot(px - pos.x, py - pos.y) <= r) return key;
		}
		return null;
	}

	// ── Annotation hit-test ───────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf overlay locked selectable" | "hitAnnotation top-most zIndex"
	// 1) Locked annotations must still be hittable/selectable so users can unlock and copy them.
	// 2) Edit mutations are blocked by controller method guards, not by hit-test exclusion.
	// 3) do-not-break rule: keep reverse zIndex hit order (top-most first).
	function hitAnnotation(normX: number, normY: number): PdfAnnotationRect | null {
		const sorted = [...pageAnnotations].reverse(); // already sorted asc, reverse = top first
		for (const ann of sorted) {
			if (ann.type === 'ellipse') {
				const cx = ann.x + ann.w / 2;
				const cy = ann.y + ann.h / 2;
				const nx = (normX - cx) / (ann.w / 2);
				const ny = (normY - cy) / (ann.h / 2);
				if (nx * nx + ny * ny <= 1) return ann;
			} else {
				// 🕐 CHANGED: 2026-06-15 — expand must be large enough to hit thin/zero-h lines
				// 🔍 SEARCH: "pdf hitAnnotation line expand" - axis-aligned lines have w=0 or h=0; expand ensures they are hittable
				// CRITICAL for next agent: use per-axis expand so a diagonal line gets normal AABB, but a perfectly
				// horizontal line (h≈0) still has a click target proportional to strokeWidth.
				const BASE_EXPAND = 0.005;
				const LINE_HIT_PX = 8; // minimum half-height hit zone in screen px for thin/degenerate lines
				const lineExpandX = pageWidthPx  > 0 ? LINE_HIT_PX / pageWidthPx  : BASE_EXPAND;
				const lineExpandY = pageHeightPx > 0 ? LINE_HIT_PX / pageHeightPx : BASE_EXPAND;
				const isLineType = ann.type === 'line' || ann.type === 'arrow';
				const ex = isLineType ? Math.max(BASE_EXPAND, lineExpandX) : BASE_EXPAND;
				const ey = isLineType ? Math.max(BASE_EXPAND, lineExpandY) : BASE_EXPAND;
				if (
					normX >= ann.x - ex && normX <= ann.x + ann.w + ex &&
					normY >= ann.y - ey && normY <= ann.y + ann.h + ey
				) return ann;
			}
		}
		return null;
	}

	// ── Marquee intersect ─────────────────────────────────────────────────────
	function annotationsInMarquee(mx: number, my: number, mw: number, mh: number): string[] {
		return pageAnnotations
			.filter(ann =>
				ann.x < mx + mw && ann.x + ann.w > mx &&
				ann.y < my + mh && ann.y + ann.h > my
			)
			.map(a => a.id);
	}

	// 🔍 SEARCH: "pdf line endpoint hit circle" - returns which endpoint circle (ep1/ep2) is under pointer
	// CRITICAL for next agent: uses screen-px distance to handle hit; must read overlayEl.getBoundingClientRect().
	function hitLineEndpoint(clientX: number, clientY: number, ann: PdfAnnotationRect): 'ep1' | 'ep2' | null {
		if (ann.type !== 'line' && ann.type !== 'arrow') return null;
		const rect = overlayEl?.getBoundingClientRect();
		if (!rect) return null;
		const px = clientX - rect.left;
		const py = clientY - rect.top;
		const ep = lineEndpoints(ann);
		const e1x = ep.x1 * pageWidthPx;
		const e1y = ep.y1 * pageHeightPx;
		const e2x = ep.x2 * pageWidthPx;
		const e2y = ep.y2 * pageHeightPx;
		const HIT = 13;
		if (Math.hypot(px - e1x, py - e1y) <= HIT) return 'ep1';
		if (Math.hypot(px - e2x, py - e2y) <= HIT) return 'ep2';
		return null;
	}

	function commitTextEdit(): void {
		controller.commitTextInput(controller.textDraftValue);
	}

	function cancelTextEdit(): void {
		controller.cancelTextInput();
	}

	function onTextInputKeydown(e: KeyboardEvent): void {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
			e.preventDefault();
			e.stopPropagation();
			controller.setTextBold(!controller.textBold);
			return;
		}
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
			e.preventDefault();
			e.stopPropagation();
			controller.setTextItalic(!controller.textItalic);
			return;
		}
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'u') {
			e.preventDefault();
			e.stopPropagation();
			controller.setTextUnderline(!controller.textUnderline);
			return;
		}
		if (e.key === 'Enter') {
			if (e.shiftKey) return;
			e.preventDefault();
			e.stopPropagation();
			commitTextEdit();
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			cancelTextEdit();
		}
	}

	// 🔍 SEARCH: "pdf text input blur guard" | "keep text editor open on style popup"
	// CRITICAL for next agent:
	// 1) Switching focus from page text editor into text style popup must NOT auto-commit/close editing.
	// 2) Blur to any non-style-popup target still commits text edit as before.
	// 3) do-not-break rule: Enter/Escape commit/cancel path stays in onTextInputKeydown.
	function onTextInputBlur(e: FocusEvent): void {
		const next = e.relatedTarget;
		if (next instanceof Element && next.closest('.pdf-text-style-popup')) {
			requestAnimationFrame(() => textInputEl?.focus());
			return;
		}
		commitTextEdit();
	}

	// ── Snap guides state (transient — not persisted) ─────────────────────────
	// Populated by pdf-annotation-snap.ts during move/resize; cleared on pointer-up.
	let snapGuides = $state<Array<{ axis: 'x' | 'y'; value: number }>>([]);

	// 🔍 SEARCH: "pdf overlay pointer norm tracking" | "lineContinuationHover blue ring"
	// CRITICAL for next agent: pointerNorm updated in onPointerMove only when idle+line tool active.
	let pointerNorm = $state<{ x: number; y: number } | null>(null);

	// 🕐 CHANGED: 2026-06-15 00:00 — axis alignment guides for line/arrow drawing (blue dashed)
	// 🔍 SEARCH: "pdf line axis guides" - shows dashed line when draft endpoint aligns with existing endpoint X or Y
	// CRITICAL for next agent:
	// 1) Computed after updateDraw; cleared on pointer-up/cancel.
	// 2) Snap tolerance 8px; guides span from existing endpoint to draft endpoint.
	// 3) do-not-break rule: only shown while in draw phase with line/arrow/dash-line tool.
	const AXIS_GUIDE_TOLERANCE_PX = 8;
	let lineAxisGuides = $state<Array<{ axis: 'x' | 'y'; value: number; spanStart: number; spanEnd: number }>>([]);

	function computeLineAxisGuides(draftEp2X: number, draftEp2Y: number): void {
		const isLineTool = controller.activeTool === 'line'
			|| controller.activeTool === 'dash-line'
			|| controller.activeTool === 'arrow';
		if (!isLineTool) { lineAxisGuides = []; return; }
		const guides: typeof lineAxisGuides = [];
		for (const ann of controller.annotations) {
			if (ann.pageNumber !== pageNumber) continue;
			if (ann.type !== 'line' && ann.type !== 'arrow') continue;
			const ep = lineEndpoints(ann);
			// 🕐 CHANGED: 2026-06-15 — include midpoints as alignment reference in addition to endpoints
			// 🔍 SEARCH: "pdf line axis guide midpoints" - snap to middle of existing lines
			const midX = (ep.x1 + ep.x2) / 2;
			const midY = (ep.y1 + ep.y2) / 2;
			for (const ep_pt of [{ x: ep.x1, y: ep.y1 }, { x: ep.x2, y: ep.y2 }, { x: midX, y: midY }]) {
				const dxPx = Math.abs(draftEp2X - ep_pt.x) * pageWidthPx;
				const dyPx = Math.abs(draftEp2Y - ep_pt.y) * pageHeightPx;
				if (dxPx <= AXIS_GUIDE_TOLERANCE_PX && dxPx < dyPx) {
					// X-axis alignment: vertical guide at ep_pt.x
					guides.push({ axis: 'x', value: ep_pt.x, spanStart: Math.min(ep_pt.y, draftEp2Y), spanEnd: Math.max(ep_pt.y, draftEp2Y) });
				}
				if (dyPx <= AXIS_GUIDE_TOLERANCE_PX && dyPx < dxPx) {
					// Y-axis alignment: horizontal guide at ep_pt.y
					guides.push({ axis: 'y', value: ep_pt.y, spanStart: Math.min(ep_pt.x, draftEp2X), spanEnd: Math.max(ep_pt.x, draftEp2X) });
				}
			}
		}
		lineAxisGuides = guides;
	}

	// � CHANGED: 2026-06-15 00:00 — reorder: phase check before tool check for early exit
	// 🔍 SEARCH: "pdf line endpoint hover derived" | "lineContinuationHover overlay"
	// CRITICAL for next agent: suppress hover when not in idle phase (during draw pointer ring would conflict with draft).
	const lineContinuationHover = $derived.by(() => {
		if (!pointerNorm) return null;
		if (phase.mode !== 'idle') return null;
		const isLineTool = controller.activeTool === 'line'
			|| controller.activeTool === 'dash-line'
			|| controller.activeTool === 'arrow';
		if (!isLineTool) return null;
		return controller.getLineContinuationEndpointAtPoint(pointerNorm.x, pointerNorm.y, pageNumber, 14);
	});

	// ── Pointer events ────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf overlay onPointerDown" | "pointer down state machine"
	// CRITICAL for next agent:
	// - Space held → skip; let pan handler take over.
	// - draw tool → begin draw phase.
	// - select tool priority: selected handle → resize/rotate; hit ann → move; miss → marquee.
	function onPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		if (spaceHeld) return;
		const target = e.target;
		if (target instanceof Element && target.closest('.pdf-text-editor')) return;
		if (controller.isTextEditing) return;
		focusOverlay();

		const pt = mapToNorm(e.clientX, e.clientY);

		// 🕐 CHANGED: 2026-06-13 00:00 — eraser click deletes hit annotation on current page
		// 🔍 SEARCH: "pdf eraser click delete" | "eraser hit annotation"
		// CRITICAL for next agent:
		// 1) Single click deletes only the top-most hittable annotation under pointer.
		// 2) Miss clicks are no-op and should not alter selection/history.
		// 3) do-not-break rule: deletion routes through controller.deleteAnnotation for undo/history parity.
		if (isEraserActive) {
			const hit = hitAnnotation(pt.x, pt.y);
			if (hit) {
				controller.deleteAnnotation(hit.id);
				/* LLOG-T:PDR6:start */ logPdfDraw('ER', `delete id=${hit.id} type=${hit.type}`); /* LLOG-T:PDR6:end */
			} else {
				/* LLOG-T:PDR6:start */ logPdfDraw('ER', 'miss'); /* LLOG-T:PDR6:end */
			}
			e.preventDefault();
			return;
		}

		// ── DRAW TOOL ──
		if (isDrawingActive) {
			// 🔍 SEARCH: "pdf draw click existing select" | "shape tool select-on-hit"
			// CRITICAL for next agent: while in shape/draw mode, clicking a handle of a selected
			// annotation must resize/rotate it; clicking an existing annotation must SELECT + move it
			// (not start a new draw on top). Empty-canvas press starts a draw.

			// � CHANGED: 2026-06-15 00:00 — chain continuation takes priority over endpoint-drag and body-move
			// 🔍 SEARCH: "pdf draw chain continuation first" - lineContinuationHover must win before endpoint-drag/move
			// CRITICAL for next agent:
			// 1) When line tool is active and pointer is near an existing endpoint, start a NEW line from
			//    that point — do NOT enter lineEndpoint-drag or move mode on the previous line.
			// 2) Skip all existing-annotation checks when lineContinuationHover is set.
			// 3) do-not-break rule: non-line tools still follow the normal handle/move path below.
			const isLineTool = controller.activeTool === 'line'
				|| controller.activeTool === 'dash-line'
				|| controller.activeTool === 'arrow';
			const continuationHit = isLineTool ? lineContinuationHover : null;

			if (!continuationHit) {
			// 🔍 SEARCH: "pdf draw line endpoint hit first" - for selected line/arrow: endpoint circles beat body hit
			for (const id of pageSelectedIds) {
				const ann = controller.annotations.find(a => a.id === id);
				if (!ann || ann.locked) continue;
				if (ann.type !== 'line' && ann.type !== 'arrow') continue;
				const ep = hitLineEndpoint(e.clientX, e.clientY, ann);
				if (ep) {
					phase = { mode: 'lineEndpoint', id, endpoint: ep };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
			}

			for (const id of pageSelectedIds) {
				const ann = controller.annotations.find(a => a.id === id);
				if (!ann || ann.locked) continue;
				const h = hitHandle(e.clientX, e.clientY, ann);
				if (h && isCornerRadiusHandle(h)) {
					phase = { mode: 'radius', id, handle: h };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
				if (h === 'rotate') {
					const cx = ann.x + ann.w / 2;
					const cy = ann.y + ann.h / 2;
					phase = { mode: 'rotate', id, centerNorm: { x: cx, y: cy }, lastAngleDeg: ann.rotation, startedAngleDeg: ann.rotation };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
				if (h) {
					phase = { mode: 'resize', id, handle: h, lastNorm: pt };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
			}
			const hitExisting = hitAnnotation(pt.x, pt.y);
			if (hitExisting) {
				if (hitExisting.locked) {
					controller.selectAnnotation(hitExisting.id, e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace');
					e.preventDefault();
					return;
				}
				/* LLOG-T:PDR6:start */ logPdfDraw('HT', `branch=move id=${hitExisting.id} dragTool=${controller.activeSubtool}`); /* LLOG-T:PDR6:end */
				const selMode = e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
				controller.selectAnnotation(hitExisting.id, selMode);
				phase = {
					mode: 'move',
					ids: controller.selectedIds.filter(id =>
						controller.annotations.find(a => a.id === id && a.pageNumber === pageNumber)
					),
					lastNorm: pt,
					moved: false,
					startClient: { x: e.clientX, y: e.clientY },
				};
				overlayEl?.setPointerCapture(e.pointerId);
				activePointerId = e.pointerId;
				e.preventDefault();
				return;
			}
			} // end !continuationHit guard

			_drawStartClient = { x: e.clientX, y: e.clientY };
			_drawJitterPassed = false;
			_drawMaxDragPx = 0;
			_drawPointerType = e.pointerType || 'mouse';
			/* LLOG-T:PDR6:start */ logPdfDraw('DN', `tool=${controller.activeSubtool} pt=${pt.x.toFixed(4)},${pt.y.toFixed(4)} ptr=${_drawPointerType} chain=${continuationHit ? 'yes' : 'no'}`); /* LLOG-T:PDR6:end */
			controller.clearSelection(); // prevent handle hit-test interference from previously-selected annotation
			// SLICE 3/4: snap beginDraw to nearby line endpoint for chain drawing
			const startPt = continuationHit ? { x: continuationHit.x, y: continuationHit.y } : pt;
			if (isLineTool && !continuationHit) {
				// Clicked empty canvas — break any active chain
				controller.clearChain();
			}
			controller.beginDraw(pageNumber, startPt.x, startPt.y);
			if (controller.isDrawing) {
				// If starting from an endpoint, set chain origin (first time only)
				if (continuationHit && !controller.chainStartPoint) {
					controller.setChainStartPoint({ x: continuationHit.x, y: continuationHit.y });
				}
				/* LLOG-T:PDR6:start */ logPdfDraw('BG', `phase=draw draft=${controller.draftAnnotation?.id ?? 'none'}`); /* LLOG-T:PDR6:end */
				overlayEl?.setPointerCapture(e.pointerId);
				activePointerId = e.pointerId;
				phase = { mode: 'draw', page: pageNumber };
			} else {
				/* LLOG-T:PDR6:start */ logPdfDraw('BK', `begin-blocked activeTool=${controller.activeTool}`); /* LLOG-T:PDR6:end */
			}
			e.preventDefault();
			return;
		}

		// ── TEXT TOOL ──
		if (isTextActive) {
			for (const id of pageSelectedIds) {
				const ann = controller.annotations.find(a => a.id === id);
				if (!ann || ann.locked) continue;
				const h = hitHandle(e.clientX, e.clientY, ann);
				if (h === 'rotate') {
					const cx = ann.x + ann.w / 2;
					const cy = ann.y + ann.h / 2;
					phase = { mode: 'rotate', id, centerNorm: { x: cx, y: cy }, lastAngleDeg: ann.rotation, startedAngleDeg: ann.rotation };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
				if (h && !isCornerRadiusHandle(h)) {
					phase = { mode: 'resize', id, handle: h, lastNorm: pt };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
			}
			const hitExisting = hitAnnotation(pt.x, pt.y);
			if (hitExisting?.type === 'text') {
				const selMode = e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
				controller.selectAnnotation(hitExisting.id, selMode);
				if (hitExisting.locked) {
					e.preventDefault();
					return;
				}
				phase = {
					mode: 'move',
					ids: controller.selectedIds.filter(id =>
						controller.annotations.find(a => a.id === id && a.pageNumber === pageNumber)
					),
					lastNorm: pt,
					moved: false,
					startClient: { x: e.clientX, y: e.clientY },
				};
				overlayEl?.setPointerCapture(e.pointerId);
				activePointerId = e.pointerId;
				e.preventDefault();
				return;
			}
			controller.clearSelection();
			controller.beginTextInput(pageNumber, pt.x, pt.y);
			e.preventDefault();
			return;
		}

		// ── SELECT TOOL ──
		if (isSelectActive) {
			// 🔍 SEARCH: "pdf select line endpoint hit first" - endpoint circles have priority over resize handles
			for (const id of pageSelectedIds) {
				const ann = controller.annotations.find(a => a.id === id);
				if (!ann || ann.locked) continue;
				if (ann.type !== 'line' && ann.type !== 'arrow') continue;
				const ep = hitLineEndpoint(e.clientX, e.clientY, ann);
				if (ep) {
					phase = { mode: 'lineEndpoint', id, endpoint: ep };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
			}
			// 1. Check if hitting a handle on an already-selected annotation
			for (const id of pageSelectedIds) {
				const ann = controller.annotations.find(a => a.id === id);
				if (!ann || ann.locked) continue;
				const h = hitHandle(e.clientX, e.clientY, ann);
				if (h && isCornerRadiusHandle(h)) {
					phase = { mode: 'radius', id, handle: h };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
				if (h === 'rotate') {
					const cx = ann.x + ann.w / 2;
					const cy = ann.y + ann.h / 2;
					phase = { mode: 'rotate', id, centerNorm: { x: cx, y: cy }, lastAngleDeg: ann.rotation, startedAngleDeg: ann.rotation };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
				if (h) {
					phase = { mode: 'resize', id, handle: h, lastNorm: pt };
					overlayEl?.setPointerCapture(e.pointerId);
					activePointerId = e.pointerId;
					e.preventDefault();
					return;
				}
			}

			// 2. Hit-test annotations
			const hit = hitAnnotation(pt.x, pt.y);
			if (hit) {
				const addMode  = e.shiftKey;
				const subMode  = e.altKey;
				const selMode  = addMode ? 'add' : subMode ? 'subtract' : 'replace';
				controller.selectAnnotation(hit.id, selMode);
				if (hit.locked) {
					e.preventDefault();
					return;
				}
				phase = {
					mode: 'move',
					ids: controller.selectedIds.filter(id =>
						controller.annotations.find(a => a.id === id && a.pageNumber === pageNumber)
					),
					lastNorm: pt,
					moved: false,
					startClient: { x: e.clientX, y: e.clientY },
				};
				overlayEl?.setPointerCapture(e.pointerId);
				activePointerId = e.pointerId;
				e.preventDefault();
				return;
			}

			// 3. Miss all → marquee
			if (!e.shiftKey) controller.clearSelection();
			phase = { mode: 'marquee', startNorm: pt, currentNorm: pt };
			overlayEl?.setPointerCapture(e.pointerId);
			activePointerId = e.pointerId;
			e.preventDefault();
		}
	}

	// 🔍 SEARCH: "pdf overlay onPointerMove" | "move resize rotate marquee update"
	function onPointerMove(e: PointerEvent): void {
		const pt = mapToNorm(e.clientX, e.clientY);

		// update hover state (only when idle — covers both select and draw tools)
		if (phase.mode === 'idle' && (isSelectActive || isDrawingActive || isTextActive)) {
			let foundHandle: (PdfResizeHandle | PdfCornerRadiusHandle) | null = null;
			let foundAnn: string | null = null;
			let foundLineEndpoint: { id: string; endpoint: 'ep1' | 'ep2' } | null = null;
			for (const id of pageSelectedIds) {
				const ann = controller.annotations.find(a => a.id === id);
				if (ann?.locked) continue;
				if (ann && (ann.type === 'line' || ann.type === 'arrow')) {
					// line/arrow: check endpoint circles instead of rect handles
					const ep = hitLineEndpoint(e.clientX, e.clientY, ann);
					if (ep) { foundLineEndpoint = { id, endpoint: ep }; break; }
				} else if (ann) {
					foundHandle = hitHandle(e.clientX, e.clientY, ann);
					if (foundHandle) break;
				}
			}
			if (!foundHandle && !foundLineEndpoint) {
				const hit = hitAnnotation(pt.x, pt.y);
				foundAnn = hit?.id ?? null;
			}
			hoverHandle = foundHandle;
			hoverAnnotationId = foundAnn;
			hoverLineEndpoint = foundLineEndpoint;
			// SLICE 3: track pointer for line endpoint hover detection
			if (isDrawingActive) pointerNorm = pt;
			else pointerNorm = null;
		} else {
			// Clear pointerNorm when not idle so lineContinuationHover stays suppressed during gestures
			pointerNorm = null;
		}

		// 🔍 SEARCH: "pdf line endpoint drag move" - update endpoint position during drag
		if (phase.mode === 'lineEndpoint') {
			controller.moveLineEndpointTo(phase.id, phase.endpoint, pt.x, pt.y);
			e.preventDefault();
			return;
		}

		if (phase.mode === 'draw') {
			const pointerDragPx = Math.hypot(
				e.clientX - _drawStartClient.x,
				e.clientY - _drawStartClient.y
			);
			if (pointerDragPx > _drawMaxDragPx) _drawMaxDragPx = pointerDragPx;
			// Jitter gate: only start updating draft after JITTER_PX screen-px travel
			if (!_drawJitterPassed) {
				// 🔍 SEARCH: "pdf draw jitter threshold" | "screen px draw gate"
				// CRITICAL for next agent:
				// 1) Draw start gating must stay in screen px so zoom does not change click-vs-drag intent.
				// 2) Keep the threshold family aligned with drawing-canvas.svelte.
				// 3) do-not-break rule: once crossed, updateDraw keeps using normalized geometry.
				if (pointerDragPx < drawDragStartThresholdPx(_drawPointerType)) return;
				_drawJitterPassed = true;
				/* LLOG-T:PDR6:start */ logPdfDraw('GT', `drag=${pointerDragPx.toFixed(1)} keep=${drawKeepMinThresholdPx(_drawPointerType)}`); /* LLOG-T:PDR6:end */
			}
			controller.updateDraw(pt.x, pt.y, e.shiftKey, e.ctrlKey || e.metaKey || e.altKey);
			// 🕐 CHANGED: 2026-06-15 00:00 — compute axis guides after each draft update
			// 🔍 SEARCH: "pdf line axis guides update" - recompute on every pointer-move in draw phase
			if (controller.draftAnnotation) {
				const draft = controller.draftAnnotation;
				const ep2x = draft.x2 !== undefined ? draft.x2 : draft.x + draft.w;
				const ep2y = draft.y2 !== undefined ? draft.y2 : draft.y;
				computeLineAxisGuides(ep2x, ep2y);
			}
			e.preventDefault();
			return;
		}

		if (phase.mode === 'move') {
			// Jitter gate: ignore tiny moves (selection-first rule)
			const movePhase = phase;
			const dx = e.clientX - movePhase.startClient.x;
			const dy = e.clientY - movePhase.startClient.y;
			// 🔍 SEARCH: "pdf move jitter threshold" | "selection first drag gate"
			// CRITICAL for next agent:
			// 1) Move-start jitter must stay screen-pixel based, matching draw-mode pointer gating.
			// 2) Use pointer-type-aware thresholds so touch keeps a slightly larger dead zone.
			// 3) do-not-break rule: once the threshold is crossed, move updates remain incremental via lastNorm.
			if (!movePhase.moved && Math.hypot(dx, dy) < drawDragStartThresholdPx(e.pointerType || 'mouse')) return;

			const dnx = pt.x - movePhase.lastNorm.x;
			const dny = pt.y - movePhase.lastNorm.y;
			if (dnx === 0 && dny === 0) return;

			// Apply snap if enabled
			let finalDnx = dnx;
			let finalDny = dny;
			if (controller.snapEnabled && movePhase.ids.length > 0) {
				const movingAnn = controller.annotations.find(a => a.id === movePhase.ids[0]);
				if (movingAnn) {
					const others = pageAnnotations.filter(a => !movePhase.ids.includes(a.id));
					const snapDistNorm = controller.snapDistancePx / pageWidthPx;
					const movedAnn = { ...movingAnn, x: movingAnn.x + dnx, y: movingAnn.y + dny };
					const { snapX, snapY, guides } = computeSnap(movedAnn, others, snapDistNorm);
					// 🔍 SEARCH: "pdf move snap pass-through" | "snap sticky lock fix"
					// CRITICAL for next agent:
					// 1) Apply snap only when correction magnitude is smaller than current drag delta.
					// 2) Prevent sticky axis lock where user cannot cross an alignment guide.
					// 3) do-not-break rule: keep guides visible from computeSnap while allowing drag-through.
					if (snapX !== null && Math.abs(snapX) < Math.abs(dnx)) finalDnx = dnx + snapX;
					if (snapY !== null && Math.abs(snapY) < Math.abs(dny)) finalDny = dny + snapY;
					snapGuides = guides;
				}
			} else {
				snapGuides = [];
			}

			for (const id of movePhase.ids) controller.moveAnnotation(id, finalDnx, finalDny);
			phase = { ...movePhase, lastNorm: pt, moved: true };
			e.preventDefault();
			return;
		}

		if (phase.mode === 'resize') {
			const dnx = pt.x - phase.lastNorm.x;
			const dny = pt.y - phase.lastNorm.y;
			if (dnx === 0 && dny === 0) return;
			controller.resizeAnnotation(phase.id, phase.handle, dnx, dny);
			phase = { ...phase, lastNorm: pt };
			e.preventDefault();
			return;
		}

		if (phase.mode === 'radius') {
			controller.adjustCornerRadius(phase.id, phase.handle, pt);
			e.preventDefault();
			return;
		}

		if (phase.mode === 'rotate') {
			// Compute angle from center to pointer
			const rect = overlayEl?.getBoundingClientRect();
			if (!rect) return;
			const cx = phase.centerNorm.x * pageWidthPx;
			const cy = phase.centerNorm.y * pageHeightPx;
			const px = e.clientX - rect.left - cx;
			const py = e.clientY - rect.top  - cy;
			const rawAngleDeg = normalizeAngleDeg(Math.atan2(py, px) * 180 / Math.PI + 90);
			const angleDeg = e.shiftKey
				? maybeSnapAngleDeg(rawAngleDeg, 15, 7)
				: maybeSnapAngleDeg(rawAngleDeg, 45, 10);
			if (angleDeg !== phase.lastAngleDeg) {
				controller.rotateAnnotation(phase.id, angleDeg);
				phase = { ...phase, lastAngleDeg: angleDeg };
			}
			e.preventDefault();
			return;
		}

		if (phase.mode === 'marquee') {
			phase = { ...phase, currentNorm: pt };
			e.preventDefault();
		}
	}

	// 🔍 SEARCH: "pdf overlay onPointerUp" | "commit phase on pointer up"
	// CRITICAL for next agent:
	// - move without actual movement → select-only click; no undo push.
	// - resize/rotate → always push undo.
	// - marquee → commit selection.
	function onPointerUp(e: PointerEvent): void {
		finalizePointerPhase('up', e.pointerId, e.shiftKey);
		e.preventDefault();
	}

	function onPointerCancel(e: PointerEvent): void {
		finalizePointerPhase('cancel', e.pointerId, e.shiftKey);
	}

	// 🔍 SEARCH: "pdf overlay keyboard delete escape" | "selected annotation keys in draw mode"
	// CRITICAL for next agent:
	// 1) Selected annotations must respond to Delete/Backspace/Escape even while the shape tool stays active after draw.
	// 2) Escape clears active selection first and must not bubble into P3's global close-preview handler.
	// 3) do-not-break rule: select-only shortcuts below still stay gated behind `isSelectActive`.
	function onKeyDown(e: KeyboardEvent): void {
		if (e.key === ' ') { spaceHeld = true; return; }
		const hasSelectedAnnotations = controller.selectedIds.length > 0;
		const hasSelectedText = controller.selectedAnnotations.some((ann) => ann.type === 'text');
		const isArrowNudgeKey = e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown';
		if (isArrowNudgeKey) {
			/* LLOG-T:PDR6:start */
			logPdfKey(
				'KD',
				`key=${e.key} tool=${controller.activeTool} selected=${controller.selectedIds.length} phase=${phase.mode} focus=${document.activeElement === overlayEl ? 'overlay' : 'other'}`
			);
			/* LLOG-T:PDR6:end */
		}

		if ((e.ctrlKey || e.metaKey) && (isTextActive || hasSelectedText)) {
			const key = e.key.toLowerCase();
			if (key === 'b') {
				controller.setTextBold(!controller.textBold);
				e.stopPropagation();
				e.preventDefault();
				return;
			}
			if (key === 'i') {
				controller.setTextItalic(!controller.textItalic);
				e.stopPropagation();
				e.preventDefault();
				return;
			}
			if (key === 'u') {
				controller.setTextUnderline(!controller.textUnderline);
				e.stopPropagation();
				e.preventDefault();
				return;
			}
		}

		if (e.key === 'Escape') {
			if (phase.mode !== 'idle') {
				if (phase.mode === 'draw') controller.cancelDraw();
				snapGuides = [];
				lineAxisGuides = [];
				activePointerId = null;
				phase = { mode: 'idle' };
				// Clear chain on Escape during draw
				controller.clearChain();
				e.stopPropagation();
				e.preventDefault();
				return;
			}
			if (hasSelectedAnnotations) {
				controller.clearSelection();
				controller.clearChain();
				e.stopPropagation();
				e.preventDefault();
				return;
			}
		}

		if ((e.key === 'Delete' || e.key === 'Backspace') && hasSelectedAnnotations) {
			controller.deleteSelected();
			e.stopPropagation();
			e.preventDefault();
			return;
		}

		if ((e.key === 'F2' || e.key === 'Enter') && controller.beginTextEditSelected()) {
			e.stopPropagation();
			e.preventDefault();
			return;
		}

		// 🔍 SEARCH: "pdf selected nudge any tool" | "arrow keys move selected while drawing"
		// CRITICAL for next agent: arrow-key nudge must work whenever any annotation is selected,
		// even if active tool is shape/line/arrow (post-draw state keeps draw tool active).
		if (!isSelectActive && !isArrowNudgeKey) return;

		// Undo / Redo
		if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
			controller.undo(); e.preventDefault(); return;
		}
		if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
			controller.redo(); e.preventDefault(); return;
		}

		// Duplicate
		if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
			controller.duplicateSelected(); e.preventDefault(); return;
		}

		// Z-order: [ = sendBackward, ] = bringForward
		if (e.key === '[') { for (const id of controller.selectedIds) controller.sendBackward(id); e.preventDefault(); return; }
		if (e.key === ']') { for (const id of controller.selectedIds) controller.bringForward(id); e.preventDefault(); return; }

		// Arrow nudge: 1px screen → normalized; Shift = 10×
		const NUDGE_PX = e.shiftKey ? 10 : 1;
		const normNudge = NUDGE_PX / (overlayEl?.offsetWidth ?? 1000);
		const dxMap: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 0, ArrowDown: 0 };
		const dyMap: Record<string, number> = { ArrowLeft: 0, ArrowRight: 0, ArrowUp: -1, ArrowDown: 1 };
		if (hasSelectedAnnotations && e.key in dxMap) {
			const dx = dxMap[e.key] * normNudge;
			const dy = dyMap[e.key] * normNudge;
			/* LLOG-T:PDR6:start */
			logPdfKey('NV', `apply key=${e.key} ids=${controller.selectedIds.length} dx=${dx.toFixed(4)} dy=${dy.toFixed(4)} nudgePx=${NUDGE_PX}`);
			/* LLOG-T:PDR6:end */
			for (const id of controller.selectedIds) controller.moveAnnotation(id, dx, dy);
			controller.commitMove();
			e.stopPropagation();
			e.preventDefault();
			return;
		}

		if (isArrowNudgeKey && !hasSelectedAnnotations) {
			/* LLOG-T:PDR6:start */
			logPdfKey('KB', `blocked key=${e.key} reason=no-selection tool=${controller.activeTool}`);
			/* LLOG-T:PDR6:end */
		}
	}

	function onKeyUp(e: KeyboardEvent): void {
		if (e.key === ' ') spaceHeld = false;
	}

	// 🕐 CHANGED: 2026-06-07 00:10 — enable drawing-style double-click text edit in PDF overlay
	// 🔍 SEARCH: "pdf text double click edit" | "onOverlayDblClick"
	// Intent: single-click keeps text selectable/movable, while double-click or F2 opens inline editing like drawing's text tool instead of forcing users to recreate labels.
	function onOverlayDblClick(e: MouseEvent): void {
		if (!isTextActive || controller.isTextEditing) return;
		const target = e.target;
		if (target instanceof Element && target.closest('.pdf-text-editor')) return;
		const pt = mapToNorm(e.clientX, e.clientY);
		const hit = hitAnnotation(pt.x, pt.y);
		if (hit?.type !== 'text') return;
		if (controller.beginTextEdit(hit.id)) {
			e.preventDefault();
			e.stopPropagation();
		}
	}

	// ── Inline snap math (simplified; full version in pdf-annotation-snap.ts) ──
	// 🔍 SEARCH: "pdf overlay inline snap" | "snapMoveToEdges inline"
	function computeSnap(
		moving: PdfAnnotationRect,
		others: PdfAnnotationRect[],
		snapDistNorm: number
	): { snapX: number | null; snapY: number | null; guides: Array<{ axis: 'x' | 'y'; value: number }> } {
		let snapX: number | null = null;
		let snapY: number | null = null;
		const guides: Array<{ axis: 'x' | 'y'; value: number }> = [];

		const mL = moving.x;
		const mR = moving.x + moving.w;
		const mCX = moving.x + moving.w / 2;
		const mT = moving.y;
		const mB = moving.y + moving.h;
		const mCY = moving.y + moving.h / 2;

		for (const o of others) {
			const oL = o.x; const oR = o.x + o.w; const oCX = o.x + o.w / 2;
			const oT = o.y; const oB = o.y + o.h; const oCY = o.y + o.h / 2;

			// X axis snaps (left/right/center)
			for (const [mX, oX] of [[mL, oL], [mL, oR], [mR, oL], [mR, oR], [mCX, oCX]] as [number, number][]) {
				if (snapX === null && Math.abs(mX - oX) < snapDistNorm) {
					snapX = oX - mX;
					guides.push({ axis: 'x', value: oX });
				}
			}
			// Y axis snaps
			for (const [mY, oY] of [[mT, oT], [mT, oB], [mB, oT], [mB, oB], [mCY, oCY]] as [number, number][]) {
				if (snapY === null && Math.abs(mY - oY) < snapDistNorm) {
					snapY = oY - mY;
					guides.push({ axis: 'y', value: oY });
				}
			}
		}
		return { snapX, snapY, guides };
	}

	// ── SVG render helpers ────────────────────────────────────────────────────
	// � CHANGED: 2026-06-15 — expand dash patterns to match all Drawing line styles
	// 🔍 SEARCH: "pdf annotation dash array" | "line style to svg dasharray"
	function dashArray(lineStyle: PdfAnnotationRect['lineStyle'], strokeWidth: number): string | undefined {
		const w = Math.max(0.5, strokeWidth);
		switch (lineStyle) {
			case 'dashed':   return `${w * 4} ${w * 2}`;
			case 'dash-dot': return `${w * 4} ${w * 2} ${w} ${w * 2}`;
			case 'dotted':   return `${w} ${w * 2}`;
			case 'center':   return `${w * 8} ${w * 2} ${w} ${w * 2}`;
			case 'phantom':  return `${w * 8} ${w * 2} ${w} ${w * 2} ${w} ${w * 2}`;
			case 'hidden':   return `${w * 2} ${w * 2}`;
			case 'break':    return `${w * 6} ${w * 4}`;
			case 'revision': return `${w} ${w}`;
			default:         return undefined;
		}
	}

	// 🔍 SEARCH: "pdf annotation normStroke" | "stroke width px for non-scaling-stroke"
	// CRITICAL: shapes use vector-effect="non-scaling-stroke" so stroke-width is always in screen px.
	function normStroke(ann: PdfAnnotationRect): number {
		return ann.strokeWidth; // raw px — used with vector-effect="non-scaling-stroke"
	}

	// 🔍 SEARCH: "pdf annotation corner radius" | "rx in normalized space"
	function normCornerRadius(ann: PdfAnnotationRect): number {
		return cornerRadiusNorm(ann);
	}

	// 🔍 SEARCH: "pdf annotation polygon points" | "regular polygon in normalized space"
	function polygonPoints(ann: PdfAnnotationRect, sides: number): string {
		const cx = ann.x + ann.w / 2;
		const cy = ann.y + ann.h / 2;
		const rx = ann.w / 2;
		const ry = ann.h / 2;
		const pts: string[] = [];
		for (let i = 0; i < sides; i++) {
			const angle = (i * 2 * Math.PI / sides) - Math.PI / 2;
			pts.push(`${cx + rx * Math.cos(angle)},${cy + ry * Math.sin(angle)}`);
		}
		return pts.join(' ');
	}

	// 🕐 CHANGED: 2026-06-15 00:00 — read direct x1/y1/x2/y2 when present; bbox fallback for legacy
	// 🔍 SEARCH: "overlay lineEndpoints direct fields" - preserves true draw direction ep1=start ep2=end
	function lineEndpoints(ann: PdfAnnotationRect): { x1: number; y1: number; x2: number; y2: number } {
		if (ann.x1 !== undefined && ann.y1 !== undefined && ann.x2 !== undefined && ann.y2 !== undefined) {
			return { x1: ann.x1, y1: ann.y1, x2: ann.x2, y2: ann.y2 };
		}
		// Legacy fallback
		return { x1: ann.x, y1: ann.y + ann.h, x2: ann.x + ann.w, y2: ann.y };
	}

	// 🔍 SEARCH: "pdf transparent color strict" | "#FFD700 not transparent"
	// CRITICAL for next agent:
	// 1) Never treat 6-digit hex colors ending in "00" (e.g. #FFD700) as transparent.
	// 2) Transparency is only explicit via 'transparent'/'none' or hex alpha (#RGBA/#RRGGBBAA with alpha 0).
	// 3) do-not-break rule: highlight fill must remain visible when color is #FFD700.
	function isTransparentPaint(color: string | undefined | null): boolean {
		if (!color) return true;
		const c = color.trim().toLowerCase();
		if (c === 'transparent' || c === 'none') return true;
		if (/^#[0-9a-f]{8}$/.test(c)) return c.slice(7, 9) === '00';
		if (/^#[0-9a-f]{4}$/.test(c)) return c.slice(3, 4) === '0';
		const rgba = c.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9]*\.?[0-9]+)\s*\)$/);
		if (rgba) return Number(rgba[1]) <= 0;
		return false;
	}

	// 🔍 SEARCH: "pdf annotation size label" | "W×H label while drawing"
	const draftSizeLabel = $derived.by(() => {
		const d = pageDraft;
		if (!d || !controller.isDrawing) return null;
		// Line/arrow show separate length chip instead
		if (d.type === 'line' || d.type === 'arrow') return null;
		const wPx = Math.round(d.w * pageWidthPx);
		const hPx = Math.round(d.h * pageHeightPx);
		if (wPx < 4 || hPx < 4) return null;
		const labelX = (d.x + d.w) * pageWidthPx + 10;
		const labelY = (d.y + d.h) * pageHeightPx - 18;
		return { text: `${wPx} × ${hPx} px`, labelX, labelY };
	});

	// 🕐 CHANGED: 2026-06-15 — length px chip for line/arrow draft (matches Drawing canvas chip)
	// 🔍 SEARCH: "pdf line draft length chip" | "line draw px label"
	const draftLineLengthChip = $derived.by(() => {
		const d = pageDraft;
		if (!d || !controller.isDrawing) return null;
		if (d.type !== 'line' && d.type !== 'arrow') return null;
		const ep = lineEndpoints(d);
		const lenPx = Math.round(Math.hypot((ep.x2 - ep.x1) * pageWidthPx, (ep.y2 - ep.y1) * pageHeightPx));
		if (lenPx < 4) return null;
		const labelX = ep.x2 * pageWidthPx + 14;
		const labelY = ep.y2 * pageHeightPx - 26;
		return { lenPx, labelX, labelY };
	});

	// W×H label for selected single annotation
	const selectedSizeLabel = $derived.by(() => {
		const p = phase;
		let id: string | null = null;
		if (p.mode === 'resize') id = p.id;
		else if (p.mode === 'move') id = p.ids[0] ?? null;
		if (!id) return null;
		const ann = controller.annotations.find(a => a.id === id);
		if (!ann) return null;
		const wPx = Math.round(ann.w * pageWidthPx);
		const hPx = Math.round(ann.h * pageHeightPx);
		const labelX = (ann.x + ann.w) * pageWidthPx + 10;
		const labelY = (ann.y + ann.h) * pageHeightPx - 18;
		return { text: `${wPx} × ${hPx} px`, labelX, labelY };
	});

	// Handle positions in normalized space (for SVG rendering)
	// 🔍 SEARCH: "pdf overlay handle norm positions" | "handle circle normalized"
	function getHandleNormPositions(ann: PdfAnnotationRect): Record<PdfResizeHandle, { x: number; y: number }> {
		const hw = HANDLE_R / pageWidthPx;
		const hh = HANDLE_R / pageHeightPx;
		const rotH = ROTATE_OFFSET_PX / pageHeightPx;
		const l = ann.x; const r = ann.x + ann.w;
		const t = ann.y; const b = ann.y + ann.h;
		const cx = ann.x + ann.w / 2; const cy = ann.y + ann.h / 2;
		const radiusNorm = cornerRadiusNorm(ann);
		void hw; void hh; // keep for future
		return {
			nw: { x: l, y: t }, n: { x: cx, y: t },  ne: { x: r, y: t },
			w:  { x: l, y: cy },                       e: { x: r, y: cy },
			sw: { x: l, y: b }, s: { x: cx, y: b },   se: { x: r, y: b },
			'radius-nw': { x: ann.x + radiusNorm, y: t },
			'radius-ne': { x: ann.x + ann.w - radiusNorm, y: t },
			'radius-se': { x: r, y: ann.y + ann.h - radiusNorm },
			'radius-sw': { x: l, y: ann.y + ann.h - radiusNorm },
			rotate: { x: cx, y: t - rotH },
		};
	}

	function textBoxStyle(ann: PdfAnnotationRect): string {
		const left = ann.x * pageWidthPx;
		const top = ann.y * pageHeightPx;
		const width = Math.max(24, ann.w * pageWidthPx);
		const minHeight = Math.max(20, ann.h * pageHeightPx);
		const rotation = ann.rotation ? ` rotate(${ann.rotation}deg)` : '';
		const fill = ann.fillEnabled && ann.fillColor && !isTransparentPaint(ann.fillColor) ? ann.fillColor : 'transparent';
		const decorations = [ann.underline ? 'underline' : '', ann.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none';
		const strokeWidth = Math.max(0, ann.textStrokeWidth ?? 0);
		return [
			`left:${left}px`,
			`top:${top}px`,
			`width:${width}px`,
			`min-height:${minHeight}px`,
			`color:${ann.color}`,
			`background:${fill}`,
			`font-size:${Math.max(6, ann.fontSize ?? 24)}px`,
			`font-family:${ann.fontFamily ?? 'sans-serif'}`,
			`font-weight:${ann.fontWeight ?? 400}`,
			`font-style:${ann.fontStyle ?? 'normal'}`,
			`text-decoration:${decorations}`,
			`text-align:${ann.textAlign ?? 'left'}`,
			`line-height:${ann.lineHeight ?? 1.25}`,
			`letter-spacing:${ann.letterSpacing ?? 0}px`,
			`-webkit-text-stroke:${strokeWidth}px ${ann.textStrokeColor ?? 'transparent'}`,
			`opacity:${ann.opacity}`,
			`transform:${rotation}`,
			'transform-origin:top left',
		].join(';');
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — split into wrapper (position) + inner (font/color)
	// 🔍 SEARCH: "pdf text wysiwyg editor style" - wrapper holds only position; font applied to inner
	function textEditorStyle(): string {
		const anchor = controller.textAnchor;
		if (!anchor) return '';
		const left = anchor.x * pageWidthPx;
		const top  = anchor.y * pageHeightPx;
		return `position:absolute;left:${left}px;top:${top}px;z-index:50;`;
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — all font/color props go on contenteditable element directly
	// 🔍 SEARCH: "pdf text wysiwyg inner style" - WYSIWYG: same font as final annotation
	function textEditorInnerStyle(): string {
		const fill = controller.textFillEnabled && controller.textFillColor && !isTransparentPaint(controller.textFillColor)
			? controller.textFillColor
			: 'transparent';
		const decorations = [controller.textUnderline ? 'underline' : '', controller.textStrikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none';
		return [
			`font-size:${Math.max(6, controller.textFontSize)}px`,
			`font-family:${controller.textFontFamily}`,
			`font-weight:${controller.textBold ? 700 : 400}`,
			`font-style:${controller.textItalic ? 'italic' : 'normal'}`,
			`text-decoration:${decorations}`,
			`text-align:${controller.textAlign}`,
			`line-height:${controller.textLineHeight}`,
			`letter-spacing:${controller.textLetterSpacing}px`,
			`-webkit-text-stroke:${Math.max(0, controller.textStrokeWidth)}px ${controller.textStrokeColor}`,
			`color:${controller.textColor}`,
			`background:${fill}`,
			`opacity:${controller.textOpacity / 100}`,
			'outline:none',
			'border:1.5px dashed #8888',
			'border-radius:2px',
			'padding:4px 6px',
			'min-width:80px',
			'white-space:pre-wrap',
			'word-break:break-word',
			'cursor:text',
			'caret-color:currentColor',
		].join(';');
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — sync contenteditable innerText to controller
	// 🔍 SEARCH: "pdf text wysiwyg oninput" - bind:value doesn't work on contenteditable
	function onTextInput(e: Event): void {
		controller.textDraftValue = (e.target as HTMLElement).innerText ?? '';
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — paste guard: strip HTML, insert plain text only
	// 🔍 SEARCH: "pdf text wysiwyg paste guard" - prevent HTML paste into contenteditable
	function onTextPaste(e: ClipboardEvent): void {
		e.preventDefault();
		const plain = e.clipboardData?.getData('text/plain') ?? '';
		document.execCommand('insertText', false, plain);
	}
</script>

<!-- 🔍 SEARCH: "pdf annotation overlay root" | "page annotation svg layer" -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={overlayEl}
	class="pdf-annotation-overlay-root absolute inset-0 z-10 select-none outline-none"
	style={overlayStyle}
	role="application"
	tabindex="-1"
	aria-label="PDF annotation layer page {pageNumber}"
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerCancel}
	ondblclick={onOverlayDblClick}
	onkeydown={onKeyDown}
	onkeyup={onKeyUp}
>
	<svg
		class="absolute inset-0 w-full h-full overflow-visible"
		style="cursor:inherit"
		viewBox="0 0 1 1"
		preserveAspectRatio="none"
		aria-hidden="true"
	>
		<!-- ── Committed annotations ── -->
		{#each pageSvgAnnotations as ann (ann.id)}
			{@render renderAnnotation(ann, false)}
		{/each}

		<!-- ── Live draft ── -->
		{#if pageDraft && pageDraft.type !== 'text'}
			{@render renderAnnotation(pageDraft, true)}
		{/if}

		<!-- ── Selection outlines + handles (only when not drawing) ── -->
		{#if !controller.isDrawing && !controller.isTextEditing}
			{#each pageSelectedIds as id (id)}
				{@const ann = controller.annotations.find(a => a.id === id)}
				{#if ann}
					{#if ann.type === 'line' || ann.type === 'arrow'}
						<!-- 🔍 SEARCH: "pdf line selection endpoint handles" - circular handles at ep1/ep2 only -->
						<!-- CRITICAL for next agent: line/arrow selection skips rect bbox - uses ep circles only -->
						{@const ep = lineEndpoints(ann)}
						{@const epR = 5.5 / pageWidthPx}
						<!-- Highlight line itself while selected -->
						<line
							x1={ep.x1} y1={ep.y1} x2={ep.x2} y2={ep.y2}
							stroke="#1e90e6" stroke-width={2}
							vector-effect="non-scaling-stroke"
							opacity="0.35"
							pointer-events="none"
						/>
						<!-- EP1 circle — orange (start) -->
						<circle
							cx={ep.x1} cy={ep.y1} r={epR}
							fill="white" stroke="#f97316" stroke-width={2.2}
							vector-effect="non-scaling-stroke" pointer-events="none"
						/>
						<!-- EP2 circle — blue (end) -->
						<circle
							cx={ep.x2} cy={ep.y2} r={epR}
							fill="white" stroke="#1e90e6" stroke-width={2.2}
							vector-effect="non-scaling-stroke" pointer-events="none"
						/>
					{:else}
						{@const handlePos = getHandleNormPositions(ann)}
						{@const hw = HANDLE_R / pageWidthPx}
						{@const hh = HANDLE_R / pageHeightPx}
						<!-- Selection outline — marching-ants animation -->
						{@const outlineRadius = normCornerRadius(ann)}
					<rect
						class="ant-march"
						x={ann.x} y={ann.y}
						width={ann.w} height={ann.h}
						rx={outlineRadius} ry={outlineRadius}
						fill="none"
						stroke="#1e90e6"
						stroke-width={1.5}
						stroke-dasharray="4,3"
						vector-effect="non-scaling-stroke"
						pointer-events="none"
					/>
					<!-- Resize handles (8 corners/sides) — base-300 (gray) border -->
					{#each (RESIZE_HANDLE_KEYS as PdfResizeHandle[]) as hk}
						{@const hp = handlePos[hk]}
						<rect
							x={hp.x - hw} y={hp.y - hh}
							width={hw * 2} height={hh * 2}
							rx={hw * 0.4} ry={hh * 0.4}
							fill="white"
							stroke="oklch(var(--b3))"
							stroke-width={1.2}
							vector-effect="non-scaling-stroke"
							pointer-events="none"
						/>
					{/each}
					{#if ann.type === 'rounded-rect'}
						{#each (RADIUS_HANDLE_KEYS as PdfCornerRadiusHandle[]) as hk}
							{@const hp = handlePos[hk]}
							<polygon
								points={`${hp.x},${hp.y - hh * 1.2} ${hp.x + hw * 1.2},${hp.y} ${hp.x},${hp.y + hh * 1.2} ${hp.x - hw * 1.2},${hp.y}`}
								fill="#fde047"
								stroke="#854d0e"
								stroke-width={1.2}
								vector-effect="non-scaling-stroke"
								pointer-events="none"
							/>
						{/each}
					{/if}
					{#if hasRotationHandle(ann)}
						<!-- Rotate handle line -->
						<line
							x1={ann.x + ann.w / 2} y1={ann.y}
							x2={ann.x + ann.w / 2} y2={handlePos.rotate.y}
							stroke="#1e90e6"
							stroke-width={1}
							vector-effect="non-scaling-stroke"
							pointer-events="none"
						/>
						<!-- Rotate handle circle — base-300 (gray) border -->
						{@const rp = handlePos.rotate}
						<circle
							cx={rp.x} cy={rp.y}
							r={Math.max(hw, hh)}
							fill="white"
							stroke="oklch(var(--b3))"
							stroke-width={1.2}
							vector-effect="non-scaling-stroke"
							pointer-events="none"
						/>
					{/if}
					{/if}<!-- end {:else} for non-line annotations -->
				{/if}
			{/each}
		{/if}

		<!-- ── Marquee selection rect ── -->
		{#if marqueeRect && phase.mode === 'marquee'}
			<rect
				x={marqueeRect.x} y={marqueeRect.y}
				width={marqueeRect.w} height={marqueeRect.h}
				fill="#1e90e6"
				fill-opacity="0.08"
				stroke="#1e90e6"
				stroke-width={1}
				stroke-dasharray="4,2"
				vector-effect="non-scaling-stroke"
				pointer-events="none"
			/>
		{/if}

		<!-- ── Snap guide lines (transient — not stored) ── -->
		{#each snapGuides as g (g.axis + g.value)}
			{#if g.axis === 'x'}
				<line x1={g.value} y1={0} x2={g.value} y2={1}
					stroke="#00bcd4" stroke-width={1}
					stroke-dasharray="4,2" vector-effect="non-scaling-stroke"
					pointer-events="none" />
			{:else}
				<line x1={0} y1={g.value} x2={1} y2={g.value}
					stroke="#00bcd4" stroke-width={1}
					stroke-dasharray="4,2" vector-effect="non-scaling-stroke"
					pointer-events="none" />
			{/if}
		{/each}

		<!-- 🕐 CHANGED: 2026-06-15 00:00 — axis alignment guides for line draw (blue dashed, span only) -->
		<!-- 🔍 SEARCH: "pdf line axis guides svg" - dashed guide from existing endpoint to draft endpoint when aligned -->
		{#each lineAxisGuides as g, gi (`ag-${g.axis}-${gi}`)}
			{#if g.axis === 'x'}
				<!-- Vertical guide at fixed X, spanning from existing endpoint to draft -->
				<line x1={g.value} y1={g.spanStart} x2={g.value} y2={g.spanEnd}
					stroke="#00d4ff" stroke-width={1}
					stroke-dasharray="4,3" stroke-opacity="0.92"
					vector-effect="non-scaling-stroke" pointer-events="none"
					style="filter:drop-shadow(0 0 1px rgba(0,0,0,0.55))"
				/>
			{:else}
				<!-- Horizontal guide at fixed Y, spanning from existing endpoint to draft -->
				<line x1={g.spanStart} y1={g.value} x2={g.spanEnd} y2={g.value}
					stroke="#00d4ff" stroke-width={1}
					stroke-dasharray="4,3" stroke-opacity="0.92"
					vector-effect="non-scaling-stroke" pointer-events="none"
					style="filter:drop-shadow(0 0 1px rgba(0,0,0,0.55))"
				/>
			{/if}
		{/each}

		<!-- ── SLICE 3: Line endpoint hover ring (blue) ── -->
		<!-- 🔍 SEARCH: "pdf line endpoint hover ring" - blue ring at line endpoint for chain continue hint -->
		{#if lineContinuationHover}
			<circle
				cx={lineContinuationHover.x} cy={lineContinuationHover.y}
				r={11 / Math.max(1, pageWidthPx)}
				fill="none" stroke="#1e90e6" stroke-width={2}
				vector-effect="non-scaling-stroke" pointer-events="none"
			/>
			<circle
				cx={lineContinuationHover.x} cy={lineContinuationHover.y}
				r={4 / Math.max(1, pageWidthPx)}
				fill="#1e90e6" fill-opacity="0.28" stroke="none"
				pointer-events="none"
			/>
		{/if}

		<!-- ── SLICE 4: Chain start orange circle ── -->
		<!-- 🔍 SEARCH: "pdf line chain start circle" - orange anchor showing chain origin -->
		{#if controller.chainStartPoint && !controller.isDrawing}
			<circle
				cx={controller.chainStartPoint.x} cy={controller.chainStartPoint.y}
				r={5.5 / Math.max(1, pageWidthPx)}
				fill="none" stroke="#f97316" stroke-width={2}
				vector-effect="non-scaling-stroke" pointer-events="none"
			/>
		{/if}

		<!-- ── SLICE 5: Loop close glow (orange pulse on chain origin when snapping to close) ── -->
		<!-- 🔍 SEARCH: "pdf loop close glow" - visual feedback when draft endpoint snaps to chain start -->
		{#if controller.closeLoopPreview}
			<circle
				cx={controller.closeLoopPreview.x} cy={controller.closeLoopPreview.y}
				r={9 / Math.max(1, pageWidthPx)}
				fill="#f97316" fill-opacity="0.22" stroke="#f97316" stroke-width={2.5}
				vector-effect="non-scaling-stroke" pointer-events="none"
			/>
		{/if}

		<!-- ── SLICE 2: Length snap tick mark ── -->
		<!-- 🔍 SEARCH: "pdf length snap indicator" - small label when line snaps to configured step -->
		{#if controller.lengthSnapStep > 0 && pageDraft}
			{@const ep2 = lineEndpoints(pageDraft)}
			<circle
				cx={ep2.x2} cy={ep2.y2}
				r={5 / Math.max(1, pageWidthPx)}
				fill="none" stroke="#a855f7" stroke-width={1.8}
				vector-effect="non-scaling-stroke" pointer-events="none"
			/>
		{/if}
	</svg>

	<!-- ── Text annotations (HTML layer for crisp fonts + inline style parity) ── -->
	{#each pageTextAnnotations as ann (ann.id)}
		<div
			class="pdf-text-annotation absolute pointer-events-none select-none whitespace-pre-wrap break-words"
			style={textBoxStyle(ann)}
			aria-hidden="true"
		>
			{ann.text ?? ''}
		</div>
	{/each}

	{#if controller.isTextEditing && controller.textAnchor?.pageNumber === pageNumber}
		<!-- 🕐 CHANGED: 2026-06-08 00:00 — replace textarea with WYSIWYG contenteditable div -->
		<!-- 🔍 SEARCH: "pdf text wysiwyg editor div" - transparent overlay, font matches final annotation -->
		<div class="pdf-text-editor" style={textEditorStyle()} onpointerdown={(e) => e.stopPropagation()}>
			<div
				bind:this={textInputEl}
				contenteditable="plaintext-only"
				role="textbox"
				aria-multiline="true"
				data-placeholder="Type text and press Enter"
				class="pdf-text-editor-input"
				style={textEditorInnerStyle()}
				oninput={onTextInput}
				onpaste={onTextPaste}
				onkeydown={onTextInputKeydown}
				onblur={onTextInputBlur}
			></div>
		</div>
	{/if}

	<!-- W×H label while drawing -->
	{#if draftSizeLabel}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style="left:{draftSizeLabel.labelX}px; top:{draftSizeLabel.labelY}px;"
		>
			{draftSizeLabel.text}
		</div>
	{/if}

	<!-- Line/arrow length px chip while drawing (matches Drawing canvas chip) -->
	<!-- 🔍 SEARCH: "pdf line draft length chip html" -->
	{#if draftLineLengthChip}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style="left:{draftLineLengthChip.labelX}px; top:{draftLineLengthChip.labelY}px;"
		>
			{draftLineLengthChip.lenPx}&nbsp;px
		</div>
	{/if}

	<!-- W×H label while moving/resizing -->
	{#if selectedSizeLabel}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style="left:{selectedSizeLabel.labelX}px; top:{selectedSizeLabel.labelY}px;"
		>
			{selectedSizeLabel.text}
		</div>
	{/if}

	<!-- SLICE 6: "Click endpoint to continue" tooltip -->
	<!-- 🔍 SEARCH: "pdf line endpoint tooltip" - hover hint when line continuation is available -->
	{#if lineContinuationHover && !controller.isDrawing}
		{@const hx = lineContinuationHover.x * pageWidthPx + 14}
		{@const hy = lineContinuationHover.y * pageHeightPx - 22}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/95 px-2 py-0.5 text-[10px] text-base-content/90 shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style="left:{hx}px; top:{hy}px;"
		>
			Click endpoint to continue
		</div>
	{/if}

	<!-- SLICE 2: Length snap label -->
	<!-- 🔍 SEARCH: "pdf length snap label" - shows active snap distance during line draw -->
	{#if controller.lengthSnapStep > 0 && controller.isDrawing && pageDraft}
		{@const ep3 = lineEndpoints(pageDraft)}
		{@const lx = ep3.x2 * pageWidthPx + 10}
		{@const ly = ep3.y2 * pageHeightPx - 18}
		<div
			class="absolute pointer-events-none z-50 rounded bg-purple-500/90 px-2 py-0.5 text-[10px] text-white shadow-md select-none whitespace-nowrap"
			style="left:{lx}px; top:{ly}px;"
		>
			{controller.lengthSnapStep}px
		</div>
	{/if}

	<!-- SLICE 5: "Loop will close" tooltip -->
	<!-- 🔍 SEARCH: "pdf loop close tooltip" - hint when endpoint is snapping to chain origin -->
	{#if controller.closeLoopPreview && controller.isDrawing}
		{@const cx2 = controller.closeLoopPreview.x * pageWidthPx + 14}
		{@const cy2 = controller.closeLoopPreview.y * pageHeightPx - 22}
		<div
			class="absolute pointer-events-none z-50 rounded bg-orange-500/90 px-2 py-0.5 text-[10px] text-white shadow-md select-none whitespace-nowrap"
			style="left:{cx2}px; top:{cy2}px;"
		>
			Loop will close
		</div>
	{/if}
</div>

<!-- 🔍 SEARCH: "pdf annotation renderAnnotation snippet" | "rect ellipse polygon svg render" -->
{#snippet renderAnnotation(ann: PdfAnnotationRect, isDraft: boolean)}
	{@const sw   = normStroke(ann)}
	{@const da   = dashArray(ann.lineStyle, sw)}
	{@const fill = ann.fillEnabled && ann.fillColor && !isTransparentPaint(ann.fillColor) ? ann.fillColor : 'none'}
	{@const draftOpac = isDraft ? ann.opacity * 0.85 : ann.opacity}
	{@const cx   = ann.x + ann.w / 2}
	{@const cy   = ann.y + ann.h / 2}
	{@const transform = ann.rotation ? `rotate(${ann.rotation} ${cx} ${cy})` : undefined}
	{@const filterRef = ann.shadowEnabled ? `url(#ann-shadow-${ann.id})` : undefined}

	<!-- Shadow filter def (only emitted when shadowEnabled) -->
	{#if ann.shadowEnabled}
		<defs>
			<filter id="ann-shadow-{ann.id}" x="-20%" y="-20%" width="140%" height="140%">
				<feDropShadow dx="2" dy="2" stdDeviation="3" flood-color="#00000066" />
			</filter>
		</defs>
	{/if}

	{#if ann.type === 'line' || ann.type === 'arrow'}
		{@const ep = lineEndpoints(ann)}
		{@const dx = ep.x2 - ep.x1}
		{@const dy = ep.y2 - ep.y1}
		{@const len = Math.max(0.0001, Math.hypot(dx, dy))}
		{@const ux = dx / len}
		{@const uy = dy / len}
		{@const ah = Math.max(0.01, Math.min(0.08, sw / Math.max(pageWidthPx, pageHeightPx) * 12))}
		{@const aw = ah * 0.55}
		{@const bx = ep.x2 - ux * ah}
		{@const by = ep.y2 - uy * ah}
		{@const px = -uy}
		{@const py = ux}
		<line
			x1={ep.x1} y1={ep.y1}
			x2={ep.x2} y2={ep.y2}
			stroke={ann.color}
			stroke-width={sw}
			vector-effect="non-scaling-stroke"
			stroke-dasharray={da}
			stroke-linecap={ann.lineCap === 'flat' ? 'butt' : 'round'}
			filter={filterRef}
			opacity={draftOpac}
			transform={transform}
		/>
		{#if ann.type === 'arrow'}
			<polygon
				points={`${ep.x2},${ep.y2} ${bx + px * aw},${by + py * aw} ${bx - px * aw},${by - py * aw}`}
				fill={ann.color}
				opacity={draftOpac}
				transform={transform}
			/>
		{/if}

	{:else if ann.type === 'ellipse'}
		<ellipse
			cx={cx} cy={cy}
			rx={ann.w / 2} ry={ann.h / 2}
			fill={fill}
			stroke={ann.color}
			stroke-width={sw}
			vector-effect="non-scaling-stroke"
			filter={filterRef}
			stroke-dasharray={da}
			opacity={draftOpac}
			transform={transform}
		/>
	{:else if ann.type === 'polygon'}
		<polygon
			points={polygonPoints(ann, ann.polygonSides ?? 6)}
			fill={fill}
			stroke={ann.color}
			stroke-width={sw}
			vector-effect="non-scaling-stroke"
			stroke-dasharray={da}
			stroke-linejoin="round"
			filter={filterRef}
			opacity={draftOpac}
			transform={transform}
		/>
	{:else}
		{@const rx = normCornerRadius(ann)}
		{#if ann.strokeAlign === 'inside'}
			<clipPath id="ann-clip-{ann.id}">
				<rect x={ann.x} y={ann.y} width={ann.w} height={ann.h} rx={rx} ry={rx} transform={transform} />
			</clipPath>
			<rect
				x={ann.x} y={ann.y} width={ann.w} height={ann.h}
				rx={rx} ry={rx}
				fill={fill}
				stroke={ann.color}
				stroke-width={sw * 2}
				vector-effect="non-scaling-stroke"
				stroke-dasharray={da}
				clip-path="url(#ann-clip-{ann.id})"
				filter={filterRef}
				opacity={draftOpac}
				transform={transform}
			/>
		{:else if ann.strokeAlign === 'outside'}
			<rect
				x={ann.x} y={ann.y} width={ann.w} height={ann.h}
				rx={rx} ry={rx}
				fill="none"
				stroke={ann.color}
				stroke-width={sw * 2}
				vector-effect="non-scaling-stroke"
				stroke-dasharray={da}
				filter={filterRef}
				opacity={draftOpac}
				transform={transform}
			/>
			<rect
				x={ann.x} y={ann.y} width={ann.w} height={ann.h}
				rx={rx} ry={rx}
				fill={fill}
				stroke="none"
				opacity={draftOpac}
				transform={transform}
			/>
		{:else}
			<rect
				x={ann.x} y={ann.y} width={ann.w} height={ann.h}
				rx={rx} ry={rx}
				fill={fill}
				stroke={ann.color}
				stroke-width={sw}
				vector-effect="non-scaling-stroke"
				stroke-dasharray={da}
				stroke-linejoin="round"
				filter={filterRef}
				opacity={draftOpac}
				transform={transform}
			/>
		{/if}
	{/if}
{/snippet}

<!-- 🔍 SEARCH: "pdf selection marching ants" | "ant-march animation" -->
<style>
	/* 🔍 SEARCH: "pdf overlay inherit cursor" | "annotation body hover grab" */
	/* CRITICAL for next agent: force SVG children to inherit the overlay cursor so draggable annotation bodies show grab/grabbing, while handle-specific cursor logic still comes from overlayStyle. */
	:global(.pdf-annotation-overlay-root svg),
	:global(.pdf-annotation-overlay-root svg *) {
		cursor: inherit;
	}

	:global(.pdf-text-annotation) {
		line-height: 1.25;
		padding: 4px 6px;
		border-radius: 4px;
	}

	:global(.pdf-text-editor-input:empty::before) {
		content: attr(data-placeholder);
		color: currentColor;
		opacity: 0.38;
		pointer-events: none;
	}

	:global(rect.ant-march) {
		animation: ant-march 0.5s linear infinite;
		will-change: stroke-dashoffset;
	}
	@keyframes ant-march {
		from { stroke-dashoffset: 0; }
		to { stroke-dashoffset: -14; }
	}
</style>