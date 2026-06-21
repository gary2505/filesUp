/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-snapshot.ts
 * LINES: ≤250 target
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Pure helpers for turning selected drawing items into reusable library assets and placing them back on canvas.
 * TRIGGER: Called when the user saves a selection as a library asset or places one from the popup.
 * EVENT FLOW: selected items -> normalized snapshot -> stored asset -> duplicate snapshot -> translated placed items.
 * FUNCTIONS: createLibraryAssetFromItems, placeLibraryAssetItems
 * CRITICAL:
 * - Snapshots must be detached copies so editing placed assets never mutates stored definitions.
 * - Snapshot items are normalized to local asset space (top-left at 0,0) for deterministic placement.
 * - Placement currently preserves stored geometry and translates it only; do not silently mutate styles.
 */

import { clamp01, type DrawingItem, type PointN } from '../drawing-model';
import { duplicateItem, getItemBounds, moveItemByDelta } from '../drawing-selection';
import { createDimensionValue, createDrawingLibraryAssetId } from './library-asset-defaults';
import { getLibraryAssetPreviewGlyph, getLibraryAssetPreviewTitle, getLibraryAssetSizeSummary } from './library-asset-preview';
import type {
	DrawingLibraryAssetDefinition,
	DrawingLibraryAssetKind,
	DrawingLibraryCategory,
	DrawingLibraryPlacementMode,
	DrawingLibrarySourceSelectionMode
} from './library-asset-types.ts';

function getItemsBounds(items: DrawingItem[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
	if (items.length === 0) return null;
	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const item of items) {
		const bounds = getItemBounds(item);
		minX = Math.min(minX, bounds.minX);
		minY = Math.min(minY, bounds.minY);
		maxX = Math.max(maxX, bounds.maxX);
		maxY = Math.max(maxY, bounds.maxY);
	}
	return Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)
		? { minX, minY, maxX, maxY }
		: null;
}

function resolveSelectionMode(items: DrawingItem[]): DrawingLibrarySourceSelectionMode {
	if (items.length <= 0) return 'single-item';
	if (items.length === 1) return items[0]?.type === 'group' ? 'group' : 'single-item';
	return 'multi-selection';
}

function normalizeSnapshotItems(items: DrawingItem[]): DrawingItem[] {
	const bounds = getItemsBounds(items);
	if (!bounds) return [];
	return items.map((item) => moveItemByDelta(duplicateItem(item), -bounds.minX, -bounds.minY));
}

function buildDefaultSize(items: DrawingItem[], imageNatW: number, imageNatH: number) {
	const bounds = getItemsBounds(items);
	if (!bounds || imageNatW <= 0 || imageNatH <= 0) {
		return {
			width: null,
			height: null,
			minWidth: null,
			maxWidth: null,
			minHeight: null,
			maxHeight: null
		};
	}
	const widthPx = Math.max(1, Math.round((bounds.maxX - bounds.minX) * imageNatW));
	const heightPx = Math.max(1, Math.round((bounds.maxY - bounds.minY) * imageNatH));
	return {
		width: createDimensionValue(widthPx, 'px', `${widthPx}px`),
		height: createDimensionValue(heightPx, 'px', `${heightPx}px`),
		minWidth: null,
		maxWidth: null,
		minHeight: null,
		maxHeight: null
	};
}

// 🔍 SEARCH: "library asset from selection" - normalize current selection into a reusable stored library asset definition
// CRITICAL: 1) selection snapshot must be duplicated before storage 2) do-not-break rule: empty selections must return null instead of producing malformed assets
export function createLibraryAssetFromItems(options: {
	items: DrawingItem[];
	libraryId: string;
	name: string;
	imageNatW: number;
	imageNatH: number;
	category?: DrawingLibraryCategory;
	kind?: DrawingLibraryAssetKind;
	placementMode?: DrawingLibraryPlacementMode;
}): DrawingLibraryAssetDefinition | null {
	const { items, libraryId, name, imageNatW, imageNatH } = options;
	if (!Array.isArray(items) || items.length === 0) return null;
	const now = Date.now();
	const category = options.category ?? 'custom';
	const kind = options.kind ?? (category === 'door' || category === 'window' ? 'architectural-asset' : 'object-template');
	const placementMode = options.placementMode ?? (category === 'door' || category === 'window' ? 'edge-attach' : 'free-place');
	const baseName = name.trim() || 'Untitled Asset';
	const asset: DrawingLibraryAssetDefinition = {
		id: createDrawingLibraryAssetId(category === 'door' ? 'door-asset' : 'library-asset'),
		libraryId,
		name: baseName,
		kind,
		category,
		snapshot: {
			items: normalizeSnapshotItems(items),
			sourceSelectionMode: resolveSelectionMode(items)
		},
		defaultSize: buildDefaultSize(items, imageNatW, imageNatH),
		placement: {
			mode: placementMode,
			defaultAnchor: placementMode === 'edge-attach' ? 'hinge-start' : 'center',
			allowDimensionOverride: true,
			requiresEdgeTarget: placementMode === 'edge-attach'
		},
		preview: {
			label: baseName,
			glyph: null,
			accentColor: null,
			sizeSummary: null
		},
		createdAt: now,
		updatedAt: now
	};
	asset.preview = {
		...asset.preview,
		label: getLibraryAssetPreviewTitle(asset),
		glyph: getLibraryAssetPreviewGlyph(asset),
		sizeSummary: getLibraryAssetSizeSummary(asset)
	};
	return asset;
}

