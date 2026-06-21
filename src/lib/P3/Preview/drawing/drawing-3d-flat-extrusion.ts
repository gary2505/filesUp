/**
 * FILE: src/lib/P3/Preview/drawing/drawing-3d-flat-extrusion.ts
 * USED BY: src/lib/P3/Preview/drawing/drawing-canvas.svelte
 * PURPOSE: Shared 3D extrusion geometry + depth drag helpers for flat drawing shapes.
 * TRIGGER: Called by canvas render/pointer handlers in 3D mode.
 */

import type { DrawingItem, EllipseItem, PieItem, PointN, PolygonItem, RectItem } from './drawing-model';
import { getItemBounds } from './drawing-selection';

export interface ScreenPoint {
	x: number;
	y: number;
}

export interface ExtrudedShapeGeometry {
	frontPoints: ScreenPoint[];
	backPoints: ScreenPoint[];
	sideFaces: ScreenPoint[][];
	frontCenter: ScreenPoint;
	backCenter: ScreenPoint;
	depthVector: ScreenPoint;
}

export interface FlatExtrusionProjectionInput {
	orbitYawDeg: number;
	orbitPitchDeg: number;
	projection: 'perspective' | 'isometric';
	imageShortSide: number;
	docToScreenScale: number;
}

export interface FlatExtrusionBuildContext {
	toPxX: (xNorm: number) => number;
	toPxY: (yNorm: number) => number;
	imageAspect: number;
	projection: FlatExtrusionProjectionInput;
}

export interface FlatDepthDragHandle extends ExtrudedShapeGeometry {
	unitX: number;
	unitY: number;
	unitLengthPx: number;
	depthLabelPx: number;
}

export type ExtrudedFlatShapeItem = RectItem | EllipseItem | PolygonItem | PieItem;

export function isExtrudedFlatShapeItem(item: DrawingItem | null | undefined): item is ExtrudedFlatShapeItem {
	return !!item && (item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon' || item.type === 'pie');
}

function rotateNormPoint(point: PointN, center: PointN, deg: number): PointN {
	if (!Number.isFinite(deg) || Math.abs(deg) < 0.001) return point;
	const rad = (deg * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	const dx = point.x - center.x;
	const dy = point.y - center.y;
	return {
		x: center.x + dx * cos - dy * sin,
		y: center.y + dx * sin + dy * cos
	};
}

function rectOutlineNormPoints(item: RectItem): PointN[] {
	const points: PointN[] = [
		{ x: item.x, y: item.y },
		{ x: item.x + item.w, y: item.y },
		{ x: item.x + item.w, y: item.y + item.h },
		{ x: item.x, y: item.y + item.h }
	];
	if (!item.rotation) return points;
	const center = { x: item.x + item.w / 2, y: item.y + item.h / 2 };
	return points.map((point) => rotateNormPoint(point, center, item.rotation ?? 0));
}

function ellipseOutlineNormPoints(item: EllipseItem, segments = 28): PointN[] {
	const points: PointN[] = [];
	for (let i = 0; i < segments; i++) {
		const angle = -Math.PI / 2 + (Math.PI * 2 * i) / segments;
		points.push({
			x: item.cx + Math.cos(angle) * item.rx,
			y: item.cy + Math.sin(angle) * item.ry
		});
	}
	return points;
}

function regularPolygonNormPoints(item: PolygonItem, imageAspect: number): PointN[] {
	const sides = Math.max(3, Math.round(Number.isFinite(item.sides) ? item.sides : 3));
	const rx = item.r / Math.max(1e-6, imageAspect);
	const ry = item.r;
	const startAngle = ((item.rotation ?? 0) * Math.PI) / 180 - Math.PI / 2;
	const points: PointN[] = [];
	for (let i = 0; i < sides; i++) {
		const angle = startAngle + (Math.PI * 2 * i) / sides;
		points.push({
			x: item.cx + Math.cos(angle) * rx,
			y: item.cy + Math.sin(angle) * ry
		});
	}
	return points;
}

function polygonOutlineNormPoints(item: PolygonItem, imageAspect: number): PointN[] {
	if (Array.isArray(item.points) && item.points.length >= 3) return item.points;
	return regularPolygonNormPoints(item, imageAspect);
}

function pieOutlineNormPoints(item: PieItem, segments = 24): PointN[] {
	const points: PointN[] = [{ x: item.cx, y: item.cy }];
	const start = (item.startAngle * Math.PI) / 180;
	const end = (item.endAngle * Math.PI) / 180;
	for (let i = 0; i <= segments; i++) {
		const t = i / segments;
		const angle = start + (end - start) * t;
		points.push({
			x: item.cx + Math.cos(angle) * item.rx,
			y: item.cy + Math.sin(angle) * item.ry
		});
	}
	return points;
}

function outlineNormPointsForExtrusion(item: ExtrudedFlatShapeItem, imageAspect: number): PointN[] {
	if (item.type === 'rect') return rectOutlineNormPoints(item);
	if (item.type === 'ellipse') return ellipseOutlineNormPoints(item);
	if (item.type === 'polygon') return polygonOutlineNormPoints(item, imageAspect);
	return pieOutlineNormPoints(item);
}

function normPointsToScreen(points: PointN[], toPxX: (x: number) => number, toPxY: (y: number) => number): ScreenPoint[] {
	return points.map((point) => ({ x: toPxX(point.x), y: toPxY(point.y) }));
}

export function screenPointsToSvg(points: ScreenPoint[]): string {
	return points.map((point) => `${point.x},${point.y}`).join(' ');
}

function centroidOfScreenPoints(points: ScreenPoint[]): ScreenPoint {
	if (points.length === 0) return { x: 0, y: 0 };
	const sum = points.reduce(
		(acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y }),
		{ x: 0, y: 0 }
	);
	return { x: sum.x / points.length, y: sum.y / points.length };
}

function flatShapeShortSideNorm(item: ExtrudedFlatShapeItem): number {
	const bounds = getItemBounds(item);
	return Math.max(0.0005, Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY));
}

