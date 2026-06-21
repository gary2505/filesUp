/**
 * FILE: src/lib/P3/Preview/drawing/tool-eraser.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: V1 eraser hit-tests overlay items and removes intersected items.
 * TRIGGER: Pointer down/move while eraser tool active.
 * EVENT FLOW: eraser point → hit-test items → filter removed items.
 * FUNCTIONS: eraseAtPoint
 * CRITICAL:
 * - Erases overlay annotations only; never touches source image pixels.
 * - Uses simple geometric thresholds for predictable V1 behavior.
 */

import type { DrawingItem, MeasureItem, PointN, RectItem, StrokeItem, PolygonItem } from '../drawing-model';
import { buildMeasureLayoutPx, isDimensionMeasureItem } from './tool-measure';

export type EraserMode = 'smart' | 'object' | 'background' | 'magic' | 'segment' | 'point';
export type EraserResolvedTarget = 'object' | 'pixels';
export type SegmentAffectedTarget = 'path' | 'stroke' | 'polygon-edge';

export interface EraseAtPointOptions {
	mode?: EraserMode;
	forceTarget?: EraserResolvedTarget | null;
	hardness?: number;
	strength?: number;
	tolerance?: number;
	displayShortSide?: number;
	imageShortSide?: number;
	imageWidth?: number;
	imageHeight?: number;
	segmentAffectedTarget?: SegmentAffectedTarget;
	segmentAutoCloseShape?: boolean;
	segmentKeepFillAfterCut?: boolean;
	segmentSnapToNode?: boolean;
}

const OBJECT_ERASE_TYPES = new Set<DrawingItem['type']>([
	'group',
	'line',
	'arrow',
	'rect',
	'ellipse',
	'text',
	'polygon',
	'arc',
	'pie',
	'ruler',
	'measure',
	'bezier',
	'wall'
]);

const PIXEL_ERASE_TYPES = new Set<DrawingItem['type']>([
	'stroke',
	'pen',
	'blur',
	'mask',
	'heal-region',
	'clone',
	'smudge-stroke',
	'gradient'
]);

const PATH_SEGMENT_ERASE_TYPES = new Set<DrawingItem['type']>([
	'line',
	'arrow',
	'bezier',
	'wall',
	'ruler',
	'measure'
]);

const STROKE_SEGMENT_ERASE_TYPES = new Set<DrawingItem['type']>([
	'stroke',
	'pen',
	'mask',
	'smudge-stroke'
]);

const POLYGON_EDGE_SEGMENT_ERASE_TYPES = new Set<DrawingItem['type']>([
	'polygon'
]);

const POINT_ERASE_TYPES = new Set<DrawingItem['type']>([
	'stroke',
	'pen',
	'mask',
	'smudge-stroke',
	'polygon',
	'bezier'
]);

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function resolveImageShortSide(value: number | undefined): number {
	return Math.max(1, Number.isFinite(value) ? (value as number) : 1200);
}

function widthToNorm(width: number, imageShortSide: number): number {
	const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1);
	return safeWidth / Math.max(1, imageShortSide);
}

function isObjectEraseCandidate(item: DrawingItem): boolean {
	return OBJECT_ERASE_TYPES.has(item.type);
}

function isPixelEraseCandidate(item: DrawingItem): boolean {
	return PIXEL_ERASE_TYPES.has(item.type);
}

function isPathSegmentEraseCandidate(item: DrawingItem): boolean {
	return PATH_SEGMENT_ERASE_TYPES.has(item.type);
}

function isStrokeSegmentEraseCandidate(item: DrawingItem): boolean {
	return STROKE_SEGMENT_ERASE_TYPES.has(item.type);
}

function isPolygonEdgeSegmentEraseCandidate(item: DrawingItem): boolean {
	return POLYGON_EDGE_SEGMENT_ERASE_TYPES.has(item.type);
}

function isPointEraseCandidate(item: DrawingItem): boolean {
	return POINT_ERASE_TYPES.has(item.type);
}

