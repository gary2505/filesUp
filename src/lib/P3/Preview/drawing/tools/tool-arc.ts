/**
 * FILE: src/lib/P3/Preview/drawing/tool-arc.ts
 * USED BY: drawing-controller.svelte.ts, drawing-canvas.svelte
 * PURPOSE: Builds/updates arc and pie slice drafts.
 *   Arc:  center drag (mousedown=center, drag sets symmetric endpoints + one free quadratic control).
 *   Pie:  center drag — drag distance sets rx/ry, drag angle sets sweep from 3 o'clock.
 * TRIGGER: Draw pointer down/move while arc or pie tool active.
 * EVENT FLOW: pointer → controller → tool-arc → draft → SVG path render.
 * FUNCTIONS: startArcDraft, updateArcDraft, arcToSvgPath, startPieDraft, updatePieDraft, pieToSvgPath
 * CRITICAL:
 * - Arc keeps legacy cx/cy/rx/ry fields for compatibility, but now prefers a free quadratic control when present.
 * - Pie spans 0° to endAngle (drag angle from center).
 * - All inputs/outputs in normalized 0-1 coords; scale helpers accept scaleX/scaleY for SVG pixels.
 */

import type { ArcItem, DrawStyleState, PieItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

// ── Arc ──────────────────────────────────────────────────────────

export function startArcDraft(center: PointN, style: DrawStyleState): ArcItem {
	return {
		id: createId('arc'),
		type: 'arc',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		cx: clamp01(center.x),
		cy: clamp01(center.y),
		rx: 0,
		ry: 0,
		controlX: clamp01(center.x),
		controlY: clamp01(center.y),
		startAngle: 180, // left point of arch
		endAngle: 0      // right point of arch (180° sweep → top half)
	};
}

export function updateArcDraft(arc: ArcItem, point: PointN): ArcItem {
	const rx = Math.abs(point.x - arc.cx);
	const ry = Math.abs(point.y - arc.cy);
	return {
		...arc,
		rx: clamp01(rx),
		ry: clamp01(ry),
		controlX: clamp01(point.x),
		controlY: clamp01(point.y)
	};
}

// 🔍 SEARCH: "arc free control points" | "quadratic arc compatibility" - Arc keeps legacy ellipse fields but prefers explicit start/control/end geometry when available.
// CRITICAL for next agent:
// 1) Saved legacy arcs without controlX/controlY must still render via the old elliptical fallback.
// 2) New arc edits/drafts should keep controlX/controlY so the single curve handle can move freely in X/Y.
// 3) do-not-break rule: keep returned points clamped to normalized document space.
export function getArcCurvePoints(item: ArcItem): { start: PointN; control: PointN; end: PointN } {
	const start = { x: clamp01(item.cx - item.rx), y: clamp01(item.cy) };
	const end = { x: clamp01(item.cx + item.rx), y: clamp01(item.cy) };
	const control = {
		x: clamp01(Number.isFinite(item.controlX) ? (item.controlX as number) : item.cx),
		y: clamp01(Number.isFinite(item.controlY) ? (item.controlY as number) : item.cy - item.ry)
	};
	return { start, control, end };
}

/** SVG path for an arc segment (no fill). */
export function arcToSvgPath(item: ArcItem, scaleX: number, scaleY: number): string {
	if (Number.isFinite(item.controlX) && Number.isFinite(item.controlY)) {
		const { start, control, end } = getArcCurvePoints(item);
		return `M ${(start.x * scaleX).toFixed(2)} ${(start.y * scaleY).toFixed(2)} Q ${(control.x * scaleX).toFixed(2)} ${(control.y * scaleY).toFixed(2)} ${(end.x * scaleX).toFixed(2)} ${(end.y * scaleY).toFixed(2)}`;
	}
	const cx = item.cx * scaleX;
	const cy = item.cy * scaleY;
	const rx = item.rx * scaleX;
	const ry = item.ry * scaleY;
	if (rx < 1 || ry < 1) return '';
	const startRad = (item.startAngle * Math.PI) / 180;
	const endRad = (item.endAngle * Math.PI) / 180;
	const x1 = cx + rx * Math.cos(startRad);
	const y1 = cy + ry * Math.sin(startRad);
	const x2 = cx + rx * Math.cos(endRad);
	const y2 = cy + ry * Math.sin(endRad);
	// SVG sweep goes clockwise (positive direction in screen coords).
	// Normalize sweep to 0-360.
	const sweepDeg = ((item.endAngle - item.startAngle) + 360) % 360;
	const largeArc = sweepDeg > 180 ? 1 : 0;
	// Use sweep=0 (counter-clockwise) so the 180° span shows the TOP arch.
	return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rx.toFixed(2)} ${ry.toFixed(2)} 0 ${largeArc} 0 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

// ── Pie ──────────────────────────────────────────────────────────

export function startPieDraft(center: PointN, style: DrawStyleState): PieItem {
	return {
		id: createId('pie'),
		type: 'pie',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		cx: clamp01(center.x),
		cy: clamp01(center.y),
		rx: 0,
		ry: 0,
		startAngle: 0,
		endAngle: 0,
		filled: style.fillEnabled,
		fillColor: style.fillColor
	};
}

export function updatePieDraft(pie: PieItem, point: PointN): PieItem {
	const dx = point.x - pie.cx;
	const dy = point.y - pie.cy;
	const rx = Math.abs(dx);
	const ry = Math.abs(dy);
	const endAngle = Math.atan2(dy, dx) * (180 / Math.PI);
	return { ...pie, rx: clamp01(rx), ry: clamp01(ry), startAngle: 0, endAngle };
}

/** SVG path for a pie wedge (M center → arc → Z). */
export function pieToSvgPath(item: PieItem, scaleX: number, scaleY: number): string {
	const cx = item.cx * scaleX;
	const cy = item.cy * scaleY;
	const rx = item.rx * scaleX;
	const ry = item.ry * scaleY;
	if (rx < 1 || ry < 1) return '';
	const startRad = (item.startAngle * Math.PI) / 180;
	const endRad = (item.endAngle * Math.PI) / 180;
	const x1 = cx + rx * Math.cos(startRad);
	const y1 = cy + ry * Math.sin(startRad);
	const x2 = cx + rx * Math.cos(endRad);
	const y2 = cy + ry * Math.sin(endRad);
	const sweepDeg = ((item.endAngle - item.startAngle) + 360) % 360;
	const largeArc = sweepDeg > 180 ? 1 : 0;
	return `M ${cx.toFixed(2)} ${cy.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rx.toFixed(2)} ${ry.toFixed(2)} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}
