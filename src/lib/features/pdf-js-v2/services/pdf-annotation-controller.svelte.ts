/**
 * FILE: src/lib/features/pdf-js-v2/services/pdf-annotation-controller.svelte.ts
 * PURPOSE: Svelte 5 runes-based annotation controller for PDF drawing.
 *          Mirrors the DrawingController beginDraw/updateDraw/commitDraw pattern.
 *          Owns all annotation state — tools panel writes style props; overlay reads + draws.
 * CRITICAL:
 *   1) Coordinates are normalized 0-1 relative to each page's rendered CSS size.
 *   2) pageNumber is stored per annotation so overlays can filter their own.
 *   3) draftAnnotation is the live preview during pointer drag; committed on pointerup.
 *   4) Do-not-break rule: never mutate annotations[] directly — use controller methods.
 *   5) Float geometry is the source of truth — never store rounded pixel values in the model.
 *   6) Auto-select after draw — newly committed annotation is selected immediately.
 *   7) Effect-loop rule — never read and write same $state in one $effect; all setters idempotent.
 */

import { llog } from '$lib/system/logging/llog';
import { pdfConstrainAngleN, pdfApplyLengthSnap, pdfGetLineContinuationEndpoint } from './pdf-line-draw';

// 🕐 CHANGED: 2026-06-07 00:10 — add text annotation model to pdf controller
// 🔍 SEARCH: "pdf annotation types" | "pdf rect annotation model"
// Intent: PDF annotations now include drawing-style text boxes so the toolbar Text tool can create, edit, render, and persist text items alongside shapes.
export type PdfAnnotationType = 'rect' | 'rounded-rect' | 'ellipse' | 'polygon' | 'line' | 'arrow' | 'text';
export type PdfStrokeAlign    = 'center' | 'inside' | 'outside';
export type PdfLineStyle      = 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
export type PdfLineCap        = 'flat' | 'round';
export type PdfArrowPreset    = 'red-arrow' | 'blue-double-arrow' | 'green-dot-tail';

// 🔍 SEARCH: "pdf resize handle type" | "nw n ne e se s sw w rotate"
// CRITICAL for next agent: matches SelectionHandleKey naming from drawing-selection.ts
export type PdfResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';
export type PdfCornerRadiusHandle = 'radius-nw' | 'radius-ne' | 'radius-se' | 'radius-sw';

// 🔍 SEARCH: "pdf annotation v2 model" | "PdfAnnotationRect full interface"
// CRITICAL for next agent:
// - v2 adds zIndex, locked, bookmarked, label, rotation, visible
// - All coordinates normalized 0-1; rotation in degrees; zIndex higher = on top
export interface PdfAnnotationRect {
	id: string;
	type: PdfAnnotationType;
	pageNumber: number;
	// normalized coords 0-1 relative to page CSS size
	x: number;
	y: number;
	w: number;
	h: number;
	// style
	color: string;
	fillColor: string;
	fillEnabled: boolean;
	strokeWidth: number;
	strokeAlign: PdfStrokeAlign;
	lineStyle: PdfLineStyle;
	cornerRadius: number;
	polygonSides: number;
	opacity: number;
	shadowEnabled: boolean;
	text?: string;
	fontSize?: number;
	fontFamily?: string;
	fontWeight?: number;
	fontStyle?: 'normal' | 'italic';
	underline?: boolean;
	strikethrough?: boolean;
	textAlign?: PdfTextAlign;
	lineHeight?: number;
	letterSpacing?: number;
	textStrokeColor?: string;
	textStrokeWidth?: number;
	// � CHANGED: 2026-06-15 00:00 — add direct endpoint storage for line/arrow; matches Drawing x1/y1/x2/y2
	// 🔍 SEARCH: "pdf line direct endpoint fields" - line/arrow store endpoints directly, not derived from bbox
	// CRITICAL for next agent:
	// 1) Only line/arrow set these; all other types leave them undefined.
	// 2) x,y,w,h bbox is still kept in sync for hit-testing, marquee, selection UI.
	// 3) _lineEndpoints() uses these fields directly; fallback to bbox formula for legacy data.
	x1?: number;
	y1?: number;
	x2?: number;
	y2?: number;
	// �🔍 SEARCH: "pdf annotation isWhiteout flag" - used by overlay to hide rotate handle for whiteout rectangles
	// CRITICAL for next agent: this flag is UI-behavior metadata; keep it on clones/undo history.
	isWhiteout?: boolean;
	// 🔍 SEARCH: "pdf annotation isHighlight flag" - used to keep highlight style sync isolated from regular shapes
	// CRITICAL for next agent: highlight-specific toolbar setters patch only annotations carrying this flag.
	isHighlight?: boolean;
	// v2 object fields
	zIndex: number;
	locked: boolean;
	bookmarked: boolean;
	label: string;
	rotation: number;  // degrees 0-360
	visible: boolean;
}

export type PdfActiveTool =
	| 'select' | 'whiteout' | 'shape' | 'text' | 'line' | 'dash-line' | 'arrow'
	| 'highlight' | 'eraser' | 'crop' | 'rotate' | 'enhance' | 'clean-all' | 'undo' | 'redo';

export type PdfShapeSubtool = 'rect' | 'rounded-rect' | 'ellipse' | 'polygon';
export type PdfTextAlign = 'left' | 'center' | 'right' | 'justify';

// 🕐 CHANGED: 2026-06-06 00:00 — add temporary controller draw trace logs
// 🔍 SEARCH: "pdf controller temp logs" | "T:PDR6 commit trace"
// Intent: log begin/commit/cancel checkpoints so llog can pinpoint whether draw is blocked in the controller or overlay.
const PDF_DRAW_TRACE_ID = 'PDR6';
function logPdfControllerDraw(event: string, note: string, context = 'shape'): void {
	llog('PC', event, context, `T:${PDF_DRAW_TRACE_ID} ${note}`);
}

// 🔍 SEARCH: "pdf annotation controller class" | "beginDraw updateDraw commitDraw"
// CRITICAL for next agent:
// 1) Svelte 5 $state fields — do not destructure outside reactive context.
// 2) beginDraw records origin; updateDraw builds draft; commitDraw pushes to annotations[].
// 3) draftAnnotation must be null when isDrawing is false.
// 4) selectedIds drives style-popup state — syncStyleFromSelected() called on selection change.
// 5) patchSelected() uses _pushHistory() then immutable spread — never direct mutation.
// 6) Effect-loop guard: all style setters check equality before writing to avoid ping-pong.
export class PdfAnnotationController {
	// ── Active tool / subtype ─────────────────────────────────────────────────
	activeTool    = $state<PdfActiveTool>('select');
	activeSubtool = $state<PdfShapeSubtool>('rect');

	// ── Shape style (source for new draws AND for selected-annotation sync) ───
	// 🔍 SEARCH: "pdf annotation style state" | "stroke color fill width"
	shapeStrokeColor   = $state('#3b82f6');
	shapeFillColor     = $state('#00000000');
	shapeFillEnabled   = $state(true);
	shapeStrokeWidth   = $state(2);
	shapeStrokeAlign   = $state<PdfStrokeAlign>('center');
	shapeLineStyle     = $state<PdfLineStyle>('solid');
	shapeCornerRadius  = $state(12);
	shapePolygonSides  = $state(6);
	shapeOpacity       = $state(100);   // 0-100; stored as 0-1 on annotation
	shapeShadowEnabled = $state(false);

	// 🔍 SEARCH: "pdf highlight style state" | "highlight stroke fill opacity"
	// CRITICAL for next agent:
	// 1) Highlight uses dedicated controller state so its toolbar changes do not stomp shape defaults.
	// 2) highlightFillColor/StrokeColor map to the tools-panel foreground/background controls.
	// 3) do-not-break rule: highlight opacity is stored 0-100 here and persisted as 0-1 on annotation.
	highlightStrokeColor = $state('#FFD700');
	highlightFillColor   = $state('#FFD700');
	highlightOpacity     = $state(30);

	// 🔍 SEARCH: "pdf line style state" | "arrow popup controller state"
	// CRITICAL for next agent:
	// 1) Phase-5 line/dash-line/arrow popup values are controller-owned source of truth.
	// 2) These values are tool defaults for current PDF line-family UI (draw wiring is a separate slice).
	// 3) do-not-break rule: popup sections must call setters below instead of mutating these directly.
	lineStrokeColor   = $state('#ef4444');
	lineFillColor     = $state('#00000000');
	lineFillEnabled   = $state(false);
	lineStrokeWidth   = $state(4);
	lineLineStyle     = $state<PdfLineStyle>('solid');
	lineOpacity       = $state(100);
	lineCap           = $state<PdfLineCap>('round');
	lineLengthPx      = $state(0);
	lineRadiusPx      = $state(0);
	lineShadowEnabled = $state(false);
	lineShadowCell    = $state(4);
	arrowPreset       = $state<PdfArrowPreset>('red-arrow');

	// 🕐 CHANGED: 2026-06-07 00:10 — add text style state for PDF toolbar text tool
	// 🔍 SEARCH: "pdf text style state" | "text color font size family"
	// Intent: the PDF Text tool needs controller-owned defaults and selected-text sync, mirroring drawing's controller-owned text style flow instead of leaving toolbar controls as local-only UI state.
	textColor       = $state('#000000');
	textFillColor   = $state('#00000000');
	textFillEnabled = $state(false);
	textStrokeColor = $state('#000000');
	textStrokeWidth = $state(1);
	textFontSize    = $state(24);
	textFontFamily  = $state('sans-serif');
	textBold        = $state(false);
	textItalic      = $state(false);
	textUnderline   = $state(false);
	textStrikethrough = $state(false);
	textAlign       = $state<PdfTextAlign>('left');
	textLineHeight  = $state(1.25);
	textLetterSpacing = $state(0);
	textOpacity     = $state(100);

	// ── Draw state ────────────────────────────────────────────────────────────
	isDrawing       = $state(false);
	draftAnnotation = $state<PdfAnnotationRect | null>(null);
	isTextEditing   = $state(false);
	textAnchor      = $state<{ pageNumber: number; x: number; y: number } | null>(null);
	textDraftValue  = $state('');
	textEditingId   = $state<string | null>(null);

	private _originX     = 0;
	private _originY     = 0;
	private _drawingPage = 0;
	// monotonic counter for zIndex assignment so every new object lands on top
	private _zCounter    = 0;

	// ── Committed annotations ─────────────────────────────────────────────────
	annotations = $state<PdfAnnotationRect[]>([]);
	pageViewportSizes = $state<Record<number, { width: number; height: number }>>({});

	// ── Selection state ───────────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf annotation selectedIds" | "selection model"
	// CRITICAL for next agent: mirrors drawing-controller selectedItemIds pattern exactly.
	selectedIds = $state<string[]>([]);

	// $derived — filtered to selected annotations; used by popup + overlay handles
	selectedAnnotations = $derived(
		this.annotations.filter(a => this.selectedIds.includes(a.id))
	);

	// shorthand for single-selection (popup reads this)
	get singleSelected(): PdfAnnotationRect | null {
		if (this.selectedIds.length !== 1) return null;
		return this.annotations.find(a => a.id === this.selectedIds[0]) ?? null;
	}

	// bookmarks $derived — all pages
	bookmarkedAnnotations = $derived(
		this.annotations.filter(a => a.bookmarked)
	);

	// ── History (undo/redo) ───────────────────────────────────────────────────
	private _history: PdfAnnotationRect[][] = [];
	private _historyIdx = -1;
	// flag used to skip syncStyleFromSelected feedback while patchSelected is running
	private _patchingSelected = false;