function hasHitByFilter(items: DrawingItem[], point: PointN, radius: number, matcher: (item: DrawingItem) => boolean, imageWidth: number, imageHeight: number): boolean {
	for (const item of items) {
		if (!matcher(item)) continue;
		if (isPointOnItem(item, point, radius, imageWidth, imageHeight)) return true;
	}
	return false;
}

function resolveSmartTarget(items: DrawingItem[], point: PointN, radius: number, imageWidth: number, imageHeight: number): EraserResolvedTarget {
	return hasHitByFilter(items, point, radius, isObjectEraseCandidate, imageWidth, imageHeight) ? 'object' : 'pixels';
}

function resolveModeTarget(mode: EraserMode, items: DrawingItem[], point: PointN, radius: number, imageWidth: number, imageHeight: number): EraserResolvedTarget {
	if (mode === 'object' || mode === 'segment' || mode === 'point') return 'object';
	if (mode === 'background' || mode === 'magic') return 'pixels';
	return resolveSmartTarget(items, point, radius, imageWidth, imageHeight);
}

function selectMatcherForMode(mode: EraserMode, target: EraserResolvedTarget, options: EraseAtPointOptions): (item: DrawingItem) => boolean {
	if (mode === 'segment') {
		const affectedTarget = options.segmentAffectedTarget ?? 'path';
		if (affectedTarget === 'stroke') return isStrokeSegmentEraseCandidate;
		if (affectedTarget === 'polygon-edge') return isPolygonEdgeSegmentEraseCandidate;
		return isPathSegmentEraseCandidate;
	}
	if (mode === 'point') return isPointEraseCandidate;
	if (target === 'object') return isObjectEraseCandidate;
	return isPixelEraseCandidate;
}

function rectCorners(item: RectItem): [PointN, PointN, PointN, PointN] {
	const minX = item.x;
	const minY = item.y;
	const maxX = item.x + item.w;
	const maxY = item.y + item.h;
	return [
		{ x: minX, y: minY },
		{ x: maxX, y: minY },
		{ x: maxX, y: maxY },
		{ x: minX, y: maxY }
	];
}

function nearestRectEdge(item: RectItem, point: PointN): { edgeIndex: number; dist: number } {
	const corners = rectCorners(item);
	let bestEdge = 0;
	let bestDist = Number.POSITIVE_INFINITY;
	for (let i = 0; i < 4; i++) {
		const a = corners[i];
		const b = corners[(i + 1) % 4];
		const dist = distToSegment(point.x, point.y, a.x, a.y, b.x, b.y);
		if (dist < bestDist) {
			bestDist = dist;
			bestEdge = i;
		}
	}
	return { edgeIndex: bestEdge, dist: bestDist };
}

function buildRectCutAsOpenStroke(item: RectItem, edgeIndex: number): StrokeItem {
	const corners = rectCorners(item);
	const points: PointN[] = [
		corners[(edgeIndex + 1) % 4],
		corners[(edgeIndex + 2) % 4],
		corners[(edgeIndex + 3) % 4],
		corners[edgeIndex]
	];
	return {
		id: item.id,
		type: 'stroke',
		color: item.color,
		width: item.width,
		opacity: item.opacity,
		createdAt: item.createdAt,
		points
	};
}

function buildRectCutAsClosedPolygon(item: RectItem, edgeIndex: number, keepFill: boolean): PolygonItem {
	const corners = rectCorners(item);
	const points: PointN[] = [
		corners[(edgeIndex + 1) % 4],
		corners[(edgeIndex + 2) % 4],
		corners[(edgeIndex + 3) % 4]
	];
	const cx = (points[0].x + points[1].x + points[2].x) / 3;
	const cy = (points[0].y + points[1].y + points[2].y) / 3;
	const r = Math.max(
		Math.hypot(points[0].x - cx, points[0].y - cy),
		Math.hypot(points[1].x - cx, points[1].y - cy),
		Math.hypot(points[2].x - cx, points[2].y - cy)
	);
	return {
		id: item.id,
		type: 'polygon',
		color: item.color,
		width: item.width,
		opacity: item.opacity,
		createdAt: item.createdAt,
		cx,
		cy,
		r,
		sides: 3,
		rotation: 0,
		points,
		cornerRadius: 0,
		filled: keepFill ? item.filled : false,
		fillColor: keepFill ? item.fillColor : undefined
	};
}