function resolveAnchorPoint(asset: DrawingLibraryAssetDefinition, items: DrawingItem[]): { x: number; y: number } {
	const bounds = getItemsBounds(items);
	if (!bounds) return { x: 0, y: 0 };
	const midY = (bounds.minY + bounds.maxY) * 0.5;
	if (asset.placement.defaultAnchor === 'hinge-start') return { x: bounds.minX, y: midY };
	if (asset.placement.defaultAnchor === 'hinge-end') return { x: bounds.maxX, y: midY };
	return {
		x: (bounds.minX + bounds.maxX) * 0.5,
		y: midY
	};
}

function transformPointFromEdgePlacement(
	point: PointN,
	sourceAnchor: PointN,
	targetAnchor: PointN,
	scale: number,
	cos: number,
	sin: number
): PointN {
	const localX = (point.x - sourceAnchor.x) * scale;
	const localY = (point.y - sourceAnchor.y) * scale;
	return {
		x: clamp01(targetAnchor.x + localX * cos - localY * sin),
		y: clamp01(targetAnchor.y + localX * sin + localY * cos)
	};
}

function transformPointArray(points: PointN[], sourceAnchor: PointN, targetAnchor: PointN, scale: number, cos: number, sin: number): PointN[] {
	return points.map((point) => transformPointFromEdgePlacement(point, sourceAnchor, targetAnchor, scale, cos, sin));
}

function getPointArrayBounds(points: PointN[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
	if (points.length === 0) return null;
	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const point of points) {
		minX = Math.min(minX, point.x);
		minY = Math.min(minY, point.y);
		maxX = Math.max(maxX, point.x);
		maxY = Math.max(maxY, point.y);
	}
	return { minX, minY, maxX, maxY };
}

