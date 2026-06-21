/**
 * FILE: src/lib/features/pdf-js-v2/services/pdf-line-draw.ts
 * USED BY: pdf-annotation-controller.svelte.ts
 * PURPOSE: Pure-TS helper for PDF line/arrow drawing math.
 *          Mirrors src/lib/P3/Preview/drawing/tools/tool-line.ts but works with normalized PDF coords.
 *          All angle/length math converts normalized → screen-px before computation → back to normalized.
 * CRITICAL:
 *   1) No Svelte state — pure functions only.
 *   2) vw/vh are the page's current CSS pixel dimensions (from pageViewportSizes).
 *   3) All input/output coordinates are normalized 0-1.
 */

import type { PdfAnnotationRect } from './pdf-annotation-controller.svelte';

// 🔍 SEARCH: "pdf line draw constants" - screen-pixel tolerances for endpoint hit and length snap
// CRITICAL for next agent: always use these named constants; no magic numbers in functions below.
const DEFAULT_ENDPOINT_TOLERANCE_PX = 14;
const DEFAULT_SNAP_TOLERANCE_PX = 12;

/**
 * Convert bounding-box annotation to two endpoints.
 * ep1 = bottom-left (start), ep2 = top-right (end).
 * Uses direct x1/y1/x2/y2 fields when present (new storage); bbox fallback for legacy data.
 * 🔍 SEARCH: "pdfLineEndpoints direct fields" - direct endpoint storage, no bbox reconstruction
 */
export function pdfLineEndpoints(ann: PdfAnnotationRect): { x1: number; y1: number; x2: number; y2: number } {
	if (ann.x1 !== undefined && ann.y1 !== undefined && ann.x2 !== undefined && ann.y2 !== undefined) {
		return { x1: ann.x1, y1: ann.y1, x2: ann.x2, y2: ann.y2 };
	}
	// Legacy fallback: reconstruct from bbox
	return { x1: ann.x, y1: ann.y + ann.h, x2: ann.x + ann.w, y2: ann.y };
}

/**
 * Build PdfAnnotationRect geometry from two endpoints.
 * Stores direct x1/y1/x2/y2 fields (matches Drawing) + derives bbox for hit-testing.
 * 🔍 SEARCH: "pdfAnnotFromEndpoints direct fields" - stores endpoints directly, bbox derived, no min clamp
 * CRITICAL for next agent: no Math.max(0.001,...) — horizontal lines have h=0, vertical lines w=0.
 */
export function pdfAnnotFromEndpoints(
	ann: PdfAnnotationRect,
	x1: number, y1: number,
	x2: number, y2: number,
): PdfAnnotationRect {
	// 🕐 CHANGED: 2026-06-15 00:00 — store direct x1/y1/x2/y2; derive bbox; no min-size clamp
	const x = Math.min(x1, x2);
	const y = Math.min(y1, y2);
	const w = Math.abs(x2 - x1);
	const h = Math.abs(y2 - y1);
	return { ...ann, x1, y1, x2, y2, x, y, w, h };
}

/**
 * Constrain endpoint to nearest stepDeg° angle from origin.
 * stepDeg: 15 | 30 | 45 | 60 | 90
 * All coords normalized 0-1; vw/vh are page CSS pixel dimensions for screen-space angle math.
 * 🔍 SEARCH: "pdfConstrainAngleN angle snap" - angle constraint in screen-px space, result in normalized
 * CRITICAL for next agent:
 * 1) Convert to screen px first so aspect ratio does not distort the angle grid.
 * 2) Preserve vector length; only rotate direction.
 */
export function pdfConstrainAngleN(
	ox: number, oy: number,
	tx: number, ty: number,
	stepDeg: number,
	vw: number, vh: number,
): { x: number; y: number } {
	const dxS = (tx - ox) * vw;
	const dyS = (ty - oy) * vh;
	const angDeg = Math.atan2(dyS, dxS) * (180 / Math.PI);
	const snappedDeg = Math.round(angDeg / stepDeg) * stepDeg;
	const snappedRad = snappedDeg * (Math.PI / 180);
	const len = Math.hypot(dxS, dyS);
	return {
		x: ox + (Math.cos(snappedRad) * len) / vw,
		y: oy + (Math.sin(snappedRad) * len) / vh,
	};
}

/**
 * Apply soft-magnetic length snap.
 * step: screen px target length (50 | 100 | 200).
 * Returns adjusted target when within snapTolerancePx of the target step length.
 * 🔍 SEARCH: "pdfApplyLengthSnap magnetic length" - snap line length to configured step when close
 * CRITICAL for next agent:
 * 1) Only snaps when lenPx >= step * 0.35 (dead zone prevents snap from origin).
 * 2) Scales both axes proportionally so direction is preserved.
 */
export function pdfApplyLengthSnap(
	ox: number, oy: number,
	tx: number, ty: number,
	step: number,
	vw: number, vh: number,
	snapTolerancePx: number = DEFAULT_SNAP_TOLERANCE_PX,
): { x: number; y: number; snapped: boolean } {
	const dxS = (tx - ox) * vw;
	const dyS = (ty - oy) * vh;
	const lenPx = Math.hypot(dxS, dyS);
	if (lenPx < step * 0.35) return { x: tx, y: ty, snapped: false };
	if (Math.abs(lenPx - step) >= snapTolerancePx) return { x: tx, y: ty, snapped: false };
	const ratio = step / Math.max(0.001, lenPx);
	return {
		x: ox + (dxS * ratio) / vw,
		y: oy + (dyS * ratio) / vh,
		snapped: true,
	};
}

/**
 * Find the nearest line/arrow endpoint within tolerancePx on the given page.
 * Returns null if no endpoint is within tolerancePx.
 * Scans all line/arrow annotations on the page; first hit wins.
 * 🔍 SEARCH: "pdfGetLineContinuationEndpoint endpoint scan" - chain continuation endpoint lookup
 * CRITICAL for next agent:
 * 1) Only scans line/arrow annotations with matching pageNumber.
 * 2) Checks both ep1 (bottom-left) and ep2 (top-right) of each annotation.
 * 3) Returns oppositeX/Y so overlay can position the chain-start anchor.
 */
export function pdfGetLineContinuationEndpoint(
	annotations: PdfAnnotationRect[],
	pageNumber: number,
	normX: number, normY: number,
	vw: number, vh: number,
	tolerancePx: number = DEFAULT_ENDPOINT_TOLERANCE_PX,
): { x: number; y: number; oppositeX: number; oppositeY: number; annId: string } | null {
	for (const ann of annotations) {
		if (ann.pageNumber !== pageNumber) continue;
		if (ann.type !== 'line' && ann.type !== 'arrow') continue;
		const ep = pdfLineEndpoints(ann);
		const d1 = Math.hypot((normX - ep.x1) * vw, (normY - ep.y1) * vh);
		if (d1 <= tolerancePx) {
			return { x: ep.x1, y: ep.y1, oppositeX: ep.x2, oppositeY: ep.y2, annId: ann.id };
		}
		const d2 = Math.hypot((normX - ep.x2) * vw, (normY - ep.y2) * vh);
		if (d2 <= tolerancePx) {
			return { x: ep.x2, y: ep.y2, oppositeX: ep.x1, oppositeY: ep.y1, annId: ann.id };
		}
	}
	return null;
}