function tryEraseRectPathSegment(
	items: DrawingItem[],
	point: PointN,
	radius: number,
	imageShortSide: number,
	options: EraseAtPointOptions
): { nextItems: DrawingItem[]; changed: boolean } | null {
	if ((options.segmentAffectedTarget ?? 'path') !== 'path') return null;

	let best: { itemIndex: number; edgeIndex: number; dist: number; item: RectItem } | null = null;
	for (let i = 0; i < items.length; i++) {
		const item = items[i];
		if (item.type !== 'rect') continue;
		const edgeHit = nearestRectEdge(item, point);
		const hitThreshold = radius + widthToNorm(item.width, imageShortSide);
		if (edgeHit.dist > hitThreshold) continue;
		if (!best || edgeHit.dist < best.dist) {
			best = { itemIndex: i, edgeIndex: edgeHit.edgeIndex, dist: edgeHit.dist, item };
		}
	}

	if (!best) return null;

	const nextItems = [...items];
	const autoClose = options.segmentAutoCloseShape !== false;
	if (autoClose) {
		nextItems[best.itemIndex] = buildRectCutAsClosedPolygon(
			best.item,
			best.edgeIndex,
			options.segmentKeepFillAfterCut !== false
		);
	} else {
		nextItems[best.itemIndex] = buildRectCutAsOpenStroke(best.item, best.edgeIndex);
	}

	return { nextItems, changed: true };
}

// 🔍 SEARCH: "eraser hit radius" | "hit test order" - shared radius math for erase mutation + hover preview UI
// CRITICAL for next agent:
// 1) Object/Segment/Point hit radius must normalize from displayShortSide (zoom-aware), not source image size.
// 2) Point hard clamp: 6..24 px; Segment/Object hard clamp: 6..28 px.
// 3) Background/Magic/Smart hit radius must normalize from imageShortSide (document-space width semantics).
// 4) UI preview halos must keep parity by calling this function with the same displayShortSide/imageShortSide pair.
// 5) do-not-break rule: Object/Segment/Point remain screen-hit-size driven even when stored width is document-space.
export function resolveEraseRadius(width: number, options: EraseAtPointOptions): number {
	const mode = options.mode ?? 'smart';
	const safeDisplayShortSide = Math.max(1, Number.isFinite(options.displayShortSide) ? (options.displayShortSide as number) : 1200);
	const safeImageShortSide = resolveImageShortSide(options.imageShortSide);
	if (mode === 'point') {
		const hitSizePx = clamp(Number.isFinite(width) ? width : 6, 6, 24);
		return hitSizePx / safeDisplayShortSide;
	}
	if (mode === 'segment' || mode === 'object') {
		const hitSizePx = clamp(Number.isFinite(width) ? width : 6, 6, 28);
		return hitSizePx / safeDisplayShortSide;
	}
	const hardness = clamp(Number.isFinite(options.hardness) ? (options.hardness as number) : 1, 0.05, 1);
	const strength = clamp(Number.isFinite(options.strength) ? (options.strength as number) : 1, 0.05, 1);
	const tolerance = clamp(Number.isFinite(options.tolerance) ? (options.tolerance as number) : 64, 0, 255);
	const baseRadius = Math.max(0.006, widthToNorm(width, safeImageShortSide));
	const hardnessScale = 0.75 + (1 - hardness) * 0.6;
	const strengthScale = 0.7 + strength * 0.5;
	const toleranceScale = 1 + (tolerance / 255) * 0.35;
	return baseRadius * hardnessScale * strengthScale * toleranceScale;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
	const dx = x2 - x1;
	const dy = y2 - y1;
	if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
	const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
	const cx = x1 + t * dx;
	const cy = y1 + t * dy;
	return Math.hypot(px - cx, py - cy);
}