function transformItemForEdgePlacement(item: DrawingItem, sourceAnchor: PointN, targetAnchor: PointN, scale: number, cos: number, sin: number, angleDeg: number): DrawingItem {
	if (item.type === 'group') {
		return { ...item, children: item.children.map((child) => transformItemForEdgePlacement(child, sourceAnchor, targetAnchor, scale, cos, sin, angleDeg)) };
	}
	if (item.type === 'line' || item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure' || item.type === 'wall') {
		const start = transformPointFromEdgePlacement({ x: item.x1, y: item.y1 }, sourceAnchor, targetAnchor, scale, cos, sin);
		const end = transformPointFromEdgePlacement({ x: item.x2, y: item.y2 }, sourceAnchor, targetAnchor, scale, cos, sin);
		return {
			...item,
			x1: start.x,
			y1: start.y,
			x2: end.x,
			y2: end.y,
			...(item.type === 'measure' ? { dimensionSourceItemId: undefined, dimensionSourceEdgeKey: undefined } : {}),
			...(item.type === 'wall' ? { thickness: Math.max(0.0001, item.thickness * scale) } : {})
		};
	}
	if (item.type === 'bezier') {
		const [start, cp1, cp2, end] = transformPointArray([
			{ x: item.x1, y: item.y1 },
			{ x: item.cp1x, y: item.cp1y },
			{ x: item.cp2x, y: item.cp2y },
			{ x: item.x2, y: item.y2 }
		], sourceAnchor, targetAnchor, scale, cos, sin);
		return { ...item, x1: start.x, y1: start.y, cp1x: cp1.x, cp1y: cp1.y, cp2x: cp2.x, cp2y: cp2.y, x2: end.x, y2: end.y };
	}
	if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
		const center = transformPointFromEdgePlacement({ x: item.x + item.w * 0.5, y: item.y + item.h * 0.5 }, sourceAnchor, targetAnchor, scale, cos, sin);
		const w = Math.max(0.0001, item.w * scale);
		const h = Math.max(0.0001, item.h * scale);
		if (item.type === 'rect') return { ...item, x: clamp01(center.x - w * 0.5), y: clamp01(center.y - h * 0.5), w, h, rotation: (item.rotation ?? 0) + angleDeg };
		return { ...item, x: clamp01(center.x - w * 0.5), y: clamp01(center.y - h * 0.5), w, h };
	}
	if (item.type === 'ellipse') {
		const center = transformPointFromEdgePlacement({ x: item.cx, y: item.cy }, sourceAnchor, targetAnchor, scale, cos, sin);
		return { ...item, cx: center.x, cy: center.y, rx: Math.max(0.0001, item.rx * scale), ry: Math.max(0.0001, item.ry * scale) };
	}
	if (item.type === 'text') {
		const anchor = transformPointFromEdgePlacement({ x: item.x, y: item.y }, sourceAnchor, targetAnchor, scale, cos, sin);
		return { ...item, x: anchor.x, y: anchor.y };
	}
	if (item.type === 'polygon') {
		if (Array.isArray(item.points) && item.points.length > 0) {
			const points = transformPointArray(item.points, sourceAnchor, targetAnchor, scale, cos, sin);
			const bounds = getPointArrayBounds(points);
			const cx = bounds ? clamp01((bounds.minX + bounds.maxX) * 0.5) : item.cx;
			const cy = bounds ? clamp01((bounds.minY + bounds.maxY) * 0.5) : item.cy;
			const r = points.reduce((max, point) => Math.max(max, Math.hypot(point.x - cx, point.y - cy)), 0);
			return { ...item, points, cx, cy, r: Math.max(0.0001, r), rotation: item.rotation + angleDeg };
		}
		const center = transformPointFromEdgePlacement({ x: item.cx, y: item.cy }, sourceAnchor, targetAnchor, scale, cos, sin);
		return { ...item, cx: center.x, cy: center.y, r: Math.max(0.0001, item.r * scale), rotation: item.rotation + angleDeg };
	}
	if (item.type === 'arc' || item.type === 'pie') {
		const center = transformPointFromEdgePlacement({ x: item.cx, y: item.cy }, sourceAnchor, targetAnchor, scale, cos, sin);
		if (item.type === 'arc') {
			const control = item.controlX != null && item.controlY != null
				? transformPointFromEdgePlacement({ x: item.controlX, y: item.controlY }, sourceAnchor, targetAnchor, scale, cos, sin)
				: undefined;
			return {
				...item,
				cx: center.x,
				cy: center.y,
				rx: Math.max(0.0001, item.rx * scale),
				ry: Math.max(0.0001, item.ry * scale),
				controlX: control?.x,
				controlY: control?.y,
				startAngle: item.startAngle + angleDeg,
				endAngle: item.endAngle + angleDeg
			};
		}
		return { ...item, cx: center.x, cy: center.y, rx: Math.max(0.0001, item.rx * scale), ry: Math.max(0.0001, item.ry * scale), startAngle: item.startAngle + angleDeg, endAngle: item.endAngle + angleDeg };
	}
	if (item.type === 'clone') {
		const [src, dst] = transformPointArray([{ x: item.srcX, y: item.srcY }, { x: item.dstX, y: item.dstY }], sourceAnchor, targetAnchor, scale, cos, sin);
		return { ...item, srcX: src.x, srcY: src.y, dstX: dst.x, dstY: dst.y, radius: Math.max(0.0001, item.radius * scale) };
	}
	if (item.type === 'gradient') {
		const [start, end] = transformPointArray([{ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }], sourceAnchor, targetAnchor, scale, cos, sin);
		if (!item.clip) return { ...item, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
		const clipPoints = transformPointArray([
			{ x: item.clip.x, y: item.clip.y },
			{ x: item.clip.x + item.clip.w, y: item.clip.y },
			{ x: item.clip.x + item.clip.w, y: item.clip.y + item.clip.h },
			{ x: item.clip.x, y: item.clip.y + item.clip.h }
		], sourceAnchor, targetAnchor, scale, cos, sin);
		const bounds = getPointArrayBounds(clipPoints);
		return bounds
			? { ...item, x1: start.x, y1: start.y, x2: end.x, y2: end.y, clip: { x: bounds.minX, y: bounds.minY, w: Math.max(0.0001, bounds.maxX - bounds.minX), h: Math.max(0.0001, bounds.maxY - bounds.minY) } }
			: { ...item, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
	}
	const points = transformPointArray((item as Extract<DrawingItem, { points: PointN[] }>).points, sourceAnchor, targetAnchor, scale, cos, sin);
	return { ...item, points } as DrawingItem;
}

// 🔍 SEARCH: "library asset place items" - duplicate stored snapshot items and translate them to the requested anchor point
// CRITICAL: 1) placement must always duplicate stored items before translation 2) do-not-break rule: returned items keep fresh ids from duplicateItem()
export function placeLibraryAssetItems(asset: DrawingLibraryAssetDefinition, anchorPoint: { x: number; y: number }): DrawingItem[] {
	const duplicated = asset.snapshot.items.map((item: DrawingItem) => duplicateItem(item));
	if (duplicated.length === 0) return [];
	const bounds = getItemsBounds(duplicated);
	const sourceWidth = bounds ? Math.max(0.0001, bounds.maxX - bounds.minX) : 1;
	const sourceHeight = bounds ? Math.max(0.0001, bounds.maxY - bounds.minY) : 1;
	const widthNorm = asset.defaultSize.width && asset.defaultSize.width.unit === 'px' && asset.defaultSize.width.value > 0 ? asset.defaultSize.width.value : null;
	const heightNorm = asset.defaultSize.height && asset.defaultSize.height.unit === 'px' && asset.defaultSize.height.value > 0 ? asset.defaultSize.height.value : null;
	void sourceWidth;
	void sourceHeight;
	void widthNorm;
	void heightNorm;
	const sourceAnchor = resolveAnchorPoint(asset, duplicated);
	const dx = anchorPoint.x - sourceAnchor.x;
	const dy = anchorPoint.y - sourceAnchor.y;
	return duplicated.map((item: DrawingItem) => moveItemByDelta(item, dx, dy));
}

function resolveUniformPlacementScale(
	items: DrawingItem[],
	targetWidthNorm?: number | null,
	targetHeightNorm?: number | null
): number {
	const bounds = getItemsBounds(items);
	if (!bounds) return 1;
	const sourceWidth = Math.max(0.0001, bounds.maxX - bounds.minX);
	const sourceHeight = Math.max(0.0001, bounds.maxY - bounds.minY);
	if (targetWidthNorm && targetWidthNorm > 0) return Math.max(0.0001, targetWidthNorm / sourceWidth);
	if (targetHeightNorm && targetHeightNorm > 0) return Math.max(0.0001, targetHeightNorm / sourceHeight);
	return 1;
}

// 🔍 SEARCH: "library asset scaled place items" - apply optional proportional size overrides before translating free-place assets
// CRITICAL: 1) width override wins over height when both are supplied 2) do-not-break rule: omitted size overrides must preserve the legacy translate-only placement
export function placeSizedLibraryAssetItems(
	asset: DrawingLibraryAssetDefinition,
	anchorPoint: PointN,
	options?: { targetWidthNorm?: number | null; targetHeightNorm?: number | null }
): DrawingItem[] {
	const duplicated = asset.snapshot.items.map((item: DrawingItem) => duplicateItem(item));
	if (duplicated.length === 0) return [];
	const scale = resolveUniformPlacementScale(duplicated, options?.targetWidthNorm, options?.targetHeightNorm);
	const sourceAnchor = resolveAnchorPoint(asset, duplicated);
	const transformed = duplicated.map((item) => transformItemForEdgePlacement(item, sourceAnchor, anchorPoint, scale, 1, 0, 0));
	return transformed;
}

// 🔍 SEARCH: "library asset edge attach transform" - align stored snapshot geometry to a target edge while preserving the chosen anchor point on that edge
// CRITICAL: 1) edge-attach placement must rotate around the asset anchor, not the asset bounds origin 2) do-not-break rule: free-place placement continues using translation-only placement above
export function placeLibraryAssetItemsOnEdge(
	asset: DrawingLibraryAssetDefinition,
	targetAnchor: PointN,
	edgeStart: PointN,
	edgeEnd: PointN,
	options?: { targetWidthNorm?: number | null; targetHeightNorm?: number | null }
): DrawingItem[] {
	const duplicated = asset.snapshot.items.map((item: DrawingItem) => duplicateItem(item));
	if (duplicated.length === 0) return [];
	const sourceAnchor = resolveAnchorPoint(asset, duplicated);
	const scale = resolveUniformPlacementScale(duplicated, options?.targetWidthNorm, options?.targetHeightNorm);
	const angleRad = Math.atan2(edgeEnd.y - edgeStart.y, edgeEnd.x - edgeStart.x);
	const cos = Math.cos(angleRad);
	const sin = Math.sin(angleRad);
	const angleDeg = (angleRad * 180) / Math.PI;
	return duplicated.map((item) => transformItemForEdgePlacement(item, sourceAnchor, targetAnchor, scale, cos, sin, angleDeg));
}
