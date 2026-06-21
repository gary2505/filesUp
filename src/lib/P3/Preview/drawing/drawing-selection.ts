/**
 * FILE: src/lib/P3/Preview/drawing/drawing-selection.ts
 * USED BY: drawing-controller.svelte.ts, drawing-canvas.svelte
 * PURPOSE: Selection geometry helpers for hit-testing, handles, moving, and editing drawing items.
 * TRIGGER: Select tool interactions in drawing controller/canvas.
 * EVENT FLOW: pointer(select) → controller selection ops → helper geometry transforms → item updates.
 * FUNCTIONS: getItemBounds, getSelectionHandles, hitSelectionHandle, moveItemByDelta, editItemByHandle
 * CRITICAL:
 * - Works in normalized image-local coordinates (0..1).
 * - Keeps item updates immutable and serializable.
 * - Provides predictable handle semantics for line/arrow/rect/ellipse/text/stroke.
 */

import { clamp01, createId, type ArcItem, type DrawingItem, type PointN } from './drawing-model';
import { arcToSvgPath, getArcCurvePoints as getArcHandlePoints } from './tools/tool-arc';
import { buildMeasureLayoutPx, isDimensionMeasureItem, projectDimensionOffsetHandle } from './tools/tool-measure';

export type SelectionHandleKey =
	| 'start'
	| 'end'
	| 'nw'
	| 'ne'
	| 'sw'
	| 'se'
	| 'left'
	| 'right'
	| 'top'
	| 'bottom'
	| 'rotate'
	| 'radius'
	| 'control'
	| 'cp1'
	| 'cp2'
	| 'anchor'
	| 'offset'
	| `vertex-${number}`;

export interface SelectionHandle {
	key: SelectionHandleKey;
	x: number;
	y: number;
	cursor: string;
}

export interface SelectionHandleVisualRadii {
	outer: number;
	inner: number;
}

export interface ItemBounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

function clampBounds01(b: ItemBounds): ItemBounds {
	return {
		minX: clamp01(b.minX),
		minY: clamp01(b.minY),
		maxX: clamp01(b.maxX),
		maxY: clamp01(b.maxY)
	};
}

function expandBounds(bounds: ItemBounds, pad: number): ItemBounds {
	return clampBounds01({
		minX: bounds.minX - pad,
		minY: bounds.minY - pad,
		maxX: bounds.maxX + pad,
		maxY: bounds.maxY + pad
	});
}

function selectionPadNorm(item: DrawingItem, refShortSide = 1200): number {
	if (item.type === 'group') return 0.003;
	const w = Number.isFinite(item.width) ? item.width : 4;
	return Math.max(0.002, w / Math.max(1, refShortSide));
}

function rectStrokeOutset(rect: Extract<DrawingItem, { type: 'rect' }>, refW = 1200): number {
	if (rect.strokeAlign === 'inside') return 0;
	if (rect.strokeAlign === 'outside') return refW > 0 ? rect.width / refW : 0;
	return refW > 0 ? rect.width / (2 * refW) : 0;
}

function normalizeDeg(deg: number): number {
	return ((deg % 360) + 360) % 360;
}

function minMax(nums: number[]): { min: number; max: number } {
	if (!nums.length) return { min: 0, max: 0 };
	let min = nums[0];
	let max = nums[0];
	for (const n of nums) {
		if (n < min) min = n;
		if (n > max) max = n;
	}
	return { min, max };
}

function pxPoint(x: number, y: number): string {
	return `${x.toFixed(2)} ${y.toFixed(2)}`;
}

function pointsToSvgPath(points: PointN[], scaleX: number, scaleY: number): string | null {
	if (points.length < 2) return null;
	return points
		.map((point, index) => `${index === 0 ? 'M' : 'L'} ${pxPoint(point.x * scaleX, point.y * scaleY)}`)
		.join(' ');
}

function linePathPoints(item: Extract<DrawingItem, { type: 'line' }>): PointN[] {
	if (Array.isArray(item.points) && item.points.length >= 2) return item.points;
	return [
		{ x: item.x1, y: item.y1 },
		{ x: item.x2, y: item.y2 }
	];
}

function patchLineWithPoints(item: Extract<DrawingItem, { type: 'line' }>, points: PointN[]): Extract<DrawingItem, { type: 'line' }> {
	const nextPoints = points.map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) }));
	const first = nextPoints[0] ?? { x: item.x1, y: item.y1 };
	const last = nextPoints[nextPoints.length - 1] ?? { x: item.x2, y: item.y2 };
	return {
		...item,
		x1: first.x,
		y1: first.y,
		x2: last.x,
		y2: last.y,
		points: nextPoints.length > 2 ? nextPoints : undefined
	};
}

