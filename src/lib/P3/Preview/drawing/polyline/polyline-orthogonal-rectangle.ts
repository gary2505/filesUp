/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-orthogonal-rectangle.ts
 * USED BY: polyline-face-builder.ts
 * PURPOSE: Normalize near-orthogonal closed polyline loops into stable rectangle corners.
 * TRIGGER: Called during closed-loop face creation for line chains.
 * EVENT FLOW: chain points -> orthogonal check -> rectangle corner normalization -> face builder.
 * FUNCTIONS: isNearlyAxisAlignedLoop, normalizeOrthogonalRectangleLoop
 * CRITICAL:
 * - Geometry is canonical and width-independent.
 * - Only normalize when loop is truly rectangle-like.
 * - Preserve winding direction to avoid flipped fills.
 */

import type { PointN } from '../drawing-model';

function signedArea(points: PointN[]): number {
	let area = 0;
	for (let i = 0; i < points.length; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		area += a.x * b.y - b.x * a.y;
	}
	return area * 0.5;
}

function isAxisAlignedSegment(a: PointN, b: PointN, eps: number): boolean {
	return Math.abs(a.x - b.x) <= eps || Math.abs(a.y - b.y) <= eps;
}

// 🔍 SEARCH: "orthogonal loop detector" - checks if a loop is rectangle-like before normalization
// CRITICAL: 1) Require 4 corners. 2) Each segment must be near axis-aligned. 3) Do not force non-rect loops.
export function isNearlyAxisAlignedLoop(points: PointN[], eps = 0.0015): boolean {
	if (points.length !== 4) return false;
	for (let i = 0; i < points.length; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		if (!isAxisAlignedSegment(a, b, eps)) return false;
	}
	return true;
}

// 🔍 SEARCH: "rectangle corner normalization" - rebuilds canonical rectangle corners from bounds
// CRITICAL: 1) Use min/max bounds only for near-orthogonal 4-point loops. 2) Preserve CW/CCW winding.
export function normalizeOrthogonalRectangleLoop(points: PointN[]): PointN[] {
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const minX = Math.min(...xs);
	const maxX = Math.max(...xs);
	const minY = Math.min(...ys);
	const maxY = Math.max(...ys);
	const cw = signedArea(points) < 0;
	const ccwRect: PointN[] = [
		{ x: minX, y: minY },
		{ x: maxX, y: minY },
		{ x: maxX, y: maxY },
		{ x: minX, y: maxY }
	];
	return cw ? [...ccwRect].reverse() : ccwRect;
}
