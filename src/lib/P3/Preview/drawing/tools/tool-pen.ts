/**
 * FILE: src/lib/P3/Preview/drawing/tool-pen.ts
 * USED BY: drawing-controller.svelte.ts, drawing-canvas.svelte
 * PURPOSE: Smooth freehand pen strokes using Catmull-Rom spline rendering.
 * TRIGGER: Pointer down/move while pen tool active.
 * EVENT FLOW: pointer stream → pen draft points → commit to pen item → SVG cubic-bezier path.
 * FUNCTIONS: startPenDraft, extendPenDraft, penToSvgPath
 * CRITICAL:
 * - Points collected like brush (min-distance threshold).
 * - SVG rendered as smooth cubic bezier via Catmull-Rom → Bezier conversion.
 */

import type { DrawStyleState, PenItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startPenDraft(point: PointN, style: DrawStyleState): PenItem {
	return {
		id: createId('pen'),
		type: 'pen',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		points: [{ x: clamp01(point.x), y: clamp01(point.y) }]
	};
}

export function extendPenDraft(pen: PenItem, point: PointN): PenItem {
	const p = { x: clamp01(point.x), y: clamp01(point.y) };
	const last = pen.points[pen.points.length - 1];
	if (!last) return { ...pen, points: [p] };
	// Slightly larger min-distance than brush for smoother curves
	const minDist = Math.max(0.003, pen.width / 3000);
	const dist = Math.hypot(p.x - last.x, p.y - last.y);
	if (dist < minDist) return pen;
	return { ...pen, points: [...pen.points, p] };
}

/**
 * Convert normalized PenItem points to an SVG path string using Catmull-Rom → cubic bezier.
 * scaleX/scaleY convert normalized 0..1 coords to SVG pixel coordinates.
 */
export function penToSvgPath(points: PointN[], scaleX: number, scaleY: number): string {
	if (points.length < 2) {
		if (points.length === 1) {
			// Dot: a tiny move to make it renderable
			const x = points[0].x * scaleX;
			const y = points[0].y * scaleY;
			return `M ${x} ${y} L ${x + 0.1} ${y}`;
		}
		return '';
	}

	// Catmull-Rom tension
	const alpha = 0.5;

	function toPx(p: PointN): [number, number] {
		return [p.x * scaleX, p.y * scaleY];
	}

	// Extend with phantom endpoints for smooth start/end
	const pts: PointN[] = [
		{ x: points[0].x * 2 - points[1].x, y: points[0].y * 2 - points[1].y },
		...points,
		{ x: points[points.length - 1].x * 2 - points[points.length - 2].x, y: points[points.length - 1].y * 2 - points[points.length - 2].y }
	];

	const [sx, sy] = toPx(points[0]);
	let d = `M ${sx.toFixed(2)} ${sy.toFixed(2)}`;

	for (let i = 1; i < pts.length - 2; i++) {
		const p0 = pts[i - 1];
		const p1 = pts[i];
		const p2 = pts[i + 1];
		const p3 = pts[i + 2];

		const [x0, y0] = toPx(p0);
		const [x1, y1] = toPx(p1);
		const [x2, y2] = toPx(p2);
		const [x3, y3] = toPx(p3);

		// Catmull-Rom → cubic Bezier control points (tension = alpha)
		const cp1x = x1 + (x2 - x0) * alpha / 3;
		const cp1y = y1 + (y2 - y0) * alpha / 3;
		const cp2x = x2 - (x3 - x1) * alpha / 3;
		const cp2y = y2 - (y3 - y1) * alpha / 3;

		d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`;
	}

	return d;
}