export function getItemBounds(item: DrawingItem, refW = 1200, refH = 1200): ItemBounds {
	if (item.type === 'group') {
		return getMultiItemBounds(item.children, refW, refH);
	}
	if (item.type === 'measure' && isDimensionMeasureItem(item)) {
		const layout = buildMeasureLayoutPx(item, refW, refH, Math.max(1, item.width));
		const tickDx = layout.tickDirPx.x * layout.tickHalfPx;
		const tickDy = layout.tickDirPx.y * layout.tickHalfPx;
		const xs = [
			layout.anchorStartPx.x,
			layout.anchorEndPx.x,
			layout.dimensionStartPx.x,
			layout.dimensionEndPx.x,
			layout.extensionStartOuterPx.x,
			layout.extensionEndOuterPx.x,
			layout.dimensionStartPx.x - tickDx,
			layout.dimensionStartPx.x + tickDx,
			layout.dimensionEndPx.x - tickDx,
			layout.dimensionEndPx.x + tickDx,
			layout.labelPx.x
		].map((x) => x / Math.max(1, refW));
		const ys = [
			layout.anchorStartPx.y,
			layout.anchorEndPx.y,
			layout.dimensionStartPx.y,
			layout.dimensionEndPx.y,
			layout.extensionStartOuterPx.y,
			layout.extensionEndOuterPx.y,
			layout.dimensionStartPx.y - tickDy,
			layout.dimensionStartPx.y + tickDy,
			layout.dimensionEndPx.y - tickDy,
			layout.dimensionEndPx.y + tickDy,
			layout.labelPx.y
		].map((y) => y / Math.max(1, refH));
		const mmx = minMax(xs);
		const mmy = minMax(ys);
		return { minX: clamp01(mmx.min), minY: clamp01(mmy.min), maxX: clamp01(mmx.max), maxY: clamp01(mmy.max) };
	}
	if (item.type === 'line') {
		const points = linePathPoints(item);
		const xs = points.map((point) => point.x);
		const ys = points.map((point) => point.y);
		const mmx = minMax(xs);
		const mmy = minMax(ys);
		return {
			minX: mmx.min,
			minY: mmy.min,
			maxX: mmx.max,
			maxY: mmy.max
		};
	}
	if (item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure') {
		return {
			minX: Math.min(item.x1, item.x2),
			minY: Math.min(item.y1, item.y2),
			maxX: Math.max(item.x1, item.x2),
			maxY: Math.max(item.y1, item.y2)
		};
	}
	if (item.type === 'wall') {
		const minX = Math.min(item.x1, item.x2);
		const minY = Math.min(item.y1, item.y2);
		const maxX = Math.max(item.x1, item.x2);
		const maxY = Math.max(item.y1, item.y2);
		const pad = Math.max(0.001, item.thickness * 0.5);
		return {
			minX: clamp01(minX - pad),
			minY: clamp01(minY - pad),
			maxX: clamp01(maxX + pad),
			maxY: clamp01(maxY + pad)
		};
	}
	if (item.type === 'bezier') {
		return {
			minX: Math.min(item.x1, item.cp1x, item.cp2x, item.x2),
			minY: Math.min(item.y1, item.cp1y, item.cp2y, item.y2),
			maxX: Math.max(item.x1, item.cp1x, item.cp2x, item.x2),
			maxY: Math.max(item.y1, item.cp1y, item.cp2y, item.y2)
		};
	}
	if (item.type === 'heal-region') {
		return { minX: item.x, minY: item.y, maxX: item.x + item.w, maxY: item.y + item.h };
	}
	if (item.type === 'clone') {
		const r = item.radius;
		return {
			minX: Math.min(item.srcX, item.dstX) - r,
			minY: Math.min(item.srcY, item.dstY) - r,
			maxX: Math.max(item.srcX, item.dstX) + r,
			maxY: Math.max(item.srcY, item.dstY) + r
		};
	}
	if (item.type === 'rect' || item.type === 'blur') {
		const r = item as { x: number; y: number; w: number; h: number; rotation?: number };
		if (r.rotation) {
			const cx = r.x + r.w / 2;
			const cy = r.y + r.h / 2;
			const hw = r.w / 2;
			const hh = r.h / 2;
			const angle = (r.rotation * Math.PI) / 180;
			const absCos = Math.abs(Math.cos(angle));
			const absSin = Math.abs(Math.sin(angle));
			const aabbHW = hw * absCos + hh * absSin;
			const aabbHH = hw * absSin + hh * absCos;
			return { minX: clamp01(cx - aabbHW), minY: clamp01(cy - aabbHH), maxX: clamp01(cx + aabbHW), maxY: clamp01(cy + aabbHH) };
		}
		return { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
	}
	if (item.type === 'polygon') {
		if (Array.isArray(item.points) && item.points.length > 0) {
			const xs = item.points.map((p) => p.x);
			const ys = item.points.map((p) => p.y);
			const mmx = minMax(xs);
			const mmy = minMax(ys);
			return { minX: clamp01(mmx.min), minY: clamp01(mmy.min), maxX: clamp01(mmx.max), maxY: clamp01(mmy.max) };
		}
		return { minX: clamp01(item.cx - item.r), minY: clamp01(item.cy - item.r), maxX: clamp01(item.cx + item.r), maxY: clamp01(item.cy + item.r) };
	}
	if (item.type === 'arc') {
		const { start, control, end } = getArcHandlePoints(item);
		return {
			minX: Math.min(start.x, control.x, end.x),
			minY: Math.min(start.y, control.y, end.y),
			maxX: Math.max(start.x, control.x, end.x),
			maxY: Math.max(start.y, control.y, end.y)
		};
	}
	if (item.type === 'pie') {
		return { minX: clamp01(item.cx - item.rx), minY: clamp01(item.cy - item.ry), maxX: clamp01(item.cx + item.rx), maxY: clamp01(item.cy + item.ry) };
	}
	if (item.type === 'ellipse') {
		return {
			minX: item.cx - item.rx,
			minY: item.cy - item.ry,
			maxX: item.cx + item.rx,
			maxY: item.cy + item.ry
		};
	}
	if (item.type === 'text') {
		const tw = Math.max(0.012, (item.text?.length ?? 1) * item.fontSize * 0.00055);
		const th = Math.max(0.012, item.fontSize * 0.0012);
		return { minX: item.x, minY: item.y, maxX: item.x + tw, maxY: item.y + th };
	}
	if (item.type === 'gradient') {
		if (item.clip) {
			return {
				minX: item.clip.x,
				minY: item.clip.y,
				maxX: item.clip.x + item.clip.w,
				maxY: item.clip.y + item.clip.h
			};
		}
		return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
	}
	const xs = item.points.map((p) => p.x);
	const ys = item.points.map((p) => p.y);
	const mmx = minMax(xs);
	const mmy = minMax(ys);
	return { minX: mmx.min, minY: mmy.min, maxX: mmx.max, maxY: mmy.max };
}

/** Bounds used for selection frame/handles (outside object stroke). */
export function getSelectionVisualBounds(item: DrawingItem, refShortSide = 1200): ItemBounds {
	const b = getItemBounds(item);
	return expandBounds(b, selectionPadNorm(item, refShortSide));
}

/** Bounds used for snapping/math: object visual edge (includes stroke outset), no selection padding. */
// 🔍 SEARCH: "selection snap bounds width space" | "hit test order" - converts document-space stroke width into normalized bounds expansion
// CRITICAL for next agent:
// 1) refW/refH are image-space references (natural dimensions), not zoomed display size.
// 2) item.width is document/image-space width, so outset uses width/refW and width/refH.
// 3) do-not-break rule: callers must pass the same width-space reference used by hit-testing.
export function getItemSnapBounds(item: DrawingItem, refW = 1200, refH = 1200): ItemBounds {
	const b = getItemBounds(item, refW, refH);
	let outsetX = 0;
	let outsetY = 0;
	if (item.type === 'rect' || item.type === 'ellipse') {
		let strokePx = 0;
		if (item.strokeAlign === 'inside') strokePx = 0;
		else if (item.strokeAlign === 'outside') strokePx = item.width;
		else strokePx = item.width / 2;
		outsetX = refW > 0 ? strokePx / refW : 0;
		outsetY = refH > 0 ? strokePx / refH : 0;
	}
	if (item.type === 'polygon') {
		let strokePx = item.width / 2;
		if (item.strokeAlign === 'inside') strokePx = 0;
		else if (item.strokeAlign === 'outside') strokePx = item.width;
		outsetX = refW > 0 ? strokePx / refW : 0;
		outsetY = refH > 0 ? strokePx / refH : 0;
	}
	return clampBounds01({
		minX: b.minX - outsetX,
		minY: b.minY - outsetY,
		maxX: b.maxX + outsetX,
		maxY: b.maxY + outsetY
	});
}

/** Combined snap bounds for multi-selection (outer visual edge, no selection padding). */
export function getMultiItemSnapBounds(items: DrawingItem[], refW = 1200, refH = 1200): ItemBounds {
	if (items.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
	let minX = 1;
	let minY = 1;
	let maxX = 0;
	let maxY = 0;
	for (const item of items) {
		const b = getItemSnapBounds(item, refW, refH);
		if (b.minX < minX) minX = b.minX;
		if (b.minY < minY) minY = b.minY;
		if (b.maxX > maxX) maxX = b.maxX;
		if (b.maxY > maxY) maxY = b.maxY;
	}
	return { minX, minY, maxX, maxY };
}

/** Combined visual bounds for multi-selection. */
export function getMultiSelectionVisualBounds(items: DrawingItem[], refShortSide = 1200): ItemBounds {
	if (items.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
	const b = getMultiItemBounds(items);
	const maxPad = items.reduce((m, it) => Math.max(m, selectionPadNorm(it, refShortSide)), 0.003);
	return expandBounds(b, maxPad);
}

export function getSelectionHandles(item: DrawingItem, refW = 1200, refH = 1200): SelectionHandle[] {
	const rotateOffsetNorm = Math.min(0.06, 24 / Math.max(1, refH));
	if (item.type === 'group') {
		// Groups don't support handle resizing — just move
		return [];
	}
	if (item.type === 'measure' && isDimensionMeasureItem(item)) {
		const layout = buildMeasureLayoutPx(item, refW, refH, Math.max(1, item.width));
		return [
			{ key: 'start', x: item.x1, y: item.y1, cursor: 'nwse-resize' },
			{ key: 'offset', x: clamp01(layout.dimensionMidPx.x / Math.max(1, refW)), y: clamp01(layout.dimensionMidPx.y / Math.max(1, refH)), cursor: 'grab' },
			{ key: 'end', x: item.x2, y: item.y2, cursor: 'nwse-resize' }
		];
	}
	if (item.type === 'line') {
		const points = linePathPoints(item);
		if (points.length > 2) {
			return points.map((point, index) => ({
				key: `vertex-${index}` as const,
				x: clamp01(point.x),
				y: clamp01(point.y),
				cursor: 'nwse-resize'
			}));
		}
		return [
			{ key: 'start', x: item.x1, y: item.y1, cursor: 'nwse-resize' },
			{ key: 'offset', x: (item.x1 + item.x2) / 2, y: (item.y1 + item.y2) / 2, cursor: 'grab' },
			{ key: 'end', x: item.x2, y: item.y2, cursor: 'nwse-resize' }
		];
	}
	if (item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure') {
		return [{ key: 'start', x: item.x1, y: item.y1, cursor: 'nwse-resize' }, { key: 'end', x: item.x2, y: item.y2, cursor: 'nwse-resize' }];
	}
	if (item.type === 'wall') {
		return [{ key: 'start', x: item.x1, y: item.y1, cursor: 'nwse-resize' }, { key: 'end', x: item.x2, y: item.y2, cursor: 'nwse-resize' }];
	}
	if (item.type === 'bezier') {
		return [
			{ key: 'start', x: item.x1, y: item.y1, cursor: 'nwse-resize' },
			{ key: 'cp1', x: item.cp1x, y: item.cp1y, cursor: 'move' },
			{ key: 'cp2', x: item.cp2x, y: item.cp2y, cursor: 'move' },
			{ key: 'end', x: item.x2, y: item.y2, cursor: 'nwse-resize' }
		];
	}
	if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
		const b = getItemSnapBounds(item, refW, refH);
		const rawRadius = item.type === 'rect' ? Math.max(0, item.cornerRadius ?? 0) : 0;
		const shortSide = Math.min(item.w, item.h);
		const radius = Math.max(0, Math.min(rawRadius, 0.5)) * shortSide;
		const radiusEdgeX = item.type === 'rect' ? item.x + item.w + rectStrokeOutset(item, refW) : item.x + item.w;
		const radiusHandleX = radiusEdgeX - radius;
		const radiusHandleY = clamp01(b.minY + 0.006);
		return [
			{ key: 'nw', x: b.minX, y: b.minY, cursor: 'nwse-resize' },
			{ key: 'top', x: (b.minX + b.maxX) / 2, y: b.minY, cursor: 'ns-resize' },
			{ key: 'ne', x: b.maxX, y: b.minY, cursor: 'nesw-resize' },
			{ key: 'right', x: b.maxX, y: (b.minY + b.maxY) / 2, cursor: 'ew-resize' },
			{ key: 'sw', x: b.minX, y: b.maxY, cursor: 'nesw-resize' },
			{ key: 'bottom', x: (b.minX + b.maxX) / 2, y: b.maxY, cursor: 'ns-resize' },
			{ key: 'se', x: b.maxX, y: b.maxY, cursor: 'nwse-resize' },
			{ key: 'left', x: b.minX, y: (b.minY + b.maxY) / 2, cursor: 'ew-resize' },
			...(item.type === 'rect' ? [{ key: 'radius' as const, x: radiusHandleX, y: radiusHandleY, cursor: 'ew-resize' }] : []),
			{ key: 'rotate', x: (b.minX + b.maxX) / 2, y: Math.max(0, b.minY - rotateOffsetNorm), cursor: 'ew-resize' }
		];
	}
	if (item.type === 'clone') {
		return [{ key: 'start', x: item.srcX, y: item.srcY, cursor: 'nwse-resize' }, { key: 'end', x: item.dstX, y: item.dstY, cursor: 'nwse-resize' }];
	}
	if (item.type === 'ellipse') {
		const b = getItemSnapBounds(item, refW, refH);
		return [
			{ key: 'nw', x: b.minX, y: b.minY, cursor: 'nwse-resize' },
			{ key: 'top', x: item.cx, y: b.minY, cursor: 'ns-resize' },
			{ key: 'ne', x: b.maxX, y: b.minY, cursor: 'nesw-resize' },
			{ key: 'left', x: item.cx - item.rx, y: item.cy, cursor: 'ew-resize' },
			{ key: 'right', x: item.cx + item.rx, y: item.cy, cursor: 'ew-resize' },
			{ key: 'bottom', x: item.cx, y: b.maxY, cursor: 'ns-resize' },
			{ key: 'sw', x: b.minX, y: b.maxY, cursor: 'nesw-resize' },
			{ key: 'se', x: b.maxX, y: b.maxY, cursor: 'nwse-resize' },
			{ key: 'rotate', x: (b.minX + b.maxX) / 2, y: Math.max(0, b.minY - rotateOffsetNorm), cursor: 'ew-resize' }
		];
	}
	if (item.type === 'polygon') {
		if (Array.isArray(item.points) && item.points.length > 0) {
			return item.points.map((p, i) => ({
				key: `vertex-${i}` as const,
				x: clamp01(p.x),
				y: clamp01(p.y),
				cursor: 'nwse-resize'
			}));
		}
		const b = getItemSnapBounds(item, refW, refH);
		return [
			{ key: 'nw', x: b.minX, y: b.minY, cursor: 'nwse-resize' },
			{ key: 'top', x: (b.minX + b.maxX) / 2, y: b.minY, cursor: 'ns-resize' },
			{ key: 'ne', x: b.maxX, y: b.minY, cursor: 'nesw-resize' },
			{ key: 'right', x: b.maxX, y: (b.minY + b.maxY) / 2, cursor: 'ew-resize' },
			{ key: 'sw', x: b.minX, y: b.maxY, cursor: 'nesw-resize' },
			{ key: 'bottom', x: (b.minX + b.maxX) / 2, y: b.maxY, cursor: 'ns-resize' },
			{ key: 'se', x: b.maxX, y: b.maxY, cursor: 'nwse-resize' },
			{ key: 'left', x: b.minX, y: (b.minY + b.maxY) / 2, cursor: 'ew-resize' },
			{ key: 'rotate', x: (b.minX + b.maxX) / 2, y: Math.max(0, b.minY - rotateOffsetNorm), cursor: 'ew-resize' }
		];
	}
	if (item.type === 'arc') {
		const { start, control, end } = getArcHandlePoints(item);
		return [
			{ key: 'start', x: start.x, y: start.y, cursor: 'ew-resize' },
			{ key: 'control', x: control.x, y: control.y, cursor: 'move' },
			{ key: 'end', x: end.x, y: end.y, cursor: 'ew-resize' }
		];
	}
	if (item.type === 'text') {
		return [{ key: 'anchor', x: item.x, y: item.y, cursor: 'move' }];
	}
	if (item.type === 'gradient') {
		return [
			{ key: 'start', x: item.x1, y: item.y1, cursor: 'nwse-resize' },
			{ key: 'end', x: item.x2, y: item.y2, cursor: 'nwse-resize' }
		];
	}
	return [];
}

// 🔍 SEARCH: "dimension endpoint handle radii" | "selection handle zoom fixed" - shared visual radii rules for selected-item endpoint grips.
// CRITICAL for next agent:
// 1) Manual Dimension start/end handles must stay screen-fixed even when document stroke widths scale up with zoom.
// 2) This helper is visual-only; hit targets still come from getSelectionHandles()/hitSelectionHandle().
// 3) do-not-break rule: non-Dimension line-like items keep their existing stroke-width-responsive endpoint grip sizing.
export function getSelectionHandleVisualRadii(
	item: DrawingItem,
	handle: SelectionHandleKey,
	strokeWidthPx: number,
	isEditMode = false
): SelectionHandleVisualRadii {
	const isEndpoint = handle === 'start' || handle === 'end';
	if (isEndpoint && item.type === 'measure' && isDimensionMeasureItem(item)) {
		return { outer: 4.8, inner: 3.1 };
	}
	if (isEndpoint) {
		return {
			outer: isEditMode ? 6.2 : 5.3,
			inner: isEditMode ? 4.2 : 3.5
		};
	}
	return {
		outer: isEditMode ? 6.2 : 5.3,
		inner: isEditMode ? 4.2 : 3.5
	};
}

// 🔍 SEARCH: "curve selection halo path" | "arc bezier shape outline" - selection halo for path-like items must follow the actual shape instead of the bounding box.
// CRITICAL for next agent:
// 1) Return SVG path data only for items that need shape-native selection rendering.
// 2) Keep scale arguments in rendered SVG px space so the returned path can be used directly by the canvas overlay.
// 3) do-not-break rule: non-curve items must continue using existing bounds-based selection rectangles.
export function getSelectionOutlineSvgPath(item: DrawingItem, scaleX: number, scaleY: number): string | null {
	if (item.type === 'line') return pointsToSvgPath(linePathPoints(item), scaleX, scaleY);
	// 🔍 SEARCH: "dimension selection outline path" | "dimension slash tick halo" - selected Dimension items must halo the actual extension/tick geometry instead of a bounding box.
	// CRITICAL for next agent:
	// 1) Keep the outline on the rendered dimension geometry: both extension lines, the dimension line, and both diagonal slash ticks.
	// 2) Use the same fixed 1px Dimension stroke reference as canvas rendering so the tick/detail positions stay aligned.
	// 3) do-not-break rule: plain Measure items still fall back to the existing bounds-based selection box behavior.
	if (item.type === 'measure' && isDimensionMeasureItem(item)) {
		const layout = buildMeasureLayoutPx(item, scaleX, scaleY, 1);
		const tickDx = layout.tickDirPx.x * layout.tickHalfPx;
		const tickDy = layout.tickDirPx.y * layout.tickHalfPx;
		return [
			`M ${pxPoint(layout.anchorStartPx.x, layout.anchorStartPx.y)} L ${pxPoint(layout.extensionStartOuterPx.x, layout.extensionStartOuterPx.y)}`,
			`M ${pxPoint(layout.dimensionStartPx.x, layout.dimensionStartPx.y)} L ${pxPoint(layout.dimensionEndPx.x, layout.dimensionEndPx.y)}`,
			`M ${pxPoint(layout.anchorEndPx.x, layout.anchorEndPx.y)} L ${pxPoint(layout.extensionEndOuterPx.x, layout.extensionEndOuterPx.y)}`,
			`M ${pxPoint(layout.dimensionStartPx.x - tickDx, layout.dimensionStartPx.y - tickDy)} L ${pxPoint(layout.dimensionStartPx.x + tickDx, layout.dimensionStartPx.y + tickDy)}`,
			`M ${pxPoint(layout.dimensionEndPx.x - tickDx, layout.dimensionEndPx.y - tickDy)} L ${pxPoint(layout.dimensionEndPx.x + tickDx, layout.dimensionEndPx.y + tickDy)}`
		].join(' ');
	}
	if (item.type === 'arc') return arcToSvgPath(item, scaleX, scaleY) || null;
	if (item.type === 'bezier') {
		return `M ${(item.x1 * scaleX).toFixed(2)} ${(item.y1 * scaleY).toFixed(2)} C ${(item.cp1x * scaleX).toFixed(2)} ${(item.cp1y * scaleY).toFixed(2)} ${(item.cp2x * scaleX).toFixed(2)} ${(item.cp2y * scaleY).toFixed(2)} ${(item.x2 * scaleX).toFixed(2)} ${(item.y2 * scaleY).toFixed(2)}`;
	}
	return null;
}

export function hitSelectionHandle(item: DrawingItem, point: PointN, radius: number, refW = 1200, refH = 1200): SelectionHandle | null {
	const handles = getSelectionHandles(item, refW, refH);
	const radiusHandle = handles.find((h) => h.key === 'radius');
	if (radiusHandle && Math.hypot(point.x - radiusHandle.x, point.y - radiusHandle.y) <= radius * 1.2) {
		return radiusHandle;
	}
	for (const h of handles) {
		if (Math.hypot(point.x - h.x, point.y - h.y) <= radius) return h;
	}
	return null;
}

function clampDeltaToBounds(bounds: ItemBounds, dx: number, dy: number): { dx: number; dy: number } {
	let ndx = dx;
	let ndy = dy;
	if (bounds.minX + ndx < 0) ndx = -bounds.minX;
	if (bounds.maxX + ndx > 1) ndx = 1 - bounds.maxX;
	if (bounds.minY + ndy < 0) ndy = -bounds.minY;
	if (bounds.maxY + ndy > 1) ndy = 1 - bounds.maxY;
	return { dx: ndx, dy: ndy };
}

export function moveItemByDelta(item: DrawingItem, dx: number, dy: number): DrawingItem {
	const d = clampDeltaToBounds(getItemBounds(item), dx, dy);
	if (item.type === 'group') {
		return { ...item, children: item.children.map((c) => moveItemByDelta(c, d.dx, d.dy)) };
	}
	if (item.type === 'line') {
		const points = linePathPoints(item).map((point) => ({ x: clamp01(point.x + d.dx), y: clamp01(point.y + d.dy) }));
		return patchLineWithPoints(item, points);
	}
	if (item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure') {
		return {
			...item,
			x1: clamp01(item.x1 + d.dx),
			y1: clamp01(item.y1 + d.dy),
			x2: clamp01(item.x2 + d.dx),
			y2: clamp01(item.y2 + d.dy),
			...(item.type === 'measure' && isDimensionMeasureItem(item)
				? { dimensionSourceItemId: undefined, dimensionSourceEdgeKey: undefined }
				: {})
		};
	}
	if (item.type === 'wall') {
		return { ...item, x1: clamp01(item.x1 + d.dx), y1: clamp01(item.y1 + d.dy), x2: clamp01(item.x2 + d.dx), y2: clamp01(item.y2 + d.dy) };
	}
	if (item.type === 'bezier') {
		return { ...item, x1: clamp01(item.x1 + d.dx), y1: clamp01(item.y1 + d.dy), cp1x: clamp01(item.cp1x + d.dx), cp1y: clamp01(item.cp1y + d.dy), cp2x: clamp01(item.cp2x + d.dx), cp2y: clamp01(item.cp2y + d.dy), x2: clamp01(item.x2 + d.dx), y2: clamp01(item.y2 + d.dy) };
	}
	if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
		return { ...item, x: clamp01(item.x + d.dx), y: clamp01(item.y + d.dy) } as typeof item;
	}
	if (item.type === 'clone') {
		return { ...item, srcX: clamp01(item.srcX + d.dx), srcY: clamp01(item.srcY + d.dy), dstX: clamp01(item.dstX + d.dx), dstY: clamp01(item.dstY + d.dy) };
	}
	if (item.type === 'ellipse') {
		return { ...item, cx: clamp01(item.cx + d.dx), cy: clamp01(item.cy + d.dy) };
	}
	if (item.type === 'polygon') {
		if (Array.isArray(item.points) && item.points.length > 0) {
			return {
				...item,
				points: item.points.map((p) => ({ x: clamp01(p.x + d.dx), y: clamp01(p.y + d.dy) })),
				cx: clamp01(item.cx + d.dx),
				cy: clamp01(item.cy + d.dy)
			};
		}
		return { ...item, cx: clamp01(item.cx + d.dx), cy: clamp01(item.cy + d.dy) };
	}
	if (item.type === 'arc' || item.type === 'pie') {
		return {
			...item,
			cx: clamp01(item.cx + d.dx),
			cy: clamp01(item.cy + d.dy),
			...(item.type === 'arc'
				? {
					controlX: clamp01((item.controlX ?? item.cx) + d.dx),
					controlY: clamp01((item.controlY ?? (item.cy - item.ry)) + d.dy)
				}
				: {})
		};
	}
	if (item.type === 'text') {
		return { ...item, x: clamp01(item.x + d.dx), y: clamp01(item.y + d.dy) };
	}
	if (item.type === 'gradient') {
		return { ...item, x1: clamp01(item.x1 + d.dx), y1: clamp01(item.y1 + d.dy), x2: clamp01(item.x2 + d.dx), y2: clamp01(item.y2 + d.dy) };
	}
	return { ...item, points: (item as { points: PointN[] }).points.map((p: PointN) => ({ x: clamp01(p.x + d.dx), y: clamp01(p.y + d.dy) })) };
}

function safeRect(minX: number, minY: number, maxX: number, maxY: number): { x: number; y: number; w: number; h: number } {
	const x1 = clamp01(Math.min(minX, maxX));
	const x2 = clamp01(Math.max(minX, maxX));
	const y1 = clamp01(Math.min(minY, maxY));
	const y2 = clamp01(Math.max(minY, maxY));
	return { x: x1, y: y1, w: Math.max(0.001, x2 - x1), h: Math.max(0.001, y2 - y1) };
}

export function editItemByHandle(item: DrawingItem, handle: SelectionHandleKey, point: PointN, refW = 1200, refH = 1200): DrawingItem {
	if (item.type === 'measure') {
		if (handle === 'start') return { ...item, x1: clamp01(point.x), y1: clamp01(point.y), dimensionSourceItemId: undefined, dimensionSourceEdgeKey: undefined };
		if (handle === 'end') return { ...item, x2: clamp01(point.x), y2: clamp01(point.y), dimensionSourceItemId: undefined, dimensionSourceEdgeKey: undefined };
		if (handle === 'offset' && isDimensionMeasureItem(item)) {
			return {
				...item,
				measureKind: 'dimension',
				dimensionOffset: projectDimensionOffsetHandle(item, point, refW, refH, Math.max(1, item.width))
			};
		}
		return item;
	}
	if (item.type === 'line') {
		const points = linePathPoints(item);
		const match = /^vertex-(\d+)$/.exec(String(handle));
		if (match && points.length > 1) {
			const vertexIndex = Number(match[1]);
			if (!Number.isFinite(vertexIndex) || vertexIndex < 0 || vertexIndex >= points.length) return item;
			const nextPoints = points.map((current, index) =>
				index === vertexIndex ? { x: clamp01(point.x), y: clamp01(point.y) } : current
			);
			return patchLineWithPoints(item, nextPoints);
		}
		if (handle === 'start') return patchLineWithPoints(item, [{ x: clamp01(point.x), y: clamp01(point.y) }, ...points.slice(1)]);
		if (handle === 'offset' && points.length <= 2) {
			const midX = (item.x1 + item.x2) / 2;
			const midY = (item.y1 + item.y2) / 2;
			return moveItemByDelta(item, point.x - midX, point.y - midY);
		}
		if (handle === 'end') return patchLineWithPoints(item, [...points.slice(0, -1), { x: clamp01(point.x), y: clamp01(point.y) }]);
		return item;
	}
	if (item.type === 'arrow' || item.type === 'ruler') {
		if (handle === 'start') return { ...item, x1: clamp01(point.x), y1: clamp01(point.y) };
		if (handle === 'end') return { ...item, x2: clamp01(point.x), y2: clamp01(point.y) };
		return item;
	}
	if (item.type === 'wall') {
		if (handle === 'start') return { ...item, x1: clamp01(point.x), y1: clamp01(point.y) };
		if (handle === 'end') return { ...item, x2: clamp01(point.x), y2: clamp01(point.y) };
		return item;
	}
	if (item.type === 'bezier') {
		if (handle === 'start') return { ...item, x1: clamp01(point.x), y1: clamp01(point.y) };
		if (handle === 'cp1') return { ...item, cp1x: clamp01(point.x), cp1y: clamp01(point.y) };
		if (handle === 'cp2') return { ...item, cp2x: clamp01(point.x), cp2y: clamp01(point.y) };
		if (handle === 'end')   return { ...item, x2: clamp01(point.x), y2: clamp01(point.y) };
		return item;
	}
	if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
		const b = getItemBounds(item);
		if (handle === 'radius' && item.type === 'rect') {
			const shortSide = Math.max(0.001, Math.min(item.w, item.h));
			const maxRadius = shortSide * 0.5;
			const right = item.x + item.w + rectStrokeOutset(item);
			const nextRadius = Math.max(0, Math.min(maxRadius, right - point.x));
			return { ...item, cornerRadius: Math.max(0, Math.min(0.5, nextRadius / shortSide)) };
		}
		if (handle === 'nw') return { ...item, ...safeRect(point.x, point.y, b.maxX, b.maxY) } as typeof item;
		if (handle === 'ne') return { ...item, ...safeRect(b.minX, point.y, point.x, b.maxY) } as typeof item;
		if (handle === 'sw') return { ...item, ...safeRect(point.x, b.minY, b.maxX, point.y) } as typeof item;
		if (handle === 'se') return { ...item, ...safeRect(b.minX, b.minY, point.x, point.y) } as typeof item;
		if (handle === 'left') return { ...item, ...safeRect(point.x, b.minY, b.maxX, b.maxY) } as typeof item;
		if (handle === 'right') return { ...item, ...safeRect(b.minX, b.minY, point.x, b.maxY) } as typeof item;
		if (handle === 'top') return { ...item, ...safeRect(b.minX, point.y, b.maxX, b.maxY) } as typeof item;
		if (handle === 'bottom') return { ...item, ...safeRect(b.minX, b.minY, b.maxX, point.y) } as typeof item;
		if (handle === 'rotate' && item.type === 'rect') {
			const cx = item.x + item.w / 2;
			const cy = item.y + item.h / 2;
			const deg = (Math.atan2(point.y - cy, point.x - cx) * 180) / Math.PI + 90;
			return { ...item, rotation: normalizeDeg(deg) };
		}
		return item;
	}
	if (item.type === 'clone') {
		if (handle === 'start') return { ...item, srcX: clamp01(point.x), srcY: clamp01(point.y) };
		if (handle === 'end')   return { ...item, dstX: clamp01(point.x), dstY: clamp01(point.y) };
		return item;
	}
	if (item.type === 'ellipse') {
		if (handle === 'rotate') {
			const deg = (Math.atan2(point.y - item.cy, point.x - item.cx) * 180) / Math.PI + 90;
			return { ...item, rotation: normalizeDeg(deg) };
		}
		const b = getItemBounds(item);
		let minX = b.minX;
		let maxX = b.maxX;
		let minY = b.minY;
		let maxY = b.maxY;
		if (handle === 'left' || handle === 'nw' || handle === 'sw') minX = point.x;
		if (handle === 'right' || handle === 'ne' || handle === 'se') maxX = point.x;
		if (handle === 'top' || handle === 'nw' || handle === 'ne') minY = point.y;
		if (handle === 'bottom' || handle === 'sw' || handle === 'se') maxY = point.y;
		const x1 = Math.min(minX, maxX);
		const x2 = Math.max(minX, maxX);
		const y1 = Math.min(minY, maxY);
		const y2 = Math.max(minY, maxY);
		const cx = clamp01((x1 + x2) / 2);
		const cy = clamp01((y1 + y2) / 2);
		const rx = Math.max(0.001, (x2 - x1) / 2);
		const ry = Math.max(0.001, (y2 - y1) / 2);
		return { ...item, cx, cy, rx: clamp01(rx), ry: clamp01(ry) };
	}
	if (item.type === 'polygon') {
		if (handle === 'rotate') {
			const deg = (Math.atan2(point.y - item.cy, point.x - item.cx) * 180) / Math.PI + 90;
			return { ...item, rotation: normalizeDeg(deg) };
		}
		if (Array.isArray(item.points) && item.points.length > 0) {
			const match = /^vertex-(\d+)$/.exec(String(handle));
			if (!match) return item;
			const vertexIndex = Number(match[1]);
			if (!Number.isFinite(vertexIndex) || vertexIndex < 0 || vertexIndex >= item.points.length) return item;

			const nextPoints = item.points.map((p, idx) =>
				idx === vertexIndex ? { x: clamp01(point.x), y: clamp01(point.y) } : p
			);
			const xs = nextPoints.map((p) => p.x);
			const ys = nextPoints.map((p) => p.y);
			const mmx = minMax(xs);
			const mmy = minMax(ys);
			const cx = clamp01((mmx.min + mmx.max) / 2);
			const cy = clamp01((mmy.min + mmy.max) / 2);
			const r = nextPoints.reduce((acc, p) => Math.max(acc, Math.hypot(p.x - cx, p.y - cy)), 0);
			return {
				...item,
				points: nextPoints,
				cx,
				cy,
				r: clamp01(Math.max(0.001, r))
			};
		}
		const b = getItemBounds(item);
		let minX = b.minX;
		let maxX = b.maxX;
		let minY = b.minY;
		let maxY = b.maxY;
		if (handle === 'left' || handle === 'nw' || handle === 'sw') minX = point.x;
		if (handle === 'right' || handle === 'ne' || handle === 'se') maxX = point.x;
		if (handle === 'top' || handle === 'nw' || handle === 'ne') minY = point.y;
		if (handle === 'bottom' || handle === 'sw' || handle === 'se') maxY = point.y;
		const x1 = Math.min(minX, maxX);
		const x2 = Math.max(minX, maxX);
		const y1 = Math.min(minY, maxY);
		const y2 = Math.max(minY, maxY);
		const cx = clamp01((x1 + x2) / 2);
		const cy = clamp01((y1 + y2) / 2);
		const r = Math.max(0.001, Math.min((x2 - x1) / 2, (y2 - y1) / 2));
		return { ...item, cx, cy, r: clamp01(r) };
	}
	if (item.type === 'arc') {
		const current = getArcHandlePoints(item);
		let nextStart = current.start;
		let nextEnd = current.end;
		let nextControl = current.control;
		if (handle === 'start') {
			const dy = clamp01(point.y) - current.start.y;
			nextStart = {
				x: Math.min(clamp01(point.x), Math.max(0, current.end.x - 0.001)),
				y: clamp01(point.y)
			};
			nextEnd = { x: current.end.x, y: clamp01(current.end.y + dy) };
			nextControl = { x: current.control.x, y: clamp01(current.control.y + dy) };
		} else if (handle === 'end') {
			const dy = clamp01(point.y) - current.end.y;
			nextEnd = {
				x: Math.max(clamp01(point.x), Math.min(1, current.start.x + 0.001)),
				y: clamp01(point.y)
			};
			nextStart = { x: current.start.x, y: clamp01(current.start.y + dy) };
			nextControl = { x: current.control.x, y: clamp01(current.control.y + dy) };
		} else if (handle === 'control') {
			nextControl = {
				x: clamp01(point.x),
				y: clamp01(point.y)
			};
		}
		const baselineY = clamp01((nextStart.y + nextEnd.y) * 0.5);
		const leftX = Math.min(nextStart.x, nextEnd.x);
		const rightX = Math.max(nextStart.x, nextEnd.x);
		const cx = clamp01((leftX + rightX) * 0.5);
		const cy = baselineY;
		const rx = Math.max(0.001, (rightX - leftX) * 0.5);
		const ry = Math.max(0.001, Math.abs(nextControl.y - cy));
		return {
			...item,
			cx,
			cy,
			rx: clamp01(rx),
			ry: clamp01(ry),
			controlX: clamp01(nextControl.x),
			controlY: clamp01(nextControl.y),
			startAngle: 180,
			endAngle: 0
		};
	}
	if (item.type === 'text' && handle === 'anchor') {
		return { ...item, x: clamp01(point.x), y: clamp01(point.y) };
	}
	if (item.type === 'gradient') {
		if (handle === 'start') return { ...item, x1: clamp01(point.x), y1: clamp01(point.y) };
		if (handle === 'end') return { ...item, x2: clamp01(point.x), y2: clamp01(point.y) };
		return item;
	}
	return item;
}