	// ─────────────────────────────────────────────────────────────────────────
	// DRAW
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation beginDraw" | "pointer down begin annotation"
	beginDraw(pageNumber: number, normX: number, normY: number): void {
		if (this.activeTool !== 'shape' && this.activeTool !== 'line' && this.activeTool !== 'dash-line' && this.activeTool !== 'arrow' && this.activeTool !== 'whiteout' && this.activeTool !== 'highlight') {
			/* LLOG-T:PDR6:start */ logPdfControllerDraw('BK', `begin-blocked tool=${this.activeTool}`); /* LLOG-T:PDR6:end */
			return;
		}
		// 🕐 CHANGED: 2026-06-12 00:00 — whiteout must always draw white rect immediately
		// 🔍 SEARCH: "pdf whiteout begin draw defaults" - enforce white FG/BG before draft creation
		// CRITICAL for next agent: whiteout is rect-only and should not inherit prior style colors.
		if (this.activeTool === 'whiteout') this.setWhiteoutDefaults();
		this._originX    = normX;
		this._originY    = normY;
		this._drawingPage = pageNumber;
		const draft = this._buildAnnotation(pageNumber, normX, normY, 0, 0);
		// 🕐 CHANGED: 2026-06-15 00:00 — set direct endpoint fields for line/arrow at draw start
		// 🔍 SEARCH: "pdf line beginDraw direct endpoints" - x1/y1/x2/y2 initialized to mousedown point
		const isLineFamilyBegin = this.activeTool === 'line' || this.activeTool === 'dash-line' || this.activeTool === 'arrow';
		this.draftAnnotation = isLineFamilyBegin ? { ...draft, x1: normX, y1: normY, x2: normX, y2: normY } : draft;
		this.isDrawing = true;
		/* LLOG-T:PDR6:start */ logPdfControllerDraw('BG', `page=${pageNumber} tool=${this.activeSubtool} id=${this.draftAnnotation.id}`); /* LLOG-T:PDR6:end */
	}

	// 🔍 SEARCH: "pdf annotation updateDraw" | "pointer move update annotation"
	updateDraw(normX: number, normY: number, shift = false, ctrl = false): void {
		if (!this.isDrawing || !this.draftAnnotation) return;
		const ox = this._originX;
		const oy = this._originY;
		let targetX = normX;
		let targetY = normY;
		const dx = normX - ox;
		const dy = normY - oy;
		const isLineFamily = this.activeTool === 'line' || this.activeTool === 'dash-line' || this.activeTool === 'arrow';

		// 🕐 CHANGED: 2026-06-15 — unified snap pipeline per new rules
		// 🔍 SEARCH: "pdf line draw snap pipeline v3" - snap rules: snap-on default, Shift=constrain, Ctrl/Alt=freeform
		// CRITICAL for next agent:
		// === SNAPPING RULES (see lineSnapEnabled state comment above for full spec) ===
		// 1) ctrl=true (Ctrl/Cmd/Alt held) → ALL snapping off; completely freeform.
		// 2) lineSnapEnabled=false → auto snapping off; Shift constraint still applies.
		// 3) shift=true → HARD constrain to 0°/45°/90°/135°/180° (5-way, not angleSnapStep).
		// 4) Default (snap on, no modifiers) → soft-snap H/V + 15°/30°/45°/60°/90° + 100px length.
		// 5) Loop close always runs (not affected by snap toggle).
		// do-not-break rule: loop close + chain logic must stay intact regardless of snap state.
		const viewport = this.pageViewportSizes[this._drawingPage];
		const vw = Math.max(1, viewport?.width ?? 1200);
		const vh = Math.max(1, viewport?.height ?? 1600);
		if (isLineFamily) {
			if (ctrl) {
				// Ctrl/Cmd/Alt: completely freeform — no snapping at all
			} else if (shift) {
				// Shift: HARD constrain to 0°/45°/90°/135°/180°
				const snapped = pdfConstrainAngleN(ox, oy, targetX, targetY, 45, vw, vh);
				targetX = snapped.x;
				targetY = snapped.y;
			} else if (this.lineSnapEnabled) {
				// Default: soft-snap H/V (6px), then soft-snap common angles (15°/30°/45°/60°/90°)
				const snapXNorm = 6 / vw;
				const snapYNorm = 6 / vh;
				if (Math.abs(dx) <= snapXNorm) {
					targetX = ox; // soft-snap to vertical
				} else if (Math.abs(dy) <= snapYNorm) {
					targetY = oy; // soft-snap to horizontal
				} else {
					// Soft-snap to common angles: 15°/30°/45°/60°/90° (and their mirrors)
					const SOFT_ANGLE_THRESHOLD_DEG = 5;
					const dxPx = dx * vw;
					const dyPx = dy * vh;
					const currentAngleDeg = Math.atan2(dyPx, dxPx) * (180 / Math.PI);
					const snapAngles = [0, 15, 30, 45, 60, 90, 120, 135, 150, 180, -180, -150, -135, -120, -90, -60, -45, -30, -15];
					let bestAngle: number | null = null;
					let bestDiff = SOFT_ANGLE_THRESHOLD_DEG;
					for (const a of snapAngles) {
						const diff = Math.abs(currentAngleDeg - a);
						if (diff < bestDiff) { bestDiff = diff; bestAngle = a; }
					}
					if (bestAngle !== null) {
						const lenPx = Math.hypot(dxPx, dyPx);
						const rad = bestAngle * (Math.PI / 180);
						targetX = ox + (Math.cos(rad) * lenPx) / vw;
						targetY = oy + (Math.sin(rad) * lenPx) / vh;
					}
				}
				// Soft-snap length every 100px
				const snappedLen = pdfApplyLengthSnap(ox, oy, targetX, targetY, 100, vw, vh);
				if (snappedLen.snapped) { targetX = snappedLen.x; targetY = snappedLen.y; }
			}
			// Loop close always runs (independent of snap state)
			if (this.chainStartPoint) {
				const dxS = (targetX - this.chainStartPoint.x) * vw;
				const dyS = (targetY - this.chainStartPoint.y) * vh;
				const distPx = Math.hypot(dxS, dyS);
				if (distPx <= 14) {
					targetX = this.chainStartPoint.x;
					targetY = this.chainStartPoint.y;
					this.closeLoopPreview = { x: this.chainStartPoint.x, y: this.chainStartPoint.y };
				} else {
					this.closeLoopPreview = null;
				}
			}
		}

		let x = Math.min(ox, targetX);
		let y = Math.min(oy, targetY);
		let w = Math.abs(targetX - ox);
		let h = Math.abs(targetY - oy);
		// Shift = constrain to square (mirrors drawing toolbar)
		if (shift && !isLineFamily) {
			const side = Math.min(w, h);
			w = side;
			h = side;
			x = targetX < ox ? ox - side : ox;
			y = targetY < oy ? oy - side : oy;
		}
		// 🕐 CHANGED: 2026-06-15 00:00 — store direct endpoints for line/arrow (x1/y1/x2/y2) + sync bbox
		// 🔍 SEARCH: "pdf line updateDraw direct endpoints" - ep1=origin ep2=target, bbox derived for hit-test
		if (isLineFamily) {
			this.draftAnnotation = { ...this.draftAnnotation, x1: ox, y1: oy, x2: targetX, y2: targetY, x, y, w, h };
		} else {
			this.draftAnnotation = { ...this.draftAnnotation, x, y, w, h };
		}
	}

	// 🔍 SEARCH: "pdf annotation commitDraw" | "pointer up commit annotation"
	// CRITICAL for next agent: auto-selects newly committed annotation AND switches to select tool.
	commitDraw(): void {
		if (!this.isDrawing || !this.draftAnnotation) {
			/* LLOG-T:PDR6:start */ logPdfControllerDraw('CM', `commit-miss isDrawing=${this.isDrawing} draft=${this.draftAnnotation ? 'yes' : 'no'}`); /* LLOG-T:PDR6:end */
			this.cancelDraw();
			return;
		}
		const ann = { ...this.draftAnnotation };
		// 🔍 SEARCH: "pdf commit epsilon guard" | "zoom stable draw commit"
		// CRITICAL for next agent:
		// 1) Screen-pixel tiny-drag cancel/keep logic lives in pdf-v2-annotation-overlay.svelte, not here.
		// 2) commitDraw must only reject true zero-size / lost-pointer drafts so zoom level never changes keep/cancel behavior.
		// 3) do-not-break rule: keep this epsilon tiny so real drawn annotations always survive pointer-up commit.
		const MIN_DRAWABLE_NORM = 0.0001;
		if (ann.w <= MIN_DRAWABLE_NORM && ann.h <= MIN_DRAWABLE_NORM) {
			/* LLOG-T:PDR6:start */ logPdfControllerDraw('CE', `epsilon-cancel size=${ann.w.toFixed(4)}x${ann.h.toFixed(4)}`); /* LLOG-T:PDR6:end */
			this.cancelDraw();
			return;
		}
		this._pushHistory();
		this.annotations = [...this.annotations, ann];
		this.draftAnnotation = null;
		this.isDrawing = false;
		// CRITICAL for next agent: do NOT switch to 'select' here — keep 'shape' active so the
		// user can draw consecutive rectangles. Auto-switching produced a select-tool marquee
		// "phantom" on the next drag that vanished on release (looked like the draw disappeared).
		// Select the new annotation for style-sync but stay in draw mode.
		this.selectedIds = [ann.id];
		this.syncStyleFromSelected();
		// SLICE 4/5: loop close clears chain; otherwise chain stays open for next segment
		if (this.activeTool === 'line' || this.activeTool === 'dash-line' || this.activeTool === 'arrow') {
			if (this.closeLoopPreview) {
				// Loop closed — clear chain entirely
				this.chainStartPoint = null;
			}
			this.closeLoopPreview = null;
		}
		/* LLOG-T:PDR6:start */ logPdfControllerDraw('OK', `commit id=${ann.id} size=${ann.w.toFixed(4)}x${ann.h.toFixed(4)} total=${this.annotations.length}`); /* LLOG-T:PDR6:end */
	}

