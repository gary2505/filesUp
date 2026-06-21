/**
 * FILE: src/lib/P3/Preview/drawing/drawing-model.ts
 * USED BY: drawing-controller.svelte.ts, drawing-canvas.svelte, drawing-toolbar.svelte, drawing-properties.svelte, tool-*.ts
 * PURPOSE: Defines serializable drawing item/tool/state types for V1 SVG overlay annotations.
 * TRIGGER: Imported by drawing controller/tools/components during draw mode.
 * EVENT FLOW: UI pointer/keys → controller → tool builders → DrawingItem[] → SVG render.
 * FUNCTIONS: createId, clamp01, clampOpacity, clampWidth, clampFontSize
 * CRITICAL:
 * - All coordinates are normalized image-local (0..1), not screen pixels.
 * - Types remain serializable/plain objects only.
 * - Keep V1 focused on overlay drawing only (non-destructive).
 */

export type DrawingTool = 'select' | 'select-area' | 'move' | 'brush' | 'pen' | 'eraser' | 'line' | 'offset' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'picker' | 'fill-bucket' | 'straighten' | 'dashed-line' | 'double-arrow' | 'rotated-rect' | 'polygon' | 'arc' | 'pie' | 'lasso' | 'ruler' | 'tape-measure' | 'blur' | 'vector-annotations' | 'bezier' | 'node-edit' | 'selection-mask' | 'smudge' | 'heal' | 'clone' | 'layer-draw' | 'wall';

export interface PointN {
	x: number;
	y: number;
}

export type StrokeAlign = 'center' | 'inside' | 'outside';

// 🔍 SEARCH: "integer geometry policy" | "normalized coords"
// CRITICAL for next agent:
// 1) PointN is intentionally normalized float space (0..1), not integer image px.
// 2) If integer geometry is required, quantize at controller input/commit boundaries using current image size.
// 3) Integer endpoints + exact integer Euclidean length cannot be guaranteed simultaneously for arbitrary angles.
// 4) do-not-break rule: keep serialized document coords normalized; avoid storing raw display px.

// 🔍 SEARCH: "selection state" | "history commit" - clip metadata for bitmap eraser ops persisted across undo/export
// CRITICAL for next agent:
// 1) Clip coordinates remain normalized [0..1] to stay resolution-independent.
// 2) Mode + parts are optional for backward compatibility with existing ops.
// 3) do-not-break rule: missing clip fields must preserve full-canvas behavior.
export type BitmapEraseClipMode = 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand';

