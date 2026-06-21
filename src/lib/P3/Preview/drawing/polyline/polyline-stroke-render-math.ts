/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-stroke-render-math.ts
 * USED BY: drawing-controller.svelte.ts (polyline chain live draft)
 * PURPOSE: Keep rendering-only stroke math separate from canonical polyline topology.
 * TRIGGER: Used by line-chain draft updates when anchoring visual start point.
 * EVENT FLOW: chain center start + raw draft endpoint -> render draft endpoint (topology unchanged).
 * FUNCTIONS: buildCanonicalChainDraftLine
 * CRITICAL:
 * - Canonical geometry is width-independent.
 * - This file may evolve for future outline/expand-stroke workflows.
 * - Current behavior intentionally keeps start point fixed to canonical chain anchor.
 */

import { clamp01, type PointN } from '../drawing-model';

export interface CanonicalChainDraftLine {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

export interface LineSegmentLike {
	id: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

export interface NodeAwareOffsetOptions {
	connectionToleranceNorm?: number;
	miterLimitRatio?: number;
}

interface PixelPoint {
	x: number;
	y: number;
}

interface OffsetSegmentPx {
	start: PixelPoint;
	end: PixelPoint;
}

// 🔍 SEARCH: "canonical chain draft anchor" - pins draft start to chain center start without width offsets
// CRITICAL: 1) Preserve endpoint untouched. 2) Clamp to normalized bounds. 3) Do not inject stroke-width topology shifts.
export function buildCanonicalChainDraftLine(start: PointN, end: PointN): CanonicalChainDraftLine {
	return {
		x1: clamp01(start.x),
		y1: clamp01(start.y),
		x2: clamp01(end.x),
		y2: clamp01(end.y)
	};
}

function toPixelPoint(point: PointN, w: number, h: number): PixelPoint {
	return {
		x: point.x * w,
		y: point.y * h
	};
}

function toNormPoint(point: PixelPoint, w: number, h: number): PointN {
	return {
		x: clamp01(point.x / w),
		y: clamp01(point.y / h)
	};
}

function distanceNorm(a: PointN, b: PointN): number {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

function buildOffsetSegmentPx(segment: LineSegmentLike, signedDistancePx: number, w: number, h: number): OffsetSegmentPx | null {
	const p1 = toPixelPoint({ x: segment.x1, y: segment.y1 }, w, h);
	const p2 = toPixelPoint({ x: segment.x2, y: segment.y2 }, w, h);
	const vx = p2.x - p1.x;
	const vy = p2.y - p1.y;
	const len = Math.hypot(vx, vy);
	if (len < 0.0001) return null;
	const nx = -vy / len;
	const ny = vx / len;
	const dx = nx * signedDistancePx;
	const dy = ny * signedDistancePx;
	return {
		start: { x: p1.x + dx, y: p1.y + dy },
		end: { x: p2.x + dx, y: p2.y + dy }
	};
}

function intersectInfiniteLines(a1: PixelPoint, a2: PixelPoint, b1: PixelPoint, b2: PixelPoint): PixelPoint | null {
	const r = { x: a2.x - a1.x, y: a2.y - a1.y };
	const s = { x: b2.x - b1.x, y: b2.y - b1.y };
	const denom = (r.x * s.y) - (r.y * s.x);
	if (Math.abs(denom) < 0.0001) return null;
	const qp = { x: b1.x - a1.x, y: b1.y - a1.y };
	const t = ((qp.x * s.y) - (qp.y * s.x)) / denom;
	return {
		x: a1.x + (r.x * t),
		y: a1.y + (r.y * t)
	};
}

function findNeighborAtNode(
	source: LineSegmentLike,
	allSegments: LineSegmentLike[],
	node: PointN,
	toleranceNorm: number
): LineSegmentLike | null {
	let best: { item: LineSegmentLike; dist: number } | null = null;
	for (const candidate of allSegments) {
		if (candidate.id === source.id) continue;
		const start = { x: candidate.x1, y: candidate.y1 };
		const end = { x: candidate.x2, y: candidate.y2 };
		const dStart = distanceNorm(start, node);
		const dEnd = distanceNorm(end, node);
		const dist = Math.min(dStart, dEnd);
		if (dist > toleranceNorm) continue;
		if (!best || dist < best.dist) best = { item: candidate, dist };
	}
	return best?.item ?? null;
}

function resolveNodeAwareEndpointPx(
	sourceOffset: OffsetSegmentPx,
	translatedNodePx: PixelPoint,
	nodeNorm: PointN,
	source: LineSegmentLike,
	allSegments: LineSegmentLike[],
	signedDistancePx: number,
	w: number,
	h: number,
	options: NodeAwareOffsetOptions
): PixelPoint {
	const toleranceNorm = Math.max(0.0008, options.connectionToleranceNorm ?? 0.0012);
	const neighbor = findNeighborAtNode(source, allSegments, nodeNorm, toleranceNorm);
	if (!neighbor) return translatedNodePx;

	const neighborOffset = buildOffsetSegmentPx(neighbor, signedDistancePx, w, h);
	if (!neighborOffset) return translatedNodePx;

	const intersection = intersectInfiniteLines(
		sourceOffset.start,
		sourceOffset.end,
		neighborOffset.start,
		neighborOffset.end
	);
	if (!intersection) return translatedNodePx;

	const miterLimitRatio = Math.max(1, options.miterLimitRatio ?? 8);
	const maxMiterPx = Math.max(2, Math.abs(signedDistancePx) * miterLimitRatio);
	const miterLen = Math.hypot(intersection.x - translatedNodePx.x, intersection.y - translatedNodePx.y);
	if (!Number.isFinite(miterLen) || miterLen > maxMiterPx) return translatedNodePx;

	return intersection;
}

export function buildNodeAwareOffsetLineDraft(
	source: LineSegmentLike,
	allSegments: LineSegmentLike[],
	signedDistancePx: number,
	pixelSize: { w: number; h: number },
	options: NodeAwareOffsetOptions = {}
): CanonicalChainDraftLine | null {
	const w = Math.max(1, pixelSize.w);
	const h = Math.max(1, pixelSize.h);
	const sourceOffset = buildOffsetSegmentPx(source, signedDistancePx, w, h);
	if (!sourceOffset) return null;

	const startNodeNorm = { x: source.x1, y: source.y1 };
	const endNodeNorm = { x: source.x2, y: source.y2 };

	const startPx = resolveNodeAwareEndpointPx(
		sourceOffset,
		sourceOffset.start,
		startNodeNorm,
		source,
		allSegments,
		signedDistancePx,
		w,
		h,
		options
	);
	const endPx = resolveNodeAwareEndpointPx(
		sourceOffset,
		sourceOffset.end,
		endNodeNorm,
		source,
		allSegments,
		signedDistancePx,
		w,
		h,
		options
	);

	const startNorm = toNormPoint(startPx, w, h);
	const endNorm = toNormPoint(endPx, w, h);
	return {
		x1: startNorm.x,
		y1: startNorm.y,
		x2: endNorm.x,
		y2: endNorm.y
	};
}