function resolvedFlatDepthNorm(item: ExtrudedFlatShapeItem): number {
	const shortSide = flatShapeShortSideNorm(item);
	const fallback = shortSide * 0.5;
	const max = Math.max(shortSide * 4, fallback * 2);
	const raw = typeof item.depth === 'number' && Number.isFinite(item.depth) ? item.depth : fallback;
	return Math.max(0, Math.min(max, raw));
}

function depthProjectionVectorPx(depthNorm: number, projection: FlatExtrusionProjectionInput): ScreenPoint {
	if (!Number.isFinite(depthNorm) || depthNorm <= 0) return { x: 0, y: 0 };
	const yaw = (projection.orbitYawDeg * Math.PI) / 180;
	const pitch = (projection.orbitPitchDeg * Math.PI) / 180;
	const depthPx = depthNorm * projection.imageShortSide * projection.docToScreenScale;
	const projectionScale = projection.projection === 'perspective' ? 1 : 0.88;
	const x = depthPx * Math.sin(yaw) * 0.72 * projectionScale;
	const y = depthPx * (-(Math.cos(yaw) * 0.52) - Math.sin(pitch) * 0.62) * projectionScale;
	if (Math.abs(x) < 0.01 && Math.abs(y) < 0.01) {
		return { x: depthPx * 0.18, y: -depthPx * 0.82 };
	}
	return { x, y };
}