/** Deep-clone an item with a fresh id. */
export function duplicateItem(item: DrawingItem): DrawingItem {
	if (item.type === 'group') {
		return { ...item, id: createId('group'), createdAt: Date.now(), children: item.children.map(duplicateItem) };
	}
	const clone = { ...item, id: createId(item.type), createdAt: Date.now() };
	if (clone.type === 'stroke' || clone.type === 'pen' || clone.type === 'mask' || clone.type === 'smudge-stroke') return { ...clone, points: clone.points.map((p: PointN) => ({ ...p })) };
	return clone;
}

/** Get combined bounding box for multiple items. */
export function getMultiItemBounds(items: DrawingItem[], refW = 1200, refH = 1200): ItemBounds {
	if (items.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
	let minX = 1, minY = 1, maxX = 0, maxY = 0;
	for (const item of items) {
		const b = getItemBounds(item, refW, refH);
		if (b.minX < minX) minX = b.minX;
		if (b.minY < minY) minY = b.minY;
		if (b.maxX > maxX) maxX = b.maxX;
		if (b.maxY > maxY) maxY = b.maxY;
	}
	return { minX, minY, maxX, maxY };
}

/** Check if an item's bounding box overlaps a marquee rectangle. */
export function isItemInMarquee(item: DrawingItem, marquee: ItemBounds): boolean {
	const b = getItemBounds(item);
	return b.minX < marquee.maxX && b.maxX > marquee.minX && b.minY < marquee.maxY && b.maxY > marquee.minY;
}

/** Check if an item's bounding box is fully enclosed by a marquee rectangle. */
export function isItemFullyInMarquee(item: DrawingItem, marquee: ItemBounds): boolean {
	const b = getItemBounds(item);
	return b.minX >= marquee.minX && b.maxX <= marquee.maxX && b.minY >= marquee.minY && b.maxY <= marquee.maxY;
}

/** Point-in-polygon ray casting for lasso hit testing. */
function isPointInPolygon(px: number, py: number, poly: PointN[]): boolean {
	if (poly.length < 3) return false;
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const xi = poly[i].x, yi = poly[i].y;
		const xj = poly[j].x, yj = poly[j].y;
		if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
			inside = !inside;
		}
	}
	return inside;
}

