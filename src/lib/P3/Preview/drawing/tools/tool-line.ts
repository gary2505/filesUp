/**
 * FILE: src/lib/P3/Preview/drawing/tool-line.ts
 * USED BY: drawing-controller.svelte.ts, tool-arrow.ts
 * PURPOSE: Builds/updates normalized line drafts with optional Shift-angle constraint.
 * TRIGGER: Draw pointer down/move while line tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-line updater → draft line.
 * FUNCTIONS: startLineDraft, updateLineDraft, constrainAngle45
 * CRITICAL:
 * - Coordinates are normalized image-local values.
 * - Shift constrains line to 45° increments for paint-like behavior.
 */

import type { DrawStyleState, LineItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startLineDraft(point: PointN, style: DrawStyleState): LineItem {
	return {
		id: createId('line'),
		type: 'line',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		x1: clamp01(point.x),
		y1: clamp01(point.y),
		x2: clamp01(point.x),
		y2: clamp01(point.y),
		endShape: style.lineEndShape,
		shadowCell: style.rectShadowCell
	};
}

export function constrainAngle45(start: PointN, end: PointN): PointN {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const ang = Math.atan2(dy, dx);
	const step = Math.PI / 4;
	const snap = Math.round(ang / step) * step;
	const len = Math.hypot(dx, dy);
	return {
		x: start.x + Math.cos(snap) * len,
		y: start.y + Math.sin(snap) * len
	};
}

/** Constrain to horizontal or vertical only (0°/90°/180°/270°). */
export function constrainAngle90(start: PointN, end: PointN): PointN {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	if (Math.abs(dx) >= Math.abs(dy)) {
		return { x: end.x, y: start.y };  // horizontal
	} else {
		return { x: start.x, y: end.y };  // vertical
	}
}

/**
 * Constrain end point to the nearest stepDeg° angle increment from start.
 * stepDeg values: 15, 30, 45, 60, 90 (degrees).
 * Formula: angle → divide by step → round → multiply back.
 */
export function constrainAngleN(start: PointN, end: PointN, stepDeg: number): PointN {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const angDeg = Math.atan2(dy, dx) * (180 / Math.PI);
	const snappedDeg = Math.round(angDeg / stepDeg) * stepDeg;
	const snappedRad = snappedDeg * (Math.PI / 180);
	const len = Math.hypot(dx, dy);
	return {
		x: start.x + Math.cos(snappedRad) * len,
		y: start.y + Math.sin(snappedRad) * len
	};
}

export function updateLineDraft(line: LineItem, point: PointN, shift: boolean): LineItem {
	const next = shift ? constrainAngle45({ x: line.x1, y: line.y1 }, point) : point;
	return {
		...line,
		x2: clamp01(next.x),
		y2: clamp01(next.y)
	};
}