/**
 * What: Reusable geometric hit-test for a normalized point against a drawing item.
 * Why: Eraser and picker should use identical hit semantics for predictable UX.
 * Input: drawing item, normalized point, normalized radius tolerance.
 * Output: true when point intersects item geometry.
 * Side effects: none.
 */
// 🔍 SEARCH: "drawing item hit test" - shared item hit test used by eraser + color picker
// Intent: Keep interaction consistency by centralizing overlay geometry hit logic.
export function isPointOnItem(item: DrawingItem, p: PointN, radius: number, imageWidth = 1200, imageHeight = imageWidth): boolean {
	const safeImageWidth = Math.max(1, Number.isFinite(imageWidth) ? imageWidth : 1200);
	const safeImageHeight = Math.max(1, Number.isFinite(imageHeight) ? imageHeight : safeImageWidth);
	const safeImageShortSide = Math.max(1, Math.min(safeImageWidth, safeImageHeight));
	const strokeNorm = (strokeWidth: number, divisor = 1): number => widthToNorm(strokeWidth, safeImageShortSide * Math.max(1, divisor));
	if (item.type === 'group') {
		return item.children.some((c) => isPointOnItem(c, p, radius, safeImageWidth, safeImageHeight));
	}
	if (item.type === 'stroke' || item.type === 'pen') {
		if (item.points.length === 1) {
			const one = item.points[0];
			return Math.hypot(p.x - one.x, p.y - one.y) <= radius + strokeNorm(item.width);
		}
		for (let i = 1; i < item.points.length; i++) {
			const a = item.points[i - 1];
			const b = item.points[i];
			if (distToSegment(p.x, p.y, a.x, a.y, b.x, b.y) <= radius + strokeNorm(item.width)) return true;
		}
		return false;
	}
	if (item.type === 'measure' && isDimensionMeasureItem(item)) {
		const layout = buildMeasureLayoutPx(item as MeasureItem, safeImageWidth, safeImageHeight, Math.max(1, item.width));
		const pointPxX = p.x * safeImageWidth;
		const pointPxY = p.y * safeImageHeight;
		const tolerancePx = (radius + strokeNorm(item.width)) * safeImageShortSide;
		const segments = [
			[layout.anchorStartPx, layout.dimensionStartPx],
			[layout.anchorEndPx, layout.dimensionEndPx],
			[layout.dimensionStartPx, layout.dimensionEndPx]
		] as const;
		return segments.some(([a, b]) => distToSegment(pointPxX, pointPxY, a.x, a.y, b.x, b.y) <= tolerancePx);
	}
	if (item.type === 'line') {
		const points = Array.isArray(item.points) && item.points.length >= 2
			? item.points
			: [{ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }];
		for (let i = 1; i < points.length; i++) {
			const a = points[i - 1];
			const b = points[i];
			if (distToSegment(p.x, p.y, a.x, a.y, b.x, b.y) <= radius + strokeNorm(item.width)) return true;
		}
		return false;
	}
	if (item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure') {
		return distToSegment(p.x, p.y, item.x1, item.y1, item.x2, item.y2) <= radius + strokeNorm(item.width);
	}
	if (item.type === 'wall') {
		const half = Math.max(0.0005, item.thickness * 0.5);
		const tol = radius + half + strokeNorm(item.width, 1.5);
		return distToSegment(p.x, p.y, item.x1, item.y1, item.x2, item.y2) <= tol;
	}
	if (item.type === 'bezier') {
		// Sample 12 points along the cubic bezier and check distance
		for (let i = 0; i <= 11; i++) {
			const t = i / 11;
			const mt = 1 - t;
			const sx = mt*mt*mt*item.x1 + 3*mt*mt*t*item.cp1x + 3*mt*t*t*item.cp2x + t*t*t*item.x2;
			const sy = mt*mt*mt*item.y1 + 3*mt*mt*t*item.cp1y + 3*mt*t*t*item.cp2y + t*t*t*item.y2;
			if (Math.hypot(sx - p.x, sy - p.y) <= radius + strokeNorm(item.width)) return true;
		}
		return false;
	}
	if (item.type === 'rect' || item.type === 'blur') {
		const minX = item.type === 'rect' ? item.x : (item as import('../drawing-model').BlurItem).x;
		const minY = item.type === 'rect' ? item.y : (item as import('../drawing-model').BlurItem).y;
		const maxX = minX + (item.type === 'rect' ? item.w : (item as import('../drawing-model').BlurItem).w);
		const maxY = minY + (item.type === 'rect' ? item.h : (item as import('../drawing-model').BlurItem).h);
		const inside = p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
		if (inside) return true;
		const edge = Math.max(radius, strokeNorm(item.width));
		return (
			distToSegment(p.x, p.y, minX, minY, maxX, minY) <= edge ||
			distToSegment(p.x, p.y, maxX, minY, maxX, maxY) <= edge ||
			distToSegment(p.x, p.y, minX, maxY, maxX, maxY) <= edge ||
			distToSegment(p.x, p.y, minX, minY, minX, maxY) <= edge
		);
	}
	if (item.type === 'ellipse') {
		if (item.rx <= 0 || item.ry <= 0) return false;
		const nx = (p.x - item.cx) / item.rx;
		const ny = (p.y - item.cy) / item.ry;
		const v = nx * nx + ny * ny;
		if (item.filled) return v <= 1.05;
		const edge = Math.max(radius, strokeNorm(item.width));
		const innerRx = Math.max(0.0001, item.rx - edge);
		const innerRy = Math.max(0.0001, item.ry - edge);
		const inx = (p.x - item.cx) / innerRx;
		const iny = (p.y - item.cy) / innerRy;
		const iv = inx * inx + iny * iny;
		return v <= 1.2 && iv >= 0.8;
	}
	if (item.type === 'text') {
		const boxW = Math.max(0.012, (item.text?.length ?? 1) * item.fontSize * 0.00055);
		const boxH = Math.max(0.012, item.fontSize * 0.0012);
		return p.x >= item.x - radius && p.x <= item.x + boxW + radius && p.y >= item.y - radius && p.y <= item.y + boxH + radius;
	}
	if (item.type === 'polygon') {
		if (Array.isArray(item.points) && item.points.length >= 2) {
			// 🔍 SEARCH: "polygon hit test" | "filled polygon click" - filled polygon must pass interior ray-cast, not just edge distance
			// CRITICAL for next agent:
			// 1) Without the filled check, clicking inside the face area misses the hit → select/double-click/triple-click all fail.
			// 2) Ray-cast for filled; edge check for unfilled (stroke-only).
			// 3) do-not-break rule: keep edge check after filled check for border precision.
			if (item.filled) {
				const pts = item.points;
				let inside = false;
				for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
					const xi = pts[i].x, yi = pts[i].y;
					const xj = pts[j].x, yj = pts[j].y;
					if (((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi)) {
						inside = !inside;
					}
				}
				if (inside) return true;
			}
			const edge = radius + strokeNorm(item.width);
			for (let i = 0; i < item.points.length; i++) {
				const a = item.points[i];
				const b = item.points[(i + 1) % item.points.length];
				if (distToSegment(p.x, p.y, a.x, a.y, b.x, b.y) <= edge) return true;
			}
		}
		return Math.hypot(p.x - item.cx, p.y - item.cy) <= item.r + radius;
	}
	if (item.type === 'arc') {
		if (item.rx <= 0 || item.ry <= 0) return false;
		const nx = (p.x - item.cx) / item.rx;
		const ny = (p.y - item.cy) / item.ry;
		const v = nx * nx + ny * ny;
		const edge = Math.max(radius, strokeNorm(item.width));
		const innerRx = Math.max(0.0001, item.rx - edge);
		const innerRy = Math.max(0.0001, item.ry - edge);
		const inx = (p.x - item.cx) / innerRx;
		const iny = (p.y - item.cy) / innerRy;
		const iv = inx * inx + iny * iny;
		return v <= 1.2 && iv >= 0.8;
	}
	if (item.type === 'pie') {
		if (item.rx <= 0 || item.ry <= 0) return false;
		const nx = (p.x - item.cx) / item.rx;
		const ny = (p.y - item.cy) / item.ry;
		return nx * nx + ny * ny <= 1.2;
	}
	if (item.type === 'heal-region') {
		const inside = p.x >= item.x && p.x <= item.x + item.w && p.y >= item.y && p.y <= item.y + item.h;
		if (inside) return true;
		const edge = Math.max(radius, strokeNorm(item.width));
		const minX = item.x;
		const minY = item.y;
		const maxX = item.x + item.w;
		const maxY = item.y + item.h;
		return (
			distToSegment(p.x, p.y, minX, minY, maxX, minY) <= edge ||
			distToSegment(p.x, p.y, maxX, minY, maxX, maxY) <= edge ||
			distToSegment(p.x, p.y, minX, maxY, maxX, maxY) <= edge ||
			distToSegment(p.x, p.y, minX, minY, minX, maxY) <= edge
		);
	}
	if (item.type === 'clone') {
		return Math.hypot(p.x - item.srcX, p.y - item.srcY) <= item.radius + radius || Math.hypot(p.x - item.dstX, p.y - item.dstY) <= item.radius + radius;
	}
	if (item.type === 'mask' || item.type === 'smudge-stroke') {
		if (item.points.length === 1) {
			return Math.hypot(p.x - item.points[0].x, p.y - item.points[0].y) <= radius + strokeNorm(item.width);
		}
		for (let i = 1; i < item.points.length; i++) {
			const a = item.points[i - 1];
			const b = item.points[i];
			if (distToSegment(p.x, p.y, a.x, a.y, b.x, b.y) <= radius + strokeNorm(item.width)) return true;
		}
		return false;
	}
	return false;
}

