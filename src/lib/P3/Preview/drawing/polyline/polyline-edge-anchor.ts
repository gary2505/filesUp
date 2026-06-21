/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-edge-anchor.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Geometry helpers for inserting anchors on line/polyline edges.
 * TRIGGER: Right-click edge anchor insertion workflow.
 * EVENT FLOW: pointer point -> nearest segment projection -> anchor insertion/split result.
 * FUNCTIONS: projectPointToSegment, findNearestSegmentPoint, insertAnchorIntoPathPoints
 * CRITICAL:
 * - Anchor insertion edits canonical geometry only.
 * - Never insert duplicate anchors near existing vertices.
 * - Works in normalized coordinate space.
 */

import { clamp01, type PointN } from '../drawing-model';

export interface SegmentProjection {
	point: PointN;
	dist: number;
	t: number;
}

export interface NearestSegmentHit {
	segmentIndex: number;
	point: PointN;
	dist: number;
	t: number;
}

export function projectPointToSegment(point: PointN, a: PointN, b: PointN): SegmentProjection {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) {
		return {
			point: { x: clamp01(a.x), y: clamp01(a.y) },
			dist: Math.hypot(point.x - a.x, point.y - a.y),
			t: 0
		};
	}
	const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
	const px = a.x + t * dx;
	const py = a.y + t * dy;
	return {
		point: { x: clamp01(px), y: clamp01(py) },
		dist: Math.hypot(point.x - px, point.y - py),
		t
	};
}

// 🔍 SEARCH: "nearest segment projection" - locate closest segment projection for anchor insertion
// CRITICAL: 1) Supports open/closed paths. 2) Returns null for insufficient points.
export function findNearestSegmentPoint(points: PointN[], point: PointN, closed: boolean): NearestSegmentHit | null {
	if (points.length < 2) return null;
	let best: NearestSegmentHit | null = null;
	const segmentCount = closed ? points.length : points.length - 1;
	for (let i = 0; i < segmentCount; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		const projected = projectPointToSegment(point, a, b);
		if (!best || projected.dist < best.dist) {
			best = {
				segmentIndex: i,
				point: projected.point,
				dist: projected.dist,
				t: projected.t
			};
		}
	}
	return best;
}

function isNear(a: PointN, b: PointN, eps: number): boolean {
	return Math.hypot(a.x - b.x, a.y - b.y) <= eps;
}

// 🔍 SEARCH: "path anchor insert" - inserts one anchor into an open/closed points path
// CRITICAL: 1) Reject insertion near segment endpoints. 2) Keep point order stable. 3) Return null when no real change.
export function insertAnchorIntoPathPoints(points: PointN[], hit: NearestSegmentHit, eps = 0.0008): PointN[] | null {
	if (points.length < 2) return null;
	const a = points[hit.segmentIndex];
	const b = points[(hit.segmentIndex + 1) % points.length];
	if (isNear(hit.point, a, eps) || isNear(hit.point, b, eps)) return null;
	const out = [...points];
	out.splice(hit.segmentIndex + 1, 0, { x: clamp01(hit.point.x), y: clamp01(hit.point.y) });
	return out;
}