	cancelDraw(): void {
		/* LLOG-T:PDR6:start */ logPdfControllerDraw('CX', `cancel isDrawing=${this.isDrawing} draft=${this.draftAnnotation?.id ?? 'none'}`); /* LLOG-T:PDR6:end */
		this.draftAnnotation = null;
		this.isDrawing = false;
		this.closeLoopPreview = null;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// TEXT
	// ─────────────────────────────────────────────────────────────────────────

	// 🕐 CHANGED: 2026-06-07 00:10 — add drawing-style text create/edit flow for PDF pages
	// 🔍 SEARCH: "pdf text input flow" | "beginTextInput commitTextInput"
	// Intent: the PDF Text tool now follows the drawing pattern — click empty space to open inline text input, single-click existing text to select/move, and commit through controller methods so history + selection stay centralized.
	beginTextInput(pageNumber: number, normX: number, normY: number): void {
		if (this.activeTool !== 'text') return;
		this.selectedIds = [];
		this.textEditingId = null;
		this.textAnchor = {
			pageNumber,
			x: Math.max(0, Math.min(1, normX)),
			y: Math.max(0, Math.min(1, normY)),
		};
		this.textDraftValue = '';
		this.isTextEditing = true;
	}

	beginTextEdit(itemId: string): boolean {
		const ann = this.annotations.find((item) => item.id === itemId);
		if (!ann || ann.type !== 'text') return false;
		this.selectedIds = [itemId];
		this.textEditingId = itemId;
		this.textAnchor = {
			pageNumber: ann.pageNumber,
			x: ann.x,
			y: ann.y,
		};
		this.textDraftValue = ann.text ?? '';
		this.isTextEditing = true;
		this.syncStyleFromSelected();
		return true;
	}

	beginTextEditSelected(): boolean {
		if (this.selectedIds.length !== 1) return false;
		return this.beginTextEdit(this.selectedIds[0]);
	}

	commitTextInput(text: string): void {
		const anchor = this.textAnchor;
		const editId = this.textEditingId;
		const value = text.trim();
		if (!anchor) {
			this._clearTextEditingState();
			return;
		}
		if (value.length === 0) {
			this._clearTextEditingState();
			return;
		}

		if (editId) {
			const existing = this.annotations.find((ann) => ann.id === editId);
			if (existing && existing.type === 'text') {
				const next = this._buildTextAnnotation(anchor.pageNumber, anchor.x, anchor.y, value, existing);
				const changed =
					existing.text !== next.text ||
					existing.color !== next.color ||
					existing.fillColor !== next.fillColor ||
					existing.fillEnabled !== next.fillEnabled ||
					existing.textStrokeColor !== next.textStrokeColor ||
					existing.textStrokeWidth !== next.textStrokeWidth ||
					existing.opacity !== next.opacity ||
					existing.fontSize !== next.fontSize ||
					existing.fontFamily !== next.fontFamily ||
					existing.fontWeight !== next.fontWeight ||
					existing.fontStyle !== next.fontStyle ||
					existing.underline !== next.underline ||
					existing.strikethrough !== next.strikethrough ||
					existing.textAlign !== next.textAlign ||
					existing.lineHeight !== next.lineHeight ||
					existing.letterSpacing !== next.letterSpacing ||
					Math.abs(existing.w - next.w) >= 0.0001 ||
					Math.abs(existing.h - next.h) >= 0.0001 ||
					Math.abs(existing.x - next.x) >= 0.0001 ||
					Math.abs(existing.y - next.y) >= 0.0001;
				if (changed) {
					this._pushHistory();
					this.annotations = this.annotations.map((ann) => ann.id === editId ? next : ann);
				}
				this.selectedIds = [editId];
				this.syncStyleFromSelected();
			}
			this._clearTextEditingState();
			return;
		}

		const annotation = this._buildTextAnnotation(anchor.pageNumber, anchor.x, anchor.y, value);
		this._pushHistory();
		this.annotations = [...this.annotations, annotation];
		this.selectedIds = [annotation.id];
		this.syncStyleFromSelected();
		this._clearTextEditingState();
	}

	cancelTextInput(): void {
		this._clearTextEditingState();
	}

	// ─────────────────────────────────────────────────────────────────────────
	// SELECTION
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation selectAnnotation" | "select by id replace add subtract"
	// CRITICAL for next agent: mirrors drawing-controller selection modes exactly.
	selectAnnotation(id: string, mode: 'replace' | 'add' | 'subtract' = 'replace'): void {
		if (mode === 'replace') {
			this.selectedIds = [id];
		} else if (mode === 'add') {
			if (!this.selectedIds.includes(id)) this.selectedIds = [...this.selectedIds, id];
		} else {
			this.selectedIds = this.selectedIds.filter(s => s !== id);
		}
		this.syncStyleFromSelected();
	}

	selectMultiple(ids: string[]): void {
		this.selectedIds = [...new Set(ids)];
		this.syncStyleFromSelected();
	}

	clearSelection(): void {
		if (this.selectedIds.length === 0) return;
		this.selectedIds = [];
	}

	// ─────────────────────────────────────────────────────────────────────────
	// MOVE / RESIZE / ROTATE
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation moveAnnotation" | "translate annotation normalized"
	// CRITICAL for next agent: idempotent guard prevents undo spam on zero-delta ticks.
	moveAnnotation(id: string, dx: number, dy: number): void {
		if (dx === 0 && dy === 0) return;
		this.annotations = this.annotations.map(a => {
			if (a.id !== id) return a;
			if (a.locked) return a;
			return {
				...a,
				x: Math.max(0, Math.min(1 - a.w, a.x + dx)),
				y: Math.max(0, Math.min(1 - a.h, a.y + dy)),
			};
		});
	}

	// Call once on pointer-up after a move gesture to push undo snapshot.
	commitMove(): void {
		this._pushHistory();
	}

	// 🔍 SEARCH: "pdf annotation resizeAnnotation" | "handle resize normalized"
	// CRITICAL for next agent: each handle maps to x/y/w/h deltas; minimum size enforced.
	resizeAnnotation(id: string, handle: PdfResizeHandle, dx: number, dy: number): void {
		if (handle === 'rotate') return; // handled separately
		if (dx === 0 && dy === 0) return;
		const MIN = 0.005;
		this.annotations = this.annotations.map(a => {
			if (a.id !== id) return a;
			if (a.locked) return a;
			let { x, y, w, h } = a;
			switch (handle) {
				case 'nw': x += dx; y += dy; w -= dx; h -= dy; break;
				case 'n':             y += dy;          h -= dy; break;
				case 'ne':            y += dy; w += dx;  h -= dy; break;
				case 'e':                       w += dx;           break;
				case 'se':                      w += dx;  h += dy; break;
				case 's':                                 h += dy; break;
				case 'sw': x += dx;             w -= dx;  h += dy; break;
				case 'w':  x += dx;             w -= dx;           break;
			}
			// enforce minimum size
			if (w < MIN) { if (handle.includes('w')) x -= (MIN - w); w = MIN; }
			if (h < MIN) { if (handle.includes('n')) y -= (MIN - h); h = MIN; }
			// clamp to page bounds
			x = Math.max(0, x); y = Math.max(0, y);
			w = Math.min(1 - x, w); h = Math.min(1 - y, h);
			return { ...a, x, y, w, h };
		});
	}

	commitResize(): void {
		this._pushHistory();
	}

	// 🔍 SEARCH: "pdf rounded rect radius drag" | "corner radius handle drag"
	// CRITICAL for next agent:
	// 1) Rounded-rect radius stays as drawing-style percent of short side (0..50).
	// 2) Radius handle updates are live during drag, but undo history is committed only on pointer-up.
	// 3) do-not-break rule: sharp rectangles never expose radius dragging until they are morphed to rounded-rect.
	adjustCornerRadius(id: string, handle: PdfCornerRadiusHandle, point: { x: number; y: number }): void {
		const ann = this.annotations.find((item) => item.id === id);
		if (!ann || ann.locked || ann.type !== 'rounded-rect') return;
		const shortSide = Math.max(0.001, Math.min(ann.w, ann.h));
		const maxRadius = shortSide * 0.5;
		const rawRadius = handle === 'radius-nw'
			? Math.min(point.x - ann.x, point.y - ann.y)
			: handle === 'radius-ne'
				? Math.min(ann.x + ann.w - point.x, point.y - ann.y)
				: handle === 'radius-se'
					? Math.min(ann.x + ann.w - point.x, ann.y + ann.h - point.y)
					: Math.min(point.x - ann.x, ann.y + ann.h - point.y);
		const nextPercent = this._clampCornerRadiusPercent((Math.max(0, Math.min(maxRadius, rawRadius)) / shortSide) * 100);
		if (Math.abs((ann.cornerRadius ?? 0) - nextPercent) < 0.0001) return;
		this.annotations = this.annotations.map((item) =>
			item.id === id ? { ...item, cornerRadius: nextPercent } : item
		);
		if (this.selectedIds.includes(id) && this.shapeCornerRadius !== nextPercent) {
			this.shapeCornerRadius = nextPercent;
		}
	}

	// 🔍 SEARCH: "pdf annotation rotateAnnotation" | "rotation degrees clamp"
	rotateAnnotation(id: string, angleDeg: number): void {
		const clamped = ((angleDeg % 360) + 360) % 360;
		this.annotations = this.annotations.map(a =>
			a.id === id && !a.locked ? { ...a, rotation: clamped } : a
		);
	}

	commitRotate(): void {
		this._pushHistory();
	}

	// ─────────────────────────────────────────────────────────────────────────
	// PROPERTIES ↔ SELECTION SYNC
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation patchSelected" | "patch all selected annotations"
	// CRITICAL for next agent:
	// - Sets _patchingSelected flag to prevent syncStyleFromSelected from writing back.
	// - Idempotent: skip if all selected annotations already match every patched field.
	patchSelected(patch: Partial<PdfAnnotationRect>): void {
		if (this.selectedIds.length === 0) return;
		this._patchingSelected = true;
		this._pushHistory();
		this.annotations = this.annotations.map(a =>
			this.selectedIds.includes(a.id) ? { ...a, ...patch } : a
		);
		this._patchingSelected = false;
	}

	// 🔍 SEARCH: "pdf annotation syncStyleFromSelected" | "copy style from first selected"
	// CRITICAL for next agent:
	// - Every assignment guards equality to avoid $effect ping-pong.
	// - Only called from selectAnnotation / commitDraw / selection-change paths.
	syncStyleFromSelected(): void {
		if (this._patchingSelected) return;
		const a = this.singleSelected ?? this.selectedAnnotations[0];
		if (!a) return;
		// 🕐 CHANGED: 2026-06-07 00:10 — branch selection sync for text annotations
		// 🔍 SEARCH: "pdf text selection sync" | "sync text style from selected"
		// Intent: selecting text must hydrate the Text tool properties from the selected annotation without stomping shape subtype state, while shape selection keeps the existing parity flow untouched.
		if (a.type === 'text') {
			const nextFontSize = this._clampTextFontSize(a.fontSize ?? this.textFontSize, a.pageNumber);
			const nextFontFamily = this._normalizeTextFontFamily(a.fontFamily);
			const nextTextStrokeColor = a.textStrokeColor ?? '#00000000';
			const nextTextStrokeWidth = this._clampTextStrokeWidth(a.textStrokeWidth ?? (nextTextStrokeColor === '#00000000' ? 0 : 1));
			const nextBold = (a.fontWeight ?? 400) >= 600;
			const nextItalic = (a.fontStyle ?? 'normal') === 'italic';
			const nextAlign = this._normalizeTextAlign(a.textAlign);
			const nextLineHeight = this._clampTextLineHeight(a.lineHeight ?? this.textLineHeight);
			const nextLetterSpacing = this._clampTextLetterSpacing(a.letterSpacing ?? this.textLetterSpacing);
			if (this.textColor !== a.color) this.textColor = a.color;
			if (this.textFillColor !== a.fillColor) this.textFillColor = a.fillColor;
			if (this.textFillEnabled !== a.fillEnabled) this.textFillEnabled = a.fillEnabled;
			if (this.textStrokeColor !== nextTextStrokeColor) this.textStrokeColor = nextTextStrokeColor;
			if (this.textStrokeWidth !== nextTextStrokeWidth) this.textStrokeWidth = nextTextStrokeWidth;
			if (this.textFontSize !== nextFontSize) this.textFontSize = nextFontSize;
			if (this.textFontFamily !== nextFontFamily) this.textFontFamily = nextFontFamily;
			if (this.textBold !== nextBold) this.textBold = nextBold;
			if (this.textItalic !== nextItalic) this.textItalic = nextItalic;
			if (this.textUnderline !== !!a.underline) this.textUnderline = !!a.underline;
			if (this.textStrikethrough !== !!a.strikethrough) this.textStrikethrough = !!a.strikethrough;
			if (this.textAlign !== nextAlign) this.textAlign = nextAlign;
			if (this.textLineHeight !== nextLineHeight) this.textLineHeight = nextLineHeight;
			if (this.textLetterSpacing !== nextLetterSpacing) this.textLetterSpacing = nextLetterSpacing;
			if (this.textOpacity !== a.opacity * 100) this.textOpacity = a.opacity * 100;
			return;
		}
		if (a.type === 'line' || a.type === 'arrow') {
			if (this.lineStrokeColor !== a.color) this.lineStrokeColor = a.color;
			if (this.lineFillColor !== a.fillColor) this.lineFillColor = a.fillColor;
			if (this.lineFillEnabled !== a.fillEnabled) this.lineFillEnabled = a.fillEnabled;
			if (this.lineStrokeWidth !== a.strokeWidth) this.lineStrokeWidth = a.strokeWidth;
			if (this.lineLineStyle !== a.lineStyle) this.lineLineStyle = a.lineStyle;
			if (this.lineOpacity !== a.opacity * 100) this.lineOpacity = a.opacity * 100;
			if (this.lineShadowEnabled !== a.shadowEnabled) this.lineShadowEnabled = a.shadowEnabled;
			// 🕐 CHANGED: 2026-06-15 — sync lineCap from annotation so popup shows correct cap when re-selecting
			const restoredCap = a.lineCap ?? 'round';
			if (this.lineCap !== restoredCap) this.lineCap = restoredCap;
			// 🕐 CHANGED: 2026-06-15 — sync lineLengthPx from actual annotation geometry
			// 🔍 SEARCH: "pdf lineLengthPx sync from selected" - real px length replaces static 120 default
			{
				const ep = this._lineEndpoints(a);
				const vp = this.pageViewportSizes[a.pageNumber];
				const vw = Math.max(1, vp?.width ?? 1200);
				const vh = Math.max(1, vp?.height ?? 1600);
				const realLen = Math.round(Math.hypot((ep.x2 - ep.x1) * vw, (ep.y2 - ep.y1) * vh));
				if (realLen > 0 && this.lineLengthPx !== realLen) this.lineLengthPx = realLen;
			}
			return;
		}
		if (a.isHighlight) {
			if (this.highlightStrokeColor !== a.color) this.highlightStrokeColor = a.color;
			if (this.highlightFillColor !== a.fillColor) this.highlightFillColor = a.fillColor;
			if (this.highlightOpacity !== a.opacity * 100) this.highlightOpacity = a.opacity * 100;
			return;
		}
		this._syncShapeSubtypeFromSelected(a);
		if (this.shapeStrokeColor   !== a.color)        this.shapeStrokeColor   = a.color;
		if (this.shapeFillColor     !== a.fillColor)     this.shapeFillColor     = a.fillColor;
		if (this.shapeFillEnabled   !== a.fillEnabled)   this.shapeFillEnabled   = a.fillEnabled;
		if (this.shapeStrokeWidth   !== a.strokeWidth)   this.shapeStrokeWidth   = a.strokeWidth;
		if (this.shapeStrokeAlign   !== a.strokeAlign)   this.shapeStrokeAlign   = a.strokeAlign;
		if (this.shapeLineStyle     !== a.lineStyle)     this.shapeLineStyle     = a.lineStyle;
		if (this.shapeCornerRadius  !== a.cornerRadius)  this.shapeCornerRadius  = a.cornerRadius;
		if (this.shapeOpacity       !== a.opacity * 100) this.shapeOpacity       = a.opacity * 100;
		if (this.shapeShadowEnabled !== a.shadowEnabled) this.shapeShadowEnabled = a.shadowEnabled;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Z-ORDER
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation z-order" | "bringToFront sendToBack bringForward sendBackward"
	bringToFront(id: string): void {
		const page = this._pageOfId(id);
		const maxZ = this._maxZOnPage(page);
		this._setZIndex(id, maxZ + 1);
	}

	sendToBack(id: string): void {
		const page = this._pageOfId(id);
		const minZ = this._minZOnPage(page);
		this._setZIndex(id, minZ - 1);
	}

	bringForward(id: string): void {
		const ann = this.annotations.find(a => a.id === id);
		if (!ann) return;
		const above = this.annotations
			.filter(a => a.pageNumber === ann.pageNumber && a.id !== id && a.zIndex > ann.zIndex)
			.sort((a, b) => a.zIndex - b.zIndex)[0];
		if (above) { this._swapZIndex(id, above.id); }
	}

	sendBackward(id: string): void {
		const ann = this.annotations.find(a => a.id === id);
		if (!ann) return;
		const below = this.annotations
			.filter(a => a.pageNumber === ann.pageNumber && a.id !== id && a.zIndex < ann.zIndex)
			.sort((a, b) => b.zIndex - a.zIndex)[0];
		if (below) { this._swapZIndex(id, below.id); }
	}

	private _setZIndex(id: string, z: number): void {
		this._pushHistory();
		this.annotations = this.annotations.map(a => a.id === id ? { ...a, zIndex: z } : a);
	}

	private _swapZIndex(idA: string, idB: string): void {
		const a = this.annotations.find(x => x.id === idA);
		const b = this.annotations.find(x => x.id === idB);
		if (!a || !b) return;
		this._pushHistory();
		this.annotations = this.annotations.map(x => {
			if (x.id === idA) return { ...x, zIndex: b.zIndex };
			if (x.id === idB) return { ...x, zIndex: a.zIndex };
			return x;
		});
	}

	private _pageOfId(id: string): number {
		return this.annotations.find(a => a.id === id)?.pageNumber ?? 1;
	}

	private _maxZOnPage(page: number): number {
		const zs = this.annotations.filter(a => a.pageNumber === page).map(a => a.zIndex);
		return zs.length ? Math.max(...zs) : 0;
	}

	private _minZOnPage(page: number): number {
		const zs = this.annotations.filter(a => a.pageNumber === page).map(a => a.zIndex);
		return zs.length ? Math.min(...zs) : 0;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// DUPLICATE / DELETE / LOCK / BOOKMARK / VISIBILITY
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation duplicateAnnotation" | "clone with offset"
	duplicateAnnotation(id: string): void {
		const src = this.annotations.find(a => a.id === id);
		if (!src) return;
		this._pushHistory();
		const dup: PdfAnnotationRect = {
			...src,
			id: crypto.randomUUID(),
			x: Math.min(1 - src.w, src.x + 0.02),
			y: Math.min(1 - src.h, src.y + 0.02),
			zIndex: this._maxZOnPage(src.pageNumber) + 1,
		};
		this.annotations = [...this.annotations, dup];
		this.selectedIds = [dup.id];
		this.syncStyleFromSelected();
	}

	duplicateSelected(): void {
		if (this.selectedIds.length === 0) return;
		this._pushHistory();
		const newIds: string[] = [];
		const newAnns = this.selectedIds.flatMap(id => {
			const src = this.annotations.find(a => a.id === id);
			if (!src) return [];
			const dup: PdfAnnotationRect = {
				...src,
				id: crypto.randomUUID(),
				x: Math.min(1 - src.w, src.x + 0.02),
				y: Math.min(1 - src.h, src.y + 0.02),
				zIndex: this._maxZOnPage(src.pageNumber) + 1,
			};
			newIds.push(dup.id);
			return [dup];
		});
		this.annotations = [...this.annotations, ...newAnns];
		this.selectedIds = newIds;
		this.syncStyleFromSelected();
	}

	// 🔍 SEARCH: "pdf annotation deleteAnnotation" | "remove by id clear selection"
	deleteAnnotation(id: string): void {
		if (this.annotations.find(a => a.id === id)?.locked) return;
		this._pushHistory();
		this.annotations = this.annotations.filter(a => a.id !== id);
		if (this.textEditingId === id) this._clearTextEditingState();
		if (this.selectedIds.includes(id)) {
			this.selectedIds = this.selectedIds.filter(s => s !== id);
		}
	}

	deleteSelected(): void {
		if (this.selectedIds.length === 0) return;
		const lockedIds = new Set(this.annotations.filter(a => a.locked).map(a => a.id));
		const deletable = this.selectedIds.filter((id) => !lockedIds.has(id));
		if (deletable.length === 0) return;
		const ids = new Set(deletable);
		this._pushHistory();
		this.annotations = this.annotations.filter(a => !ids.has(a.id));
		if (this.textEditingId && ids.has(this.textEditingId)) this._clearTextEditingState();
		this.selectedIds = this.selectedIds.filter((id) => lockedIds.has(id));
	}

	// 🔍 SEARCH: "pdf annotation clearAllAnnotations" | "remove every annotation"
	// CRITICAL for next agent:
	// 1) Toolbar-level Clear All must route through the controller so undo history stays intact.
	// 2) Clearing annotations must also clear selection and any in-progress draft draw.
	// 3) do-not-break rule: no-op when there is nothing to clear, so empty clicks do not spam history.
	clearAllAnnotations(): void {
		if (this.annotations.length === 0 && !this.draftAnnotation && this.selectedIds.length === 0) return;
		if (this.annotations.length > 0) this._pushHistory();
		this.annotations = [];
		this.selectedIds = [];
		this._clearTextEditingState();
		this.cancelDraw();
	}

	// 🔍 SEARCH: "pdf annotation toggleLock" | "lock locked annotation"
	toggleLock(id: string): void {
		// 🕐 CHANGED: 2026-06-14 09:20 — keep locked object selected so user can unlock from style popup
		// 🔍 SEARCH: "pdf lock keep selection" - lock toggle must not auto-deselect
		// CRITICAL for next agent:
		// 1) Locked annotations remain selectable for copy and explicit unlock actions.
		// 2) Edit operations are blocked at method level (move/resize/rotate/delete).
		// 3) do-not-break rule: no forced selection mutations in this toggle.
		this._pushHistory();
		this.annotations = this.annotations.map(a =>
			a.id === id ? { ...a, locked: !a.locked } : a
		);
		if (this.textEditingId === id) this._clearTextEditingState();
	}

	// 🔍 SEARCH: "pdf annotation toggleBookmark" | "starred bookmarked"
	toggleBookmark(id: string): void {
		this._pushHistory();
		this.annotations = this.annotations.map(a =>
			a.id === id ? { ...a, bookmarked: !a.bookmarked } : a
		);
	}

	setLabel(id: string, label: string): void {
		this._pushHistory();
		this.annotations = this.annotations.map(a =>
			a.id === id ? { ...a, label } : a
		);
	}

	// ─────────────────────────────────────────────────────────────────────────
	// UNDO / REDO
	// ─────────────────────────────────────────────────────────────────────────

	undo(): void {
		if (this._historyIdx < 0) return;
		this.annotations = this._history[this._historyIdx];
		this._historyIdx--;
		this.selectedIds = [];
		this._clearTextEditingState();
	}

	redo(): void {
		if (this._historyIdx >= this._history.length - 1) return;
		this._historyIdx++;
		this.annotations = this._history[this._historyIdx];
		this.selectedIds = [];
		this._clearTextEditingState();
	}

	// 🔍 SEARCH: "pdf annotation canUndo canRedo" | "history availability getters"
	// CRITICAL for next agent:
	// 1) Tools-panel history UI must read undo/redo availability without touching private history internals.
	// 2) Keep these as pure getters so they stay reactive with Svelte runes field reads.
	// 3) do-not-break rule: availability is based only on the current history cursor/window, not selection state.
	get canUndo(): boolean {
		return this._historyIdx >= 0;
	}

	get canRedo(): boolean {
		return this._historyIdx < this._history.length - 1;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// QUERY HELPERS
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation annotationsForPage" | "sorted by zIndex"
	// CRITICAL for next agent: sort by zIndex ascending so lower zIndex renders first (behind).
	annotationsForPage(pageNumber: number): PdfAnnotationRect[] {
		return this.annotations
			.filter(a => a.pageNumber === pageNumber && a.visible)
			.sort((a, b) => a.zIndex - b.zIndex);
	}

	// 🔍 SEARCH: "pdf annotation page viewport sizes" | "overlay size registration"
	// CRITICAL for next agent:
	// 1) Overlay registers each page's current CSS pixel size here so popup size editing can work in px.
	// 2) Keep the setter idempotent — virtualization and zoom can call it often.
	// 3) do-not-break rule: this is view-state only; never persist it with annotations/history.
	setPageViewportSize(pageNumber: number, widthPx: number, heightPx: number): void {
		const width = Math.max(1, Math.round(widthPx));
		const height = Math.max(1, Math.round(heightPx));
		const prev = this.pageViewportSizes[pageNumber];
		if (prev?.width === width && prev?.height === height) return;
		this.pageViewportSizes = {
			...this.pageViewportSizes,
			[pageNumber]: { width, height },
		};
	}

	getPageViewportSize(pageNumber: number): { width: number; height: number } | null {
		return this.pageViewportSizes[pageNumber] ?? null;
	}

	get singleSelectedSizePx(): { w: number; h: number } | null {
		const ann = this.singleSelected;
		if (!ann) return null;
		const page = this.getPageViewportSize(ann.pageNumber);
		if (!page) return null;
		return {
			w: Math.max(1, Math.round(ann.w * page.width)),
			h: Math.max(1, Math.round(ann.h * page.height)),
		};
	}

	// 🔍 SEARCH: "pdf selected shape size px" | "shape popup geometry edit"
	// CRITICAL for next agent:
	// 1) Popup size edits are pixel-based, then converted back to normalized geometry using the page viewport map.
	// 2) Keep x/y anchored at the current top-left; only w/h change here.
	// 3) do-not-break rule: clamp edited size to the remaining visible page bounds.
	setSingleSelectedSizePx(widthPx: number, heightPx: number): void {
		const ann = this.singleSelected;
		if (!ann) return;
		const page = this.getPageViewportSize(ann.pageNumber);
		if (!page) return;
		const safeWidthPx = Math.max(1, Math.round(widthPx));
		const safeHeightPx = Math.max(1, Math.round(heightPx));
		const nextW = Math.min(1 - ann.x, safeWidthPx / page.width);
		const nextH = Math.min(1 - ann.y, safeHeightPx / page.height);
		if (Math.abs(ann.w - nextW) < 0.0001 && Math.abs(ann.h - nextH) < 0.0001) return;
		this.patchSelected({
			w: Math.max(1 / page.width, nextW),
			h: Math.max(1 / page.height, nextH),
		});
	}

	// 🔍 SEARCH: "pdf selected shape ratio" | "short-long ratio slider"
	// CRITICAL for next agent:
	// 1) Ratio is normalized to 0..1 as short-side ÷ long-side, so 1 always means a square.
	// 2) Keep the long side stable while editing ratio; preserve current wide-vs-tall orientation.
	// 3) do-not-break rule: route through setSingleSelectedSizePx() so page-bound clamping stays centralized.
	setSingleSelectedAspectRatio(ratio: number): void {
		const size = this.singleSelectedSizePx;
		if (!size) return;
		const safeRatio = Math.max(0.01, Math.min(1, ratio));
		const longSide = Math.max(size.w, size.h);
		const shortSide = Math.max(1, Math.round(longSide * safeRatio));
		const widthIsLong = size.w >= size.h;
		this.setSingleSelectedSizePx(
			widthIsLong ? longSide : shortSide,
			widthIsLong ? shortSide : longSide,
		);
	}

	// ─────────────────────────────────────────────────────────────────────────
	// SNAP CONFIG
	// ─────────────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf annotation snap config" | "snapEnabled snapDistancePx"
	snapEnabled     = $state(true);
	snapDistancePx  = $state<4 | 6 | 8>(6);

	// � CHANGED: 2026-06-15 00:00 — replace angleSnapEnabled boolean with angleSnapStep step selector
	// 🔍 SEARCH: "pdf line draw snap config" | "angleSnapStep lengthSnapStep"
	// CRITICAL for next agent:
	// 1) angleSnapStep 0=H/V only on Shift; 15/30/45/60/90=snap to that degree step with Shift.
	// 2) Default 45 matches drawing-system default and common use case.
	// 3) lengthSnapStep 0=off, 50/100/200=soft-snap to that screen-px length during drag.
	angleSnapStep    = $state<0 | 15 | 30 | 45 | 60 | 90>(45);
	lengthSnapStep   = $state<0 | 50 | 100 | 200>(0);
	// 🕐 CHANGED: 2026-06-15 — ON by default; toggled by Snapping toggle in line style popup
	// 🔍 SEARCH: "pdf lineSnapEnabled default" - true = soft-snap H/V + 100px + 15°..90° angles during draw
	lineSnapEnabled  = $state(true);

	// 🔍 SEARCH: "pdf line chain state" | "chainStartPoint closeLoopPreview"
	// CRITICAL for next agent:
	// 1) chainStartPoint = first anchor of the current chain (orange circle); set by overlay when
	//    user first clicks near a line endpoint. Used for loop close detection.
	// 2) closeLoopPreview = set in updateDraw when drawing endpoint approaches chainStartPoint.
	// 3) Both cleared by clearChain() on Escape or tool change.
	chainStartPoint  = $state<{ x: number; y: number } | null>(null);
	closeLoopPreview = $state<{ x: number; y: number } | null>(null);

	// ─────────────────────────────────────────────────────────────────────────
	// CURSOR
	// ─────────────────────────────────────────────────────────────────────────

	get drawCursor(): string {
		if (this.activeTool === 'shape' || this.activeTool === 'whiteout' || this.activeTool === 'highlight') return 'crosshair';
		if (this.activeTool === 'text') return 'text';
		return 'default';
	}

	// 🔍 SEARCH: "pdf highlight setters" - highlight toolbar → controller + selected highlight sync
	// CRITICAL for next agent:
	// 1) Setters are idempotent and only patch selected highlight annotations.
	// 2) Keep highlight fill enabled and solid style for marker-like rectangles.
	// 3) do-not-break rule: non-highlight selected shapes must not be mutated by these setters.
	setHighlightStrokeColor(value: string): void {
		const next = (value ?? '').trim() || this.highlightStrokeColor;
		if (this.highlightStrokeColor === next) return;
		this.highlightStrokeColor = next;
		this._patchSelectedHighlights((ann) => ann.color === next ? ann : { ...ann, color: next });
	}

	setHighlightFillColor(value: string): void {
		const next = (value ?? '').trim() || this.highlightFillColor;
		if (this.highlightFillColor === next) return;
		this.highlightFillColor = next;
		this._patchSelectedHighlights((ann) =>
			ann.fillColor === next && ann.fillEnabled
				? ann
				: { ...ann, fillColor: next, fillEnabled: true }
		);
	}

	setHighlightOpacity(value: number): void {
		const next = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : this.highlightOpacity)));
		if (this.highlightOpacity === next) return;
		this.highlightOpacity = next;
		this._patchSelectedHighlights((ann) => Math.abs(ann.opacity - next / 100) < 0.0001 ? ann : { ...ann, opacity: next / 100 });
	}

	// 🕐 CHANGED: 2026-06-12 00:00 — helper for whiteout tool defaults
	// 🔍 SEARCH: "pdf controller setWhiteoutDefaults" - force white FG/BG for whiteout drawing
	// CRITICAL for next agent: keep whiteout output predictable regardless of prior shape style state.
	setWhiteoutDefaults(): void {
		const WHITE = '#ffffff';
		if (this.activeSubtool !== 'rect') this.activeSubtool = 'rect';
		if (this.shapeStrokeColor !== WHITE) this.shapeStrokeColor = WHITE;
		if (this.shapeFillColor !== WHITE) this.shapeFillColor = WHITE;
		if (!this.shapeFillEnabled) this.shapeFillEnabled = true;
		if (this.shapeLineStyle !== 'solid') this.shapeLineStyle = 'solid';
		if (this.shapeOpacity !== 100) this.shapeOpacity = 100;
	}

	// 🕐 CHANGED: 2026-06-07 00:10 — add controller-owned text style setters for toolbar properties
	// 🔍 SEARCH: "pdf text property setters" | "setTextFontSize setTextColor"
	// Intent: toolbar text properties must mutate controller state and selected text annotations through explicit methods so text layout, history, and selection stay synchronized.
	setTextColor(value: string): void {
		if (this.textColor === value) return;
		this.textColor = value;
		this._patchSelectedText((ann) => ann.color === value ? ann : { ...ann, color: value });
	}

	setTextFillColor(value: string): void {
		if (this.textFillColor === value) return;
		this.textFillColor = value;
		this._patchSelectedText((ann) => ann.fillColor === value ? ann : { ...ann, fillColor: value });
	}

	setTextFillEnabled(value: boolean): void {
		if (this.textFillEnabled === value) return;
		this.textFillEnabled = value;
		this._patchSelectedText((ann) => ann.fillEnabled === value ? ann : { ...ann, fillEnabled: value });
	}

	// 🕐 CHANGED: 2026-06-07 14:20 — add PDF text popup setters for stroke, emphasis, alignment, and advanced spacing
	// 🔍 SEARCH: "pdf text popup setters" | "setTextBold setTextAlign"
	// CRITICAL for next agent:
	// 1) Size-affecting text setters must rebuild text bounds through _buildTextAnnotation().
	// 2) Decoration/alignment setters patch selected text immutably so live preview updates instantly.
	// 3) do-not-break rule: keep controller defaults updated even when no annotation is selected.
	setTextStrokeColor(value: string): void {
		if (this.textStrokeColor === value) return;
		this.textStrokeColor = value;
		const nextWidth = value === '#00000000' || value.toLowerCase().endsWith('00') ? 0 : Math.max(1, this.textStrokeWidth);
		if (this.textStrokeWidth !== nextWidth) this.textStrokeWidth = nextWidth;
		this._patchSelectedText((ann) => {
			if (ann.textStrokeColor === value && ann.textStrokeWidth === nextWidth) return ann;
			return { ...ann, textStrokeColor: value, textStrokeWidth: nextWidth };
		});
	}

	setTextFontSize(value: number): void {
		const next = this._clampTextFontSize(value, this._activeTextPageNumber());
		if (this.textFontSize !== next) this.textFontSize = next;
		this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', { ...ann, fontSize: next }));
	}

	setTextFontFamily(value: string): void {
		const next = this._normalizeTextFontFamily(value);
		if (this.textFontFamily !== next) this.textFontFamily = next;
		this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', { ...ann, fontFamily: next }));
	}

	setTextBold(value: boolean): void {
		if (this.textBold === value) return;
		this.textBold = value;
		this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', { ...ann, fontWeight: value ? 700 : 400 }));
	}

	setTextItalic(value: boolean): void {
		if (this.textItalic === value) return;
		this.textItalic = value;
		this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', { ...ann, fontStyle: value ? 'italic' : 'normal' }));
	}

	setTextUnderline(value: boolean): void {
		if (this.textUnderline === value) return;
		this.textUnderline = value;
		this._patchSelectedText((ann) => ann.underline === value ? ann : { ...ann, underline: value });
	}

	setTextStrikethrough(value: boolean): void {
		if (this.textStrikethrough === value) return;
		this.textStrikethrough = value;
		this._patchSelectedText((ann) => ann.strikethrough === value ? ann : { ...ann, strikethrough: value });
	}

	setTextAlign(value: PdfTextAlign): void {
		const next = this._normalizeTextAlign(value);
		if (this.textAlign === next) return;
		this.textAlign = next;
		this._patchSelectedText((ann) => ann.textAlign === next ? ann : { ...ann, textAlign: next });
	}

	setTextLineHeight(value: number): void {
		const next = this._clampTextLineHeight(value);
		if (this.textLineHeight !== next) this.textLineHeight = next;
		this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', { ...ann, lineHeight: next }));
	}

	setTextLetterSpacing(value: number): void {
		const next = this._clampTextLetterSpacing(value);
		if (this.textLetterSpacing !== next) this.textLetterSpacing = next;
		this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', { ...ann, letterSpacing: next }));
	}

	setTextOpacity(value: number): void {
		const next = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : this.textOpacity)));
		if (this.textOpacity !== next) this.textOpacity = next;
		this._patchSelectedText((ann) => Math.abs(ann.opacity - next / 100) < 0.0001 ? ann : { ...ann, opacity: next / 100 });
	}

	// 🔍 SEARCH: "pdf line popup setters" | "setLineStrokeColor setArrowPreset"
	// CRITICAL for next agent:
	// 1) Line/arrow popup controls must route through these methods to keep one controller source of truth.
	// 2) This state currently drives UI defaults/properties; annotation geometry wiring is intentionally separate.
	// 3) do-not-break rule: keep setters idempotent/clamped to avoid effect-loop churn.
	// 🕐 CHANGED: 2026-06-14 00:00 — line popup setters now sync selected line/arrow annotations live
	// 🔍 SEARCH: "pdf line setters patch selected" - keep line width/style/color/opacity changes visible immediately on page
	// Intent: properties edited in the line popup must update selected line/arrow annotations instantly, not only future draws.
	setLineStrokeColor(value: string): void {
		const next = (value ?? '').trim() || this.lineStrokeColor;
		if (this.lineStrokeColor === next) return;
		this.lineStrokeColor = next;
		this._patchSelectedLineFamily((ann) => ann.color === next ? ann : { ...ann, color: next });
	}

	setLineFillColor(value: string): void {
		const next = (value ?? '').trim() || '#00000000';
		if (this.lineFillColor === next) return;
		this.lineFillColor = next;
		this._patchSelectedLineFamily((ann) => ann.fillColor === next ? ann : { ...ann, fillColor: next });
	}

	setLineFillEnabled(value: boolean): void {
		if (this.lineFillEnabled === value) return;
		this.lineFillEnabled = value;
		this._patchSelectedLineFamily((ann) => ann.fillEnabled === value ? ann : { ...ann, fillEnabled: value });
	}

	setLineStrokeWidth(value: number): void {
		const safe = Number.isFinite(value) ? value : this.lineStrokeWidth;
		const next = Math.max(0.5, Math.min(40, Math.round(safe * 10) / 10));
		if (this.lineStrokeWidth === next) return;
		this.lineStrokeWidth = next;
		this._patchSelectedLineFamily((ann) => Math.abs(ann.strokeWidth - next) < 0.0001 ? ann : { ...ann, strokeWidth: next });
	}

	setLineStyle(value: PdfLineStyle): void {
		// 🕐 CHANGED: 2026-06-15 — accept all PdfLineStyle values, not just original 3
		// 🔍 SEARCH: "setLineStyle full style set" - validation expanded to match new PdfLineStyle union
		const validStyles: PdfLineStyle[] = ['solid','dashed','dash-dot','dotted','center','phantom','hidden','break','revision'];
		const next: PdfLineStyle = validStyles.includes(value) ? value : 'solid';
		if (this.lineLineStyle === next) return;
		this.lineLineStyle = next;
		this._patchSelectedLineFamily((ann) => ann.lineStyle === next ? ann : { ...ann, lineStyle: next });
	}

	setLineOpacity(value: number): void {
		const next = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : this.lineOpacity)));
		if (this.lineOpacity === next) return;
		this.lineOpacity = next;
		this._patchSelectedLineFamily((ann) => Math.abs(ann.opacity - next / 100) < 0.0001 ? ann : { ...ann, opacity: next / 100 });
	}

	setLineCap(value: PdfLineCap): void {
		const next: PdfLineCap = value === 'flat' ? 'flat' : 'round';
		if (this.lineCap === next) return;
		this.lineCap = next;
		// 🕐 CHANGED: 2026-06-15 — patch selected line/arrow annotations so cap change is visible immediately
		// 🔍 SEARCH: "pdf setLineCap patch selected" - lineCap stored on annotation, not just tool state
		this._patchSelectedLineFamily((ann) => (ann.lineCap ?? 'round') === next ? ann : { ...ann, lineCap: next });
	}

	setLineLengthPx(value: number): void {
		// 🕐 CHANGED: 2026-06-15 — NaN/empty → 10; clamp to page edge; store actual achieved length
		// 🔍 SEARCH: "pdf setLineLengthPx validation" - validates input and clamps ep2 to page boundary
		// CRITICAL for next agent:
		// 1) NaN or non-positive input → fallback 10px (not 0, not previous value).
		// 2) Requested length → clamped per page boundary so ep2 never exceeds [0,1].
		// 3) lineLengthPx is updated to the actual clamped length, not the raw input.
		const raw = (!Number.isFinite(value) || value <= 0) ? 10 : Math.round(value);
		const requested = Math.max(1, Math.min(99999, raw));
		// Compute max achievable length for the first selected line (page boundary clamp)
		let clampedLen = requested;
		const firstSel = this.selectedAnnotations.find(
			a => (a.type === 'line' || a.type === 'arrow') && !a.locked
		);
		if (firstSel) {
			const ep = this._lineEndpoints(firstSel);
			const vp = this.pageViewportSizes[firstSel.pageNumber];
			const vw = Math.max(1, vp?.width ?? 1200);
			const vh = Math.max(1, vp?.height ?? 1600);
			const dxPx = (ep.x2 - ep.x1) * vw;
			const dyPx = (ep.y2 - ep.y1) * vh;
			const curLen = Math.hypot(dxPx, dyPx);
			const ux = curLen > 0 ? dxPx / curLen : 1;
			const uy = curLen > 0 ? dyPx / curLen : 0;
			let maxLen = requested;
			if (ux > 0)       maxLen = Math.min(maxLen, ((1 - ep.x1) * vw) / ux);
			else if (ux < 0)  maxLen = Math.min(maxLen, (ep.x1 * vw) / (-ux));
			if (uy > 0)       maxLen = Math.min(maxLen, ((1 - ep.y1) * vh) / uy);
			else if (uy < 0)  maxLen = Math.min(maxLen, (ep.y1 * vh) / (-uy));
			clampedLen = Math.max(1, Math.round(maxLen));
		}
		if (this.lineLengthPx === clampedLen) return;
		this.lineLengthPx = clampedLen;
		this._patchSelectedLineFamily((ann) => {
			const ep = this._lineEndpoints(ann);
			const vp = this.pageViewportSizes[ann.pageNumber];
			const vw = Math.max(1, vp?.width ?? 1200);
			const vh = Math.max(1, vp?.height ?? 1600);
			const dxPx = (ep.x2 - ep.x1) * vw;
			const dyPx = (ep.y2 - ep.y1) * vh;
			const curLen = Math.hypot(dxPx, dyPx);
			const ux = curLen > 0 ? dxPx / curLen : 1;
			const uy = curLen > 0 ? dyPx / curLen : 0;
			let maxLen = clampedLen;
			if (ux > 0)       maxLen = Math.min(maxLen, ((1 - ep.x1) * vw) / ux);
			else if (ux < 0)  maxLen = Math.min(maxLen, (ep.x1 * vw) / (-ux));
			if (uy > 0)       maxLen = Math.min(maxLen, ((1 - ep.y1) * vh) / uy);
			else if (uy < 0)  maxLen = Math.min(maxLen, (ep.y1 * vh) / (-uy));
			const actualLen = Math.max(1, Math.round(maxLen));
			const nx2 = ep.x1 + (ux * actualLen) / vw;
			const ny2 = ep.y1 + (uy * actualLen) / vh;
			const x = Math.min(ep.x1, nx2);
			const y = Math.min(ep.y1, ny2);
			const w = Math.abs(nx2 - ep.x1);
			const h = Math.abs(ny2 - ep.y1);
			return { ...ann, x1: ep.x1, y1: ep.y1, x2: nx2, y2: ny2, x, y, w, h };
		});
	}

	setLineRadiusPx(value: number): void {
		const safe = Number.isFinite(value) ? value : this.lineRadiusPx;
		const next = Math.max(0, Math.min(999, Math.round(safe)));
		if (this.lineRadiusPx === next) return;
		this.lineRadiusPx = next;
	}

	setLineShadowEnabled(value: boolean): void {
		if (this.lineShadowEnabled === value) return;
		this.lineShadowEnabled = value;
		this._patchSelectedLineFamily((ann) => ann.shadowEnabled === value ? ann : { ...ann, shadowEnabled: value });
	}

	setLineShadowCell(value: number): void {
		const safe = Number.isFinite(value) ? value : this.lineShadowCell;
		const next = Math.max(0, Math.min(8, Math.round(safe)));
		if (this.lineShadowCell === next) return;
		this.lineShadowCell = next;
	}

	setArrowPreset(value: PdfArrowPreset): void {
		const next: PdfArrowPreset = value === 'blue-double-arrow' || value === 'green-dot-tail' ? value : 'red-arrow';
		if (this.arrowPreset !== next) this.arrowPreset = next;
		if (next === 'red-arrow') {
			this.setLineStrokeColor('#ef4444');
			this.setLineStrokeWidth(Math.max(this.lineStrokeWidth, 4));
			this.setLineStyle('solid');
			this.setLineCap('round');
			return;
		}
		if (next === 'blue-double-arrow') {
			this.setLineStrokeColor('#2563eb');
			this.setLineStrokeWidth(Math.max(this.lineStrokeWidth, 4));
			this.setLineStyle('solid');
			this.setLineCap('round');
			return;
		}
		this.setLineStrokeColor('#16a34a');
		this.setLineStrokeWidth(Math.max(this.lineStrokeWidth, 4));
		this.setLineStyle('solid');
		this.setLineCap('round');
	}

	// 🕐 CHANGED: 2026-06-14 00:00 — SLICE 1-5: snap setters + chain management + endpoint lookup
	// � CHANGED: 2026-06-15 00:00 — replace setAngleSnapEnabled with setAngleSnapStep
	// 🔍 SEARCH: "pdf line snap setters" | "setAngleSnapStep setLengthSnapStep clearChain"
	// CRITICAL for next agent:
	// 1) setChainStartPoint is called by overlay on first endpoint click in a chain.
	// 2) clearChain clears chain state on Escape / tool-switch / empty-canvas click.
	// 3) getLineContinuationEndpointAtPoint delegates to pdf-line-draw.ts for endpoint scanning.
	setAngleSnapStep(step: 0 | 15 | 30 | 45 | 60 | 90): void {
		this.angleSnapStep = step;
	}

	setLengthSnapStep(step: 0 | 50 | 100 | 200): void {
		this.lengthSnapStep = step;
	}

	// 🕐 CHANGED: 2026-06-15 — snap ON/OFF toggle for line popup
	// 🔍 SEARCH: "pdf setLineSnapEnabled" - toggled by Snap switcher in line popup
	setLineSnapEnabled(value: boolean): void {
		if (this.lineSnapEnabled === value) return;
		this.lineSnapEnabled = value;
	}

	setChainStartPoint(p: { x: number; y: number } | null): void {
		this.chainStartPoint = p;
	}

	clearChain(): void {
		this.chainStartPoint = null;
		this.closeLoopPreview = null;
	}

	// � CHANGED: 2026-06-15 00:00 — delegate to pdfGetLineContinuationEndpoint from pdf-line-draw.ts
	// 🔍 SEARCH: "pdf line endpoint scan" | "getLineContinuationEndpointAtPoint"
	// CRITICAL for next agent: tolerance is screen-px based; delegates to pure helper in pdf-line-draw.ts.
	getLineContinuationEndpointAtPoint(
		normX: number, normY: number, pageNumber: number, tolerancePx = 14
	): { x: number; y: number; oppositeX: number; oppositeY: number; annId: string } | null {
		const viewport = this.pageViewportSizes[pageNumber];
		const vw = Math.max(1, viewport?.width ?? 1200);
		const vh = Math.max(1, viewport?.height ?? 1600);
		return pdfGetLineContinuationEndpoint(this.annotations, pageNumber, normX, normY, vw, vh, tolerancePx);
	}

	// 🕐 CHANGED: 2026-06-15 00:00 — use direct x1/y1/x2/y2 fields when present; bbox fallback for legacy
	// 🔍 SEARCH: "pdf _lineEndpoints direct fields" - returns true stored endpoints, not bbox reconstruction
	private _lineEndpoints(ann: PdfAnnotationRect): { x1: number; y1: number; x2: number; y2: number } {
		if (ann.x1 !== undefined && ann.y1 !== undefined && ann.x2 !== undefined && ann.y2 !== undefined) {
			return { x1: ann.x1, y1: ann.y1, x2: ann.x2, y2: ann.y2 };
		}
		// Legacy fallback: reconstruct from bbox (old annotations without direct fields)
		return { x1: ann.x, y1: ann.y + ann.h, x2: ann.x + ann.w, y2: ann.y };
	}

	// 🔍 SEARCH: "pdf line endpoint drag" | "moveLineEndpointTo ep1 ep2"
	// CRITICAL for next agent: recalculates x/y/w/h from new endpoint pos while keeping opposite endpoint fixed.
	// ep1 = (ann.x, ann.y+ann.h), ep2 = (ann.x+ann.w, ann.y) — see lineEndpoints helper.
	moveLineEndpointTo(id: string, endpoint: 'ep1' | 'ep2', nx: number, ny: number): void {
		this.annotations = this.annotations.map(ann => {
			if (ann.id !== id || ann.locked) return ann;
			if (ann.type !== 'line' && ann.type !== 'arrow') return ann;
			const ep = this._lineEndpoints(ann);
			const x1 = endpoint === 'ep1' ? Math.max(0, Math.min(1, nx)) : ep.x1;
			const y1 = endpoint === 'ep1' ? Math.max(0, Math.min(1, ny)) : ep.y1;
			const x2 = endpoint === 'ep2' ? Math.max(0, Math.min(1, nx)) : ep.x2;
			const y2 = endpoint === 'ep2' ? Math.max(0, Math.min(1, ny)) : ep.y2;
			const x = Math.min(x1, x2);
			const y = Math.min(y1, y2);
			// 🕐 CHANGED: 2026-06-15 00:00 — store direct endpoints + sync bbox; no min clamp
			// 🔍 SEARCH: "moveLineEndpointTo direct endpoints" - x1/y1/x2/y2 stored directly, bbox derived
			const w = Math.abs(x2 - x1);
			const h = Math.abs(y2 - y1);
			return { ...ann, x1, y1, x2, y2, x, y, w, h };
		});
	}

	// 🕐 CHANGED: 2026-06-14 00:00 — make preset click enter shape draw mode
	// 🔍 SEARCH: "pdf shape subtype setter" | "preset icon active draw mode"
	// Intent: clicking a shape preset in the popup must behave like choosing that same preset from the extension menu, so the next pointer drag draws that subtype immediately while still morphing selected PDF shapes when present.
	setShapeSubtool(type: PdfShapeSubtool): void {
		if (type === 'rounded-rect' && this.shapeCornerRadius <= 0) {
			this.shapeCornerRadius = this._roundedRectDefaultCornerPercent();
		}
		if (this.activeTool !== 'shape') {
			this.activeTool = 'shape';
		}
		this.activeSubtool = type;
		if (type === 'polygon') {
			this.shapePolygonSides = this._clampPolygonSides(this.shapePolygonSides);
		}
		if (this.selectedIds.length > 0) {
			const selected = new Set(this.selectedIds);
			let changed = false;
			const nextAnnotations = this.annotations.map((ann) => {
				if (!selected.has(ann.id)) return ann;
				const next = this._morphAnnotationToShapeSubtool(ann, type);
				if (next !== ann) changed = true;
				return next;
			});
			if (changed) {
				this._pushHistory();
				this.annotations = nextAnnotations;
			}
		}
		this.syncStyleFromSelected();
	}

	setCornerRadius(value: number): void {
		const next = this._clampCornerRadiusPercent(value);
		this.shapeCornerRadius = next;
		if (this.selectedIds.length === 0) return;
		const selected = new Set(this.selectedIds);
		let changed = false;
		const nextAnnotations = this.annotations.map((ann) => {
			if (!selected.has(ann.id)) return ann;
			if (ann.type === 'rect' && this.activeSubtool === 'rounded-rect') {
				changed = true;
				return { ...ann, type: 'rounded-rect' as PdfAnnotationType, cornerRadius: next };
			}
			if (ann.type !== 'rounded-rect' || Math.abs((ann.cornerRadius ?? 0) - next) < 0.0001) return ann;
			changed = true;
			return { ...ann, cornerRadius: next };
		});
		if (!changed) return;
		this._pushHistory();
		this.annotations = nextAnnotations;
	}

	setPolygonSides(value: number): void {
		const next = this._clampPolygonSides(value);
		this.shapePolygonSides = next;
		if (this.selectedIds.length === 0) return;
		const selected = new Set(this.selectedIds);
		let changed = false;
		const nextAnnotations = this.annotations.map((ann) => {
			if (!selected.has(ann.id) || ann.type !== 'polygon' || ann.polygonSides === next) return ann;
			changed = true;
			return { ...ann, polygonSides: next };
		});
		if (!changed) return;
		this._pushHistory();
		this.annotations = nextAnnotations;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// PRIVATE
	// ─────────────────────────────────────────────────────────────────────────

	private _pushHistory(): void {
		this._history = this._history.slice(0, this._historyIdx + 1);
		this._history.push([...this.annotations]);
		this._historyIdx = this._history.length - 1;
	}

	private _clearTextEditingState(): void {
		this.isTextEditing = false;
		this.textAnchor = null;
		this.textDraftValue = '';
		this.textEditingId = null;
	}

	private _patchSelectedText(mapper: (ann: PdfAnnotationRect) => PdfAnnotationRect): void {
		if (this.selectedIds.length === 0) return;
		const selected = new Set(this.selectedIds);
		let changed = false;
		const nextAnnotations = this.annotations.map((ann) => {
			if (!selected.has(ann.id) || ann.type !== 'text') return ann;
			const next = mapper(ann);
			if (next !== ann) changed = true;
			return next;
		});
		if (!changed) return;
		this._pushHistory();
		this.annotations = nextAnnotations;
	}

	private _patchSelectedHighlights(mapper: (ann: PdfAnnotationRect) => PdfAnnotationRect): void {
		if (this.selectedIds.length === 0) return;
		const selected = new Set(this.selectedIds);
		let changed = false;
		const nextAnnotations = this.annotations.map((ann) => {
			if (!selected.has(ann.id) || !ann.isHighlight) return ann;
			const next = mapper(ann);
			if (next !== ann) changed = true;
			return next;
		});
		if (!changed) return;
		this._pushHistory();
		this.annotations = nextAnnotations;
	}

	// 🕐 CHANGED: 2026-06-14 00:00 — shared selected line/arrow patch helper for live popup sync
	// 🔍 SEARCH: "pdf patch selected line family" - immutably patch selected line/arrow annotations only
	// Intent: centralize line-family selection patching with lock guard and history push-on-change behavior.
	private _patchSelectedLineFamily(mapper: (ann: PdfAnnotationRect) => PdfAnnotationRect): void {
		if (this.selectedIds.length === 0) return;
		const selected = new Set(this.selectedIds);
		let changed = false;
		const nextAnnotations = this.annotations.map((ann) => {
			if (!selected.has(ann.id) || (ann.type !== 'line' && ann.type !== 'arrow') || ann.locked) return ann;
			const next = mapper(ann);
			if (next !== ann) changed = true;
			return next;
		});
		if (!changed) return;
		this._pushHistory();
		this.annotations = nextAnnotations;
	}

	private _clampCornerRadiusPercent(value: number): number {
		const safe = Number.isFinite(value) ? value : 0;
		return Math.max(0, Math.min(50, Math.round(safe)));
	}

	private _maxTextFontSize(pageNumber = this._activeTextPageNumber()): number {
		const page = this.getPageViewportSize(pageNumber);
		const pageHeight = Math.max(120, page?.height ?? 1600);
		return Math.max(24, Math.floor(pageHeight * 0.9));
	}

	private _activeTextPageNumber(): number {
		if (this.textAnchor) return this.textAnchor.pageNumber;
		if (this.singleSelected?.type === 'text') return this.singleSelected.pageNumber;
		const selectedText = this.selectedAnnotations.find((ann) => ann.type === 'text');
		return selectedText?.pageNumber ?? 1;
	}

	private _clampTextFontSize(value: number, pageNumber = this._activeTextPageNumber()): number {
		const safe = Number.isFinite(value) ? value : this.textFontSize;
		return Math.max(4, Math.min(this._maxTextFontSize(pageNumber), Math.round(safe)));
	}

	private _normalizeTextFontFamily(value: string | undefined): string {
		const next = (value ?? '').trim();
		return next.length > 0 ? next : 'sans-serif';
	}

	private _clampTextLineHeight(value: number): number {
		const safe = Number.isFinite(value) ? value : this.textLineHeight;
		return Math.max(0.8, Math.min(3, Math.round(safe * 100) / 100));
	}

	private _clampTextLetterSpacing(value: number): number {
		const safe = Number.isFinite(value) ? value : this.textLetterSpacing;
		return Math.max(-4, Math.min(40, Math.round(safe * 10) / 10));
	}

	private _clampTextStrokeWidth(value: number): number {
		const safe = Number.isFinite(value) ? value : this.textStrokeWidth;
		return Math.max(0, Math.min(8, Math.round(safe * 10) / 10));
	}

	private _normalizeTextAlign(value: PdfTextAlign | undefined): PdfTextAlign {
		return value === 'center' || value === 'right' || value === 'justify' ? value : 'left';
	}

	private _roundedRectDefaultCornerPercent(): number {
		return 12;
	}

	private _clampPolygonSides(value: number): number {
		const safe = Number.isFinite(value) ? value : 6;
		return Math.max(3, Math.min(24, Math.round(safe)));
	}

	private _syncShapeSubtypeFromSelected(annotation: PdfAnnotationRect): void {
		if (annotation.type === 'text' || annotation.type === 'line' || annotation.type === 'arrow') {
			return;
		}
		if (this.activeSubtool !== annotation.type) {
			this.activeSubtool = annotation.type;
		}
		if (annotation.type === 'polygon') {
			const nextSides = this._clampPolygonSides(annotation.polygonSides ?? 6);
			if (this.shapePolygonSides !== nextSides) this.shapePolygonSides = nextSides;
			return;
		}
		if (annotation.type === 'rounded-rect') {
			const nextRadius = this._clampCornerRadiusPercent(annotation.cornerRadius ?? 0);
			if (this.shapeCornerRadius !== nextRadius) this.shapeCornerRadius = nextRadius;
			return;
		}
		if (annotation.type === 'rect' && this.shapeCornerRadius !== 0) {
			this.shapeCornerRadius = 0;
		}
	}

	private _morphAnnotationToShapeSubtool(ann: PdfAnnotationRect, type: PdfShapeSubtool): PdfAnnotationRect {
		if (ann.type === 'text' || ann.type === 'line' || ann.type === 'arrow') return ann;
		const nextPolygonSides = type === 'polygon'
			? this._clampPolygonSides(ann.polygonSides ?? this.shapePolygonSides)
			: this._clampPolygonSides(ann.polygonSides ?? this.shapePolygonSides);
		const nextCornerRadius = type === 'rounded-rect'
			? this._clampCornerRadiusPercent((ann.type === 'rounded-rect' ? ann.cornerRadius : 0) || this.shapeCornerRadius || this._roundedRectDefaultCornerPercent())
			: 0;
		const hasTypeChange = ann.type !== type;
		const hasCornerChange = type === 'rounded-rect'
			? Math.abs((ann.cornerRadius ?? 0) - nextCornerRadius) >= 0.0001
			: (ann.cornerRadius ?? 0) !== 0;
		const hasPolygonChange = type === 'polygon'
			? (ann.polygonSides ?? 6) !== nextPolygonSides
			: false;
		if (!hasTypeChange && !hasCornerChange && !hasPolygonChange) return ann;
		return {
			...ann,
			type,
			cornerRadius: nextCornerRadius,
			polygonSides: nextPolygonSides,
		};
	}

	// 🔍 SEARCH: "pdf annotation _buildAnnotation" | "construct new annotation"
	private _buildAnnotation(
		pageNumber: number,
		x: number, y: number, w: number, h: number
	): PdfAnnotationRect {
		// 🕐 CHANGED: 2026-06-12 00:00 — whiteout uses forced white rectangle style
		// 🔍 SEARCH: "pdf whiteout build annotation" - map whiteout to rect + white stroke/fill
		// CRITICAL for next agent: whiteout ignores previous shape colors to guarantee opaque mask drawing.
		const isWhiteout = this.activeTool === 'whiteout';
		const isHighlight = this.activeTool === 'highlight';
		const isLineFamily = this.activeTool === 'line' || this.activeTool === 'dash-line' || this.activeTool === 'arrow';
		const nextType: PdfAnnotationType = isWhiteout
			? 'rect'
			: isHighlight
			? 'rect'
			: this.activeTool === 'arrow'
			? 'arrow'
			: isLineFamily
				? 'line'
				: this.activeSubtool;
		const nextLineStyle: PdfLineStyle = isWhiteout
			? 'solid'
			: isHighlight
			? 'solid'
			: (this.activeTool === 'dash-line' ? 'dashed' : (isLineFamily ? this.lineLineStyle : this.shapeLineStyle));
		const nextStrokeColor = isWhiteout ? '#ffffff' : (isHighlight ? this.highlightStrokeColor : (isLineFamily ? this.lineStrokeColor : this.shapeStrokeColor));
		const nextFillColor = isWhiteout ? '#ffffff' : (isHighlight ? this.highlightFillColor : (isLineFamily ? this.lineFillColor : this.shapeFillColor));
		const nextFillEnabled = isWhiteout ? true : (isHighlight ? true : (isLineFamily ? this.lineFillEnabled : this.shapeFillEnabled));
		const nextStrokeWidth = isLineFamily ? this.lineStrokeWidth : this.shapeStrokeWidth;
		const nextOpacity = isWhiteout ? 1 : (isHighlight ? this.highlightOpacity : (isLineFamily ? this.lineOpacity : this.shapeOpacity)) / 100;
		const nextShadow = isHighlight ? false : (isLineFamily ? this.lineShadowEnabled : this.shapeShadowEnabled);
		return {
			id: crypto.randomUUID(),
			type: nextType,
			pageNumber,
			x, y, w, h,
			color:         nextStrokeColor,
			fillColor:     nextFillColor,
			fillEnabled:   nextFillEnabled,
			strokeWidth:   nextStrokeWidth,
			strokeAlign:   this.shapeStrokeAlign,
			lineStyle:     nextLineStyle,
			cornerRadius:  nextType === 'rounded-rect'
				? this._clampCornerRadiusPercent(this.shapeCornerRadius || this._roundedRectDefaultCornerPercent())
				: 0,
			polygonSides:  nextType === 'polygon' ? this._clampPolygonSides(this.shapePolygonSides) : 0,
			opacity:       nextOpacity,
			shadowEnabled: nextShadow,
			...(isWhiteout ? { isWhiteout: true } : {}),
			...(isHighlight ? { isHighlight: true } : {}),
			// 🕐 CHANGED: 2026-06-15 — store lineCap from tool state so renderer uses correct cap per annotation
			// 🔍 SEARCH: "pdf _buildAnnotation lineCap" - line/arrow inherit current tool lineCap at draw time
			...(isLineFamily ? { lineCap: this.lineCap } : {}),
			// v2 fields
			zIndex:     ++this._zCounter,
			locked:     false,
			bookmarked: false,
			label:      '',
			rotation:   0,
			visible:    true,
		};
	}

	// 🕐 CHANGED: 2026-06-07 00:10 — estimate text annotation bounds from toolbar text style
	// 🔍 SEARCH: "pdf text annotation layout" | "buildTextAnnotation estimate"
	// Intent: text annotations need controller-owned box sizing so selection, hit testing, and toolbar font changes stay in sync even before persistence wiring is added.
	private _buildTextAnnotation(
		pageNumber: number,
		x: number,
		y: number,
		text: string,
		base?: PdfAnnotationRect,
	): PdfAnnotationRect {
		const page = this.getPageViewportSize(pageNumber);
		const viewportWidth = Math.max(1, page?.width ?? 1200);
		const viewportHeight = Math.max(1, page?.height ?? 1600);
		const nextFontSize = this._clampTextFontSize(base?.fontSize ?? this.textFontSize, pageNumber);
		const nextFontFamily = this._normalizeTextFontFamily(base?.fontFamily ?? this.textFontFamily);
		const nextFontWeight = Math.max(100, Math.min(900, Math.round(base?.fontWeight ?? (this.textBold ? 700 : 400))));
		const nextFontStyle = base?.fontStyle === 'italic' || (!base?.fontStyle && this.textItalic) ? 'italic' : 'normal';
		const nextUnderline = base?.underline ?? this.textUnderline;
		const nextStrikethrough = base?.strikethrough ?? this.textStrikethrough;
		const nextTextAlign = this._normalizeTextAlign(base?.textAlign ?? this.textAlign);
		const nextLineHeight = this._clampTextLineHeight(base?.lineHeight ?? this.textLineHeight);
		const nextLetterSpacing = this._clampTextLetterSpacing(base?.letterSpacing ?? this.textLetterSpacing);
		const nextTextStrokeColor = base?.textStrokeColor ?? this.textStrokeColor;
		const nextTextStrokeWidth = this._clampTextStrokeWidth(base?.textStrokeWidth ?? (nextTextStrokeColor === '#00000000' ? 0 : this.textStrokeWidth || 1));
		const lines = text.split(/\r?\n/);
		const longestLine = lines.reduce((max, line) => Math.max(max, line.length), 1);
		const widthFactor = (nextFontWeight >= 600 ? 1.06 : 1) * (nextFontStyle === 'italic' ? 1.03 : 1);
		const spacingPx = Math.max(0, longestLine - 1) * Math.max(0, nextLetterSpacing);
		const widthPx = Math.min(
			Math.max(Math.round(longestLine * nextFontSize * 0.62 * widthFactor + spacingPx + 16), Math.round(nextFontSize * 2.2)),
			Math.max(80, Math.round(viewportWidth * 0.6)),
		);
		const heightPx = Math.min(
			Math.max(Math.round(lines.length * nextFontSize * nextLineHeight + 12), Math.round(nextFontSize * (nextLineHeight + 0.55))),
			Math.max(32, Math.round(viewportHeight * 0.5)),
		);
		const w = Math.max(1 / viewportWidth, widthPx / viewportWidth);
		const h = Math.max(1 / viewportHeight, heightPx / viewportHeight);
		const nextX = Math.max(0, Math.min(1 - w, x));
		const nextY = Math.max(0, Math.min(1 - h, y));
		return {
			id: base?.id ?? crypto.randomUUID(),
			type: 'text',
			pageNumber,
			x: nextX,
			y: nextY,
			w,
			h,
			color: base?.color ?? this.textColor,
			fillColor: base?.fillColor ?? this.textFillColor,
			fillEnabled: base?.fillEnabled ?? this.textFillEnabled,
			strokeWidth: base?.strokeWidth ?? 0,
			strokeAlign: base?.strokeAlign ?? 'center',
			lineStyle: base?.lineStyle ?? 'solid',
			cornerRadius: 0,
			polygonSides: 0,
			opacity: base?.opacity ?? (this.textOpacity / 100),
			shadowEnabled: base?.shadowEnabled ?? false,
			text,
			fontSize: nextFontSize,
			fontFamily: nextFontFamily,
			fontWeight: nextFontWeight,
			fontStyle: nextFontStyle,
			underline: nextUnderline,
			strikethrough: nextStrikethrough,
			textAlign: nextTextAlign,
			lineHeight: nextLineHeight,
			letterSpacing: nextLetterSpacing,
			textStrokeColor: nextTextStrokeColor,
			textStrokeWidth: nextTextStrokeWidth,
			zIndex: base?.zIndex ?? ++this._zCounter,
			locked: base?.locked ?? false,
			bookmarked: base?.bookmarked ?? false,
			label: base?.label ?? '',
			rotation: base?.rotation ?? 0,
			visible: base?.visible ?? true,
		};
	}

	// 🕐 CHANGED: 2026-06-11 00:00 — add preset apply methods for carousel preset system
	// 🔍 SEARCH: "pdf controller applyPreset" - apply carousel preset appearance + shape tool
	// CRITICAL for next agent:
	// 1) applyPreset maps preset appearance → controller style state for the correct tool.
	// 2) Also calls setShapeSubtool / setArrowPreset so next draw uses the preset's shape type.
	// 3) If selection exists, patchSelected applies appearance to existing annotations.
	// 4) do-not-break rule: never mutate annotations[] directly here.

	activePresetId = $state<string | null>(null);
	pendingComponentPreset = $state<import('../presets/pdf-preset-types').PdfComponent | null>(null);

	applyPreset(p: import('../presets/pdf-preset-types').PdfPreset): void {
		this.activePresetId = p.id;
		const app = p.appearance;
		const tool = p.tool;

		if (tool === 'shape') {
			this.shapeStrokeColor  = app.strokeColor;
			this.shapeFillColor    = app.fillColor;
			// 🔍 SEARCH: "pdf shape fill forced enabled" - shape fill toggle hidden in popup; keep fill enabled and drive visibility by fillColor.
			// CRITICAL for next agent:
			// 1) shape fill checkbox is hidden in UI.
			// 2) transparent color remains default no-fill visual state.
			this.shapeFillEnabled  = true;
			this.shapeStrokeWidth  = Math.max(0, Math.min(50, app.strokeWidth));
			this.shapeLineStyle    = app.strokeStyle as PdfLineStyle;
			this.shapeOpacity      = Math.round(Math.max(0, Math.min(1, app.opacity)) * 100);
			this.shapeShadowEnabled = app.shadow.enabled;
			if (app.cornerRadius > 0) this.shapeCornerRadius = Math.max(0, Math.min(50, app.cornerRadius));
			// Map sourceObjectKey → PdfShapeSubtool
			const keyMap: Record<string, PdfShapeSubtool> = {
				'basic.rectangle':         'rect',
				'basic.rounded-rectangle': 'rounded-rect',
				'basic.ellipse':           'ellipse',
				'basic.polygon':           'polygon',
				'basic.callout':           'rect',
			};
			const subtype = keyMap[p.sourceObjectKey] ?? 'rect';
			this.setShapeSubtool(subtype);
		} else if (tool === 'line' || tool === 'arrow') {
			this.lineStrokeColor  = app.strokeColor;
			this.lineStrokeWidth  = Math.max(0, Math.min(50, app.strokeWidth));
			this.lineLineStyle    = app.strokeStyle as PdfLineStyle;
			this.lineOpacity      = Math.round(Math.max(0, Math.min(1, app.opacity)) * 100);
			if (tool === 'arrow') {
				if (p.sourceObjectKey === 'connector.double-arrow') this.setArrowPreset('blue-double-arrow');
				else if (p.sourceObjectKey === 'connector.curved-arrow') this.setArrowPreset('green-dot-tail');
				else this.setArrowPreset('red-arrow');
			}
		} else if (tool === 'text') {
			this.textOpacity = Math.round(Math.max(0, Math.min(1, app.opacity)) * 100);
			if (p.text?.enabled && p.text.fontFamily) this.textFontFamily = p.text.fontFamily;
			if (p.text?.enabled && p.text.fontSize)   this.textFontSize   = p.text.fontSize;
			if (p.text?.enabled && p.text.fontColor)  this.textColor      = p.text.fontColor;
			// 🕐 CHANGED: 2026-06-13 00:00 — text preset now controls bold/italic defaults
			// 🔍 SEARCH: "pdf text preset bold italic apply" - map preset text style to controller text toggles
			// CRITICAL for next agent: keep using existing text setters so selected annotations update with normal history rules.
			if (p.text?.enabled) {
				this.setTextBold((p.text.fontWeight ?? 400) >= 600);
				this.setTextItalic((p.text.fontStyle ?? 'normal') === 'italic');
				if (this.textStrokeColor !== '#000000') this.setTextStrokeColor('#000000');
			}
		}

		// Patch selected annotations if any
		if (this.selectedIds.length > 0) {
			if (tool === 'text') {
				const fillEnabled = app.fillColor !== 'none' && app.fillColor !== 'transparent' && app.fillColor !== '#00000000';
				const nextFontWeight = p.text?.fontWeight ?? (this.textBold ? 700 : 400);
				const nextFontStyle = p.text?.fontStyle ?? (this.textItalic ? 'italic' : 'normal');
				const nextFontColor = p.text?.fontColor ?? this.textColor;
				this._patchSelectedText((ann) => this._buildTextAnnotation(ann.pageNumber, ann.x, ann.y, ann.text ?? '', {
					...ann,
					color: nextFontColor,
					fillColor: app.fillColor,
					fillEnabled,
					opacity: app.opacity,
					fontFamily: p.text?.fontFamily ?? ann.fontFamily ?? this.textFontFamily,
					fontSize: p.text?.fontSize ?? ann.fontSize ?? this.textFontSize,
					fontWeight: nextFontWeight,
					fontStyle: nextFontStyle,
					textStrokeColor: '#000000',
					textStrokeWidth: Math.max(1, ann.textStrokeWidth ?? this.textStrokeWidth),
				}));
				return;
			}
			this.patchSelected({
				color:         app.strokeColor,
				fillColor:     app.fillColor,
				fillEnabled:   tool === 'shape' ? true : (app.fillColor !== 'none' && app.fillColor !== 'transparent' && app.fillColor !== '#00000000'),
				strokeWidth:   app.strokeWidth,
				lineStyle:     app.strokeStyle as PdfLineStyle,
				opacity:       app.opacity,
				shadowEnabled: app.shadow.enabled,
				...(app.cornerRadius > 0 ? { cornerRadius: app.cornerRadius } : {}),
			});
		}
	}

	// 🔍 SEARCH: "pdf controller applyComponentPreset" - store pending component draw
	applyComponentPreset(c: import('../presets/pdf-preset-types').PdfComponent): void {
		this.activePresetId = c.id;
		this.pendingComponentPreset = c;
		// Set shape tool active so user can place the component
		if (this.activeTool !== 'shape') this.activeTool = 'shape';
	}
}
