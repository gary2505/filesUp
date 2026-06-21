/**
 * FILE: src/lib/P3/Preview/drawing/tool-measure.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates MeasureItem drafts and dimension layout helpers for the Tape Measure family.
 * TRIGGER: Draw pointer down/move while tape-measure tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-measure updater → draft measure.
 * FUNCTIONS: startMeasureDraft, updateMeasureDraft, buildMeasureLayoutPx, projectDimensionOffsetHandle
 * CRITICAL:
 * - Coordinates are normalized image-local values (0..1).
 * - Shift constrains to 45° increments; angle-lock constrains to H/V only.
 */

import type { DimensionMeasureFrom, DrawStyleState, MeasureItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';
import { constrainAngle45, constrainAngle90 } from './tool-line';

export type StoredMeasureKind = 'measure' | 'dimension' | 'auto-dimensions';

export interface MeasureSourceSegment {
	itemId: string;
	edgeKey: string;
	start: PointN;
	end: PointN;
}

interface MeasureLayoutPointPx {
	x: number;
	y: number;
}

export interface MeasureLayoutPx {
	kind: StoredMeasureKind;
	anchorStartPx: MeasureLayoutPointPx;
	anchorEndPx: MeasureLayoutPointPx;
	anchorMidPx: MeasureLayoutPointPx;
	dimensionStartPx: MeasureLayoutPointPx;
	dimensionEndPx: MeasureLayoutPointPx;
	dimensionMidPx: MeasureLayoutPointPx;
	extensionStartOuterPx: MeasureLayoutPointPx;
	extensionEndOuterPx: MeasureLayoutPointPx;
	labelPx: MeasureLayoutPointPx;
	tangentPx: MeasureLayoutPointPx;
	normalPx: MeasureLayoutPointPx;
	tickDirPx: MeasureLayoutPointPx;
	lengthPx: number;
	offsetPx: number;
	tickHalfPx: number;
	extensionOvershootPx: number;
	labelGapPx: number;
	handleRadiusPx: number;
	shortSidePx: number;
}

const DIMENSION_ZERO_SNAP_PX = 4;

function safeRefLength(value: number): number {
	return Math.max(1, Number.isFinite(value) ? value : 1200);
}

function safeMeasureShortSide(refW: number, refH: number): number {
	return Math.max(1, Math.min(safeRefLength(refW), safeRefLength(refH)));
}

export function resolveMeasureKind(item: Pick<MeasureItem, 'measureKind'> | null | undefined): StoredMeasureKind {
	return item?.measureKind === 'dimension' || item?.measureKind === 'auto-dimensions'
		? item.measureKind
		: 'measure';
}

export function isDimensionMeasureItem(item: Pick<MeasureItem, 'measureKind'> | null | undefined): boolean {
	return resolveMeasureKind(item) === 'dimension';
}

export function snapDimensionOffset(offsetPx: number, strokeWidthPx = 1): number {
	return Math.abs(offsetPx) <= Math.max(DIMENSION_ZERO_SNAP_PX, strokeWidthPx * 0.85) ? 0 : offsetPx;
}

// 🔍 SEARCH: "dimension layout geometry" | "middle grip offset" - shared geometry for offsettable Dimension items.
// CRITICAL for next agent:
// 1) Anchor points (x1/y1/x2/y2) stay glued to measured geometry; only the parallel dimension line shifts.
// 2) dimensionOffset is stored normalized against the image short side so render/edit/export stay resolution-independent.
// 3) Dimension extension lines intentionally overshoot the dimension line slightly and end in one diagonal slash tick to match drafting references.
// 4) do-not-break rule: plain Measure and Auto Dimensions keep the legacy dashed measure rendering path.
export function buildMeasureLayoutPx(item: MeasureItem, refW: number, refH: number, strokeWidthPx = Math.max(1, item.width)): MeasureLayoutPx {
	const safeRefW = safeRefLength(refW);
	const safeRefH = safeRefLength(refH);
	const shortSidePx = safeMeasureShortSide(safeRefW, safeRefH);
	const anchorStartPx = { x: clamp01(item.x1) * safeRefW, y: clamp01(item.y1) * safeRefH };
	const anchorEndPx = { x: clamp01(item.x2) * safeRefW, y: clamp01(item.y2) * safeRefH };
	const dx = anchorEndPx.x - anchorStartPx.x;
	const dy = anchorEndPx.y - anchorStartPx.y;
	const lengthPx = Math.hypot(dx, dy);
	const tangentPx = lengthPx > 0.0001 ? { x: dx / lengthPx, y: dy / lengthPx } : { x: 1, y: 0 };
	const normalPx = { x: -tangentPx.y, y: tangentPx.x };
	const kind = resolveMeasureKind(item);
	const rawOffsetPx = kind === 'dimension'
		? (Number.isFinite(item.dimensionOffset) ? item.dimensionOffset! : 0) * shortSidePx
		: 0;
	const offsetPx = kind === 'dimension' ? snapDimensionOffset(rawOffsetPx, strokeWidthPx) : 0;
	const anchorMidPx = {
		x: (anchorStartPx.x + anchorEndPx.x) * 0.5,
		y: (anchorStartPx.y + anchorEndPx.y) * 0.5
	};
	const dimensionStartPx = {
		x: anchorStartPx.x + normalPx.x * offsetPx,
		y: anchorStartPx.y + normalPx.y * offsetPx
	};
	const dimensionEndPx = {
		x: anchorEndPx.x + normalPx.x * offsetPx,
		y: anchorEndPx.y + normalPx.y * offsetPx
	};
	const dimensionMidPx = {
		x: (dimensionStartPx.x + dimensionEndPx.x) * 0.5,
		y: (dimensionStartPx.y + dimensionEndPx.y) * 0.5
	};
	const tickHalfPx = kind === 'dimension' ? Math.max(6, strokeWidthPx * 3) : Math.max(3, strokeWidthPx * 2);
	const extensionDirection = kind === 'dimension' && offsetPx < 0 ? -1 : 1;
	const slashTickSeedX = tangentPx.x + normalPx.x * extensionDirection;
	const slashTickSeedY = tangentPx.y + normalPx.y * extensionDirection;
	const slashTickLength = Math.hypot(slashTickSeedX, slashTickSeedY);
	const tickDirPx = slashTickLength > 0.0001
		? { x: slashTickSeedX / slashTickLength, y: slashTickSeedY / slashTickLength }
		: tangentPx;
	const extensionOvershootPx = kind === 'dimension' ? Math.max(2, strokeWidthPx * 1.8) : 0;
	const extensionStartOuterPx = {
		x: dimensionStartPx.x + normalPx.x * extensionOvershootPx * extensionDirection,
		y: dimensionStartPx.y + normalPx.y * extensionOvershootPx * extensionDirection
	};
	const extensionEndOuterPx = {
		x: dimensionEndPx.x + normalPx.x * extensionOvershootPx * extensionDirection,
		y: dimensionEndPx.y + normalPx.y * extensionOvershootPx * extensionDirection
	};
	const labelGapPx = kind === 'dimension' ? tickHalfPx + 7 : Math.max(5, strokeWidthPx * 2 + 5);
	const labelDirection = extensionDirection;
	const labelPx = {
		x: dimensionMidPx.x + normalPx.x * labelGapPx * labelDirection,
		y: dimensionMidPx.y + normalPx.y * labelGapPx * labelDirection
	};
	return {
		kind,
		anchorStartPx,
		anchorEndPx,
		anchorMidPx,
		dimensionStartPx,
		dimensionEndPx,
		dimensionMidPx,
		extensionStartOuterPx,
		extensionEndOuterPx,
		labelPx,
		tangentPx,
		normalPx,
		tickDirPx,
		lengthPx,
		offsetPx,
		tickHalfPx,
		extensionOvershootPx,
		labelGapPx,
		handleRadiusPx: kind === 'dimension' ? Math.max(7, strokeWidthPx * 2.3) : 0,
		shortSidePx
	};
}

export function projectDimensionOffsetHandle(item: MeasureItem, point: PointN, refW: number, refH: number, strokeWidthPx = Math.max(1, item.width)): number {
	const layout = buildMeasureLayoutPx(item, refW, refH, strokeWidthPx);
	const safeRefW = safeRefLength(refW);
	const safeRefH = safeRefLength(refH);
	const handlePx = { x: clamp01(point.x) * safeRefW, y: clamp01(point.y) * safeRefH };
	const rawOffsetPx =
		(handlePx.x - layout.anchorMidPx.x) * layout.normalPx.x +
		(handlePx.y - layout.anchorMidPx.y) * layout.normalPx.y;
	return snapDimensionOffset(rawOffsetPx, strokeWidthPx) / layout.shortSidePx;
}


// 🔍 SEARCH: "dimension draft source segment" | "snapped edge dimension start" - locks a new Dimension draft to an existing measured side while the pointer only controls offset.
// CRITICAL for next agent:
// 1) When sourceSegment exists, x1/y1/x2/y2 must be the measured edge endpoints, not the raw click point.
// 2) Source ids/keys persist on the draft so duplicate dimensions for the same side can be detected before commit.

// 3) measureFrom metadata must persist on dimension-like drafts so UI defaults survive through staged placement + commit.
// 4) do-not-break rule: Measure and Auto Dimensions keep the legacy free-start draft behavior.
export function startMeasureDraft(
	point: PointN,
	style: DrawStyleState,
	measureKind: StoredMeasureKind = 'measure',
	options: {
		sourceSegment?: MeasureSourceSegment | null;
		measureFrom?: DimensionMeasureFrom;
	} = {}
): MeasureItem {
	const sourceSegment = options.sourceSegment;
	const measureFrom = options.measureFrom === 'inner-face' || options.measureFrom === 'outer-face'
		? options.measureFrom
		: 'centerline';
	const lockedDimensionSource = measureKind === 'dimension' && sourceSegment
		? {
			x1: clamp01(sourceSegment.start.x),
			y1: clamp01(sourceSegment.start.y),
			x2: clamp01(sourceSegment.end.x),
			y2: clamp01(sourceSegment.end.y),
			dimensionSourceItemId: sourceSegment.itemId,
			dimensionSourceEdgeKey: sourceSegment.edgeKey
		}
		: null;
	return {
		id: createId('measure'),
		type: 'measure',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		x1: lockedDimensionSource?.x1 ?? clamp01(point.x),
		y1: lockedDimensionSource?.y1 ?? clamp01(point.y),
		x2: lockedDimensionSource?.x2 ?? clamp01(point.x),
		y2: lockedDimensionSource?.y2 ?? clamp01(point.y),
		measureKind,
		...((measureKind === 'dimension' || measureKind === 'auto-dimensions') ? { measureFrom } : {}),
		...(lockedDimensionSource
			? {
				dimensionSourceItemId: lockedDimensionSource.dimensionSourceItemId,
				dimensionSourceEdgeKey: lockedDimensionSource.dimensionSourceEdgeKey
			}
			: {}),
		...(measureKind === 'dimension' ? { dimensionOffset: 0 } : {})
	};
}


// 🔍 SEARCH: "dimension draft offset update" | "measured edge locked draft" - locked Dimension drafts drag by offset instead of rewriting their measured anchors.
// CRITICAL for next agent:
// 1) If a Dimension draft has source metadata, x1/y1/x2/y2 stay fixed to the measured side.
// 2) Pointer movement updates only dimensionOffset so the dimension line slides parallel to the source edge.
// 3) do-not-break rule: unlocked Measure drafts still use the legacy shift/angle-lock endpoint update flow.
export function updateMeasureDraft(measure: MeasureItem, point: PointN, shift: boolean, angleLock = false, refW = 1200, refH = 1200): MeasureItem {
	if (isDimensionMeasureItem(measure) && measure.dimensionSourceItemId && measure.dimensionSourceEdgeKey) {
		return {
			...measure,
			dimensionOffset: projectDimensionOffsetHandle(measure, point, refW, refH, Math.max(1, measure.width))
		};
	}
	const start = { x: measure.x1, y: measure.y1 };
	const next = angleLock
		? constrainAngle90(start, point)
		: shift
			? constrainAngle45(start, point)
			: point;
	return {
		...measure,
		x2: clamp01(next.x),
		y2: clamp01(next.y)
	};
}