export interface BitmapEraseClipPart {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

/** Background/pixel eraser stroke sampled in normalized image coordinates. */
export interface BitmapEraseStrokeOp {
	kind: 'stroke';
	points: PointN[];
	width: number;
	hardness: number;
	opacity: number;
	clipMode?: BitmapEraseClipMode;
	clipParts?: BitmapEraseClipPart[];
}

/** Magic eraser click operation with tolerance-based color matching. */
export interface BitmapEraseMagicOp {
	kind: 'magic';
	x: number;
	y: number;
	tolerance: number;
	contiguous: boolean;
	opacity: number;
	clipMode?: BitmapEraseClipMode;
	clipParts?: BitmapEraseClipPart[];
}

export type BitmapEraseOp = BitmapEraseStrokeOp | BitmapEraseMagicOp;

export interface DrawingBaseItem {
	id: string;
	type: 'stroke' | 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'polygon' | 'arc' | 'pie' | 'ruler' | 'measure' | 'blur' | 'bezier' | 'mask' | 'heal-region' | 'clone' | 'smudge-stroke' | 'gradient' | 'wall';
	color: string;
	width: number;
	opacity: number;
	depth?: number;
	createdAt: number;
}

export interface StrokeItem extends DrawingBaseItem {
	type: 'stroke';
	points: PointN[];
	closed?: boolean;
	hardness?: number; // 0-1, 1 = hard edge, <1 = soft/blurred
}

export interface PenItem extends DrawingBaseItem {
	type: 'pen';
	points: PointN[];
}

export interface LineItem extends DrawingBaseItem {
	type: 'line';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	points?: PointN[];
	endShape?: 'flat' | 'round';
	dash?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	shadowCell?: number; // 0..8 in 3x3 grid; 4 = center/off
}

export interface ArrowItem extends DrawingBaseItem {
	type: 'arrow';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	arrowHead: boolean;
	startHead?: boolean;
	shadowCell?: number; // 0..8 in 3x3 grid; 4 = center/off
}

export interface RectItem extends DrawingBaseItem {
	type: 'rect';
	x: number;
	y: number;
	w: number;
	h: number;
	dash?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	filled?: boolean;
	fillColor?: string;
	shadowCell?: number; // 0..8 in 3x3 grid; 4 = center/off
	rotation?: number; // degrees, 0 = no rotation
	strokeAlign?: StrokeAlign;
	cornerRadius?: number; // 0 or undefined = sharp corners; >0 = rounded
}

export interface EllipseItem extends DrawingBaseItem {
	type: 'ellipse';
	cx: number;
	cy: number;
	rx: number;
	ry: number;
	rotation?: number;
	dash?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	filled?: boolean;
	fillColor?: string;
	strokeAlign?: StrokeAlign;
	shadowCell?: number; // 0..8 in 3x3 grid; 4 = center/off
}

export interface TextItem extends DrawingBaseItem {
	type: 'text';
	x: number;
	y: number;
	text: string;
	fontSize: number;
	background?: boolean;  // render with a filled rect behind the text
	bgColor?: string;      // background rect fill (default semi-transparent white)
	// � CHANGED: 2026-06-08 00:00 — add rich text style fields for WYSIWYG text popup
	// 🔍 SEARCH: "drawing text rich style" - font family, bold, italic, underline, strikethrough, align, lineHeight, letterSpacing
	fontFamily?: string;
	fontBold?: boolean;
	fontItalic?: boolean;
	fontUnderline?: boolean;
	fontStrikethrough?: boolean;
	textAlign?: 'left' | 'center' | 'right' | 'justify';
	lineHeight?: number;
	letterSpacing?: number;
	// �🔍 SEARCH: "auto dimension label metadata" | "linked room size label" - keeps the centered inside-size label attached to its generating auto-dimension target.
	// CRITICAL for next agent:
	// 1) Metadata is lightweight/top-level only; do not wrap auto-dimension sets in GroupItem because hit-testing/selection works on top-level items.
	// 2) `autoDimensionTargetItemId` always points at the semantic room/closed-shape target that owns the set.
	// 3) do-not-break rule: plain text annotations must continue to ignore these fields when absent.
	autoDimensionSetId?: string;
	autoDimensionRole?: AutoDimensionMemberRole;
	autoDimensionTargetItemId?: string;
}

export interface GroupItem {
	id: string;
	type: 'group';
	children: DrawingItem[];
	createdAt: number;
}

export interface PolygonItem extends DrawingBaseItem {
	type: 'polygon';
	cx: number;
	cy: number;
	r: number;
	sides: number;
	rotation: number; // offset in degrees
	dash?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	points?: PointN[]; // free mode: explicit polygon vertices
	cornerRadius?: number; // normalized ratio, 0..0.5
	filled?: boolean;
	fillColor?: string;
	strokeAlign?: StrokeAlign;
	shadowCell?: number; // 0..8 in 3x3 grid; 4 = center/off
}

export interface ArcItem extends DrawingBaseItem {
	type: 'arc';
	cx: number;
	cy: number;
	rx: number;
	ry: number;
	controlX?: number;
	controlY?: number;
	startAngle: number; // degrees
	endAngle: number;   // degrees, clockwise from 3 o'clock
}

export interface PieItem extends DrawingBaseItem {
	type: 'pie';
	cx: number;
	cy: number;
	rx: number;
	ry: number;
	startAngle: number;
	endAngle: number;
	filled?: boolean;
	fillColor?: string;
}

/** Dimension-annotation line with perpendicular endpoint ticks and a distance label. */
export interface RulerItem extends DrawingBaseItem {
	type: 'ruler';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

/** Tape-measure distance annotation: dashed measure line or offsettable dimension annotation. */
// 🔍 SEARCH: "dimension measure from" | "inner outer face dimension" - persisted face-reference mode for dimension-like annotations.
// CRITICAL for next agent:
// 1) Generic stroke-only shapes default to centerline / center path.
// 2) Room dimensions default to inner face; overall exterior dimensions default to outer face.
// 3) Wall layout dimensions must stay on one consistent wall face.
// 4) do-not-break rule: persist the chosen mode on MeasureItem even before geometry-specific face projection is implemented.
export type DimensionMeasureFrom = 'centerline' | 'inner-face' | 'outer-face';

// 🔍 SEARCH: "auto dimension role" | "linked auto-dimension members" - stable role keys for the generated 4-side set + inside label.
// CRITICAL for next agent:
// 1) Keep roles stable so target refresh can preserve existing ids/offsets per side.
// 2) `label` is the centered inside-size text item; the other roles are the 4 outside dimension members.
// 3) do-not-break rule: this metadata augments normal items; rendering still uses the existing item types.
export type AutoDimensionMemberRole = 'top' | 'bottom' | 'left' | 'right' | 'label';

export interface MeasureItem extends DrawingBaseItem {
	type: 'measure';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	measureKind?: 'measure' | 'dimension' | 'auto-dimensions';
	measureFrom?: DimensionMeasureFrom;
	dimensionOffset?: number; // normalized against image short side; used only by measureKind='dimension'
	dimensionSourceItemId?: string;
	dimensionSourceEdgeKey?: string;
	// 🔍 SEARCH: "auto dimension member metadata" | "linked exterior dimension set" - links a generated dimension member back to its owning auto-dimension target.
	// CRITICAL for next agent:
	// 1) These fields identify set membership only; the item still renders/edits exactly like a normal Dimension item.
	// 2) `autoDimensionTargetItemId` is the semantic owner used for regeneration when the target geometry changes.
	// 3) do-not-break rule: manual Measure/Dimension items must continue to behave normally when metadata is absent.
	autoDimensionSetId?: string;
	autoDimensionRole?: AutoDimensionMemberRole;
	autoDimensionTargetItemId?: string;
}

/** Cubic Bezier curve with two anchor points and two control handles (auto-bow on creation; editable via node-edit tool). */
export interface BezierItem extends DrawingBaseItem {
	type: 'bezier';
	x1: number; y1: number;   // start anchor
	cp1x: number; cp1y: number; // control point near x1
	cp2x: number; cp2y: number; // control point near x2
	x2: number; y2: number;   // end anchor
}

/** Blur-region overlay: marks a rectangular area for Gaussian blur. Stored as intent for export-time processing; renders as a frosted overlay in the SVG view. */
export interface BlurItem extends DrawingBaseItem {
	type: 'blur';
	x: number;
	y: number;
	w: number;
	h: number;
	blurAmount: number; // Gaussian sigma in SVG px (non-normalized)
}

/** Freehand selection mask: closed polygon painted over the image. Intent annotation for export-time masking. */
export interface MaskItem extends DrawingBaseItem {
	type: 'mask';
	points: PointN[];
}

/** Heal-region overlay: marks a rectangular area for content-aware healing. Intent annotation for export-time processing. */
export interface HealRegionItem extends DrawingBaseItem {
	type: 'heal-region';
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Clone stamp overlay: src circle → dst circle drag. Intent annotation showing source/destination for export-time cloning. */
export interface CloneItem extends DrawingBaseItem {
	type: 'clone';
	srcX: number;
	srcY: number;
	dstX: number;
	dstY: number;
	radius: number; // normalized brush radius
}

/** Smudge stroke overlay: freehand path indicating a smear direction. Intent annotation for export-time smudge processing. */
export interface SmudgeStrokeItem extends DrawingBaseItem {
	type: 'smudge-stroke';
	points: PointN[];
}

export type GradientType = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';

/** Gradient overlay item: full-canvas linear or radial gradient drawn from start to end point. */
export interface GradientItem extends DrawingBaseItem {
	type: 'gradient';
	x1: number; y1: number;  // start point (normalized 0..1)
	x2: number; y2: number;  // end / outer-edge point (normalized 0..1)
	colorFrom: string;       // foreground hex (strokeColor at time of draw)
	colorTo: string;         // background hex (fillColor at time of draw)
	gradientType: GradientType;
	reverse: boolean;
	/** Midpoint along the gradient axis (0..1). 0.5 = centered transition. */
	midpoint?: number;
	/** Dither hint (renderer-level approximation) to reduce visible banding. */
	dither?: boolean;
	/** Optional clipping rect for selection-only gradients. */
	clip?: { x: number; y: number; w: number; h: number };
}

export interface WallItem extends DrawingBaseItem {
	type: 'wall';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	thickness: number;
	dash?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	filled?: boolean;
	fillColor?: string;
	snap90?: boolean;
	autoJoin?: boolean;
	cornerType?: 'miter' | 'bevel' | 'round';
	showCenterline?: boolean;
	lengthLabel?: boolean;
}

export type DrawingItem = StrokeItem | PenItem | LineItem | ArrowItem | RectItem | EllipseItem | TextItem | GroupItem | PolygonItem | ArcItem | PieItem | RulerItem | MeasureItem | BlurItem | BezierItem | MaskItem | HealRegionItem | CloneItem | SmudgeStrokeItem | GradientItem | WallItem;

export interface DrawStyleState {
	strokeColor: string;
	fillColor: string;
	strokeWidth: number;
	opacity: number;
	fontSize: number;
	arrowHead: boolean;
	fillEnabled: boolean;
	brushHardness: number;          // 0-1, 1 = hard, default
	brushFlow: number;              // 0.05-1, flow (paint amount per mark)
	brushSpacing: number;
	brushSmoothing: number;
	activeBrushSubtool: 'brush' | 'pencil' | 'marker' | 'color-replacement';
	activeRetouchSubtool: 'spot-healing-brush' | 'healing-brush' | 'magic-replace' | 'patch' | 'red-eye' | 'content-aware-move' | 'clone-tool' | 'blur' | 'sharpen' | 'smudge' | 'dodge' | 'burn' | 'sponge';
	colorReplaceTolerance: number;
	colorReplaceSampling: 'continuous' | 'once' | 'background-swatch';
	colorReplaceLimits: 'contiguous' | 'discontiguous';
	retouchStrength: number;
	retouchExposure: number;
	retouchFlow: number;
	retouchSampleAllLayers: boolean;
	retouchSampleSource: 'current-layer' | 'all-layers';
	retouchStructure: number;
	retouchColorBlend: number;
	retouchMode: 'content-aware' | 'source' | 'destination' | 'replace' | 'move' | 'extend' | 'saturate' | 'desaturate' | 'shadows' | 'midtones' | 'highlights';
	strokeAlign: StrokeAlign;
	cornerRadius: number;           // percent scale (0..50)
	rectShadowCell: number;         // 0..8 in 3x3 grid; 4 = center/off
	lineEndShape: 'flat' | 'round';
}

export function createId(prefix = 'draw'): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** RGB color components, each 0–255. */
export type Rgb = { r: number; g: number; b: number };

/** Parse a CSS hex color string (3-digit or 6-digit, with or without #) to Rgb. */
export function hexToRgb(h: string): Rgb {
	const v = h.replace('#', '');
	if (v.length === 3) {
		return { r: parseInt(v[0] + v[0], 16) || 0, g: parseInt(v[1] + v[1], 16) || 0, b: parseInt(v[2] + v[2], 16) || 0 };
	}
	return { r: parseInt(v.slice(0, 2), 16) || 0, g: parseInt(v.slice(2, 4), 16) || 0, b: parseInt(v.slice(4, 6), 16) || 0 };
}

/** Euclidean RGB distance between two Rgb values. Returns 0–441. */
export function colorDistance(a: Rgb, b: Rgb): number {
	const dr = a.r - b.r;
	const dg = a.g - b.g;
	const db = a.b - b.b;
	return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Returns true if pixel's color is within tolerance of target. */
export function matchesTolerance(target: Rgb, pixel: Rgb, tolerance: number): boolean {
	return colorDistance(target, pixel) <= tolerance;
}

/** Euclidean RGB distance between two CSS hex colors. Returns 0–441. */
export function fillColorDistance(hexA: string, hexB: string): number {
	return colorDistance(hexToRgb(hexA), hexToRgb(hexB));
}

export function clamp01(v: number): number {
	return Math.max(0, Math.min(1, v));
}

export function clampOpacity(v: number): number {
	return Math.max(0.05, Math.min(1, v));
}

export function clampWidth(v: number): number {
	return Math.max(1, Math.min(64, Math.round(v)));
}

export function clampFontSize(v: number): number {
	return Math.max(8, Math.min(96, Math.round(v)));
}