/** Check if an item's bounding-box center is inside a freehand lasso polygon. */
export function isItemInLasso(item: DrawingItem, lasso: PointN[]): boolean {
	if (lasso.length < 3) return false;
	const b = getItemBounds(item);
	const cx = (b.minX + b.maxX) / 2;
	const cy = (b.minY + b.maxY) / 2;
	return isPointInPolygon(cx, cy, lasso);
}

export function normalizeClosedLoopPoints(points: PointN[], closePoint?: PointN, epsilon = 0.0005): PointN[] {
	const norm = (p: PointN): PointN => ({ x: clamp01(p.x), y: clamp01(p.y) });
	const cleaned: PointN[] = [];
	for (const point of points) {
		const next = norm(point);
		const prev = cleaned[cleaned.length - 1];
		if (!prev || Math.hypot(next.x - prev.x, next.y - prev.y) > epsilon) cleaned.push(next);
	}
	if (closePoint) {
		const close = norm(closePoint);
		const prev = cleaned[cleaned.length - 1];
		if (!prev || Math.hypot(close.x - prev.x, close.y - prev.y) > epsilon) cleaned.push(close);
	}
	if (cleaned.length > 1) {
		const first = cleaned[0];
		const last = cleaned[cleaned.length - 1];
		if (Math.hypot(first.x - last.x, first.y - last.y) <= epsilon) cleaned.pop();
	}
	return cleaned;
}

export function isClosedLoopValid(points: PointN[], epsilon = 0.0005): boolean {
	if (points.length < 3) return false;
	let area2 = 0;
	for (let i = 0; i < points.length; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		area2 += a.x * b.y - b.x * a.y;
	}
	return Math.abs(area2) > epsilon * epsilon;
}
