/**
 * FILE: src/lib/P3/Preview/drawing/tool-brush.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Creates and extends freehand brush strokes (polyline points).
 * TRIGGER: Pointer down/move while brush tool active.
 * EVENT FLOW: pointer stream → brush draft points → commit to stroke item.
 * FUNCTIONS: startBrushDraft, extendBrushDraft
 * CRITICAL:
 * - Minimal smoothing by point distance threshold.
 * - Non-destructive overlay only (no bitmap writes).
 */

import type { DrawStyleState, PointN, StrokeItem } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startBrushDraft(point: PointN, style: DrawStyleState): StrokeItem {
	return {
		id: createId('stroke'),
		type: 'stroke',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		points: [{ x: clamp01(point.x), y: clamp01(point.y) }],
		hardness: style.brushHardness
	};
}

export function extendBrushDraft(stroke: StrokeItem, point: PointN, spacing = 1): StrokeItem {
	const p = { x: clamp01(point.x), y: clamp01(point.y) };
	const last = stroke.points[stroke.points.length - 1];
	if (!last) return { ...stroke, points: [p] };
	const minDist = Math.max(0.0015, stroke.width / 4000) * Math.max(1, spacing);
	const dist = Math.hypot(p.x - last.x, p.y - last.y);
	if (dist < minDist) return stroke;
	return { ...stroke, points: [...stroke.points, p] };
}