// 🔍 SEARCH: "flat extrusion context contract" | "3d depth geometry build"
// CRITICAL for next agent:
// 1) Geometry is built from normalized item coords and converted through ctx.toPxX/toPxY only.
// 2) Depth vector must use imageShortSide*docToScreenScale to stay zoom-consistent.
// 3) do-not-break rule: keep controller depth metadata in normalized units, never store px depth here.
export function buildExtrudedShapeGeometry(
	item: DrawingItem | null | undefined,
	ctx: FlatExtrusionBuildContext
): ExtrudedShapeGeometry | null {
	if (!isExtrudedFlatShapeItem(item)) return null;
	const frontPoints = normPointsToScreen(
		outlineNormPointsForExtrusion(item, Math.max(1e-6, ctx.imageAspect)),
		ctx.toPxX,
		ctx.toPxY
	);
	if (frontPoints.length < 3) return null;
	const depthVector = depthProjectionVectorPx(resolvedFlatDepthNorm(item), ctx.projection);
	if (Math.hypot(depthVector.x, depthVector.y) < 0.5) return null;
	const backPoints = frontPoints.map((point) => ({
		x: point.x + depthVector.x,
		y: point.y + depthVector.y
	}));
	const sideFaces = frontPoints.map((point, index) => {
		const next = frontPoints[(index + 1) % frontPoints.length];
		const nextBack = backPoints[(index + 1) % backPoints.length];
		const back = backPoints[index];
		return [point, next, nextBack, back];
	});
	const frontCenter = centroidOfScreenPoints(frontPoints);
	const backCenter = { x: frontCenter.x + depthVector.x, y: frontCenter.y + depthVector.y };
	return {
		frontPoints,
		backPoints,
		sideFaces,
		frontCenter,
		backCenter,
		depthVector
	};
}

// 🔍 SEARCH: "flat depth drag handle build" | "3d pull push handle"
// CRITICAL for next agent:
// 1) Handle direction uses unit projection of depth=1 in current camera.
// 2) depthLabelPx is display-only text; persisted value remains normalized depth.
// 3) do-not-break rule: keep this output shape compatible with canvas pointer drag math.
export function buildFlatDepthDragHandle(
	item: DrawingItem | null | undefined,
	ctx: FlatExtrusionBuildContext,
	selectedDepthNorm: number
): FlatDepthDragHandle | null {
	const geometry = buildExtrudedShapeGeometry(item, ctx);
	if (!geometry) return null;
	const unit = depthProjectionVectorPx(1, ctx.projection);
	const unitLengthPx = Math.max(1, Math.hypot(unit.x, unit.y));
	return {
		...geometry,
		unitX: unit.x / unitLengthPx,
		unitY: unit.y / unitLengthPx,
		unitLengthPx,
		depthLabelPx: Math.max(1, Math.round(selectedDepthNorm * ctx.projection.imageShortSide))
	};
}

function parseColorToRgb(color: string | null | undefined): { r: number; g: number; b: number } | null {
	if (!color) return null;
	const c = color.trim().toLowerCase();
	if (c.startsWith('#')) {
		let hex = c.slice(1);
		if (hex.length === 3 || hex.length === 4) hex = hex.slice(0, 3).split('').map((ch) => ch + ch).join('');
		else if (hex.length === 8) hex = hex.slice(0, 6);
		if (hex.length !== 6) return null;
		const r = Number.parseInt(hex.slice(0, 2), 16);
		const g = Number.parseInt(hex.slice(2, 4), 16);
		const b = Number.parseInt(hex.slice(4, 6), 16);
		if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
		return { r, g, b };
	}
	const m = c.match(/rgba?\(([^)]+)\)/);
	if (!m) return null;
	const parts = m[1].split(',').map((v) => Number.parseFloat(v.trim()));
	const [r, g, b] = parts;
	if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
	return { r, g, b };
}

export function extrusionBaseColorForItem(item: DrawingItem | null | undefined): string {
	if (!isExtrudedFlatShapeItem(item)) return '#3b82f6';
	const preferred = item.filled ? (item.fillColor || item.color) : item.color;
	return parseColorToRgb(preferred) ? preferred : item.color;
}

export function rgbaWithAlpha(color: string | null | undefined, alpha: number, fallback = 'rgba(59,130,246,0.2)'): string {
	const rgb = parseColorToRgb(color);
	if (!rgb) return fallback;
	const safeAlpha = Math.max(0, Math.min(1, alpha));
	return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${safeAlpha})`;
}

export function projectFlatDepthFromDrag(input: {
	startDepth: number;
	deltaX: number;
	deltaY: number;
	unitX: number;
	unitY: number;
	unitLengthPx: number;
	depthMax: number;
}): number {
	const projectedPx = input.deltaX * input.unitX + input.deltaY * input.unitY;
	const nextDepth = input.startDepth + projectedPx / Math.max(1, input.unitLengthPx);
	return Math.max(0, Math.min(input.depthMax, nextDepth));
}