// 🔍 SEARCH: "smart eraser routing" | "hit test order" - resolve object-vs-pixels target before applying erase filter
// Intent: Keep one default Smart Eraser path while preserving forced target overrides (Shift/Alt) and advanced modes.
// CRITICAL for next agent:
// 1) Smart mode must prioritize object erase when an object hit exists at pointer.
// 2) Forced target must override mode routing without mutating persisted mode.
// 3) Do-not-break rule: object erase and pixels erase candidate sets must stay separated.
export function eraseAtPointWithMode(
	items: DrawingItem[],
	point: PointN,
	width: number,
	options: EraseAtPointOptions = {}
): { nextItems: DrawingItem[]; changed: boolean; resolvedTarget: EraserResolvedTarget } {
	const mode = options.mode ?? 'smart';
	const imageShortSide = resolveImageShortSide(options.imageShortSide);
	const imageWidth = Math.max(1, Number.isFinite(options.imageWidth) ? (options.imageWidth as number) : imageShortSide);
	const imageHeight = Math.max(1, Number.isFinite(options.imageHeight) ? (options.imageHeight as number) : imageWidth);
	const radius = resolveEraseRadius(width, { ...options, imageShortSide });
	const resolvedTarget = options.forceTarget ?? resolveModeTarget(mode, items, point, radius, imageWidth, imageHeight);

	if (mode === 'segment' && resolvedTarget === 'object') {
		const rectCutResult = tryEraseRectPathSegment(items, point, radius, imageShortSide, options);
		if (rectCutResult?.changed) {
			return {
				nextItems: rectCutResult.nextItems,
				changed: true,
				resolvedTarget
			};
		}
	}

	const matcher = selectMatcherForMode(mode, resolvedTarget, options);
	const nextItems = items.filter((item) => {
		if (!matcher(item)) return true;
		return !isPointOnItem(item, point, radius, imageWidth, imageHeight);
	});
	return {
		nextItems,
		changed: nextItems.length !== items.length,
		resolvedTarget
	};
}

export function eraseAtPoint(items: DrawingItem[], point: PointN, width: number): { nextItems: DrawingItem[]; changed: boolean } {
	const { nextItems, changed } = eraseAtPointWithMode(items, point, width, { mode: 'object' });
	return { nextItems, changed };
}
