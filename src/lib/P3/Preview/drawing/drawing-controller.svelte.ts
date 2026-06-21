// Type guards for runtime narrowing
function isRectItem(item: DrawingItem): item is RectItem {
	return item.type === 'rect';
}
function isEllipseItem(item: DrawingItem): item is EllipseItem {
	return item.type === 'ellipse';
}
/**
 * FILE: src/lib/P3/Preview/drawing/drawing-controller.svelte.ts
 * USED BY: P3-preview.svelte, drawing-canvas.svelte, drawing-toolbar.svelte, drawing-properties.svelte, drawing-shortcuts.ts
 * PURPOSE: Central draw-mode state/controller for non-destructive SVG annotation overlay in preview.
 * TRIGGER: Draw mode enabled in preview; pointer/keyboard events call controller methods.
 * EVENT FLOW: toolbar/shortcuts/pointer → DrawingController → layers/items/history/draft → SVG overlay render.
 * FUNCTIONS: setTool, setStrokeColor, setFillColor, setWidth, setOpacity, beginDraw, updateDraw, commitDraw, cancelDraw, commitText, undo, redo, clear, mapClientToLocal, addLayer, removeLayer, renameLayer, toggleLayerVisibility, toggleLayerLock, setActiveLayer, reorderLayer, moveItemsToLayer, duplicateLayer, mergeLayers, flattenAllLayers
 * CRITICAL:
 * - Draw mode is image-only and mutually exclusive with other edit interactions.
 * - Coordinates are normalized to current displayed image bounds.
 * - Internal model is multi-layer (layers[] + activeLayerId); items getter/setter proxies to active layer.
 * - Undo/redo snapshots full layers[] state for correct multi-layer undo.
 */

import {
	clamp01,
	clampFontSize,
	clampOpacity,
	clampWidth,
	colorDistance,
	createId,
	fillColorDistance,
	hexToRgb,
	matchesTolerance,
	type AutoDimensionMemberRole,
	type BitmapEraseOp,
	type BitmapEraseClipMode,
	type BitmapEraseClipPart,
	type CloneItem,
	type DrawStyleState,
	type DimensionMeasureFrom,
	type DrawingItem,
	type DrawingTool,
	type EllipseItem,
	type GradientItem,
	type GradientType,
	type GroupItem,
	type HealRegionItem,
	type LineItem,
	type ArrowItem,
	type MaskItem,
	type PointN,
	type PolygonItem,
	type PieItem,
	type RectItem,
	type RulerItem,
	type Rgb,
	type MeasureItem,
	type SmudgeStrokeItem,
	type StrokeItem,
	type TextItem,
	type BezierItem,
	type WallItem
} from './drawing-model';
import type { Document3DCameraPreset, Document3DCameraState, Document3DExtrudeState, Document3DSelectionMode, Document3DSelectionState, DocumentActiveEditPlane, DocumentBaseContent, DocumentBaseContentKind, DocumentLayer, DocumentStyleDefaults, DocumentViewState, DocumentWorkspaceState, FilesUpDocument } from './document-model';
import { createDefaultLayer } from './document-model';
import { DrawingHistory } from './drawing-history.svelte';
import { startLineDraft, updateLineDraft, constrainAngle45, constrainAngle90, constrainAngleN } from './tools/tool-line';
import { startArrowDraft, updateArrowDraft } from './tools/tool-arrow';
import { startRectDraft, updateRectDraft } from './tools/tool-rect';
import { startEllipseDraft, updateEllipseDraft } from './tools/tool-ellipse';
import { startBrushDraft, extendBrushDraft } from './tools/tool-brush';
import { startPenDraft, extendPenDraft } from './tools/tool-pen';
import { startPolygonDraft, updatePolygonDraft } from './tools/tool-polygon';
import { startArcDraft, updateArcDraft, startPieDraft, updatePieDraft } from './tools/tool-arc';
import { startRulerDraft, updateRulerDraft } from './tools/tool-ruler';
import { startMeasureDraft, updateMeasureDraft, buildMeasureLayoutPx, isDimensionMeasureItem, projectDimensionOffsetHandle, type MeasureSourceSegment, type StoredMeasureKind } from './tools/tool-measure';
import { startBlurDraft, updateBlurDraft } from './tools/tool-blur-region';
import { startBezierDraft, updateBezierDraft } from './tools/tool-bezier';
import { startMaskDraft, extendMaskDraft } from './tools/tool-mask';
import { startHealDraft, updateHealDraft } from './tools/tool-heal-region';
import { startCloneDraft, updateCloneDraft } from './tools/tool-clone';
import { eraseAtPointWithMode, isPointOnItem, type EraserMode, type EraserResolvedTarget } from './tools/tool-eraser';
import { createTextItem } from './tools/tool-text';
import { BRUSH_PRESETS, type BrushPresetId } from './tools/brush-presets';
import { normalizeBitmapEraseOps } from './tools/bitmap-erase';
import { llog } from '$lib/system/logging/llog';
import {
	duplicateItem,
	editItemByHandle,
	getItemSnapBounds,
	getMultiItemSnapBounds,
	isClosedLoopValid,
	isItemFullyInMarquee,
	getItemBounds,
	hitSelectionHandle,
	isItemInLasso,
	isItemInMarquee,
	moveItemByDelta,
	normalizeClosedLoopPoints,
	type ItemBounds,
	type SelectionHandleKey
} from './drawing-selection';
import { SmartGuidesController } from './smart-guides-controller.svelte';
import type { SmartGuideBounds } from './smart-guides-math';
import { LOCAL_SMART_FILL_BACKEND } from './smart-fill-backend';
import type { DrawingControllerDocumentSnapshot } from './document-serialize';
import { snapshotToDocument } from './document-serialize';
import {
	DEFAULT_3D_CAMERA_STATE,
	focus3DCameraAt,
	normalizeWorkspaceCamera3DState,
	orbit3DCameraBy,
	pan3DCameraBy,
	with3DCameraPreset,
	with3DCameraProjection,
	zoom3DCameraBy
} from './workspace-3d-camera';
import {
	DEFAULT_3D_SELECTION_STATE,
	clear3DSelectionState,
	normalizeWorkspace3DSelectionState,
	with3DBodySelection,
	with3DProfileSelection,
	with3DSelectionMode
} from './workspace-3d-selection';
import {
	DEFAULT_3D_EXTRUDE_STATE,
	cancel3DExtrudePreview,
	commit3DExtrudePreview,
	normalizeWorkspace3DExtrudeState,
	start3DExtrudePreview,
	with3DExtrudeDepth
} from './workspace-3d-extrude';
import {
	normalizeWorkspace3DBodyTransforms,
	reset3DBodyTransforms,
	rotate3DBodiesBy,
	translate3DBodiesBy
} from './workspace-3d-transform';
import {
	buildCanonicalChainDraftLine,
	buildNodeAwareOffsetLineDraft,
	buildFaceLoopPointsFromChain,
	findNearestSegmentPoint,
	insertAnchorIntoPathPoints,
	isNearlyAxisAlignedLoop,
	projectPointToSegment
} from './polyline';
import { BUILT_IN_DRAWING_LIBRARY_IDS, createDefaultDrawingLibraryState, createDimensionValue, createEmptyCustomDrawingLibrary } from './library-assets/library-asset-defaults';
import { createDrawingLibraryPlacementSession } from './library-assets/library-asset-placement';
import { loadDrawingLibraryState, saveDrawingLibraryState } from './library-assets/library-asset-service';
import { createLibraryAssetFromItems, placeLibraryAssetItemsOnEdge, placeSizedLibraryAssetItems } from './library-assets/library-asset-snapshot';
import type { DrawingLibraryAssetDefinition, DrawingLibraryCategory, DrawingLibraryDefinition, DrawingLibraryPlacementSession, DrawingLibraryState } from './library-assets/library-asset-types';
import {
	collectStraightWallEdgeIds,
	resolveSelectionClickPolicy,
	resolveSelectionClickTarget,
	type SelectionClickPolicy,
	type SelectionClickTarget,
	type SegmentEdgeSnapshot
} from './selection-click';
import { drawing } from '$lib/settings/registry';

export interface ItemLayerHit {
	itemId: string;
	item: DrawingItem;
	layerId: string;
	layerName: string;
	layerLocked: boolean;
}

export interface WorkspaceGuide {
	axis: 'x' | 'y';
	pos: number;
	locked?: boolean;
}

export interface DrawModifiers {
	shift?: boolean;
	alt?: boolean;
	ctrl?: boolean;
	meta?: boolean;
	clickCount?: number;
	lineChainRearm?: boolean;
}

export type EditableEndpointKey = 'start' | 'end';

interface EndpointEditState {
	itemId: string;
	endpoint: EditableEndpointKey;
}

export interface ActiveEndpointEditInfo {
	itemId: string;
	endpoint: EditableEndpointKey;
	point: PointN;
	itemType: 'line' | 'arrow' | 'wall' | 'stroke';
}

export interface LineContinuationEndpointCandidate extends ActiveEndpointEditInfo {
	dist: number;
	oppositePoint?: PointN;
}

interface ShapeContinuationState {
	itemId: string;
	point: PointN;
	oppositePoint: PointN | null;
}

interface TemporaryCrossToolEditState {
	sourceTool: DrawingTool;
	mode: 'shape' | 'line';
	itemId: string;
}

type OffsetSourceItem = LineItem | ArrowItem | WallItem | RulerItem | MeasureItem;

interface OffsetDraftState {
	sourceItemId: string;
	sign: 1 | -1;
}

type DimensionSnapKind = 'endpoint' | 'corner' | 'midpoint' | 'center' | 'intersection' | 'node';

interface DimensionSnapCandidate {
	point: PointN;
	kind: DimensionSnapKind;
}

interface AutoDimensionResolvedTarget {
	itemId: string;
	item: RectItem | PolygonItem;
	innerBounds: ItemBounds;
	outerBounds: ItemBounds;
}

interface AutoDimensionSetMembers {
	top: MeasureItem | null;
	bottom: MeasureItem | null;
	left: MeasureItem | null;
	right: MeasureItem | null;
	label: TextItem | null;
}

type PolylineFacePolygon = PolygonItem & { filled: true; points: PointN[] };

type AutoDimensionManagedItem = (MeasureItem | TextItem) & {
	autoDimensionSetId: string;
	autoDimensionTargetItemId: string;
};

type SelectionInteraction =
	| { mode: 'none' }
	| { mode: 'move'; itemIds: string[]; startPoint: PointN; moved: boolean; isDuplicate: boolean }
	| { mode: 'move-area'; startPoint: PointN; moved: boolean }
	| { mode: 'handle-area'; handle: 'left' | 'right' | 'top' | 'bottom' | 'nw' | 'ne' | 'sw' | 'se' }
	| { mode: 'handle'; itemId: string; handle: SelectionHandleKey }
	| { mode: 'marquee'; startPoint: PointN; currentPoint: PointN; setMode: SelectionSetMode; target: 'objects' | 'area'; baseSelectionIds: string[]; baseSelectionArea: ActiveAreaSelection | null };

type SelectionSetMode = 'replace' | 'add' | 'subtract' | 'intersect';

export type AreaSelectionMode = 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand';
export type BrushSubtool = 'brush' | 'pencil' | 'marker' | 'color-replacement';
export type LineSubtool = 'line' | 'double-line' | 'arc' | 'bezier';
export type MeasureSubtool = 'measure' | 'dimension' | 'auto-dimensions' | 'guide-lines' | 'guide-point';
export type ColorReplaceSampling = 'continuous' | 'once' | 'background-swatch';
export type ColorReplaceLimits = 'contiguous' | 'discontiguous';
export type RetouchSubtool =
	| 'spot-healing-brush'
	| 'healing-brush'
	| 'magic-replace'
	| 'patch'
	| 'red-eye'
	| 'content-aware-move'
	| 'clone-tool'
	| 'blur'
	| 'sharpen'
	| 'smudge'
	| 'dodge'
	| 'burn'
	| 'sponge';

export interface ActiveAreaSelection {
	mode: AreaSelectionMode;
	bounds: ItemBounds;
	parts: ItemBounds[];
}

export type ObjectSelectHaloStyle =
	| 'solid'
	| 'dashed'
	| 'doted'
	| 'moving-outline'
	| 'animated-dashed'
	| 'glow-pulse'
	| 'marching'
	| 'wave';

interface ToolSessionState {
	style: DrawStyleState;
	lineStyle: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	activeLineSubtool: LineSubtool;
	activeMeasureSubtool: MeasureSubtool;
	dimensionMeasureFrom: DimensionMeasureFrom;
	measureReadoutPosition: 'near-cursor' | 'status-bar' | 'both';
	measureContinuous: boolean;
	measureShowDeltas: boolean;
	measureScaleByReference: boolean;
	offsetDistancePx: number;
	wallThicknessPx: number;
	wallSnap90: boolean;
	wallAutoJoin: boolean;
	wallCornerType: 'miter' | 'bevel' | 'round';
	wallShowCenterline: boolean;
	wallLengthLabel: boolean;
	angleSnapStep: 0 | 15 | 30 | 45 | 60 | 90;
	lengthSnapStep: 0 | 50 | 100 | 200;
	disableAllSnap: boolean;
	lineEndpointTolerancePx: number;
	activeShapeSubtool: 'rect' | 'rounded-rect' | 'ellipse' | 'polygon' | 'wall';
	textMode: 'text' | 'vector-annotation';
	penMode: 'pen' | 'bezier' | 'arc' | 'pie';
	eraserMode: EraserMode;
	eraserHardness: number;
	eraserTolerance: number;
	eraserMagicContiguous: boolean;
	eraserMagicAntiAlias: boolean;
	eraserMagicSampleAllLayers: boolean;
	eraserSegmentAffectedTarget: 'path' | 'stroke' | 'polygon-edge';
	eraserSegmentAutoCloseShape: boolean;
	eraserSegmentKeepFillAfterCut: boolean;
	eraserSegmentSnapToNode: boolean;
	eraserSegmentPreviewHighlight: boolean;
	eraserPointTypeFilter: 'corner' | 'smooth' | 'any';
	eraserPointAutoReconnect: boolean;
	eraserPointKeepShapeClosed: boolean;
	eraserPointSnapToNode: boolean;
	eraserPointPreviewHighlight: boolean;
	polygonSides: number;
	polygonMode: 'regular' | 'free';
	polygonSnapEnabled: boolean;
	polygonRotationLocked: boolean;
	fillTolerance: number;
	fillContiguous: boolean;
	fillAllLayers: boolean;
	wandAntiAlias: boolean;
	fillDiagonalNeighbors: boolean;
	fillAlphaAware: boolean;
	fillPreviewEnabled: boolean;
	fillSelectionOnly: boolean;
	fillMode: 'bucket' | 'gradient' | 'smart';
	gradientType: GradientType;
	gradientReverse: boolean;
	gradientDither: boolean;
	gradientMidpoint: number;
}

export class DrawingController {
	/**
	 * Select all sides and fill the face (polygon) if a face/shape object was created.
	 * Sets fillEnabled and fillColor for the polygon, and selects all its sides.
	 * Default fill color is #E5E5E5 if not set.
	 */
	selectAndFillFacePolygon(defaultFillColor: string = '#E5E5E5'): void {
		// Find the first filled polygon (face object)
		const face = this.items.find(item => item.type === 'polygon' && (item as any).filled);
		if (!face) return;
		// Select the face object
		this.selectedItemIds = [face.id];
		// Update fillEnabled and fillColor if not set
		if (!(face as any).fillEnabled || !(face as any).fillColor || (face as any).fillColor === '#00000000') {
			this.history.push(this.layers);
			this.mapSelectedItemsInLayers((item) => {
				if (item.id === face.id && item.type === 'polygon') {
					return { ...item, filled: true, fillColor: defaultFillColor };
				}
				return item;
			});
		}
		this.savePrefs();
	}

	/**
	 * Update the fill color of the selected object(s) if user changes the fill color.
	 * Only updates polygons (face/shape objects).
	 */
	updateSelectedObjectFillColor(newFillColor: string): void {
		if (this.selectedItemIds.length === 0 || this.isPropertyLocked) return;
		this.history.push(this.layers);
		this.mapSelectedItemsInLayers((item) => {
			if (['rect', 'ellipse', 'polygon', 'rounded-rect'].includes(item.type) && this.selectedItemIds.includes(item.id)) {
				return { ...item, filled: true, fillColor: newFillColor };
			}
			return item;
		});
		this.savePrefs();
	}

	// 🔍 SEARCH: "hasLineFace" | "polyline shape fill" - detects filled polygon face from closed polyline loop
	// CRITICAL for next agent:
	// 1) Must check ALL layers, not just active layer — face may be on any layer.
	// 2) A filled polygon (filled:true) in any layer counts as a face for line-tool fill UI.
	// 3) do-not-break rule: style-popup fill block visibility depends on this; do not narrow to active layer only.
	/** Returns true if a face object (filled polygon from closed polyline) exists in any layer. */
	get hasLineFace(): boolean {
		return this.layers.some(layer =>
			layer.items.some(item => item.type === 'polygon' && (item as any).filled)
		);
	}

	// 🔍 SEARCH: "polyline face group expand" | "face move with edges" - expands a polyline face click to face+edges
	// CRITICAL for next agent:
	// 1) A polyline face polygon (type=polygon, filled=true, Array.isArray(points), points.length>=3) is BOUND to its edge lines.
	// 2) Clicking/selecting the face must auto-include all connected edge items so move/duplicate acts on the whole shape.
	// 3) do-not-break rule: individual edge selection (clicking an edge directly) must still work — do NOT auto-add face when clicking an edge.
	private isPolylineFacePolygon(item: DrawingItem): item is PolylineFacePolygon {
		return item.type === 'polygon' && item.filled === true && Array.isArray(item.points) && item.points.length >= 3;
	}

	private expandPolylineFaceGroup(faceId: string): string[] {
		const face = this.getItemById(faceId);
		if (!face || !this.isPolylineFacePolygon(face)) return [faceId];
		const pad = this.geometrySelectionToleranceNorm();
		const edges = this.allItems
			.filter((item) => this.isGeometryEdgeItem(item) && this.areGeometryItemsConnected(face, item, pad))
			.map((item) => item.id);
		return [faceId, ...edges];
	}

	// 🔍 SEARCH: "drawing controller init" - central default state for draw mode controller
	// Intent: Keep all drawing state in one predictable place for toolbars, overlay, and shortcuts.
	isEnabled = $state(false);
	activeTool = $state<DrawingTool>('select');
	// 🔍 SEARCH: "layer state" - multi-layer runtime state replaces flat items[]
	// Intent: Internal model is always layer-based; items getter/setter proxies to active layer for backward compat.
	layers = $state<DocumentLayer[]>([createDefaultLayer()]);
	activeLayerId = $state<string>('layer-drawing');
	/** Backward-compat proxy: reads/writes the active layer's items. */
	get items(): DrawingItem[] {
		const layer = this.layers.find(l => l.id === this.activeLayerId);
		return layer?.items ?? [];
	}
	set items(v: DrawingItem[]) {
		if (!this.canMutateOnScreenEditPlane) return;
		const idx = this.layers.findIndex(l => l.id === this.activeLayerId);
		if (idx >= 0) {
			this.layers[idx] = { ...this.layers[idx], items: v };
		}
	}
	/** All items across all visible unlocked layers (for cross-layer hit-test in future phases). */
	get allItems(): DrawingItem[] {
		return this.layers
			.filter(l => l.visible && !l.locked)
			.sort((a, b) => a.order - b.order)
			.flatMap(l => l.items);
	}
	/** The currently active layer (receives new drawn items). */
	get activeLayer(): DocumentLayer | undefined {
		return this.layers.find(l => l.id === this.activeLayerId);
	}
	draftItem = $state<DrawingItem | null>(null);
	strokeColor = $state('#3b82f6');
	fillColor = $state('#00000000');
	strokeWidth = $state(4);
	opacity = $state(1);
	fontSize = $state(18);
	arrowHead = $state(true);
	fillEnabled = $state(false);
	isDrawing = $state(false);
	isTextEditing = $state(false);
	textAnchor = $state<PointN | null>(null);
	textValue = $state('');
	selectedItemIds = $state<string[]>([]);
	endpointEdit = $state<EndpointEditState | null>(null);
	shapeGeometryEditItemId = $state<string | null>(null);
	selectionInteraction = $state<SelectionInteraction>({ mode: 'none' });
	/** Persistent area selection from marquee (normalized coords). */
	selectionArea = $state<ItemBounds | null>(null);
	/** Canonical active area selection model used by tools/hotkeys/UI. */
	activeAreaSelection = $state<ActiveAreaSelection | null>(null);
	/** True when selectionArea is actively selected (keyboard target for nudge/delete). */
	selectionAreaSelected = $state(false);
	/** Active area geometry mode selected from Area Select submenu/hotkeys. */
	areaSelectionMode = $state<AreaSelectionMode>('rect');
	chainStartPoint = $state<PointN | null>(null);
	chainLineIds = $state<string[]>([]);
	chainCommittedLineIds = $state<string[]>([]);
	chainClosePrompt = $state<{ point: PointN; lineIds: string[]; isRect: boolean } | null>(null);
	lastLineEndpoint = $state<PointN | null>(null);
	hoveredEndpoint = $state<PointN | null>(null);
	closeLoopPreview = $state<PointN | null>(null);
	offsetDistancePx = $state(5);
	offsetPreviewDistancePx = $state<number | null>(null);
	offsetArmedItemId = $state<string | null>(null);
	offsetDraft = $state<OffsetDraftState | null>(null);
	// 🔍 SEARCH: "line subtype state" | "double line toolbar variant" - remembers the active line-family button variant across tool switches.
	// CRITICAL for next agent:
	// 1) 'line' = straight line, 'double-line' = wall-backed double-line, 'arc'/'bezier' = curved line variants.
	// 2) Keep this synced from BOTH setLineSubtool() and direct setTool('line'|'wall'|'arc'|'bezier') paths.
	// 3) do-not-break rule: this is toolbar-family memory only; geometry still comes from the underlying tool implementations.
	activeLineSubtool = $state<LineSubtool>('line');
	// 🔍 SEARCH: "measure family subtype state" | "guide point tape measure" - remembers the active Tape Measure family variant across tool switches.
	// CRITICAL for next agent:
	// 1) 'measure', 'dimension', and 'auto-dimensions' stay on the geometry/readout path.
	// 2) Only 'guide-lines' and 'guide-point' convert measure drafts into workspace guides.
	// 3) do-not-break rule: the underlying active tool stays 'tape-measure' for all family variants.
	activeMeasureSubtool = $state<MeasureSubtool>('measure');
	// 🔍 SEARCH: "dimension measure from defaults" | "inner outer face dimension" - persisted default face-reference mode for new Dimension drafts.
	// CRITICAL for next agent:
	// 1) Generic stroke-only shapes default to centerline / center path.
	// 2) Room dimensions default to inner face; overall exterior dimensions default to outer face.
	// 3) Wall layout dimensions must stay on one consistent wall face.
	// 4) do-not-break rule: until face-projection geometry is implemented, keep persisting the chosen mode on drafts + committed items.
	dimensionMeasureFrom = $state<DimensionMeasureFrom>('centerline');
	measureReadoutPosition = $state<'near-cursor' | 'status-bar' | 'both'>('both');
	measureContinuous = $state(true);
	measureShowDeltas = $state(true);
	measureScaleByReference = $state(false);
	lastMeasureReadout = $state<{ x1: number; y1: number; x2: number; y2: number; subtool: MeasureSubtool; committedAt: number } | null>(null);
	// 🔍 SEARCH: "measure preview click state" | "numeric tape measure input" - Measure/Guide preview uses a click-click inspection state instead of committing geometry on first release.
	// CRITICAL for next agent:
	// 1) This state applies only to preview-style Measure/Guide subtools; Dimension/Auto Dimensions keep their annotation workflow.
	// 2) First click arms a live preview, second click or Enter finalizes, Esc cancels.
	// 3) do-not-break rule: resetting draw state must also clear the numeric buffer + pending preview commit flag.
	measurePreviewArmed = $state(false);
	measurePreviewCommitRequested = $state(false);
	measureNumericInput = $state('');
	dimensionStartHintVisible = $state(false);
	// 🔍 SEARCH: "dimension staged placement" | "dimension snap-only workflow" - Dimension now uses snap-point anchors first, then a dedicated third-step offset placement.
	// CRITICAL for next agent:
	// 1) Stage order is strict: first snap point -> second snap point -> offset placement.
	// 2) Free-start is intentionally blocked for Dimension; only meaningful snap points may seed anchors.
	// 3) do-not-break rule: Measure/Guide preview flow above remains separate and must stay click-click preview based.
	dimensionPlacementStage = $state<'pick-end' | 'place-offset' | null>(null);
	dimensionPlacementCommitRequested = $state(false);
	shapeContinuation = $state<ShapeContinuationState | null>(null);
	temporaryCrossToolEdit = $state<TemporaryCrossToolEditState | null>(null);
	isChainSnapping = $state(false);
	isChainAxisSnap = $state(false);
	/** Center anchor of currently drafted chained segment (before edge offset). */
	chainSegmentCenterStart = $state<PointN | null>(null);
	/** Last logged rounded half-offset bucket for chain debug throttling. */
	chainOffsetLogBucket: number | null = null;
	/** True once OFFSET_RULE_* has been logged for current chained segment. */
	chainOffsetLoggedForSegment = false;
	// 🔍 SEARCH: "extend candidate" | "line extend vs chain" - set when user starts drag from endpoint of currently selected line
	// CRITICAL for next agent:
	// 1) Used in commitDraw to decide: same-angle drag = extend original, different-angle drag = chain.
	// 2) Cleared in commitDraw and cancelDraw.
	// 3) do-not-break rule: only set when exactly the selected item is hit; never for unselected items.
	_extendCandidate: { itemId: string; endpoint: 'start' | 'end'; origAngleDeg: number } | null = null;

	/** True when the most recent commit closed a loop and auto-created a face. */
	lastCommitAutoClosedLoop = $state(false);
	/** One-shot arm: after Escape clears/cancels in Line tool, the next existing-line click should reselect instead of redraw. */
	lineReselectAfterEscapeArmed = $state(false);
	/** When true: lines/arrows snap to 15° angle increments during drag */
	snapEnabled = $state(false);
	/** When true: lines/arrows lock to horizontal/vertical only */
	angleLockEnabled = $state(false);
	/** Active brush preset id. 'custom' = user manually adjusted params. */
	activeBrushPreset = $state<BrushPresetId | 'custom'>('round-hard');
	/** 🔍 SEARCH: "active brush subtool" - top-level Brush extension menu subtype state. */
	activeBrushSubtool = $state<BrushSubtool>('brush');
	/** Brush hardness: 1 = hard edge, <1 = blurred/soft */
	brushHardness = $state(1.0);
	/** Brush spacing multiplier: 1 = tight, 2+ = gaps between marks */
	brushSpacing = $state(1.0);
	/** Flow (paint amount per mark): 1 = full opacity, <1 = lighter layering. Pro feature. */
	brushFlow = $state(1.0);
	/** Brush smoothing amount (0..1). */
	brushSmoothing = $state(0.35);
	/** Color Replacement tolerance (0..255). */
	colorReplaceTolerance = $state(40);
	/** Color Replacement sampling mode. */
	colorReplaceSampling = $state<ColorReplaceSampling>('continuous');
	/** Color Replacement limits mode. */
	colorReplaceLimits = $state<ColorReplaceLimits>('contiguous');
	/** 🔍 SEARCH: "active retouch subtool" - top-level Retouch extension menu subtype state. */
	activeRetouchSubtool = $state<RetouchSubtool>('spot-healing-brush');
	/** Retouch strength (0..1). */
	retouchStrength = $state(0.6);
	/** Retouch exposure (0..1). */
	retouchExposure = $state(0.5);
	/** Retouch flow (0..1). */
	retouchFlow = $state(0.8);
	/** Retouch sample-all-layers toggle. */
	retouchSampleAllLayers = $state(true);
	/** Retouch sample source mode. */
	retouchSampleSource = $state<'current-layer' | 'all-layers'>('all-layers');
	/** Retouch structure (0..10). */
	retouchStructure = $state(5);
	/** Retouch color blend (0..10). */
	retouchColorBlend = $state(5);
	/** Retouch mode keyword. */
	retouchMode = $state<'content-aware' | 'source' | 'destination' | 'replace' | 'move' | 'extend' | 'saturate' | 'desaturate' | 'shadows' | 'midtones' | 'highlights'>('content-aware');
	/** Recently used brush preset IDs (most recent first, max 3). */
	recentBrushPresets = $state<BrushPresetId[]>([]);
	/** Stroke alignment for closed shapes: center / inside / outside */
	strokeAlign = $state<'center' | 'inside' | 'outside'>('center');
	/** Overlay rotation in degrees (set by Straighten tool) */
	overlayRotation = $state(0);
	// 🔍 SEARCH: "workspace view state runtime" | "active edit plane runtime" - controller mirror of persisted workspace view/edit-plane contract
	// CRITICAL for next agent:
	// 1) These fields are metadata/state only; do not mutate geometry directly.
	// 2) Defaults stay 2d + screen to preserve current behavior.
	// 3) do-not-break rule: load/save must round-trip these fields even if runtime does not yet consume them.
	workspaceViewState = $state<DocumentViewState>({ mode: '2d' });
	workspaceActiveEditPlane = $state<DocumentActiveEditPlane>({ id: 'screen' });
	// 🔍 SEARCH: "workspace 3d camera runtime" | "camera navigation state"
	// CRITICAL for next agent:
	// 1) This state drives camera/navigation only and must never mutate geometry directly.
	// 2) Keep defaults aligned with document-model workspace defaults.
	// 3) do-not-break rule: load/save must preserve this payload even when view remains 2d.
	workspaceCamera3D = $state<Document3DCameraState>({
		...DEFAULT_3D_CAMERA_STATE
	});
	workspaceSelection3D = $state<Document3DSelectionState>({
		...DEFAULT_3D_SELECTION_STATE,
		profileIds: [...DEFAULT_3D_SELECTION_STATE.profileIds],
		bodyIds: [...DEFAULT_3D_SELECTION_STATE.bodyIds]
	});
	workspaceExtrude3D = $state<Document3DExtrudeState>({
		...DEFAULT_3D_EXTRUDE_STATE,
		sourceIds: [...DEFAULT_3D_EXTRUDE_STATE.sourceIds],
		resultBodyIds: [...DEFAULT_3D_EXTRUDE_STATE.resultBodyIds]
	});
	workspaceBodyTransforms3D = $state<DocumentWorkspaceState['bodyTransforms3d']>({});
	get is3DViewing(): boolean {
		return this.workspaceViewState.mode === '3d';
	}
	get active3DSelectionMode(): Document3DSelectionMode {
		return this.workspaceSelection3D.mode;
	}
	get is3DExtrudePreviewing(): boolean {
		return this.workspaceExtrude3D.phase === 'preview';
	}
	/** Current lasso selection polygon points (during lasso draw) */
	lassoPoints = $state<PointN[]>([]);
	/** When true: snap draw pointer to nearby item key points + 1% grid */
	precisionSnapEnabled = $state(false);
	/** When true: text items are created with a visible background rect */
	textBackground = $state(false);
	// 🕐 CHANGED: 2026-06-08 00:00 — add rich text tool style state (font family, bold, italic, etc.)
	// 🔍 SEARCH: "drawing text rich style state" - mirrors PDF text controller pattern; popup reads/writes these
	// Intent: controller is source of truth for all text style fields; style-popup reads + calls setters; WYSIWYG input reads these for inline font display
	textFontFamily    = $state('sans-serif');
	textBold          = $state(false);
	textItalic        = $state(false);
	textUnderline     = $state(false);
	textStrikethrough = $state(false);
	textAlign         = $state<'left' | 'center' | 'right' | 'justify'>('left');
	textLineHeight    = $state(1.25);
	textLetterSpacing = $state(0);
	textBgColor       = $state('#ffffff');
	/** When true: layer-draw mode is active (Pro toggle) */
	layerDrawEnabled = $state(false);
	/** True when the user explicitly turned rulers off in user settings (persisted at preview settings level). */
	isUserRulesOff = $state(false);
	/** True when the user explicitly turned rulers on, even if the image is too small for auto-open. */
	isUserRulesForcedOn = $state(false);
	get hasUserRulersPreference(): boolean {
		return this.isUserRulesOff || this.isUserRulesForcedOn;
	}
	set hasUserRulersPreference(hasPref: boolean) {
		if (hasPref) return;
		this.isUserRulesOff = false;
		this.isUserRulesForcedOn = false;
	}
	get isUserRulersOn(): boolean {
		return this.isShowRules;
	}
	set isUserRulersOn(isOn: boolean) {
		this.isUserRulesForcedOn = !!isOn;
		this.isUserRulesOff = !isOn;
	}
	/** True when the user explicitly turned the grid ON (persisted globally). */
	isUserGridOn = $state(false);
	/** Natural width of the currently displayed image (set by setImageContext). */
	imageNatW = $state(0);
	/** Natural height of the currently displayed image (set by setImageContext). */
	imageNatH = $state(0);
	/** CSS-pixel display width of the canvas SVG (set by drawing-canvas refreshBounds). */
	displayW = $state(0);
	/** CSS-pixel display height of the canvas SVG (set by drawing-canvas refreshBounds). */
	displayH = $state(0);
	/** Dynamic max stroke width based on tool mode: eraser wide-cap, shape stroke image-size cap, legacy cap for others. */
	// 🔍 SEARCH: "snap priority" | "tool width cap formula" - calculates per-tool width caps from image short side
	// CRITICAL for next agent:
	// 1) Eraser keeps wide cap: up to 50% of image short side for pixel workflows.
	// 2) Shape stroke tools (rect/ellipse/polygon) use 5% short-side slider cap, rounded up to nearest 10.
	// 3) Line/Arrow tools use 5% short-side slider cap (rounded to nearest 10) + manual cap 99/200.
	// 4) Non-shape non-eraser tools keep legacy baseMax behavior.
	// 5) do-not-break rule: any cap change must stay consistent with setWidth/setWidthManual/applyToolSessionState.
	maxStrokeWidth = $derived(
		(() => {
			if (this.imageNatW <= 0 || this.imageNatH <= 0) {
				return this.activeTool === 'eraser' ? 99 : 64;
			}
			const shortSide = Math.min(this.imageNatW, this.imageNatH);
			if (this.activeTool === 'eraser') {
				return Math.max(1, Math.round(shortSide * 0.5));
			}
			if (this.isDisplayedShapeStrokeWidthTool(this.activeTool)) {
				return this.getShapeStrokeWidthProfile().sliderMax;
			}
			if (this.isLineArrowStrokeWidthTool(this.activeTool)) {
				return this.getLineArrowStrokeWidthProfile().sliderMax;
			}
			const baseMax = Math.max(1, Math.min(64, Math.round(shortSide * 0.05)));
			const isShapeLikeTool =
				this.activeTool === 'rect' ||
				this.activeTool === 'ellipse' ||
				this.activeTool === 'polygon' ||
				this.activeTool === 'wall' ||
				this.activeTool === 'line' ||
				this.activeTool === 'arrow' ||
				this.activeTool === 'double-arrow';
			if (!isShapeLikeTool) return baseMax;
			const factor = this.activeTool === 'polygon' && this.polygonSides === 5 ? 0.25 : 0.5;
			return Math.max(1, Math.round(baseMax * factor));
		})()
	);
	/** Path of the currently displayed image — key for per-image prefs. */
	currentImagePath = $state('');
	/** Base document content loaded from snapshot/project, preserved for accurate project dirty checks. */
	documentBaseContent = $state<DocumentBaseContent | null>(null);
	/**
	 * Derived: rulers auto-show for large images, unless explicitly hidden;
	 * a manual user-open overrides the size restriction.
	 */
	isShowRules = $derived(this.isUserRulesForcedOn || (!this.isUserRulesOff && Math.min(this.imageNatW, this.imageNatH) > 1000));
	/** Grid cell size in pixels — per-image, loaded/saved by setImageContext / saveImagePrefs. */
	gridSize = $state(50);
	/** Major grid line interval (every N cells) */
	gridMajorEvery = $state(4);
	/** When true: minor grid lines are shown between major lines */
	gridShowMinor = $state(true);
	/** When true: drawing pointer snaps to grid intersections */
	gridSnapEnabled = $state(false);
	/** Grid line color */
	gridColor = $state('#7f8799');
	/** Minor grid line color */
	gridMinorColor = $state('#7f8799');
	/** Major grid line color */
	gridMajorColor = $state('#7f8799');
	/** Minor grid line width in px */
	gridMinorLineWidth = $state(1);
	/** Minor grid line style */
	gridMinorLineType = $state<'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'>('dotted');
	/** Minor grid opacity (0..100) */
	gridMinorOpacity = $state(70);
	/** Major grid line width in px */
	gridMajorLineWidth = $state(1);
	/** Major grid line style */
	gridMajorLineType = $state<'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'>('solid');
	/** Major grid opacity (0..100) */
	gridMajorOpacity = $state(70);
	/** Center line width in px (0 disables center lines) */
	gridCenterLineWidth = $state(0);
	/** Center line style */
	gridCenterLineType = $state<'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'>('center');
	/** Center line color */
	gridCenterLineColor = $state('#f59e0b');
	/** Center line opacity (0..100) */
	gridCenterLineOpacity = $state(70);
	/** Guides line width in px */
	guidesLineWidth = $state(1);
	/** Guides line style */
	guidesLineType = $state<'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'>('solid');
	/** Guides line color */
	guidesLineColor = $state('#00bcd4');
	/** Guides line opacity (0..100) */
	guidesLineOpacity = $state(70);
	/** Snap distance in screen px. 0 = always snap when enabled. */
	gridSnapDistance = $state(6);
	/** Smart Guides runtime controller (transient guides + snap settings). */
	smartGuides = new SmartGuidesController();
	/** Grid offset X in image px (advanced) */
	gridOffsetX = $state(0);
	/** Grid offset Y in image px (advanced) */
	gridOffsetY = $state(0);
	/** Isometric grid family variant */
	gridIsometricType = $state<'square' | 'trixels' | 'ramp-right' | 'ramp-left' | 'ramp-forward' | 'shards'>('square');
	/** Persistent guide lines (image-pixel coordinates). axis 'x' = vertical line, 'y' = horizontal line */
	guides = $state<WorkspaceGuide[]>([]);
	/** Visibility flag for workspace guides (does not delete guides). */
	guidesVisible = $state(true);
	/** Currently selected guide index (managed by workspace-guides overlay). */
	selectedGuideIndex = $state<number | null>(null);
	/** Transient draft guide being dragged from a ruler (not persisted) */
	draftGuide = $state<{ axis: 'x' | 'y'; pos: number } | null>(null);
	/** Ruler display unit */
	rulerUnit = $state<'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm'>('px');
	/** Ruler label font size in CSS px */
	rulerFontSize = $state(9);
	/** Cursor label font size in CSS px */
	rulerCursorFontSize = $state(18);
	/** Ruler background color preset key */
	rulerBgColor = $state<string>('#616161');
	/** Show cursor guide lines from cursor to X/Y axes */
	rulerCursorGuidesVisible = $state(false);
	/** Cursor guide line width in px (0..1) */
	rulerCursorGuideWidth = $state<0 | 1>(1);
	/** Cursor guide line type */
	rulerCursorGuideType = $state<'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'>('solid');
	/** Cursor guide line color */
	rulerCursorGuideColor = $state('#00d4ff');
	/** Cursor guide line opacity (0..100) */
	rulerCursorGuideOpacity = $state(70);
	/** Ruler mode: auto-detected or user-forced */
	rulerMode = $state<'pixel' | 'print' | 'scale'>('pixel');
	/** Scale factor for scale mode: 1 image-px = scaleFactor real-world units (in current rulerUnit) */
	rulerScaleFactor = $state(1);
	/** Hint shown when file type suggests scale mode but auto-detection is uncertain */
	rulerScaleHint = $state<'none' | 'cad' | 'uncertain'>('none');
	/** Active shape subtype: controls which shape the Shapes button activates + cornerRadius. */
	activeShapeSubtool = $state<'rect' | 'rounded-rect' | 'ellipse' | 'polygon' | 'wall'>('rect');
	/** Active text mode used by toolbar extension menu. */
	textMode = $state<'text' | 'vector-annotation'>('text');
	/** Active pen/path mode used by toolbar extension menu. */
	penMode = $state<'pen' | 'bezier' | 'arc' | 'pie'>('pen');
	/** Active eraser mode used by toolbar extension menu. */
	eraserMode = $state<EraserMode>('smart');
	/** Eraser edge hardness (0.05..1). Lower value = softer/larger erase footprint. */
	eraserHardness = $state(0.85);
	/** Eraser color tolerance for background/magic behaviors (0..255). */
	eraserTolerance = $state(64);
	/** Magic eraser connected-region behavior: true = contiguous, false = global match. */
	eraserMagicContiguous = $state(true);
	/** Magic eraser edge smoothing hint. */
	eraserMagicAntiAlias = $state(true);
	/** Magic eraser sampling scope hint. */
	eraserMagicSampleAllLayers = $state(false);
	/** Segment eraser cut target mode. */
	eraserSegmentAffectedTarget = $state<'path' | 'stroke' | 'polygon-edge'>('path');
	/** Segment eraser: auto close shape after cut. */
	eraserSegmentAutoCloseShape = $state(true);
	/** Segment eraser: preserve fill after cutting a segment. */
	eraserSegmentKeepFillAfterCut = $state(true);
	/** Segment eraser: snap erase hit to nearest node. */
	eraserSegmentSnapToNode = $state(true);
	/** Segment eraser: show highlight preview before applying cut. */
	eraserSegmentPreviewHighlight = $state(true);
	/** Point eraser node filter. */
	eraserPointTypeFilter = $state<'corner' | 'smooth' | 'any'>('any');
	/** Point eraser: auto reconnect neighboring nodes after deletion. */
	eraserPointAutoReconnect = $state(true);
	/** Point eraser: keep resulting shape closed where possible. */
	eraserPointKeepShapeClosed = $state(true);
	/** Point eraser: snap delete hit to nearest node. */
	eraserPointSnapToNode = $state(true);
	/** Point eraser: show highlight preview before deleting node. */
	eraserPointPreviewHighlight = $state(true);
	/** Runtime target resolved by smart/forced eraser routing. */
	activeEraserTarget = $state<EraserResolvedTarget>('object');
	/** Serialized bitmap eraser operations applied over the base image. */
	bitmapEraseOps = $state<BitmapEraseOp[]>([]);
	/** Incrementing signal for canvas preview refreshes whenever bitmap ops mutate. */
	bitmapEditVersion = $state(0);
	/** Corner radius as percent of rectangle short side (0..50). */
	cornerRadius = $state(5);
	/** Polygon vertex count (3..24). */
	polygonSides = $state(6);
	/** Polygon creation mode: regular (center-radius) or free (point-by-point). */
	polygonMode = $state<'regular' | 'free'>('regular');
	/** Polygon snap toggle for geometry creation. */
	polygonSnapEnabled = $state(true);
	/** When true, regular polygon rotation is locked during drag. */
	polygonRotationLocked = $state(false);
	/** Rectangle shadow position in 3x3 grid. 4=center means disabled. */
	rectShadowCell = $state(4);
	/** Wall thickness in normalized image units. */
	wallThickness = $state(0.018);
	/** Wall angle snapping toggle (0/90 while drafting). */
	wallSnap90 = $state(true);
	/** Reserved for wall merge behavior at joints (v2). */
	wallAutoJoin = $state(true);
	/** Wall corner join rendering style. */
	wallCornerType = $state<'miter' | 'bevel' | 'round'>('miter');
	/** Show centerline guide over wall. */
	wallShowCenterline = $state(false);
	/** Show length label on wall segments. */
	wallLengthLabel = $state(true);
	/** Active click-click wall chain start point. */
	wallChainStartPoint = $state<PointN | null>(null);
	/** First point of the current wall chain for loop-close snapping. */
	wallChainLoopStartPoint = $state<PointN | null>(null);
	/** Committed wall segment ids in the current click-click chain. */
	wallChainSegmentIds = $state<string[]>([]);
	/** Preferred dash style for newly drawn lines */
	lineStyle = $state<'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision'>('solid');
	/** Preferred line endpoint shape for newly drawn lines. */
	lineEndShape = $state<'flat' | 'round'>('flat');
	/**
	 * Persistent angle snap step for Line/Arrow tools (degrees).
	 * 0 = Off: Shift / S key = 45° snap only.
	 * >0: line always snaps to nearest multiple of this step.
	 * Shift while drawing still applies the same snap (as a live modifier).
	 */
	angleSnapStep = $state<0 | 15 | 30 | 45 | 60 | 90>(0);
	/**
	 * Soft length snap for Line/Arrow tools (screen pixels).
	 * 0 = Off. Otherwise snaps magnetically when within ±6 px of any multiple of this step.
	 * Hold Alt while drawing to temporarily bypass.
	 */
	lengthSnapStep = $state<0 | 50 | 100 | 200>(0);
	// 🔍 SEARCH: "disable all snap" | "line properties snap toggle" - global magnet gate for endpoint/grid/guide/axis snapping
	// CRITICAL for next agent:
	// 1) false (default) keeps existing snap behavior unchanged.
	// 2) true disables all snapping/magnet behavior (line endpoints, guides, grid, axis/angle assist).
	// 3) do-not-break rule: this is a runtime gate only; existing per-feature snap settings remain persisted.
	disableAllSnap = $state(false);
	private temporaryLineAltSnapRestore: boolean | null = null;
	/** Endpoint snap tolerance configured by user in screen pixels. */
	lineEndpointTolerancePx = $state(6);
	/** Object Select click-streak proximity tolerance in screen pixels (mouse). Touch uses 3×. */
	objectSelectClickTolerancePx = $state(6);
	/** Object Select edge-priority tolerance in screen pixels. Higher values favor edge over face. */
	objectSelectEdgePriorityTolerancePx = $state(6);
	/** Object Select: snap clicks near line endpoints onto the endpoint before resolving selection. */
	objectSelectSnapToEndpoints = $state(true);
	/** Object Select: prefer edge hits over face hits when both are nearby. */
	objectSelectPreferEdgeOverFace = $state(true);
	/** Object Select selection halo color override. Empty = derive from selected item color. */
	objectSelectHaloColor = $state('#005FCC');
	/** Object Select selection halo opacity. */
	objectSelectHaloOpacity = $state(1);
	/** Object Select selection halo width in screen px. */
	objectSelectHaloWidthPx = $state(2);
	/** Object Select selection halo style in canvas overlay. */
	objectSelectHaloStyle = $state<ObjectSelectHaloStyle>('animated-dashed');
	/**
	 * Tolerance for fill-bucket color matching: Euclidean RGB distance threshold.
	 * Low = 16 (near-exact), Medium = 40 (default, normal use), High = 72 (broad shades).
	 * Custom values 0–255 are also accepted.
	 */
	fillTolerance = $state(40);
	/** Contiguous fill mode. true = flood-fill only connected pixels/items; false = fill all matching items. */
	fillContiguous = $state(true);
	// 🔍 SEARCH: "gradient-init" - fill mode and gradient configuration for fill-bucket tool
	/** Fill mode: bucket = solid color fill of items; gradient = full-canvas linear/radial gradient overlay. */
	fillMode = $state<'bucket' | 'gradient' | 'smart'>('bucket');
	/** Gradient type for gradient fill mode. */
	gradientType = $state<GradientType>('linear');
	/** When true, gradient runs from end→start instead of start→end. */
	gradientReverse = $state(false);
	/** Gradient midpoint (0..1). 0.5 = centered blend transition. */
	gradientMidpoint = $state(0.5);
	/** Dither hint to reduce visible banding. */
	gradientDither = $state(false);
	/** Bucket matching across all visible layers. */
	fillAllLayers = $state(false);
	/** Magic Wand edge smoothing hint. */
	wandAntiAlias = $state(true);
	/** Bucket contiguous adjacency mode: false=4-neighbor style, true=8-neighbor style. */
	fillDiagonalNeighbors = $state(false);
	/** Include alpha channel in color matching when true. */
	fillAlphaAware = $state(false);
	/** Show bucket preview targets before committing fill. */
	fillPreviewEnabled = $state(true);
	/** Restrict fill operations to current selection when available. */
	fillSelectionOnly = $state(false);
	/** Recent fill colors (most recent first). */
	recentFillColors = $state<string[]>([]);
	/** Smart Fill blending strength (0..1). */
	smartFillStrength = $state(0.65);
	/** Smart Fill feather/expand amount (0..1). */
	smartFillFeather = $state(0.35);
	/** Preserve hard boundaries while expanding smart regions. */
	smartFillPreserveEdges = $state(true);
	/** Active bucket preview targets. */
	bucketPreviewItemIds = $state<string[]>([]);
	bucketPreviewColor = $state<string | null>(null);
	/** Node-edit handle currently being dragged (null when none active). */
	nodeEditHandle = $state<{ key: 'x1' | 'cp1' | 'cp2' | 'x2'; itemId: string } | null>(null);
	// 🔍 SEARCH: "text editing item id" - tracks id of existing text being edited (null = new text)
	// Intent: enables click-to-edit on placed text items without creating duplicates.
	textEditingItemId = $state<string | null>(null);
	/** Persisted drawing library asset state loaded from app-data. */
	drawingLibraryState = $state<DrawingLibraryState>(createDefaultDrawingLibraryState());
	drawingLibraryLoaded = $state(false);
	drawingLibraryPlacementSession = $state<DrawingLibraryPlacementSession | null>(null);
	/** Internal: start point recorded when Straighten drag begins */
	private straightenStartPoint: PointN | null = null;
	private drawingLibraryLoadPromise: Promise<DrawingLibraryState> | null = null;
	private history = new DrawingHistory(150);
	private autoDimensionRefreshInProgress = false;
	/** Per-tool color memory: saves stroke+fill colors when switching away from a tool */
	private toolColorMemory = new Map<DrawingTool, { stroke: string; fill: string }>();
	/** Session memory for mode-specific eraser hit sizes (object/segment/point) so toggling modes preserves user tuning. */
	private eraserModeStrokeWidth = new Map<'object' | 'segment' | 'point', number>();
	/** Session-only memory: per-image + per-tool custom style state (not persisted to localStorage). */
	private sessionToolStateByImage = new Map<string, Map<DrawingTool, ToolSessionState>>();
	private eraserNoopLogTs = 0;
	/** Locked eraser routing target for the active pointer stroke (smart mode stability). */
	private eraserStrokeTargetLock: EraserResolvedTarget | null = null;
	private bitmapPast = $state<BitmapEraseOp[][]>([]);
	private bitmapFuture = $state<BitmapEraseOp[][]>([]);
	private readonly bitmapHistoryMaxEntries = 150;

	private static readonly PREFS_KEY = 'draw_tool_prefs_v1';
	private static readonly IMAGE_PREFS_KEY = 'draw_image_prefs_v1';
	private static readonly OBJECT_SELECT_TOLERANCE_DEFAULT_PX = 6;
	private static readonly OBJECT_SELECT_TOLERANCE_SLIDER_MAX_PX = 20;
	private static readonly OBJECT_SELECT_TOLERANCE_MANUAL_MAX_PX = 99;
	private static readonly OBJECT_SELECT_SNAP_TO_ENDPOINTS_DEFAULT = true;
	private static readonly OBJECT_SELECT_PREFER_EDGE_OVER_FACE_DEFAULT = true;
	private static readonly OBJECT_SELECT_HALO_WIDTH_DEFAULT_PX = 2;
	private static readonly OBJECT_SELECT_HALO_WIDTH_MIN_PX = 1;
	private static readonly OBJECT_SELECT_HALO_WIDTH_MAX_PX = 24;
	private static readonly OBJECT_SELECT_HALO_OPACITY_DEFAULT = 1;
	private static readonly OBJECT_SELECT_HALO_COLOR_DEFAULT = '#005FCC';
	private static readonly OBJECT_SELECT_HALO_STYLE_DEFAULT: ObjectSelectHaloStyle = 'animated-dashed';
	private onUserRulesOffChange: ((isUserRulesOff: boolean) => void) | null = null;
	/** Incrementing signal used by UI to open Rules popup on demand. */
	rulesPopupOpenRequestId = $state(0);

	private cloneSnapshotValue<T>(value: T): T {
		return JSON.parse(JSON.stringify(value)) as T;
	}

	private areLayerSnapshotsEqual(a: DocumentLayer[], b: DocumentLayer[]): boolean {
		return JSON.stringify(a) === JSON.stringify(b);
	}

	private sessionImageKey(path: string = this.currentImagePath): string {
		const raw = (path ?? '').trim();
		return raw.length > 0 ? raw : '__session-default__';
	}

	private captureToolSessionState(): ToolSessionState {
		return {
			style: { ...this.styleState },
			lineStyle: this.lineStyle,
			activeLineSubtool: this.activeLineSubtool,
			activeMeasureSubtool: this.activeMeasureSubtool,
			dimensionMeasureFrom: this.dimensionMeasureFrom,
			measureReadoutPosition: this.measureReadoutPosition,
			measureContinuous: this.measureContinuous,
			measureShowDeltas: this.measureShowDeltas,
			measureScaleByReference: this.measureScaleByReference,
			offsetDistancePx: this.offsetDistancePx,
			wallThicknessPx: this.getWallThicknessPx(),
			wallSnap90: this.wallSnap90,
			wallAutoJoin: this.wallAutoJoin,
			wallCornerType: this.wallCornerType,
			wallShowCenterline: this.wallShowCenterline,
			wallLengthLabel: this.wallLengthLabel,
			angleSnapStep: this.angleSnapStep,
			lengthSnapStep: this.lengthSnapStep,
			disableAllSnap: this.disableAllSnap,
			lineEndpointTolerancePx: this.lineEndpointTolerancePx,
			activeShapeSubtool: this.activeShapeSubtool,
			textMode: this.textMode,
			penMode: this.penMode,
			eraserMode: this.eraserMode,
			eraserHardness: this.eraserHardness,
			eraserTolerance: this.eraserTolerance,
			eraserMagicContiguous: this.eraserMagicContiguous,
			eraserMagicAntiAlias: this.eraserMagicAntiAlias,
			eraserMagicSampleAllLayers: this.eraserMagicSampleAllLayers,
			eraserSegmentAffectedTarget: this.eraserSegmentAffectedTarget,
			eraserSegmentAutoCloseShape: this.eraserSegmentAutoCloseShape,
			eraserSegmentKeepFillAfterCut: this.eraserSegmentKeepFillAfterCut,
			eraserSegmentSnapToNode: this.eraserSegmentSnapToNode,
			eraserSegmentPreviewHighlight: this.eraserSegmentPreviewHighlight,
			eraserPointTypeFilter: this.eraserPointTypeFilter,
			eraserPointAutoReconnect: this.eraserPointAutoReconnect,
			eraserPointKeepShapeClosed: this.eraserPointKeepShapeClosed,
			eraserPointSnapToNode: this.eraserPointSnapToNode,
			eraserPointPreviewHighlight: this.eraserPointPreviewHighlight,
			polygonSides: this.polygonSides,
			polygonMode: this.polygonMode,
			polygonSnapEnabled: this.polygonSnapEnabled,
			polygonRotationLocked: this.polygonRotationLocked,
			fillTolerance: this.fillTolerance,
			fillContiguous: this.fillContiguous,
			fillAllLayers: this.fillAllLayers,
			wandAntiAlias: this.wandAntiAlias,
			fillDiagonalNeighbors: this.fillDiagonalNeighbors,
			fillAlphaAware: this.fillAlphaAware,
			fillPreviewEnabled: this.fillPreviewEnabled,
			fillSelectionOnly: this.fillSelectionOnly,
			fillMode: this.fillMode,
			gradientType: this.gradientType,
			gradientReverse: this.gradientReverse,
			gradientDither: this.gradientDither,
			gradientMidpoint: this.gradientMidpoint
		};
	}

	private applyToolSessionState(state: ToolSessionState): void {
		const s = state.style;
		this.strokeColor = s.strokeColor;
		this.fillColor = s.fillColor;
		// 🔍 SEARCH: "tool session width restore" | "width persistence clamp" - restores saved width with tool-aware clamp on session/tool switch
		// CRITICAL for next agent:
		// 1) Width persistence is per-tool + per-image via remember/restore session maps.
		// 2) Eraser restore uses eraserManualMaxWidth; shape/line-arrow restore uses profile manual caps which may differ from slider max.
		// 3) do-not-break rule: keep this aligned with setTool() restore order and setWidthManual() limits.
		const eraserProfile = this.activeTool === 'eraser' ? this.getEraserWidthProfile(state.eraserMode) : null;
		const shapeProfile = !eraserProfile && this.isDisplayedShapeStrokeWidthTool(this.activeTool) ? this.getShapeStrokeWidthProfile() : null;
		const lineArrowProfile = !eraserProfile && !shapeProfile && this.isLineArrowStrokeWidthTool(this.activeTool)
			? this.getLineArrowStrokeWidthProfile()
			: null;
		const maxStroke = eraserProfile
			? eraserProfile.manualMax
			: shapeProfile
				? shapeProfile.manualMax
				: lineArrowProfile
					? lineArrowProfile.manualMax
					: 99;
		const minStroke = eraserProfile
			? eraserProfile.min
			: shapeProfile
				? shapeProfile.min
				: lineArrowProfile
					? lineArrowProfile.min
					: 1;
		this.strokeWidth = Math.max(minStroke, Math.min(maxStroke, Math.round(s.strokeWidth)));
		this.opacity = clampOpacity(s.opacity);
		this.fontSize = clampFontSize(s.fontSize);
		this.arrowHead = !!s.arrowHead;
		this.fillEnabled = !!s.fillEnabled;
		this.brushHardness = Math.max(0.05, Math.min(1, s.brushHardness));
		this.brushFlow = Math.max(0.05, Math.min(1, s.brushFlow));
		this.brushSpacing = Math.max(0.25, Math.min(4, s.brushSpacing));
		this.brushSmoothing = Math.max(0, Math.min(1, s.brushSmoothing));
		this.activeBrushSubtool = s.activeBrushSubtool;
		this.activeRetouchSubtool = s.activeRetouchSubtool;
		this.colorReplaceTolerance = Math.max(0, Math.min(255, Math.round(s.colorReplaceTolerance)));
		this.colorReplaceSampling = s.colorReplaceSampling;
		this.colorReplaceLimits = s.colorReplaceLimits;
		this.retouchStrength = Math.max(0, Math.min(1, s.retouchStrength));
		this.retouchExposure = Math.max(0, Math.min(1, s.retouchExposure));
		this.retouchFlow = Math.max(0, Math.min(1, s.retouchFlow));
		this.retouchSampleAllLayers = !!s.retouchSampleAllLayers;
		this.retouchSampleSource = s.retouchSampleSource;
		this.retouchStructure = Math.max(0, Math.min(10, Math.round(s.retouchStructure)));
		this.retouchColorBlend = Math.max(0, Math.min(10, Math.round(s.retouchColorBlend)));
		this.retouchMode = s.retouchMode;
		this.strokeAlign = s.strokeAlign;
		this.cornerRadius = Math.max(0, Math.min(50, Math.round(s.cornerRadius)));
		this.rectShadowCell = Math.max(0, Math.min(8, Math.round(s.rectShadowCell)));
		this.lineEndShape = s.lineEndShape;

		this.lineStyle = state.lineStyle;
		this.activeLineSubtool =
			state.activeLineSubtool === 'double-line' || state.activeLineSubtool === 'arc' || state.activeLineSubtool === 'bezier'
				? state.activeLineSubtool
				: 'line';
		this.activeMeasureSubtool =
			state.activeMeasureSubtool === 'dimension' || state.activeMeasureSubtool === 'auto-dimensions' || state.activeMeasureSubtool === 'guide-lines' || state.activeMeasureSubtool === 'guide-point'
				? state.activeMeasureSubtool
				: 'measure';
		this.dimensionMeasureFrom = this.sanitizeDimensionMeasureFrom(state.dimensionMeasureFrom);
		this.measureReadoutPosition =
			state.measureReadoutPosition === 'near-cursor' || state.measureReadoutPosition === 'status-bar'
				? state.measureReadoutPosition
				: 'both';
		this.measureContinuous = !!state.measureContinuous;
		this.measureShowDeltas = !!state.measureShowDeltas;
		this.measureScaleByReference = !!state.measureScaleByReference;
		this.offsetDistancePx = Math.max(1, Math.min(99999, Math.round(state.offsetDistancePx || 5)));
		this.wallThickness = this.wallThicknessNormFromPx(state.wallThicknessPx || this.getWallThicknessPx());
		this.wallSnap90 = state.wallSnap90 !== false;
		this.wallAutoJoin = state.wallAutoJoin !== false;
		this.wallCornerType = state.wallCornerType === 'bevel' || state.wallCornerType === 'round' ? state.wallCornerType : 'miter';
		this.wallShowCenterline = !!state.wallShowCenterline;
		this.wallLengthLabel = state.wallLengthLabel !== false;
		this.angleSnapStep = state.angleSnapStep;
		this.lengthSnapStep = state.lengthSnapStep;
		this.disableAllSnap = !!state.disableAllSnap;
		this.lineEndpointTolerancePx = Math.max(1, Math.round(state.lineEndpointTolerancePx || 6));
		// 🔍 SEARCH: "object select global prefs" | "tool session restore halo override" - Object Select styling/behavior must stay global across tool switches.
		// CRITICAL for next agent:
		// 1) Do NOT restore Object Select halo/tolerance prefs from per-tool session state.
		// 2) These settings persist via global prefs/localStorage and must follow the user across Rectangle/Line/Arrow tool switches.
		// 3) do-not-break rule: tool session restore still owns tool-local stroke/fill/width state.
		this.activeShapeSubtool = state.activeShapeSubtool;
		this.textMode = state.textMode;
		this.penMode = state.penMode;
		this.eraserMode = state.eraserMode;
		this.eraserHardness = Math.max(0.05, Math.min(1, state.eraserHardness));
		this.eraserTolerance = Math.max(0, Math.min(255, Math.round(state.eraserTolerance)));
		this.eraserMagicContiguous = !!state.eraserMagicContiguous;
		this.eraserMagicAntiAlias = !!state.eraserMagicAntiAlias;
		this.eraserMagicSampleAllLayers = !!state.eraserMagicSampleAllLayers;
		this.eraserSegmentAffectedTarget =
			state.eraserSegmentAffectedTarget === 'stroke' || state.eraserSegmentAffectedTarget === 'polygon-edge'
				? state.eraserSegmentAffectedTarget
				: 'path';
		this.eraserSegmentAutoCloseShape = !!state.eraserSegmentAutoCloseShape;
		this.eraserSegmentKeepFillAfterCut = !!state.eraserSegmentKeepFillAfterCut;
		this.eraserSegmentSnapToNode = !!state.eraserSegmentSnapToNode;
		this.eraserSegmentPreviewHighlight = !!state.eraserSegmentPreviewHighlight;
		this.eraserPointTypeFilter =
			state.eraserPointTypeFilter === 'corner' || state.eraserPointTypeFilter === 'smooth'
				? state.eraserPointTypeFilter
				: 'any';
		this.eraserPointAutoReconnect = !!state.eraserPointAutoReconnect;
		this.eraserPointKeepShapeClosed = !!state.eraserPointKeepShapeClosed;
		this.eraserPointSnapToNode = !!state.eraserPointSnapToNode;
		this.eraserPointPreviewHighlight = !!state.eraserPointPreviewHighlight;
		this.polygonSides = Math.max(3, Math.min(24, Math.round(state.polygonSides)));
		this.polygonMode = state.polygonMode;
		this.polygonSnapEnabled = !!state.polygonSnapEnabled;
		this.polygonRotationLocked = !!state.polygonRotationLocked;
		this.fillTolerance = Math.max(0, Math.min(255, Math.round(state.fillTolerance)));
		this.fillContiguous = !!state.fillContiguous;
		this.fillAllLayers = !!state.fillAllLayers;
		this.wandAntiAlias = !!state.wandAntiAlias;
		this.fillDiagonalNeighbors = !!state.fillDiagonalNeighbors;
		this.fillAlphaAware = !!state.fillAlphaAware;
		this.fillPreviewEnabled = !!state.fillPreviewEnabled;
		this.fillSelectionOnly = !!state.fillSelectionOnly;
		this.fillMode = state.fillMode;
		this.gradientType = state.gradientType;
		this.gradientReverse = !!state.gradientReverse;
		this.gradientDither = !!state.gradientDither;
		this.gradientMidpoint = Math.max(0, Math.min(1, state.gradientMidpoint));

		if (this.eraserMode === 'object' || this.eraserMode === 'segment' || this.eraserMode === 'point') this.activeEraserTarget = 'object';
		else if (this.eraserMode === 'background' || this.eraserMode === 'magic') this.activeEraserTarget = 'pixels';
		if (this.activeTool === 'eraser' && (this.eraserMode === 'object' || this.eraserMode === 'segment' || this.eraserMode === 'point')) {
			this.eraserModeStrokeWidth.set(this.eraserMode, this.strokeWidth);
		}
	}

	private rememberCurrentToolSessionState(tool: DrawingTool, imagePath: string = this.currentImagePath): void {
		const key = this.sessionImageKey(imagePath);
		let byTool = this.sessionToolStateByImage.get(key);
		if (!byTool) {
			byTool = new Map<DrawingTool, ToolSessionState>();
			this.sessionToolStateByImage.set(key, byTool);
		}
		byTool.set(tool, this.captureToolSessionState());
	}

	private restoreToolSessionState(tool: DrawingTool, imagePath: string = this.currentImagePath): boolean {
		const byTool = this.sessionToolStateByImage.get(this.sessionImageKey(imagePath));
		const state = byTool?.get(tool);
		if (!state) return false;
		this.applyToolSessionState(state);
		return true;
	}

	private defaultEraserStrokeWidthForImage(): number {
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return 12;
		const shortSide = Math.max(1, Math.min(this.imageNatW, this.imageNatH));
		return Math.max(1, Math.round(shortSide * 0.1));
	}

	// 🔍 SEARCH: "document width short side" | "hit test order" - canonical image-space short side for stored stroke widths
	// CRITICAL for next agent:
	// 1) Drawing item.width is stored in document/image units, never screen-px.
	// 2) Width normalization must divide by image short side; display size only affects render scaling.
	// 3) Fallback order: image short side -> display short side -> 1200.
	// 4) do-not-break rule: render conversion + hit testing + slider ranges must share this source.
	private getImageShortSideForStrokeSizing(): number {
		if (this.imageNatW > 0 && this.imageNatH > 0) return Math.max(1, Math.min(this.imageNatW, this.imageNatH));
		const displayShortSide = Math.min(this.displayW, this.displayH);
		if (displayShortSide > 0) return Math.max(1, displayShortSide);
		return 1200;
	}

	private getDocumentWidthNorm(width: number): number {
		const shortSide = this.getImageShortSideForStrokeSizing();
		const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1);
		return safeWidth / shortSide;
	}

	private defaultHitRadiusNorm(width = this.strokeWidth): number {
		return Math.max(0.006, this.getDocumentWidthNorm(width));
	}

	private isDisplayedShapeStrokeWidthTool(tool: DrawingTool = this.activeTool): boolean {
		return tool === 'rect' || tool === 'ellipse' || tool === 'polygon';
	}

	private isLineArrowStrokeWidthTool(tool: DrawingTool = this.activeTool): boolean {
		return tool === 'line' || tool === 'offset' || tool === 'wall' || tool === 'dashed-line' || tool === 'arrow' || tool === 'double-arrow';
	}

	// 🔍 SEARCH: "line arrow stroke width percent" | "selection state" - image-space stroke profile for line/arrow tools
	// CRITICAL for next agent:
	// 1) Slider max = 5% of image short side, rounded UP to nearest 10.
	// 2) Manual cap = 99 normally, and 200 when shortSide > 1500.
	// 3) Applies to line/dashed-line/arrow/double-arrow.
	// 4) do-not-break rule: setWidth/setWidthManual/style-popup/manual restore must stay aligned with this profile.
	private getLineArrowStrokeWidthProfile(): { min: number; sliderMax: number; manualMax: number; defaultWidth: number } {
		const shortSide = this.getImageShortSideForStrokeSizing();
		const byPercent = (ratio: number): number => Math.max(1, Math.round(shortSide * ratio));
		const min = byPercent(0.001);
		const sliderMaxRaw = Math.max(min, byPercent(0.05));
		const manualMax = shortSide > 1500 ? 200 : 99;
		const sliderMax = Math.max(min, Math.ceil(sliderMaxRaw / 10) * 10);
		const defaultWidth = Math.max(min, Math.min(sliderMax, byPercent(0.01)));
		return {
			min,
			sliderMax,
			manualMax,
			defaultWidth
		};
	}

	// 🔍 SEARCH: "shape stroke width percent" | "popup close guard" - image-space shape stroke profile for rect/ellipse/polygon
	// CRITICAL for next agent:
	// 1) Shape default = 0.5% of image short side.
	// 2) Shape slider UI max = 5% of image short side, then rounded UP to nearest 10.
	// 3) CRITICAL: manual input cap is 99 normally, and 200 when shortSide > 1500.
	// 4) Same profile applies to Rectangle/Ellipse/Polygon (including rounded-rect via rect tool).
	// 5) do-not-break rule: setWidth/setWidthManual/style-popup limits must stay aligned with this profile.
	private getShapeStrokeWidthProfile(): { min: number; sliderMax: number; manualMax: number; defaultWidth: number } {
		const shortSide = this.getImageShortSideForStrokeSizing();
		const byPercent = (ratio: number): number => Math.max(1, Math.min(96, Math.round(shortSide * ratio)));
		const min = byPercent(0.001);
		const sliderMaxRaw = Math.max(min, byPercent(0.05));
		const sliderMax = Math.max(min, Math.ceil(sliderMaxRaw / 10) * 10);
		const defaultWidth = Math.max(min, Math.min(sliderMax, byPercent(0.005)));
		const manualMax = shortSide > 1500 ? 200 : 99;
		return {
			min,
			sliderMax,
			manualMax,
			defaultWidth
		};
	}

	private defaultShapeStrokeWidthForImage(): number {
		return this.getShapeStrokeWidthProfile().defaultWidth;
	}

	private defaultGeometryStrokeWidthForImage(): number {
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return 2;
		const shortSide = Math.max(1, Math.min(this.imageNatW, this.imageNatH));
		return Math.max(1, Math.round(shortSide * 0.01));
	}

	private isToolWithDefaultGeometryStrokeWidth(tool: DrawingTool): boolean {
		return (
			tool === 'rect' ||
			tool === 'ellipse' ||
			tool === 'polygon' ||
			tool === 'wall' ||
			tool === 'line' ||
			tool === 'offset' ||
			tool === 'arrow' ||
			tool === 'double-arrow'
		);
	}

	private defaultStrokeWidthForTool(tool: DrawingTool): number {
		if (tool === 'eraser') return this.defaultEraserStrokeWidthForImage();
		if (this.isDisplayedShapeStrokeWidthTool(tool)) return this.defaultShapeStrokeWidthForImage();
		if (this.isLineArrowStrokeWidthTool(tool)) return this.getLineArrowStrokeWidthProfile().defaultWidth;
		if (this.isToolWithDefaultGeometryStrokeWidth(tool)) return this.defaultGeometryStrokeWidthForImage();
		return this.strokeWidth;
	}

	// 🔍 SEARCH: "measure subtype persistence" | "dimension commit kind" - maps Tape Measure family UI state onto stored measure geometry.
	// CRITICAL for next agent:
	// 1) Only measure/dimension/auto-dimensions persist on MeasureItem geometry.
	// 2) Guide variants still draft as measure geometry for readout, but commit into guides elsewhere.
	// 3) do-not-break rule: placed Dimension items must always carry measureKind='dimension' plus a persisted dimensionOffset.
	private getStoredMeasureKind(): StoredMeasureKind {
		if (this.activeMeasureSubtool === 'dimension' || this.activeMeasureSubtool === 'auto-dimensions') {
			return this.activeMeasureSubtool;
		}
		return 'measure';
	}

	private sanitizeDimensionMeasureFrom(value: unknown): DimensionMeasureFrom {
		return value === 'inner-face' || value === 'outer-face' ? value : 'centerline';
	}

	// 🔍 SEARCH: "tool default stroke width fallback" | "selection state"
	// CRITICAL for next agent:
	// 1) This fallback is only for first-use/per-image restore-miss paths (session restore always wins).
	// 2) Shape tools (rect/ellipse/polygon) bootstrap from image-size profile (0.4% short side, clamp 1..48).
	// 3) Line/Arrow/Wall keep existing image-short-side bootstrap behavior.
	// 4) do-not-break rule: call this from BOTH setTool() restore-miss and setImageContext() path-change restore-miss.
	private applyDefaultStrokeWidthForTool(tool: DrawingTool): void {
		if (tool === 'eraser') {
			this.applyDefaultEraserStrokeWidthForImage();
			return;
		}
		if (!this.isToolWithDefaultGeometryStrokeWidth(tool)) return;
		const next = this.defaultStrokeWidthForTool(tool);
		this.strokeWidth = Math.max(1, Math.min(this.maxStrokeWidth, Math.round(next)));
	}

	private applyDefaultEraserStrokeWidthForImage(): void {
		const profile = this.getEraserWidthProfile();
		this.strokeWidth = this.clampEraserWidthForMode(profile.defaultWidth, this.eraserMode, false);
		if (this.eraserMode === 'object' || this.eraserMode === 'segment' || this.eraserMode === 'point') {
			this.eraserModeStrokeWidth.set(this.eraserMode, this.strokeWidth);
		}
	}

	private isFlatDepthShapeItem(item: DrawingItem): item is RectItem | EllipseItem | PolygonItem | PieItem {
		// 🔍 SEARCH: "flat depth shape whitelist" | "3d shape depth eligibility"
		// CRITICAL for next agent:
		// 1) Keep this list aligned with the canvas 3D extrusion renderer + drag handle support.
		// 2) Only true flat/profile shapes belong here; line-like/open curve items should stay out.
		// 3) do-not-break rule: if you add a new depth-capable shape, update controller + canvas + style popup together.
		return (
			item.type === 'rect' ||
			item.type === 'ellipse' ||
			item.type === 'polygon' ||
			item.type === 'pie'
		);
	}

	private roundFlatDepth(value: number): number {
		const safe = Number.isFinite(value) ? value : 0;
		return Math.round(safe * 10000) / 10000;
	}

	private flatDepthShortSideNorm(item: DrawingItem): number {
		const bounds = getItemBounds(item);
		const w = Math.max(0, bounds.maxX - bounds.minX);
		const h = Math.max(0, bounds.maxY - bounds.minY);
		return Math.max(0.0005, Math.min(w, h));
	}

	private defaultFlatDepth(item: DrawingItem): number {
		// 🔍 SEARCH: "flat depth default ratio" | "3d auto depth half short side"
		// CRITICAL for next agent:
		// 1) User rule: entering 3D should seed a visible depth around half of the shape short side.
		// 2) Stored depth remains normalized document-space metadata, not screen px.
		// 3) do-not-break rule: keep this in sync with any 3D preview fallback used before commit.
		return this.roundFlatDepth(this.flatDepthShortSideNorm(item) * 0.5);
	}

	private maxFlatDepth(item: DrawingItem): number {
		const shortSide = this.flatDepthShortSideNorm(item);
		return this.roundFlatDepth(Math.max(shortSide * 4, this.defaultFlatDepth(item) * 2));
	}

	private clampFlatDepth(item: DrawingItem, depth: number): number {
		const max = this.maxFlatDepth(item);
		const safe = Number.isFinite(depth) ? depth : this.defaultFlatDepth(item);
		return this.roundFlatDepth(Math.max(0, Math.min(max, safe)));
	}

	private withEnsuredFlatDepth(item: DrawingItem): DrawingItem {
		if (!this.isFlatDepthShapeItem(item)) return item;
		const hasDepth = typeof item.depth === 'number' && Number.isFinite(item.depth);
		const currentDepth = hasDepth ? (item.depth as number) : this.defaultFlatDepth(item);
		const nextDepth = this.clampFlatDepth(item, currentDepth);
		if (hasDepth && Math.abs((item.depth as number) - nextDepth) < 0.0001) return item;
		return { ...item, depth: nextDepth };
	}

	private ensureFlatDepthAcrossDocument(): void {
		let changed = false;
		this.layers = this.layers.map((layer) => {
			let layerChanged = false;
			const nextItems = layer.items.map((item) => {
				const next = this.withEnsuredFlatDepth(item);
				if (next !== item) layerChanged = true;
				return next;
			});
			if (!layerChanged) return layer;
			changed = true;
			return { ...layer, items: nextItems };
		});
		if (!changed) return;
		if (this.draftItem) this.draftItem = this.withEnsuredFlatDepth(this.draftItem);
	}

	get hasSelectedFlatDepthControl(): boolean {
		if (!this.is3DViewing) return false;
		return this.selectedItems.some((item) => this.isFlatDepthShapeItem(item));
	}

	get selectedFlatDepth(): number | null {
		const flat = this.selectedItems.find((item) => this.isFlatDepthShapeItem(item));
		if (!flat) return null;
		if (typeof flat.depth === 'number' && Number.isFinite(flat.depth)) {
			return this.clampFlatDepth(flat, flat.depth);
		}
		return this.defaultFlatDepth(flat);
	}

	get selectedFlatDepthMax(): number {
		const flat = this.selectedItems.find((item) => this.isFlatDepthShapeItem(item));
		if (!flat) return 1;
		return this.maxFlatDepth(flat);
	}

	setSelectedFlatDepth(value: number): void {
		if (!this.is3DViewing || this.isPropertyLocked) return;
		const targets = this.selectedItems.filter((item) => this.isFlatDepthShapeItem(item));
		if (targets.length === 0) return;
		const hasChange = targets.some((item) => {
			const current = typeof item.depth === 'number' && Number.isFinite(item.depth)
				? this.clampFlatDepth(item, item.depth)
				: this.defaultFlatDepth(item);
			const next = this.clampFlatDepth(item, value);
			return Math.abs(current - next) >= 0.0001;
		});
		if (!hasChange) return;

		this.history.push(this.layers);
		this.mapSelectedItemsInLayers((item) => {
			if (!this.isFlatDepthShapeItem(item)) return item;
			return { ...item, depth: this.clampFlatDepth(item, value) };
		});
	}

	get hasBitmapEdits(): boolean {
		return this.bitmapEraseOps.length > 0;
	}

	get bitmapEraseOpsSnapshot(): BitmapEraseOp[] {
		return this.cloneSnapshotValue(this.bitmapEraseOps);
	}

	// 🔍 SEARCH: "selection state" | "history commit" - infer if active image target can preserve transparency
	// Intent: non-alpha targets (e.g. JPG) must show fallback background color during erasing.
	get bitmapTargetSupportsTransparency(): boolean {
		const raw = (this.currentImagePath ?? '').toLowerCase();
		if (!raw) return true;
		const sanitized = raw.split(/[?#]/)[0] ?? raw;
		const dot = sanitized.lastIndexOf('.');
		if (dot < 0 || dot >= sanitized.length - 1) return true;
		const ext = sanitized.slice(dot + 1);
		if (ext === 'jpg' || ext === 'jpeg' || ext === 'pdf') return false;
		return true;
	}

	get bitmapEraserFallbackColor(): string {
		const raw = (this.fillColor ?? '').trim();
		if (!raw) return '#ffffff';
		if (!raw.startsWith('#')) return raw;
		const { r, g, b, a } = this.parseHexRgba(raw);
		if (a <= 0) return '#ffffff';
		return `rgb(${r}, ${g}, ${b})`;
	}

	// 🔍 SEARCH: "selection state" | "history commit" - serializes active area selection into bitmap-op clip metadata
	// CRITICAL for next agent:
	// 1) Clip is captured at op creation so history/export stay deterministic.
	// 2) Mode + parts must stay normalized coordinates to match bitmap-erase.ts.
	// 3) do-not-break rule: no active area selection => erase affects full current layer.
	private resolveBitmapEraseSelectionClip(): { clipMode: BitmapEraseClipMode; clipParts: BitmapEraseClipPart[] } | null {
		const parts = this.areaSelectionParts;
		if (parts.length === 0) return null;
		const mode = this.activeAreaSelection?.mode ?? this.areaSelectionMode;
		const clipMode: BitmapEraseClipMode =
			mode === 'ellipse' || mode === 'lasso' || mode === 'polygon' || mode === 'wand'
				? mode
				: 'rect';
		const clipParts = parts.map((part) => ({
			minX: clamp01(part.minX),
			minY: clamp01(part.minY),
			maxX: clamp01(part.maxX),
			maxY: clamp01(part.maxY)
		}));
		return clipParts.length > 0 ? { clipMode, clipParts } : null;
	}

	private bumpBitmapEditVersion(): void {
		this.bitmapEditVersion += 1;
	}

	private pushBitmapHistory(): void {
		this.bitmapPast = [...this.bitmapPast, this.cloneSnapshotValue(this.bitmapEraseOps)];
		if (this.bitmapPast.length > this.bitmapHistoryMaxEntries) {
			this.bitmapPast = this.bitmapPast.slice(this.bitmapPast.length - this.bitmapHistoryMaxEntries);
		}
		this.bitmapFuture = [];
	}

	private restoreBitmapUndo(): boolean {
		if (this.bitmapPast.length === 0) return false;
		const prev = this.bitmapPast[this.bitmapPast.length - 1];
		this.bitmapPast = this.bitmapPast.slice(0, -1);
		this.bitmapFuture = [...this.bitmapFuture, this.cloneSnapshotValue(this.bitmapEraseOps)];
		this.bitmapEraseOps = this.cloneSnapshotValue(prev);
		this.bumpBitmapEditVersion();
		return true;
	}

	private restoreBitmapRedo(): boolean {
		if (this.bitmapFuture.length === 0) return false;
		const next = this.bitmapFuture[this.bitmapFuture.length - 1];
		this.bitmapFuture = this.bitmapFuture.slice(0, -1);
		this.bitmapPast = [...this.bitmapPast, this.cloneSnapshotValue(this.bitmapEraseOps)];
		this.bitmapEraseOps = this.cloneSnapshotValue(next);
		this.bumpBitmapEditVersion();
		return true;
	}

	private setBitmapEraseOps(nextOps: BitmapEraseOp[]): void {
		this.bitmapEraseOps = this.cloneSnapshotValue(nextOps);
		this.bumpBitmapEditVersion();
	}

	private parseHexRgba(hex: string): { r: number; g: number; b: number; a: number } {
		const raw = (hex || '').replace('#', '');
		if (raw.length === 8) {
			return {
				r: parseInt(raw.slice(0, 2), 16) || 0,
				g: parseInt(raw.slice(2, 4), 16) || 0,
				b: parseInt(raw.slice(4, 6), 16) || 0,
				a: parseInt(raw.slice(6, 8), 16) || 255
			};
		}
		if (raw.length === 4) {
			return {
				r: parseInt(raw[0] + raw[0], 16) || 0,
				g: parseInt(raw[1] + raw[1], 16) || 0,
				b: parseInt(raw[2] + raw[2], 16) || 0,
				a: parseInt(raw[3] + raw[3], 16) || 255
			};
		}
		if (raw.length === 3) {
			return {
				r: parseInt(raw[0] + raw[0], 16) || 0,
				g: parseInt(raw[1] + raw[1], 16) || 0,
				b: parseInt(raw[2] + raw[2], 16) || 0,
				a: 255
			};
		}
		return {
			r: parseInt(raw.slice(0, 2), 16) || 0,
			g: parseInt(raw.slice(2, 4), 16) || 0,
			b: parseInt(raw.slice(4, 6), 16) || 0,
			a: 255
		};
	}

	private colorDistanceRgba(a: { r: number; g: number; b: number; a: number }, b: { r: number; g: number; b: number; a: number }, alphaAware: boolean): number {
		const dr = a.r - b.r;
		const dg = a.g - b.g;
		const db = a.b - b.b;
		if (!alphaAware) return Math.sqrt(dr * dr + dg * dg + db * db);
		const da = (a.a - b.a) * 0.7;
		return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
	}

	private matchesFillColor(targetHex: string, candidateHex: string): boolean {
		const ta = this.parseHexRgba(targetHex);
		const ca = this.parseHexRgba(candidateHex);
		return this.colorDistanceRgba(ta, ca, this.fillAlphaAware) <= this.fillTolerance;
	}

	private defaultGridSizeForImage(): number {
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return 50;
		const shortSide = Math.min(this.imageNatW, this.imageNatH);
		const raw = shortSide / 40;
		const rounded = shortSide < 1000
			? Math.round(raw / 5) * 5
			: Math.max(50, Math.round(raw / 100) * 100);
		return Math.max(5, Math.min(500, rounded));
	}

	/** Save per-image prefs (guides + gridSize + gridMajorEvery) keyed by currentImagePath. */
	private saveImagePrefs(): void {
		if (!this.currentImagePath) return;
		void drawing.loadSettings().then((file) => {
			const map = (file.imagePrefs as Record<string, unknown>) ?? {};
			const updated = { ...map, [this.currentImagePath!]: {
				gridSize: this.gridSize,
				gridMajorEvery: this.gridMajorEvery,
				guides: this.guides
			}};
			void drawing.saveSettings({ imagePrefs: updated });
		}).catch(() => { /* skip */ });
	}

	/** Load per-image prefs for the given path. Resets guides + gridSize + gridMajorEvery if no saved state. */
	private loadImagePrefs(path: string): void {
		const defaultGridSize = this.defaultGridSizeForImage();
		this.guides = [];
		this.gridSize = defaultGridSize;
		this.gridMajorEvery = 4;
		void drawing.loadSettings().then((file) => {
			try {
				const map = (file.imagePrefs as Record<string, unknown>) ?? {};
				const entry = map[path];
				if (!entry || typeof entry !== 'object') return;
				const e = entry as Record<string, unknown>;
				if (typeof e.gridSize === 'number' && e.gridSize >= 5 && e.gridSize <= 500) this.gridSize = e.gridSize;
				if (typeof e.gridMajorEvery === 'number' && e.gridMajorEvery >= 1 && e.gridMajorEvery <= 20) this.gridMajorEvery = e.gridMajorEvery;
				this.guides = Array.isArray(e.guides)
					? (e.guides as Array<{ axis: string; pos: number; locked?: unknown }>)
						.filter(g => (g.axis === 'x' || g.axis === 'y') && typeof g.pos === 'number')
						.map(g => ({ axis: g.axis as 'x' | 'y', pos: g.pos, locked: g.locked === true }))
					: [];
			} catch { /* ignore */ }
		}).catch(() => { /* ignore */ });
	}

	/**
	 * Set the current image context (path + dimensions).
	 * Loads per-image prefs (guides, gridSize) and re-runs ruler mode auto-detection.
	 * Call this whenever the displayed image changes.
	 */
	setImageContext(path: string, natW: number, natH: number): void {
		if (path === this.currentImagePath && this.imageNatW === natW && this.imageNatH === natH) return;
		const previousPath = this.currentImagePath;
		const pathChanged = path !== this.currentImagePath;
		if (pathChanged) {
			this.rememberCurrentToolSessionState(this.activeTool, previousPath);
		}
		this.currentImagePath = path;
		this.imageNatW = natW;
		this.imageNatH = natH;
		if (pathChanged) {
				this.guidesVisible = true;
			this.loadImagePrefs(path);
			this.draftGuide = null;
		}
		this.autoDetectRulerMode(natW, natH, path);
		if (pathChanged) {
			const restored = this.restoreToolSessionState(this.activeTool, path);
			if (!restored) {
				this.applyDefaultStrokeWidthForTool(this.activeTool);
			}
		}
	}

	/** Serialize current prefs to localStorage. Called after each relevant setter. */
	private savePrefs(): void {
		try {
			const colorMemory: Record<string, { stroke: string; fill: string }> = {};
			this.toolColorMemory.forEach((v, k) => { colorMemory[k] = v; });
			const prefs = {
				activeTool: this.activeTool,
				strokeColor: this.strokeColor,
				fillColor: this.fillColor,
				strokeWidth: this.strokeWidth,
				opacity: this.opacity,
				fontSize: this.fontSize,
				arrowHead: this.arrowHead,
				fillEnabled: this.fillEnabled,
				snapEnabled: this.snapEnabled,
				angleLockEnabled: this.angleLockEnabled,
				activeBrushPreset: this.activeBrushPreset,
				activeBrushSubtool: this.activeBrushSubtool,
				brushHardness: this.brushHardness,
				brushSpacing: this.brushSpacing,
				brushFlow: this.brushFlow,
				brushSmoothing: this.brushSmoothing,
				colorReplaceTolerance: this.colorReplaceTolerance,
				colorReplaceSampling: this.colorReplaceSampling,
				colorReplaceLimits: this.colorReplaceLimits,
				activeRetouchSubtool: this.activeRetouchSubtool,
				retouchStrength: this.retouchStrength,
				retouchExposure: this.retouchExposure,
				retouchFlow: this.retouchFlow,
				retouchSampleAllLayers: this.retouchSampleAllLayers,
				retouchSampleSource: this.retouchSampleSource,
				retouchStructure: this.retouchStructure,
				retouchColorBlend: this.retouchColorBlend,
				retouchMode: this.retouchMode,
				recentBrushPresets: this.recentBrushPresets,
				strokeAlign: this.strokeAlign,
				precisionSnapEnabled: this.precisionSnapEnabled,
				layerDrawEnabled: this.layerDrawEnabled,
				textBackground: this.textBackground,
				lineEndShape: this.lineEndShape,
				lineStyle: this.lineStyle,
				activeLineSubtool: this.activeLineSubtool,
				activeMeasureSubtool: this.activeMeasureSubtool,
				dimensionMeasureFrom: this.dimensionMeasureFrom,
				measureReadoutPosition: this.measureReadoutPosition,
				measureContinuous: this.measureContinuous,
				measureShowDeltas: this.measureShowDeltas,
				measureScaleByReference: this.measureScaleByReference,
				offsetDistancePx: this.offsetDistancePx,
				wallThicknessPx: this.getWallThicknessPx(),
				wallSnap90: this.wallSnap90,
				wallAutoJoin: this.wallAutoJoin,
				wallCornerType: this.wallCornerType,
				wallShowCenterline: this.wallShowCenterline,
				wallLengthLabel: this.wallLengthLabel,
				angleSnapStep: this.angleSnapStep,
				lengthSnapStep: this.lengthSnapStep,
				disableAllSnap: this.disableAllSnap,
				lineEndpointTolerancePx: this.lineEndpointTolerancePx,
				objectSelectClickTolerancePx: this.objectSelectClickTolerancePx,
				objectSelectEdgePriorityTolerancePx: this.objectSelectEdgePriorityTolerancePx,
				objectSelectSnapToEndpoints: this.objectSelectSnapToEndpoints,
				objectSelectPreferEdgeOverFace: this.objectSelectPreferEdgeOverFace,
				objectSelectHaloColor: this.objectSelectHaloColor,
				objectSelectHaloOpacity: this.objectSelectHaloOpacity,
				objectSelectHaloWidthPx: this.objectSelectHaloWidthPx,
				objectSelectHaloStyle: this.objectSelectHaloStyle,
				activeShapeSubtool: this.activeShapeSubtool,
				textMode: this.textMode,
				penMode: this.penMode,
				eraserMode: this.eraserMode,
				eraserHardness: this.eraserHardness,
				eraserTolerance: this.eraserTolerance,
				eraserMagicContiguous: this.eraserMagicContiguous,
				eraserMagicAntiAlias: this.eraserMagicAntiAlias,
				eraserMagicSampleAllLayers: this.eraserMagicSampleAllLayers,
				eraserSegmentAffectedTarget: this.eraserSegmentAffectedTarget,
				eraserSegmentAutoCloseShape: this.eraserSegmentAutoCloseShape,
				eraserSegmentKeepFillAfterCut: this.eraserSegmentKeepFillAfterCut,
				eraserSegmentSnapToNode: this.eraserSegmentSnapToNode,
				eraserSegmentPreviewHighlight: this.eraserSegmentPreviewHighlight,
				eraserPointTypeFilter: this.eraserPointTypeFilter,
				eraserPointAutoReconnect: this.eraserPointAutoReconnect,
				eraserPointKeepShapeClosed: this.eraserPointKeepShapeClosed,
				eraserPointSnapToNode: this.eraserPointSnapToNode,
				eraserPointPreviewHighlight: this.eraserPointPreviewHighlight,
				cornerRadius: this.cornerRadius,
				polygonSides: this.polygonSides,
				polygonMode: this.polygonMode,
				polygonSnapEnabled: this.polygonSnapEnabled,
				polygonRotationLocked: this.polygonRotationLocked,
				rectShadowCell: this.rectShadowCell,
				fillTolerance: this.fillTolerance,
				fillContiguous: this.fillContiguous,
				fillAllLayers: this.fillAllLayers,
				wandAntiAlias: this.wandAntiAlias,
				fillDiagonalNeighbors: this.fillDiagonalNeighbors,
				fillAlphaAware: this.fillAlphaAware,
				fillPreviewEnabled: this.fillPreviewEnabled,
				fillSelectionOnly: this.fillSelectionOnly,
				recentFillColors: this.recentFillColors,
				smartFillStrength: this.smartFillStrength,
				smartFillFeather: this.smartFillFeather,
				smartFillPreserveEdges: this.smartFillPreserveEdges,
				fillMode: this.fillMode,
				gradientType: this.gradientType,
				gradientReverse: this.gradientReverse,
				gradientDither: this.gradientDither,
				gradientMidpoint: this.gradientMidpoint,
				areaSelectionMode: this.areaSelectionMode,
				isUserRulesOff: this.isUserRulesOff,
				isUserRulesForcedOn: this.isUserRulesForcedOn,
				// Legacy compatibility keys (older builds)
				isUserRulersOn: this.isShowRules,
				hasUserRulersPreference: this.hasUserRulersPreference,
				isUserGridOn: this.isUserGridOn,
				gridShowMinor: this.gridShowMinor,
				gridSnapEnabled: this.gridSnapEnabled,
				gridColor: this.gridColor,
				gridMinorColor: this.gridMinorColor,
				gridMajorColor: this.gridMajorColor,
				gridMinorLineWidth: this.gridMinorLineWidth,
				gridMinorLineType: this.gridMinorLineType,
				gridMinorOpacity: this.gridMinorOpacity,
				gridMajorLineWidth: this.gridMajorLineWidth,
				gridMajorLineType: this.gridMajorLineType,
				gridMajorOpacity: this.gridMajorOpacity,
				gridCenterLineWidth: this.gridCenterLineWidth,
				gridCenterLineType: this.gridCenterLineType,
				gridCenterLineColor: this.gridCenterLineColor,
				gridCenterLineOpacity: this.gridCenterLineOpacity,
				guidesLineWidth: this.guidesLineWidth,
				guidesLineType: this.guidesLineType,
				guidesLineColor: this.guidesLineColor,
				guidesLineOpacity: this.guidesLineOpacity,
				gridSnapDistance: this.gridSnapDistance,
				smartGuidesEnabled: this.smartGuides.enabled,
				smartGuidesSnapEnabled: this.smartGuides.snapEnabled,
				smartGuidesTolerancePx: this.smartGuides.tolerancePx,
				gridOffsetX: this.gridOffsetX,
				gridOffsetY: this.gridOffsetY,
				gridIsometricType: this.gridIsometricType,
				// guides and gridSize are per-image → saved in saveImagePrefs()
				rulerUnit: this.rulerUnit,
				rulerFontSize: this.rulerFontSize,
				rulerCursorFontSize: this.rulerCursorFontSize,
				rulerBgColor: this.rulerBgColor,
				rulerCursorGuidesVisible: this.rulerCursorGuidesVisible,
				rulerCursorGuideWidth: this.rulerCursorGuideWidth,
				rulerCursorGuideType: this.rulerCursorGuideType,
				rulerCursorGuideColor: this.rulerCursorGuideColor,
				rulerCursorGuideOpacity: this.rulerCursorGuideOpacity,
				rulerMode: this.rulerMode,
				rulerScaleFactor: this.rulerScaleFactor,
				colorMemory,
			};
			void drawing.saveSettings({ toolPrefs: prefs });
		} catch {
			// prefs serialization error — silently skip
		}
	}

	/** Load prefs via settings.ts. Call this when draw mode is activated (async-friendly). */
	async loadPrefs(): Promise<void> {
		try {
			const file = await drawing.loadSettings();
		const stored = (file.toolPrefs as Record<string, unknown>) ?? null;
			if (!stored) return;
			const p = stored as Record<string, unknown>;
			if (typeof p.activeTool === 'string') this.activeTool = p.activeTool as DrawingTool;
			if (typeof p.strokeColor === 'string') this.strokeColor = p.strokeColor;
			if (typeof p.fillColor === 'string') this.fillColor = p.fillColor;
			if (typeof p.strokeWidth === 'number') this.strokeWidth = clampWidth(p.strokeWidth);
			if (typeof p.opacity === 'number') this.opacity = clampOpacity(p.opacity);
			if (typeof p.fontSize === 'number') this.fontSize = clampFontSize(p.fontSize);
			if (typeof p.arrowHead === 'boolean') this.arrowHead = p.arrowHead;
			if (typeof p.fillEnabled === 'boolean') this.fillEnabled = p.fillEnabled;
			if (typeof p.snapEnabled === 'boolean') this.snapEnabled = p.snapEnabled;
			if (typeof p.angleLockEnabled === 'boolean') this.angleLockEnabled = p.angleLockEnabled;
			const validBrushPresets = ['round-hard','round-soft','pencil','marker','crayon','airbrush','watercolor','oil','calligraphy','flat','custom'];
			if (typeof p.activeBrushPreset === 'string' && validBrushPresets.includes(p.activeBrushPreset)) this.activeBrushPreset = p.activeBrushPreset as typeof this.activeBrushPreset;
			if (p.activeBrushSubtool === 'brush' || p.activeBrushSubtool === 'pencil' || p.activeBrushSubtool === 'marker' || p.activeBrushSubtool === 'color-replacement') {
				this.activeBrushSubtool = p.activeBrushSubtool;
			}
			if (typeof p.brushHardness === 'number') this.brushHardness = p.brushHardness;
			if (typeof p.brushSpacing === 'number') this.brushSpacing = p.brushSpacing;
			if (typeof p.brushFlow === 'number' && p.brushFlow >= 0.05 && p.brushFlow <= 1) this.brushFlow = p.brushFlow;
			if (typeof p.brushSmoothing === 'number' && p.brushSmoothing >= 0 && p.brushSmoothing <= 1) this.brushSmoothing = p.brushSmoothing;
			if (typeof p.colorReplaceTolerance === 'number' && p.colorReplaceTolerance >= 0 && p.colorReplaceTolerance <= 255) this.colorReplaceTolerance = p.colorReplaceTolerance;
			if (p.colorReplaceSampling === 'continuous' || p.colorReplaceSampling === 'once' || p.colorReplaceSampling === 'background-swatch') this.colorReplaceSampling = p.colorReplaceSampling;
			if (p.colorReplaceLimits === 'contiguous' || p.colorReplaceLimits === 'discontiguous') this.colorReplaceLimits = p.colorReplaceLimits;
			if (
				p.activeRetouchSubtool === 'spot-healing-brush' ||
				p.activeRetouchSubtool === 'healing-brush' ||
				p.activeRetouchSubtool === 'magic-replace' ||
				p.activeRetouchSubtool === 'patch' ||
				p.activeRetouchSubtool === 'red-eye' ||
				p.activeRetouchSubtool === 'content-aware-move' ||
				p.activeRetouchSubtool === 'clone-tool' ||
				p.activeRetouchSubtool === 'blur' ||
				p.activeRetouchSubtool === 'sharpen' ||
				p.activeRetouchSubtool === 'smudge' ||
				p.activeRetouchSubtool === 'dodge' ||
				p.activeRetouchSubtool === 'burn' ||
				p.activeRetouchSubtool === 'sponge'
			) this.activeRetouchSubtool = p.activeRetouchSubtool;
			if (typeof p.retouchStrength === 'number' && p.retouchStrength >= 0 && p.retouchStrength <= 1) this.retouchStrength = p.retouchStrength;
			if (typeof p.retouchExposure === 'number' && p.retouchExposure >= 0 && p.retouchExposure <= 1) this.retouchExposure = p.retouchExposure;
			if (typeof p.retouchFlow === 'number' && p.retouchFlow >= 0 && p.retouchFlow <= 1) this.retouchFlow = p.retouchFlow;
			if (typeof p.retouchSampleAllLayers === 'boolean') this.retouchSampleAllLayers = p.retouchSampleAllLayers;
			if (p.retouchSampleSource === 'current-layer' || p.retouchSampleSource === 'all-layers') this.retouchSampleSource = p.retouchSampleSource;
			if (typeof p.retouchStructure === 'number' && p.retouchStructure >= 0 && p.retouchStructure <= 10) this.retouchStructure = p.retouchStructure;
			if (typeof p.retouchColorBlend === 'number' && p.retouchColorBlend >= 0 && p.retouchColorBlend <= 10) this.retouchColorBlend = p.retouchColorBlend;
			if (
				p.retouchMode === 'content-aware' ||
				p.retouchMode === 'source' ||
				p.retouchMode === 'destination' ||
				p.retouchMode === 'replace' ||
				p.retouchMode === 'move' ||
				p.retouchMode === 'extend' ||
				p.retouchMode === 'saturate' ||
				p.retouchMode === 'desaturate' ||
				p.retouchMode === 'shadows' ||
				p.retouchMode === 'midtones' ||
				p.retouchMode === 'highlights'
			) this.retouchMode = p.retouchMode;
			if (Array.isArray(p.recentBrushPresets)) {
				const validIds = validBrushPresets.filter(id => id !== 'custom');
				this.recentBrushPresets = (p.recentBrushPresets as string[]).filter(r => validIds.includes(r)) as BrushPresetId[];
			}
			if (p.strokeAlign === 'center' || p.strokeAlign === 'inside' || p.strokeAlign === 'outside') this.strokeAlign = p.strokeAlign;
			if (typeof p.precisionSnapEnabled === 'boolean') this.precisionSnapEnabled = p.precisionSnapEnabled;
			if (typeof p.layerDrawEnabled === 'boolean') this.layerDrawEnabled = p.layerDrawEnabled;
			if (typeof p.textBackground === 'boolean') this.textBackground = p.textBackground;
			const validLineStyles = ['solid','dashed','dash-dot','dotted','center','phantom','hidden','break','revision'];
			if (typeof p.lineStyle === 'string' && validLineStyles.includes(p.lineStyle)) this.lineStyle = p.lineStyle as typeof this.lineStyle;
			if (p.lineEndShape === 'flat' || p.lineEndShape === 'round') this.lineEndShape = p.lineEndShape;
			if (p.activeLineSubtool === 'line' || p.activeLineSubtool === 'double-line' || p.activeLineSubtool === 'arc' || p.activeLineSubtool === 'bezier') this.activeLineSubtool = p.activeLineSubtool;
			else if (this.activeTool === 'offset' || this.activeTool === 'wall') this.activeLineSubtool = 'double-line';
			else if (this.activeTool === 'arc' || this.activeTool === 'bezier') this.activeLineSubtool = this.activeTool;
			if (p.activeMeasureSubtool === 'measure' || p.activeMeasureSubtool === 'dimension' || p.activeMeasureSubtool === 'auto-dimensions' || p.activeMeasureSubtool === 'guide-lines' || p.activeMeasureSubtool === 'guide-point') {
				this.activeMeasureSubtool = p.activeMeasureSubtool;
			}
			this.dimensionMeasureFrom = this.sanitizeDimensionMeasureFrom(p.dimensionMeasureFrom);
			if (p.measureReadoutPosition === 'near-cursor' || p.measureReadoutPosition === 'status-bar' || p.measureReadoutPosition === 'both') {
				this.measureReadoutPosition = p.measureReadoutPosition;
			}
			if (typeof p.measureContinuous === 'boolean') this.measureContinuous = p.measureContinuous;
			if (typeof p.measureShowDeltas === 'boolean') this.measureShowDeltas = p.measureShowDeltas;
			if (typeof p.measureScaleByReference === 'boolean') this.measureScaleByReference = p.measureScaleByReference;
			const validAngleSnaps = [0, 15, 30, 45, 60, 90];
			if (typeof p.angleSnapStep === 'number' && validAngleSnaps.includes(p.angleSnapStep)) this.angleSnapStep = p.angleSnapStep as 0 | 15 | 30 | 45 | 60 | 90;
			const validShapeSubtools = ['rect', 'rounded-rect', 'ellipse', 'polygon', 'wall'];
			if (typeof p.activeShapeSubtool === 'string' && validShapeSubtools.includes(p.activeShapeSubtool)) this.activeShapeSubtool = p.activeShapeSubtool as typeof this.activeShapeSubtool;
			if (p.textMode === 'text' || p.textMode === 'vector-annotation') this.textMode = p.textMode;
			if (p.penMode === 'pen' || p.penMode === 'bezier' || p.penMode === 'arc' || p.penMode === 'pie') this.penMode = p.penMode;
			if (p.eraserMode === 'smart' || p.eraserMode === 'object' || p.eraserMode === 'background' || p.eraserMode === 'magic' || p.eraserMode === 'segment' || p.eraserMode === 'point') this.eraserMode = p.eraserMode;
			else if (p.eraserMode === 'soft') this.eraserMode = 'smart';
			else if (p.eraserMode === 'hard') this.eraserMode = 'background';
			if (typeof p.eraserHardness === 'number' && p.eraserHardness >= 0.05 && p.eraserHardness <= 1) this.eraserHardness = p.eraserHardness;
			if (typeof p.eraserTolerance === 'number' && Number.isFinite(p.eraserTolerance)) this.eraserTolerance = Math.max(0, Math.min(255, Math.round(p.eraserTolerance)));
			if (typeof p.eraserMagicContiguous === 'boolean') this.eraserMagicContiguous = p.eraserMagicContiguous;
			if (typeof p.eraserMagicAntiAlias === 'boolean') this.eraserMagicAntiAlias = p.eraserMagicAntiAlias;
			if (typeof p.eraserMagicSampleAllLayers === 'boolean') this.eraserMagicSampleAllLayers = p.eraserMagicSampleAllLayers;
			if (p.eraserSegmentAffectedTarget === 'path' || p.eraserSegmentAffectedTarget === 'stroke' || p.eraserSegmentAffectedTarget === 'polygon-edge') this.eraserSegmentAffectedTarget = p.eraserSegmentAffectedTarget;
			if (typeof p.eraserSegmentAutoCloseShape === 'boolean') this.eraserSegmentAutoCloseShape = p.eraserSegmentAutoCloseShape;
			if (typeof p.eraserSegmentKeepFillAfterCut === 'boolean') this.eraserSegmentKeepFillAfterCut = p.eraserSegmentKeepFillAfterCut;
			if (typeof p.eraserSegmentSnapToNode === 'boolean') this.eraserSegmentSnapToNode = p.eraserSegmentSnapToNode;
			if (typeof p.eraserSegmentPreviewHighlight === 'boolean') this.eraserSegmentPreviewHighlight = p.eraserSegmentPreviewHighlight;
			if (p.eraserPointTypeFilter === 'corner' || p.eraserPointTypeFilter === 'smooth' || p.eraserPointTypeFilter === 'any') this.eraserPointTypeFilter = p.eraserPointTypeFilter;
			if (typeof p.eraserPointAutoReconnect === 'boolean') this.eraserPointAutoReconnect = p.eraserPointAutoReconnect;
			if (typeof p.eraserPointKeepShapeClosed === 'boolean') this.eraserPointKeepShapeClosed = p.eraserPointKeepShapeClosed;
			if (typeof p.eraserPointSnapToNode === 'boolean') this.eraserPointSnapToNode = p.eraserPointSnapToNode;
			if (typeof p.eraserPointPreviewHighlight === 'boolean') this.eraserPointPreviewHighlight = p.eraserPointPreviewHighlight;
			if (typeof p.cornerRadius === 'number' && p.cornerRadius >= 0) this.cornerRadius = Math.max(0, Math.min(50, Math.round(p.cornerRadius)));
			if (typeof p.polygonSides === 'number') this.polygonSides = Math.max(3, Math.min(24, Math.round(p.polygonSides)));
			if (p.polygonMode === 'regular' || p.polygonMode === 'free') this.polygonMode = p.polygonMode;
			if (typeof p.polygonSnapEnabled === 'boolean') this.polygonSnapEnabled = p.polygonSnapEnabled;
			if (typeof p.polygonRotationLocked === 'boolean') this.polygonRotationLocked = p.polygonRotationLocked;
			if (typeof p.rectShadowCell === 'number' && p.rectShadowCell >= 0 && p.rectShadowCell <= 8) this.rectShadowCell = Math.round(p.rectShadowCell);
			const validLengthSnaps = [0, 50, 100, 200];
			if (typeof p.lengthSnapStep === 'number' && validLengthSnaps.includes(p.lengthSnapStep)) this.lengthSnapStep = p.lengthSnapStep as 0 | 50 | 100 | 200;
			if (typeof p.disableAllSnap === 'boolean') this.disableAllSnap = p.disableAllSnap;
			// 🔍 SEARCH: "line snapping load enforce" | "line properties snap toggle" - keep Line-family properties snapping ON when restoring prefs
			// CRITICAL for next agent:
			// 1) If restored active tool is in the Line family, snapping must come up ON.
			// 2) Controller stores inverse semantics (`disableAllSnap`), so ON = false.
			// 3) do-not-break rule: this guard is scoped to active Line-family restore only.
			if (this.activeTool === 'line' || this.activeTool === 'offset' || this.activeTool === 'wall') this.disableAllSnap = false;
			if (typeof p.offsetDistancePx === 'number' && Number.isFinite(p.offsetDistancePx)) this.offsetDistancePx = Math.max(1, Math.min(99999, Math.round(p.offsetDistancePx)));
			if (typeof p.wallThicknessPx === 'number' && Number.isFinite(p.wallThicknessPx)) {
				this.wallThickness = this.wallThicknessNormFromPx(p.wallThicknessPx);
			}
			if (typeof p.wallSnap90 === 'boolean') this.wallSnap90 = p.wallSnap90;
			if (typeof p.wallAutoJoin === 'boolean') this.wallAutoJoin = p.wallAutoJoin;
			if (p.wallCornerType === 'miter' || p.wallCornerType === 'bevel' || p.wallCornerType === 'round') this.wallCornerType = p.wallCornerType;
			if (typeof p.wallShowCenterline === 'boolean') this.wallShowCenterline = p.wallShowCenterline;
			if (typeof p.wallLengthLabel === 'boolean') this.wallLengthLabel = p.wallLengthLabel;
			if (typeof p.lineEndpointTolerancePx === 'number' && Number.isFinite(p.lineEndpointTolerancePx)) {
				this.lineEndpointTolerancePx = Math.max(1, Math.round(p.lineEndpointTolerancePx));
			}
			if (typeof p.objectSelectClickTolerancePx === 'number' && Number.isFinite(p.objectSelectClickTolerancePx)) {
				this.objectSelectClickTolerancePx = this.sanitizeObjectSelectTolerancePx(p.objectSelectClickTolerancePx);
			}
			if (typeof p.objectSelectEdgePriorityTolerancePx === 'number' && Number.isFinite(p.objectSelectEdgePriorityTolerancePx)) {
				this.objectSelectEdgePriorityTolerancePx = this.sanitizeObjectSelectTolerancePx(p.objectSelectEdgePriorityTolerancePx);
			}
			if (typeof p.objectSelectSnapToEndpoints === 'boolean') {
				this.objectSelectSnapToEndpoints = p.objectSelectSnapToEndpoints;
			}
			if (typeof p.objectSelectPreferEdgeOverFace === 'boolean') {
				this.objectSelectPreferEdgeOverFace = p.objectSelectPreferEdgeOverFace;
			}
			if (typeof p.objectSelectHaloColor === 'string') {
				this.objectSelectHaloColor = this.sanitizeObjectSelectHaloColor(p.objectSelectHaloColor);
			}
			if (typeof p.objectSelectHaloOpacity === 'number' && Number.isFinite(p.objectSelectHaloOpacity)) {
				this.objectSelectHaloOpacity = this.sanitizeObjectSelectHaloOpacity(p.objectSelectHaloOpacity);
			}
			if (typeof p.objectSelectHaloWidthPx === 'number' && Number.isFinite(p.objectSelectHaloWidthPx)) {
				this.objectSelectHaloWidthPx = this.sanitizeObjectSelectHaloWidthPx(p.objectSelectHaloWidthPx);
			}
			if (typeof p.objectSelectHaloStyle === 'string') {
				this.objectSelectHaloStyle = this.sanitizeObjectSelectHaloStyle(p.objectSelectHaloStyle);
			}
			// Preferred field
			if (typeof p.isUserRulesForcedOn === 'boolean') {
				this.isUserRulesForcedOn = p.isUserRulesForcedOn;
				if (this.isUserRulesForcedOn) this.isUserRulesOff = false;
			}
			if (typeof p.isUserRulesOff === 'boolean') {
				this.isUserRulesOff = p.isUserRulesOff;
			} else if (typeof p.hasUserRulersPreference === 'boolean') {
				// Legacy compatibility
				const hasPref = p.hasUserRulersPreference;
				const legacyOn =
					typeof p.isUserRulersOn === 'boolean'
						? p.isUserRulersOn
						: (typeof p.rulersVisible === 'boolean' ? p.rulersVisible : true);
				this.isUserRulesForcedOn = hasPref ? legacyOn : false;
				this.isUserRulesOff = hasPref ? !legacyOn : false;
			} else if (typeof p.rulersVisible === 'boolean') {
				this.isUserRulesForcedOn = p.rulersVisible;
				this.isUserRulesOff = !p.rulersVisible;
			}
			if (this.isUserRulesOff) this.isUserRulesForcedOn = false;
			// New field: isUserGridOn (with backward-compat fallback from old 'gridVisible')
			if (typeof p.isUserGridOn === 'boolean') this.isUserGridOn = p.isUserGridOn;
			else if (typeof p.gridVisible === 'boolean') this.isUserGridOn = p.gridVisible;
			// gridSize and guides are now per-image — loaded in loadImagePrefs()
			if (typeof p.gridMajorEvery === 'number' && p.gridMajorEvery >= 1 && p.gridMajorEvery <= 20) this.gridMajorEvery = p.gridMajorEvery;
			if (typeof p.gridShowMinor === 'boolean') this.gridShowMinor = p.gridShowMinor;
			if (typeof p.gridSnapEnabled === 'boolean') this.gridSnapEnabled = p.gridSnapEnabled;
			if (typeof p.gridColor === 'string' && p.gridColor.trim().length > 0) this.gridColor = p.gridColor;
			if (typeof p.gridMinorColor === 'string' && p.gridMinorColor.trim().length > 0) this.gridMinorColor = p.gridMinorColor;
			else if (typeof p.gridColor === 'string' && p.gridColor.trim().length > 0) this.gridMinorColor = p.gridColor;
			if (typeof p.gridMajorColor === 'string' && p.gridMajorColor.trim().length > 0) this.gridMajorColor = p.gridMajorColor;
			else if (typeof p.gridColor === 'string' && p.gridColor.trim().length > 0) this.gridMajorColor = p.gridColor;
			if (typeof p.gridMinorLineWidth === 'number' && Number.isFinite(p.gridMinorLineWidth)) this.gridMinorLineWidth = Math.max(0, Math.min(10, Math.round(p.gridMinorLineWidth)));
			if (p.gridMinorLineType === 'solid' || p.gridMinorLineType === 'dashed' || p.gridMinorLineType === 'dash-dot' || p.gridMinorLineType === 'dotted' || p.gridMinorLineType === 'center' || p.gridMinorLineType === 'phantom') this.gridMinorLineType = p.gridMinorLineType;
			if (typeof p.gridMinorOpacity === 'number' && Number.isFinite(p.gridMinorOpacity)) this.gridMinorOpacity = Math.max(0, Math.min(100, Math.round(p.gridMinorOpacity)));
			if (typeof p.gridMajorLineWidth === 'number' && Number.isFinite(p.gridMajorLineWidth)) this.gridMajorLineWidth = Math.max(0, Math.min(10, Math.round(p.gridMajorLineWidth)));
			if (p.gridMajorLineType === 'solid' || p.gridMajorLineType === 'dashed' || p.gridMajorLineType === 'dash-dot' || p.gridMajorLineType === 'dotted' || p.gridMajorLineType === 'center' || p.gridMajorLineType === 'phantom') this.gridMajorLineType = p.gridMajorLineType;
			if (typeof p.gridMajorOpacity === 'number' && Number.isFinite(p.gridMajorOpacity)) this.gridMajorOpacity = Math.max(0, Math.min(100, Math.round(p.gridMajorOpacity)));
			if (typeof p.gridCenterLineWidth === 'number' && Number.isFinite(p.gridCenterLineWidth)) this.gridCenterLineWidth = Math.max(0, Math.min(10, Math.round(p.gridCenterLineWidth)));
			if (p.gridCenterLineType === 'solid' || p.gridCenterLineType === 'dashed' || p.gridCenterLineType === 'dash-dot' || p.gridCenterLineType === 'dotted' || p.gridCenterLineType === 'center' || p.gridCenterLineType === 'phantom') this.gridCenterLineType = p.gridCenterLineType;
			if (typeof p.gridCenterLineColor === 'string' && p.gridCenterLineColor.trim().length > 0) this.gridCenterLineColor = p.gridCenterLineColor;
			if (typeof p.gridCenterLineOpacity === 'number' && Number.isFinite(p.gridCenterLineOpacity)) this.gridCenterLineOpacity = Math.max(0, Math.min(100, Math.round(p.gridCenterLineOpacity)));
			if (typeof p.guidesLineWidth === 'number' && Number.isFinite(p.guidesLineWidth)) this.guidesLineWidth = Math.max(0, Math.min(10, Math.round(p.guidesLineWidth)));
			if (p.guidesLineType === 'solid' || p.guidesLineType === 'dashed' || p.guidesLineType === 'dash-dot' || p.guidesLineType === 'dotted' || p.guidesLineType === 'center' || p.guidesLineType === 'phantom') this.guidesLineType = p.guidesLineType;
			if (typeof p.guidesLineColor === 'string' && p.guidesLineColor.trim().length > 0) this.guidesLineColor = p.guidesLineColor;
			if (typeof p.guidesLineOpacity === 'number' && Number.isFinite(p.guidesLineOpacity)) this.guidesLineOpacity = Math.max(0, Math.min(100, Math.round(p.guidesLineOpacity)));
			if (typeof p.gridSnapDistance === 'number' && Number.isFinite(p.gridSnapDistance)) this.gridSnapDistance = Math.max(0, Math.min(99, p.gridSnapDistance));
			if (typeof p.smartGuidesEnabled === 'boolean') this.smartGuides.setEnabled(p.smartGuidesEnabled);
			if (typeof p.smartGuidesSnapEnabled === 'boolean') this.smartGuides.setSnapEnabled(p.smartGuidesSnapEnabled);
			if (typeof p.smartGuidesTolerancePx === 'number' && Number.isFinite(p.smartGuidesTolerancePx)) this.smartGuides.setTolerancePx(p.smartGuidesTolerancePx);
			if (typeof p.gridOffsetX === 'number' && Number.isFinite(p.gridOffsetX)) this.gridOffsetX = Math.max(-5000, Math.min(5000, Math.round(p.gridOffsetX)));
			if (typeof p.gridOffsetY === 'number' && Number.isFinite(p.gridOffsetY)) this.gridOffsetY = Math.max(-5000, Math.min(5000, Math.round(p.gridOffsetY)));
			if (p.gridIsometricType === 'square' || p.gridIsometricType === 'trixels' || p.gridIsometricType === 'ramp-right' || p.gridIsometricType === 'ramp-left' || p.gridIsometricType === 'ramp-forward' || p.gridIsometricType === 'shards') {
				this.gridIsometricType = p.gridIsometricType;
			}
			const validRulerUnits = ['px','mm','cm','in','pt','ft','yard','m'];
			if (typeof p.rulerUnit === 'string' && validRulerUnits.includes(p.rulerUnit)) this.rulerUnit = p.rulerUnit as typeof this.rulerUnit;
			if (typeof p.rulerFontSize === 'number' && p.rulerFontSize >= 7 && p.rulerFontSize <= 14) this.rulerFontSize = p.rulerFontSize;
			if (typeof p.rulerCursorFontSize === 'number' && Number.isFinite(p.rulerCursorFontSize)) this.rulerCursorFontSize = Math.max(10, Math.min(36, Math.round(p.rulerCursorFontSize)));
			if (typeof p.rulerBgColor === 'string' && p.rulerBgColor.trim().length > 0) this.rulerBgColor = p.rulerBgColor;
			if (typeof p.rulerCursorGuidesVisible === 'boolean') this.rulerCursorGuidesVisible = p.rulerCursorGuidesVisible;
			if (typeof p.rulerCursorGuideWidth === 'number' && Number.isFinite(p.rulerCursorGuideWidth)) this.rulerCursorGuideWidth = (Math.max(0, Math.min(1, Math.round(p.rulerCursorGuideWidth))) as 0 | 1);
			if (p.rulerCursorGuideType === 'solid' || p.rulerCursorGuideType === 'dashed' || p.rulerCursorGuideType === 'dash-dot' || p.rulerCursorGuideType === 'dotted' || p.rulerCursorGuideType === 'center' || p.rulerCursorGuideType === 'phantom') this.rulerCursorGuideType = p.rulerCursorGuideType;
			if (typeof p.rulerCursorGuideColor === 'string' && p.rulerCursorGuideColor.trim().length > 0) this.rulerCursorGuideColor = p.rulerCursorGuideColor;
			if (typeof p.rulerCursorGuideOpacity === 'number' && Number.isFinite(p.rulerCursorGuideOpacity)) this.rulerCursorGuideOpacity = Math.max(0, Math.min(100, Math.round(p.rulerCursorGuideOpacity)));
			const validModes = ['pixel','print','scale'];
			if (typeof p.rulerMode === 'string' && validModes.includes(p.rulerMode)) this.rulerMode = p.rulerMode as typeof this.rulerMode;
			if (typeof p.rulerScaleFactor === 'number' && p.rulerScaleFactor > 0) this.rulerScaleFactor = p.rulerScaleFactor;
			if (typeof p.fillTolerance === 'number' && p.fillTolerance >= 0 && p.fillTolerance <= 255) this.fillTolerance = p.fillTolerance;
			if (typeof p.fillContiguous === 'boolean') this.fillContiguous = p.fillContiguous;
			if (typeof p.fillAllLayers === 'boolean') this.fillAllLayers = p.fillAllLayers;
			if (typeof p.wandAntiAlias === 'boolean') this.wandAntiAlias = p.wandAntiAlias;
			if (typeof p.fillDiagonalNeighbors === 'boolean') this.fillDiagonalNeighbors = p.fillDiagonalNeighbors;
			if (typeof p.fillAlphaAware === 'boolean') this.fillAlphaAware = p.fillAlphaAware;
			if (typeof p.fillPreviewEnabled === 'boolean') this.fillPreviewEnabled = p.fillPreviewEnabled;
			if (typeof p.fillSelectionOnly === 'boolean') this.fillSelectionOnly = p.fillSelectionOnly;
			if (Array.isArray(p.recentFillColors)) this.recentFillColors = (p.recentFillColors as string[]).filter(v => typeof v === 'string').slice(0, 8);
			if (typeof p.smartFillStrength === 'number' && p.smartFillStrength >= 0 && p.smartFillStrength <= 1) this.smartFillStrength = p.smartFillStrength;
			if (typeof p.smartFillFeather === 'number' && p.smartFillFeather >= 0 && p.smartFillFeather <= 1) this.smartFillFeather = p.smartFillFeather;
			if (typeof p.smartFillPreserveEdges === 'boolean') this.smartFillPreserveEdges = p.smartFillPreserveEdges;
			if (p.fillMode === 'bucket' || p.fillMode === 'gradient' || p.fillMode === 'smart') this.fillMode = p.fillMode;
			if (p.gradientType === 'linear' || p.gradientType === 'radial' || p.gradientType === 'angle' || p.gradientType === 'reflected' || p.gradientType === 'diamond') this.gradientType = p.gradientType;
			if (typeof p.gradientReverse === 'boolean') this.gradientReverse = p.gradientReverse;
			if (typeof p.gradientDither === 'boolean') this.gradientDither = p.gradientDither;
			if (typeof p.gradientMidpoint === 'number' && p.gradientMidpoint >= 0 && p.gradientMidpoint <= 1) this.gradientMidpoint = p.gradientMidpoint;
			if (p.areaSelectionMode === 'rect' || p.areaSelectionMode === 'ellipse' || p.areaSelectionMode === 'lasso' || p.areaSelectionMode === 'polygon' || p.areaSelectionMode === 'wand') {
				this.areaSelectionMode = p.areaSelectionMode;
			}
			if (p.colorMemory && typeof p.colorMemory === 'object') {
				for (const [tool, val] of Object.entries(p.colorMemory as Record<string, unknown>)) {
					if (val && typeof val === 'object' && 'stroke' in val && 'fill' in val) {
						this.toolColorMemory.set(tool as DrawingTool, { stroke: (val as { stroke: string }).stroke, fill: (val as { fill: string }).fill });
					}
				}
			}
		} catch {
			// Corrupted or incompatible prefs — silently ignore, defaults remain
		}
	}

	get canUndo(): boolean {
		return this.history.canUndo || this.bitmapPast.length > 0;
	}

	get canRedo(): boolean {
		return this.history.canRedo || this.bitmapFuture.length > 0;
	}

	setLineStyle(style: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision'): void {
		this.lineStyle = style;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const dash = style;
			this.mapSelectedItemsInLayers((it) => {
				if (it.type === 'line') return { ...it, dash };
				if (it.type === 'rect') return { ...it, dash };
				if (it.type === 'ellipse') return { ...it, dash };
				if (it.type === 'polygon') return { ...it, dash };
				if (it.type === 'wall') return { ...it, dash };
				return it;
			});
		}
		this.savePrefs();
	}

	// 🔍 SEARCH: "line subtype setter" | "double line menu action" - line toolbar group routes both variants through one persisted controller state.
	// CRITICAL for next agent:
	// 1) 'double-line' intentionally maps to the wall tool so it draws directly like a filled double-edge wall.
	// 2) Arc + Bezier reuse their existing curve tools, but stay remembered as Line-family variants.
	// 3) do-not-break rule: preserve the underlying tool implementations; this only chooses which variant the grouped Line button activates.
	setLineSubtool(type: LineSubtool): void {
		this.activeLineSubtool = type;
		if (type === 'double-line') {
			if (!this.fillEnabled) this.fillEnabled = true;
			this.fillColor = this.resolveWallFillColor();
			if (this.activeTool === 'wall') {
				this.savePrefs();
				return;
			}
			this.setTool('wall');
			return;
		}
		if (type === 'arc' || type === 'bezier') {
			if (this.activeTool === type) {
				this.penMode = type;
				this.savePrefs();
				return;
			}
			this.setPenMode(type);
			return;
		}
		if (this.activeTool === 'line') {
			this.savePrefs();
			return;
		}
		this.setTool('line');
	}

	// 🔍 SEARCH: "measure family setter" | "guide lines tool route" - grouped Tape Measure button routes all variants through one persisted controller state.
	// CRITICAL for next agent:
	// 1) Keep the underlying active tool as 'tape-measure' for measure, dimension, auto-dimensions, guide-lines, and guide-point.
	// 2) This setter only switches the remembered family variant + active tool.
	// 3) do-not-break rule: existing tape-measure item creation stays under the 'measure' variant.
	setMeasureSubtool(type: MeasureSubtool): void {
		const switchingIntoDimensionFamily = (type === 'dimension' || type === 'auto-dimensions') && this.activeMeasureSubtool !== type;
		this.activeMeasureSubtool = type;
		this.dimensionStartHintVisible = false;
		if (this.activeTool !== 'tape-measure') {
			this.setTool('tape-measure');
		}
		if (switchingIntoDimensionFamily) {
			// 🔍 SEARCH: "dimension default line properties" | "dimension line defaults" - Dimension enters with its own neutral annotation defaults.
			// CRITICAL for next agent:
			// 1) Default Dimension stroke is 1px in document units.
			// 2) Default Dimension color is neutral gray #AAAAAA.
			// 3) Auto Dimensions shares the same default annotation styling as manual Dimension.
			// 4) do-not-break rule: apply after tape-measure session restore so other tool widths cannot override Dimension defaults.
			this.strokeWidth = 1;
			this.strokeColor = '#AAAAAA';
		}
		this.savePrefs();
	}

	setMeasureReadoutPosition(next: 'near-cursor' | 'status-bar' | 'both'): void {
		this.measureReadoutPosition = next;
		this.savePrefs();
	}

	setMeasureContinuous(next: boolean): void {
		this.measureContinuous = !!next;
		this.savePrefs();
	}

	setMeasureShowDeltas(next: boolean): void {
		this.measureShowDeltas = !!next;
		this.savePrefs();
	}

	// 🔍 SEARCH: "dimension measure from setter" | "inner outer face dimension" - updates Dimension face-reference mode for defaults, drafts, and selected dimension items.
	// CRITICAL for next agent:
	// 1) Controller default + live draft + selected Dimension/Auto Dimensions items must stay in sync.
	// 2) Generic shapes default to centerline, but users may override to inner/outer face explicitly here.
	// 3) Wall layout dimensions must keep one consistent wall face across a selected run.
	// 4) do-not-break rule: persist the mode even before geometry-specific face projection is implemented.
	setDimensionMeasureFrom(next: DimensionMeasureFrom): void {
		const normalized = this.sanitizeDimensionMeasureFrom(next);
		this.dimensionMeasureFrom = normalized;
		if (
			this.draftItem?.type === 'measure'
			&& (this.draftItem.measureKind === 'dimension' || this.draftItem.measureKind === 'auto-dimensions' || this.isDimensionMeasureToolActive())
		) {
			this.draftItem = {
				...this.draftItem,
				measureFrom: normalized
			};
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			const hasSelectedDimension = this.selectedItems.some(
				(item) => item.type === 'measure' && (item.measureKind === 'dimension' || item.measureKind === 'auto-dimensions')
			);
			if (hasSelectedDimension) {
				this.history.push(this.layers);
				this.mapSelectedItemsInLayers((item) => (
					item.type === 'measure' && (item.measureKind === 'dimension' || item.measureKind === 'auto-dimensions')
						? { ...item, measureFrom: normalized }
						: item
				));
			}
		}
		this.savePrefs();
	}

	setMeasureScaleByReference(next: boolean): void {
		this.measureScaleByReference = !!next;
		this.savePrefs();
	}

	private isPreviewMeasureSubtool(subtool: MeasureSubtool = this.activeMeasureSubtool): boolean {
		return subtool === 'measure' || subtool === 'guide-lines' || subtool === 'guide-point';
	}

	get dimensionPlacementMode(): 'pick-end' | 'place-offset' | null {
		return this.dimensionPlacementStage;
	}

	get isDimensionPlacementActive(): boolean {
		return this.isDimensionMeasureToolActive() && this.draftItem?.type === 'measure' && this.dimensionPlacementStage !== null;
	}

	private resetMeasurePreviewState(): void {
		this.measurePreviewArmed = false;
		this.measurePreviewCommitRequested = false;
		this.measureNumericInput = '';
		this.dimensionStartHintVisible = false;
		this.dimensionPlacementStage = null;
		this.dimensionPlacementCommitRequested = false;
	}

	private currentMeasureInputUnit(): 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm' {
		return this.rulerUnit ?? 'px';
	}

	private measureInputUnitToImagePx(value: number, unit: 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm'): number {
		const safeValue = Math.max(0, Number.isFinite(value) ? value : 0);
		if (this.rulerMode === 'scale') {
			const factor = Number.isFinite(this.rulerScaleFactor) && this.rulerScaleFactor > 0 ? this.rulerScaleFactor : 1;
			return safeValue / factor;
		}
		const PPI = 96;
		switch (unit) {
			case 'in': return safeValue * PPI;
			case 'cm': return (safeValue / 2.54) * PPI;
			case 'mm': return (safeValue / 25.4) * PPI;
			case 'pt': return safeValue / 0.75;
			case 'ft': return safeValue * 12 * PPI;
			case 'yard': return safeValue * 36 * PPI;
			case 'm': return (safeValue / 0.0254) * PPI;
			case 'px':
			default:
				return safeValue;
		}
	}

	private imagePxToMeasureInputUnit(valuePx: number, unit: 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm'): number {
		const safePx = Math.max(0, Number.isFinite(valuePx) ? valuePx : 0);
		if (this.rulerMode === 'scale') {
			const factor = Number.isFinite(this.rulerScaleFactor) && this.rulerScaleFactor > 0 ? this.rulerScaleFactor : 1;
			return safePx * factor;
		}
		const PPI = 96;
		switch (unit) {
			case 'in': return safePx / PPI;
			case 'cm': return (safePx / PPI) * 2.54;
			case 'mm': return (safePx / PPI) * 25.4;
			case 'pt': return safePx * 0.75;
			case 'ft': return safePx / (PPI * 12);
			case 'yard': return safePx / (PPI * 36);
			case 'm': return (safePx / PPI) * 0.0254;
			case 'px':
			default:
				return safePx;
		}
	}

	private formatMeasureInputNumericValue(value: number): string {
		const safeValue = Math.max(0, Number.isFinite(value) ? value : 0);
		const formatted = safeValue >= 100
			? safeValue.toFixed(1)
			: safeValue >= 10
				? safeValue.toFixed(2)
				: safeValue.toFixed(3);
		return formatted.replace(/\.000$/, '').replace(/(\.\d)00$/, '$1').replace(/(\.\d\d)0$/, '$1');
	}

	getMeasurePreviewInputUnitLabel(): string {
		return this.rulerMode === 'scale' ? 'ref' : this.currentMeasureInputUnit();
	}

	private parseMeasureNumericInputToImagePx(raw: string): number | null {
		const normalized = raw.trim().toLowerCase().replace(/,/g, '.').replace(/\s+/g, '');
		if (!normalized) return null;
		const match = normalized.match(/^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|mm|cm|in|pt|ft|yd|yard|m)?$/);
		if (!match) return null;
		const value = Math.abs(Number.parseFloat(match[1] ?? ''));
		if (!Number.isFinite(value)) return null;
		const rawUnit = (match[2] ?? this.currentMeasureInputUnit()) as 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm' | 'yd';
		const unit = rawUnit === 'yd' ? 'yard' : rawUnit;
		return this.measureInputUnitToImagePx(value, unit);
	}

	private applyMeasureLengthPxToDraft(draft: MeasureItem, lengthPx: number): MeasureItem {
		const { w, h } = this.getReferenceSizeForPixelMath();
		const startPx = {
			x: clamp01(draft.x1) * w,
			y: clamp01(draft.y1) * h
		};
		const endPx = {
			x: clamp01(draft.x2) * w,
			y: clamp01(draft.y2) * h
		};
		let dx = endPx.x - startPx.x;
		let dy = endPx.y - startPx.y;
		let len = Math.hypot(dx, dy);
		if (len < 0.0001) {
			dx = 1;
			dy = 0;
			len = 1;
		}
		const targetLen = Math.max(0, Number.isFinite(lengthPx) ? lengthPx : 0);
		const nextEndPx = {
			x: startPx.x + (dx / len) * targetLen,
			y: startPx.y + (dy / len) * targetLen
		};
		return {
			...draft,
			x2: clamp01(nextEndPx.x / w),
			y2: clamp01(nextEndPx.y / h)
		};
	}

	private getGuideOffsetBaseNorm(item: Pick<MeasureItem, 'x1' | 'y1' | 'dimensionSourceItemId' | 'dimensionSourceEdgeKey'>, axis: 'x' | 'y'): number {
		const sourceSegment = this.resolveGuideSourceSegment(item);
		if (sourceSegment) return axis === 'x' ? sourceSegment.start.x : sourceSegment.start.y;
		return axis === 'x' ? item.x1 : item.y1;
	}

	// 🔍 SEARCH: "guide lines numeric offset" | "guide offset exact input"
	// CRITICAL for next agent:
	// 1) Guide Lines numeric entry means perpendicular offset from the source edge/start axis, not total drag-segment length.
	// 2) The active guide axis (`x` = vertical guide, `y` = horizontal guide) decides which coordinate gets rewritten on typed entry.
	// 3) do-not-break rule: plain Measure and Guide Point numeric preview still use the legacy total-length behavior.
	getGuideOffsetImagePxForMeasureItem(item: Pick<MeasureItem, 'x1' | 'y1' | 'x2' | 'y2' | 'dimensionSourceItemId' | 'dimensionSourceEdgeKey'>): number {
		const axis = this.getGuideAxisForMeasureItem(item);
		const baseNorm = this.getGuideOffsetBaseNorm(item, axis);
		const { w, h } = this.getReferenceSizeForPixelMath();
		return axis === 'x'
			? Math.abs((clamp01(item.x2) - baseNorm) * w)
			: Math.abs((clamp01(item.y2) - baseNorm) * h);
	}

	getGuideOffsetInputDisplayValueForMeasureItem(item: Pick<MeasureItem, 'x1' | 'y1' | 'x2' | 'y2' | 'dimensionSourceItemId' | 'dimensionSourceEdgeKey'>): string {
		const unit = this.currentMeasureInputUnit();
		const unitValue = this.imagePxToMeasureInputUnit(this.getGuideOffsetImagePxForMeasureItem(item), unit);
		return this.formatMeasureInputNumericValue(unitValue);
	}

	private applyGuideOffsetPxToDraft(draft: MeasureItem, offsetPx: number): MeasureItem {
		const axis = this.getGuideAxisForMeasureItem(draft);
		const baseNorm = this.getGuideOffsetBaseNorm(draft, axis);
		const { w, h } = this.getReferenceSizeForPixelMath();
		const safeOffsetPx = Math.max(0, Number.isFinite(offsetPx) ? offsetPx : 0);
		const currentCoord = axis === 'x' ? clamp01(draft.x2) : clamp01(draft.y2);
		const sign = Math.abs(currentCoord - baseNorm) > 0.000001 ? Math.sign(currentCoord - baseNorm) : 1;
		if (axis === 'x') {
			return {
				...draft,
				x2: clamp01(baseNorm + (safeOffsetPx / Math.max(1, w)) * sign)
			};
		}
		return {
			...draft,
			y2: clamp01(baseNorm + (safeOffsetPx / Math.max(1, h)) * sign)
		};
	}

	private applyMeasureNumericInputToDraft(draft: MeasureItem): MeasureItem {
		const parsedLengthPx = this.parseMeasureNumericInputToImagePx(this.measureNumericInput);
		if (parsedLengthPx == null) return draft;
		if (this.activeTool === 'tape-measure' && this.activeMeasureSubtool === 'guide-lines') {
			return this.applyGuideOffsetPxToDraft(draft, parsedLengthPx);
		}
		return this.applyMeasureLengthPxToDraft(draft, parsedLengthPx);
	}

	setMeasurePreviewNumericInput(raw: string): void {
		this.measureNumericInput = raw;
		if (
			!this.isEnabled
			|| !this.measurePreviewArmed
			|| this.activeTool !== 'tape-measure'
			|| !this.isPreviewMeasureSubtool()
			|| this.draftItem?.type !== 'measure'
			|| this.measureNumericInput.trim().length === 0
		) return;
		this.draftItem = this.applyMeasureNumericInputToDraft(this.draftItem);
	}

	commitMeasurePreviewFromInput(): boolean {
		if (!this.isEnabled || !this.measurePreviewArmed || this.activeTool !== 'tape-measure') return false;
		if (!this.isPreviewMeasureSubtool() || this.draftItem?.type !== 'measure') return false;
		if (this.measureNumericInput.trim().length > 0) {
			this.draftItem = this.applyMeasureNumericInputToDraft(this.draftItem);
		}
		this.measurePreviewCommitRequested = true;
		this.commitDraw();
		return true;
	}

	// 🔍 SEARCH: "measure numeric keyboard" | "Enter finalize preview measure" - capture direct numeric entry for preview-only Measure/Guide drafts.
	// CRITICAL for next agent:
	// 1) Numeric input is active only after the first Measure/Guide click armed a preview draft.
	// 2) Enter finalizes the preview, Backspace/Delete edit the buffer, and plain digit/unit keys update the live preview length.
	// 3) do-not-break rule: do not hijack controller-wide hotkeys when Measure preview is inactive.
	handleMeasurePreviewShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
		if (!this.isEnabled || !this.measurePreviewArmed || this.activeTool !== 'tape-measure') return false;
		if (!this.isPreviewMeasureSubtool() || this.draftItem?.type !== 'measure') return false;
		if (event.ctrlKey || event.metaKey) return false;

		if (event.key === 'Enter') {
			return this.commitMeasurePreviewFromInput();
		}

		if (event.key === 'Backspace') {
			if (this.measureNumericInput.length === 0) return false;
			this.setMeasurePreviewNumericInput(this.measureNumericInput.slice(0, -1));
			return true;
		}

		if (event.key === 'Delete') {
			if (this.measureNumericInput.length === 0) return false;
			this.setMeasurePreviewNumericInput('');
			return true;
		}

		const lowerKey = event.key.toLowerCase();
		const normalizedKey = event.key === ',' ? '.' : lowerKey;
		const isNumericChar = /^[0-9.]$/.test(normalizedKey);
		const isUnitChar = /^[pxmcinftyard]$/.test(normalizedKey);
		const isSpacer = event.key === ' ';
		if (event.altKey && !isSpacer) return false;
		if (!isNumericChar && !isUnitChar && !isSpacer) return false;

		if (isSpacer) {
			if (this.measureNumericInput.length === 0 || this.measureNumericInput.endsWith(' ')) return true;
			this.setMeasurePreviewNumericInput(this.measureNumericInput + ' ');
			return true;
		}

		this.setMeasurePreviewNumericInput(this.measureNumericInput + normalizedKey);
		return true;
	}

	private recordMeasureReadout(x1: number, y1: number, x2: number, y2: number, subtool: MeasureSubtool): void {
		this.lastMeasureReadout = { x1, y1, x2, y2, subtool, committedAt: Date.now() };
	}

	private guideAxisFromSegment(start: PointN, end: PointN): 'x' | 'y' {
		const dx = Math.abs(end.x - start.x);
		const dy = Math.abs(end.y - start.y);
		return dx >= dy ? 'y' : 'x';
	}

	// 🔍 SEARCH: "guide lines source axis" | "parallel guide from edge"
	// CRITICAL for next agent:
	// 1) Guide Lines should prefer the clicked source edge orientation when the draft started from an entity interior.
	// 2) The cursor still controls the offset position (final guide X/Y), but the source edge controls whether the guide is vertical or horizontal.
	// 3) do-not-break rule: free-space Guide Lines and Guide Point must still fall back to the live measure segment direction.
	private resolveGuideSourceSegment(item: Pick<MeasureItem, 'dimensionSourceItemId' | 'dimensionSourceEdgeKey'>): MeasureSourceSegment | null {
		if (!item.dimensionSourceItemId || !item.dimensionSourceEdgeKey) return null;
		const sourceItem = this.getItemById(item.dimensionSourceItemId);
		if (!sourceItem) return null;
		return this.getDimensionSourceSegmentsForItem(sourceItem).find((segment) => segment.edgeKey === item.dimensionSourceEdgeKey) ?? null;
	}

	getGuideAxisForMeasureItem(item: Pick<MeasureItem, 'x1' | 'y1' | 'x2' | 'y2' | 'dimensionSourceItemId' | 'dimensionSourceEdgeKey'>): 'x' | 'y' {
		const sourceSegment = this.resolveGuideSourceSegment(item);
		if (sourceSegment) return this.guideAxisFromSegment(sourceSegment.start, sourceSegment.end);
		return this.guideAxisFromSegment({ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 });
	}

	private addGuideIfMissing(axis: 'x' | 'y', pos: number, tolerancePx = 1): boolean {
		const rounded = Math.round(Number.isFinite(pos) ? pos : 0);
		const exists = this.guides.some((guide) => guide.axis === axis && Math.abs(guide.pos - rounded) <= tolerancePx);
		if (exists) return false;
		this.addGuide(axis, rounded);
		return true;
	}

	// 🔍 SEARCH: "wall thickness px bridge" | "double line wall thickness" - converts UI 1..99 values into normalized wall thickness.
	// CRITICAL for next agent:
	// 1) Wall thickness is stored normalized, but the Double Line popup edits it in px-like 1..99 units.
	// 2) setWallThicknessPx() must update selected walls + live wall drafts without touching unrelated items.
	// 3) do-not-break rule: keep the document model normalized; never serialize raw popup pixel values onto WallItem.thickness.
	private wallThicknessNormFromPx(value: number): number {
		const shortSide = Math.max(1, this.getImageShortSideForStrokeSizing());
		const px = Math.max(1, Math.min(99, Math.round(Number.isFinite(value) ? value : 1)));
		return Math.max(1 / shortSide, Math.min(99 / shortSide, px / shortSide));
	}

	private resolveWallFillColor(): string {
		const current = (this.fillColor ?? '').trim();
		if (current && current !== '#00000000' && !(current.length === 9 && current.endsWith('00'))) return current;
		return '#E5E5E5';
	}

	getWallThicknessPx(): number {
		const shortSide = Math.max(1, this.getImageShortSideForStrokeSizing());
		return Math.max(1, Math.min(99, Math.round(this.wallThickness * shortSide)));
	}

	setWallThicknessPx(
		value: number,
		options: { updateDraft?: boolean; updateSelection?: boolean; persist?: boolean } = {}
	): void {
		const thickness = this.wallThicknessNormFromPx(value);
		this.wallThickness = thickness;
		if (options.updateDraft !== false && this.draftItem?.type === 'wall') {
			this.draftItem = { ...this.draftItem, thickness };
		}
		if (options.updateSelection !== false && this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			const hasSelectedWall = this.selectedItems.some((item) => item.type === 'wall');
			if (hasSelectedWall) {
				this.history.push(this.layers);
				this.mapSelectedItemsInLayers((item) => item.type === 'wall' ? { ...item, thickness } : item);
			}
		}
		if (options.persist !== false) this.savePrefs();
	}

	setLineEndShape(shape: 'flat' | 'round'): void {
		this.lineEndShape = shape;
		if (this.draftItem?.type === 'line') {
			this.draftItem = { ...this.draftItem, endShape: shape };
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.mapSelectedItemsInLayers((it) => {
				if (it.type === 'line') return { ...it, endShape: shape };
				return it;
			});
		}
		this.savePrefs();
	}

	setStrokeAlign(mode: 'center' | 'inside' | 'outside'): void {
		const next = mode === 'inside' || mode === 'outside' ? mode : 'center';
		const draftNeedsUpdate =
			(this.draftItem?.type === 'rect' || this.draftItem?.type === 'ellipse' || this.draftItem?.type === 'polygon')
			&& (this.draftItem.strokeAlign ?? 'center') !== next;
		const selectionNeedsUpdate = this.selectedItems.some((item) =>
			(item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon')
			&& (item.strokeAlign ?? 'center') !== next
		);
		if (this.strokeAlign === next && !draftNeedsUpdate && !selectionNeedsUpdate) return;
		this.strokeAlign = next;
		if (draftNeedsUpdate && this.draftItem) {
			if (this.draftItem.type === 'rect' || this.draftItem.type === 'ellipse' || this.draftItem.type === 'polygon') {
				this.draftItem = { ...this.draftItem, strokeAlign: next };
			}
		}
		if (selectionNeedsUpdate && this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.mapSelectedItemsInLayers((item) => {
				if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon') return { ...item, strokeAlign: next };
				return item;
			});
		}
		this.savePrefs();
	}

	private morphItemToShapeType(item: DrawingItem, target: 'rect' | 'rounded-rect' | 'ellipse' | 'polygon'): DrawingItem {
		if (item.type !== 'rect' && item.type !== 'ellipse' && item.type !== 'polygon') return item;

		if (item.type === 'polygon' && Array.isArray(item.points) && target !== 'polygon') {
			// Free polygon mapping is intentionally deferred.
			return item;
		}

		const b = getItemBounds(item);
		const x = clamp01(b.minX);
		const y = clamp01(b.minY);
		const w = Math.max(0.001, clamp01(b.maxX) - x);
		const h = Math.max(0.001, clamp01(b.maxY) - y);
		const cx = x + w / 2;
		const cy = y + h / 2;

		const color = item.color;
		const width = item.width;
		const opacity = item.opacity;
		const depth = item.depth;
		const createdAt = item.createdAt;
		const filled = item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon' ? item.filled : undefined;
		const fillColor = item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon' ? item.fillColor : undefined;

		if (target === 'ellipse') {
			if (item.type === 'ellipse') return item;
			const next: EllipseItem = {
				id: item.id,
				type: 'ellipse',
				color,
				width,
				opacity,
				depth,
				createdAt,
				cx,
				cy,
				rx: w / 2,
				ry: h / 2,
				filled,
				fillColor,
				strokeAlign: item.strokeAlign ?? this.strokeAlign,
				shadowCell: item.type === 'ellipse' ? (item.shadowCell ?? this.rectShadowCell) : this.rectShadowCell
			};
			return next;
		}

		if (target === 'polygon') {
			if (item.type === 'polygon' && !Array.isArray(item.points)) return item;
			const aspect = this.imageNatW > 0 && this.imageNatH > 0 ? this.imageNatW / this.imageNatH : 1;
			const r = Math.max(0.001, Math.min(h / 2, (w / 2) * aspect));
			const next: PolygonItem = {
				id: item.id,
				type: 'polygon',
				color,
				width,
				opacity,
				depth,
				createdAt,
				cx,
				cy,
				r,
				sides: 6,
				rotation: 0,
				cornerRadius: item.type === 'polygon' ? (item.cornerRadius ?? 0) : 0,
				filled,
				fillColor,
				strokeAlign: item.strokeAlign ?? this.strokeAlign,
				shadowCell: item.type === 'polygon' ? (item.shadowCell ?? this.rectShadowCell) : this.rectShadowCell
			};
			return next;
		}

		const currentRectCorner = item.type === 'rect' ? Math.max(0, Math.min(0.5, item.cornerRadius ?? 0)) : 0;
		const fallbackRoundedRatio = Math.max(0, Math.min(0.5, this.cornerRadius / 100));
		const nextCornerRatio = target === 'rounded-rect'
			? Math.max(
				0,
				Math.min(
					0.5,
					item.type === 'rect'
						? (currentRectCorner > 0.0001 ? currentRectCorner : fallbackRoundedRatio)
						: fallbackRoundedRatio
				)
			)
			: 0;

		if (item.type === 'rect') {
			const currentCorner = Math.max(0, Math.min(0.5, item.cornerRadius ?? 0));
			if (target === 'rounded-rect' && Math.abs(currentCorner - nextCornerRatio) < 0.0001) return item;
			if (target === 'rect' && currentCorner <= 0.0001) return item;
		}

		const nextRect: RectItem = {
			id: item.id,
			type: 'rect',
			color,
			width,
			opacity,
			depth,
			createdAt,
			x,
			y,
			w,
			h,
			filled,
			fillColor,
			shadowCell: ('shadowCell' in item && typeof item.shadowCell === 'number') ? item.shadowCell : this.rectShadowCell,
			rotation: item.type === 'rect' ? item.rotation : 0,
			strokeAlign: item.strokeAlign ?? this.strokeAlign,
			cornerRadius: nextCornerRatio
		};
		return nextRect;
	}

	private roundedRectDefaultCornerPercent(): number {
		const shortSide = Math.min(this.imageNatW || 0, this.imageNatH || 0);
		if (!Number.isFinite(shortSide) || shortSide <= 0) return 10;
		if (shortSide < 500) return 20;
		if (shortSide < 1000) return 15;
		return 10;
	}

	private isShapeDrawTool(tool: DrawingTool): boolean {
		return tool === 'rect' || tool === 'ellipse' || tool === 'polygon';
	}

	private isCrossToolEditableShapeItem(item: DrawingItem | null): item is RectItem | EllipseItem | PolygonItem {
		return !!item && (item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon');
	}

	private syncActiveShapeSubtoolFromItem(item: RectItem | EllipseItem | PolygonItem): void {
		if (item.type === 'ellipse') {
			this.activeShapeSubtool = 'ellipse';
			return;
		}
		if (item.type === 'polygon') {
			this.activeShapeSubtool = 'polygon';
			return;
		}
		this.activeShapeSubtool = (item.cornerRadius ?? 0) > 0.0001 ? 'rounded-rect' : 'rect';
	}

	private temporaryEditItemLabel(item: DrawingItem | null): string {
		if (!item) return 'Shape';
		if (item.type === 'rect') return (item.cornerRadius ?? 0) > 0.0001 ? 'Rounded Rectangle' : 'Rectangle';
		if (item.type === 'ellipse') return 'Ellipse';
		if (item.type === 'polygon') return 'Polygon';
		if (item.type === 'arrow') return 'Arrow';
		if (item.type === 'wall') return 'Wall';
		return 'Line';
	}

	// 🔍 SEARCH: "temporary cross tool edit" | "editing rectangle banner" - cross-tool edit session keeps original toolbar tool active while arming geometry edits on another item family.
	// CRITICAL for next agent:
	// 1) activeTool stays on the user's original tool; NEVER switch to rect/line just to edit.
	// 2) shape mode uses shapeGeometryEditItemId, line mode uses endpointEdit.
	// 3) Esc exits this temporary session first; second Esc can still clear selection per normal flow.
	exitTemporaryCrossToolEditMode(): boolean {
		const session = this.temporaryCrossToolEdit;
		if (!session) return false;
		this.temporaryCrossToolEdit = null;
		if (session.mode === 'shape' && this.shapeGeometryEditItemId === session.itemId) this.shapeGeometryEditItemId = null;
		if (session.mode === 'line' && this.endpointEdit?.itemId === session.itemId) this.endpointEdit = null;
		this.selectionInteraction = { mode: 'none' };
		return true;
	}

	get isTemporaryCrossToolEditMode(): boolean {
		return !!this.temporaryCrossToolEdit;
	}

	get temporaryEditBanner(): { title: string; hint: string } | null {
		const session = this.temporaryCrossToolEdit;
		if (!session) return null;
		const item = this.getItemById(session.itemId);
		if (!item) return null;
		return {
			title: `Editing ${this.temporaryEditItemLabel(item)}`,
			hint: 'Esc to exit'
		};
	}

	private beginTemporaryShapeEditMode(itemId: string): boolean {
		const item = this.getItemById(itemId);
		if (!this.isCrossToolEditableShapeItem(item)) return false;
		this.exitTemporaryCrossToolEditMode();
		if (!this.selectItemById(itemId)) return false;
		this.syncActiveShapeSubtoolFromItem(item);
		this.endpointEdit = null;
		this.shapeGeometryEditItemId = itemId;
		this.temporaryCrossToolEdit = {
			sourceTool: this.activeTool,
			mode: 'shape',
			itemId
		};
		return true;
	}

	private beginTemporaryLineEditMode(itemId: string, pointHint?: PointN): boolean {
		const item = this.getItemById(itemId);
		if (!this.isLineLikeEndpointItem(item)) return false;
		this.exitTemporaryCrossToolEditMode();
		if (!this.enterEndpointEditMode(itemId, pointHint)) return false;
		this.shapeGeometryEditItemId = null;
		this.temporaryCrossToolEdit = {
			sourceTool: this.activeTool,
			mode: 'line',
			itemId
		};
		return true;
	}

	// 🔍 SEARCH: "shape subtype" - selects active shape variant (rect/rounded-rect/ellipse/polygon) and maps to controller tool
	/** Set the active shape subtype and activate the corresponding drawing tool. */
	setShapeSubtool(type: 'rect' | 'rounded-rect' | 'ellipse' | 'polygon' | 'wall'): void {
		const morphTarget: 'rect' | 'rounded-rect' | 'ellipse' | 'polygon' = type === 'wall' ? 'rect' : type;
		if (type === 'rounded-rect') {
			this.cornerRadius = this.roundedRectDefaultCornerPercent();
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			const shouldMorph = this.selectedItems.some((it) => this.morphItemToShapeType(it, morphTarget) !== it);
			if (shouldMorph) {
				this.history.push(this.layers);
				this.mapSelectedItemsInLayers((it) => this.morphItemToShapeType(it, morphTarget));
			}
		}
		this.activeShapeSubtool = type;
		const toolMap: Record<typeof type, DrawingTool> = {
			'rect': 'rect',
			'rounded-rect': 'rect',
			'ellipse': 'ellipse',
			'polygon': 'polygon',
			'wall': 'wall',
		};
		this.setTool(toolMap[type]);
		this.savePrefs();
	}

	/** Set corner radius for rounded-rect shape as % of short side (0..50). */
	setCornerRadius(r: number): void {
		this.cornerRadius = Math.max(0, Math.min(50, Math.round(Number.isFinite(r) ? r : 0)));
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const nextRatio = this.cornerRadius / 100;
			this.mapSelectedItemsInLayers((it) => {
				if (it.type === 'rect') return { ...it, cornerRadius: nextRatio };
				if (it.type === 'polygon') return { ...it, cornerRadius: nextRatio };
				return it;
			});
		}
		this.savePrefs();
	}

	setPolygonSides(sides: number): void {
		const nextSides = Math.max(3, Math.min(24, Math.round(Number.isFinite(sides) ? sides : 6)));
		this.polygonSides = nextSides;
		if (this.draftItem?.type === 'polygon') {
			if (Array.isArray(this.draftItem.points) && this.draftItem.points.length > 0) {
				const points = this.buildRegularPolygonPoints(this.draftItem.cx, this.draftItem.cy, this.draftItem.r, nextSides, this.draftItem.rotation ?? 0);
				this.draftItem = { ...this.draftItem, sides: nextSides, points };
			} else {
				this.draftItem = { ...this.draftItem, sides: nextSides };
			}
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.mapSelectedItemsInLayers((it) => {
				if (it.type === 'polygon') {
					if (Array.isArray(it.points) && it.points.length > 0) {
						const points = this.buildRegularPolygonPoints(it.cx, it.cy, it.r, nextSides, it.rotation ?? 0);
						return { ...it, sides: nextSides, points };
					}
					return { ...it, sides: nextSides };
				}
				return it;
			});
		}
		this.savePrefs();
	}

	setPolygonMode(mode: 'regular' | 'free'): void {
		if (this.polygonMode === mode) return;
		this.polygonMode = mode;
		if (mode === 'free' && this.selectedItemIds.length > 0 && !this.isPositionLocked) {
			const needsConvert = this.selectedItems.some(
				(it) => it.type === 'polygon' && (!Array.isArray(it.points) || it.points.length === 0)
			);
			if (needsConvert) {
				this.history.push(this.layers);
				this.mapSelectedItemsInLayers((it) => {
					if (it.type !== 'polygon') return it;
					return this.toFreeformPolygon(it);
				});
			}
		}
		if (this.draftItem?.type === 'polygon') {
			this.cancelDraw();
		}
		this.savePrefs();
	}

	private polygonSideOffsetDeg(sides: number): number {
		if ([3, 5, 7, 9, 11].includes(sides)) return 90 - (180 / sides);
		if (sides === 8) return 22.5;
		return 0;
	}

	private buildRegularPolygonPoints(cx: number, cy: number, r: number, sides: number, rotation: number): PointN[] {
		const safeSides = Math.max(3, Math.round(Number.isFinite(sides) ? sides : 3));
		const safeR = Math.max(0.001, Number.isFinite(r) ? r : 0.001);
		const safeCx = clamp01(Number.isFinite(cx) ? cx : 0.5);
		const safeCy = clamp01(Number.isFinite(cy) ? cy : 0.5);
		const safeRotation = Number.isFinite(rotation) ? rotation : 0;
		const aspect = this.imageNatW > 0 && this.imageNatH > 0 ? this.imageNatW / this.imageNatH : 1;
		const rxNorm = safeR / Math.max(1e-6, aspect);
		const ryNorm = safeR;
		const angleStep = (2 * Math.PI) / safeSides;
		const startAngle = ((safeRotation + this.polygonSideOffsetDeg(safeSides)) * Math.PI) / 180;
		const points: PointN[] = [];
		for (let i = 0; i < safeSides; i++) {
			const a = startAngle + angleStep * i;
			points.push({
				x: clamp01(safeCx + rxNorm * Math.cos(a)),
				y: clamp01(safeCy + ryNorm * Math.sin(a))
			});
		}
		return points;
	}

	private toFreeformPolygon(poly: PolygonItem): PolygonItem {
		if (Array.isArray(poly.points) && poly.points.length > 0) return poly;
		const points = this.buildRegularPolygonPoints(poly.cx, poly.cy, poly.r, poly.sides, poly.rotation ?? 0);
		return { ...poly, points };
	}

	setPolygonSnapEnabled(next: boolean): void {
		this.polygonSnapEnabled = !!next;
		this.savePrefs();
	}

	setPolygonRotationLocked(next: boolean): void {
		this.polygonRotationLocked = !!next;
		this.savePrefs();
	}

	// 🔍 SEARCH: "rectangle shadow cell" - applies 3x3 shadow direction to selected/new rectangles
	// Intent: One control must affect current selected rectangles and next created rectangles consistently.
	setRectShadowCell(cell: number): void {
		const next = Math.max(0, Math.min(8, Math.round(Number.isFinite(cell) ? cell : 4)));
		this.rectShadowCell = next;
		// 🕐 CHANGED: 2026-06-15 — also patch draft line/arrow so shadow updates live while drawing
		// 🔍 SEARCH: "setRectShadowCell draft update" - updates in-flight draft so shadow is visible immediately
		if (this.draftItem && (this.draftItem.type === 'line' || this.draftItem.type === 'arrow')) {
			this.draftItem = { ...this.draftItem, shadowCell: next };
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.mapSelectedItemsInLayers((it) => {
				// 🕐 CHANGED: 2026-06-15 — patch all shape types + arrow so shadow direction works when selected
				// 🔍 SEARCH: "setRectShadowCell all shapes" - previously only rect+line; extended to all draw types
				if (
					it.type === 'rect' || it.type === 'rounded-rect' ||
					it.type === 'ellipse' || it.type === 'polygon' ||
					it.type === 'line' || it.type === 'arrow'
				) return { ...it, shadowCell: next };
				return it;
			});
		}
		this.savePrefs();
	}

	/** Set persistent angle snap step for Line/Arrow tools. 0 = Off. */
	setAngleSnapStep(step: 0 | 15 | 30 | 45 | 60 | 90): void {
		this.angleSnapStep = step;
		this.savePrefs();
	}

	/** Set soft length snap step for Line/Arrow tools (screen pixels). 0 = Off. */
	setLengthSnapStep(step: 0 | 50 | 100 | 200): void {
		this.lengthSnapStep = step;
		this.savePrefs();
	}

	getDisableAllSnap(): boolean {
		return this.disableAllSnap === true;
	}

	setDisableAllSnap(value: boolean): void {
		const next = !!value;
		if (this.disableAllSnap === next) return;
		this.disableAllSnap = next;
		this.savePrefs();
	}

	// 🔍 SEARCH: "temporary line alt snap property" | "alt drag snap ui off" - exposes the temporary Alt-held Line-tool snap flip without persisting it into prefs.
	// CRITICAL for next agent:
	// 1) This is runtime-only UI state; never call savePrefs() from these helpers.
	// 2) Preserve and restore the user's prior disableAllSnap choice instead of hard-forcing a new persistent default.
	// 3) do-not-break rule: restrict this override to the Line tool drag lifecycle.
	engageTemporaryLineAltSnapOverride(tool: DrawingTool = this.activeTool): void {
		if (tool !== 'line') return;
		if (this.temporaryLineAltSnapRestore === null) {
			this.temporaryLineAltSnapRestore = this.disableAllSnap === true;
		}
		this.disableAllSnap = true;
	}

	releaseTemporaryLineAltSnapOverride(): void {
		if (this.temporaryLineAltSnapRestore === null) return;
		this.disableAllSnap = this.temporaryLineAltSnapRestore;
		this.temporaryLineAltSnapRestore = null;
	}

	setOffsetDistancePx(value: number, options: { updateDraft?: boolean; persist?: boolean } = {}): void {
		const next = Math.max(1, Math.min(99999, Math.round(Number.isFinite(value) ? value : 5)));
		this.offsetDistancePx = next;
		if (options.updateDraft !== false && this.activeTool === 'offset' && this.isDrawing) {
			this.updateOffsetDraftFromDistance(next);
		}
		if (options.persist !== false) {
			this.savePrefs();
		}
	}

	private getDisplayShortSideForLineTolerance(): number {
		const displayShortSide = Math.min(this.displayW, this.displayH);
		if (displayShortSide > 0) return Math.max(1, displayShortSide);
		const imageShortSide = Math.min(this.imageNatW, this.imageNatH);
		if (imageShortSide > 0) return Math.max(1, imageShortSide);
		return 1200;
	}

	private sanitizeObjectSelectTolerancePx(value: number): number {
		const next = Number.isFinite(value) ? Math.round(value) : Number.NaN;
		if (
			!Number.isFinite(next) ||
			next < 0 ||
			next > DrawingController.OBJECT_SELECT_TOLERANCE_MANUAL_MAX_PX
		) {
			return DrawingController.OBJECT_SELECT_TOLERANCE_DEFAULT_PX;
		}
		return next;
	}

	private sanitizeObjectSelectHaloColor(value: unknown): string {
		const next = typeof value === 'string' ? value.trim() : '';
		return next || DrawingController.OBJECT_SELECT_HALO_COLOR_DEFAULT;
	}

	private sanitizeObjectSelectHaloOpacity(value: number): number {
		const next = Number.isFinite(value) ? value : Number.NaN;
		if (!Number.isFinite(next)) return DrawingController.OBJECT_SELECT_HALO_OPACITY_DEFAULT;
		return Math.max(0, Math.min(1, next));
	}

	private sanitizeObjectSelectHaloWidthPx(value: number): number {
		const next = Number.isFinite(value) ? Math.round(value) : Number.NaN;
		if (!Number.isFinite(next)) return DrawingController.OBJECT_SELECT_HALO_WIDTH_DEFAULT_PX;
		return Math.max(
			DrawingController.OBJECT_SELECT_HALO_WIDTH_MIN_PX,
			Math.min(DrawingController.OBJECT_SELECT_HALO_WIDTH_MAX_PX, next)
		);
	}

	private sanitizeObjectSelectHaloStyle(value: unknown): ObjectSelectHaloStyle {
		if (value === 'marching') return 'animated-dashed';
		if (value === 'wave') return 'glow-pulse';
		if (
			value === 'solid' ||
			value === 'dashed' ||
			value === 'doted' ||
			value === 'moving-outline' ||
			value === 'animated-dashed' ||
			value === 'glow-pulse'
		) {
			return value;
		}
		return DrawingController.OBJECT_SELECT_HALO_STYLE_DEFAULT;
	}

	get objectSelectToleranceSliderMaxPx(): number {
		return DrawingController.OBJECT_SELECT_TOLERANCE_SLIDER_MAX_PX;
	}

	get objectSelectToleranceManualMaxPx(): number {
		return DrawingController.OBJECT_SELECT_TOLERANCE_MANUAL_MAX_PX;
	}

	// 🔍 SEARCH: "object select click fixed default" | "selection state" - Click tolerance is fixed at default while UI control is hidden
	// CRITICAL for next agent:
	// 1) Returned click tolerance must stay 6px default for Object Select multi-click streak detection.
	// 2) Keep API method for compatibility; UI no longer exposes Click editing.
	// 3) do-not-break rule: Edge tolerance remains configurable via dedicated getter/setter.
	getObjectSelectClickTolerancePx(): number {
		return DrawingController.OBJECT_SELECT_TOLERANCE_DEFAULT_PX;
	}

	getObjectSelectEdgePriorityTolerancePx(): number {
		return this.sanitizeObjectSelectTolerancePx(this.objectSelectEdgePriorityTolerancePx);
	}

	getObjectSelectSnapToEndpoints(): boolean {
		return this.objectSelectSnapToEndpoints !== false;
	}

	getObjectSelectPreferEdgeOverFace(): boolean {
		return this.objectSelectPreferEdgeOverFace !== false;
	}

	getObjectSelectHaloStyle(): ObjectSelectHaloStyle {
		return this.sanitizeObjectSelectHaloStyle(this.objectSelectHaloStyle);
	}

	getObjectSelectHaloColor(): string {
		return this.sanitizeObjectSelectHaloColor(this.objectSelectHaloColor);
	}

	getObjectSelectHaloOpacity(): number {
		return this.sanitizeObjectSelectHaloOpacity(this.objectSelectHaloOpacity);
	}

	getObjectSelectHaloWidthPx(): number {
		return this.sanitizeObjectSelectHaloWidthPx(this.objectSelectHaloWidthPx);
	}

	setObjectSelectHaloColor(value: string): void {
		const next = this.sanitizeObjectSelectHaloColor(value);
		if (this.objectSelectHaloColor === next) return;
		this.objectSelectHaloColor = next;
		this.savePrefs();
	}

	setObjectSelectHaloOpacity(value: number): void {
		const next = this.sanitizeObjectSelectHaloOpacity(value);
		if (Math.abs(this.objectSelectHaloOpacity - next) < 0.0001) return;
		this.objectSelectHaloOpacity = next;
		this.savePrefs();
	}

	setObjectSelectHaloWidthPx(value: number): void {
		const next = this.sanitizeObjectSelectHaloWidthPx(value);
		if (this.objectSelectHaloWidthPx === next) return;
		this.objectSelectHaloWidthPx = next;
		this.savePrefs();
	}

	setObjectSelectHaloStyle(value: ObjectSelectHaloStyle): void {
		const next = this.sanitizeObjectSelectHaloStyle(value);
		if (this.objectSelectHaloStyle === next) return;
		this.objectSelectHaloStyle = next;
		this.savePrefs();
	}

	setObjectSelectSnapToEndpoints(value: boolean): void {
		const next = !!value;
		if (this.objectSelectSnapToEndpoints === next) return;
		this.objectSelectSnapToEndpoints = next;
		this.savePrefs();
	}

	setObjectSelectPreferEdgeOverFace(value: boolean): void {
		const next = !!value;
		if (this.objectSelectPreferEdgeOverFace === next) return;
		this.objectSelectPreferEdgeOverFace = next;
		this.savePrefs();
	}

	getObjectSelectClickToleranceNorm(): number {
		const displayShortSide = this.getDisplayShortSideForLineTolerance();
		return this.getObjectSelectClickTolerancePx() / Math.max(1, displayShortSide);
	}

	getObjectSelectEdgePriorityToleranceNorm(): number {
		const displayShortSide = this.getDisplayShortSideForLineTolerance();
		return this.getObjectSelectEdgePriorityTolerancePx() / Math.max(1, displayShortSide);
	}

	setObjectSelectClickTolerancePx(value: number): void {
		this.objectSelectClickTolerancePx = this.sanitizeObjectSelectTolerancePx(value);
		this.savePrefs();
	}

	setObjectSelectEdgePriorityTolerancePx(value: number): void {
		this.objectSelectEdgePriorityTolerancePx = this.sanitizeObjectSelectTolerancePx(value);
		this.savePrefs();
	}

	get lineEndpointToleranceMaxPx(): number {
		const displayShortSide = this.getDisplayShortSideForLineTolerance();
		return Math.max(6, displayShortSide * 0.001);
	}

	getLineEndpointTolerancePx(): number {
		const maxPx = this.lineEndpointToleranceMaxPx;
		return Math.max(1, Math.min(maxPx, this.lineEndpointTolerancePx));
	}

	getLineEndpointToleranceNorm(): number {
		const displayShortSide = this.getDisplayShortSideForLineTolerance();
		return this.getLineEndpointTolerancePx() / Math.max(1, displayShortSide);
	}

	setLineEndpointTolerancePx(value: number): void {
		const next = Math.max(1, Math.round(Number.isFinite(value) ? value : 6));
		this.lineEndpointTolerancePx = Math.max(1, Math.min(this.lineEndpointToleranceMaxPx, next));
		this.savePrefs();
	}

	// 🔍 SEARCH: "line axis assist" | "horizontal vertical snap" - free-draw aid for line/arrow near 0°/90°
	// CRITICAL for next agent:
	// 1) Only applies when explicit angle-lock/step-snap are not active.
	// 2) Uses display px tolerance so behavior is stable across zoom/image sizes.
	// 3) do-not-break rule: keep Alt as bypass path for precise unconstrained drags.
	private applyLineAxisAssist(start: PointN, end: PointN): PointN {
		if (this.getDisableAllSnap()) return end;
		const dw = this.displayW > 0 ? this.displayW : (this.imageNatW > 0 ? this.imageNatW : 1200);
		const dh = this.displayH > 0 ? this.displayH : (this.imageNatH > 0 ? this.imageNatH : 1200);
		const dxPx = Math.abs((end.x - start.x) * Math.max(1, dw));
		const dyPx = Math.abs((end.y - start.y) * Math.max(1, dh));
		const snapPx = Math.max(8, this.getLineEndpointTolerancePx() * 2);
		if (dxPx > snapPx && dyPx > snapPx) return end;
		if (dxPx <= dyPx) return { x: start.x, y: end.y };
		return { x: end.x, y: start.y };
	}

	/** Set fill-bucket tolerance (0–255 RGB Euclidean distance). */
	setFillTolerance(v: number): void {
		this.fillTolerance = Math.max(0, Math.min(255, Math.round(v)));
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	/** Set fill-bucket contiguous mode. true = flood-fill connected only; false = fill all matching. */
	setFillContiguous(v: boolean): void {
		this.fillContiguous = v;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setFillAllLayers(v: boolean): void {
		this.fillAllLayers = !!v;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setFillDiagonalNeighbors(v: boolean): void {
		this.fillDiagonalNeighbors = !!v;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setFillAlphaAware(v: boolean): void {
		this.fillAlphaAware = !!v;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setFillPreviewEnabled(v: boolean): void {
		this.fillPreviewEnabled = !!v;
		if (!this.fillPreviewEnabled) this.clearFillPreview();
		this.savePrefs();
	}

	setFillSelectionOnly(v: boolean): void {
		this.fillSelectionOnly = !!v;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	/** Set fill mode: 'bucket' = solid color fill of items; 'gradient' = canvas gradient overlay. */
	setFillMode(mode: 'bucket' | 'gradient' | 'smart'): void {
		this.fillMode = mode;
		if (mode !== 'gradient' && this.draftItem?.type === 'gradient') this.cancelDraw();
		if (mode === 'gradient') this.clearFillPreview();
		this.savePrefs();
	}

	setSmartFillStrength(v: number): void {
		this.smartFillStrength = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.65));
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setSmartFillFeather(v: number): void {
		this.smartFillFeather = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.35));
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setSmartFillPreserveEdges(v: boolean): void {
		this.smartFillPreserveEdges = !!v;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setGradientType(t: GradientType): void {
		this.gradientType = t;
		if (this.canMutateOnScreenEditPlane && this.draftItem?.type === 'gradient') {
			this.draftItem = { ...this.draftItem, gradientType: t };
		}
		const s = this.selectedItem;
		if (this.canMutateOnScreenEditPlane && s?.type === 'gradient' && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.patchItem(s.id, { ...s, gradientType: t });
		}
		this.savePrefs();
	}

	setGradientReverse(v: boolean): void {
		this.gradientReverse = v;
		if (this.canMutateOnScreenEditPlane && this.draftItem?.type === 'gradient') {
			this.draftItem = { ...this.draftItem, reverse: v };
		}
		const s = this.selectedItem;
		if (this.canMutateOnScreenEditPlane && s?.type === 'gradient' && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.patchItem(s.id, { ...s, reverse: v });
		}
		this.savePrefs();
	}

	setGradientDither(v: boolean): void {
		this.gradientDither = !!v;
		if (this.canMutateOnScreenEditPlane && this.draftItem?.type === 'gradient') this.draftItem = { ...this.draftItem, dither: this.gradientDither };
		const s = this.selectedItem;
		if (this.canMutateOnScreenEditPlane && s?.type === 'gradient' && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.patchItem(s.id, { ...s, dither: this.gradientDither });
		}
		this.savePrefs();
	}

	private gradientAngleDeg(item: GradientItem): number {
		const dx = (item.x2 - item.x1) * Math.max(1, this.imageNatW || 1);
		const dy = (item.y2 - item.y1) * Math.max(1, this.imageNatH || 1);
		const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
		return ((ang % 360) + 360) % 360;
	}

	private gradientLengthPx(item: GradientItem): number {
		const dx = (item.x2 - item.x1) * Math.max(1, this.imageNatW || 1);
		const dy = (item.y2 - item.y1) * Math.max(1, this.imageNatH || 1);
		return Math.max(1, Math.hypot(dx, dy));
	}

	get activeGradientAngle(): number {
		const g = this.draftItem?.type === 'gradient' ? this.draftItem : (this.selectedItem?.type === 'gradient' ? this.selectedItem : null);
		return g ? this.gradientAngleDeg(g) : 0;
	}

	get activeGradientLength(): number {
		const g = this.draftItem?.type === 'gradient' ? this.draftItem : (this.selectedItem?.type === 'gradient' ? this.selectedItem : null);
		return g ? this.gradientLengthPx(g) : 0;
	}

	setActiveGradientAngle(deg: number): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const angle = ((deg % 360) + 360) % 360;
		const g = this.draftItem?.type === 'gradient' ? this.draftItem : (this.selectedItem?.type === 'gradient' ? this.selectedItem : null);
		if (!g) return;
		const lenPx = this.gradientLengthPx(g);
		const rx = Math.cos((angle * Math.PI) / 180) * lenPx / Math.max(1, this.imageNatW || 1);
		const ry = Math.sin((angle * Math.PI) / 180) * lenPx / Math.max(1, this.imageNatH || 1);
		const next = { ...g, x2: clamp01(g.x1 + rx), y2: clamp01(g.y1 + ry) };
		if (this.draftItem?.type === 'gradient') this.draftItem = next;
		else {
			this.history.push(this.layers);
			this.patchItem(next.id, next);
		}
	}

	setActiveGradientLength(px: number): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const lenPx = Math.max(1, px);
		const g = this.draftItem?.type === 'gradient' ? this.draftItem : (this.selectedItem?.type === 'gradient' ? this.selectedItem : null);
		if (!g) return;
		const angle = this.gradientAngleDeg(g);
		const rx = Math.cos((angle * Math.PI) / 180) * lenPx / Math.max(1, this.imageNatW || 1);
		const ry = Math.sin((angle * Math.PI) / 180) * lenPx / Math.max(1, this.imageNatH || 1);
		const next = { ...g, x2: clamp01(g.x1 + rx), y2: clamp01(g.y1 + ry) };
		if (this.draftItem?.type === 'gradient') this.draftItem = next;
		else {
			this.history.push(this.layers);
			this.patchItem(next.id, next);
		}
	}

	applyGradientPreset(preset: 'fg-bg' | 'fg-transparent' | 'black-white' | 'white-transparent'): void {
		if (preset === 'fg-bg') {
			// keep current colors
		} else if (preset === 'fg-transparent') {
			this.fillColor = `${this.strokeColor.slice(0, 7)}00`;
		} else if (preset === 'black-white') {
			this.strokeColor = '#000000';
			this.fillColor = '#ffffff';
		} else if (preset === 'white-transparent') {
			this.strokeColor = '#ffffff';
			this.fillColor = '#ffffff00';
		}
		if (this.canMutateOnScreenEditPlane && this.draftItem?.type === 'gradient') {
			this.draftItem = { ...this.draftItem, colorFrom: this.strokeColor, colorTo: this.fillColor, color: this.strokeColor };
		}
		const s = this.selectedItem;
		if (this.canMutateOnScreenEditPlane && s?.type === 'gradient' && !this.isPropertyLocked) {
			this.history.push(this.layers);
			this.patchItem(s.id, { ...s, colorFrom: this.strokeColor, colorTo: this.fillColor, color: this.strokeColor });
		}
		this.savePrefs();
	}

	/** Swap strokeColor ↔ fillColor (reverses gradient colors). */
	swapGradientColors(): void {
		const prev = this.strokeColor;
		this.strokeColor = this.fillColor;
		this.fillColor = prev;
		this.savePrefs();
	}

	get styleState(): DrawStyleState {
		return {
			strokeColor: this.strokeColor,
			fillColor: this.fillColor,
			strokeWidth: this.strokeWidth,
			opacity: this.opacity,
			fontSize: this.fontSize,
			arrowHead: this.arrowHead,
			fillEnabled: this.fillEnabled,
			brushHardness: this.brushHardness,
			brushFlow: this.brushFlow,
			brushSpacing: this.brushSpacing,
			brushSmoothing: this.brushSmoothing,
			activeBrushSubtool: this.activeBrushSubtool,
			activeRetouchSubtool: this.activeRetouchSubtool,
			colorReplaceTolerance: this.colorReplaceTolerance,
			colorReplaceSampling: this.colorReplaceSampling,
			colorReplaceLimits: this.colorReplaceLimits,
			retouchStrength: this.retouchStrength,
			retouchExposure: this.retouchExposure,
			retouchFlow: this.retouchFlow,
			retouchSampleAllLayers: this.retouchSampleAllLayers,
			retouchSampleSource: this.retouchSampleSource,
			retouchStructure: this.retouchStructure,
			retouchColorBlend: this.retouchColorBlend,
			retouchMode: this.retouchMode,
			strokeAlign: this.strokeAlign,
			cornerRadius: this.cornerRadius,
			rectShadowCell: this.rectShadowCell,
			lineEndShape: this.lineEndShape
		};
	}

	// 🔍 SEARCH: "drawing library controller state" - controller-owned runtime state for persisted drawing library assets and placement mode
	// CRITICAL: 1) library state load/save must stay outside normal draw history 2) do-not-break rule: placement mode must cancel cleanly on Escape and tool switch
	get activeDrawingLibraries(): DrawingLibraryDefinition[] {
		return this.drawingLibraryState.libraries.filter((library) => library.active);
	}

	get inactiveDrawingLibraries(): DrawingLibraryDefinition[] {
		return this.drawingLibraryState.libraries.filter((library) => !library.active);
	}

	get placingDrawingLibraryAsset(): DrawingLibraryAssetDefinition | null {
		return this.resolveDrawingLibraryAsset(this.drawingLibraryPlacementSession?.assetId ?? null);
	}

	get hasPendingLibraryAssetPlacement(): boolean {
		return !!this.drawingLibraryPlacementSession && !!this.placingDrawingLibraryAsset;
	}

	get canSaveSelectionAsLibraryAsset(): boolean {
		return this.selectedItems.length > 0 && !this.isPixelLocked;
	}

	async ensureDrawingLibrariesLoaded(force = false): Promise<DrawingLibraryState> {
		if (this.drawingLibraryLoaded && !force) return this.drawingLibraryState;
		if (this.drawingLibraryLoadPromise && !force) return this.drawingLibraryLoadPromise;
		this.drawingLibraryLoadPromise = (async () => {
			const next = await loadDrawingLibraryState();
			this.drawingLibraryState = next;
			this.drawingLibraryLoaded = true;
			this.drawingLibraryLoadPromise = null;
			return next;
		})();
		return this.drawingLibraryLoadPromise;
	}

	private async persistDrawingLibraries(): Promise<void> {
		this.drawingLibraryState = await saveDrawingLibraryState(this.drawingLibraryState);
		this.drawingLibraryLoaded = true;
	}

	private resolveDrawingLibraryAsset(assetId: string | null): DrawingLibraryAssetDefinition | null {
		if (!assetId) return null;
		for (const library of this.drawingLibraryState.libraries) {
			const asset = library.items.find((item) => item.id === assetId);
			if (asset) return asset;
		}
		return null;
	}

	private ensureCustomDrawingLibraryTarget(): DrawingLibraryDefinition {
		const existing = this.drawingLibraryState.libraries.find((library) => library.kind === 'custom');
		if (existing) {
			if (!existing.active) {
				const updated = { ...existing, active: true, updatedAt: Date.now() };
				this.drawingLibraryState = {
					...this.drawingLibraryState,
					libraries: this.drawingLibraryState.libraries.map((library) => library.id === existing.id ? updated : library)
				};
				return updated;
			}
			return existing;
		}
		const created = createEmptyCustomDrawingLibrary('My Library');
		this.drawingLibraryState = {
			...this.drawingLibraryState,
			libraries: [...this.drawingLibraryState.libraries, created]
		};
		return created;
	}

	private ensureDrawingLibraryTarget(category: DrawingLibraryCategory): DrawingLibraryDefinition {
		if (category === 'door' || category === 'window' || category === 'label') {
			const builtInId = category === 'door'
				? BUILT_IN_DRAWING_LIBRARY_IDS.doors
				: category === 'window'
					? BUILT_IN_DRAWING_LIBRARY_IDS.windows
					: BUILT_IN_DRAWING_LIBRARY_IDS.labels;
			const existing = this.drawingLibraryState.libraries.find((library) => library.id === builtInId);
			if (existing) {
				if (!existing.active) {
					const updated = { ...existing, active: true, updatedAt: Date.now() };
					this.drawingLibraryState = {
						...this.drawingLibraryState,
						libraries: this.drawingLibraryState.libraries.map((library) => library.id === existing.id ? updated : library)
					};
					return updated;
				}
				return existing;
			}
		}
		return this.ensureCustomDrawingLibraryTarget();
	}

	private suggestDrawingLibraryAssetName(library: DrawingLibraryDefinition, category: DrawingLibraryCategory): string {
		const first = this.selectedItems[0];
		const baseLabel = category === 'door'
			? 'Door Asset'
			: category === 'window'
				? 'Window Asset'
				: category === 'label'
					? 'Label Asset'
					: this.selectedItems.length === 1
						? (first?.type === 'group' ? 'Group Asset' : `${(first?.type ?? 'Asset').replace(/-/g, ' ')} asset`)
						: 'Selection Asset';
		return `${baseLabel.replace(/\b\w/g, (ch) => ch.toUpperCase())} ${library.items.length + 1}`;
	}

	// 🔍 SEARCH: "drawing library save and arm" - saving a selected asset should immediately arm that new asset for placement reuse
	// CRITICAL: 1) save must persist the new library item before arming placement 2) do-not-break rule: failed saves still return null and leave placement state untouched
	async saveSelectionAsLibraryAsset(options?: { category?: DrawingLibraryCategory }): Promise<DrawingLibraryAssetDefinition | null> {
		if (!this.canSaveSelectionAsLibraryAsset) return null;
		await this.ensureDrawingLibrariesLoaded();
		const category = options?.category ?? 'custom';
		const targetLibrary = this.ensureDrawingLibraryTarget(category);
		const asset = createLibraryAssetFromItems({
			items: this.selectedItems,
			libraryId: targetLibrary.id,
			name: this.suggestDrawingLibraryAssetName(targetLibrary, category),
			imageNatW: this.imageNatW,
			imageNatH: this.imageNatH,
			category,
			kind: category === 'door' || category === 'window' ? 'architectural-asset' : 'object-template',
			placementMode: category === 'door' || category === 'window' ? 'edge-attach' : 'free-place'
		});
		if (!asset) return null;
		const now = Date.now();
		this.drawingLibraryState = {
			...this.drawingLibraryState,
			libraries: this.drawingLibraryState.libraries.map((library) => library.id === targetLibrary.id
				? { ...library, active: true, updatedAt: now, items: [...library.items, asset] }
				: library
			)
		};
		await this.persistDrawingLibraries();
		this.drawingLibraryPlacementSession = createDrawingLibraryPlacementSession(asset);
		return asset;
	}

	toggleDrawingLibraryActive(libraryId: string, nextActive?: boolean): void {
		const library = this.drawingLibraryState.libraries.find((entry) => entry.id === libraryId);
		if (!library) return;
		const active = typeof nextActive === 'boolean' ? nextActive : !library.active;
		if (library.active === active) return;
		this.drawingLibraryState = {
			...this.drawingLibraryState,
			libraries: this.drawingLibraryState.libraries.map((entry) => entry.id === libraryId
				? { ...entry, active, updatedAt: Date.now() }
				: entry
			)
		};
		void this.persistDrawingLibraries();
	}

	startDrawingLibraryAssetPlacement(assetId: string): boolean {
		const asset = this.resolveDrawingLibraryAsset(assetId);
		if (!asset) return false;
		this.drawingLibraryPlacementSession = createDrawingLibraryPlacementSession(asset);
		return true;
	}

	cancelDrawingLibraryAssetPlacement(): boolean {
		if (!this.drawingLibraryPlacementSession) return false;
		this.drawingLibraryPlacementSession = null;
		return true;
	}

	// 🔍 SEARCH: "drawing library placement size override" - proportional width and height override updates for the armed library placement session
	// CRITICAL: 1) override inputs stay in px because asset defaults are persisted in px today 2) do-not-break rule: update the live session only; stored asset defaults must remain unchanged
	setDrawingLibraryPlacementSizePx(next: { widthPx?: number | null; heightPx?: number | null }): boolean {
		const session = this.drawingLibraryPlacementSession;
		const asset = this.resolveDrawingLibraryAsset(session?.assetId ?? null);
		if (!session || !asset) return false;
		const currentWidth = session.previewSize.width?.unit === 'px' ? session.previewSize.width.value : null;
		const currentHeight = session.previewSize.height?.unit === 'px' ? session.previewSize.height.value : null;
		const baseWidth = asset.defaultSize.width?.unit === 'px' ? asset.defaultSize.width.value : currentWidth;
		const baseHeight = asset.defaultSize.height?.unit === 'px' ? asset.defaultSize.height.value : currentHeight;
		let widthPx = typeof next.widthPx === 'number' && Number.isFinite(next.widthPx) && next.widthPx > 0 ? Math.round(next.widthPx) : currentWidth;
		let heightPx = typeof next.heightPx === 'number' && Number.isFinite(next.heightPx) && next.heightPx > 0 ? Math.round(next.heightPx) : currentHeight;
		if (typeof next.widthPx === 'number' && widthPx && baseWidth && baseHeight) {
			heightPx = Math.max(1, Math.round(widthPx * (baseHeight / baseWidth)));
		} else if (typeof next.heightPx === 'number' && heightPx && baseWidth && baseHeight) {
			widthPx = Math.max(1, Math.round(heightPx * (baseWidth / baseHeight)));
		}
		this.drawingLibraryPlacementSession = {
			...session,
			previewSize: {
				...session.previewSize,
				width: widthPx ? createDimensionValue(widthPx, 'px', `${widthPx}px`) : session.previewSize.width,
				height: heightPx ? createDimensionValue(heightPx, 'px', `${heightPx}px`) : session.previewSize.height
			}
		};
		return true;
	}

	// 🔍 SEARCH: "drawing library placement target" - resolves both the projected anchor point and the supporting edge for edge-attach assets
	// CRITICAL: 1) edge-attach assets must keep the clicked projection point on the chosen segment 2) do-not-break rule: free-place assets still return the raw pointer with no edge metadata
	private resolveDrawingLibraryPlacementTarget(asset: DrawingLibraryAssetDefinition, point: PointN): { point: PointN; edgeStart: PointN | null; edgeEnd: PointN | null } {
		if (asset.placement.mode !== 'edge-attach') return { point, edgeStart: null, edgeEnd: null };
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.getLineEndpointToleranceNorm()) * 1.5;
		let best: { start: PointN; end: PointN; dist: number } | null = null;
		for (const hit of this.getItemsUnderPoint(point, hitRadius, false)) {
			for (const segment of this.getDimensionSourceSegmentsForItem(hit.item)) {
				const dist = this.pointToSegmentDistance(point, segment.start, segment.end);
				if (dist > hitRadius) continue;
				if (!best || dist < best.dist) best = { start: segment.start, end: segment.end, dist };
			}
		}
		if (!best) return { point, edgeStart: null, edgeEnd: null };
		return { point: projectPointToSegment(point, best.start, best.end).point, edgeStart: best.start, edgeEnd: best.end };
	}

	private resolveDrawingLibraryPlacementWidthNorm(session: DrawingLibraryPlacementSession): number | null {
		const width = session.previewSize.width;
		if (!width || width.unit !== 'px' || !Number.isFinite(width.value) || width.value <= 0 || this.imageNatW <= 0) return null;
		return width.value / this.imageNatW;
	}

	private resolveDrawingLibraryPlacementHeightNorm(session: DrawingLibraryPlacementSession): number | null {
		const height = session.previewSize.height;
		if (!height || height.unit !== 'px' || !Number.isFinite(height.value) || height.value <= 0 || this.imageNatH <= 0) return null;
		return height.value / this.imageNatH;
	}

	// 🔍 SEARCH: "drawing library placement preview" - hover-time preview payload for armed library asset placement on free space or edge targets
	// CRITICAL: 1) preview must be side-effect free and never mutate draw history or session state 2) do-not-break rule: invalid edge-attach previews return valid=false without committing fallback free-place geometry
	getDrawingLibraryPlacementPreview(point: PointN): {
		items: DrawingItem[];
		valid: boolean;
		anchorPoint: PointN;
		edgeStart: PointN | null;
		edgeEnd: PointN | null;
	} | null {
		const session = this.drawingLibraryPlacementSession;
		const asset = this.resolveDrawingLibraryAsset(session?.assetId ?? null);
		if (!session || !asset) return null;
		const placementTarget = this.resolveDrawingLibraryPlacementTarget(asset, point);
		if (asset.placement.requiresEdgeTarget && (!placementTarget.edgeStart || !placementTarget.edgeEnd)) {
			return {
				items: [],
				valid: false,
				anchorPoint: point,
				edgeStart: null,
				edgeEnd: null
			};
		}
		const targetSize = {
			targetWidthNorm: this.resolveDrawingLibraryPlacementWidthNorm(session),
			targetHeightNorm: this.resolveDrawingLibraryPlacementHeightNorm(session)
		};
		const items = placementTarget.edgeStart && placementTarget.edgeEnd
			? placeLibraryAssetItemsOnEdge(asset, placementTarget.point, placementTarget.edgeStart, placementTarget.edgeEnd, targetSize)
			: placeSizedLibraryAssetItems(asset, placementTarget.point, targetSize);
		return {
			items,
			valid: items.length > 0,
			anchorPoint: placementTarget.point,
			edgeStart: placementTarget.edgeStart,
			edgeEnd: placementTarget.edgeEnd
		};
	}

	commitDrawingLibraryAssetPlacement(point: PointN): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		if (this.activeLayer?.locked) return false;
		const session = this.drawingLibraryPlacementSession;
		const asset = this.resolveDrawingLibraryAsset(session?.assetId ?? null);
		if (!session || !asset) return false;
		const placementTarget = this.resolveDrawingLibraryPlacementTarget(asset, point);
		if (asset.placement.requiresEdgeTarget && (!placementTarget.edgeStart || !placementTarget.edgeEnd)) return false;
		const targetSize = {
			targetWidthNorm: this.resolveDrawingLibraryPlacementWidthNorm(session),
			targetHeightNorm: this.resolveDrawingLibraryPlacementHeightNorm(session)
		};
		const placedItems = placementTarget.edgeStart && placementTarget.edgeEnd
			? placeLibraryAssetItemsOnEdge(asset, placementTarget.point, placementTarget.edgeStart, placementTarget.edgeEnd, targetSize)
			: placeSizedLibraryAssetItems(asset, placementTarget.point, targetSize);
		if (placedItems.length === 0) return false;
		this.history.push(this.layers);
		this.items = [...this.items, ...placedItems];
		this.selectedItemIds = placedItems.map((item) => item.id);
		if (this.selectedItemIds[0]) this.syncColorsFromItem(this.selectedItemIds[0]);
		return true;
	}

	setEnabled(next: boolean): void {
		if (this.isEnabled === next) return;
		this.isEnabled = next;
		if (!next) {
			this.resetEraserStrokeTargetLock();
			this.draftItem = null;
			this.isDrawing = false;
			this.resetMeasurePreviewState();
			this.isTextEditing = false;
			this.textAnchor = null;
			this.textValue = '';
			this.selectedItemIds = [];
			this.endpointEdit = null;
			this.shapeGeometryEditItemId = null;
			this.temporaryCrossToolEdit = null;
			this.shapeContinuation = null;
			this.lastLineEndpoint = null;
			this.hoveredEndpoint = null;
			this.closeLoopPreview = null;
			this.offsetPreviewDistancePx = null;
			this.offsetDraft = null;
			this.offsetArmedItemId = null;
			this.setActiveAreaSelection(null);
			this.selectionAreaSelected = false;
			this.selectionInteraction = { mode: 'none' };
			this.drawingLibraryPlacementSession = null;
			this.resetChain();
			this.resetWallChain();
		}
	}

	setTool(tool: DrawingTool): void {
		const previousTool = this.activeTool;
		const openingEraser = previousTool !== 'eraser' && tool === 'eraser';
		const leavingEraser = previousTool === 'eraser' && tool !== 'eraser';
		const leavingOffset = previousTool === 'offset' && tool !== 'offset';
		const previousLineFamily = previousTool === 'line' || previousTool === 'offset' || previousTool === 'wall' || previousTool === 'arc' || previousTool === 'bezier';
		const nextLineFamily = tool === 'line' || tool === 'offset' || tool === 'wall' || tool === 'arc' || tool === 'bezier';
		this.resetEraserStrokeTargetLock();
		this.exitTemporaryCrossToolEditMode();
		// 🔍 SEARCH: "session keep width" | "tool switch state restore" - persist previous tool style and restore target tool style in-session
		// CRITICAL for next agent:
		// 1) Call rememberCurrentToolSessionState(previousTool) BEFORE activeTool mutation.
		// 2) Call restoreToolSessionState(tool) AFTER activeTool mutation to apply per-tool state (including width).
		// 3) do-not-break rule: this order is required so width/opacity/colors survive tool switches within session.
		this.rememberCurrentToolSessionState(previousTool);
		// Save current tool's colors before leaving it
		this.toolColorMemory.set(previousTool, { stroke: this.strokeColor, fill: this.fillColor });
		if (leavingEraser) {
			this.draftItem = null;
			this.isDrawing = false;
		}
		if (leavingOffset) {
			this.offsetDraft = null;
			this.offsetPreviewDistancePx = null;
		}
		if (previousTool === 'wall' && tool !== 'wall') this.resetWallChain();
		this.activeTool = tool;
		this.lineReselectAfterEscapeArmed = false;
		this.drawingLibraryPlacementSession = null;
		if (tool === 'line') this.activeLineSubtool = 'line';
		else if (tool === 'offset' || tool === 'wall') this.activeLineSubtool = 'double-line';
		else if (tool === 'arc') this.activeLineSubtool = 'arc';
		else if (tool === 'bezier') this.activeLineSubtool = 'bezier';
		if (tool !== 'tape-measure') this.resetMeasurePreviewState();
		if (tool !== 'tape-measure') this.lastMeasureReadout = null;
		if (tool !== 'select') this.endpointEdit = null;
		if (tool !== 'select') this.shapeGeometryEditItemId = null;
		if (tool !== 'rect') this.shapeContinuation = null;
		const restoredSession = this.restoreToolSessionState(tool);
		if (!restoredSession) {
			// Restore the new tool's previously used colors (if recorded)
			const saved = this.toolColorMemory.get(tool);
			if (saved) {
				this.strokeColor = saved.stroke;
				this.fillColor = saved.fill;
			}
			this.applyDefaultStrokeWidthForTool(tool);
			// 🔍 SEARCH: "line snapping default on" | "line properties snap toggle" - enforce ON default when line-family tools have no saved session state
			// CRITICAL for next agent:
			// 1) Line-family tools default to snapping ON for first-entry/no-session paths.
			// 2) Keep this scoped to restore-miss only so explicit user toggle persists once line session exists.
			// 3) do-not-break rule: controller stores inverse semantics (`disableAllSnap`), so ON = false.
			if (tool === 'line' || tool === 'offset' || tool === 'wall') {
				this.disableAllSnap = false;
			}
		}
		// 🔍 SEARCH: "line tool straight default" | "line snapping force on" - enforce line-family defaults on tool activation
		// CRITICAL for next agent:
		// 1) Entering the Line family from outside must reset lineEndShape to 'flat' as the default baseline.
		// 2) Entering the Line family from outside must force Snapping ON in Line Properties.
		// 3) do-not-break rule: controller stores inverse semantics (`disableAllSnap`), so ON = false.
		if (nextLineFamily && !previousLineFamily) {
			this.lineEndShape = 'flat';
			this.disableAllSnap = false;
		}
		if (tool === 'offset') {
			const selected = this.selectedItem;
			if (this.isOffsetSourceItem(selected)) {
				this.offsetArmedItemId = selected.id;
			}
		} else {
			this.offsetArmedItemId = null;
		}
		this.selectionInteraction = { mode: 'none' };
		this.resetChain();
		this.savePrefs();
	}

	setAreaSelectionMode(mode: AreaSelectionMode): void {
		this.areaSelectionMode = mode;
		if (this.activeAreaSelection) {
			this.activeAreaSelection = {
				mode,
				bounds: { ...this.activeAreaSelection.bounds },
				parts: this.activeAreaSelection.parts.map((part) => ({ ...part }))
			};
		}
		this.savePrefs();
	}

	private normalizeAreaBounds(bounds: ItemBounds | null): ItemBounds | null {
		if (!bounds) return null;
		const normalized: ItemBounds = {
			minX: clamp01(bounds.minX),
			minY: clamp01(bounds.minY),
			maxX: clamp01(bounds.maxX),
			maxY: clamp01(bounds.maxY)
		};
		if (normalized.maxX - normalized.minX < 0.002) return null;
		if (normalized.maxY - normalized.minY < 0.002) return null;
		return normalized;
	}

	private normalizeAreaParts(parts: ItemBounds[]): ItemBounds[] {
		return parts
			.map((part) => this.normalizeAreaBounds(part))
			.filter((part): part is ItemBounds => !!part);
	}

	private boundsFromAreaParts(parts: ItemBounds[]): ItemBounds | null {
		if (parts.length === 0) return null;
		return {
			minX: Math.min(...parts.map((part) => part.minX)),
			minY: Math.min(...parts.map((part) => part.minY)),
			maxX: Math.max(...parts.map((part) => part.maxX)),
			maxY: Math.max(...parts.map((part) => part.maxY))
		};
	}

	private cloneActiveAreaSelection(selection: ActiveAreaSelection | null): ActiveAreaSelection | null {
		if (!selection) return null;
		return {
			mode: selection.mode,
			bounds: { ...selection.bounds },
			parts: selection.parts.map((part) => ({ ...part }))
		};
	}

	private setActiveAreaSelection(bounds: ItemBounds | null, mode: AreaSelectionMode = this.areaSelectionMode, parts?: ItemBounds[]): void {
		if (!bounds && (!parts || parts.length === 0)) {
			this.selectionArea = null;
			this.activeAreaSelection = null;
			return;
		}
		const normalizedParts = this.normalizeAreaParts(parts?.length ? parts : bounds ? [bounds] : []);
		const normalized = this.boundsFromAreaParts(normalizedParts);
		if (!normalized) {
			this.selectionArea = null;
			this.activeAreaSelection = null;
			return;
		}
		this.selectionArea = { ...normalized };
		this.activeAreaSelection = {
			mode,
			bounds: { ...normalized },
			parts: normalizedParts.map((part) => ({ ...part }))
		};
	}

	setTextMode(mode: 'text' | 'vector-annotation'): void {
		this.textMode = mode;
		if (mode === 'vector-annotation') this.setTool('vector-annotations');
		else this.setTool('text');
	}

	setPenMode(mode: 'pen' | 'bezier' | 'arc' | 'pie'): void {
		this.penMode = mode;
		this.setTool(mode);
	}

	get eraserTarget(): 'auto' | 'object' | 'pixels' {
		if (this.eraserMode === 'object' || this.eraserMode === 'segment' || this.eraserMode === 'point') return 'object';
		if (this.eraserMode === 'background' || this.eraserMode === 'magic') return 'pixels';
		return 'auto';
	}

	// 🔍 SEARCH: "selection state" | "hit test order" - active display short side used for object/segment/point hit-size math
	// CRITICAL for next agent:
	// 1) Object/Segment/Point hit size must be derived from CURRENT displayed image size (zoom-aware), not source resolution.
	// 2) When display size is unavailable, fall back to image short side; final fallback is 1200.
	// 3) do-not-break rule: keep this helper aligned with runtime resolveEraseRadius(displayShortSide).
	private getDisplayedEraserShortSide(): number {
		const displayShortSide = Math.min(this.displayW, this.displayH);
		if (displayShortSide > 0) return Math.max(1, displayShortSide);
		if (this.imageNatW > 0 && this.imageNatH > 0) return Math.max(1, Math.min(this.imageNatW, this.imageNatH));
		return 1200;
	}

	// 🔍 SEARCH: "eraser hit size percent" | "popup close guard" - mode-aware displayed-size hit-size defaults + ranges for eraser UX
	// CRITICAL for next agent:
	// 1) Point: default 0.4%, range 0.2%..0.8%, hard clamp 6..24 px.
	// 2) Segment/Object: default 0.5%, range 0.25%..1.0%, hard clamp 6..28 px.
	// 3) Background/Magic/Smart keep image-relative width behavior for pixel erase workflows.
	// 4) do-not-break rule: setWidth/setWidthManual/applyToolSessionState must clamp against this profile.
	private getEraserWidthProfile(mode: EraserMode = this.eraserMode): { min: number; sliderMax: number; manualMax: number; defaultWidth: number } {
		const displayShortSide = this.getDisplayedEraserShortSide();
		const byPercent = (ratio: number, min: number, max: number): number => Math.max(min, Math.min(max, Math.round(displayShortSide * ratio)));
		if (mode === 'point') {
			const min = byPercent(0.002, 6, 24);
			const sliderMax = Math.max(min, byPercent(0.008, 6, 24));
			const defaultWidth = Math.max(min, Math.min(sliderMax, byPercent(0.004, 6, 24)));
			return { min, sliderMax, manualMax: sliderMax, defaultWidth };
		}
		if (mode === 'segment' || mode === 'object') {
			const min = byPercent(0.0025, 6, 28);
			const sliderMax = Math.max(min, byPercent(0.01, 6, 28));
			const defaultWidth = Math.max(min, Math.min(sliderMax, byPercent(0.005, 6, 28)));
			return { min, sliderMax, manualMax: sliderMax, defaultWidth };
		}
		if (this.imageNatW <= 0 || this.imageNatH <= 0) {
			return { min: 1, sliderMax: 99, manualMax: 99, defaultWidth: 12 };
		}
		const shortSide = Math.max(1, Math.min(this.imageNatW, this.imageNatH));
		const sliderMax = Math.max(1, Math.round(shortSide * 0.5));
		const manualMax = Math.max(1, Math.round(shortSide));
		const defaultWidth = Math.max(1, Math.round(shortSide * 0.1));
		return {
			min: 1,
			sliderMax,
			manualMax,
			defaultWidth: Math.max(1, Math.min(sliderMax, defaultWidth))
		};
	}

	private clampEraserWidthForMode(value: number, mode: EraserMode = this.eraserMode, manual = true): number {
		const profile = this.getEraserWidthProfile(mode);
		const max = manual ? profile.manualMax : profile.sliderMax;
		const fallback = manual ? profile.defaultWidth : Math.min(profile.sliderMax, profile.defaultWidth);
		const safe = Number.isFinite(value) ? value : fallback;
		return Math.max(profile.min, Math.min(max, Math.round(safe)));
	}

	get eraserSliderMinWidth(): number {
		return this.getEraserWidthProfile().min;
	}

	get eraserSliderMaxWidth(): number {
		return this.getEraserWidthProfile().sliderMax;
	}

	get eraserManualMinWidth(): number {
		return this.getEraserWidthProfile().min;
	}

	get eraserManualMaxWidth(): number {
		return this.getEraserWidthProfile().manualMax;
	}

	get shapeStrokeSliderMinWidth(): number {
		return this.getShapeStrokeWidthProfile().min;
	}

	get shapeStrokeSliderMaxWidth(): number {
		return this.getShapeStrokeWidthProfile().sliderMax;
	}

	get shapeStrokeManualMinWidth(): number {
		return this.getShapeStrokeWidthProfile().min;
	}

	get shapeStrokeManualMaxWidth(): number {
		return this.getShapeStrokeWidthProfile().manualMax;
	}

	get lineArrowSliderMinWidth(): number {
		return this.getLineArrowStrokeWidthProfile().min;
	}

	get lineArrowSliderMaxWidth(): number {
		return this.getLineArrowStrokeWidthProfile().sliderMax;
	}

	get lineArrowManualMinWidth(): number {
		return this.getLineArrowStrokeWidthProfile().min;
	}

	get lineArrowManualMaxWidth(): number {
		return this.getLineArrowStrokeWidthProfile().manualMax;
	}

	get hasEraserObjectCandidates(): boolean {
		return this.renderItems.some((item) =>
			item.type === 'group' ||
			item.type === 'line' ||
			item.type === 'arrow' ||
			item.type === 'rect' ||
			item.type === 'ellipse' ||
			item.type === 'text' ||
			item.type === 'polygon' ||
			item.type === 'arc' ||
			item.type === 'pie' ||
			item.type === 'ruler' ||
			item.type === 'measure' ||
			item.type === 'bezier' ||
			item.type === 'wall'
		);
	}

	setEraserMode(mode: EraserMode): void {
		const previousMode = this.eraserMode;
		if (previousMode === 'object' || previousMode === 'segment' || previousMode === 'point') {
			this.eraserModeStrokeWidth.set(previousMode, this.clampEraserWidthForMode(this.strokeWidth, previousMode, true));
		}
		this.resetEraserStrokeTargetLock();
		this.setTool('eraser');
		this.eraserMode = mode;
		if (mode === 'magic' && previousMode !== 'magic') {
			this.setEraserMagicMode('connected');
		}
		if (mode === 'object' || mode === 'segment' || mode === 'point') {
			const remembered = this.eraserModeStrokeWidth.get(mode);
			const profile = this.getEraserWidthProfile(mode);
			const seed = remembered ?? profile.defaultWidth;
			this.strokeWidth = this.clampEraserWidthForMode(seed, mode, true);
			this.eraserModeStrokeWidth.set(mode, this.strokeWidth);
		}
		if (mode === 'object' || mode === 'segment' || mode === 'point') this.activeEraserTarget = 'object';
		else if (mode === 'background' || mode === 'magic') this.activeEraserTarget = 'pixels';
		this.rememberCurrentToolSessionState('eraser');
		this.savePrefs();
	}

	setEraserTarget(target: 'auto' | 'object' | 'pixels'): void {
		if (target === 'object') {
			this.setEraserMode('object');
			return;
		}
		if (target === 'pixels') {
			this.setEraserMode('background');
			return;
		}
		this.setEraserMode('smart');
	}

	setEraserHardness(value: number): void {
		this.eraserHardness = Math.max(0.05, Math.min(1, Number.isFinite(value) ? value : 0.85));
		this.savePrefs();
	}

	setEraserTolerance(value: number): void {
		this.eraserTolerance = Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 64)));
		this.savePrefs();
	}

	setEraserMagicContiguous(value: boolean): void {
		this.eraserMagicContiguous = !!value;
		this.savePrefs();
	}

	setEraserMagicMode(mode: 'connected' | 'similar'): void {
		const connected = mode === 'connected';
		this.eraserMagicContiguous = connected;
		this.eraserTolerance = connected ? 24 : 16;
		this.eraserMagicAntiAlias = true;
		this.eraserMagicSampleAllLayers = false;
		this.savePrefs();
	}

	setEraserMagicAntiAlias(value: boolean): void {
		this.eraserMagicAntiAlias = !!value;
		this.savePrefs();
	}

	setEraserMagicSampleAllLayers(value: boolean): void {
		this.eraserMagicSampleAllLayers = !!value;
		this.savePrefs();
	}

	setWandAntiAlias(value: boolean): void {
		this.wandAntiAlias = !!value;
		this.savePrefs();
	}

	setWandMode(mode: 'connected' | 'similar'): void {
		const connected = mode === 'connected';
		this.fillContiguous = connected;
		this.fillTolerance = connected ? 24 : 16;
		this.wandAntiAlias = true;
		this.fillAllLayers = false;
		this.previewFillAtCurrentSelection();
		this.savePrefs();
	}

	setEraserSegmentAffectedTarget(value: 'path' | 'stroke' | 'polygon-edge'): void {
		this.eraserSegmentAffectedTarget = value;
		this.savePrefs();
	}

	setEraserSegmentAutoCloseShape(value: boolean): void {
		this.eraserSegmentAutoCloseShape = !!value;
		this.savePrefs();
	}

	setEraserSegmentKeepFillAfterCut(value: boolean): void {
		this.eraserSegmentKeepFillAfterCut = !!value;
		this.savePrefs();
	}

	setEraserSegmentSnapToNode(value: boolean): void {
		this.eraserSegmentSnapToNode = !!value;
		this.savePrefs();
	}

	setEraserSegmentPreviewHighlight(value: boolean): void {
		this.eraserSegmentPreviewHighlight = !!value;
		this.savePrefs();
	}

	setEraserPointTypeFilter(value: 'corner' | 'smooth' | 'any'): void {
		this.eraserPointTypeFilter = value;
		this.savePrefs();
	}

	setEraserPointAutoReconnect(value: boolean): void {
		this.eraserPointAutoReconnect = !!value;
		this.savePrefs();
	}

	setEraserPointKeepShapeClosed(value: boolean): void {
		this.eraserPointKeepShapeClosed = !!value;
		this.savePrefs();
	}

	setEraserPointSnapToNode(value: boolean): void {
		this.eraserPointSnapToNode = !!value;
		this.savePrefs();
	}

	setEraserPointPreviewHighlight(value: boolean): void {
		this.eraserPointPreviewHighlight = !!value;
		this.savePrefs();
	}

	clearBitmapEraseOps(): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		if (!this.bitmapEraseOps.length) return false;
		this.history.push(this.layers);
		this.pushBitmapHistory();
		this.setBitmapEraseOps([]);
		return true;
	}

	// 🔍 SEARCH: "smart eraser modifiers" | "selection state" - resolve temporary Shift/Alt eraser target overrides
	// Intent: keep Smart Eraser default while allowing transient object/pixels forcing during pointer drag.
	private resolveEraserForceTarget(modifiers: DrawModifiers): EraserResolvedTarget | null {
		if (modifiers.alt) return 'object';
		if (modifiers.shift) return 'pixels';
		return null;
	}

	// 🔍 SEARCH: "eraser stroke target lock" | "smart routing" - lock smart-resolved erase target for pointer stroke stability
	// CRITICAL for next agent:
	// 1) Smart mode must not flip object↔pixels target mid-drag without explicit modifier force.
	// 2) Shift/Alt force target still overrides lock for the current pointer sample only.
	// 3) do-not-break rule: lock must be reset on begin/end/cancel/tool/mode transitions.
	private resolveEraserRoutedTarget(forceTarget: EraserResolvedTarget | null, pushHistoryOnChange: boolean): EraserResolvedTarget | null {
		if (forceTarget) return forceTarget;
		if (this.eraserMode !== 'smart') return null;
		if (pushHistoryOnChange) return null;
		return this.eraserStrokeTargetLock;
	}

	// 🔍 SEARCH: "eraser stroke target lock reset" | "selection state" - clears active stroke routing lock
	// Intent: prevent stale lock reuse across independent eraser strokes.
	private resetEraserStrokeTargetLock(): void {
		this.eraserStrokeTargetLock = null;
	}

	// 🔍 SEARCH: "selection state" | "history commit" - capture area clip on stroke op start for deterministic replay
	// CRITICAL for next agent:
	// 1) Clip payload is frozen per op at creation time.
	// 2) Stroke updates must only append points, never rewrite clip metadata.
	// 3) do-not-break rule: missing selection clip must keep full-layer pixel erase behavior.
	private createBitmapStrokeOp(point: PointN): BitmapEraseOp {
		const selectionClip = this.resolveBitmapEraseSelectionClip();
		return {
			kind: 'stroke',
			points: [{ x: clamp01(point.x), y: clamp01(point.y) }],
			width: Math.max(1, Math.round(this.strokeWidth)),
			hardness: Math.max(0.05, Math.min(1, this.eraserHardness)),
			opacity: Math.max(0.01, Math.min(1, this.opacity)),
			...(selectionClip ? selectionClip : {})
		};
	}

	private appendBitmapStrokePoint(point: PointN): boolean {
		if (!this.bitmapEraseOps.length) return false;
		const lastOp = this.bitmapEraseOps[this.bitmapEraseOps.length - 1];
		if (!lastOp || lastOp.kind !== 'stroke') return false;
		const p = { x: clamp01(point.x), y: clamp01(point.y) };
		const prev = lastOp.points[lastOp.points.length - 1];
		if (prev) {
			const dx = p.x - prev.x;
			const dy = p.y - prev.y;
			if (Math.hypot(dx, dy) < 0.00035) return false;
		}
		const nextOps = this.cloneSnapshotValue(this.bitmapEraseOps);
		const target = nextOps[nextOps.length - 1];
		if (!target || target.kind !== 'stroke') return false;
		target.points = [...target.points, p];
		this.setBitmapEraseOps(nextOps);
		return true;
	}

	// 🔍 SEARCH: "selection state" | "history commit" - capture area clip on magic erase for repeatable undo/export behavior
	// CRITICAL for next agent:
	// 1) Magic seed + clip payload must be committed in the same op snapshot.
	// 2) Do not derive clip lazily during render (would break deterministic history).
	// 3) do-not-break rule: no clip payload means global/current-layer matching scope.
	private addBitmapMagicOp(point: PointN): boolean {
		const selectionClip = this.resolveBitmapEraseSelectionClip();
		const nextOp: BitmapEraseOp = {
			kind: 'magic',
			x: clamp01(point.x),
			y: clamp01(point.y),
			tolerance: this.eraserTolerance,
			contiguous: this.eraserMagicContiguous,
			opacity: Math.max(0.01, Math.min(1, this.opacity)),
			...(selectionClip ? selectionClip : {})
		};
		this.setBitmapEraseOps([...this.bitmapEraseOps, nextOp]);
		return true;
	}

	private addBitmapStrokeStart(point: PointN): boolean {
		const nextOp = this.createBitmapStrokeOp(point);
		this.setBitmapEraseOps([...this.bitmapEraseOps, nextOp]);
		return true;
	}

	private applyBitmapEraseAtPoint(point: PointN, pushHistoryOnChange: boolean): boolean {
		if (this.eraserMode === 'magic') {
			if (!pushHistoryOnChange) return false;
			this.history.push(this.layers);
			this.pushBitmapHistory();
			return this.addBitmapMagicOp(point);
		}

		if (pushHistoryOnChange) {
			this.history.push(this.layers);
			this.pushBitmapHistory();
			return this.addBitmapStrokeStart(point);
		}

		return this.appendBitmapStrokePoint(point);
	}

	// 🔍 SEARCH: "smart eraser apply" | "history commit" - central mode-aware eraser mutation path for begin/update draw
	// CRITICAL for next agent:
	// 1) beginDraw pushes history only when a change occurs.
	// 2) updateDraw mutates current step without pushing additional history snapshots.
	// 3) do-not-break rule: Shift/Alt force target must not rewrite persisted eraser mode.
	private eraseAtPointer(point: PointN, modifiers: DrawModifiers, pushHistoryOnChange: boolean): boolean {
		const forceTarget = this.resolveEraserForceTarget(modifiers);
		// 🔍 SEARCH: "eraser mode pixels hard guard" | "smart routing" - keep explicit pixel modes from mutating overlay objects
		// CRITICAL for next agent:
		// 1) Background/Magic modes must always apply bitmap erase unless user explicitly forces object target.
		// 2) Smart+Shift (force pixels) must also bypass overlay object erase path.
		// 3) This guard must run before eraseAtPointWithMode to avoid accidental object list mutation.
		// 4) do-not-break rule: Alt force still allows temporary object erase for power users.
		const enforcePixelsRoute =
			forceTarget === 'pixels' ||
			((this.eraserMode === 'background' || this.eraserMode === 'magic') && forceTarget !== 'object');
		if (pushHistoryOnChange) {
			
		}
		if (enforcePixelsRoute) {
			if (pushHistoryOnChange) {
				this.eraserStrokeTargetLock = 'pixels';
			} else if (!forceTarget && this.eraserStrokeTargetLock == null) {
				this.eraserStrokeTargetLock = 'pixels';
			}
			this.activeEraserTarget = 'pixels';
			const changed = this.applyBitmapEraseAtPoint(point, pushHistoryOnChange);
			if (!changed) {
				return false;
			}
			if (pushHistoryOnChange) {
				
			}
			return true;
		}
		const routedForceTarget = this.resolveEraserRoutedTarget(forceTarget, pushHistoryOnChange);
		const displayShortSide = this.getDisplayedEraserShortSide();
		const { imageWidth, imageHeight, imageShortSide } = this.getHitTestImageSize();
		const result = eraseAtPointWithMode(this.items, point, this.strokeWidth, {
			mode: this.eraserMode,
			forceTarget: routedForceTarget,
			hardness: this.eraserHardness,
			strength: this.opacity,
			tolerance: this.eraserTolerance,
			displayShortSide,
			imageShortSide,
			imageWidth,
			imageHeight,
			segmentAffectedTarget: this.eraserSegmentAffectedTarget,
			segmentAutoCloseShape: this.eraserSegmentAutoCloseShape,
			segmentKeepFillAfterCut: this.eraserSegmentKeepFillAfterCut,
			segmentSnapToNode: this.eraserSegmentSnapToNode
		});
		if (pushHistoryOnChange) {
			
		}
		if (pushHistoryOnChange) {
			this.eraserStrokeTargetLock = result.resolvedTarget;
		} else if (!forceTarget && this.eraserStrokeTargetLock == null) {
			this.eraserStrokeTargetLock = result.resolvedTarget;
		}
		this.activeEraserTarget = result.resolvedTarget;
		if (result.resolvedTarget === 'pixels') {
			const changed = this.applyBitmapEraseAtPoint(point, pushHistoryOnChange);
			if (!changed) {
				return false;
			}
			if (pushHistoryOnChange) {
				
			}
			return true;
		}
		if (!result.changed) {
			const now = Date.now();
			if (pushHistoryOnChange || (now - this.eraserNoopLogTs) >= 350) {
				this.eraserNoopLogTs = now;
				const itemCount = this.items.length;
				const hasPixelCandidates = this.items.some((item) =>
					item.type === 'stroke' ||
					item.type === 'pen' ||
					item.type === 'blur' ||
					item.type === 'mask' ||
					item.type === 'heal-region' ||
					item.type === 'clone' ||
					item.type === 'smudge-stroke' ||
					item.type === 'gradient'
				);
				const hasObjectCandidates = this.items.some((item) =>
					item.type === 'group' ||
					item.type === 'line' ||
					item.type === 'arrow' ||
					item.type === 'rect' ||
					item.type === 'ellipse' ||
					item.type === 'text' ||
					item.type === 'polygon' ||
					item.type === 'arc' ||
					item.type === 'pie' ||
					item.type === 'ruler' ||
					item.type === 'measure' ||
					item.type === 'bezier' ||
					item.type === 'wall'
				);
				let reason = 'no_hit';
				if (itemCount === 0) reason = 'overlay_empty';
				else if (!hasObjectCandidates) reason = 'no_object_items';
			}
			return false;
		}
		if (pushHistoryOnChange) this.history.push(this.layers);
		if (pushHistoryOnChange) {
			const removed = Math.max(0, this.items.length - result.nextItems.length);
			const removedSummary = (() => {
				if (removed <= 0) return 'none';
				const nextIds = new Set(result.nextItems.map((item) => item.id));
				return this.items
					.filter((item) => !nextIds.has(item.id))
					.slice(0, 6)
					.map((item) => `${item.id}:${item.type}`)
					.join(',');
			})();
		}
		this.items = result.nextItems;
		return true;
	}

	setStrokeColor(value: string): void {
		this.strokeColor = value || '#3b82f6';
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const c = this.strokeColor;
			this.mapSelectedItemsInLayers(it => it.type !== 'group' ? { ...it, color: c } : it);
		}
		this.savePrefs();
	}

	setFillColor(value: string): void {
		this.fillColor = value || '#00000000';
		// Auto-enable fill if setting a non-transparent color
		if (!this.fillEnabled && this.fillColor.length === 7) {
			this.fillEnabled = true;
		} else if (!this.fillEnabled && this.fillColor.length === 9) {
			const alpha = parseInt(this.fillColor.slice(7, 9), 16);
			if (alpha > 0) this.fillEnabled = true;
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const fc = this.fillColor;
			const filled = this.fillEnabled;
			this.mapSelectedItemsInLayers(it => {
				if (it.type === 'group') return it;
				if (it.type === 'rect' || it.type === 'ellipse' || it.type === 'polygon' || it.type === 'wall') return { ...it, fillColor: fc, filled };
				return it;
			});
		}
		this.savePrefs();
	}

	setWidth(value: number): void {
		if (this.activeTool === 'eraser') {
			this.strokeWidth = this.clampEraserWidthForMode(value, this.eraserMode, false);
			if (this.eraserMode === 'object' || this.eraserMode === 'segment' || this.eraserMode === 'point') {
				this.eraserModeStrokeWidth.set(this.eraserMode, this.strokeWidth);
			}
		} else if (this.isDisplayedShapeStrokeWidthTool(this.activeTool)) {
			const profile = this.getShapeStrokeWidthProfile();
			const safe = Number.isFinite(value) ? value : profile.defaultWidth;
			this.strokeWidth = Math.max(profile.min, Math.min(profile.sliderMax, Math.round(safe)));
		} else if (this.isLineArrowStrokeWidthTool(this.activeTool)) {
			const profile = this.getLineArrowStrokeWidthProfile();
			const safe = Number.isFinite(value) ? value : profile.defaultWidth;
			this.strokeWidth = Math.max(profile.min, Math.min(profile.sliderMax, Math.round(safe)));
		} else {
			this.strokeWidth = Math.max(1, Math.min(this.maxStrokeWidth, Math.round(value)));
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const w = this.strokeWidth;
			this.mapSelectedItemsInLayers(it => it.type !== 'group' ? { ...it, width: w } : it);
		}
		this.savePrefs();
	}

	/**
	 * Manual width entry uses mode-aware eraser ranges and displayed-size shape ranges.
	 * CRITICAL: for shape + line/arrow tools, manual caps come from tool profiles and can differ from slider max by design.
	 */
	setWidthManual(value: number): void {
		if (this.activeTool === 'eraser') {
			this.strokeWidth = this.clampEraserWidthForMode(value, this.eraserMode, true);
			if (this.eraserMode === 'object' || this.eraserMode === 'segment' || this.eraserMode === 'point') {
				this.eraserModeStrokeWidth.set(this.eraserMode, this.strokeWidth);
			}
		} else if (this.isDisplayedShapeStrokeWidthTool(this.activeTool)) {
			const profile = this.getShapeStrokeWidthProfile();
			const safe = Number.isFinite(value) ? value : profile.defaultWidth;
			// CRITICAL: shape manual clamp uses profile.manualMax (99 or 200), not sliderMax.
			this.strokeWidth = Math.max(profile.min, Math.min(profile.manualMax, Math.round(safe)));
		} else if (this.isLineArrowStrokeWidthTool(this.activeTool)) {
			const profile = this.getLineArrowStrokeWidthProfile();
			const safe = Number.isFinite(value) ? value : profile.defaultWidth;
			// CRITICAL: line/arrow manual clamp uses profile.manualMax (99 or 200), not sliderMax.
			this.strokeWidth = Math.max(profile.min, Math.min(profile.manualMax, Math.round(safe)));
		} else {
			const safe = Number.isFinite(value) ? value : this.maxStrokeWidth;
			this.strokeWidth = Math.max(1, Math.min(99, Math.round(safe)));
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const w = this.strokeWidth;
			this.mapSelectedItemsInLayers(it => it.type !== 'group' ? { ...it, width: w } : it);
		}
		this.savePrefs();
	}

	setOpacity(value: number): void {
		this.opacity = clampOpacity(value);
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const o = this.opacity;
			this.mapSelectedItemsInLayers(it => it.type !== 'group' ? { ...it, opacity: o } : it);
		}
		this.savePrefs();
	}

	// 🔍 SEARCH: "set font size" - updates fontSize and patches selected text items
	// Intent: changing font size must immediately update already-placed selected text items.
	setFontSize(value: number): void {
		this.fontSize = clampFontSize(value);
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const fs = this.fontSize;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, fontSize: fs } : it);
		}
		this.savePrefs();
	}

	// 🕐 CHANGED: 2026-06-08 00:20 — rich text style setters; each patches selected text items live
	// 🔍 SEARCH: "drawing text rich setters" - setTextFontFamily/Bold/Italic etc. mirror setFontSize pattern
	// Intent: popup must call these setters so changes are visible on canvas immediately
	setTextFontFamily(value: string): void {
		this.textFontFamily = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, fontFamily: v } : it);
		}
	}
	setTextBold(value: boolean): void {
		this.textBold = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, fontBold: v } : it);
		}
	}
	setTextItalic(value: boolean): void {
		this.textItalic = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, fontItalic: v } : it);
		}
	}
	setTextUnderline(value: boolean): void {
		this.textUnderline = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, fontUnderline: v } : it);
		}
	}
	setTextStrikethrough(value: boolean): void {
		this.textStrikethrough = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, fontStrikethrough: v } : it);
		}
	}
	setTextAlign(value: 'left' | 'center' | 'right' | 'justify'): void {
		this.textAlign = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, textAlign: v } : it);
		}
	}
	setTextLineHeight(value: number): void {
		this.textLineHeight = Math.max(0.8, Math.min(3, value));
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = this.textLineHeight;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, lineHeight: v } : it);
		}
	}
	setTextLetterSpacing(value: number): void {
		this.textLetterSpacing = value;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const v = value;
			this.mapSelectedItemsInLayers(it => it.type === 'text' ? { ...it, letterSpacing: v } : it);
		}
	}

	setFillEnabled(next: boolean): void {
		const enabled = !!next;
		this.fillEnabled = enabled;
		if (enabled) {
			const isTransparent = this.fillColor.length === 9 && this.fillColor.endsWith('00');
			if (isTransparent || this.fillColor === '#00000000') {
				this.fillColor = this.strokeColor;
			}
		}
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const filled = this.fillEnabled;
			const fc = this.fillColor;
			this.mapSelectedItemsInLayers(it => {
				if (it.type === 'group') return it;
				if (it.type === 'rect' || it.type === 'ellipse' || it.type === 'polygon' || it.type === 'pie' || it.type === 'wall') {
					return { ...it, filled, fillColor: fc };
				}
				return it;
			});
		}
		this.savePrefs();
	}

	swapColors(): void {
		const prev = this.strokeColor;
		this.strokeColor = this.fillColor;
		this.fillColor = prev;
		if (this.draftItem?.type === 'gradient') {
			this.draftItem = {
				...this.draftItem,
				colorFrom: this.strokeColor,
				colorTo: this.fillColor,
				color: this.strokeColor
			};
		}
		const s = this.selectedItem;
		if (s?.type === 'gradient') {
			this.history.push(this.layers);
			this.patchItem(s.id, { ...s, colorFrom: this.strokeColor, colorTo: this.fillColor, color: this.strokeColor });
		}
		this.savePrefs();
	}

	// 🔍 SEARCH: "toggle default colors" - resets FG/BG to black/white; patches selected items
	// Intent: toggled colors must apply to selected items (same as setStrokeColor/setFillColor).
	toggleDefaultColors(): void {
		if (this.strokeColor === '#000000' && this.fillColor === '#ffffff') {
			this.strokeColor = '#ffffff';
			this.fillColor = '#000000';
		} else {
			this.strokeColor = '#000000';
			this.fillColor = '#ffffff';
		}
		// Patch selected items with new stroke color (mirrors setStrokeColor behavior)
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const newStroke = this.strokeColor;
			const newFill = this.fillColor;
			this.mapSelectedItemsInLayers(it => {
				if (it.type === 'group') return it;
				const patched = { ...it, color: newStroke };
				if (it.type === 'rect' || it.type === 'ellipse' || it.type === 'polygon') return { ...patched, fillColor: newFill };
				return patched;
			});
		}
		const s = this.selectedItem;
		if (s?.type === 'gradient') {
			this.history.push(this.layers);
			this.patchItem(s.id, { ...s, colorFrom: this.strokeColor, colorTo: this.fillColor, color: this.strokeColor });
		}
		// Clear per-tool memory so switching tools won't restore old colors
		this.toolColorMemory.clear();
		this.savePrefs();
	}

	toggleSnap(): void {
		this.snapEnabled = !this.snapEnabled;
		this.savePrefs();
	}

	togglePrecisionSnap(): void {
		this.precisionSnapEnabled = !this.precisionSnapEnabled;
		this.savePrefs();
	}

	toggleLayerDraw(): void {
		this.layerDrawEnabled = !this.layerDrawEnabled;
		this.savePrefs();
	}

	toggleAngleLock(): void {
		this.angleLockEnabled = !this.angleLockEnabled;
		this.savePrefs();
	}

	toggleRulers(): void {
		if (this.isShowRules) {
			this.setUserRulesOff(true);
			return;
		}
		this.isUserRulesForcedOn = true;
		this.setUserRulesOff(false);
	}

	setUserRulesOff(isUserRulesOff: boolean, persist = true): void {
		const next = !!isUserRulesOff;
		if (this.isUserRulesOff === next && (!next || !this.isUserRulesForcedOn)) return;
		if (next) this.isUserRulesForcedOn = false;
		this.isUserRulesOff = next;
		this.onUserRulesOffChange?.(next);
		if (persist) this.savePrefs();
	}

	setUserRulesOffChangeListener(listener: ((isUserRulesOff: boolean) => void) | null): void {
		this.onUserRulesOffChange = listener;
	}

	requestOpenRulesPopup(): void {
		this.rulesPopupOpenRequestId += 1;
	}

	toggleGrid(): void {
		this.isUserGridOn = !this.isUserGridOn;
		this.savePrefs();
	}

	toggleGuidesVisibility(): void {
		if (this.guides.length === 0) return;
		this.guidesVisible = !this.guidesVisible;
	}

	setGuidesVisible(next: boolean): void {
		if (this.guides.length === 0) return;
		this.guidesVisible = !!next;
	}

	setGridSize(size: number): void {
		this.gridSize = Math.max(5, Math.min(500, Math.round(size)));
		this.saveImagePrefs();
	}

	setGridMajorEvery(n: number): void {
		this.gridMajorEvery = Math.max(1, Math.min(20, Math.round(n)));
		this.saveImagePrefs();
	}

	toggleGridMinor(): void {
		this.gridShowMinor = !this.gridShowMinor;
		if (this.gridShowMinor && !this.isUserGridOn) this.isUserGridOn = true;
		this.savePrefs();
	}

	toggleGridSnap(): void {
		this.gridSnapEnabled = !this.gridSnapEnabled;
		this.savePrefs();
	}

	setGridColor(value: string): void {
		const next = (value || '').trim();
		if (!next) return;
		this.gridColor = next;
		this.gridMinorColor = next;
		this.gridMajorColor = next;
		this.savePrefs();
	}

	setGridMinorColor(value: string): void {
		const next = (value || '').trim();
		if (!next) return;
		this.gridMinorColor = next;
		this.savePrefs();
	}

	setGridMajorColor(value: string): void {
		const next = (value || '').trim();
		if (!next) return;
		this.gridMajorColor = next;
		this.savePrefs();
	}

	setGridMinorLineWidth(value: number): void {
		this.gridMinorLineWidth = Math.max(0, Math.min(10, Math.round(Number.isFinite(value) ? value : 1)));
		this.savePrefs();
	}

	setGridMinorLineType(value: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): void {
		this.gridMinorLineType = value;
		this.savePrefs();
	}

	setGridMinorOpacity(value: number): void {
		this.gridMinorOpacity = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 100)));
		this.savePrefs();
	}

	setGridMajorLineWidth(value: number): void {
		this.gridMajorLineWidth = Math.max(0, Math.min(10, Math.round(Number.isFinite(value) ? value : 1)));
		this.savePrefs();
	}

	setGridMajorLineType(value: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): void {
		this.gridMajorLineType = value;
		this.savePrefs();
	}

	setGridMajorOpacity(value: number): void {
		this.gridMajorOpacity = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 100)));
		this.savePrefs();
	}

	setGridCenterLineWidth(value: number): void {
		this.gridCenterLineWidth = Math.max(0, Math.min(10, Math.round(Number.isFinite(value) ? value : 0)));
		this.savePrefs();
	}

	setGridCenterLineType(value: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): void {
		this.gridCenterLineType = value;
		this.savePrefs();
	}

	setGridCenterLineColor(value: string): void {
		const next = (value || '').trim();
		if (!next) return;
		this.gridCenterLineColor = next;
		this.savePrefs();
	}

	setGridCenterLineOpacity(value: number): void {
		this.gridCenterLineOpacity = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 100)));
		this.savePrefs();
	}

	setGuidesLineWidth(value: number): void {
		this.guidesLineWidth = Math.max(0, Math.min(10, Math.round(Number.isFinite(value) ? value : 1)));
		this.savePrefs();
	}

	setGuidesLineType(value: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): void {
		this.guidesLineType = value;
		this.savePrefs();
	}

	setGuidesLineColor(value: string): void {
		const next = (value || '').trim();
		if (!next) return;
		this.guidesLineColor = next;
		this.savePrefs();
	}

	setGuidesLineOpacity(value: number): void {
		this.guidesLineOpacity = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 100)));
		this.savePrefs();
	}

	setGridOffset(x: number, y: number): void {
		this.gridOffsetX = Math.max(-5000, Math.min(5000, Math.round(Number.isFinite(x) ? x : 0)));
		this.gridOffsetY = Math.max(-5000, Math.min(5000, Math.round(Number.isFinite(y) ? y : 0)));
		this.savePrefs();
	}

	setGridSnapDistance(px: number): void {
		this.gridSnapDistance = Math.max(0, Math.min(99, Math.round(Number.isFinite(px) ? px : 0)));
		this.savePrefs();
	}

	/**
	 * Guide soft-snap step (in image px), adaptive by image short side.
	 * short side < 1000 → 50px
	 * short side >= 1000 → 100px
	 */
	getGuideSoftSnapStep(): 50 | 100 {
		const shortSide = Math.min(this.imageNatW || 0, this.imageNatH || 0);
		return shortSide > 0 && shortSide < 1000 ? 50 : 100;
	}

	/**
	 * Soft snap a guide position to adaptive step when close enough.
	 * Hold Alt (bypass=true) to temporarily disable snapping.
	 */
	softSnapGuidePos(pos: number, zoom: number, bypass = false): number {
		const raw = Number.isFinite(pos) ? pos : 0;
		if (bypass) return raw;
		const step = this.getGuideSoftSnapStep();
		if (!Number.isFinite(step) || step <= 0) return raw;

		const nearest = Math.round(raw / step) * step;
		const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
		const toleranceNat = 10 / safeZoom; // ~10 screen px magnetic window
		return Math.abs(raw - nearest) <= toleranceNat ? nearest : raw;
	}

	setSmartGuidesEnabled(next: boolean): void {
		this.smartGuides.setEnabled(next);
		this.savePrefs();
	}

	setSmartGuidesSnapEnabled(next: boolean): void {
		this.smartGuides.setSnapEnabled(next);
		this.savePrefs();
	}

	setSmartGuidesTolerancePx(next: number): void {
		this.smartGuides.setTolerancePx(next);
		this.savePrefs();
	}

	setGridIsometricType(type: 'square' | 'trixels' | 'ramp-right' | 'ramp-left' | 'ramp-forward' | 'shards'): void {
		this.gridIsometricType = type;
		this.savePrefs();
	}

	addGuide(axis: 'x' | 'y', pos: number): void {
		this.guides = [...this.guides, { axis, pos: Math.round(pos), locked: false }];
		this.saveImagePrefs();
	}

	setSelectedGuideIndex(index: number | null): void {
		if (index === null) {
			this.selectedGuideIndex = null;
			return;
		}
		if (!Number.isInteger(index) || index < 0 || index >= this.guides.length) {
			this.selectedGuideIndex = null;
			return;
		}
		this.selectedGuideIndex = index;
	}

	setGuidePosition(index: number, pos: number): void {
		if (index < 0 || index >= this.guides.length) return;
		const current = this.guides[index];
		if (!current) return;
		if (current.locked) return;
		const max = current.axis === 'x'
			? Math.max(0, Math.round(this.imageNatW || 0))
			: Math.max(0, Math.round(this.imageNatH || 0));
		const nextPos = Math.round(Number.isFinite(pos) ? pos : current.pos);
		const clamped = max > 0
			? Math.max(0, Math.min(max, nextPos))
			: Math.max(0, nextPos);
		this.guides = this.guides.map((guide, i) => (i === index ? { ...guide, pos: clamped } : guide));
		this.saveImagePrefs();
	}

	setGuideLocked(index: number, locked: boolean): void {
		if (index < 0 || index >= this.guides.length) return;
		this.guides = this.guides.map((guide, i) => (i === index ? { ...guide, locked: !!locked } : guide));
		this.saveImagePrefs();
	}

	toggleGuideLock(index: number): void {
		if (index < 0 || index >= this.guides.length) return;
		const current = this.guides[index];
		if (!current) return;
		this.setGuideLocked(index, !current.locked);
	}

	duplicateGuide(index: number, offset = 24): number {
		if (index < 0 || index >= this.guides.length) return -1;
		const current = this.guides[index];
		if (!current) return -1;
		const max = current.axis === 'x'
			? Math.max(0, Math.round(this.imageNatW || 0))
			: Math.max(0, Math.round(this.imageNatH || 0));
		const raw = Math.round(current.pos + offset);
		const nextPos = max > 0 ? Math.max(0, Math.min(max, raw)) : Math.max(0, raw);
		const clone: WorkspaceGuide = { axis: current.axis, pos: nextPos, locked: false };
		this.guides = [...this.guides, clone];
		this.saveImagePrefs();
		return this.guides.length - 1;
	}

	removeGuide(index: number): void {
		this.guides = this.guides.filter((_, i) => i !== index);
		if (this.selectedGuideIndex === index) this.selectedGuideIndex = null;
		else if (this.selectedGuideIndex !== null && this.selectedGuideIndex > index) this.selectedGuideIndex -= 1;
		this.saveImagePrefs();
	}

	clearGuides(): void {
		this.guides = [];
		this.selectedGuideIndex = null;
		this.saveImagePrefs();
	}

	setRulerUnit(unit: 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm'): void {
		this.rulerUnit = unit;
		this.savePrefs();
	}

	setRulerFontSize(size: number): void {
		this.rulerFontSize = Math.max(7, Math.min(14, Math.round(size)));
		this.savePrefs();
	}

	setRulerCursorFontSize(size: number): void {
		this.rulerCursorFontSize = Math.max(10, Math.min(36, Math.round(size)));
		this.savePrefs();
	}

	setRulerBgColor(color: string): void {
		const next = (color || '').trim();
		if (!next) return;
		this.rulerBgColor = next;
		this.savePrefs();
	}

	toggleRulerCursorGuides(): void {
		this.rulerCursorGuidesVisible = !this.rulerCursorGuidesVisible;
		this.savePrefs();
	}

	setRulerCursorGuidesVisible(next: boolean): void {
		this.rulerCursorGuidesVisible = !!next;
		this.savePrefs();
	}

	setRulerCursorGuideWidth(width: number): void {
		this.rulerCursorGuideWidth = Math.max(0, Math.min(1, Math.round(Number.isFinite(width) ? width : 1))) as 0 | 1;
		this.savePrefs();
	}

	setRulerCursorGuideType(type: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): void {
		this.rulerCursorGuideType = type;
		this.savePrefs();
	}

	setRulerCursorGuideColor(color: string): void {
		const next = (color || '').trim();
		if (!next) return;
		this.rulerCursorGuideColor = next;
		this.savePrefs();
	}

	setRulerCursorGuideOpacity(opacity: number): void {
		this.rulerCursorGuideOpacity = Math.max(0, Math.min(100, Math.round(Number.isFinite(opacity) ? opacity : 100)));
		this.savePrefs();
	}

	setRulerMode(mode: 'pixel' | 'print' | 'scale'): void {
		this.rulerMode = mode;
		if (mode === 'pixel') this.rulerUnit = 'px';
		this.savePrefs();
	}

	setRulerScaleFactor(factor: number): void {
		this.rulerScaleFactor = Math.max(0.001, factor);
		this.savePrefs();
	}

	/** Detect ruler mode from image dimensions and file extension */
	autoDetectRulerMode(natW: number, natH: number, fileName?: string): void {
		const px = natW * natH;
		if (px <= 0) return;

		// Extension-based detection
		const ext = fileName ? fileName.split('.').pop()?.toLowerCase() ?? '' : '';
		const cadExts = ['dwg', 'dxf', 'dgn', 'ifc', 'rvt', 'skp'];
		const imageExts = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'tif', 'avif', 'ico', 'svg'];

		if (cadExts.includes(ext)) {
			// CAD / floor-plan / engineering file → scale mode
			this.rulerMode = 'scale';
			this.rulerUnit = 'mm';
			this.rulerScaleHint = 'cad';
		} else if (ext === 'pdf') {
			// PDF is uncertain — could be a floor plan or a normal document
			this.rulerMode = 'pixel';
			this.rulerUnit = 'px';
			this.rulerScaleHint = 'uncertain';
		} else if (imageExts.includes(ext) || ext === '') {
			// Standard image or unknown → pixel
			if (natW <= 256 && natH <= 256) {
				// Icon/small asset
				this.rulerMode = 'pixel';
			} else {
				this.rulerMode = 'pixel';
			}
			this.rulerUnit = 'px';
			this.rulerScaleHint = 'none';
		} else {
			// Unknown extension → pixel, uncertain hint
			this.rulerMode = 'pixel';
			this.rulerUnit = 'px';
			this.rulerScaleHint = 'none';
		}
	}

	toggleFillMode(): void {
		this.fillEnabled = !this.fillEnabled;
		if (this.selectedItemIds.length > 0 && !this.isPropertyLocked) {
			this.history.push(this.layers);
			const filled = this.fillEnabled;
			this.mapSelectedItemsInLayers(it => {
				if (it.type === 'rect' || it.type === 'ellipse' || it.type === 'polygon' || it.type === 'pie')
					return { ...it, filled };
				return it;
			});
		}
		this.savePrefs();
	}

	cycleStrokeMode(): void {
		const modes = ['center', 'inside', 'outside'] as const;
		const idx = modes.indexOf(this.strokeAlign);
		this.setStrokeAlign(modes[(idx + 1) % 3]);
	}

	/** Apply a named brush preset — sets hardness, spacing, flow and records in recent list. */
	setBrushPreset(id: BrushPresetId): void {
		const preset = BRUSH_PRESETS.find(p => p.id === id);
		if (!preset) return;
		this.activeBrushPreset = id;
		this.brushHardness = preset.hardness;
		this.brushSpacing = preset.spacing;
		this.brushFlow = preset.flow;
		this.recentBrushPresets = [id, ...this.recentBrushPresets.filter(r => r !== id)].slice(0, 3);
		this.savePrefs();
	}

	// 🔍 SEARCH: "brush subtool setter" - keeps Brush menu subtype + preset mapping centralized.
	setBrushSubtool(subtool: BrushSubtool): void {
		this.activeBrushSubtool = subtool;
		if (subtool === 'brush') this.setBrushPreset('round-hard');
		else if (subtool === 'pencil') this.setBrushPreset('pencil');
		else if (subtool === 'marker') this.setBrushPreset('marker');
		else this.setBrushPreset('round-soft');
		this.setTool('brush');
		this.savePrefs();
	}

	cycleBrushSubtool(): void {
		const seq: BrushSubtool[] = ['brush', 'pencil', 'marker', 'color-replacement'];
		const idx = seq.indexOf(this.activeBrushSubtool);
		this.setBrushSubtool(seq[(idx + 1) % seq.length]);
	}

	private retouchToolForSubtool(subtool: RetouchSubtool): DrawingTool {
		if (subtool === 'clone-tool') return 'clone';
		if (subtool === 'blur' || subtool === 'sharpen') return 'blur';
		if (subtool === 'smudge' || subtool === 'dodge' || subtool === 'burn' || subtool === 'sponge') return 'smudge';
		return 'heal';
	}

	private isRetouchActiveTool(tool: DrawingTool): boolean {
		return tool === 'heal' || tool === 'clone' || tool === 'blur' || tool === 'smudge';
	}

	// 🔍 SEARCH: "retouch subtool setter" - maps Retouch family menu states to existing controller tools.
	setRetouchSubtool(subtool: RetouchSubtool): void {
		this.activeRetouchSubtool = subtool;
		this.setTool(this.retouchToolForSubtool(subtool));
		this.savePrefs();
	}

	cycleRetouchHealingSubtool(): void {
		const seq: RetouchSubtool[] = ['spot-healing-brush', 'healing-brush', 'magic-replace', 'patch', 'red-eye', 'content-aware-move'];
		const idx = seq.indexOf(this.activeRetouchSubtool);
		const next = idx >= 0 ? seq[(idx + 1) % seq.length] : seq[0];
		this.setRetouchSubtool(next);
	}

	cycleRetouchRSubtool(): void {
		const seq: RetouchSubtool[] = ['blur', 'sharpen', 'smudge'];
		const idx = seq.indexOf(this.activeRetouchSubtool);
		const next = idx >= 0 ? seq[(idx + 1) % seq.length] : seq[0];
		this.setRetouchSubtool(next);
	}

	cycleRetouchOSubtool(): void {
		const seq: RetouchSubtool[] = ['dodge', 'burn', 'sponge'];
		const idx = seq.indexOf(this.activeRetouchSubtool);
		const next = idx >= 0 ? seq[(idx + 1) % seq.length] : seq[0];
		this.setRetouchSubtool(next);
	}

	setBrushSmoothing(v: number): void {
		this.brushSmoothing = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.35));
		this.savePrefs();
	}

	setColorReplaceTolerance(v: number): void {
		this.colorReplaceTolerance = Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 40)));
		this.savePrefs();
	}

	setColorReplaceSampling(v: ColorReplaceSampling): void {
		this.colorReplaceSampling = v;
		this.savePrefs();
	}

	setColorReplaceLimits(v: ColorReplaceLimits): void {
		this.colorReplaceLimits = v;
		this.savePrefs();
	}

	setRetouchStrength(v: number): void {
		this.retouchStrength = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.6));
		this.savePrefs();
	}

	setRetouchExposure(v: number): void {
		this.retouchExposure = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
		this.savePrefs();
	}

	setRetouchFlow(v: number): void {
		this.retouchFlow = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.8));
		this.savePrefs();
	}

	setRetouchSampleAllLayers(v: boolean): void {
		this.retouchSampleAllLayers = !!v;
		this.savePrefs();
	}

	setRetouchSampleSource(v: 'current-layer' | 'all-layers'): void {
		this.retouchSampleSource = v;
		this.savePrefs();
	}

	setRetouchStructure(v: number): void {
		this.retouchStructure = Math.max(0, Math.min(10, Math.round(Number.isFinite(v) ? v : 5)));
		this.savePrefs();
	}

	setRetouchColorBlend(v: number): void {
		this.retouchColorBlend = Math.max(0, Math.min(10, Math.round(Number.isFinite(v) ? v : 5)));
		this.savePrefs();
	}

	setRetouchMode(v: 'content-aware' | 'source' | 'destination' | 'replace' | 'move' | 'extend' | 'saturate' | 'desaturate' | 'shadows' | 'midtones' | 'highlights'): void {
		this.retouchMode = v;
		this.savePrefs();
	}

	/** Set brush hardness directly (0.05–1). Marks preset as 'custom'. */
	setBrushHardness(v: number): void {
		this.brushHardness = Math.max(0.05, Math.min(1.0, v));
		this.activeBrushPreset = 'custom';
		this.savePrefs();
	}

	/** Adjust brush hardness by delta (e.g. ±0.1). Marks preset as 'custom'. */
	adjustBrushHardness(delta: number): void {
		this.brushHardness = Math.max(0.05, Math.min(1.0, this.brushHardness + delta));
		this.activeBrushPreset = 'custom';
		this.savePrefs();
	}

	/** Set brush flow (0.05–1). Pro feature — paint amount per mark. */
	setBrushFlow(v: number): void {
		this.brushFlow = Math.max(0.05, Math.min(1.0, v));
		this.activeBrushPreset = 'custom';
		this.savePrefs();
	}

	/** Set brush spacing directly (0.25–4). Marks preset as 'custom'. */
	setBrushSpacing(v: number): void {
		this.brushSpacing = Math.max(0.25, Math.min(4.0, v));
		this.activeBrushPreset = 'custom';
		this.savePrefs();
	}

	cycleBrushHardness(): void {
		const levels = [1.0, 0.65, 0.35] as const;
		const idx = levels.findIndex((l) => this.brushHardness >= l - 0.05);
		this.brushHardness = levels[(idx + 1) % 3];
		this.savePrefs();
	}

	cycleBrushSpacing(): void {
		const spacings = [1, 2, 4] as const;
		const cur = spacings.findIndex((s) => this.brushSpacing <= s + 0.1);
		this.brushSpacing = spacings[(cur + 1) % 3];
		this.savePrefs();
	}

	/** Snap a point to nearest item key point (within 0.02) OR to 1% grid when precisionSnapEnabled. */
	private applyPrecisionSnap(point: PointN): PointN {
		const RADIUS = 0.02;
		const GRID = 0.01;
		let best: PointN | null = null;
		let bestDist = RADIUS;
		const check = (p: PointN) => {
			const d = Math.hypot(point.x - p.x, point.y - p.y);
			if (d < bestDist) { bestDist = d; best = p; }
		};
		for (const item of this.allItems) {
			if (item.type === 'line' || item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure') {
				check({ x: item.x1, y: item.y1 });
				check({ x: item.x2, y: item.y2 });
				check({ x: (item.x1 + item.x2) / 2, y: (item.y1 + item.y2) / 2 });
			} else if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
				const r = item as { x: number; y: number; w: number; h: number };
				check({ x: r.x, y: r.y });
				check({ x: r.x + r.w, y: r.y });
				check({ x: r.x, y: r.y + r.h });
				check({ x: r.x + r.w, y: r.y + r.h });
				check({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
			} else if (item.type === 'ellipse') {
				check({ x: item.cx, y: item.cy });
				check({ x: item.cx - item.rx, y: item.cy });
				check({ x: item.cx + item.rx, y: item.cy });
				check({ x: item.cx, y: item.cy - item.ry });
				check({ x: item.cx, y: item.cy + item.ry });
			} else if (item.type === 'polygon' || item.type === 'arc' || item.type === 'pie') {
				check({ x: item.cx, y: item.cy });
			} else if (item.type === 'text') {
				check({ x: item.x, y: item.y });
			} else if (item.type === 'bezier') {
				check({ x: item.x1,   y: item.y1 });
				check({ x: item.cp1x, y: item.cp1y });
				check({ x: item.cp2x, y: item.cp2y });
				check({ x: item.x2,   y: item.y2 });
			} else if (item.type === 'clone') {
				check({ x: item.srcX, y: item.srcY });
				check({ x: item.dstX, y: item.dstY });
			}
		}
		if (best) return best;
		return { x: Math.round(point.x / GRID) * GRID, y: Math.round(point.y / GRID) * GRID };
	}

	private snapPointToGrid(point: PointN): PointN {
		if (this.getDisableAllSnap()) return point;
		if (!this.gridSnapEnabled) return point;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return point;
		const stepX = this.gridSize / this.imageNatW;
		const stepY = this.gridSize / this.imageNatH;
		if (!(stepX > 0) || !(stepY > 0)) return point;

		const ox = this.gridOffsetX / this.imageNatW;
		const oy = this.gridOffsetY / this.imageNatH;
		const nx = ox + Math.round((point.x - ox) / stepX) * stepX;
		const ny = oy + Math.round((point.y - oy) / stepY) * stepY;
		const snapped = { x: clamp01(nx), y: clamp01(ny) };

		if (this.gridSnapDistance <= 0) return snapped;
		const dxPx = (snapped.x - point.x) * this.imageNatW;
		const dyPx = (snapped.y - point.y) * this.imageNatH;
		const distPx = Math.hypot(dxPx, dyPx);
		return distPx <= this.gridSnapDistance ? snapped : point;
	}

	private itemToSmartBounds(item: DrawingItem): SmartGuideBounds {
		const w = this.imageNatW > 0 ? this.imageNatW : (this.displayW || 1200);
		const h = this.imageNatH > 0 ? this.imageNatH : (this.displayH || 1200);
		return getItemSnapBounds(item, w, h);
	}

	private applyGridSnapToBounds(active: SmartGuideBounds): { dx: number; dy: number } {
		if (this.getDisableAllSnap()) return { dx: 0, dy: 0 };
		if (!this.gridSnapEnabled) return { dx: 0, dy: 0 };
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return { dx: 0, dy: 0 };
		const stepX = this.gridSize / this.imageNatW;
		const stepY = this.gridSize / this.imageNatH;
		if (!(stepX > 0) || !(stepY > 0)) return { dx: 0, dy: 0 };

		const tolX = this.gridSnapDistance <= 0 ? Number.POSITIVE_INFINITY : this.gridSnapDistance / this.imageNatW;
		const tolY = this.gridSnapDistance <= 0 ? Number.POSITIVE_INFINITY : this.gridSnapDistance / this.imageNatH;
		const ox = this.gridOffsetX / this.imageNatW;
		const oy = this.gridOffsetY / this.imageNatH;

		const xs = [active.minX, active.maxX];
		const ys = [active.minY, active.maxY];
		let bestDx = 0;
		let bestDxAbs = Number.POSITIVE_INFINITY;
		let bestDy = 0;
		let bestDyAbs = Number.POSITIVE_INFINITY;

		for (const x of xs) {
			const snappedX = ox + Math.round((x - ox) / stepX) * stepX;
			const dx = snappedX - x;
			const adx = Math.abs(dx);
			if (adx <= tolX && adx < bestDxAbs) {
				bestDx = dx;
				bestDxAbs = adx;
			}
		}

		for (const y of ys) {
			const snappedY = oy + Math.round((y - oy) / stepY) * stepY;
			const dy = snappedY - y;
			const ady = Math.abs(dy);
			if (ady <= tolY && ady < bestDyAbs) {
				bestDy = dy;
				bestDyAbs = ady;
			}
		}

		return {
			dx: Number.isFinite(bestDxAbs) ? bestDx : 0,
			dy: Number.isFinite(bestDyAbs) ? bestDy : 0
		};
	}

	private gatherSmartGuideTargets(excludedItemIds: Set<string>): SmartGuideBounds[] {
		return this.renderItems
			.filter((item) => !excludedItemIds.has(item.id))
			.map((item) => this.itemToSmartBounds(item));
	}

	private boundsForItemIds(itemIds: string[]): SmartGuideBounds | null {
		const items = itemIds
			.map((id) => this.getItemById(id))
			.filter((item): item is DrawingItem => !!item);
		if (items.length === 0) return null;
		const first = this.itemToSmartBounds(items[0]);
		let minX = first.minX;
		let minY = first.minY;
		let maxX = first.maxX;
		let maxY = first.maxY;
		for (let i = 1; i < items.length; i++) {
			const b = this.itemToSmartBounds(items[i]);
			minX = Math.min(minX, b.minX);
			minY = Math.min(minY, b.minY);
			maxX = Math.max(maxX, b.maxX);
			maxY = Math.max(maxY, b.maxY);
		}
		return { minX, minY, maxX, maxY };
	}

	private applyGuideLineSnapToBounds(active: SmartGuideBounds): { dx: number; dy: number } {
		if (this.getDisableAllSnap()) return { dx: 0, dy: 0 };
		if (!this.smartGuides.snapEnabled) return { dx: 0, dy: 0 };
		if (this.guides.length === 0 || this.imageNatW <= 0 || this.imageNatH <= 0) return { dx: 0, dy: 0 };

		// Magnetic guide snapping: expand capture range so nearby drags are pulled in more decisively.
		// Keep it finite so user can still drag away by moving beyond the magnet window.
		const guideMagnetPx = Math.max(6, this.smartGuides.tolerancePx, this.gridSnapDistance);
		const guideCapturePx = Math.min(36, Math.round(guideMagnetPx * 1.6));
		const tolX = guideCapturePx / this.imageNatW;
		const tolY = guideCapturePx / this.imageNatH;
		// 🔍 SEARCH: "guide snap edge-only" - snap guide lines to object outer edges (not center points)
		// Intent: prevent visible guide/object gap and ensure snapped distance reaches 0 px.
		const xs = [active.minX, active.maxX];
		const ys = [active.minY, active.maxY];

		let bestDx = 0;
		let bestDxAbs = Number.POSITIVE_INFINITY;
		let bestDy = 0;
		let bestDyAbs = Number.POSITIVE_INFINITY;

		for (const guide of this.guides) {
			if (guide.axis === 'x') {
				const gx = guide.pos / this.imageNatW;
				for (const x of xs) {
					const d = gx - x;
					const ad = Math.abs(d);
					if (ad <= tolX && ad < bestDxAbs) {
						bestDx = d;
						bestDxAbs = ad;
					}
				}
			} else {
				const gy = guide.pos / this.imageNatH;
				for (const y of ys) {
					const d = gy - y;
					const ad = Math.abs(d);
					if (ad <= tolY && ad < bestDyAbs) {
						bestDy = d;
						bestDyAbs = ad;
					}
				}
			}
		}

		return {
			dx: Number.isFinite(bestDxAbs) ? bestDx : 0,
			dy: Number.isFinite(bestDyAbs) ? bestDy : 0
		};
	}

	private applySmartGuidesToBounds(active: SmartGuideBounds, excludedIds: Set<string>): { dx: number; dy: number } {
		if (this.getDisableAllSnap()) return { dx: 0, dy: 0 };
		const targets = this.gatherSmartGuideTargets(excludedIds);
		const result = this.smartGuides.apply(active, targets, this.imageNatW, this.imageNatH);

		let dx = result.dx;
		let dy = result.dy;
		const guideSnap = this.applyGuideLineSnapToBounds({
			minX: active.minX + dx,
			minY: active.minY + dy,
			maxX: active.maxX + dx,
			maxY: active.maxY + dy
		});
		dx += guideSnap.dx;
		dy += guideSnap.dy;

		return { dx, dy };
	}

	private shiftItemBySmartGuides<T extends DrawingItem>(item: T, excludedIds: Set<string>): T {
		const active = this.itemToSmartBounds(item);
		const { dx, dy } = this.applySmartGuidesToBounds(active, excludedIds);
		if (Math.abs(dx) < 0.0000001 && Math.abs(dy) < 0.0000001) return item;
		return moveItemByDelta(item, dx, dy) as T;
	}

	private applySmartGuidesToPoint(point: PointN): PointN {
		const active: SmartGuideBounds = {
			minX: point.x,
			minY: point.y,
			maxX: point.x,
			maxY: point.y
		};
		const { dx, dy } = this.applySmartGuidesToBounds(active, new Set());
		if (Math.abs(dx) < 0.0000001 && Math.abs(dy) < 0.0000001) return point;
		return { x: clamp01(point.x + dx), y: clamp01(point.y + dy) };
	}

	// 🔍 SEARCH: "snap priority resolver" | "point snap order" - centralizes UCV2-04 pointer snap sequencing for draw/update paths
	// CRITICAL for next agent:
	// 1) Keep order: reference geometry -> guides -> grid -> pixel(no-op placeholder).
	// 2) Do not implicitly enable any stage; callsites choose enabled stages explicitly.
	// 3) do-not-break rule: this resolver must stay side-effect free and return only transformed point.
	private resolvePointBySnapPriority(
		point: PointN,
		options: {
			referenceGeometry?: boolean;
			guides?: boolean;
			grid?: boolean;
			pixel?: boolean;
		} = {}
	): PointN {
		if (this.getDisableAllSnap()) return point;
		const {
			referenceGeometry = false,
			guides = false,
			grid = false,
			pixel = false
		} = options;
		let next = point;
		if (referenceGeometry) next = this.applyPrecisionSnap(next);
		if (guides) next = this.applySmartGuidesToPoint(next);
		if (grid) next = this.snapPointToGrid(next);
		if (pixel) {
			// Pixel-snap stage reserved for future UCV2 pipeline; no-op for current behavior parity.
			next = next;
		}
		return next;
	}

	// 🔍 SEARCH: "line alt hold snap bypass" | "temporary line snap off" - holding Alt in the Line tool keeps live distance labels while bypassing all draw-time snapping.
	// CRITICAL for next agent:
	// 1) Restrict this bypass to the Line tool so global Alt shortcuts for other tools keep their existing behavior.
	// 2) Use this helper at ALL line draw entry/update snap sites (start snap, endpoint continuation, live update, loop close).
	// 3) do-not-break rule: persistent disableAllSnap still works independently; this is only a temporary Alt-held override.
	private isTemporaryLineAltSnapBypass(modifiers: DrawModifiers = {}, tool: DrawingTool = this.activeTool): boolean {
		if (tool !== 'line') return false;
		return this.temporaryLineAltSnapRestore !== null || !!modifiers.alt;
	}

	// 🔍 SEARCH: "drawing coordinate mapping" - maps viewport pointer coords to normalized image-local coords
	// Intent: Keep serialized model independent of zoom/container scroll/screen pixels.
	mapClientToLocal(clientX: number, clientY: number, imageRect: DOMRect | DOMRectReadOnly | null): PointN {
		if (!imageRect || imageRect.width <= 0 || imageRect.height <= 0) return { x: 0, y: 0 };
		const x = (clientX - imageRect.left) / imageRect.width;
		const y = (clientY - imageRect.top) / imageRect.height;
		return { x: clamp01(x), y: clamp01(y) };
	}

	mapLocalToClient(point: PointN, imageRect: DOMRect | DOMRectReadOnly | null): { x: number; y: number } {
		if (!imageRect) return { x: 0, y: 0 };
		return {
			x: imageRect.left + clamp01(point.x) * imageRect.width,
			y: imageRect.top + clamp01(point.y) * imageRect.height
		};
	}

	/** Pick color by searching visible layers in reverse z-order (top-first). */
	private pickColorFromItems(point: PointN): boolean {
		const radius = this.defaultHitRadiusNorm();
		const { imageWidth, imageHeight } = this.getHitTestImageSize();
		const visLayers = [...this.layers]
			.filter(l => l.visible)
			.sort((a, b) => b.order - a.order);
		for (const layer of visLayers) {
			for (let i = layer.items.length - 1; i >= 0; i--) {
				const it = layer.items[i];
				if (it.type === 'group') continue;
				if (isPointOnItem(it, point, radius, imageWidth, imageHeight)) {
					this.setStrokeColor(it.color);
					if (it.type === 'rect' || it.type === 'ellipse') {
						if (it.fillColor) this.setFillColor(it.fillColor);
					}
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * BFS flood fill over SVG items, mirroring floodFillContiguous for pixel grids.
	 * Starts at startId and expands to spatially adjacent items whose color is within tolerance.
	 * Two items are "adjacent" when their bounding boxes overlap (within TOUCH_PAD).
	 */
	private floodFillItems(startId: string, refRgb: Rgb): string[] {
		/** Small padding in normalized coords so touching (not just overlapping) bboxes qualify. */
		const TOUCH_PAD = 0.005;
		const candidates = this.getFillCandidates();
		const candidateIds = new Set(candidates.map(c => c.item.id));
		const visited = new Set<string>();
		const result: string[] = [];
		const queue: string[] = [startId];

		while (queue.length > 0) {
			const id = queue.shift()!;
			if (visited.has(id)) continue;
			visited.add(id);

			const item = this.getItemById(id);
			if (!item || item.type === 'group') continue;

			const itemHex = 'fillColor' in item && (item as RectItem).filled
				? (item as RectItem).fillColor || item.color
				: item.color;
			if (!matchesTolerance(refRgb, hexToRgb(itemHex), this.fillTolerance) && !this.matchesFillColor(`#${refRgb.r.toString(16).padStart(2, '0')}${refRgb.g.toString(16).padStart(2, '0')}${refRgb.b.toString(16).padStart(2, '0')}`, itemHex)) continue;

			result.push(id);
			const b = getItemBounds(item);

			for (const other of this.allItems) {
				if (!candidateIds.has(other.id)) continue;
				if (visited.has(other.id) || other.type === 'group') continue;
				const ob = getItemBounds(other);
				const overlapX = ob.minX <= b.maxX + TOUCH_PAD && ob.maxX >= b.minX - TOUCH_PAD;
				const overlapY = ob.minY <= b.maxY + TOUCH_PAD && ob.maxY >= b.minY - TOUCH_PAD;
				const edgeTouchX = Math.abs(ob.minX - b.maxX) <= TOUCH_PAD || Math.abs(ob.maxX - b.minX) <= TOUCH_PAD;
				const edgeTouchY = Math.abs(ob.minY - b.maxY) <= TOUCH_PAD || Math.abs(ob.maxY - b.minY) <= TOUCH_PAD;
				const linked = this.fillDiagonalNeighbors
					? (overlapX && overlapY)
					: ((overlapX && edgeTouchY) || (overlapY && edgeTouchX));
				if (linked) {
					queue.push(other.id);
				}
			}
		}
		return result;
	}

	private getFillCandidates(): Array<{ layer: DocumentLayer; item: DrawingItem }> {
		const layers = this.fillAllLayers
			? [...this.layers].filter((l) => l.visible)
			: this.layers.filter((l) => l.id === this.activeLayerId && l.visible);
		const sel = this.fillSelectionOnly && this.selectedItemIds.length > 0 ? new Set(this.selectedItemIds) : null;
		const out: Array<{ layer: DocumentLayer; item: DrawingItem }> = [];
		for (const layer of layers.sort((a, b) => b.order - a.order)) {
			for (let i = layer.items.length - 1; i >= 0; i--) {
				const item = layer.items[i];
				if (item.type === 'group') continue;
				if (sel && !sel.has(item.id)) continue;
				out.push({ layer, item });
			}
		}
		return out;
	}

	private resolveBucketTargetIds(point: PointN): string[] {
		const radius = this.defaultHitRadiusNorm();
		const { imageWidth, imageHeight } = this.getHitTestImageSize();
		const candidates = this.getFillCandidates();
		const hit = candidates.find(({ item, layer }) => !layer.locked && isPointOnItem(item, point, radius, imageWidth, imageHeight));
		if (!hit) return [];
		const hitItem = hit.item;
		let refHex = '';
		if ('fillColor' in hitItem && (hitItem as RectItem).filled) {
			refHex = (hitItem as RectItem).fillColor || ((hitItem as any).color ?? '');
		} else if ('color' in hitItem && typeof (hitItem as any).color === 'string') {
			refHex = (hitItem as any).color;
		} else {
			refHex = '';
		}
		if (this.fillContiguous) {
			const refRgb = hexToRgb(refHex);
			return this.floodFillItems(hitItem.id, refRgb);
		}
		const ids = candidates
			.filter(({ item, layer }) => {
				if (layer.locked) return false;
				let itemHex = '';
				if ('fillColor' in item && (item as RectItem).filled) {
					itemHex = (item as RectItem).fillColor || ((item as any).color ?? '');
				} else if ('color' in item && typeof (item as any).color === 'string') {
					itemHex = (item as any).color;
				} else {
					itemHex = '';
				}
				return this.matchesFillColor(refHex, itemHex);
			})
			.map(({ item }) => item.id);
		return ids;
	}

	private getFillItemColor(item: DrawingItem): string {
		if ('fillColor' in item && (item as RectItem).filled) {
			return (item as RectItem).fillColor || ((item as any).color ?? '');
		}
		if ('color' in item && typeof (item as any).color === 'string') {
			return (item as any).color;
		}
		return '';
	}

	private resolveSmartFillTargetIds(point: PointN): string[] {
		const radius = this.defaultHitRadiusNorm();
		const { imageWidth, imageHeight } = this.getHitTestImageSize();
		const candidates = this.getFillCandidates();
		const hit = candidates.find(({ item, layer }) => !layer.locked && isPointOnItem(item, point, radius, imageWidth, imageHeight));
		if (!hit || hit.item.type === 'group') return [];

		const req = {
			hitItemId: hit.item.id,
			hitColor: this.getFillItemColor(hit.item),
			tolerance: this.fillTolerance,
			strength: this.smartFillStrength,
			feather: this.smartFillFeather,
			preserveEdges: this.smartFillPreserveEdges,
			allowDiagonalNeighbors: this.fillDiagonalNeighbors,
			candidates: candidates
				.filter(({ layer }) => !layer.locked)
				.map(({ item }) => ({
					id: item.id,
					color: this.getFillItemColor(item),
					bounds: getItemBounds(item)
				}))
		};

		return LOCAL_SMART_FILL_BACKEND.preview(req);
	}

	private applyBucketFill(idsToFill: string[]): void {
		if (idsToFill.length === 0) return;
		const idSet = new Set(idsToFill);
		const sc = this.strokeColor;
		this.history.push(this.layers);
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => idSet.has(it.id)) || l.locked) return l;
			return { ...l, items: l.items.map(it => {
				if (!idSet.has(it.id)) return it;
				if (it.type === 'rect' || it.type === 'ellipse') return { ...it, filled: true, fillColor: sc };
				if (it.type !== 'group') return { ...it, color: sc };
				return it;
			})};
		});
		this.pushRecentFillColor(sc);
	}

	private pushRecentFillColor(color: string): void {
		this.recentFillColors = [color, ...this.recentFillColors.filter((c) => c !== color)].slice(0, 8);
	}

	clearFillPreview(): boolean {
		const had = this.bucketPreviewItemIds.length > 0;
		if (!had) return false;
		this.bucketPreviewItemIds = [];
		this.bucketPreviewColor = null;
		return true;
	}

	private previewFillAtCurrentSelection(): void {
		if (!this.bucketPreviewItemIds.length) return;
		this.bucketPreviewColor = this.strokeColor;
	}

	previewFillAt(point: PointN): void {
		if (!this.isEnabled || this.activeTool !== 'fill-bucket' || !this.fillPreviewEnabled) return;
		if (this.fillMode === 'gradient') return;
		const ids = this.fillMode === 'smart'
			? this.resolveSmartFillTargetIds(point)
			: this.resolveBucketTargetIds(point);
		this.bucketPreviewItemIds = ids;
		this.bucketPreviewColor = ids.length > 0 ? this.strokeColor : null;
	}

	cancelTransientPreviews(): boolean {
		let changed = false;
		if (this.clearFillPreview()) changed = true;
		if (this.draftItem?.type === 'gradient') {
			this.cancelDraw();
			changed = true;
		}
		if (this.cancelShapeContinuationMode()) changed = true;
		return changed;
	}

	// 🔍 SEARCH: "drawing selection hit test" - top-most selectable item detection for select/move/edit
	// Intent: Match pro drawing app behavior by selecting the visually top item under cursor.
	// Phase 2: searches ALL visible unlocked layers in reverse z-order (top layer first).
	private hitTopItemId(point: PointN, radius = this.defaultHitRadiusNorm()): string | null {
		const { imageWidth, imageHeight } = this.getHitTestImageSize();
		const visLayers = [...this.layers]
			.filter(l => l.visible && !l.locked)
			.sort((a, b) => b.order - a.order);
		// 🔍 SEARCH: "hit priority polyline face" - edge lines beat face polygon for line/rect/arrow tool; wide-radius fallback when inside face fill
		// CRITICAL: 1) Line-like tools: non-face hit wins; if only face hit, retry connected edges at 3× radius (min 0.018) before returning face. 2) Never change select-tool hit order.
		const isLineLikeTool = this.activeTool === 'line' || this.activeTool === 'rect' ||
			this.activeTool === 'arrow' || this.activeTool === 'dashed-line' ||
			this.activeTool === 'double-arrow';
		if (isLineLikeTool) {
			let faceHitId: string | null = null;
			for (const layer of visLayers) {
				for (let i = layer.items.length - 1; i >= 0; i--) {
					const item = layer.items[i];
					if (!isPointOnItem(item, point, radius, imageWidth, imageHeight)) continue;
					if (this.isPolylineFacePolygon(item)) {
						if (!faceHitId) faceHitId = item.id;
					} else {
						return item.id;
					}
				}
			}
			if (faceHitId) {
				const wideR = Math.max(radius * 3, 0.018);
				const facePad = this.geometrySelectionToleranceNorm();
				const faceItem = this.getItemById(faceHitId);
				for (const layer of visLayers) {
					for (let i = layer.items.length - 1; i >= 0; i--) {
						const item = layer.items[i];
						if (!this.isGeometryEdgeItem(item)) continue;
						if (faceItem && !this.areGeometryItemsConnected(faceItem, item, facePad)) continue;
						if (isPointOnItem(item, point, wideR, imageWidth, imageHeight)) return item.id;
					}
				}
			}
			return faceHitId;
		}
		for (const layer of visLayers) {
			for (let i = layer.items.length - 1; i >= 0; i--) {
				if (isPointOnItem(layer.items[i], point, radius, imageWidth, imageHeight)) return layer.items[i].id;
			}
		}
		return null;
	}

	/** Find item by id across ALL layers (including hidden/locked). */
	getItemById(id: string | null): DrawingItem | null {
		if (!id) return null;
		for (const layer of this.layers) {
			const item = layer.items.find((it) => it.id === id);
			if (item) return item;
		}
		return null;
	}

	/** Find layer that owns the item id. */
	getLayerForItem(itemId: string | null): DocumentLayer | null {
		if (!itemId) return null;
		for (const layer of this.layers) {
			if (layer.items.some((it) => it.id === itemId)) return layer;
		}
		return null;
	}

	/** Hit-test items under point, ordered top-most first (top layer, then top item). */
	getItemsUnderPoint(point: PointN, radius = this.defaultHitRadiusNorm(), includeLocked = true): ItemLayerHit[] {
		const { imageWidth, imageHeight } = this.getHitTestImageSize();
		const hits: ItemLayerHit[] = [];
		const visLayers = [...this.layers]
			.filter((l) => l.visible && (includeLocked || !l.locked))
			.sort((a, b) => b.order - a.order);
		for (const layer of visLayers) {
			for (let i = layer.items.length - 1; i >= 0; i--) {
				const item = layer.items[i];
				if (isPointOnItem(item, point, radius, imageWidth, imageHeight)) {
					hits.push({
						itemId: item.id,
						item,
						layerId: layer.id,
						layerName: layer.name,
						layerLocked: !!layer.locked
					});
				}
			}
		}
		return hits;
	}

	shouldGuidePointerYieldToDrawing(point: PointN): boolean {
		if (!this.isEnabled) return false;
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.geometrySelectionToleranceNorm() * 0.9);
		return this.getItemsUnderPoint(point, hitRadius, false).some((hit) => this.isGeometryEdgeItem(hit.item));
	}

	/** Top-most locked hit under cursor, if any. */
	getTopLockedHit(point: PointN, radius = this.defaultHitRadiusNorm()): ItemLayerHit | null {
		const hit = this.getItemsUnderPoint(point, radius, true).find((h) => h.layerLocked);
		return hit ?? null;
	}

	/** Select an item by id and make its layer active. Returns false when missing/locked. */
	selectItemById(itemId: string): boolean {
		const item = this.getItemById(itemId);
		const layer = this.getLayerForItem(itemId);
		if (!item || !layer || layer.locked) return false;
		if (this.temporaryCrossToolEdit?.itemId !== itemId) this.exitTemporaryCrossToolEditMode();
		this.activeLayerId = layer.id;
		this.selectedItemIds = [itemId];
		if (this.endpointEdit?.itemId !== itemId) this.endpointEdit = null;
		if (this.shapeGeometryEditItemId && this.shapeGeometryEditItemId !== itemId) this.shapeGeometryEditItemId = null;
		if (this.shapeContinuation?.itemId !== itemId) this.shapeContinuation = null;
		this.syncColorsFromItem(itemId);
		return true;
	}

	armOffsetFromItem(itemId: string): boolean {
		const item = this.getItemById(itemId);
		const layer = this.getLayerForItem(itemId);
		if (!this.isOffsetSourceItem(item) || !layer || layer.locked) return false;
		if (!this.selectItemById(itemId)) return false;
		this.offsetArmedItemId = itemId;
		this.setTool('offset');
		return true;
	}

	/** Primary selected item (first in multi-selection, for handle editing). */
	get selectedItem(): DrawingItem | null {
		if (this.selectedItemIds.length !== 1) return null;
		return this.getItemById(this.selectedItemIds[0]);
	}

	/** Single selected rectangle item (null when selection is not exactly one rect). */
	get selectedRectItem(): RectItem | null {
		const item = this.selectedItem;
		return item?.type === 'rect' ? item : null;
	}

	/** Single selected ellipse item (null when selection is not exactly one ellipse). */
	get selectedEllipseItem(): EllipseItem | null {
		const item = this.selectedItem;
		return item?.type === 'ellipse' ? item : null;
	}

	/** Single selected line item (null when selection is not exactly one line). */
	get selectedLineItem(): LineItem | null {
		const item = this.selectedItem;
		return item?.type === 'line' ? item : null;
	}

	get isLineToolEditModeActive(): boolean {
		return this.isEnabled
			&& this.activeTool === 'line'
			&& !this.isDrawing
			&& !this.hasActiveLineChain()
			&& !!this.selectedLineItem;
	}

	private get selectedLineLengthItem(): LineItem | ArrowItem | WallItem | null {
		const item = this.selectedItem;
		if (item?.type === 'line' || item?.type === 'arrow' || item?.type === 'wall') return item;
		return null;
	}

	private isLineLikeEndpointItem(item: DrawingItem | null): item is LineItem | ArrowItem | WallItem {
		return !!item && (item.type === 'line' || item.type === 'arrow' || item.type === 'wall');
	}

	private isDimensionMeasureToolActive(): boolean {
		return this.activeTool === 'tape-measure' && this.activeMeasureSubtool === 'dimension';
	}

	private getDimensionSnapRadiusNorm(): number {
		const pxRadius = Math.max(14, this.getLineEndpointTolerancePx() * 2.5);
		return Math.max(this.geometrySelectionToleranceNorm(), this.screenPxToNormDistance(pxRadius));
	}

	private getDimensionSnapDedupeToleranceNorm(): number {
		return Math.max(this.screenPxToNormDistance(2), 0.0005);
	}

	private pushDimensionSnapCandidate(out: DimensionSnapCandidate[], point: PointN, kind: DimensionSnapKind): void {
		const snappedPoint = { x: clamp01(point.x), y: clamp01(point.y) };
		const dedupeTol = this.getDimensionSnapDedupeToleranceNorm();
		if (out.some((candidate) => Math.hypot(candidate.point.x - snappedPoint.x, candidate.point.y - snappedPoint.y) <= dedupeTol)) return;
		out.push({ point: snappedPoint, kind });
	}

	private getDimensionSnapPointsForItem(item: DrawingItem): DimensionSnapCandidate[] {
		const out: DimensionSnapCandidate[] = [];
		if (item.type === 'line' || item.type === 'arrow' || item.type === 'wall' || item.type === 'ruler' || item.type === 'measure') {
			this.pushDimensionSnapCandidate(out, { x: item.x1, y: item.y1 }, 'endpoint');
			this.pushDimensionSnapCandidate(out, { x: item.x2, y: item.y2 }, 'endpoint');
			this.pushDimensionSnapCandidate(out, { x: (item.x1 + item.x2) * 0.5, y: (item.y1 + item.y2) * 0.5 }, 'midpoint');
			return out;
		}
		if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
			const corners = item.type === 'rect'
				? this.getRectEdgeVertices(item)
				: [
					{ x: item.x, y: item.y },
					{ x: item.x + item.w, y: item.y },
					{ x: item.x + item.w, y: item.y + item.h },
					{ x: item.x, y: item.y + item.h }
				];
			for (const corner of corners) this.pushDimensionSnapCandidate(out, corner, 'corner');
			for (let index = 0; index < corners.length; index++) {
				const start = corners[index];
				const end = corners[(index + 1) % corners.length];
				this.pushDimensionSnapCandidate(out, { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 }, 'midpoint');
			}
			if ('x' in item && 'w' in item) this.pushDimensionSnapCandidate(out, { x: item.x + item.w * 0.5, y: item.y + item.h * 0.5 }, 'center');
			return out;
		}
		if (item.type === 'polygon') {
			const vertices = this.getPolygonEdgeVertices(item);
			for (const vertex of vertices) this.pushDimensionSnapCandidate(out, vertex, 'corner');
			for (let index = 0; index < vertices.length; index++) {
				const start = vertices[index];
				const end = vertices[(index + 1) % vertices.length];
				this.pushDimensionSnapCandidate(out, { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 }, 'midpoint');
			}
			this.pushDimensionSnapCandidate(out, { x: item.cx, y: item.cy }, 'center');
			return out;
		}
		if (item.type === 'ellipse') {
			this.pushDimensionSnapCandidate(out, { x: item.cx, y: item.cy }, 'center');
			this.pushDimensionSnapCandidate(out, { x: item.cx - item.rx, y: item.cy }, 'midpoint');
			this.pushDimensionSnapCandidate(out, { x: item.cx + item.rx, y: item.cy }, 'midpoint');
			this.pushDimensionSnapCandidate(out, { x: item.cx, y: item.cy - item.ry }, 'midpoint');
			this.pushDimensionSnapCandidate(out, { x: item.cx, y: item.cy + item.ry }, 'midpoint');
			return out;
		}
		if (item.type === 'arc' || item.type === 'pie') {
			this.pushDimensionSnapCandidate(out, { x: item.cx, y: item.cy }, 'center');
			return out;
		}
		if (item.type === 'text') {
			this.pushDimensionSnapCandidate(out, { x: item.x, y: item.y }, 'node');
			return out;
		}
		if (item.type === 'bezier') {
			this.pushDimensionSnapCandidate(out, { x: item.x1, y: item.y1 }, 'endpoint');
			this.pushDimensionSnapCandidate(out, { x: item.x2, y: item.y2 }, 'endpoint');
			this.pushDimensionSnapCandidate(out, { x: item.cp1x, y: item.cp1y }, 'node');
			this.pushDimensionSnapCandidate(out, { x: item.cp2x, y: item.cp2y }, 'node');
			return out;
		}
		if (item.type === 'clone') {
			this.pushDimensionSnapCandidate(out, { x: item.srcX, y: item.srcY }, 'node');
			this.pushDimensionSnapCandidate(out, { x: item.dstX, y: item.dstY }, 'node');
			return out;
		}
		if ((item.type === 'stroke' || item.type === 'pen' || item.type === 'mask' || item.type === 'smudge-stroke') && Array.isArray(item.points)) {
			const step = item.points.length > 24 ? Math.ceil(item.points.length / 24) : 1;
			for (let index = 0; index < item.points.length; index += step) {
				this.pushDimensionSnapCandidate(out, item.points[index], 'node');
			}
			const lastPoint = item.points[item.points.length - 1];
			if (lastPoint) this.pushDimensionSnapCandidate(out, lastPoint, 'node');
		}
		return out;
	}

	private getDimensionIntersectionCandidates(): DimensionSnapCandidate[] {
		const out: DimensionSnapCandidate[] = [];
		const segments = this.allItems.flatMap((item) => this.getDimensionSourceSegmentsForItem(item));
		for (let index = 0; index < segments.length; index++) {
			for (let otherIndex = index + 1; otherIndex < segments.length; otherIndex++) {
				const current = segments[index];
				const other = segments[otherIndex];
				if (current.itemId === other.itemId && current.edgeKey === other.edgeKey) continue;
				const intersection = this.segmentIntersectionPoint(current.start, current.end, other.start, other.end);
				if (!intersection) continue;
				this.pushDimensionSnapCandidate(out, intersection, 'intersection');
			}
		}
		return out;
	}

	private resolveDimensionAnchorAtPoint(
		point: PointN,
		options: {
			excludeDraftStart?: boolean;
		} = {}
	): (DimensionSnapCandidate & { dist: number }) | null {
		const hitRadius = this.getDimensionSnapRadiusNorm();
		const excludeDraftStart = options.excludeDraftStart === true && this.draftItem?.type === 'measure'
			? { x: this.draftItem.x1, y: this.draftItem.y1 }
			: null;
		const distinctTol = Math.max(this.screenPxToNormDistance(3), 0.0008);
		let best: (DimensionSnapCandidate & { dist: number }) | null = null;
		const consider = (candidate: DimensionSnapCandidate): void => {
			if (excludeDraftStart && Math.hypot(candidate.point.x - excludeDraftStart.x, candidate.point.y - excludeDraftStart.y) <= distinctTol) return;
			const dist = Math.hypot(point.x - candidate.point.x, point.y - candidate.point.y);
			if (dist > hitRadius) return;
			if (!best || dist < best.dist) best = { ...candidate, dist };
		};
		for (const item of this.allItems) {
			for (const candidate of this.getDimensionSnapPointsForItem(item)) consider(candidate);
		}
		for (const candidate of this.getDimensionIntersectionCandidates()) consider(candidate);
		return best;
	}

	getDimensionSnapPreview(point: PointN): { point: PointN; kind: DimensionSnapKind } | null {
		const candidate = this.resolveDimensionAnchorAtPoint(point, {
			excludeDraftStart: this.dimensionPlacementStage === 'pick-end'
		});
		return candidate ? { point: candidate.point, kind: candidate.kind } : null;
	}

	// 🔍 SEARCH: "dimension zoom independence" | "dimension semantic min size" - Dimension commit thresholds must use image/document pixels, not the current zoomed display size.
	// CRITICAL for next agent:
	// 1) `dimensionOffset` and anchor geometry are stored in document space, so pass/fail validation must compare against image short side.
	// 2) Using `screenPxToNormDistance()` here makes the same stored dimension pass at one zoom level and fail at another.
	// 3) do-not-break rule: pointer hit/snap tolerances stay display-px based elsewhere; only commit validity is semantic here.
	private dimensionMinNormFromImagePx(imagePx: number): number {
		const { imageShortSide } = this.getHitTestImageSize();
		const safeImagePx = Math.max(0, Number.isFinite(imagePx) ? imagePx : 0);
		return Math.max(0.0005, safeImagePx / Math.max(1, imageShortSide));
	}

	private hasValidDimensionAnchorSpan(item: MeasureItem): boolean {
		return Math.hypot(item.x2 - item.x1, item.y2 - item.y1) >= this.dimensionMinNormFromImagePx(4);
	}

	private hasValidDimensionOffset(item: MeasureItem): boolean {
		return Math.abs(item.dimensionOffset ?? 0) >= this.dimensionMinNormFromImagePx(4);
	}

	private resolveDimensionSourceForAnchorPair(start: PointN, end: PointN): MeasureSourceSegment | null {
		const tolerance = Math.max(this.getLineEndpointToleranceNorm(), this.screenPxToNormDistance(4));
		for (const item of this.allItems) {
			for (const segment of this.getDimensionSourceSegmentsForItem(item)) {
				if (this.segmentEndpointsMatch(segment.start, segment.end, start, end, tolerance)) return segment;
			}
		}
		return null;
	}

	private getRectEdgeVertices(rect: RectItem): PointN[] {
		const corners: PointN[] = [
			{ x: rect.x, y: rect.y },
			{ x: rect.x + rect.w, y: rect.y },
			{ x: rect.x + rect.w, y: rect.y + rect.h },
			{ x: rect.x, y: rect.y + rect.h }
		];
		if (!rect.rotation) return corners;
		const angle = (rect.rotation * Math.PI) / 180;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const cx = rect.x + rect.w / 2;
		const cy = rect.y + rect.h / 2;
		return corners.map((corner) => {
			const dx = corner.x - cx;
			const dy = corner.y - cy;
			return {
				x: clamp01(cx + dx * cos - dy * sin),
				y: clamp01(cy + dx * sin + dy * cos)
			};
		});
	}

	private getPolygonEdgeVertices(item: PolygonItem): PointN[] {
		if (Array.isArray(item.points) && item.points.length >= 3) {
			return item.points.map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) }));
		}
		const sides = Math.max(3, Math.round(Number.isFinite(item.sides) ? item.sides : 3));
		const aspect = this.imageNatW > 0 && this.imageNatH > 0 ? this.imageNatW / this.imageNatH : 1;
		const rx = item.r / Math.max(1e-6, aspect);
		const ry = item.r;
		const startAngle = ((item.rotation ?? 0) * Math.PI) / 180 - Math.PI / 2;
		const points: PointN[] = [];
		for (let i = 0; i < sides; i++) {
			const angle = startAngle + (Math.PI * 2 * i) / sides;
			points.push({
				x: clamp01(item.cx + Math.cos(angle) * rx),
				y: clamp01(item.cy + Math.sin(angle) * ry)
			});
		}
		return points;
	}

	private getDimensionSourceSegmentsForItem(item: DrawingItem): MeasureSourceSegment[] {
		if (item.type === 'line' || item.type === 'arrow' || item.type === 'wall') {
			return [{
				itemId: item.id,
				edgeKey: 'segment',
				start: { x: item.x1, y: item.y1 },
				end: { x: item.x2, y: item.y2 }
			}];
		}
		if (item.type === 'rect') {
			const vertices = this.getRectEdgeVertices(item);
			return [
				{ itemId: item.id, edgeKey: 'top', start: vertices[0], end: vertices[1] },
				{ itemId: item.id, edgeKey: 'right', start: vertices[1], end: vertices[2] },
				{ itemId: item.id, edgeKey: 'bottom', start: vertices[2], end: vertices[3] },
				{ itemId: item.id, edgeKey: 'left', start: vertices[3], end: vertices[0] }
			];
		}
		if (item.type === 'polygon') {
			const vertices = this.getPolygonEdgeVertices(item);
			if (vertices.length < 3) return [];
			return vertices.map((start, index) => ({
				itemId: item.id,
				edgeKey: `edge-${index}`,
				start,
				end: vertices[(index + 1) % vertices.length]
			}));
		}
		return [];
	}

	// 🔍 SEARCH: "dimension source edge hit" | "snap dimension to full side" - resolves the measurable side under the pointer so Dimension can start from any point on an edge while snapping to that edge's true endpoints.
	// CRITICAL for next agent:
	// 1) The nearest measurable side wins; the raw click point never becomes the stored anchor pair for a locked edge dimension.
	// 2) Straight line-like edges and rect/polygon sides participate; non-side geometry still falls back to the legacy free-start flow.
	// 3) do-not-break rule: if no measurable side is near the pointer, do not block the existing Measure/Dimension draft behavior.
	private resolveDimensionSourceAtPoint(point: PointN): (MeasureSourceSegment & { dist: number }) | null {
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.geometrySelectionToleranceNorm());
		let best: (MeasureSourceSegment & { dist: number }) | null = null;
		for (const item of this.allItems) {
			for (const segment of this.getDimensionSourceSegmentsForItem(item)) {
				const dist = this.pointToSegmentDistance(point, segment.start, segment.end);
				if (dist > hitRadius) continue;
				if (!best || dist < best.dist) best = { ...segment, dist };
			}
		}
		return best;
	}

	private segmentEndpointsMatch(aStart: PointN, aEnd: PointN, bStart: PointN, bEnd: PointN, tolerance: number): boolean {
		const direct = Math.hypot(aStart.x - bStart.x, aStart.y - bStart.y) <= tolerance && Math.hypot(aEnd.x - bEnd.x, aEnd.y - bEnd.y) <= tolerance;
		if (direct) return true;
		return Math.hypot(aStart.x - bEnd.x, aStart.y - bEnd.y) <= tolerance && Math.hypot(aEnd.x - bStart.x, aEnd.y - bStart.y) <= tolerance;
	}

	private findExistingDimensionForSource(source: MeasureSourceSegment): MeasureItem | null {
		const tolerance = Math.max(this.getLineEndpointToleranceNorm(), this.geometrySelectionToleranceNorm() * 0.45);
		for (const item of this.allItems) {
			if (item.type !== 'measure' || !isDimensionMeasureItem(item)) continue;
			if (item.dimensionSourceItemId === source.itemId && item.dimensionSourceEdgeKey === source.edgeKey) return item;
			if (this.segmentEndpointsMatch(source.start, source.end, { x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }, tolerance)) return item;
		}
		return null;
	}

	// 🔍 SEARCH: "dimension line body hit only" | "dimension anchor click should not select"
	// CRITICAL for next agent:
	// 1) Existing Dimension reuse/selection is allowed only from the visible offset line body, never from extension legs or source anchors.
	// 2) Anchor/source clicks must fall through so the staged Dimension workflow can start a new snapped setup instead of hijacking selection.
	// 3) do-not-break rule: preserve top-most hit ordering by filtering getItemsUnderPoint() results rather than re-scanning items out of order.
	private resolveDimensionItemAtPoint(point: PointN): MeasureItem | null {
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.geometrySelectionToleranceNorm());
		const { imageWidth, imageHeight } = this.getHitTestImageSize();
		const hits = this.getItemsUnderPoint(point, hitRadius, false);
		for (const candidate of hits) {
			if (candidate.item.type !== 'measure' || !isDimensionMeasureItem(candidate.item)) continue;
			const layout = buildMeasureLayoutPx(candidate.item, imageWidth, imageHeight, Math.max(1, candidate.item.width));
			const lineStart = {
				x: clamp01(layout.dimensionStartPx.x / Math.max(1, imageWidth)),
				y: clamp01(layout.dimensionStartPx.y / Math.max(1, imageHeight))
			};
			const lineEnd = {
				x: clamp01(layout.dimensionEndPx.x / Math.max(1, imageWidth)),
				y: clamp01(layout.dimensionEndPx.y / Math.max(1, imageHeight))
			};
			if (this.pointToSegmentDistance(point, lineStart, lineEnd) <= hitRadius) return candidate.item;
		}
		return null;
	}

	// 🔍 SEARCH: "dimension reuse existing" | "dimension line drag body" - prevents duplicate dimensions per side and routes line-body drags into offset editing instead of moving anchors.
	// CRITICAL for next agent:
	// 1) A measured side can only own one persisted Dimension item at a time.
	// 2) Reusing an existing dimension starts an offset interaction immediately so dragging the line body shifts only dimensionOffset.
	// 3) do-not-break rule: if the pointer never changes the offset, endSelectionInteraction must still collapse the no-op history entry.
	private beginDimensionOffsetInteraction(itemId: string, point: PointN): boolean {
		const item = this.getItemById(itemId);
		const layer = this.getLayerForItem(itemId);
		if (!item || item.type !== 'measure' || !isDimensionMeasureItem(item) || !layer || layer.locked) return false;
		this.selectItemById(itemId);
		if (!this.canMutateOnScreenEditPlane) return true;
		this.history.push(this.layers);
		this.selectionInteraction = { mode: 'move', itemIds: [itemId], startPoint: point, moved: false, isDuplicate: false };
		return true;
	}

	// 🔍 SEARCH: "dimension edge interior click" | "dimension source vs endpoint priority"
	// CRITICAL for next agent:
	// 1) Clicking the interior of a measurable side should start a locked full-side Dimension, not a point-to-point anchor draft.
	// 2) True endpoints/corners still belong to the anchor workflow so users can start staged snap-to-snap dimensions there.
	// 3) do-not-break rule: keep the tolerance screen-based so endpoint-vs-side priority stays stable across zoom levels.
	private isDimensionSourceInteriorClick(source: MeasureSourceSegment, point: PointN): boolean {
		const endpointTolerance = Math.max(this.getLineEndpointToleranceNorm(), this.screenPxToNormDistance(10));
		return Math.hypot(point.x - source.start.x, point.y - source.start.y) > endpointTolerance
			&& Math.hypot(point.x - source.end.x, point.y - source.end.y) > endpointTolerance;
	}

	// 🔍 SEARCH: "dimension full side staged start" | "dimension source offset stage"
	// CRITICAL for next agent:
	// 1) Locked side-start dimensions skip the pick-end stage because the measured endpoints are already known from the source edge.
	// 2) The next click is therefore offset placement/commit, not another anchor capture.
	// 3) do-not-break rule: if the side already owns a persisted Dimension, reuse that item via offset interaction instead of creating duplicates.
	private beginDimensionDraftFromSource(source: MeasureSourceSegment, point: PointN): boolean {
		const existing = this.findExistingDimensionForSource(source);
		if (existing) return this.beginDimensionOffsetInteraction(existing.id, point);
		this.selectedItemIds = [];
		this.resetChain();
		this.chainSegmentCenterStart = null;
		this.draftItem = startMeasureDraft(point, this.styleState, 'dimension', {
			sourceSegment: source,
			measureFrom: this.dimensionMeasureFrom
		});
		this.dimensionStartHintVisible = false;
		this.dimensionPlacementStage = 'place-offset';
		this.dimensionPlacementCommitRequested = false;
		this.isDrawing = true;
		return true;
	}

	private isAutoDimensionManagedItem(item: DrawingItem | null | undefined): item is AutoDimensionManagedItem {
		return !!item
			&& (item.type === 'measure' || item.type === 'text')
			&& typeof item.autoDimensionSetId === 'string'
			&& item.autoDimensionSetId.length > 0
			&& typeof item.autoDimensionTargetItemId === 'string'
			&& item.autoDimensionTargetItemId.length > 0;
	}

	private getAutoDimensionManagedItemsForTarget(targetItemId: string): Array<MeasureItem | TextItem> {
		return this.allItems.filter((item): item is MeasureItem | TextItem => (
			this.isAutoDimensionManagedItem(item) && item.autoDimensionTargetItemId === targetItemId
		));
	}

	private getAutoDimensionSetMembers(targetItemId: string): AutoDimensionSetMembers {
		const members = this.getAutoDimensionManagedItemsForTarget(targetItemId);
		const byRole = new Map<AutoDimensionMemberRole, MeasureItem | TextItem>();
		for (const item of members) {
			if (!item.autoDimensionRole || byRole.has(item.autoDimensionRole)) continue;
			byRole.set(item.autoDimensionRole, item);
		}
		return {
			top: byRole.get('top')?.type === 'measure' ? byRole.get('top') as MeasureItem : null,
			bottom: byRole.get('bottom')?.type === 'measure' ? byRole.get('bottom') as MeasureItem : null,
			left: byRole.get('left')?.type === 'measure' ? byRole.get('left') as MeasureItem : null,
			right: byRole.get('right')?.type === 'measure' ? byRole.get('right') as MeasureItem : null,
			label: byRole.get('label')?.type === 'text' ? byRole.get('label') as TextItem : null
		};
	}

	private getAutoDimensionSetSelectionIdsForItem(itemId: string | null): string[] {
		const item = this.getItemById(itemId);
		if (!this.isAutoDimensionManagedItem(item)) return [];
		const setId = item.autoDimensionSetId;
		return this.allItems
			.filter((candidate) => this.isAutoDimensionManagedItem(candidate) && candidate.autoDimensionSetId === setId)
			.map((candidate) => candidate.id);
	}

	private resolveAutoDimensionFaceTargetFromEdge(item: DrawingItem | null): PolygonItem | null {
		if (!item) return null;
		const pad = this.geometrySelectionToleranceNorm();
		return this.allItems.find((candidate): candidate is PolygonItem => (
			this.isPolylineFacePolygon(candidate) && this.areGeometryItemsConnected(candidate, item, pad)
		)) ?? null;
	}

	private buildAutoDimensionResolvedTarget(item: RectItem | PolygonItem): AutoDimensionResolvedTarget | null {
		const { w, h } = this.getReferenceSizeForPixelMath();
		const innerBounds = getItemBounds(item, w, h);
		let outerBounds = getItemSnapBounds(item, w, h);
		if (this.isPolylineFacePolygon(item)) {
			const linkedItems = this.expandPolylineFaceGroup(item.id)
				.map((id) => this.getItemById(id))
				.filter((candidate): candidate is DrawingItem => candidate !== null);
			if (linkedItems.length > 0) outerBounds = getMultiItemSnapBounds(linkedItems, w, h);
		}
		const innerWidth = Math.abs(innerBounds.maxX - innerBounds.minX);
		const innerHeight = Math.abs(innerBounds.maxY - innerBounds.minY);
		if (innerWidth < 0.0005 || innerHeight < 0.0005) return null;
		return {
			itemId: item.id,
			item,
			innerBounds,
			outerBounds
		};
	}

	private resolveAutoDimensionTargetFromItem(item: DrawingItem | null): AutoDimensionResolvedTarget | null {
		if (!item) return null;
		if (this.isAutoDimensionManagedItem(item)) {
			return this.resolveAutoDimensionTargetFromItem(this.getItemById(item.autoDimensionTargetItemId));
		}
		if (item.type === 'rect' || item.type === 'polygon') return this.buildAutoDimensionResolvedTarget(item);
		const face = this.resolveAutoDimensionFaceTargetFromEdge(item);
		return face ? this.buildAutoDimensionResolvedTarget(face) : null;
	}

	// 🔍 SEARCH: "auto dimension hover target" | "eligible room closed shape" - resolves the semantic room/closed-shape target under the pointer for the Auto Dimensions tool.
	// CRITICAL for next agent:
	// 1) Rectangles and polygons are eligible directly.
	// 2) Clicking a wall/edge that belongs to a bound room face resolves back to that face target.
	// 3) do-not-break rule: generated auto-dimension members themselves are skipped so the tool never nests sets on top of sets.
	getAutoDimensionTargetAtPoint(point: PointN): AutoDimensionResolvedTarget | null {
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.geometrySelectionToleranceNorm());
		const hits = this.getItemsUnderPoint(point, hitRadius, false);
		const seen = new Set<string>();
		for (const hit of hits) {
			if (this.isAutoDimensionManagedItem(hit.item)) continue;
			const resolved = this.resolveAutoDimensionTargetFromItem(hit.item);
			if (!resolved || seen.has(resolved.itemId)) continue;
			seen.add(resolved.itemId);
			return resolved;
		}
		const topId = this.hitTopItemId(point, hitRadius);
		const topItem = this.getItemById(topId);
		if (this.isAutoDimensionManagedItem(topItem)) return null;
		return this.resolveAutoDimensionTargetFromItem(topItem);
	}

	// 🔍 SEARCH: "auto dimension pointer intent" | "unsupported closed shape hint"
	// CRITICAL for next agent:
	// 1) Auto Dimension UX distinguishes eligible targets, unsupported-object clicks, and empty-canvas clicks.
	// 2) `unsupported` means the pointer is over visible drawing content, but none of it resolves to an eligible room/closed-shape target.
	// 3) do-not-break rule: the actual target-resolution path stays delegated to getAutoDimensionTargetAtPoint().
	getAutoDimensionPointerIntentAtPoint(point: PointN): 'eligible' | 'unsupported' | 'empty' {
		if (this.getAutoDimensionTargetAtPoint(point)) return 'eligible';
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.geometrySelectionToleranceNorm());
		const hits = this.getItemsUnderPoint(point, hitRadius, false);
		return hits.length > 0 ? 'unsupported' : 'empty';
	}

	private autoDimensionPxToUnit(px: number): number {
		const safePx = Math.max(0, Number.isFinite(px) ? px : 0);
		if (this.rulerUnit === 'px') return safePx;
		if (this.rulerMode === 'scale') return safePx * (Number.isFinite(this.rulerScaleFactor) && this.rulerScaleFactor > 0 ? this.rulerScaleFactor : 1);
		const PPI = 96;
		switch (this.rulerUnit) {
			case 'in': return safePx / PPI;
			case 'cm': return (safePx / PPI) * 2.54;
			case 'mm': return (safePx / PPI) * 25.4;
			case 'pt': return safePx * 0.75;
			case 'ft': return safePx / PPI / 12;
			case 'yard': return safePx / PPI / 36;
			case 'm': return (safePx / PPI) * 0.0254;
			default: return safePx;
		}
	}

	private formatAutoDimensionUnitValue(value: number): string {
		const unit = this.rulerUnit;
		if (unit === 'px') return `${Math.round(value)} px`;
		if (unit === 'ft') {
			const totalInches = Math.max(0, Math.round(value * 12));
			const feet = Math.floor(totalInches / 12);
			const inches = totalInches % 12;
			return `${feet}' ${inches}"`;
		}
		if (value === 0) return `0 ${unit}`;
		const formatted = Math.abs(value) < 1
			? value.toFixed(2)
			: Math.abs(value) < 10
				? value.toFixed(1)
				: value.toFixed(Math.abs(value) < 100 ? 1 : 0);
		return `${formatted.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} ${unit}`;
	}

	private formatAutoDimensionLength(px: number): string {
		return this.formatAutoDimensionUnitValue(this.autoDimensionPxToUnit(px));
	}

	private buildAutoDimensionRoomLabel(innerBounds: ItemBounds): string {
		const { w, h } = this.getReferenceSizeForPixelMath();
		const widthPx = Math.max(0, (innerBounds.maxX - innerBounds.minX) * w);
		const heightPx = Math.max(0, (innerBounds.maxY - innerBounds.minY) * h);
		return `${this.formatAutoDimensionLength(widthPx)} × ${this.formatAutoDimensionLength(heightPx)}`;
	}

	private getAutoDimensionDefaultOffsetNorm(): number {
		const { imageShortSide } = this.getHitTestImageSize();
		return 28 / Math.max(1, imageShortSide);
	}

	private buildAutoDimensionMeasureItem(
		role: Exclude<AutoDimensionMemberRole, 'label'>,
		target: AutoDimensionResolvedTarget,
		setId: string,
		members: AutoDimensionSetMembers
	): MeasureItem {
		const base = members[role];
		const defaultOffset = this.getAutoDimensionDefaultOffsetNorm();
		const color = base?.color ?? this.strokeColor;
		const opacity = base?.opacity ?? this.opacity;
		const width = Math.max(1, Math.round(base?.width ?? 1));
		const geometry = role === 'top'
			? { x1: target.outerBounds.minX, y1: target.outerBounds.minY, x2: target.outerBounds.maxX, y2: target.outerBounds.minY, dimensionOffset: base?.dimensionOffset ?? -defaultOffset }
			: role === 'bottom'
				? { x1: target.outerBounds.minX, y1: target.outerBounds.maxY, x2: target.outerBounds.maxX, y2: target.outerBounds.maxY, dimensionOffset: base?.dimensionOffset ?? defaultOffset }
				: role === 'left'
					? { x1: target.outerBounds.minX, y1: target.outerBounds.minY, x2: target.outerBounds.minX, y2: target.outerBounds.maxY, dimensionOffset: base?.dimensionOffset ?? defaultOffset }
					: { x1: target.outerBounds.maxX, y1: target.outerBounds.minY, x2: target.outerBounds.maxX, y2: target.outerBounds.maxY, dimensionOffset: base?.dimensionOffset ?? -defaultOffset };
		return {
			id: base?.id ?? createId(`auto-dim-${role}`),
			type: 'measure',
			color,
			width,
			opacity,
			createdAt: base?.createdAt ?? Date.now(),
			measureKind: 'dimension',
			measureFrom: 'outer-face',
			dimensionSourceItemId: target.itemId,
			dimensionSourceEdgeKey: `auto-${role}`,
			autoDimensionSetId: setId,
			autoDimensionRole: role,
			autoDimensionTargetItemId: target.itemId,
			...geometry
		};
	}

	private buildAutoDimensionLabelItem(target: AutoDimensionResolvedTarget, setId: string, members: AutoDimensionSetMembers): TextItem {
		const base = members.label;
		const text = this.buildAutoDimensionRoomLabel(target.innerBounds);
		const fontSize = Math.max(10, Math.round(base?.fontSize ?? Math.min(18, Math.max(11, this.fontSize))));
		const approxWidth = Math.max(0.012, text.length * fontSize * 0.00055);
		const approxHeight = Math.max(0.012, fontSize * 0.0012);
		const cx = (target.innerBounds.minX + target.innerBounds.maxX) * 0.5;
		const cy = (target.innerBounds.minY + target.innerBounds.maxY) * 0.5;
		return {
			id: base?.id ?? createId('auto-dim-label'),
			type: 'text',
			color: base?.color ?? this.strokeColor,
			width: 1,
			opacity: base?.opacity ?? this.opacity,
			createdAt: base?.createdAt ?? Date.now(),
			x: clamp01(cx - approxWidth * 0.5),
			y: clamp01(cy - approxHeight * 0.5),
			text,
			fontSize,
			autoDimensionSetId: setId,
			autoDimensionRole: 'label',
			autoDimensionTargetItemId: target.itemId
		};
	}

	private buildAutoDimensionSetItems(targetItemId: string, members: AutoDimensionSetMembers): DrawingItem[] | null {
		const target = this.resolveAutoDimensionTargetFromItem(this.getItemById(targetItemId));
		if (!target) return null;
		const setId = members.top?.autoDimensionSetId
			?? members.bottom?.autoDimensionSetId
			?? members.left?.autoDimensionSetId
			?? members.right?.autoDimensionSetId
			?? members.label?.autoDimensionSetId
			?? createId('auto-dim-set');
		return [
			this.buildAutoDimensionMeasureItem('top', target, setId, members),
			this.buildAutoDimensionMeasureItem('bottom', target, setId, members),
			this.buildAutoDimensionMeasureItem('left', target, setId, members),
			this.buildAutoDimensionMeasureItem('right', target, setId, members),
			this.buildAutoDimensionLabelItem(target, setId, members)
		];
	}

	private upsertAutoDimensionSetItems(targetItemId: string, nextItems: DrawingItem[]): void {
		const existingItems = this.getAutoDimensionManagedItemsForTarget(targetItemId);
		const existingIds = new Set(existingItems.map((item) => item.id));
		const nextById = new Map(nextItems.map((item) => [item.id, item]));
		const anchorLayerId = this.getLayerForItem(existingItems[0]?.id ?? null)?.id
			?? this.getLayerForItem(targetItemId)?.id
			?? this.activeLayerId;
		this.layers = this.layers.map((layer) => {
			let changed = false;
			let targetInsertIndex = layer.items.findIndex((item) => item.id === targetItemId);
			const patchedItems: DrawingItem[] = [];
			for (const item of layer.items) {
				if (existingIds.has(item.id)) {
					changed = true;
					const replacement = nextById.get(item.id);
					if (replacement) patchedItems.push(replacement);
					continue;
				}
				patchedItems.push(item);
			}
			if (layer.id === anchorLayerId) {
				const newItems = nextItems.filter((item) => !existingIds.has(item.id));
				if (newItems.length > 0) {
					changed = true;
					if (targetInsertIndex < 0) targetInsertIndex = patchedItems.length - 1;
					const insertAt = Math.max(0, targetInsertIndex + 1);
					patchedItems.splice(insertAt, 0, ...newItems);
				}
			}
			return changed ? { ...layer, items: patchedItems } : layer;
		});
	}

	private doesAutoDimensionTargetDependOnItem(targetItemId: string, changedItemId: string): boolean {
		if (targetItemId === changedItemId) return true;
		const target = this.getItemById(targetItemId);
		return !!target && this.isPolylineFacePolygon(target) && this.expandPolylineFaceGroup(targetItemId).includes(changedItemId);
	}

	// 🔍 SEARCH: "auto dimension linked refresh" | "target geometry changed" - regenerate linked auto-dimension members whenever the semantic target or its bound wall edges move.
	// CRITICAL for next agent:
	// 1) Refresh is id-preserving per role so selection and offset edits survive target changes.
	// 2) Polyline room faces refresh when either the face OR any connected edge in the bound group changes.
	// 3) do-not-break rule: auto-dimension regeneration must not recurse through its own patch cycle.
	private refreshLinkedAutoDimensionsForItem(changedItemId: string): void {
		if (this.autoDimensionRefreshInProgress) return;
		const targetIds = new Set<string>();
		for (const item of this.allItems) {
			if (!this.isAutoDimensionManagedItem(item)) continue;
			if (this.doesAutoDimensionTargetDependOnItem(item.autoDimensionTargetItemId, changedItemId)) {
				targetIds.add(item.autoDimensionTargetItemId);
			}
		}
		if (targetIds.size === 0) return;
		this.autoDimensionRefreshInProgress = true;
		try {
			for (const targetId of targetIds) {
				const nextItems = this.buildAutoDimensionSetItems(targetId, this.getAutoDimensionSetMembers(targetId));
				if (!nextItems) continue;
				this.upsertAutoDimensionSetItems(targetId, nextItems);
			}
		} finally {
			this.autoDimensionRefreshInProgress = false;
		}
	}

	private createOrRefreshAutoDimensionSetForTarget(targetItemId: string): boolean {
		const nextItems = this.buildAutoDimensionSetItems(targetItemId, this.getAutoDimensionSetMembers(targetItemId));
		if (!nextItems || nextItems.length === 0) return false;
		this.history.push(this.layers);
		this.autoDimensionRefreshInProgress = true;
		try {
			this.upsertAutoDimensionSetItems(targetItemId, nextItems);
		} finally {
			this.autoDimensionRefreshInProgress = false;
		}
		this.selectedItemIds = nextItems.map((item) => item.id);
		if (this.selectedItemIds.length > 0) this.syncColorsFromItem(this.selectedItemIds[0]);
		return true;
	}

	private getHitTestImageSize(): { imageWidth: number; imageHeight: number; imageShortSide: number } {
		const { w, h } = this.getReferenceSizeForPixelMath();
		return {
			imageWidth: w,
			imageHeight: h,
			imageShortSide: Math.max(1, Math.min(w, h))
		};
	}

	private isOffsetSourceItem(item: DrawingItem | null): item is OffsetSourceItem {
		return !!item && (
			item.type === 'line' ||
			item.type === 'arrow' ||
			item.type === 'wall' ||
			item.type === 'ruler' ||
			item.type === 'measure'
		);
	}

	private resolveOffsetSignedDistancePx(item: OffsetSourceItem, point: PointN): number | null {
		const { w, h } = this.getReferenceSizeForPixelMath();
		const x1 = item.x1 * w;
		const y1 = item.y1 * h;
		const x2 = item.x2 * w;
		const y2 = item.y2 * h;
		const vx = x2 - x1;
		const vy = y2 - y1;
		const len = Math.hypot(vx, vy);
		if (len < 0.0001) return null;
		const nx = -vy / len;
		const ny = vx / len;
		const px = point.x * w;
		const py = point.y * h;
		return (px - x1) * nx + (py - y1) * ny;
	}

	private createOffsetDraftFromSource(item: OffsetSourceItem, signedDistancePx: number, id: string): OffsetSourceItem | null {
		const { w, h } = this.getReferenceSizeForPixelMath();
		const dist = Number.isFinite(signedDistancePx) ? signedDistancePx : 0;
		const createdAt = Date.now();
		if (item.type === 'line') {
			const lineSegments = this.allItems.filter((candidate): candidate is LineItem => candidate.type === 'line');
			const connectionToleranceNorm = Math.max(
				0.0008,
				Math.min(this.getLineEndpointToleranceNorm() * 0.35, 0.01)
			);
			const nodeAwareDraft = buildNodeAwareOffsetLineDraft(
				item,
				lineSegments,
				dist,
				{ w, h },
				{ connectionToleranceNorm, miterLimitRatio: 8 }
			);
			if (nodeAwareDraft) {
				return {
					...item,
					id,
					createdAt,
					x1: nodeAwareDraft.x1,
					y1: nodeAwareDraft.y1,
					x2: nodeAwareDraft.x2,
					y2: nodeAwareDraft.y2
				};
			}
		}
		const x1 = item.x1 * w;
		const y1 = item.y1 * h;
		const x2 = item.x2 * w;
		const y2 = item.y2 * h;
		const vx = x2 - x1;
		const vy = y2 - y1;
		const len = Math.hypot(vx, vy);
		if (len < 0.0001) return null;
		const nx = -vy / len;
		const ny = vx / len;
		const dx = nx * dist;
		const dy = ny * dist;
		const nextX1 = clamp01((x1 + dx) / w);
		const nextY1 = clamp01((y1 + dy) / h);
		const nextX2 = clamp01((x2 + dx) / w);
		const nextY2 = clamp01((y2 + dy) / h);

		if (item.type === 'line') {
			return {
				...item,
				id,
				createdAt,
				x1: nextX1,
				y1: nextY1,
				x2: nextX2,
				y2: nextY2
			};
		}
		if (item.type === 'arrow') {
			return {
				...item,
				id,
				createdAt,
				x1: nextX1,
				y1: nextY1,
				x2: nextX2,
				y2: nextY2
			};
		}
		if (item.type === 'wall') {
			return {
				...item,
				id,
				createdAt,
				x1: nextX1,
				y1: nextY1,
				x2: nextX2,
				y2: nextY2
			};
		}
		if (item.type === 'ruler') {
			return {
				...item,
				id,
				createdAt,
				x1: nextX1,
				y1: nextY1,
				x2: nextX2,
				y2: nextY2
			};
		}
		return {
			...item,
			id,
			createdAt,
			x1: nextX1,
			y1: nextY1,
			x2: nextX2,
			y2: nextY2
		};
	}

	private resolveOffsetSourceFromPoint(point: PointN): OffsetSourceItem | null {
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.getLineEndpointToleranceNorm());
		const hits = this.getItemsUnderPoint(point, hitRadius, false);
		for (const hit of hits) {
			if (this.isOffsetSourceItem(hit.item)) return hit.item;
		}
		const selected = this.selectedItem;
		if (this.isOffsetSourceItem(selected)) {
			const selectedLayer = this.getLayerForItem(selected.id);
			if (selectedLayer && !selectedLayer.locked) return selected;
		}
		const armed = this.getItemById(this.offsetArmedItemId);
		if (this.isOffsetSourceItem(armed)) {
			const armedLayer = this.getLayerForItem(armed.id);
			if (armedLayer && !armedLayer.locked) return armed;
		}
		return null;
	}

	private updateOffsetDraftFromDistance(distancePx: number, sign: 1 | -1 = (this.offsetDraft?.sign ?? 1)): boolean {
		const state = this.offsetDraft;
		if (!state) return false;
		const source = this.getItemById(state.sourceItemId);
		if (!this.isOffsetSourceItem(source)) return false;
		const distance = Math.max(1, Math.min(99999, Math.round(Number.isFinite(distancePx) ? distancePx : this.offsetDistancePx)));
		const draftId = this.draftItem?.id ?? createId('offset');
		const nextDraft = this.createOffsetDraftFromSource(source, distance * sign, draftId);
		if (!nextDraft) return false;
		this.offsetDraft = { sourceItemId: state.sourceItemId, sign };
		this.offsetPreviewDistancePx = distance;
		this.draftItem = nextDraft;
		return true;
	}

	private beginOffsetDraft(point: PointN): boolean {
		const source = this.resolveOffsetSourceFromPoint(point);
		if (!source) return false;
		if (!this.selectItemById(source.id)) return false;
		const signedFromPoint = this.resolveOffsetSignedDistancePx(source, point) ?? 0;
		const sign: 1 | -1 = signedFromPoint >= 0 ? 1 : -1;
		const distance = Math.max(1, Math.min(99999, Math.round(this.offsetDistancePx || 5)));
		const draft = this.createOffsetDraftFromSource(source, distance * sign, createId('offset'));
		if (!draft) return false;
		this.offsetArmedItemId = source.id;
		this.offsetDraft = { sourceItemId: source.id, sign };
		this.offsetPreviewDistancePx = distance;
		this.draftItem = draft;
		this.isDrawing = true;
		return true;
	}

	private updateOffsetDraftFromPointer(point: PointN): void {
		const state = this.offsetDraft;
		if (!state) return;
		const source = this.getItemById(state.sourceItemId);
		if (!this.isOffsetSourceItem(source)) return;
		const signed = this.resolveOffsetSignedDistancePx(source, point);
		if (signed == null || !Number.isFinite(signed)) return;
		let sign: 1 | -1 = state.sign;
		if (Math.abs(signed) >= 0.5) sign = signed >= 0 ? 1 : -1;
		let distance = Math.round(Math.abs(signed));
		if (distance < 1) distance = Math.max(1, Math.round(this.offsetPreviewDistancePx ?? this.offsetDistancePx));
		this.updateOffsetDraftFromDistance(distance, sign);
	}

	private getReferenceSizeForPixelMath(): { w: number; h: number } {
		const w = this.imageNatW > 0 ? this.imageNatW : (this.displayW > 0 ? this.displayW : 1000);
		const h = this.imageNatH > 0 ? this.imageNatH : (this.displayH > 0 ? this.displayH : 1000);
		return {
			w: Math.max(1, w),
			h: Math.max(1, h)
		};
	}

	private toNormDeltaFromPixels(dxPx: number, dyPx: number): { dx: number; dy: number } {
		const { w, h } = this.getReferenceSizeForPixelMath();
		return {
			dx: (Number.isFinite(dxPx) ? dxPx : 0) / w,
			dy: (Number.isFinite(dyPx) ? dyPx : 0) / h
		};
	}

	private getDisplaySizeForPointerMath(): { w: number; h: number; short: number } {
		const w = this.displayW > 0 ? this.displayW : (this.imageNatW > 0 ? this.imageNatW : 1200);
		const h = this.displayH > 0 ? this.displayH : (this.imageNatH > 0 ? this.imageNatH : 1200);
		const safeW = Math.max(1, w);
		const safeH = Math.max(1, h);
		return { w: safeW, h: safeH, short: Math.max(1, Math.min(safeW, safeH)) };
	}

	// 🔍 SEARCH: "display stroke width overlap" | "line overlap visible band" - convert stored document stroke width into current display px for overlap/reuse decisions.
	// CRITICAL for next agent:
	// 1) item.width is stored in document/image units, so overlap logic must convert it before reasoning about visible stacked strokes.
	// 2) This helper is for runtime overlap math only; it must not rewrite canonical geometry widths.
	// 3) do-not-break rule: thin-line behavior still bottoms out at the stricter 1px centerline tolerance.
	private documentStrokeWidthToDisplayPx(width: number, size = this.getDisplaySizeForPointerMath()): number {
		const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1);
		const imageShort = Math.max(1, this.getImageShortSideForStrokeSizing());
		return safeWidth * (size.short / imageShort);
	}

	private distanceDisplayPx(a: PointN, b: PointN): number {
		const size = this.getDisplaySizeForPointerMath();
		return Math.hypot((a.x - b.x) * size.w, (a.y - b.y) * size.h);
	}

	private endpointDeadZonePxForLength(lengthPx: number, _baseTolerancePx: number): number {
		// 🔍 SEARCH: endpoint dead-zone ratio
		// CRITICAL for next agent:
		// 1) Endpoint capture dead-zone is 15% of on-screen segment length.
		// 2) Must remain zoom-aware by operating in display px.
		// 3) do-not-break rule: keep a tiny 1px floor to avoid zero-threshold dead-zones.
		return Math.max(1, Math.max(0, lengthPx) * 0.15);
	}

	private nearestEndpointForItem(item: LineItem | ArrowItem | WallItem, point: PointN): { endpoint: EditableEndpointKey; point: PointN; dist: number } {
		const startPoint: PointN = { x: item.x1, y: item.y1 };
		const endPoint: PointN = { x: item.x2, y: item.y2 };
		const ds = Math.hypot(point.x - startPoint.x, point.y - startPoint.y);
		const de = Math.hypot(point.x - endPoint.x, point.y - endPoint.y);
		if (ds <= de) {
			return { endpoint: 'start', point: startPoint, dist: ds };
		}
		return { endpoint: 'end', point: endPoint, dist: de };
	}

	private nearestOpenEndpointForStroke(item: StrokeItem, point: PointN): { endpoint: EditableEndpointKey; point: PointN; oppositePoint: PointN; dist: number } | null {
		if (item.closed || item.points.length < 2) return null;
		const startPoint = item.points[0];
		const endPoint = item.points[item.points.length - 1];
		if (!startPoint || !endPoint) return null;
		const ds = Math.hypot(point.x - startPoint.x, point.y - startPoint.y);
		const de = Math.hypot(point.x - endPoint.x, point.y - endPoint.y);
		if (ds <= de) {
			return {
				endpoint: 'start',
				point: { x: startPoint.x, y: startPoint.y },
				oppositePoint: { x: endPoint.x, y: endPoint.y },
				dist: ds
			};
		}
		return {
			endpoint: 'end',
			point: { x: endPoint.x, y: endPoint.y },
			oppositePoint: { x: startPoint.x, y: startPoint.y },
			dist: de
		};
	}

	private pointToSegmentDistance(point: PointN, a: PointN, b: PointN): number {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		if (dx === 0 && dy === 0) return Math.hypot(point.x - a.x, point.y - a.y);
		const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
		const cx = a.x + t * dx;
		const cy = a.y + t * dy;
		return Math.hypot(point.x - cx, point.y - cy);
	}

	private hasLinePathPoints(item: { points?: PointN[] } | null | undefined): boolean {
		return !!item && Array.isArray(item.points) && item.points.length >= 2;
	}

	private getLinePathPoints(item: LineItem): PointN[] {
		if (Array.isArray(item.points) && item.points.length >= 2) return item.points;
		return [
			{ x: item.x1, y: item.y1 },
			{ x: item.x2, y: item.y2 }
		];
	}

	private patchLineWithPoints(item: LineItem, points: PointN[]): LineItem {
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

	// 🔍 SEARCH: "line face edge projection" - project pointer onto nearest face boundary edge for line-tool one-click start
	// CRITICAL: 1) Return projected point on polygon boundary segment. 2) Used only when clicking near face edge, not face interior.
	private nearestPointOnSegment(point: PointN, a: PointN, b: PointN): { point: PointN; dist: number } {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		if (dx === 0 && dy === 0) {
			const dist = Math.hypot(point.x - a.x, point.y - a.y);
			return { point: { x: a.x, y: a.y }, dist };
		}
		const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
		const cx = a.x + t * dx;
		const cy = a.y + t * dy;
		return { point: { x: cx, y: cy }, dist: Math.hypot(point.x - cx, point.y - cy) };
	}

	private nearestPolylineFaceEdgePoint(face: PolygonItem, point: PointN): { point: PointN; dist: number } | null {
		const pts = face.points;
		if (!Array.isArray(pts) || pts.length < 3) return null;
		let best: { point: PointN; dist: number } | null = null;
		for (let i = 0; i < pts.length; i++) {
			const a = pts[i];
			const b = pts[(i + 1) % pts.length];
			const projected = this.nearestPointOnSegment(point, a, b);
			if (!best || projected.dist < best.dist) best = projected;
		}
		return best;
	}

	private splitLineAtAnchor(item: LineItem, anchorPoint: PointN, options: { selectBoth?: boolean } = {}): boolean {
		if (this.hasLinePathPoints(item)) return false;
		const layer = this.getLayerForItem(item.id);
		if (!layer || layer.locked) return false;
		const idx = layer.items.findIndex((it) => it.id === item.id);
		if (idx < 0) return false;

		const anchor = { x: clamp01(anchorPoint.x), y: clamp01(anchorPoint.y) };
		const endpointEps = Math.max(0.0008, this.getLineEndpointToleranceNorm() * 0.5);
		const nearStart = Math.hypot(anchor.x - item.x1, anchor.y - item.y1) <= endpointEps;
		const nearEnd = Math.hypot(anchor.x - item.x2, anchor.y - item.y2) <= endpointEps;
		if (nearStart || nearEnd) return false;

		const first: LineItem = { ...item, x2: anchor.x, y2: anchor.y };
		const second: LineItem = {
			...item,
			id: createId('line-anchor'),
			createdAt: Date.now(),
			x1: anchor.x,
			y1: anchor.y
		};

		const nextItems = [...layer.items];
		nextItems.splice(idx, 1, first, second);
		this.layers = this.layers.map((candidate) => candidate.id === layer.id
			? { ...candidate, items: nextItems }
			: candidate);
		if (options.selectBoth !== false) {
			this.selectedItemIds = [first.id, second.id];
			this.endpointEdit = null;
			this.selectionInteraction = { mode: 'none' };
		}
		return true;
	}

	private lineParam01(point: PointN, a: PointN, b: PointN): number {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const denom = dx * dx + dy * dy;
		if (denom <= 1e-12) return 0;
		return ((point.x - a.x) * dx + (point.y - a.y) * dy) / denom;
	}

	private pointToDisplayPx(point: PointN, size = this.getDisplaySizeForPointerMath()): { x: number; y: number } {
		return {
			x: point.x * size.w,
			y: point.y * size.h
		};
	}

	private displayPxToPoint(point: { x: number; y: number }, size = this.getDisplaySizeForPointerMath()): PointN {
		return {
			x: clamp01(point.x / Math.max(1, size.w)),
			y: clamp01(point.y / Math.max(1, size.h))
		};
	}

	private projectDisplayPointToAxisPx(point: { x: number; y: number }, origin: { x: number; y: number }, dir: { x: number; y: number }): number {
		return (point.x - origin.x) * dir.x + (point.y - origin.y) * dir.y;
	}

	private pointToInfiniteDisplayLineDistancePx(point: { x: number; y: number }, origin: { x: number; y: number }, dir: { x: number; y: number }): number {
		return Math.abs((point.x - origin.x) * dir.y - (point.y - origin.y) * dir.x);
	}

	// 🔍 SEARCH: "line overlap reuse commit" | "duplicate edge guard" - normal line commits must reuse/extend overlapping active-layer edges instead of stacking a second stroke.
	// CRITICAL for next agent:
	// 1) Tolerance is 1 display px so redraws with tiny pointer drift still collapse onto one edge.
	// 2) Exact/contained overlap selects existing edge; partial overlap extends/merges the existing active-layer line.
	// 3) do-not-break rule: endpoint-only touching (no overlap) stays a separate chain segment; this handler is overlap-only.
	private tryCommitLineByReusingOverlap(draft: LineItem): string | null {
		const activeLayer = this.activeLayer;
		if (!activeLayer || activeLayer.locked) return null;

		const size = this.getDisplaySizeForPointerMath();
		const tolerancePx = 1;
		const draftStrokeWidthPx = this.documentStrokeWidthToDisplayPx(draft.width, size);
		const draftStartPx = this.pointToDisplayPx({ x: draft.x1, y: draft.y1 }, size);
		const draftEndPx = this.pointToDisplayPx({ x: draft.x2, y: draft.y2 }, size);
		const draftVecX = draftEndPx.x - draftStartPx.x;
		const draftVecY = draftEndPx.y - draftStartPx.y;
		const draftLenPx = Math.hypot(draftVecX, draftVecY);
		if (draftLenPx <= tolerancePx) return null;

		const draftDir = {
			x: draftVecX / draftLenPx,
			y: draftVecY / draftLenPx
		};

		type OverlapCandidate = {
			item: LineItem;
			index: number;
			startPx: number;
			endPx: number;
			lineDistancePx: number;
			visibleStrokeOverlapPx: number;
			startPointPx: { x: number; y: number };
			endPointPx: { x: number; y: number };
		};

		const candidates: OverlapCandidate[] = [];
		for (let index = 0; index < activeLayer.items.length; index++) {
			const item = activeLayer.items[index];
			if (item.type !== 'line') continue;
			if (this.hasLinePathPoints(item)) continue;

			const startPointPx = this.pointToDisplayPx({ x: item.x1, y: item.y1 }, size);
			const endPointPx = this.pointToDisplayPx({ x: item.x2, y: item.y2 }, size);
			const vecX = endPointPx.x - startPointPx.x;
			const vecY = endPointPx.y - startPointPx.y;
			const lenPx = Math.hypot(vecX, vecY);
			if (lenPx <= tolerancePx) continue;

			const dir = { x: vecX / lenPx, y: vecY / lenPx };
			const parallelCross = Math.abs(draftDir.x * dir.y - draftDir.y * dir.x);
			const parallelTolerance = Math.max(0.0025, tolerancePx / Math.max(draftLenPx, lenPx));
			if (parallelCross > parallelTolerance) continue;

			const lineDistancePx = Math.max(
				this.pointToInfiniteDisplayLineDistancePx(startPointPx, draftStartPx, draftDir),
				this.pointToInfiniteDisplayLineDistancePx(endPointPx, draftStartPx, draftDir),
				this.pointToInfiniteDisplayLineDistancePx(draftStartPx, startPointPx, dir),
				this.pointToInfiniteDisplayLineDistancePx(draftEndPx, startPointPx, dir)
			);
			const itemStrokeWidthPx = this.documentStrokeWidthToDisplayPx(item.width, size);
			const visibleStrokeOverlapPx = ((draftStrokeWidthPx + itemStrokeWidthPx) * 0.5) - lineDistancePx;
			const visibleBandTolerancePx = Math.max(
				tolerancePx,
				((draftStrokeWidthPx + itemStrokeWidthPx) * 0.5) - 1
			);

			if (lineDistancePx > visibleBandTolerancePx || (lineDistancePx > tolerancePx && visibleStrokeOverlapPx <= 1)) {
				
				continue;
			}

			const rawStartPx = this.projectDisplayPointToAxisPx(startPointPx, draftStartPx, draftDir);
			const rawEndPx = this.projectDisplayPointToAxisPx(endPointPx, draftStartPx, draftDir);
			const startPx = Math.min(rawStartPx, rawEndPx);
			const endPx = Math.max(rawStartPx, rawEndPx);
			const overlapStartPx = Math.max(0, startPx);
			const overlapEndPx = Math.min(draftLenPx, endPx);
			const overlapLenPx = overlapEndPx - overlapStartPx;
			if (overlapLenPx <= tolerancePx * 0.5) {
				
				continue;
			}

			candidates.push({
				item,
				index,
				startPx,
				endPx,
				lineDistancePx,
				visibleStrokeOverlapPx,
				startPointPx,
				endPointPx
			});
			
		}

		

		if (candidates.length === 0) return null;

		const primary = candidates.find((candidate) => candidate.startPx <= tolerancePx && candidate.endPx >= draftLenPx - tolerancePx)
			?? candidates.reduce((best, candidate) => candidate.index < best.index ? candidate : best);

		const mergedStartPx = Math.min(0, ...candidates.map((candidate) => candidate.startPx));
		const mergedEndPx = Math.max(draftLenPx, ...candidates.map((candidate) => candidate.endPx));
		const primaryMatchesMerged =
			Math.abs(primary.startPx - mergedStartPx) <= tolerancePx &&
			Math.abs(primary.endPx - mergedEndPx) <= tolerancePx;

		if (primaryMatchesMerged && candidates.length === 1) {
			this.selectedItemIds = [primary.item.id];
			this.syncColorsFromItem(primary.item.id);
			
			return primary.item.id;
		}

		const primaryVecX = primary.endPointPx.x - primary.startPointPx.x;
		const primaryVecY = primary.endPointPx.y - primary.startPointPx.y;
		const primaryLenPx = Math.hypot(primaryVecX, primaryVecY);
		if (primaryLenPx <= tolerancePx) {
			this.selectedItemIds = [primary.item.id];
			this.syncColorsFromItem(primary.item.id);
			return primary.item.id;
		}
		const primaryDir = {
			x: primaryVecX / primaryLenPx,
			y: primaryVecY / primaryLenPx
		};
		const mergedPrimaryValues = [
			0,
			primaryLenPx,
			this.projectDisplayPointToAxisPx(draftStartPx, primary.startPointPx, primaryDir),
			this.projectDisplayPointToAxisPx(draftEndPx, primary.startPointPx, primaryDir),
			...candidates.flatMap((candidate) => [
				this.projectDisplayPointToAxisPx(candidate.startPointPx, primary.startPointPx, primaryDir),
				this.projectDisplayPointToAxisPx(candidate.endPointPx, primary.startPointPx, primaryDir)
			])
		];
		const mergedPrimaryStartPx = Math.min(...mergedPrimaryValues);
		const mergedPrimaryEndPx = Math.max(...mergedPrimaryValues);
		const mergedStartPointPx = {
			x: primary.startPointPx.x + primaryDir.x * mergedPrimaryStartPx,
			y: primary.startPointPx.y + primaryDir.y * mergedPrimaryStartPx
		};
		const mergedEndPointPx = {
			x: primary.startPointPx.x + primaryDir.x * mergedPrimaryEndPx,
			y: primary.startPointPx.y + primaryDir.y * mergedPrimaryEndPx
		};
		const nextStart = this.displayPxToPoint(mergedStartPointPx, size);
		const nextEnd = this.displayPxToPoint(mergedEndPointPx, size);

		const patchedPrimary: LineItem = {
			...primary.item,
			x1: nextStart.x,
			y1: nextStart.y,
			x2: nextEnd.x,
			y2: nextEnd.y
		};

		this.history.push(this.layers);
		const candidateIndexes = new Set(candidates.map((candidate) => candidate.index));
		this.items = activeLayer.items.flatMap((item, index) => {
			if (index === primary.index) return [patchedPrimary];
			if (candidateIndexes.has(index)) return [];
			return [item];
		});
		this.selectedItemIds = [primary.item.id];
		this.syncColorsFromItem(primary.item.id);
		
		return primary.item.id;
	}

	private segmentIntersectionPoint(a1: PointN, a2: PointN, b1: PointN, b2: PointN): PointN | null {
		const x1 = a1.x;
		const y1 = a1.y;
		const x2 = a2.x;
		const y2 = a2.y;
		const x3 = b1.x;
		const y3 = b1.y;
		const x4 = b2.x;
		const y4 = b2.y;
		const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
		if (Math.abs(den) < 1e-12) return null;
		const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
		const u = ((x1 - x3) * (y1 - y2) - (y1 - y3) * (x1 - x2)) / den;
		if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
		return {
			x: clamp01(x1 + t * (x2 - x1)),
			y: clamp01(y1 + t * (y2 - y1))
		};
	}

	// 🔍 SEARCH: "object select split piece" | "intersection split select" - split intersected long edge into clickable pieces for Object Select single click
	// CRITICAL for next agent:
	// 1) Apply only in Object Select piece flow (activeTool=select, addToSelection=false).
	// 2) Split only at interior intersections (never near line endpoints).
	// 3) do-not-break rule: after split, keep selection to ONE nearest segment piece only.
	private maybeSplitLinePieceAtClick(itemId: string, point: PointN): string {
		if (this.activeTool !== 'select') return itemId;
		const target = this.getItemById(itemId);
		if (!target || target.type !== 'line') return itemId;
		if (this.hasLinePathPoints(target)) return itemId;

		const targetA: PointN = { x: target.x1, y: target.y1 };
		const targetB: PointN = { x: target.x2, y: target.y2 };
		const endpointTol = Math.max(0.0008, this.getLineEndpointToleranceNorm() * 0.5);
		const clickT = this.lineParam01(point, targetA, targetB);

		let bestSplit: { point: PointN; score: number } | null = null;
		for (const candidate of this.allItems) {
			if (candidate.id === target.id) continue;
			if (!this.hasSegmentEndpoints(candidate)) continue;
			const inter = this.segmentIntersectionPoint(
				targetA,
				targetB,
				{ x: candidate.x1, y: candidate.y1 },
				{ x: candidate.x2, y: candidate.y2 }
			);
			if (!inter) continue;
			const dStart = Math.hypot(inter.x - target.x1, inter.y - target.y1);
			const dEnd = Math.hypot(inter.x - target.x2, inter.y - target.y2);
			if (dStart <= endpointTol || dEnd <= endpointTol) continue;
			const tInter = this.lineParam01(inter, targetA, targetB);
			if (tInter <= endpointTol || tInter >= 1 - endpointTol) continue;
			const score = Math.abs(tInter - clickT);
			if (!bestSplit || score < bestSplit.score) {
				bestSplit = { point: inter, score };
			}
		}

		if (!bestSplit) return itemId;

		this.history.push(this.layers);
		if (!this.splitLineAtAnchor(target, bestSplit.point, { selectBoth: false })) {
			this.history.pop();
			return itemId;
		}

		const splitLines = this.allItems
			.filter((item): item is LineItem => item.type === 'line')
			.filter((item) => item.id === target.id || Math.hypot(item.x1 - bestSplit.point.x, item.y1 - bestSplit.point.y) <= endpointTol || Math.hypot(item.x2 - bestSplit.point.x, item.y2 - bestSplit.point.y) <= endpointTol);
		if (splitLines.length === 0) return itemId;

		let bestLine = splitLines[0];
		let bestDist = this.pointToSegmentDistance(point, { x: bestLine.x1, y: bestLine.y1 }, { x: bestLine.x2, y: bestLine.y2 });
		for (let i = 1; i < splitLines.length; i++) {
			const candidate = splitLines[i];
			const dist = this.pointToSegmentDistance(point, { x: candidate.x1, y: candidate.y1 }, { x: candidate.x2, y: candidate.y2 });
			if (dist < bestDist) {
				bestDist = dist;
				bestLine = candidate;
			}
		}

		this.selectedItemIds = [bestLine.id];
		this.syncColorsFromItem(bestLine.id);
		
		return bestLine.id;
	}

	private tryInsertAnchorOnPolylineFace(face: PolygonItem, point: PointN, radius: number): boolean {
		if (!Array.isArray(face.points) || face.points.length < 3) return false;
		const hit = findNearestSegmentPoint(face.points, point, true);
		if (!hit) return false;
		const threshold = Math.max(radius, this.defaultHitRadiusNorm(face.width));
		if (hit.dist > threshold) return false;
		const nextPoints = insertAnchorIntoPathPoints(face.points, hit, Math.max(0.0008, this.getLineEndpointToleranceNorm() * 0.5));
		if (!nextPoints) return false;

		const xs = nextPoints.map((p) => p.x);
		const ys = nextPoints.map((p) => p.y);
		const minX = Math.min(...xs);
		const maxX = Math.max(...xs);
		const minY = Math.min(...ys);
		const maxY = Math.max(...ys);
		const cx = (minX + maxX) * 0.5;
		const cy = (minY + maxY) * 0.5;
		const r = nextPoints.reduce((acc, p) => Math.max(acc, Math.hypot(p.x - cx, p.y - cy)), 0.001);

		this.patchItem(face.id, {
			...face,
			points: nextPoints,
			sides: Math.max(3, nextPoints.length),
			cx,
			cy,
			r
		});
		this.selectedItemIds = [face.id];
		return true;
	}

	private tryInsertAnchorOnStroke(item: StrokeItem, point: PointN, radius: number): boolean {
		if (!Array.isArray(item.points) || item.points.length < 2) return false;
		const hit = findNearestSegmentPoint(item.points, point, !!item.closed);
		if (!hit) return false;
		const threshold = Math.max(radius, this.defaultHitRadiusNorm(item.width));
		if (hit.dist > threshold) return false;
		const nextPoints = insertAnchorIntoPathPoints(item.points, hit, Math.max(0.0008, this.getLineEndpointToleranceNorm() * 0.5));
		if (!nextPoints) return false;
		this.patchItem(item.id, { ...item, points: nextPoints });
		this.selectedItemIds = [item.id];
		return true;
	}

	private tryInsertAnchorOnLine(item: LineItem, point: PointN, radius: number): boolean {
		const points = this.getLinePathPoints(item);
		const hit = findNearestSegmentPoint(points, point, false);
		if (!hit) return false;
		const threshold = Math.max(radius, this.defaultHitRadiusNorm(item.width));
		if (hit.dist > threshold) return false;
		const nextPoints = insertAnchorIntoPathPoints(points, hit, Math.max(0.0008, this.getLineEndpointToleranceNorm() * 0.5));
		if (!nextPoints) return false;
		this.patchItem(item.id, this.patchLineWithPoints(item, nextPoints));
		this.selectedItemIds = [item.id];
		this.endpointEdit = null;
		this.selectionInteraction = { mode: 'none' };
		return true;
	}

	insertAnchorOnItemAtPoint(itemId: string, point: PointN): boolean {
		if (!this.isEnabled || this.isPixelLocked) return false;
		const item = this.getItemById(itemId);
		const layer = this.getLayerForItem(itemId);
		if (!item || !layer || layer.locked) return false;
		const radius = Math.max(this.defaultHitRadiusNorm(), this.getLineEndpointToleranceNorm());
		this.history.push(this.layers);
		let inserted = false;
		if (item.type === 'polygon' && this.isPolylineFacePolygon(item)) {
			inserted = this.tryInsertAnchorOnPolylineFace(item, point, radius);
		} else if (item.type === 'stroke') {
			inserted = this.tryInsertAnchorOnStroke(item, point, radius);
		} else if (item.type === 'line') {
			inserted = this.tryInsertAnchorOnLine(item, point, radius);
		}
		if (!inserted) {
			this.history.pop();
			return false;
		}
		if (this.selectedItemIds.length > 0) this.syncColorsFromItem(this.selectedItemIds[0]);
		return true;
	}

	// 🔍 SEARCH: "right click edge anchor" - inserts a new anchor by right-clicking an eligible edge
	// CRITICAL: 1) Canonical geometry is edited directly. 2) No width-based topology rewrite. 3) History snapshot is required once per successful insertion.
	insertAnchorOnEdgeAtPoint(point: PointN): boolean {
		if (!this.isEnabled || this.isPixelLocked) return false;
		const radius = Math.max(this.defaultHitRadiusNorm(), this.getLineEndpointToleranceNorm());
		const hits = this.getItemsUnderPoint(point, radius * 1.35, false);
		if (hits.length === 0) return false;

		for (const hit of hits) {
			if (this.insertAnchorOnItemAtPoint(hit.itemId, point)) return true;
		}
		return false;
	}

	private rectCorners(item: RectItem): [PointN, PointN, PointN, PointN] {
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

	private nearestRectEdgeForCut(item: RectItem, point: PointN): { edgeIndex: number; dist: number } {
		const corners = this.rectCorners(item);
		let bestEdge = 0;
		let bestDist = Number.POSITIVE_INFINITY;
		for (let i = 0; i < 4; i++) {
			const a = corners[i];
			const b = corners[(i + 1) % 4];
			const dist = this.pointToSegmentDistance(point, a, b);
			if (dist < bestDist) {
				bestDist = dist;
				bestEdge = i;
			}
		}
		return { edgeIndex: bestEdge, dist: bestDist };
	}

	private buildRectCutAsOpenStroke(item: RectItem, edgeIndex: number): StrokeItem {
		const corners = this.rectCorners(item);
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
			points,
			closed: false
		};
	}

	private beginArmedShapeContinuation(): boolean {
		const armed = this.shapeContinuation;
		if (!armed) return false;
		const start: PointN = { x: clamp01(armed.point.x), y: clamp01(armed.point.y) };
		const opposite = armed.oppositePoint
			? { x: clamp01(armed.oppositePoint.x), y: clamp01(armed.oppositePoint.y) }
			: null;
		this.shapeContinuation = null;
		this.endpointEdit = null;
		this.selectionInteraction = { mode: 'none' };
		this.chainClosePrompt = null;
		this.chainSegmentCenterStart = { x: start.x, y: start.y };
		this.chainOffsetLogBucket = null;
		this.chainOffsetLoggedForSegment = false;
		this.chainStartPoint = opposite;
		this.chainLineIds = [];
		const lineDraft = startLineDraft(start, this.styleState);
		this.draftItem = this.lineStyle !== 'solid' ? { ...lineDraft, dash: this.lineStyle } : lineDraft;
		this.isDrawing = true;
		return true;
	}

	private tryCutRectEdgeForShapeContinuation(point: PointN): boolean {
		if (!this.isEnabled || this.activeTool !== 'rect' || this.isPixelLocked) return false;
		const imageShortSide = Math.max(1, this.getImageShortSideForStrokeSizing());
		const baseRadius = Math.max(this.defaultHitRadiusNorm(), 0.01);
		const hits = this.getItemsUnderPoint(point, baseRadius, false);
		for (const hit of hits) {
			if (hit.item.type !== 'rect') continue;
			const edgeHit = this.nearestRectEdgeForCut(hit.item, point);
			const widthNorm = Math.max(0.0005, hit.item.width / imageShortSide);
			const threshold = Math.max(baseRadius * 1.15, 0.012) + widthNorm;
			if (edgeHit.dist > threshold) continue;

			const cutStroke = this.buildRectCutAsOpenStroke(hit.item, edgeHit.edgeIndex);
			const nearestEndpoint = this.nearestOpenEndpointForStroke(cutStroke, point);
			if (!nearestEndpoint) continue;

			this.history.push(this.layers);
			this.patchItem(hit.item.id, cutStroke);
			this.selectedItemIds = [cutStroke.id];
			this.syncColorsFromItem(cutStroke.id);
			this.endpointEdit = null;
			this.selectionInteraction = { mode: 'none' };
			this.draftItem = null;
			this.isDrawing = false;
			this.resetChain();
			this.chainSegmentCenterStart = null;
			this.shapeContinuation = {
				itemId: cutStroke.id,
				point: { x: nearestEndpoint.point.x, y: nearestEndpoint.point.y },
				oppositePoint: { x: nearestEndpoint.oppositePoint.x, y: nearestEndpoint.oppositePoint.y }
			};
			return true;
		}
		return false;
	}

	get activeEndpointEdit(): ActiveEndpointEditInfo | null {
		const state = this.endpointEdit;
		if (!state) return null;
		if (this.selectedItemIds.length !== 1 || this.selectedItemIds[0] !== state.itemId) return null;
		const item = this.getItemById(state.itemId);
		if (!this.isLineLikeEndpointItem(item)) return null;
		const point = state.endpoint === 'start'
			? { x: item.x1, y: item.y1 }
			: { x: item.x2, y: item.y2 };
		return {
			itemId: state.itemId,
			endpoint: state.endpoint,
			point,
			itemType: item.type
		};
	}

	get hasActiveEndpointEdit(): boolean {
		return !!this.activeEndpointEdit;
	}

	get isGeometryEditMode(): boolean {
		const singleSelectedId = this.selectedItemIds.length === 1 ? this.selectedItemIds[0] : null;
		const selectShapeEdit = this.activeTool === 'select' && !!singleSelectedId && this.shapeGeometryEditItemId === singleSelectedId;
		const temporaryShapeEdit = !!singleSelectedId
			&& this.temporaryCrossToolEdit?.mode === 'shape'
			&& this.temporaryCrossToolEdit.itemId === singleSelectedId
			&& this.shapeGeometryEditItemId === singleSelectedId;
		return this.hasActiveEndpointEdit || this.activeTool === 'node-edit' || selectShapeEdit || temporaryShapeEdit;
	}

	private isGeometryPointHandle(item: DrawingItem, handle: SelectionHandleKey): boolean {
		if (item.type === 'measure') {
			return handle === 'start' || handle === 'end' || (item.measureKind === 'dimension' && handle === 'offset');
		}
		if (item.type === 'line') {
			if (this.hasLinePathPoints(item)) return String(handle).startsWith('vertex-');
			return handle === 'start' || handle === 'end';
		}
		if (item.type === 'arrow' || item.type === 'wall' || item.type === 'ruler') {
			return handle === 'start' || handle === 'end';
		}
		if (item.type === 'bezier') {
			return handle === 'start' || handle === 'cp1' || handle === 'cp2' || handle === 'end';
		}
		if (item.type === 'arc') {
			return handle === 'start' || handle === 'control' || handle === 'end';
		}
		if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
			return handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se';
		}
		if (item.type === 'ellipse') {
			return handle === 'left' || handle === 'right' || handle === 'top' || handle === 'bottom';
		}
		if (item.type === 'polygon') {
			if (String(handle).startsWith('vertex-')) return true;
			return handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se';
		}
		if (item.type === 'clone' || item.type === 'gradient') {
			return handle === 'start' || handle === 'end';
		}
		if (item.type === 'text') return handle === 'anchor';
		return false;
	}

	// 🔍 SEARCH: "curve select handle allow" | "arc bezier handle select mode" - curve items expose their native handles directly in normal Select mode.
	// CRITICAL for next agent:
	// 1) Restrict this exception to Arc/Bezier only; other filled shapes keep their current select-vs-geometry-edit split.
	// 2) These handles must route through the existing generic handle interaction path.
	// 3) do-not-break rule: line endpoint and rectangle standard-handle behavior stays unchanged.
	private isCurveSelectionHandleAllowedInSelectMode(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		if (!item) return false;
		if (item.type === 'bezier') return handle === 'start' || handle === 'cp1' || handle === 'cp2' || handle === 'end';
		if (item.type === 'arc') return handle === 'start' || handle === 'control' || handle === 'end';
		return false;
	}

	// 🔍 SEARCH: "dimension middle grip select mode" | "offset handle drag" - Dimension exposes its center offset handle directly in normal Select mode.
	// CRITICAL for next agent:
	// 1) Only measureKind='dimension' may surface this handle.
	// 2) The middle grip edits only the offset; measured endpoints stay attached.
	// 3) do-not-break rule: plain Measure and Auto Dimensions keep their current select behavior.
	private isDimensionSelectionHandleAllowedInSelectMode(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		return !!item && item.type === 'measure' && item.measureKind === 'dimension' && handle === 'offset';
	}

	private isLineVertexHandleAllowedInSelectMode(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		return !!item && item.type === 'line' && this.hasLinePathPoints(item) && String(handle).startsWith('vertex-');
	}

	private isLineMidpointHandleAllowedInSelectMode(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		return !!item && item.type === 'line' && !this.hasLinePathPoints(item) && handle === 'offset';
	}

	// 🔍 SEARCH: "arc control free drag" | "arc handle snap bypass" - only the Arc curve-control handle should ignore grid/smart-guide magnets.
	// CRITICAL for next agent:
	// 1) Scope this to Arc `control` only; endpoints still use normal handle routing.
	// 2) This applies to select-handle editing, not to general move/resize interactions.
	// 3) do-not-break rule: keep rotate-handle and rectangle/ellipse snapping behavior unchanged.
	private isFreeformArcControlHandle(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		return !!item && item.type === 'arc' && handle === 'control';
	}

	// 🔍 SEARCH: "dimension offset free drag" | "middle grip snap bypass" - Dimension offset handle should drag freely without grid or smart-guide magnets.
	// CRITICAL for next agent:
	// 1) This applies only to the center offset grip on placed Dimension items.
	// 2) Endpoint handles keep existing snapping and selection behavior.
	// 3) do-not-break rule: do not reuse this bypass for Measure, Auto Dimensions, or Ruler.
	private isFreeformDimensionOffsetHandle(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		return !!item && item.type === 'measure' && item.measureKind === 'dimension' && handle === 'offset';
	}

	private isStandardRectSelectionHandle(item: DrawingItem | null | undefined, handle: SelectionHandleKey): boolean {
		if (!item || item.type !== 'rect') return false;
		return handle === 'nw'
			|| handle === 'ne'
			|| handle === 'sw'
			|| handle === 'se'
			|| handle === 'left'
			|| handle === 'right'
			|| handle === 'top'
			|| handle === 'bottom'
			|| handle === 'rotate';
	}

	exitEndpointEditMode(): boolean {
		if (!this.endpointEdit) return false;
		this.endpointEdit = null;
		return true;
	}

	enterEndpointEditMode(itemId: string, pointHint?: PointN): boolean {
		const item = this.getItemById(itemId);
		if (!this.isLineLikeEndpointItem(item)) return false;
		if (!this.selectItemById(itemId)) return false;
		const endpoint = pointHint
			? this.nearestEndpointForItem(item, pointHint).endpoint
			: 'end';
		this.endpointEdit = { itemId, endpoint };
		return true;
	}

	enterEndpointEditFromPoint(point: PointN): boolean {
		const candidate = this.getLineContinuationEndpointAtPoint(point, this.getLineEndpointToleranceNorm());
		if (!candidate) return false;
		if (!this.selectItemById(candidate.itemId)) return false;
		this.endpointEdit = { itemId: candidate.itemId, endpoint: candidate.endpoint };
		return true;
	}

	cycleEndpointEditEndpoint(): boolean {
		const active = this.activeEndpointEdit;
		if (!active) return false;
		this.endpointEdit = {
			itemId: active.itemId,
			endpoint: active.endpoint === 'start' ? 'end' : 'start'
		};
		return true;
	}

	// 🔍 SEARCH: "line endpoint snap" | "face creation" | "loop close tolerance" - line continue workflow
	// CRITICAL for next agent:
	// 1) Snap next line start to previous endpoint before generic hit-testing, even when Line Properties Snapping is OFF.
	// 2) Face creation must use snapped endpoints only.
	// 3) Keep tolerance screen/display-based, not original-image-based; global disableAllSnap must not break endpoint chaining.
	getLineContinuationEndpointAtPoint(
		point: PointN,
		radius = this.getLineEndpointToleranceNorm(),
		includeLastLineEndpoint = true,
		maxPointerDistancePx: number | null = null
	): LineContinuationEndpointCandidate | null {
		const size = this.getDisplaySizeForPointerMath();
		const hitRadius = Math.max(radius, this.getLineEndpointToleranceNorm(), 0.001);
		const baseTolerancePx = Math.max(1, hitRadius * size.short);
		const pointerDistanceCapPx = Number.isFinite(maxPointerDistancePx)
			? Math.max(0, maxPointerDistancePx ?? 0)
			: Number.POSITIVE_INFINITY;
		const last = this.lastLineEndpoint;
		const lastItem = this.getLastLine();
		if (includeLastLineEndpoint && last && lastItem) {
			const lastLengthPx = this.distanceDisplayPx({ x: lastItem.x1, y: lastItem.y1 }, { x: lastItem.x2, y: lastItem.y2 });
			const lastDeadZonePx = this.endpointDeadZonePxForLength(lastLengthPx, baseTolerancePx);
			const lastDistPx = this.distanceDisplayPx(point, last);
			if (lastDistPx <= Math.min(lastDeadZonePx, pointerDistanceCapPx)) {
				return {
					itemId: lastItem.id,
					endpoint: 'end',
					point: { x: last.x, y: last.y },
					oppositePoint: { x: lastItem.x1, y: lastItem.y1 },
					itemType: lastItem.type === 'arrow' ? 'arrow' : 'line',
					dist: lastDistPx / size.short
				};
			}
		}
		const hits = this.getItemsUnderPoint(point, hitRadius, false);
		for (const hit of hits) {
			if (this.isLineLikeEndpointItem(hit.item)) {
				const nearest = this.nearestEndpointForItem(hit.item, point);
				const lengthPx = this.distanceDisplayPx({ x: hit.item.x1, y: hit.item.y1 }, { x: hit.item.x2, y: hit.item.y2 });
				const deadZonePx = this.endpointDeadZonePxForLength(lengthPx, baseTolerancePx);
				const nearestDistPx = this.distanceDisplayPx(point, nearest.point);
				if (nearestDistPx > Math.min(deadZonePx, pointerDistanceCapPx)) continue;
				const oppositePoint = nearest.endpoint === 'start'
					? { x: hit.item.x2, y: hit.item.y2 }
					: { x: hit.item.x1, y: hit.item.y1 };
				return {
					itemId: hit.item.id,
					endpoint: nearest.endpoint,
					point: nearest.point,
					oppositePoint,
					itemType: hit.item.type,
					dist: nearestDistPx / size.short
				};
			}
			if (hit.item.type === 'stroke') {
				const nearestStrokeEndpoint = this.nearestOpenEndpointForStroke(hit.item, point);
				if (!nearestStrokeEndpoint) continue;
				const strokeLengthPx = this.distanceDisplayPx(nearestStrokeEndpoint.point, nearestStrokeEndpoint.oppositePoint);
				const strokeDeadZonePx = this.endpointDeadZonePxForLength(strokeLengthPx, baseTolerancePx);
				const strokeDistPx = this.distanceDisplayPx(point, nearestStrokeEndpoint.point);
				if (strokeDistPx > Math.min(strokeDeadZonePx, pointerDistanceCapPx)) continue;
				return {
					itemId: hit.item.id,
					endpoint: nearestStrokeEndpoint.endpoint,
					point: nearestStrokeEndpoint.point,
					oppositePoint: nearestStrokeEndpoint.oppositePoint,
					itemType: 'stroke',
					dist: strokeDistPx / size.short
				};
			}
			// 🔍 SEARCH: "line tool one-click face edge" - one-click on face edge starts a new line from projected edge coordinate
			// CRITICAL: 1) Require near-edge hit (not face interior). 2) Projected point becomes draft start point.
			if (this.isPolylineFacePolygon(hit.item)) {
				const face = hit.item as PolygonItem;
				const projected = this.nearestPolylineFaceEdgePoint(face, point);
				if (!projected) continue;
				const imageShortSide = Math.max(1, this.getImageShortSideForStrokeSizing());
				const faceWidthNorm = Math.max(0.0005, face.width / imageShortSide);
				const edgeTolerance = Math.max(hitRadius * 1.1, this.defaultHitRadiusNorm(face.width)) + faceWidthNorm;
				if (projected.dist > edgeTolerance) continue;
				return {
					itemId: face.id,
					endpoint: 'end',
					point: projected.point,
					itemType: 'line',
					dist: projected.dist / size.short
				};
			}
		}
		return null;
	}

	private getSelectionDragStepPx(modifiers: DrawModifiers): number {
		const hasShift = !!modifiers.shift;
		const hasCtrl = !!modifiers.ctrl || !!modifiers.meta;
		if (hasShift && hasCtrl) return 1;
		if (hasShift) return 5;
		return 10;
	}

	get activeShapeContinuationPoint(): PointN | null {
		if (!this.shapeContinuation) return null;
		return {
			x: this.shapeContinuation.point.x,
			y: this.shapeContinuation.point.y
		};
	}

	cancelShapeContinuationMode(): boolean {
		if (!this.shapeContinuation) return false;
		this.shapeContinuation = null;
		this.resetChain();
		this.chainSegmentCenterStart = null;
		return true;
	}

	private patchLineLikeEndpoint(item: LineItem | ArrowItem | WallItem, endpoint: EditableEndpointKey, nextPoint: PointN): LineItem | ArrowItem | WallItem {
		const next = {
			x: clamp01(nextPoint.x),
			y: clamp01(nextPoint.y)
		};
		if (endpoint === 'start') {
			return { ...item, x1: next.x, y1: next.y };
		}
		return { ...item, x2: next.x, y2: next.y };
	}

	moveActiveEndpointByPixels(dxPx: number, dyPx: number, options: { keepAngle?: boolean } = {}): boolean {
		if (this.isPositionLocked) return false;
		const active = this.activeEndpointEdit;
		if (!active) return false;
		const item = this.getItemById(active.itemId);
		if (!this.isLineLikeEndpointItem(item)) return false;

		const anchor = active.endpoint === 'start'
			? { x: item.x2, y: item.y2 }
			: { x: item.x1, y: item.y1 };
		const endpoint = active.endpoint === 'start'
			? { x: item.x1, y: item.y1 }
			: { x: item.x2, y: item.y2 };

		let nextPoint: PointN;
		if (options.keepAngle) {
			const { w, h } = this.getReferenceSizeForPixelMath();
			const ax = anchor.x * w;
			const ay = anchor.y * h;
			const ex = endpoint.x * w;
			const ey = endpoint.y * h;
			let vx = ex - ax;
			let vy = ey - ay;
			let len = Math.hypot(vx, vy);
			if (len < 0.0001) {
				vx = 1;
				vy = 0;
				len = 1;
			}
			const ux = vx / len;
			const uy = vy / len;
			const deltaLen = (Number.isFinite(dxPx) ? dxPx : 0) * ux + (Number.isFinite(dyPx) ? dyPx : 0) * uy;
			const nextLen = Math.max(1, len + deltaLen);
			nextPoint = {
				x: clamp01((ax + ux * nextLen) / w),
				y: clamp01((ay + uy * nextLen) / h)
			};
		} else {
			const delta = this.toNormDeltaFromPixels(dxPx, dyPx);
			nextPoint = {
				x: clamp01(endpoint.x + delta.dx),
				y: clamp01(endpoint.y + delta.dy)
			};
		}

		if (Math.abs(nextPoint.x - endpoint.x) < 0.0000001 && Math.abs(nextPoint.y - endpoint.y) < 0.0000001) {
			return false;
		}

		this.history.push(this.layers);
		const patched = this.patchLineLikeEndpoint(item, active.endpoint, nextPoint);
		this.patchItem(active.itemId, patched);
		this.endpointEdit = { itemId: active.itemId, endpoint: active.endpoint };
		return true;
	}

	adjustActiveEndpointLengthByPixels(deltaPx: number): boolean {
		if (this.isPositionLocked) return false;
		const active = this.activeEndpointEdit;
		if (!active) return false;
		const item = this.getItemById(active.itemId);
		if (!this.isLineLikeEndpointItem(item)) return false;
		const deltaLen = Number.isFinite(deltaPx) ? deltaPx : 0;
		if (Math.abs(deltaLen) < 0.0001) return false;

		const anchor = active.endpoint === 'start'
			? { x: item.x2, y: item.y2 }
			: { x: item.x1, y: item.y1 };
		const endpoint = active.endpoint === 'start'
			? { x: item.x1, y: item.y1 }
			: { x: item.x2, y: item.y2 };

		const { w, h } = this.getReferenceSizeForPixelMath();
		const ax = anchor.x * w;
		const ay = anchor.y * h;
		const ex = endpoint.x * w;
		const ey = endpoint.y * h;
		let vx = ex - ax;
		let vy = ey - ay;
		let len = Math.hypot(vx, vy);
		if (len < 0.0001) {
			vx = 1;
			vy = 0;
			len = 1;
		}
		const ux = vx / len;
		const uy = vy / len;
		const nextLen = Math.max(1, len + deltaLen);
		const nextPoint: PointN = {
			x: clamp01((ax + ux * nextLen) / w),
			y: clamp01((ay + uy * nextLen) / h)
		};

		if (Math.abs(nextPoint.x - endpoint.x) < 0.0000001 && Math.abs(nextPoint.y - endpoint.y) < 0.0000001) {
			return false;
		}

		this.history.push(this.layers);
		const patched = this.patchLineLikeEndpoint(item, active.endpoint, nextPoint);
		this.patchItem(active.itemId, patched);
		this.endpointEdit = { itemId: active.itemId, endpoint: active.endpoint };
		return true;
	}

	nudgeSelectedByPixels(dxPx: number, dyPx: number): boolean {
		const delta = this.toNormDeltaFromPixels(dxPx, dyPx);
		// 🔍 SEARCH: "drawing controller nudge trace" - logs normalized nudge inputs + selection/lock state
		// CRITICAL for next agent: temporary diagnostics to explain why arrow-key nudge is accepted or blocked.
		llog(
			'P3K',
			'NV',
			`tool=${this.activeTool}`,
			`T:NUD1 nudgeByPx dxPx=${dxPx} dyPx=${dyPx} dx=${delta.dx.toFixed(6)} dy=${delta.dy.toFixed(6)} sel=${this.selectedItemIds.length} areaSel=${this.selectionAreaSelected ? 1 : 0} isDrawing=${this.isDrawing ? 1 : 0} lock=${this.isPositionLocked ? 1 : 0}`
		);
		const changed = this.nudgeSelected(delta.dx, delta.dy);
		if (!changed) {
			llog('P3K', 'BLK', `tool=${this.activeTool}`, `T:NUD1 nudgeByPx blocked sel=${this.selectedItemIds.length} areaSel=${this.selectionAreaSelected ? 1 : 0} lock=${this.isPositionLocked ? 1 : 0}`);
		}
		return changed;
	}

	/** Selected rectangle size in image pixels. */
	get selectedRectSizePx(): { w: number; h: number } | null {
		const rect = this.selectedRectItem;
		if (!rect) return null;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return null;
		return {
			w: Math.max(1, Math.round(rect.w * this.imageNatW)),
			h: Math.max(1, Math.round(rect.h * this.imageNatH))
		};
	}

	/** Selected line bounding size in image pixels. */
	get selectedLineSizePx(): { w: number; h: number } | null {
		const line = this.selectedLineItem;
		if (!line) return null;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return null;
		return {
			w: Math.max(1, Math.round(Math.abs(line.x2 - line.x1) * this.imageNatW)),
			h: Math.max(1, Math.round(Math.abs(line.y2 - line.y1) * this.imageNatH))
		};
	}

	/** Selected line/arrow length in image pixels. */
	get selectedLineLengthPx(): number | null {
		const line = this.selectedLineLengthItem;
		if (!line) return null;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return null;
		// 🔍 SEARCH: "integer geometry policy" | "line length semantics"
		// CRITICAL for next agent:
		// 1) This getter rounds displayed length to integer px for UI/readouts.
		// 2) Rounding here does NOT imply endpoints are integer px or that raw Euclidean length is integer in model space.
		// 3) do-not-break rule: geometry mutation belongs in setters/update pipeline, not in derived display getters.
		const dxPx = (line.x2 - line.x1) * this.imageNatW;
		const dyPx = (line.y2 - line.y1) * this.imageNatH;
		return Math.max(1, Math.round(Math.hypot(dxPx, dyPx)));
	}

	// 🔍 SEARCH: "line length max by orientation" | "line length clamp" - axis-aware max length for line/arrow length input
	// CRITICAL for next agent:
	// 1) Horizontal lines clamp to image width.
	// 2) Vertical lines clamp to image height.
	// 3) Angled lines clamp to image diagonal sqrt(w*w + h*h).
	// 4) do-not-break rule: popup/manual setters must use this same clamp source.
	get selectedLineLengthMaxPx(): number | null {
		const line = this.selectedLineLengthItem;
		if (!line) return null;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return null;
		const imageW = Math.max(1, Math.round(this.imageNatW));
		const imageH = Math.max(1, Math.round(this.imageNatH));
		const dxPx = Math.abs((line.x2 - line.x1) * imageW);
		const dyPx = Math.abs((line.y2 - line.y1) * imageH);
		const AXIS_EPS_PX = 0.5;
		if (dyPx <= AXIS_EPS_PX) return imageW;
		if (dxPx <= AXIS_EPS_PX) return imageH;
		return Math.max(1, Math.round(Math.hypot(imageW, imageH)));
	}

	/** Selected line/arrow length in display pixels (matches on-canvas chip in pixel mode). */
	get selectedLineLengthDisplayPx(): number | null {
		const line = this.selectedLineLengthItem;
		if (!line) return null;
		const dw = this.displayW > 0 ? this.displayW : this.imageNatW;
		const dh = this.displayH > 0 ? this.displayH : this.imageNatH;
		if (dw <= 0 || dh <= 0) return null;
		const dxPx = (line.x2 - line.x1) * dw;
		const dyPx = (line.y2 - line.y1) * dh;
		return Math.max(1, Math.round(Math.hypot(dxPx, dyPx)));
	}

	/** Set selected rectangle size in image pixels (top-left anchored). */
	setSelectedRectSizePx(widthPx: number, heightPx: number): boolean {
		if (this.isPropertyLocked) return false;
		const rect = this.selectedRectItem;
		if (!rect) return false;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return false;
		const nextW = Math.max(1, Math.round(Number.isFinite(widthPx) ? widthPx : 1));
		const nextH = Math.max(1, Math.round(Number.isFinite(heightPx) ? heightPx : 1));
		const w = clamp01(nextW / this.imageNatW);
		const h = clamp01(nextH / this.imageNatH);
		if (Math.abs(rect.w - w) < 0.000001 && Math.abs(rect.h - h) < 0.000001) return false;
		this.history.push(this.layers);
		this.patchItem(rect.id, { ...rect, w, h });
		return true;
	}

	/** Set selected rectangle size in image pixels while preserving current bottom edge. */
	setSelectedRectSizePxKeepBottom(widthPx: number, heightPx: number): boolean {
		if (this.isPropertyLocked) return false;
		const rect = this.selectedRectItem;
		if (!rect) return false;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return false;
		const nextW = Math.max(1, Math.round(Number.isFinite(widthPx) ? widthPx : 1));
		const nextH = Math.max(1, Math.round(Number.isFinite(heightPx) ? heightPx : 1));
		const w = clamp01(nextW / this.imageNatW);
		const h = clamp01(nextH / this.imageNatH);
		const bottom = clamp01(rect.y + rect.h);
		let y = bottom - h;
		if (y < 0) y = 0;
		if (y + h > 1) y = Math.max(0, 1 - h);
		if (Math.abs(rect.w - w) < 0.000001 && Math.abs(rect.h - h) < 0.000001 && Math.abs(rect.y - y) < 0.000001) return false;
		this.history.push(this.layers);
		this.patchItem(rect.id, { ...rect, w, h, y });
		return true;
	}

	/** Set selected ellipse bounding size in image pixels while preserving current bottom edge. */
	setSelectedEllipseSizePxKeepBottom(widthPx: number, heightPx: number): boolean {
		if (this.isPropertyLocked) return false;
		const ellipse = this.selectedEllipseItem;
		if (!ellipse) return false;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return false;
		const nextW = Math.max(1, Math.round(Number.isFinite(widthPx) ? widthPx : 1));
		const nextH = Math.max(1, Math.round(Number.isFinite(heightPx) ? heightPx : 1));
		const rx = Math.max(0.0005, clamp01((nextW / this.imageNatW) / 2));
		const ry = Math.max(0.0005, clamp01((nextH / this.imageNatH) / 2));
		const bottom = clamp01(ellipse.cy + ellipse.ry);
		let cy = bottom - ry;
		if (cy - ry < 0) cy = ry;
		if (cy + ry > 1) cy = Math.max(ry, 1 - ry);
		if (Math.abs(ellipse.rx - rx) < 0.000001 && Math.abs(ellipse.ry - ry) < 0.000001 && Math.abs(ellipse.cy - cy) < 0.000001) return false;
		this.history.push(this.layers);
		this.patchItem(ellipse.id, { ...ellipse, rx, ry, cy });
		return true;
	}

	/** Set selected line bounding size in image pixels while keeping x1,y1 anchored. */
	setSelectedLineSizePx(widthPx: number, heightPx: number): boolean {
		if (this.isPropertyLocked) return false;
		const line = this.selectedLineItem;
		if (!line) return false;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return false;
		const nextW = Math.max(1, Math.round(Number.isFinite(widthPx) ? widthPx : 1));
		const nextH = Math.max(1, Math.round(Number.isFinite(heightPx) ? heightPx : 1));
		const signX = line.x2 >= line.x1 ? 1 : -1;
		const signY = line.y2 >= line.y1 ? 1 : -1;
		const x2 = clamp01(line.x1 + signX * (nextW / this.imageNatW));
		const y2 = clamp01(line.y1 + signY * (nextH / this.imageNatH));
		if (Math.abs(line.x2 - x2) < 0.000001 && Math.abs(line.y2 - y2) < 0.000001) return false;
		this.history.push(this.layers);
		this.patchItem(line.id, { ...line, x2, y2 });
		return true;
	}

	/** Set selected line/arrow length in image pixels while preserving anchor and direction. */
	setSelectedLineLengthPx(lengthPx: number): boolean {
		if (this.isPropertyLocked) return false;
		const line = this.selectedLineLengthItem;
		if (!line) return false;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return false;
		const requestedLen = Math.round(Number.isFinite(lengthPx) ? lengthPx : 1);
		const maxLen = Math.max(1, Math.min(99999, Math.round(this.selectedLineLengthMaxPx ?? 99999)));
		const nextLen = Math.max(1, Math.min(maxLen, requestedLen));

		let vx = (line.x2 - line.x1) * this.imageNatW;
		let vy = (line.y2 - line.y1) * this.imageNatH;
		let curLen = Math.hypot(vx, vy);
		if (curLen < 0.000001) {
			vx = 1;
			vy = 0;
			curLen = 1;
		}

		const scale = nextLen / curLen;
		const x2 = clamp01(line.x1 + (vx * scale) / this.imageNatW);
		const y2 = clamp01(line.y1 + (vy * scale) / this.imageNatH);
		if (Math.abs(line.x2 - x2) < 0.000001 && Math.abs(line.y2 - y2) < 0.000001) return false;

		this.history.push(this.layers);
		this.patchItem(line.id, { ...line, x2, y2 });
		return true;
	}

	/** Set selected line/arrow length in display pixels while preserving anchor and direction. */
	setSelectedLineLengthDisplayPx(lengthPx: number): boolean {
		if (this.isPropertyLocked) return false;
		const line = this.selectedLineLengthItem;
		if (!line) return false;
		const dw = this.displayW > 0 ? this.displayW : this.imageNatW;
		const dh = this.displayH > 0 ? this.displayH : this.imageNatH;
		if (dw <= 0 || dh <= 0) return false;
		const nextLen = Math.max(1, Math.round(Number.isFinite(lengthPx) ? lengthPx : 1));

		let vx = (line.x2 - line.x1) * dw;
		let vy = (line.y2 - line.y1) * dh;
		let curLen = Math.hypot(vx, vy);
		if (curLen < 0.000001) {
			vx = 1;
			vy = 0;
			curLen = 1;
		}

		const scale = nextLen / curLen;
		const x2 = clamp01(line.x1 + (vx * scale) / dw);
		const y2 = clamp01(line.y1 + (vy * scale) / dh);
		if (Math.abs(line.x2 - x2) < 0.000001 && Math.abs(line.y2 - y2) < 0.000001) return false;

		this.history.push(this.layers);
		this.patchItem(line.id, { ...line, x2, y2 });
		return true;
	}

	/** All currently selected items. */
	get selectedItems(): DrawingItem[] {
		return this.selectedItemIds
			.map((id) => this.getItemById(id))
			.filter((it): it is DrawingItem => it !== null);
	}

	/** Whether an item is in the current selection. */
	isSelected(id: string): boolean {
		return this.selectedItemIds.includes(id);
	}

	selectAt(point: PointN): string | null {
		const id = this.hitTopItemId(point);
		this.selectedItemIds = id ? [id] : [];
		if (this.temporaryCrossToolEdit?.itemId !== id) this.exitTemporaryCrossToolEditMode();
		if (!id || this.endpointEdit?.itemId !== id) this.endpointEdit = null;
		this.shapeGeometryEditItemId = null;
		if (!id || this.shapeContinuation?.itemId !== id) this.shapeContinuation = null;
		return id;
	}

	clearSelection(): void {
		const shouldArmLineReselect = this.activeTool === 'line' && this.selectedItemIds.length > 0;
		this.exitTemporaryCrossToolEditMode();
		this.selectedItemIds = [];
		this.endpointEdit = null;
		this.shapeGeometryEditItemId = null;
		this.shapeContinuation = null;
		this.setActiveAreaSelection(null);
		this.selectionAreaSelected = false;
		this.selectionInteraction = { mode: 'none' };
		this.lineReselectAfterEscapeArmed = shouldArmLineReselect;
	}

	/** Sync toolbar stroke/fill colors to match the selected item. */
	private syncColorsFromItem(id: string): void {
		const item = this.getItemById(id);
		if (!item || item.type === 'group') return;
		this.strokeColor = item.color;
		if ('fillColor' in item && typeof item.fillColor === 'string') {
			this.fillColor = item.fillColor;
		}
		if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon') {
			this.strokeAlign = item.strokeAlign ?? 'center';
		}
		if (item.type === 'rect') {
			this.rectShadowCell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
			this.cornerRadius = Math.max(0, Math.min(50, Math.round((item.cornerRadius ?? 0) * 100)));
		}
		// 🕐 CHANGED: 2026-06-15 — sync rectShadowCell from selected ellipse/polygon
		// 🔍 SEARCH: "syncColorsFromItem ellipse polygon shadow" - restore shadow direction when selecting ellipse or polygon
		if (item.type === 'ellipse') {
			this.rectShadowCell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
		}
		if (item.type === 'polygon') {
			this.rectShadowCell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
			this.cornerRadius = Math.max(0, Math.min(50, Math.round((item.cornerRadius ?? 0) * 100)));
			this.polygonSides = Math.max(3, Math.min(24, Math.round(item.sides || 6)));
		}
		if (item.type === 'line') {
			this.rectShadowCell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
			this.lineEndShape = item.endShape === 'round' ? 'round' : 'flat';
		}
		// 🕐 CHANGED: 2026-06-15 — sync rectShadowCell from selected arrow
		// 🔍 SEARCH: "syncColorsFromItem arrow shadow" - restore shadow direction when selecting arrow
		if (item.type === 'arrow') {
			this.rectShadowCell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
		}
	}

	/** Patch an item in whichever layer contains it. Cross-layer safe. */
	private patchItem(itemId: string, nextItem: DrawingItem): void {
		if (!this.canMutateOnScreenEditPlane) return;
		for (let li = 0; li < this.layers.length; li++) {
			const idx = this.layers[li].items.findIndex(it => it.id === itemId);
			if (idx >= 0) {
				const newItems = [...this.layers[li].items];
				newItems[idx] = nextItem;
				this.layers[li] = { ...this.layers[li], items: newItems };
				this.refreshLinkedAutoDimensionsForItem(itemId);
				return;
			}
		}
	}

	/** Apply a mapping function to selected items across all layers. */
	private mapSelectedItemsInLayers(mapper: (it: DrawingItem) => DrawingItem): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const idSet = new Set(this.selectedItemIds);
		if (idSet.size === 0) return;
		const changedIds = new Set<string>();
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => idSet.has(it.id))) return l;
			return {
				...l,
				items: l.items.map(it => {
					if (!idSet.has(it.id)) return it;
					const next = mapper(it);
					if (next !== it) changedIds.add(it.id);
					return next;
				})
			};
		});
		for (const id of changedIds) this.refreshLinkedAutoDimensionsForItem(id);
	}

	/** Update a single item's stroke color by id across all layers (respects layer lock). */
	setItemColor(itemId: string, color: string): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		const nextColor = (color || '').trim();
		if (!nextColor) return false;
		let changed = false;
		this.layers = this.layers.map((layer) => {
			const idx = layer.items.findIndex((it) => it.id === itemId);
			if (idx < 0) return layer;
			if (layer.locked) return layer;
			const item = layer.items[idx];
			if (item.type === 'group' || item.color === nextColor) return layer;
			this.history.push(this.layers);
			const items = [...layer.items];
			items[idx] = { ...item, color: nextColor };
			changed = true;
			return { ...layer, items };
		});
		if (changed) {
			if (this.selectedItemIds.includes(itemId)) {
				this.strokeColor = nextColor;
				this.savePrefs();
			}
			return true;
		}
		return false;
	}

	/** Get endpoint {x2,y2} of the most recently committed line or arrow. */
	private getLastLineEndpoint(): PointN | null {
		for (let i = this.items.length - 1; i >= 0; i--) {
			const it = this.items[i];
			if (it.type === 'line' || it.type === 'arrow') return { x: it.x2, y: it.y2 };
		}
		return null;
	}

	/** Get the most recently committed line or arrow item. */
	private getLastLine(): (DrawingItem & { x1: number; y1: number; x2: number; y2: number }) | null {
		for (let i = this.items.length - 1; i >= 0; i--) {
			const it = this.items[i];
			if (it.type === 'line' || it.type === 'arrow') return it;
		}
		return null;
	}

	private asLineLikeForChain(item: DrawingItem | null): (LineItem | ArrowItem) | null {
		if (!item) return null;
		return item.type === 'line' || item.type === 'arrow' ? item : null;
	}

	private logChainLineGeometry(item: LineItem | ArrowItem, lineNo: number, phase: 'seed' | 'commit'): void {
		const { w, h } = this.getReferenceSizeForPixelMath();
		const displayW = this.displayW > 0 ? this.displayW : w;
		const displayH = this.displayH > 0 ? this.displayH : h;
		const scaleX = displayW / Math.max(1, w);
		const scaleY = displayH / Math.max(1, h);
		const x1 = item.x1 * w;
		const y1 = item.y1 * h;
		const x2 = item.x2 * w;
		const y2 = item.y2 * h;
		const half = Math.max(0, item.width * 0.5);
		const dx = x2 - x1;
		const dy = y2 - y1;
		const isVertical = Math.abs(dy) > Math.abs(dx);
		const prev = lineNo > 1
			? this.asLineLikeForChain(this.getItemById(this.chainLineIds[lineNo - 2] ?? null))
			: null;

		let outsideEdge = 'outsideEdge=n/a';
		if (isVertical) {
			const centerX = (x1 + x2) * 0.5;
			let dirX = Math.sign(dx);
			if (dirX === 0 && lineNo > 1) {
				const prev = this.asLineLikeForChain(this.getItemById(this.chainLineIds[lineNo - 2] ?? null));
				if (prev) dirX = Math.sign(prev.x2 - prev.x1);
			}
			if (dirX === 0) dirX = 1;
			const outsideXDoc = centerX + dirX * half;
			const outsideXDisplay = outsideXDoc * scaleX;
			const prevDeltaDoc = prev ? outsideXDoc - (prev.x2 * w) : null;
			const prevDeltaDisplay = prev ? outsideXDisplay - (prev.x2 * w * scaleX) : null;
			const prevDelta = prev
				? ` prevEdgeDeltaXDoc=${prevDeltaDoc!.toFixed(2)} prevEdgeDeltaXDisplay=${prevDeltaDisplay!.toFixed(2)}`
				: '';
			outsideEdge = `outsideEdge.xDoc=${outsideXDoc.toFixed(2)} center.xDoc=${centerX.toFixed(2)} halfDoc=${half.toFixed(2)}${prevDelta}`;
		} else {
			const centerY = (y1 + y2) * 0.5;
			let dirY = Math.sign(dy);
			if (dirY === 0 && lineNo > 1) {
				const prev = this.asLineLikeForChain(this.getItemById(this.chainLineIds[lineNo - 2] ?? null));
				if (prev) dirY = Math.sign(prev.y2 - prev.y1);
			}
			if (dirY === 0) dirY = 1;
			const outsideYDoc = centerY + dirY * half;
			const outsideYDisplay = outsideYDoc * scaleY;
			const prevDeltaDoc = prev ? outsideYDoc - (prev.y2 * h) : null;
			const prevDeltaDisplay = prev ? outsideYDisplay - (prev.y2 * h * scaleY) : null;
			const prevDelta = prev
				? ` prevEdgeDeltaYDoc=${prevDeltaDoc!.toFixed(2)} prevEdgeDeltaYDisplay=${prevDeltaDisplay!.toFixed(2)}`
				: '';
			outsideEdge = `outsideEdge.yDoc=${outsideYDoc.toFixed(2)} center.yDoc=${centerY.toFixed(2)} halfDoc=${half.toFixed(2)}${prevDelta}`;
		}

	}

	/** Detect if chained points form an axis-aligned rectangle (4 lines, ~90° corners). */
	private isChainRectangle(lineIds: string[]): boolean {
		if (!this.chainStartPoint || lineIds.length !== 4) return false;
		const points = this.buildLoopPointsFromChain(lineIds, this.chainStartPoint);
		if (!points || points.length !== 4) return false;
		return isNearlyAxisAlignedLoop(points);
	}

	private createLineLikeDraftAt(point: PointN): LineItem | ArrowItem | null {
		if (this.activeTool === 'line' || this.activeTool === 'rect') {
			const lineDraft = startLineDraft(point, this.styleState);
			return this.lineStyle !== 'solid'
				? { ...lineDraft, dash: this.lineStyle }
				: lineDraft;
		}
		if (this.activeTool === 'dashed-line') {
			return { ...startLineDraft(point, this.styleState), dash: 'dashed' };
		}
		if (this.activeTool === 'double-arrow') {
			return { ...startArrowDraft(point, this.styleState), startHead: true };
		}
		if (this.activeTool === 'arrow') {
			return startArrowDraft(point, this.styleState);
		}
		return null;
	}

	private isLineLikeDrawTool(tool: DrawingTool = this.activeTool): boolean {
		return tool === 'line' || tool === 'dashed-line' || tool === 'arrow' || tool === 'double-arrow';
	}

	private hasCommittedLineChain(): boolean {
		return this.chainCommittedLineIds.length > 0 && this.chainLineIds.length > 0;
	}

	private resolveLineBodySelectionTargetIdAtPoint(point: PointN): string | null {
		const target = this.resolveSelectionClickTargetAtPoint(point, false);
		if (target.kind !== 'edge' || !target.itemId) return null;
		const item = this.getItemById(target.itemId);
		if (!item || (item.type !== 'line' && item.type !== 'arrow')) return null;
		return item.id;
	}

	private beginLineLikeContinuationFromEndpoint(candidate: LineContinuationEndpointCandidate, modifiers: DrawModifiers = {}): boolean {
		this.shapeContinuation = null;
		this.endpointEdit = null;
		this.selectionInteraction = { mode: 'none' };
		if (this.activeTool === 'wall') {
			this.selectedItemIds = [candidate.itemId];
			this.syncColorsFromItem(candidate.itemId);
			this.commitWallPoint(candidate.point, modifiers);
			return true;
		}

		const sourceItem = this.getItemById(candidate.itemId);
		this.selectedItemIds = [];
		this.syncColorsFromItem(candidate.itemId);
		this.chainClosePrompt = null;
		this.chainSegmentCenterStart = { x: candidate.point.x, y: candidate.point.y };
		this.chainOffsetLogBucket = null;
		this.chainOffsetLoggedForSegment = false;
		if (candidate.oppositePoint) {
			const sourceLineLike = sourceItem && (sourceItem.type === 'line' || sourceItem.type === 'arrow') ? sourceItem : null;
			const lastChainId = this.chainLineIds.length > 0 ? this.chainLineIds[this.chainLineIds.length - 1] : null;
			const continueExistingChain = !!sourceLineLike && !!lastChainId && lastChainId === sourceLineLike.id && !!this.chainStartPoint;
			if (!continueExistingChain) {
				this.chainStartPoint = { x: candidate.oppositePoint.x, y: candidate.oppositePoint.y };
				if (sourceLineLike) {
					this.chainLineIds = [sourceLineLike.id];
					this.chainCommittedLineIds = [sourceLineLike.id];
					this.logChainLineGeometry(sourceLineLike, 1, 'seed');
				} else {
					this.chainLineIds = [];
					this.chainCommittedLineIds = [];
				}
			}
		} else {
			this.chainStartPoint = null;
			this.chainLineIds = [];
			this.chainCommittedLineIds = [];
		}
		this.draftItem = this.createLineLikeDraftAt(candidate.point);
		this.isDrawing = !!this.draftItem;
		return this.isDrawing;
	}

	private clearActiveLineChainDraft(): void {
		this.releaseTemporaryLineAltSnapOverride();
		this._extendCandidate = null;
		this.smartGuides.clear();
		this.offsetDraft = null;
		this.offsetPreviewDistancePx = null;
		this.draftItem = null;
		this.isDrawing = false;
		this.lastCommitAutoClosedLoop = false;
		this.resetChain();
	}

	private getRemovableCommittedChainLineIds(): string[] {
		if (this.chainCommittedLineIds.length === 0) return [];
		const removable = new Set(this.chainCommittedLineIds);
		return this.chainLineIds.filter((id) => removable.has(id));
	}

	private resetChain(): void {
		this.chainStartPoint = null;
		this.chainLineIds = [];
		this.chainCommittedLineIds = [];
		this.chainClosePrompt = null;
		this.closeLoopPreview = null;
		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
		this.chainSegmentCenterStart = null;
		this.chainOffsetLogBucket = null;
		this.chainOffsetLoggedForSegment = false;
	}

	isLineChainDraftActive(): boolean {
		return !!this.draftItem && (this.draftItem.type === 'line' || this.draftItem.type === 'arrow');
	}

	hasActiveLineChain(): boolean {
		return this.isLineChainDraftActive() || this.hasCommittedLineChain();
	}

	discardActiveLineDraft(): boolean {
		if (!this.isLineChainDraftActive()) return false;
		this.releaseTemporaryLineAltSnapOverride();
		this._extendCandidate = null;
		this.smartGuides.clear();
		this.offsetDraft = null;
		this.offsetPreviewDistancePx = null;
		this.draftItem = null;
		this.isDrawing = false;
		this.closeLoopPreview = null;
		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
		this.chainSegmentCenterStart = null;
		this.chainOffsetLogBucket = null;
		this.chainOffsetLoggedForSegment = false;
		this.lastCommitAutoClosedLoop = false;
		if (!this.hasCommittedLineChain()) this.resetChain();
		return true;
	}

	finishActiveLineChain(): boolean {
		if (!this.isEnabled || !this.hasActiveLineChain()) return false;
		const draft = this.draftItem;
		if (draft && (draft.type === 'line' || draft.type === 'arrow') && !this.isItemTooSmall(draft)) {
			this.commitDraw();
		}
		else if (this.isLineChainDraftActive()) {
			this.discardActiveLineDraft();
		}
		this.resetChain();
		this.closeLoopPreview = null;
		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
		return true;
	}

	finishLineLikeEditMode(): boolean {
		if (!this.isEnabled || !this.isLineLikeDrawTool()) return false;
		if (this.hasActiveLineChain() || this.isDrawing) return false;

		const selectedId = this.selectedItemIds.length === 1 ? this.selectedItemIds[0] : null;
		const selectedItem = selectedId ? this.getItemById(selectedId) : null;
		const hasSelectedLineLikeItem = !!selectedItem && this.isLineLikeEndpointItem(selectedItem);
		const temporarySession = this.temporaryCrossToolEdit?.sourceTool === this.activeTool
			? this.temporaryCrossToolEdit
			: null;
		if (!hasSelectedLineLikeItem && !temporarySession) return false;

		this.temporaryCrossToolEdit = null;
		this.selectedItemIds = [];
		this.endpointEdit = null;
		this.shapeGeometryEditItemId = null;
		this.shapeContinuation = null;
		this.setActiveAreaSelection(null);
		this.selectionAreaSelected = false;
		this.selectionInteraction = { mode: 'none' };
		this.lineReselectAfterEscapeArmed = false;
		return true;
	}

	removeLastCommittedLineChainSegment(): boolean {
		if (!this.isEnabled || !this.canMutateOnScreenEditPlane) return false;
		if (this.isLineChainDraftActive()) this.discardActiveLineDraft();
		const removableIds = this.getRemovableCommittedChainLineIds();
		if (removableIds.length === 0) return false;

		const removeId = removableIds[removableIds.length - 1];
		const removeItem = this.getItemById(removeId);
		if (!removeItem || (removeItem.type !== 'line' && removeItem.type !== 'arrow')) return false;

		this.history.push(this.layers);
		this.layers = this.layers.map((layer) => {
			const filtered = layer.items.filter((item) => item.id !== removeId);
			return filtered.length !== layer.items.length ? { ...layer, items: filtered } : layer;
		});

		this.chainLineIds = this.chainLineIds.filter((id) => id !== removeId);
		this.chainCommittedLineIds = this.chainCommittedLineIds.filter((id) => id !== removeId);
		this.chainClosePrompt = null;
		this.closeLoopPreview = null;
		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
		this.lastCommitAutoClosedLoop = false;
		this._extendCandidate = null;
		this.offsetDraft = null;
		this.offsetPreviewDistancePx = null;
		this.draftItem = null;
		this.isDrawing = false;
		this.chainSegmentCenterStart = null;
		const lastRemainingId = this.chainLineIds[this.chainLineIds.length - 1] ?? null;
		if (!lastRemainingId || !this.hasCommittedLineChain()) {
			this.resetChain();
			this.selectedItemIds = [];
			return true;
		}
		const lastRemainingItem = this.getItemById(lastRemainingId);
		if (lastRemainingItem && (lastRemainingItem.type === 'line' || lastRemainingItem.type === 'arrow')) {
			this.lastLineEndpoint = { x: lastRemainingItem.x2, y: lastRemainingItem.y2 };
		}
		this.selectedItemIds = [];
		return true;
	}

	private buildLoopPointsFromChain(lineIds: string[], closePoint: PointN): PointN[] | null {
		// 🔍 SEARCH: "canonical face loop builder" - width-independent loop extraction for face creation
		// CRITICAL: 1) Canonical geometry only. 2) Rendering stroke width/join/cap must not alter returned points.
		return buildFaceLoopPointsFromChain(this.items, lineIds, closePoint);
	}

	private createFaceFromLoopPoints(points: PointN[], source: LineItem | ArrowItem): PolygonItem | null {
		if (points.length < 3) return null;
		const xs = points.map((p) => p.x);
		const ys = points.map((p) => p.y);
		const minX = Math.min(...xs);
		const maxX = Math.max(...xs);
		const minY = Math.min(...ys);
		const maxY = Math.max(...ys);
		const cx = (minX + maxX) * 0.5;
		const cy = (minY + maxY) * 0.5;
		const r = points.reduce((acc, p) => Math.max(acc, Math.hypot(p.x - cx, p.y - cy)), 0);
		const fallbackFill = '#60a5fa33';
		const fillColor = this.fillEnabled ? (this.fillColor || fallbackFill) : fallbackFill;
		const face: PolygonItem = {
			id: createId('room-face'),
			type: 'polygon',
			color: source.color,
			width: source.width,
			opacity: source.opacity,
			createdAt: Date.now(),
			cx,
			cy,
			r: Math.max(0.001, r),
			sides: Math.max(3, points.length),
			rotation: 0,
			points,
			cornerRadius: 0,
			filled: true,
			fillColor,
			dash: 'solid'
		};
		return this.is3DViewing ? (this.withEnsuredFlatDepth(face) as PolygonItem) : face;
	}

	private maybeAutoCreateFaceFromClosedLoop(lineIds: string[], closePoint: PointN, source: LineItem | ArrowItem): boolean {
		if (this.activeTool !== 'line') return false;
		const points = this.buildLoopPointsFromChain(lineIds, closePoint);
		if (!points) return false;
		const face = this.createFaceFromLoopPoints(points, source);
		if (!face) return false;
		
		// Fill it and set fill colors, then add to items
		const defaultFill = this.fillColor && this.fillColor !== '#00000000' ? this.fillColor : '#E5E5E5';
		const filledFace = { ...face, filled: true, fillColor: defaultFill, fillEnabled: true } as PolygonItem;
		this.items = [...this.items, filledFace];
		
		// Select all sides and the face
		this.selectedItemIds = [...lineIds, filledFace.id];
		return true;
	}

	private replaceClosedChainWithJoinedShape(lineIds: string[]): StrokeItem | null {
		const idSet = new Set(lineIds);
		const chainItems: Array<LineItem | ArrowItem> = [];
		for (const id of lineIds) {
			const item = this.items.find((it) => it.id === id);
			if (item && (item.type === 'line' || item.type === 'arrow')) chainItems.push(item);
		}
		if (chainItems.length < 3) return null;

		const points: PointN[] = [];
		for (const item of chainItems) {
			if (points.length === 0) points.push({ x: item.x1, y: item.y1 });
			points.push({ x: item.x2, y: item.y2 });
		}

		const first = chainItems[0];
		const shape: StrokeItem = {
			id: createId(),
			type: 'stroke',
			color: first.color,
			width: first.width,
			opacity: first.opacity,
			createdAt: Date.now(),
			points,
			closed: true
		};
		const committed = this.is3DViewing ? (this.withEnsuredFlatDepth(shape) as StrokeItem) : shape;
		this.items = [...this.items.filter((it) => !idSet.has(it.id)), committed];
		this.selectedItemIds = [committed.id];
		return committed;
	}

	private resetWallChain(): void {
		this.wallChainStartPoint = null;
		this.wallChainLoopStartPoint = null;
		this.wallChainSegmentIds = [];
		this.closeLoopPreview = null;
		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
		if (this.draftItem?.type === 'wall') this.draftItem = null;
	}

	// 🔍 SEARCH: "wall snap parity" | "double-line close assist" - wall/double-line must mirror line smart snap before commit.
	// CRITICAL for next agent:
	// 1) Smart snap order stays: geometry/grid/guides -> angle lock / step snap -> axis assist fallback.
	// 2) wallSnap90 is an extra wall-specific H/V lock, not a replacement for normal line-like snapping.
	// 3) do-not-break rule: Alt / disable-all-snap still bypasses assist snapping.
	private resolveWallDraftEndpoint(rawPoint: PointN, startPoint: PointN, modifiers: DrawModifiers = {}): PointN {
		const disableAllSnap = this.getDisableAllSnap();
		let smartPoint = this.resolvePointBySnapPriority(rawPoint, {
			referenceGeometry: this.precisionSnapEnabled,
			guides: true,
			grid: true,
			pixel: false
		});
		const continuation = (disableAllSnap || modifiers.alt)
			? null
			: this.getLineContinuationEndpointAtPoint(rawPoint, this.getLineEndpointToleranceNorm());
		if (continuation) smartPoint = continuation.point;

		let end = smartPoint;
		if (!disableAllSnap && (this.wallSnap90 || this.angleLockEnabled)) {
			end = constrainAngle90(startPoint, smartPoint);
		} else if (!disableAllSnap && (this.angleSnapStep > 0 || !!modifiers.shift || this.snapEnabled)) {
			const step = this.angleSnapStep > 0 ? this.angleSnapStep : (!!modifiers.shift ? 15 : 45);
			end = constrainAngleN(startPoint, smartPoint, step);
		} else {
			end = (disableAllSnap || modifiers.alt) ? smartPoint : this.applyLineAxisAssist(startPoint, smartPoint);
		}

		return {
			x: clamp01(end.x),
			y: clamp01(end.y)
		};
	}

	// 🔍 SEARCH: "wall loop close preview" | "double-line chain snap" - wall chains reuse the line close-preview UX.
	// CRITICAL for next agent:
	// 1) After 2 committed wall segments, preview may axis-snap or full-snap back to the first wall-chain point.
	// 2) Closed wall chains must land exactly on wallChainLoopStartPoint.
	// 3) do-not-break rule: clearing wall chain must also clear these preview flags.
	private applyWallLoopCloseAssist(endPoint: PointN): PointN {
		const loopStart = this.wallChainLoopStartPoint;
		if (loopStart && this.wallChainSegmentIds.length >= 2) {
			const SNAP = Math.max(this.getLineEndpointToleranceNorm(), 0.001);
			const SNAP_RELEASE = Math.max(SNAP * 1.6, SNAP + 0.001);
			const dx = Math.abs(endPoint.x - loopStart.x);
			const dy = Math.abs(endPoint.y - loopStart.y);
			const dist = Math.hypot(dx, dy);

			if (!this.isChainSnapping && dist < SNAP) {
				this.isChainSnapping = true;
			} else if (this.isChainSnapping && dist > SNAP_RELEASE) {
				this.isChainSnapping = false;
			}

			if (this.isChainSnapping) {
				this.isChainAxisSnap = true;
				this.closeLoopPreview = { x: loopStart.x, y: loopStart.y };
				return { x: loopStart.x, y: loopStart.y };
			}

			let snappedX = endPoint.x;
			let snappedY = endPoint.y;
			if (dx < SNAP) snappedX = loopStart.x;
			if (dy < SNAP) snappedY = loopStart.y;
			const didSnap = snappedX !== endPoint.x || snappedY !== endPoint.y;
			this.isChainAxisSnap = didSnap;
			this.closeLoopPreview = didSnap ? { x: loopStart.x, y: loopStart.y } : null;
			return { x: clamp01(snappedX), y: clamp01(snappedY) };
		}

		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
		this.closeLoopPreview = null;
		return {
			x: clamp01(endPoint.x),
			y: clamp01(endPoint.y)
		};
	}

	private resolveSelectionSetMode(modifiers: DrawModifiers): SelectionSetMode {
		const add = !!modifiers.shift;
		const sub = !!modifiers.alt;
		if (add && sub) return 'intersect';
		if (add) return 'add';
		if (sub) return 'subtract';
		return 'replace';
	}

	private applySelectionSetMode(mode: SelectionSetMode, hits: string[], base: string[]): string[] {
		const hitSet = new Set(hits);
		if (mode === 'replace') return hits;
		if (mode === 'add') return [...base, ...hits.filter((id) => !base.includes(id))];
		if (mode === 'subtract') return base.filter((id) => !hitSet.has(id));
		return base.filter((id) => hitSet.has(id));
	}

	private isGeometryEdgeItem(item: DrawingItem): boolean {
		return (
			item.type === 'line' ||
			item.type === 'arrow' ||
			item.type === 'wall' ||
			item.type === 'stroke' ||
			item.type === 'pen' ||
			item.type === 'bezier' ||
			item.type === 'ruler' ||
			item.type === 'measure'
		);
	}

	private isGeometryFaceItem(item: DrawingItem): boolean {
		return item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon';
	}

	private isGeometrySelectableItem(item: DrawingItem): boolean {
		return this.isGeometryEdgeItem(item) || this.isGeometryFaceItem(item);
	}

	private hasSegmentEndpoints(item: DrawingItem): item is DrawingItem & { x1: number; y1: number; x2: number; y2: number } {
		return item.type === 'line' || item.type === 'arrow' || item.type === 'wall' || item.type === 'ruler' || item.type === 'measure';
	}

	private geometrySelectionToleranceNorm(): number {
		const displayShort = Math.min(this.displayW > 0 ? this.displayW : 1200, this.displayH > 0 ? this.displayH : 1200);
		const pxTol = Math.max(8, this.getLineEndpointTolerancePx() * 1.5);
		return Math.max(this.defaultHitRadiusNorm(), pxTol / Math.max(1, displayShort));
	}

	private boundsOverlapWithPad(a: ItemBounds, b: ItemBounds, pad: number): boolean {
		return !(
			a.maxX + pad < b.minX ||
			a.minX - pad > b.maxX ||
			a.maxY + pad < b.minY ||
			a.minY - pad > b.maxY
		);
	}

	private areGeometryItemsConnected(a: DrawingItem, b: DrawingItem, pad: number): boolean {
		if (a.id === b.id) return true;
		if (!this.isGeometrySelectableItem(a) || !this.isGeometrySelectableItem(b)) return false;

		if (this.hasSegmentEndpoints(a) && this.hasSegmentEndpoints(b)) {
			const endpointsA = [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }];
			const endpointsB = [{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }];
			for (const ea of endpointsA) {
				for (const eb of endpointsB) {
					if (Math.hypot(ea.x - eb.x, ea.y - eb.y) <= pad) return true;
				}
			}
		}

		const aBounds = getItemBounds(a);
		const bBounds = getItemBounds(b);
		return this.boundsOverlapWithPad(aBounds, bBounds, pad);
	}

	// 🔍 SEARCH: "edge endpoint connected only" - strict endpoint connectivity for double-click edge grouping
	// CRITICAL: 1) Segment edges are connected only when any endpoints are within tolerance. 2) No bounds-overlap fallback here.
	private areSegmentEdgesEndpointConnected(a: DrawingItem, b: DrawingItem, pad: number): boolean {
		if (a.id === b.id) return true;
		if (!this.hasSegmentEndpoints(a) || !this.hasSegmentEndpoints(b)) return false;
		const endpointsA = [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }];
		const endpointsB = [{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }];
		for (const ea of endpointsA) {
			for (const eb of endpointsB) {
				if (Math.hypot(ea.x - eb.x, ea.y - eb.y) <= pad) return true;
			}
		}
		return false;
	}

	private isEdgeConnectedToPolylineFace(edge: DrawingItem, face: DrawingItem, pad: number): boolean {
		if (!this.hasSegmentEndpoints(edge)) return false;
		if (!this.isPolylineFacePolygon(face)) return false;
		const points = (face as PolygonItem).points;
		if (!Array.isArray(points) || points.length < 3) return false;
		const endpoints = [{ x: edge.x1, y: edge.y1 }, { x: edge.x2, y: edge.y2 }];
		for (const endpoint of endpoints) {
			let touchesBoundary = false;
			for (let i = 0; i < points.length; i++) {
				const a = points[i];
				const b = points[(i + 1) % points.length];
				if (this.pointToSegmentDistance(endpoint, a, b) <= pad) {
					touchesBoundary = true;
					break;
				}
			}
			if (!touchesBoundary) return false;
		}
		return true;
	}

	private topGeometryHitAtPoint(point: PointN): DrawingItem | null {
		const hits = this.getItemsUnderPoint(point, this.defaultHitRadiusNorm(), false);
		const top = hits.find((hit) => this.isGeometrySelectableItem(hit.item));
		return top?.item ?? null;
	}

	private isPointInsideFaceFill(item: DrawingItem, point: PointN): boolean {
		if (item.type === 'rect') {
			if (!item.filled) return false;
			return point.x >= item.x && point.x <= item.x + item.w && point.y >= item.y && point.y <= item.y + item.h;
		}
		if (item.type === 'ellipse') {
			if (!item.filled || item.rx <= 0 || item.ry <= 0) return false;
			const nx = (point.x - item.cx) / item.rx;
			const ny = (point.y - item.cy) / item.ry;
			return nx * nx + ny * ny <= 1;
		}
		if (item.type === 'polygon') {
			if (!item.filled) return false;
			if (Array.isArray(item.points) && item.points.length >= 3) {
				let inside = false;
				for (let i = 0, j = item.points.length - 1; i < item.points.length; j = i++) {
					const xi = item.points[i].x;
					const yi = item.points[i].y;
					const xj = item.points[j].x;
					const yj = item.points[j].y;
					if (((yi > point.y) !== (yj > point.y)) && (point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi)) {
						inside = !inside;
					}
				}
				return inside;
			}
			return Math.hypot(point.x - item.cx, point.y - item.cy) <= item.r;
		}
		return false;
	}

	private isPointNearFaceBoundary(item: DrawingItem, point: PointN, boundaryTolerance: number): boolean {
		if (item.type === 'rect') {
			const minX = item.x;
			const minY = item.y;
			const maxX = item.x + item.w;
			const maxY = item.y + item.h;
			return (
				this.pointToSegmentDistance(point, { x: minX, y: minY }, { x: maxX, y: minY }) <= boundaryTolerance ||
				this.pointToSegmentDistance(point, { x: maxX, y: minY }, { x: maxX, y: maxY }) <= boundaryTolerance ||
				this.pointToSegmentDistance(point, { x: maxX, y: maxY }, { x: minX, y: maxY }) <= boundaryTolerance ||
				this.pointToSegmentDistance(point, { x: minX, y: maxY }, { x: minX, y: minY }) <= boundaryTolerance
			);
		}
		if (item.type === 'ellipse') {
			if (item.rx <= 0 || item.ry <= 0) return false;
			const nx = (point.x - item.cx) / item.rx;
			const ny = (point.y - item.cy) / item.ry;
			const outer = nx * nx + ny * ny;
			if (outer > 1.1) return false;
			const innerRx = Math.max(0.0001, item.rx - boundaryTolerance);
			const innerRy = Math.max(0.0001, item.ry - boundaryTolerance);
			const inx = (point.x - item.cx) / innerRx;
			const iny = (point.y - item.cy) / innerRy;
			const inner = inx * inx + iny * iny;
			return inner >= 1;
		}
		if (item.type === 'polygon' && Array.isArray(item.points) && item.points.length >= 3) {
			for (let i = 0; i < item.points.length; i++) {
				const a = item.points[i];
				const b = item.points[(i + 1) % item.points.length];
				if (this.pointToSegmentDistance(point, a, b) <= boundaryTolerance) return true;
			}
		}
		return false;
	}

	private isPointInsidePolygonGeometry(points: PointN[], point: PointN): boolean {
		if (!Array.isArray(points) || points.length < 3) return false;
		let inside = false;
		for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
			const xi = points[i].x;
			const yi = points[i].y;
			const xj = points[j].x;
			const yj = points[j].y;
			if (((yi > point.y) !== (yj > point.y)) && (point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi)) {
				inside = !inside;
			}
		}
		return inside;
	}

	private minDistancePointToPolygonBoundary(point: PointN, points: PointN[]): number {
		if (!Array.isArray(points) || points.length < 2) return Number.POSITIVE_INFINITY;
		let best = Number.POSITIVE_INFINITY;
		for (let i = 0; i < points.length; i++) {
			const a = points[i];
			const b = points[(i + 1) % points.length];
			const dist = this.pointToSegmentDistance(point, a, b);
			if (dist < best) best = dist;
		}
		return best;
	}

	private signedSideToLine(point: PointN, a: PointN, b: PointN): number {
		return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
	}

	private clipPolygonByInfiniteLine(points: PointN[], a: PointN, b: PointN, keepPositive: boolean): PointN[] {
		if (!Array.isArray(points) || points.length < 3) return [];
		const out: PointN[] = [];
		const eps = 1e-9;
		for (let i = 0; i < points.length; i++) {
			const curr = points[i];
			const next = points[(i + 1) % points.length];
			const sc = this.signedSideToLine(curr, a, b);
			const sn = this.signedSideToLine(next, a, b);
			const inC = keepPositive ? sc >= -eps : sc <= eps;
			const inN = keepPositive ? sn >= -eps : sn <= eps;
			if (inC && inN) {
				out.push({ x: next.x, y: next.y });
				continue;
			}
			if (inC && !inN) {
				const den = sc - sn;
				if (Math.abs(den) > eps) {
					const t = sc / den;
					out.push({ x: curr.x + (next.x - curr.x) * t, y: curr.y + (next.y - curr.y) * t });
				}
				continue;
			}
			if (!inC && inN) {
				const den = sc - sn;
				if (Math.abs(den) > eps) {
					const t = sc / den;
					out.push({ x: curr.x + (next.x - curr.x) * t, y: curr.y + (next.y - curr.y) * t });
				}
				out.push({ x: next.x, y: next.y });
			}
		}
		const deduped: PointN[] = [];
		for (const p of out) {
			const prev = deduped[deduped.length - 1];
			if (!prev || Math.hypot(prev.x - p.x, prev.y - p.y) > 1e-6) deduped.push(p);
		}
		if (deduped.length > 1) {
			const first = deduped[0];
			const last = deduped[deduped.length - 1];
			if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-6) deduped.pop();
		}
		return deduped;
	}

	private polygonSignedArea(points: PointN[]): number {
		if (!Array.isArray(points) || points.length < 3) return 0;
		let sum = 0;
		for (let i = 0; i < points.length; i++) {
			const a = points[i];
			const b = points[(i + 1) % points.length];
			sum += a.x * b.y - b.x * a.y;
		}
		return sum * 0.5;
	}

	private buildSplitFaceFromTemplate(source: PolygonItem, points: PointN[]): PolygonItem | null {
		if (!Array.isArray(points) || points.length < 3) return null;
		const xs = points.map((p) => p.x);
		const ys = points.map((p) => p.y);
		const minX = Math.min(...xs);
		const maxX = Math.max(...xs);
		const minY = Math.min(...ys);
		const maxY = Math.max(...ys);
		const cx = (minX + maxX) * 0.5;
		const cy = (minY + maxY) * 0.5;
		const r = points.reduce((acc, p) => Math.max(acc, Math.hypot(p.x - cx, p.y - cy)), 0.001);
		return {
			...source,
			id: createId('room-face'),
			createdAt: Date.now(),
			points,
			sides: Math.max(3, points.length),
			cx,
			cy,
			r
		};
	}

	private isPotentialInteriorDividerForFace(edge: DrawingItem, face: PolygonItem, tolerance: number): boolean {
		if (!this.hasSegmentEndpoints(edge)) return false;
		const points = face.points;
		if (!Array.isArray(points) || points.length < 3) return false;
		const a: PointN = { x: edge.x1, y: edge.y1 };
		const b: PointN = { x: edge.x2, y: edge.y2 };
		const da = this.minDistancePointToPolygonBoundary(a, points);
		const db = this.minDistancePointToPolygonBoundary(b, points);
		if (da > tolerance || db > tolerance) return false;
		const mid: PointN = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
		if (!this.isPointInsidePolygonGeometry(points, mid)) return false;
		if (this.minDistancePointToPolygonBoundary(mid, points) <= tolerance) return false;
		return true;
	}

	// 🔍 SEARCH: "face split by divider" | "B C subfaces" - split parent room-face into two sub-faces when divider line crosses interior
	// CRITICAL for next agent:
	// 1) Runs only for polyline room-face + line/arrow divider whose endpoints lie on face boundary.
	// 2) Creates two persistent room-face polygons (B/C semantics) replacing parent face.
	// 3) do-not-break rule: if split geometry is invalid, keep original face unchanged.
	private maybeSplitPolylineFaceByDividerLine(divider: LineItem | ArrowItem): boolean {
		const dividerA: PointN = { x: divider.x1, y: divider.y1 };
		const dividerB: PointN = { x: divider.x2, y: divider.y2 };
		if (Math.hypot(dividerA.x - dividerB.x, dividerA.y - dividerB.y) < 1e-6) return false;

		for (const layer of this.layers) {
			if (layer.locked) continue;
			for (let idx = 0; idx < layer.items.length; idx++) {
				const candidateFace = layer.items[idx];
				if (!this.isPolylineFacePolygon(candidateFace)) continue;
				const face = candidateFace as PolygonItem;
				const points = face.points;
				if (!Array.isArray(points) || points.length < 3) continue;

				const tol = Math.max(this.getLineEndpointToleranceNorm() * 0.8, this.defaultHitRadiusNorm(face.width));
				const da = this.minDistancePointToPolygonBoundary(dividerA, points);
				const db = this.minDistancePointToPolygonBoundary(dividerB, points);
				if (da > tol || db > tol) continue;

				const mid: PointN = { x: (dividerA.x + dividerB.x) * 0.5, y: (dividerA.y + dividerB.y) * 0.5 };
				if (!this.isPointInsidePolygonGeometry(points, mid)) continue;
				if (this.minDistancePointToPolygonBoundary(mid, points) <= tol) continue;

				const polyA = this.clipPolygonByInfiniteLine(points, dividerA, dividerB, true);
				const polyB = this.clipPolygonByInfiniteLine(points, dividerA, dividerB, false);
				const areaA = Math.abs(this.polygonSignedArea(polyA));
				const areaB = Math.abs(this.polygonSignedArea(polyB));
				if (polyA.length < 3 || polyB.length < 3 || areaA < 1e-6 || areaB < 1e-6) continue;

				const nextFaceA = this.buildSplitFaceFromTemplate(face, polyA);
				const nextFaceB = this.buildSplitFaceFromTemplate(face, polyB);
				if (!nextFaceA || !nextFaceB) continue;

				const nextItems = [...layer.items];
				nextItems.splice(idx, 1, nextFaceA, nextFaceB);
				this.layers = this.layers.map((candidate) => candidate.id === layer.id
					? { ...candidate, items: nextItems }
					: candidate);
				return true;
			}
		}
		return false;
	}

	private nearestPathSegmentDistance(points: PointN[], point: PointN, closed = false): number {
		if (!Array.isArray(points) || points.length < 2) return Number.POSITIVE_INFINITY;
		let best = Number.POSITIVE_INFINITY;
		for (let i = 1; i < points.length; i++) {
			const dist = this.pointToSegmentDistance(point, points[i - 1], points[i]);
			if (dist < best) best = dist;
		}
		if (closed && points.length > 2) {
			const dist = this.pointToSegmentDistance(point, points[points.length - 1], points[0]);
			if (dist < best) best = dist;
		}
		return best;
	}

	// 🔍 SEARCH: "edge nearest hit priority" | "object select b1 b4" - resolve edge target by geometric distance when multiple edges overlap
	// CRITICAL for next agent:
	// 1) Object Select piece mode must choose nearest edge under pointer, not just top z-order edge.
	// 2) Keep face interior precedence unchanged.
	// 3) do-not-break rule: tie-breaks stay stable by existing hit order.
	private edgeHitDistanceNorm(item: DrawingItem, point: PointN): number {
		switch (item.type) {
			case 'line':
			case 'arrow':
			case 'wall':
			case 'ruler':
			case 'measure':
				return this.pointToSegmentDistance(point, { x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 });
			case 'stroke':
			case 'pen':
			case 'mask':
			case 'smudge-stroke':
				return this.nearestPathSegmentDistance(item.points, point, item.type === 'stroke' ? !!item.closed : false);
			case 'bezier': {
				const controlPolyline: PointN[] = [
					{ x: item.x1, y: item.y1 },
					{ x: item.cp1x, y: item.cp1y },
					{ x: item.cp2x, y: item.cp2y },
					{ x: item.x2, y: item.y2 }
				];
				return this.nearestPathSegmentDistance(controlPolyline, point, false);
			}
			default:
				return Number.POSITIVE_INFINITY;
		}
	}

	private resolvePreferredGeometryTargetIdAtPoint(point: PointN): string | null {
		const objectSelectEdgePriorityTol = this.getObjectSelectEdgePriorityToleranceNorm();
		const usesObjectSelectPrefs = this.activeTool === 'select';
		const isObjectSelectFamilyTool = usesObjectSelectPrefs || this.activeTool === 'lasso' || this.activeTool === 'node-edit';
		const preferEdgeOverFace = usesObjectSelectPrefs ? this.getObjectSelectPreferEdgeOverFace() : true;
		const hitRadius = isObjectSelectFamilyTool
			? Math.max(this.defaultHitRadiusNorm(), objectSelectEdgePriorityTol)
			: this.defaultHitRadiusNorm();
		const hits = this.getItemsUnderPoint(point, hitRadius, false).filter((hit) => this.isGeometrySelectableItem(hit.item));
		if (hits.length === 0) return null;

		const boundaryTolerance = Math.max(hitRadius * 1.35, this.geometrySelectionToleranceNorm() * 0.6);
		// 🔍 SEARCH: "polyline face interior detect" | "face click edge fallback" - room-face interior must be targetable even when fill flag is false
		// CRITICAL for next agent:
		// 1) Polyline room faces use geometric interior hit-test independent of visual fill flag.
		// 2) Keep boundary guard to preserve edge clicks on boundaries/join lines.
		// 3) do-not-break rule: non-polyline faces still use existing fill-aware interior policy.
		const interiorFace = hits.find((hit) => {
			if (!this.isGeometryFaceItem(hit.item)) return false;
			const inside = this.isPolylineFacePolygon(hit.item)
				? this.isPointInsidePolygonGeometry(hit.item.points, point)
				: this.isPointInsideFaceFill(hit.item, point);
			if (!inside) return false;
			return !this.isPointNearFaceBoundary(hit.item, point, boundaryTolerance);
		});
		const edgeHits = hits.filter((hit) => this.isGeometryEdgeItem(hit.item));
		let edge: (typeof edgeHits)[number] | null = null;
		let edgeDist = Number.POSITIVE_INFINITY;
		for (const candidate of edgeHits) {
			const dist = this.edgeHitDistanceNorm(candidate.item, point);
			if (dist < edgeDist) {
				edgeDist = dist;
				edge = candidate;
			}
		}
		const face = hits.find((hit) => this.isGeometryFaceItem(hit.item));

		// 🔍 SEARCH: "edge over face interior" | "join line piece select" - when pointer is on interior join edge, edge must win over face fill
		// CRITICAL for next agent:
		// 1) Piece click on interior split/join lines (e.g., B2=C4) must select the edge, not enclosing face.
		// 2) Keep true face-interior selection when no edge is close.
		// 3) do-not-break rule: edge override uses a tight distance threshold only.
		// 4) edgeOverrideTol=0 means override is OFF; guard with >0 prevents 0<=0 false-positive when edgeDist=0.
		const edgeOverrideTol = usesObjectSelectPrefs
			? (preferEdgeOverFace ? Math.max(0, objectSelectEdgePriorityTol - this.defaultHitRadiusNorm()) : 0)
			: 0;
		const hasInteriorEdgeOverride = !!edge && edgeOverrideTol > 0 && Number.isFinite(edgeDist) && edgeDist <= edgeOverrideTol;

		let selectedId: string | null = null;
		let reason = 'none';
		if (hasInteriorEdgeOverride) {
			selectedId = edge!.item.id;
			reason = 'edge-override';
		} else if (interiorFace) {
			selectedId = interiorFace.item.id;
			reason = 'face-interior';
		} else if (face && !preferEdgeOverFace) {
			selectedId = face.item.id;
			reason = 'face-preferred';
		} else if (edge) {
			selectedId = edge.item.id;
			reason = 'edge-nearest';
		} else if (face) {
			selectedId = face.item.id;
			reason = 'face-fallback';
		}
		const hitList = hits
			.slice(0, 8)
			.map((hit) => `${hit.item.id}:${hit.item.type}`)
			.join(',');
		
		return selectedId;
	}

	private classifySelectionClickTarget(itemId: string | null): SelectionClickTarget {
		return resolveSelectionClickTarget(itemId, {
			isEdge: (targetItemId) => {
				const item = this.getItemById(targetItemId);
				return !!item && this.isGeometryEdgeItem(item);
			},
			isFace: (targetItemId) => {
				const item = this.getItemById(targetItemId);
				return !!item && this.isGeometryFaceItem(item);
			}
		});
	}

	private resolveObjectSelectSnapEndpointAtPoint(point: PointN): LineContinuationEndpointCandidate | null {
		if (!this.getObjectSelectSnapToEndpoints()) return null;
		const snapRadius = Math.max(
			this.defaultHitRadiusNorm(),
			this.getObjectSelectClickToleranceNorm(),
			this.getLineEndpointToleranceNorm()
		);
		const candidate = this.getLineContinuationEndpointAtPoint(point, snapRadius, false);
		if (!candidate) return null;
		const item = this.getItemById(candidate.itemId);
		if (!item || !this.isLineLikeEndpointItem(item) || !this.isGeometryEdgeItem(item)) return null;
		return candidate;
	}

	private resolveSelectionClickTargetAtPoint(point: PointN, useLineLikeHitPriority: boolean): SelectionClickTarget {
		const preferredTopId = this.resolvePreferredGeometryTargetIdAtPoint(point);
		const fallbackTopId = useLineLikeHitPriority
			? this.hitTopItemId(point)
			: (this.topGeometryHitAtPoint(point)?.id ?? null);
		const topId = preferredTopId ?? fallbackTopId;
		const target = this.classifySelectionClickTarget(topId);
		
		return target;
	}

	// 🔍 SEARCH: "shift click add one edge" | "additive piece target" - resolve Shift+click additive target as one piece with edge-first preference
	// CRITICAL for next agent:
	// 1) If pointer is near any geometry edge, choose nearest edge id (single item only).
	// 2) If no edge is near, fall back to regular piece target resolution.
	// 3) do-not-break rule: this helper only resolves target id; selection mutation happens in caller.
	private resolveAdditivePieceTargetIdAtPoint(point: PointN, options: { edgeOnly?: boolean } = {}): string | null {
		const hitRadius = Math.max(this.defaultHitRadiusNorm(), this.geometrySelectionToleranceNorm() * 0.9);
		const edgeHits = this.getItemsUnderPoint(point, hitRadius, false).filter((hit) => this.isGeometryEdgeItem(hit.item));
		if (edgeHits.length > 0) {
			let nearestEdge = edgeHits[0];
			let nearestDist = this.edgeHitDistanceNorm(nearestEdge.item, point);
			for (let i = 1; i < edgeHits.length; i++) {
				const dist = this.edgeHitDistanceNorm(edgeHits[i].item, point);
				if (dist < nearestDist) {
					nearestDist = dist;
					nearestEdge = edgeHits[i];
				}
			}
			return nearestEdge.item.id;
		}
		if (options.edgeOnly) return null;
		return this.resolveSelectionClickTargetAtPoint(point, false).itemId;
	}

	private selectStraightWallFromSeedId(seedId: string, addToSelection = false): boolean {
		const pad = this.geometrySelectionToleranceNorm();
		const segmentEdges: SegmentEdgeSnapshot[] = this.allItems
			.filter((item): item is DrawingItem & { x1: number; y1: number; x2: number; y2: number } => this.isGeometryEdgeItem(item) && this.hasSegmentEndpoints(item))
			.map((item) => ({ id: item.id, x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2 }));
		const wallIds = collectStraightWallEdgeIds(seedId, segmentEdges, pad);
		const ids = wallIds.length > 0 ? wallIds : [seedId];
		const previewIds = ids.slice(0, 10).join(',');
		const previewSuffix = ids.length > 10 ? `,+${ids.length - 10}` : '';
		
		return this.applyGeometrySelection(ids, addToSelection);
	}

	// 🔍 SEARCH: "object line piece part block" - unified geometry policy application for Object Select and line-like multi-click
	// CRITICAL: 1) piece=edge single edge | face room+border, part=edge straight wall | face room+border, block=connected geometry group.
	// 🔍 SEARCH: "applySelectionPolicy piece part block" | "face edge selection" - unified geometry policy for Object Select + line-like multi-click
	// CRITICAL for next agent:
	// 1) piece+edge = one edge only (after optional split for line-tool).
	// 2) piece+face = face + all connected border edges (selectFaceWithConnectedEdgesFromSeedId).
	// 3) part+edge = straight wall, part+face = connected siblings + border edges.
	// 4) block = entire connected geometry group.
	// 5) do-not-break rule: split logic (maybeSplitLinePieceAtClick / maybeSplitPolylineFaceByDividerLine) runs for ALL tools on piece; it resolves geometry that was drawn but not yet split.
	private applySelectionPolicyAtPoint(policy: SelectionClickPolicy, point: PointN, target: SelectionClickTarget, addToSelection = false): boolean {
		if (!target.itemId || target.kind === 'none') {
			
			return false;
		}
		let applied = false;
		if (policy === 'piece') {
			if (target.kind === 'edge') {
				let pieceId = target.itemId;
				if (!addToSelection) {
					pieceId = this.maybeSplitLinePieceAtClick(target.itemId, point);
				}
				applied = this.applyGeometrySelection([pieceId], addToSelection);
			} else {
				let faceSeedId = target.itemId;
				if (!addToSelection) {
					const faceSeed = this.getItemById(target.itemId);
					if (faceSeed && this.isPolylineFacePolygon(faceSeed)) {
						const tol = Math.max(this.getLineEndpointToleranceNorm(), this.geometrySelectionToleranceNorm() * 0.6);
						const divider = this.allItems.find((item) =>
							(item.type === 'line' || item.type === 'arrow') &&
							this.isPotentialInteriorDividerForFace(item, faceSeed as PolygonItem, tol)
						) as LineItem | ArrowItem | undefined;
						if (divider && this.maybeSplitPolylineFaceByDividerLine(divider)) {
							const reTarget = this.resolveSelectionClickTargetAtPoint(point, false);
							if (reTarget.kind === 'face' && reTarget.itemId) faceSeedId = reTarget.itemId;
						}
					}
				}
				// 🔍 SEARCH: "piece face select" | "click face room border" - piece+face selects face + all connected border edges
				// CRITICAL for next agent:
				// 1) piece+face = face + connected edges (e.g., click inside B → selects face-B + B1+B2+B3+B4).
				// 2) Face split/re-target above is still valid before this line.
				// 3) do-not-break rule: shift+click face uses the same face+edges expansion via additive path.
				applied = this.selectFaceWithConnectedEdgesFromSeedId(faceSeedId, addToSelection);
			}
		} else if (policy === 'part') {
			if (target.kind === 'edge') {
				applied = this.selectStraightWallFromSeedId(target.itemId, addToSelection);
			} else {
				// 🔍 SEARCH: "object select split room part" - part-policy face clicks should include connected sibling faces + only outer border edges
				// CRITICAL: 1) If cluster selection succeeds, keep shared divider edges excluded. 2) Fallback to legacy single-face+edges behavior.
				applied = this.selectConnectedPolylineFacesWithBorderEdgesFromSeedId(target.itemId, addToSelection)
					|| this.selectFaceWithConnectedEdgesFromSeedId(target.itemId, addToSelection);
			}
		} else if (policy === 'block') {
			applied = this.selectConnectedGeometryGroupFromSeedId(target.itemId, addToSelection);
		}
		
		return applied;
	}

	private collectConnectedGeometryGroup(seedId: string, pad: number): string[] {
		const geometryItems = this.allItems.filter((item) => this.isGeometrySelectableItem(item));
		const byId = new Map<string, DrawingItem>(geometryItems.map((item) => [item.id, item]));
		if (!byId.has(seedId)) return [];
		const visited = new Set<string>();
		const queue: string[] = [seedId];

		while (queue.length > 0) {
			const currentId = queue.shift()!;
			if (visited.has(currentId)) continue;
			visited.add(currentId);
			const current = byId.get(currentId);
			if (!current) continue;
			for (const candidate of geometryItems) {
				if (visited.has(candidate.id)) continue;
				if (this.areGeometryItemsConnected(current, candidate, pad)) {
					queue.push(candidate.id);
				}
			}
		}

		return [...visited];
	}

	private applyGeometrySelection(ids: string[], addToSelection: boolean): boolean {
		if (ids.length === 0) return false;
		const unique = [...new Set(ids)];
		this.exitTemporaryCrossToolEditMode();
		this.selectedItemIds = addToSelection
			? [...this.selectedItemIds, ...unique.filter((id) => !this.selectedItemIds.includes(id))]
			: unique;
		this.endpointEdit = null;
		this.shapeGeometryEditItemId = null;
		this.selectionInteraction = { mode: 'none' };
		if (this.selectedItemIds.length > 0) this.syncColorsFromItem(this.selectedItemIds[this.selectedItemIds.length - 1]);
		return true;
	}

	private selectFaceWithConnectedEdgesFromSeedId(seedId: string, addToSelection = false): boolean {
		const seed = this.getItemById(seedId);
		if (!seed) return false;
		const pad = this.geometrySelectionToleranceNorm();

		let face: DrawingItem | null = this.isGeometryFaceItem(seed) ? seed : null;
		if (!face) {
			const candidateFaces = this.allItems.filter((item) => this.isGeometryFaceItem(item));
			face = candidateFaces.find((item) => this.areGeometryItemsConnected(seed, item, pad)) ?? null;
		}
		if (!face) {
			// No face polygon: select seed + all directly connected edges (sharing endpoint within tolerance)
			const connectedEdges = this.allItems
				.filter((item) => item.id !== seed.id && this.isGeometryEdgeItem(item) && this.areGeometryItemsConnected(seed, item, pad))
				.map((item) => item.id);
			return this.applyGeometrySelection([seed.id, ...connectedEdges], addToSelection);
		}

		const connectedEdges = this.allItems
			.filter((item) => {
				if (!this.isGeometryEdgeItem(item)) return false;
				if (this.isPolylineFacePolygon(face!)) {
					return this.isEdgeConnectedToPolylineFace(item, face!, pad);
				}
				return this.areGeometryItemsConnected(face!, item, pad);
			})
			.map((item) => item.id);
		return this.applyGeometrySelection([face.id, ...connectedEdges], addToSelection);
	}

	private selectConnectedGeometryGroupFromSeedId(seedId: string, addToSelection = false): boolean {
		const seed = this.getItemById(seedId);
		if (!seed) return false;
		const group = this.collectConnectedGeometryGroup(seed.id, this.geometrySelectionToleranceNorm());
		return this.applyGeometrySelection(group.length > 0 ? group : [seed.id], addToSelection);
	}

	// 🔍 SEARCH: "line double-click split room" | "B C outer border" - line-tool double-click inside split room selects connected faces + outer border edges
	// CRITICAL for next agent:
	// 1) Seed must be a polyline face (target.kind=face path) to avoid changing edge double-click behavior.
	// 2) Include all connected polyline faces via shared edges, then include only border edges (connected to exactly one face in the cluster).
	// 3) do-not-break rule: exclude interior divider edges shared by two faces (e.g., B2/C4).
	private selectConnectedPolylineFacesWithBorderEdgesFromSeedId(seedId: string, addToSelection = false): boolean {
		const seed = this.getItemById(seedId);
		if (!seed || !this.isPolylineFacePolygon(seed)) return false;

		const pad = this.geometrySelectionToleranceNorm();
		const faces = this.allItems
			.filter((item): item is PolygonItem => this.isPolylineFacePolygon(item));
		if (faces.length === 0) return false;

		const edges = this.allItems
			.filter((item) => this.isGeometryEdgeItem(item) && this.hasSegmentEndpoints(item));

		const edgeToFaceIds = new Map<string, string[]>();
		for (const edge of edges) {
			const connectedFaceIds = faces
				.filter((face) => this.isEdgeConnectedToPolylineFace(edge, face, pad))
				.map((face) => face.id);
			if (connectedFaceIds.length > 0) edgeToFaceIds.set(edge.id, connectedFaceIds);
		}

		const clusterFaceIds = new Set<string>();
		const queue: string[] = [seed.id];
		while (queue.length > 0) {
			const faceId = queue.shift()!;
			if (clusterFaceIds.has(faceId)) continue;
			clusterFaceIds.add(faceId);
			for (const faceIds of edgeToFaceIds.values()) {
				if (!faceIds.includes(faceId)) continue;
				for (const adjacentFaceId of faceIds) {
					if (!clusterFaceIds.has(adjacentFaceId)) queue.push(adjacentFaceId);
				}
			}
		}

		if (clusterFaceIds.size < 2) return false;

		const borderEdgeIds: string[] = [];
		for (const [edgeId, faceIds] of edgeToFaceIds.entries()) {
			const inClusterCount = faceIds.reduce((count, faceId) => count + (clusterFaceIds.has(faceId) ? 1 : 0), 0);
			if (inClusterCount === 1) borderEdgeIds.push(edgeId);
		}

		const selection = [...clusterFaceIds, ...borderEdgeIds];
		if (selection.length === 0) return false;
		return this.applyGeometrySelection(selection, addToSelection);
	}

	private intersectBounds(a: ItemBounds, b: ItemBounds): ItemBounds | null {
		const minX = Math.max(a.minX, b.minX);
		const minY = Math.max(a.minY, b.minY);
		const maxX = Math.min(a.maxX, b.maxX);
		const maxY = Math.min(a.maxY, b.maxY);
		if (maxX - minX < 0.002 || maxY - minY < 0.002) return null;
		return { minX, minY, maxX, maxY };
	}

	private coalesceAreaParts(parts: ItemBounds[]): ItemBounds[] {
		const pending = [...this.normalizeAreaParts(parts)];
		const merged: ItemBounds[] = [];
		while (pending.length > 0) {
			let current = pending.pop()!;
			let mergedAny = false;
			for (let i = pending.length - 1; i >= 0; i--) {
				const overlap = this.intersectBounds(current, pending[i]);
				if (!overlap) continue;
				current = {
					minX: Math.min(current.minX, pending[i].minX),
					minY: Math.min(current.minY, pending[i].minY),
					maxX: Math.max(current.maxX, pending[i].maxX),
					maxY: Math.max(current.maxY, pending[i].maxY)
				};
				pending.splice(i, 1);
				mergedAny = true;
			}
			if (mergedAny) {
				pending.push(current);
				continue;
			}
			merged.push(current);
		}
		return merged;
	}

	private subtractBoundsFromPart(base: ItemBounds, cut: ItemBounds): ItemBounds[] {
		const overlap = this.intersectBounds(base, cut);
		if (!overlap) return [base];
		const candidates: ItemBounds[] = [
			{ minX: base.minX, minY: base.minY, maxX: base.maxX, maxY: overlap.minY },
			{ minX: base.minX, minY: overlap.maxY, maxX: base.maxX, maxY: base.maxY },
			{ minX: base.minX, minY: overlap.minY, maxX: overlap.minX, maxY: overlap.maxY },
			{ minX: overlap.maxX, minY: overlap.minY, maxX: base.maxX, maxY: overlap.maxY }
		];
		return this.normalizeAreaParts(candidates);
	}

	private areaPartsSubtract(parts: ItemBounds[], cut: ItemBounds): ItemBounds[] {
		const next: ItemBounds[] = [];
		for (const part of parts) {
			next.push(...this.subtractBoundsFromPart(part, cut));
		}
		return this.coalesceAreaParts(next);
	}

	private areaPartsIntersect(parts: ItemBounds[], mask: ItemBounds): ItemBounds[] {
		const next = parts
			.map((part) => this.intersectBounds(part, mask))
			.filter((part): part is ItemBounds => !!part);
		return this.coalesceAreaParts(next);
	}

	private applyAreaSetMode(mode: SelectionSetMode, next: ItemBounds, base: ActiveAreaSelection | null, modeHint: AreaSelectionMode): ActiveAreaSelection | null {
		const normalizedNext = this.normalizeAreaBounds(next);
		if (!normalizedNext) return base;
		const baseMode = base?.mode ?? modeHint;
		const baseParts = base?.parts?.length
			? this.normalizeAreaParts(base.parts)
			: (base?.bounds ? this.normalizeAreaParts([base.bounds]) : []);

		let parts: ItemBounds[];
		if (mode === 'replace' || baseParts.length === 0) {
			parts = [normalizedNext];
		} else if (mode === 'add') {
			parts = this.coalesceAreaParts([...baseParts, normalizedNext]);
		} else if (mode === 'subtract') {
			parts = this.areaPartsSubtract(baseParts, normalizedNext);
		} else {
			parts = this.areaPartsIntersect(baseParts, normalizedNext);
		}

		const bounds = this.boundsFromAreaParts(parts);
		if (!bounds) return null;
		return {
			mode: baseMode,
			bounds,
			parts
		};
	}

	get areaSelectionBounds(): ItemBounds | null {
		return this.activeAreaSelection?.bounds ?? this.selectionArea;
	}

	get areaSelectionParts(): ItemBounds[] {
		if (this.activeAreaSelection?.parts?.length) {
			return this.activeAreaSelection.parts.map((part) => ({ ...part }));
		}
		const bounds = this.areaSelectionBounds;
		return bounds ? [{ ...bounds }] : [];
	}

	private isPointInSelectionArea(point: PointN): boolean {
		const parts = this.areaSelectionParts;
		if (parts.length === 0) return false;
		const mode = this.activeAreaSelection?.mode ?? this.areaSelectionMode;
		if (mode === 'ellipse' || mode === 'polygon') {
			for (const part of parts) {
				const cx = (part.minX + part.maxX) * 0.5;
				const cy = (part.minY + part.maxY) * 0.5;
				const rx = Math.max(0.000001, (part.maxX - part.minX) * 0.5);
				const ry = Math.max(0.000001, (part.maxY - part.minY) * 0.5);
				const nx = (point.x - cx) / rx;
				const ny = (point.y - cy) / ry;
				if ((nx * nx + ny * ny) <= 1) return true;
			}
			return false;
		}
		return parts.some((part) => point.x >= part.minX && point.x <= part.maxX && point.y >= part.minY && point.y <= part.maxY);
	}

	private moveSelectionAreaByDelta(dx: number, dy: number): void {
		const parts = this.areaSelectionParts;
		if (parts.length === 0) return;
		const bounds = this.boundsFromAreaParts(parts);
		if (!bounds) return;
		const clampedDx = Math.max(-bounds.minX, Math.min(1 - bounds.maxX, dx));
		const clampedDy = Math.max(-bounds.minY, Math.min(1 - bounds.maxY, dy));
		const movedParts = parts.map((part) => ({
			minX: clamp01(part.minX + clampedDx),
			minY: clamp01(part.minY + clampedDy),
			maxX: clamp01(part.maxX + clampedDx),
			maxY: clamp01(part.maxY + clampedDy)
		}));
		this.setActiveAreaSelection(null, this.activeAreaSelection?.mode ?? this.areaSelectionMode, movedParts);
	}

	private beginAreaTransformInteraction(point: PointN, modifiers: DrawModifiers = {}): boolean {
		if (!this.areaSelectionBounds || this.selectedItemIds.length > 0) return false;
		if (modifiers.shift || modifiers.alt) return false;

		const areaHandle = this.hitAreaHandleAtPoint(point);
		if (areaHandle) {
			this.selectionAreaSelected = true;
			this.selectionInteraction = { mode: 'handle-area', handle: areaHandle };
			return true;
		}

		if (this.isPointInSelectionArea(point)) {
			if (!this.activeAreaSelection && this.areaSelectionBounds) {
				this.setActiveAreaSelection(this.areaSelectionBounds, this.areaSelectionMode);
			}
			this.selectionAreaSelected = true;
			this.selectionInteraction = { mode: 'move-area', startPoint: point, moved: false };
			return true;
		}

		if (this.selectionAreaSelected) this.selectionAreaSelected = false;
		return false;
	}

	private isAreaTransformClickTool(tool: DrawingTool): boolean {
		return tool === 'select'
			|| tool === 'move'
			|| tool === 'line'
			|| tool === 'dashed-line'
			|| tool === 'arrow'
			|| tool === 'double-arrow'
			|| tool === 'rect'
			|| tool === 'rotated-rect'
			|| tool === 'ellipse'
			|| tool === 'polygon'
			|| tool === 'arc'
			|| tool === 'pie'
			|| tool === 'ruler'
			|| tool === 'tape-measure'
			|| tool === 'bezier'
			|| tool === 'node-edit';
	}

	private clipEffectItemToArea(item: DrawingItem): DrawingItem | null {
		const parts = this.areaSelectionParts;
		if (parts.length === 0) return item;
		if (item.type === 'blur' || item.type === 'heal-region') {
			const rect: ItemBounds = {
				minX: item.x,
				minY: item.y,
				maxX: item.x + item.w,
				maxY: item.y + item.h
			};
			let clipped: ItemBounds | null = null;
			let bestArea = 0;
			for (const part of parts) {
				const section = this.intersectBounds(rect, part);
				if (!section) continue;
				const area = (section.maxX - section.minX) * (section.maxY - section.minY);
				if (area > bestArea) {
					bestArea = area;
					clipped = section;
				}
			}
			if (!clipped) return null;
			return {
				...item,
				x: clipped.minX,
				y: clipped.minY,
				w: clipped.maxX - clipped.minX,
				h: clipped.maxY - clipped.minY
			};
		}
		if (item.type === 'clone') {
			if (!this.isPointInSelectionArea({ x: item.dstX, y: item.dstY })) return null;
			return item;
		}
		if (item.type === 'smudge-stroke') {
			const points = item.points.filter((p) => this.isPointInSelectionArea(p));
			if (points.length < 2) return null;
			return { ...item, points };
		}
		return item;
	}

	private areaHandleRadiusNorm(): number {
		const displayW = this.displayW > 0 ? this.displayW : 1200;
		const displayH = this.displayH > 0 ? this.displayH : 1200;
		return Math.max(0.006, 9 / Math.max(1, Math.min(displayW, displayH)));
	}

	hitAreaHandleAtPoint(point: PointN): ('left' | 'right' | 'top' | 'bottom' | 'nw' | 'ne' | 'sw' | 'se') | null {
		const sa = this.areaSelectionBounds;
		if (!sa || !this.selectionAreaSelected || this.selectedItemIds.length > 0) return null;
		const r = this.areaHandleRadiusNorm();
		const handles: Array<{ key: 'left' | 'right' | 'top' | 'bottom' | 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number }> = [
			{ key: 'nw', x: sa.minX, y: sa.minY },
			{ key: 'top', x: (sa.minX + sa.maxX) / 2, y: sa.minY },
			{ key: 'ne', x: sa.maxX, y: sa.minY },
			{ key: 'right', x: sa.maxX, y: (sa.minY + sa.maxY) / 2 },
			{ key: 'se', x: sa.maxX, y: sa.maxY },
			{ key: 'bottom', x: (sa.minX + sa.maxX) / 2, y: sa.maxY },
			{ key: 'sw', x: sa.minX, y: sa.maxY },
			{ key: 'left', x: sa.minX, y: (sa.minY + sa.maxY) / 2 }
		];
		for (const h of handles) {
			if (Math.hypot(point.x - h.x, point.y - h.y) <= r) return h.key;
		}
		return null;
	}

	private resizeSelectionAreaByHandle(handle: 'left' | 'right' | 'top' | 'bottom' | 'nw' | 'ne' | 'sw' | 'se', point: PointN): void {
		const sa = this.areaSelectionBounds;
		if (!sa) return;
		const parts = this.areaSelectionParts;
		const MIN_EDGE = 0.002;
		let minX = sa.minX;
		let minY = sa.minY;
		let maxX = sa.maxX;
		let maxY = sa.maxY;
		const px = clamp01(point.x);
		const py = clamp01(point.y);

		if (handle === 'left' || handle === 'nw' || handle === 'sw') minX = Math.min(px, maxX - MIN_EDGE);
		if (handle === 'right' || handle === 'ne' || handle === 'se') maxX = Math.max(px, minX + MIN_EDGE);
		if (handle === 'top' || handle === 'nw' || handle === 'ne') minY = Math.min(py, maxY - MIN_EDGE);
		if (handle === 'bottom' || handle === 'sw' || handle === 'se') maxY = Math.max(py, minY + MIN_EDGE);
		const nextBounds: ItemBounds = { minX, minY, maxX, maxY };
		const srcW = Math.max(MIN_EDGE, sa.maxX - sa.minX);
		const srcH = Math.max(MIN_EDGE, sa.maxY - sa.minY);
		const dstW = Math.max(MIN_EDGE, nextBounds.maxX - nextBounds.minX);
		const dstH = Math.max(MIN_EDGE, nextBounds.maxY - nextBounds.minY);
		const scaledParts = parts.map((part) => ({
			minX: nextBounds.minX + ((part.minX - sa.minX) / srcW) * dstW,
			minY: nextBounds.minY + ((part.minY - sa.minY) / srcH) * dstH,
			maxX: nextBounds.minX + ((part.maxX - sa.minX) / srcW) * dstW,
			maxY: nextBounds.minY + ((part.maxY - sa.minY) / srcH) * dstH
		}));
		this.setActiveAreaSelection(nextBounds, this.activeAreaSelection?.mode ?? this.areaSelectionMode, scaledParts);
	}

	private normalizeAngleDeg(deg: number): number {
		return ((deg % 360) + 360) % 360;
	}

	private maybeSnapAngleDeg(deg: number, step: 15 | 45, toleranceDeg: number): number {
		const normalized = this.normalizeAngleDeg(deg);
		const snapped = Math.round(normalized / step) * step;
		const snappedNorm = this.normalizeAngleDeg(snapped);
		const diff = Math.min(Math.abs(normalized - snappedNorm), 360 - Math.abs(normalized - snappedNorm));
		return diff <= toleranceDeg ? snappedNorm : normalized;
	}

	private selectByColorAt(point: PointN, contiguous: boolean): void {
		const prev = this.fillContiguous;
		this.fillContiguous = contiguous;
		const ids = this.resolveBucketTargetIds(point);
		this.fillContiguous = prev;
		this.selectedItemIds = ids;
	}

	private snapRectResizeToStep(current: RectItem, next: RectItem, handle: SelectionHandleKey): RectItem {
		if (handle === 'rotate') return next;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return next;
		const SNAP_PX = 100;
		const SNAP_TOLERANCE_PX = 6;
		const minW = 1 / this.imageNatW;
		const minH = 1 / this.imageNatH;

		const maybeSoftSnapPx = (px: number): number => {
			const target = Math.max(1, Math.round(px / SNAP_PX) * SNAP_PX);
			return Math.abs(px - target) <= SNAP_TOLERANCE_PX ? target : px;
		};

		const snapWidth = (wNorm: number): number => {
			const px = Math.max(1, Math.round(wNorm * this.imageNatW));
			const snappedPx = maybeSoftSnapPx(px);
			return Math.max(minW, snappedPx / this.imageNatW);
		};
		const snapHeight = (hNorm: number): number => {
			const px = Math.max(1, Math.round(hNorm * this.imageNatH));
			const snappedPx = maybeSoftSnapPx(px);
			return Math.max(minH, snappedPx / this.imageNatH);
		};

		let left = next.x;
		let right = next.x + next.w;
		let top = next.y;
		let bottom = next.y + next.h;

		const curLeft = current.x;
		const curRight = current.x + current.w;
		const curTop = current.y;
		const curBottom = current.y + current.h;

		if (handle === 'left' || handle === 'right' || handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se') {
			const snappedW = snapWidth(next.w);
			if (handle === 'left' || handle === 'nw' || handle === 'sw') {
				right = curRight;
				left = right - snappedW;
			} else {
				left = curLeft;
				right = left + snappedW;
			}
		}

		if (handle === 'top' || handle === 'bottom' || handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se') {
			const snappedH = snapHeight(next.h);
			if (handle === 'top' || handle === 'nw' || handle === 'ne') {
				bottom = curBottom;
				top = bottom - snappedH;
			} else {
				top = curTop;
				bottom = top + snappedH;
			}
		}

		left = clamp01(left);
		right = clamp01(right);
		top = clamp01(top);
		bottom = clamp01(bottom);

		if (right <= left) right = clamp01(left + minW);
		if (bottom <= top) bottom = clamp01(top + minH);

		return {
			...next,
			x: left,
			y: top,
			w: Math.max(minW, right - left),
			h: Math.max(minH, bottom - top)
		};
	}

	private resizeRegularPolygonByHandle(current: PolygonItem, handle: SelectionHandleKey, point: PointN): PolygonItem {
		if (handle === 'rotate') {
			return editItemByHandle(current, handle, point) as PolygonItem;
		}
		if (Array.isArray(current.points) && current.points.length > 0) return current;
		const minR = 0.0005;

		const curr = getItemBounds(current);
		const left = curr.minX;
		const right = curr.maxX;
		const top = curr.minY;
		const bottom = curr.maxY;

		const p = { x: clamp01(point.x), y: clamp01(point.y) };

		let cx = current.cx;
		let cy = current.cy;
		let r = current.r;

		const rFromWidth = (wNorm: number): number => Math.max(minR, Math.max(0.001, wNorm) / 2);
		const rFromHeight = (hNorm: number): number => Math.max(minR, Math.max(0.001, hNorm) / 2);

		if (handle === 'right') {
			r = rFromWidth(p.x - left);
			cx = left + r;
		} else if (handle === 'left') {
			r = rFromWidth(right - p.x);
			cx = right - r;
		} else if (handle === 'bottom') {
			r = rFromHeight(p.y - top);
			cy = top + r;
		} else if (handle === 'top') {
			r = rFromHeight(bottom - p.y);
			cy = bottom - r;
		} else {
			let ax = current.cx;
			let ay = current.cy;
			if (handle === 'nw') {
				ax = right;
				ay = bottom;
			} else if (handle === 'ne') {
				ax = left;
				ay = bottom;
			} else if (handle === 'sw') {
				ax = right;
				ay = top;
			} else if (handle === 'se') {
				ax = left;
				ay = top;
			}

			const widthNorm = Math.abs(ax - p.x);
			const heightNorm = Math.abs(ay - p.y);
			const rw = rFromWidth(widthNorm);
			const rh = rFromHeight(heightNorm);
			r = Math.max(rw, rh);

			const w = r * 2;
			const h = r * 2;
			const minX = ax < p.x ? ax : ax - w;
			const minY = ay < p.y ? ay : ay - h;
			cx = minX + r;
			cy = minY + r;
		}

		cx = clamp01(cx);
		cy = clamp01(cy);

		const maxRByY = Math.max(minR, Math.min(cy, 1 - cy));
		const maxRByX = Math.max(minR, Math.min(cx, 1 - cx));
		r = Math.max(minR, Math.min(r, maxRByY, maxRByX));

		if (Math.abs(current.cx - cx) < 0.000001 && Math.abs(current.cy - cy) < 0.000001 && Math.abs(current.r - r) < 0.000001) {
			return current;
		}

		return { ...current, cx, cy, r };
	}

	private softSnapEllipseToOneToOne(current: EllipseItem, next: EllipseItem, handle?: SelectionHandleKey): EllipseItem {
		if (handle === 'rotate') return next;
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return next;

		const SNAP_TOLERANCE_PX = 6;
		const MIN_RADIUS = 0.0005;

		const nextWpx = Math.max(1, next.rx * 2 * this.imageNatW);
		const nextHpx = Math.max(1, next.ry * 2 * this.imageNatH);
		if (Math.abs(nextWpx - nextHpx) > SNAP_TOLERANCE_PX) return next;

		const currentWpx = Math.max(1, current.rx * 2 * this.imageNatW);
		const currentHpx = Math.max(1, current.ry * 2 * this.imageNatH);

		const driver: 'width' | 'height' =
			handle === 'left' || handle === 'right'
				? 'width'
				: handle === 'top' || handle === 'bottom'
					? 'height'
					: Math.abs(nextWpx - currentWpx) >= Math.abs(nextHpx - currentHpx)
						? 'width'
						: 'height';

		let rx = next.rx;
		let ry = next.ry;

		if (driver === 'width') {
			const targetWpx = nextWpx;
			rx = Math.max(MIN_RADIUS, clamp01((targetWpx / this.imageNatW) * 0.5));
			ry = Math.max(MIN_RADIUS, clamp01((targetWpx / this.imageNatH) * 0.5));
		} else {
			const targetHpx = nextHpx;
			rx = Math.max(MIN_RADIUS, clamp01((targetHpx / this.imageNatW) * 0.5));
			ry = Math.max(MIN_RADIUS, clamp01((targetHpx / this.imageNatH) * 0.5));
		}

		if (Math.abs(rx - next.rx) < 0.000001 && Math.abs(ry - next.ry) < 0.000001) return next;
		return { ...next, rx, ry };
	}

	private softSnapRectDraftToStep(current: RectItem, next: RectItem): RectItem {
		if (this.imageNatW <= 0 || this.imageNatH <= 0) return next;

		const SNAP_PX = 100;
		const SNAP_TOLERANCE_PX = 6;

		const maybeSoftSnapPx = (px: number): number => {
			const target = Math.max(1, Math.round(px / SNAP_PX) * SNAP_PX);
			return Math.abs(px - target) <= SNAP_TOLERANCE_PX ? target : px;
		};

		const nextWpx = Math.max(1, Math.round(next.w * this.imageNatW));
		const nextHpx = Math.max(1, Math.round(next.h * this.imageNatH));
		const snappedWpx = maybeSoftSnapPx(nextWpx);
		const snappedHpx = maybeSoftSnapPx(nextHpx);

		if (snappedWpx === nextWpx && snappedHpx === nextHpx) return next;

		let left = next.x;
		let right = next.x + next.w;
		let top = next.y;
		let bottom = next.y + next.h;

		const currLeft = current.x;
		const currRight = current.x + current.w;
		const currTop = current.y;
		const currBottom = current.y + current.h;

		if (snappedWpx !== nextWpx) {
			const snappedW = Math.max(1 / this.imageNatW, snappedWpx / this.imageNatW);
			const leftDelta = Math.abs(left - currLeft);
			const rightDelta = Math.abs(right - currRight);
			if (leftDelta <= rightDelta) {
				right = left + snappedW;
			} else {
				left = right - snappedW;
			}
		}

		if (snappedHpx !== nextHpx) {
			const snappedH = Math.max(1 / this.imageNatH, snappedHpx / this.imageNatH);
			const topDelta = Math.abs(top - currTop);
			const bottomDelta = Math.abs(bottom - currBottom);
			if (topDelta <= bottomDelta) {
				bottom = top + snappedH;
			} else {
				top = bottom - snappedH;
			}
		}

		const minW = 1 / this.imageNatW;
		const minH = 1 / this.imageNatH;
		left = clamp01(left);
		right = clamp01(right);
		top = clamp01(top);
		bottom = clamp01(bottom);
		if (right <= left) right = clamp01(left + minW);
		if (bottom <= top) bottom = clamp01(top + minH);

		return {
			...next,
			x: left,
			y: top,
			w: Math.max(minW, right - left),
			h: Math.max(minH, bottom - top)
		};
	}

	// 🔍 SEARCH: "drawing selection interaction" - begin item move/handle-edit interaction
	// Intent: Allow direct manipulation of existing objects (move + endpoint/handle edit) in ANY tool.
	// Alt+drag = duplicate the item then move the copy.
	// Shift+click = toggle item in/out of multi-selection.
	beginSelectionInteraction(point: PointN, alt = false, shift = false): boolean {
		if (!this.isEnabled) return false;
		const canMutateOnScreenPlane = this.canMutateOnScreenEditPlane;
		const geometryEditMode = this.isGeometryEditMode;
		const isItemPositionLocked = (itemId: string): boolean => {
			if (!canMutateOnScreenPlane) return true;
			const m = this.getLayerForItem(itemId)?.locked;
			return m === 'full' || m === 'position';
		};
		const hasLockedSelection = this.selectedItemIds.some((id) => isItemPositionLocked(id));

		// Single-item handle editing (only when exactly 1 selected)
		const selected = this.selectedItem;
		const displayW = this.displayW > 0 ? this.displayW : 1200;
		const displayH = this.displayH > 0 ? this.displayH : 1200;
		const handleRadius = Math.max(0.0045, 8 / Math.max(1, Math.min(displayW, displayH)));
		if (selected) {
			let handle = hitSelectionHandle(selected, point, handleRadius, displayW, displayH);
			if (handle && geometryEditMode && !this.isGeometryPointHandle(selected, handle.key)) {
				handle = null;
			}
			if (handle && !geometryEditMode) {
				const key = String(handle.key);
				const allowRectStandardHandleInSelectMode = this.isStandardRectSelectionHandle(selected, handle.key);
				const allowCurveHandleInSelectMode = this.isCurveSelectionHandleAllowedInSelectMode(selected, handle.key);
				const allowDimensionHandleInSelectMode = this.isDimensionSelectionHandleAllowedInSelectMode(selected, handle.key);
				const allowLineVertexHandleInSelectMode = this.isLineVertexHandleAllowedInSelectMode(selected, handle.key);
				const allowLineMidpointHandleInSelectMode = this.isLineMidpointHandleAllowedInSelectMode(selected, handle.key);
				if (key === 'radius' || key.startsWith('vertex-')) {
					if (!allowLineVertexHandleInSelectMode) handle = null;
				} else if (this.isGeometryPointHandle(selected, handle.key) && !this.isLineLikeEndpointItem(selected) && !allowRectStandardHandleInSelectMode && !allowCurveHandleInSelectMode && !allowDimensionHandleInSelectMode && !allowLineMidpointHandleInSelectMode) {
					handle = null;
				}
			}
			// 🔍 SEARCH: "selection state" | "hit test order" | "line endpoint drag select mode" - guard handle edits behind explicit geometry mode
			// CRITICAL for next agent:
			// 1) In Select mode, non-geometry clicks should move/select, never resize unexpectedly.
			// 2) Handle drags are enabled only when geometry mode is explicitly armed — EXCEPT line/arrow/wall start+end endpoints.
			// 3) do-not-break rule: avoid side-handle activation from interior clicks on filled shapes.
			// 4) Line endpoint handles (start/end) are always allowed in select mode so pulling extends/shrinks the line, not creates a new one.
			// 5) Rectangles are the exception for best-practice transforms: expose 8 resize handles + rotate directly in select mode.
			if (handle && !geometryEditMode) {
				const isLineEndpoint = this.isLineLikeEndpointItem(selected) && (handle.key === 'start' || handle.key === 'end');
				const allowRectStandardHandleInSelectMode = this.isStandardRectSelectionHandle(selected, handle.key);
				const allowCurveHandleInSelectMode = this.isCurveSelectionHandleAllowedInSelectMode(selected, handle.key);
				const allowDimensionHandleInSelectMode = this.isDimensionSelectionHandleAllowedInSelectMode(selected, handle.key);
				const allowLineVertexHandleInSelectMode = this.isLineVertexHandleAllowedInSelectMode(selected, handle.key);
				const allowLineMidpointHandleInSelectMode = this.isLineMidpointHandleAllowedInSelectMode(selected, handle.key);
				if (!isLineEndpoint && !allowRectStandardHandleInSelectMode && !allowCurveHandleInSelectMode && !allowDimensionHandleInSelectMode && !allowLineVertexHandleInSelectMode && !allowLineMidpointHandleInSelectMode) handle = null;
			}
			if (handle) {
				const isLineEndpointHandle = this.isLineLikeEndpointItem(selected) && (handle.key === 'start' || handle.key === 'end');
				if (isItemPositionLocked(selected.id)) return true;
				if (isLineEndpointHandle) {
					this.endpointEdit = { itemId: selected.id, endpoint: handle.key as EditableEndpointKey };
				} else {
					this.endpointEdit = null;
				}
				this.history.push(this.layers);
				this.selectionInteraction = { mode: 'handle', itemId: selected.id, handle: handle.key };
				return true;
			}
		}

		// Check if clicking on any currently-selected item → group move
		const hitSelectedId = this.selectedItemIds.find((id) => {
			const it = this.getItemById(id);
			if (!it) return false;
			const w = it.type === 'group' ? this.strokeWidth : it.width;
			const { imageWidth, imageHeight } = this.getHitTestImageSize();
			return isPointOnItem(it, point, this.defaultHitRadiusNorm(w), imageWidth, imageHeight);
		});

		if (hitSelectedId) {
			if (shift) {
				if (this.activeTool === 'select') {
					// 🔍 SEARCH: "shift click add edge" | "select additive piece" - Select+Shift adds only resolved piece target (no face-group expansion)
					// CRITICAL for next agent:
					// 1) Shift+click in Select mode is additive piece selection (single edge/face id).
					// 2) Do not auto-expand to polyline face group here.
					// 3) do-not-break rule: preserve non-select tools toggle-off behavior below.
					const shiftTarget = this.resolveSelectionClickTargetAtPoint(point, false);
					const addId = shiftTarget.itemId ?? this.hitTopItemId(point);
					if (addId && !this.selectedItemIds.includes(addId)) {
						this.selectedItemIds = [...this.selectedItemIds, addId];
						this.endpointEdit = null;
						this.shapeGeometryEditItemId = null;
						this.syncColorsFromItem(addId);
					}
					return true;
				}
				// Non-select tools keep prior toggle-off behavior.
				this.selectedItemIds = this.selectedItemIds.filter((id) => id !== hitSelectedId);
				this.endpointEdit = null;
				this.shapeGeometryEditItemId = null;
				return true;
			}
			if (!canMutateOnScreenPlane) return true;
			this.history.push(this.layers);
			if (hasLockedSelection) return true; // allow select, block move when any selected item is locked
			if (alt) {
				// Alt+drag: duplicate all selected items and drag the copies
				const clones: DrawingItem[] = [];
				const newIds: string[] = [];
				for (const id of this.selectedItemIds) {
					const it = this.getItemById(id);
					if (it) {
						const clone = duplicateItem(it);
						clones.push(clone);
						newIds.push(clone.id);
					}
				}
				this.items = [...this.items, ...clones];
				this.selectedItemIds = newIds;
				this.selectionInteraction = { mode: 'move', itemIds: newIds, startPoint: point, moved: false, isDuplicate: true };
			} else {
				this.selectionInteraction = { mode: 'move', itemIds: [...this.selectedItemIds], startPoint: point, moved: false, isDuplicate: false };
			}
			return true;
		}

		// Check if clicking on a NEW (unselected) item
		const id = this.hitTopItemId(point);
		if (!id) {
			// Empty space — clear selection (handled by caller or start marquee)
			return false;
		}
		const _hitType = this.getItemById(id)?.type ?? '?';
		const _tool = this.activeTool;

		// Shift+click on unselected item → add to selection (expand to face+edges if polyline face)
		if (shift) {
			const shiftTargetId = this.activeTool === 'select'
				? (this.resolveSelectionClickTargetAtPoint(point, false).itemId ?? id)
				: id;
			if (!this.selectedItemIds.includes(shiftTargetId)) {
				this.selectedItemIds = [...this.selectedItemIds, shiftTargetId];
			}
			this.endpointEdit = null;
			this.shapeGeometryEditItemId = null;
			this.syncColorsFromItem(shiftTargetId);
			return true;
		}

		// Plain click on new item → select it (expand to face+edges if it's a polyline face polygon)
		const expandedIds = this.activeTool === 'select' ? this.expandPolylineFaceGroup(id) : [id];
		this.selectedItemIds = expandedIds;
		this.endpointEdit = null;
		this.shapeGeometryEditItemId = null;
		this.syncColorsFromItem(id);
		if (geometryEditMode) return true;
		if (!canMutateOnScreenPlane) return true;
		this.history.push(this.layers);
		if (alt) {
			const item = this.getItemById(id);
			if (item) {
				const clone = duplicateItem(item);
				this.items = [...this.items, clone];
				this.selectedItemIds = [clone.id];
				this.selectionInteraction = { mode: 'move', itemIds: [clone.id], startPoint: point, moved: false, isDuplicate: true };
				return true;
			}
		}
		this.selectionInteraction = { mode: 'move', itemIds: expandedIds, startPoint: point, moved: false, isDuplicate: false };
		return true;
	}

	updateSelectionInteraction(point: PointN, modifiers: DrawModifiers = {}): void {
		const inter = this.selectionInteraction;
		if (inter.mode === 'none') return;

		if (inter.mode === 'marquee') {
			this.smartGuides.clear();
			this.selectionInteraction = { ...inter, currentPoint: point };
			return;
		}

		if (!this.canMutateOnScreenEditPlane && (inter.mode === 'handle' || inter.mode === 'move')) {
			this.smartGuides.clear();
			return;
		}

		if (inter.mode === 'handle') {
			const current = this.getItemById(inter.itemId);
			if (!current) return;
			const bypassFreeformHandleSnap = this.isFreeformArcControlHandle(current, inter.handle) || this.isFreeformDimensionOffsetHandle(current, inter.handle);
			if (inter.handle !== 'rotate' && !bypassFreeformHandleSnap) point = this.snapPointToGrid(point);
			const editRefW = this.imageNatW > 0 ? this.imageNatW : (this.displayW > 0 ? this.displayW : 1200);
			const editRefH = this.imageNatH > 0 ? this.imageNatH : (this.displayH > 0 ? this.displayH : 1200);
			let next: DrawingItem;
			if (current.type === 'polygon' && (!Array.isArray(current.points) || current.points.length === 0)) {
				next = this.resizeRegularPolygonByHandle(current, inter.handle, point);
			} else {
				next = editItemByHandle(current, inter.handle, point, editRefW, editRefH);
			}
			if (inter.handle === 'rotate' && (next.type === 'rect' || next.type === 'polygon')) {
				const rawRotation = this.normalizeAngleDeg((next as RectItem | PolygonItem).rotation ?? 0);
				next = {
					...(next as RectItem | PolygonItem),
					rotation: modifiers.shift
						? this.maybeSnapAngleDeg(rawRotation, 15, 7)
						: this.maybeSnapAngleDeg(rawRotation, 45, 10)
				} as typeof next;
			}
			if (current.type === 'rect' && next.type === 'rect') {
				next = this.snapRectResizeToStep(current, next, inter.handle);
				if (inter.handle === 'radius') {
					this.cornerRadius = Math.max(0, Math.min(50, Math.round((next.cornerRadius ?? 0) * 100)));
				}
			}
			if (current.type === 'ellipse' && next.type === 'ellipse') {
				next = this.softSnapEllipseToOneToOne(current, next, inter.handle);
			}
			if (inter.handle !== 'rotate' && !bypassFreeformHandleSnap) {
				next = this.shiftItemBySmartGuides(next, new Set([inter.itemId]));
			} else if (bypassFreeformHandleSnap) {
				this.smartGuides.clear();
			}
			this.patchItem(inter.itemId, next);
			return;
		}

		if (inter.mode === 'handle-area') {
			this.smartGuides.clear();
			point = this.snapPointToGrid(point);
			this.resizeSelectionAreaByHandle(inter.handle, point);
			return;
		}

		if (inter.mode === 'move-area') {
			this.smartGuides.clear();
			point = this.snapPointToGrid(point);
			const dx = point.x - inter.startPoint.x;
			const dy = point.y - inter.startPoint.y;
			if (Math.abs(dx) < 0.0002 && Math.abs(dy) < 0.0002) return;
			this.moveSelectionAreaByDelta(dx, dy);
			this.selectionInteraction = { ...inter, startPoint: point, moved: true };
			return;
		}

		// mode === 'move' — move all selected items
		if (inter.itemIds.length === 1) {
			const current = this.getItemById(inter.itemIds[0]);
			if (current?.type === 'measure' && isDimensionMeasureItem(current)) {
				const editRefW = this.imageNatW > 0 ? this.imageNatW : (this.displayW > 0 ? this.displayW : 1200);
				const editRefH = this.imageNatH > 0 ? this.imageNatH : (this.displayH > 0 ? this.displayH : 1200);
				const next = editItemByHandle(current, 'offset', point, editRefW, editRefH);
				this.smartGuides.clear();
				if (next.type !== 'measure' || Math.abs((next.dimensionOffset ?? 0) - (current.dimensionOffset ?? 0)) < 0.0000005) return;
				this.patchItem(current.id, next);
				this.selectionInteraction = { ...inter, startPoint: point, moved: true };
				return;
			}
		}
		const size = this.getDisplaySizeForPointerMath();
		const stepPx = this.getSelectionDragStepPx(modifiers);
		const rawDxPx = (point.x - inter.startPoint.x) * size.w;
		const rawDyPx = (point.y - inter.startPoint.y) * size.h;
		const quantDxPx = Math.round(rawDxPx / stepPx) * stepPx;
		const quantDyPx = Math.round(rawDyPx / stepPx) * stepPx;
		let dx = quantDxPx / size.w;
		let dy = quantDyPx / size.h;
		if (Math.abs(quantDxPx) < 0.5 && Math.abs(quantDyPx) < 0.5) {
			this.smartGuides.clear();
			return;
		}
		const selectedBounds = this.boundsForItemIds(inter.itemIds);
		if (selectedBounds) {
			const active = {
				minX: selectedBounds.minX + dx,
				minY: selectedBounds.minY + dy,
				maxX: selectedBounds.maxX + dx,
				maxY: selectedBounds.maxY + dy
			};
			const snapped = this.applySmartGuidesToBounds(active, new Set(inter.itemIds));
			dx += snapped.dx;
			dy += snapped.dy;
		}
		for (const itemId of inter.itemIds) {
			const current = this.getItemById(itemId);
			if (current) {
				const next = moveItemByDelta(current, dx, dy);
				this.patchItem(itemId, next);
			}
		}
		this.selectionInteraction = {
			...inter,
			startPoint: { x: inter.startPoint.x + dx, y: inter.startPoint.y + dy },
			moved: true
		};
	}

	endSelectionInteraction(): void {
		const inter = this.selectionInteraction;
		this.smartGuides.clear();
		if (inter.mode === 'marquee') {
			// Finalize marquee with directional object rules:
			// Left→Right = enclosed only, Right→Left = touched/overlap.
			const sx = inter.startPoint.x, sy = inter.startPoint.y;
			const cx = inter.currentPoint.x, cy = inter.currentPoint.y;
			const marquee: ItemBounds = {
				minX: Math.min(sx, cx), minY: Math.min(sy, cy),
				maxX: Math.max(sx, cx), maxY: Math.max(sy, cy)
			};
			const leftToRight = cx >= sx;
			const w = marquee.maxX - marquee.minX;
			const h = marquee.maxY - marquee.minY;
			const MIN_AREA_EDGE = 0.002;
			if (inter.target === 'area') {
				const nextArea = (w >= MIN_AREA_EDGE && h >= MIN_AREA_EDGE) ? marquee : null;
				if (!nextArea) {
					this.selectionAreaSelected = false;
				} else {
					const nextSelection = this.applyAreaSetMode(inter.setMode, nextArea, inter.baseSelectionArea, this.areaSelectionMode);
					if (nextSelection) {
						this.setActiveAreaSelection(nextSelection.bounds, nextSelection.mode, nextSelection.parts);
						this.selectionAreaSelected = true;
					} else {
						this.setActiveAreaSelection(null);
						this.selectionAreaSelected = false;
					}
				}
				this.selectedItemIds = [];
			} else {
				this.selectionAreaSelected = false;
				const ids = this.allItems
					.filter((it) => leftToRight ? isItemFullyInMarquee(it, marquee) : isItemInMarquee(it, marquee))
					.map((it) => it.id);
				this.selectedItemIds = this.applySelectionSetMode(inter.setMode, ids, inter.baseSelectionIds);
			}
			this.selectionInteraction = { mode: 'none' };
			return;
		}
		if (inter.mode === 'move-area') {
			this.selectionInteraction = { mode: 'none' };
			return;
		}
		if (inter.mode === 'handle-area') {
			this.selectionInteraction = { mode: 'none' };
			return;
		}
		if (inter.mode === 'move' && !inter.moved) {
			if (inter.isDuplicate) {
				// Undo: duplicate was created but not moved, remove the clones
				const prev = this.history.undo(this.layers);
				if (prev) this.layers = prev;
				this.selectedItemIds = [];
			} else {
				// Click without drag on already-selected item — pop the unnecessary history entry
				this.history.pop();
			}
		}
		this.selectionInteraction = { mode: 'none' };
	}

	/** Get the current marquee rect in normalized coords, or null. */
	get marqueeRect(): ItemBounds | null {
		const inter = this.selectionInteraction;
		if (inter.mode !== 'marquee') return null;
		const sx = inter.startPoint.x, sy = inter.startPoint.y;
		const cx = inter.currentPoint.x, cy = inter.currentPoint.y;
		return {
			minX: Math.min(sx, cx), minY: Math.min(sy, cy),
			maxX: Math.max(sx, cx), maxY: Math.max(sy, cy)
		};
	}

	beginDraw(point: PointN, modifiers: DrawModifiers = {}): void {
		if (!this.isEnabled) return;
		// 🔍 SEARCH: "integer geometry policy" | "draw input quantization"
		// CRITICAL for next agent:
		// 1) point is normalized float here; only grid snap is applied by default.
		// 2) If enforcing integer geometry globally, add image-px quantization AFTER grid/precision snap and BEFORE draft creation.
		// 3) do-not-break rule: keep select/marquee/fill/picker interactions in normalized space unless explicitly opted-in.
		// 🔍 SEARCH: "snap priority begin draw" | "grid stage only" - beginDraw uses resolver with grid-only stage for parity
		// CRITICAL for next agent:
		// 1) beginDraw intentionally keeps guide/reference stages disabled to preserve existing interactions.
		// 2) Grid stage remains the only active pre-routing snap here.
		// 3) do-not-break rule: do not enable guides in beginDraw without explicit UX requirement.
		if (!!modifiers.alt && this.activeTool === 'line') this.engageTemporaryLineAltSnapOverride(this.activeTool);
		const temporaryLineAltSnapBypass = this.isTemporaryLineAltSnapBypass(modifiers);
		const bypassArcDraftSnap = this.activeTool === 'arc';
		point = temporaryLineAltSnapBypass
			|| bypassArcDraftSnap
			? point
			: this.resolvePointBySnapPriority(point, {
				referenceGeometry: false,
				guides: false,
				grid: true,
				pixel: false
			});
		this.closeLoopPreview = null;
		const clickCount = Math.max(1, Math.floor(modifiers.clickCount ?? 1));

		if (
			this.activeTool === 'tape-measure' &&
			this.measurePreviewArmed &&
			this.isPreviewMeasureSubtool() &&
			this.draftItem?.type === 'measure'
		) {
			this.measurePreviewCommitRequested = true;
			this.updateDraw(point, modifiers);
			this.isDrawing = true;
			return;
		}

		if (this.isDimensionPlacementActive && this.draftItem?.type === 'measure') {
			this.dimensionPlacementCommitRequested = true;
			this.updateDraw(point, modifiers);
			this.isDrawing = true;
			return;
		}

		// 🔍 SEARCH: "auto dimensions click commit" | "linked room auto dimension set" - Auto Dimensions is a one-click generation tool, not a freehand tape-measure draft.
		// CRITICAL for next agent:
		// 1) Clicking an eligible room/closed-shape target creates or refreshes one linked 4-side dimension set plus the inside size label.
		// 2) Invalid clicks must remain a no-op here; the canvas layer owns the user-facing hint/toast.
		// 3) do-not-break rule: manual Measure/Dimension/Guide family flows above remain unchanged.
		if (this.activeTool === 'tape-measure' && this.activeMeasureSubtool === 'auto-dimensions') {
			const target = this.getAutoDimensionTargetAtPoint(point);
			if (!target) {
				this.isDrawing = false;
				return;
			}
			this.resetMeasurePreviewState();
			this.draftItem = null;
			this.createOrRefreshAutoDimensionSetForTarget(target.itemId);
			this.isDrawing = false;
			return;
		}

		if (this.activeTool === 'select-area') {
			if (this.beginSelectionInteraction(point, !!modifiers.alt, !!modifiers.shift)) {
				this.selectionAreaSelected = false;
				this.isDrawing = true;
				return;
			}
			const setMode = this.resolveSelectionSetMode(modifiers);
			this.selectedItemIds = [];
			if (setMode === 'replace') this.selectionAreaSelected = false;
			this.selectionInteraction = {
				mode: 'marquee',
				startPoint: point,
				currentPoint: point,
				setMode,
				target: 'area',
				baseSelectionIds: [],
				baseSelectionArea: this.cloneActiveAreaSelection(this.activeAreaSelection)
			};
			this.isDrawing = true;
			return;
		}

		// Select tool: pure selection interaction
		if (this.activeTool === 'select') {
			// 🔍 SEARCH: "object select piece part block" - Object Select click-count policy routing
			// CRITICAL: 1) 1=piece 2=part 3+=block. 2) Clicking already-selected piece may start move/handle interaction.
			const objectPolicy = resolveSelectionClickPolicy('object-select', clickCount);
			const objectSnapEndpoint = this.resolveObjectSelectSnapEndpointAtPoint(point);
			const objectPoint = objectSnapEndpoint
				? { x: objectSnapEndpoint.point.x, y: objectSnapEndpoint.point.y }
				: point;
			const objectTarget = objectSnapEndpoint
				? this.classifySelectionClickTarget(objectSnapEndpoint.itemId)
				: this.resolveSelectionClickTargetAtPoint(objectPoint, false);
			
			const autoDimensionSetIds = clickCount >= 2 && !modifiers.shift && !modifiers.alt
				? this.getAutoDimensionSetSelectionIdsForItem(objectTarget.itemId ?? objectSnapEndpoint?.itemId ?? this.hitTopItemId(objectPoint))
				: [];
			if (autoDimensionSetIds.length > 0) {
				this.exitTemporaryCrossToolEditMode();
				this.selectedItemIds = autoDimensionSetIds;
				this.endpointEdit = null;
				this.shapeGeometryEditItemId = null;
				this.selectionInteraction = { mode: 'none' };
				this.syncColorsFromItem(autoDimensionSetIds[0]);
				this.isDrawing = false;
				return;
			}
			// 🔍 SEARCH: "shift click add one item" | "shift endpoint edge add" - Select+Shift click must add exactly one target item regardless of click streak
			// CRITICAL for next agent:
			// 1) Shift additive path bypasses piece/part/block routing entirely.
			// 2) Endpoint snap (if present) must add exactly that one edge id.
			// 3) do-not-break rule: face clicks add exactly one face id (no connected edge expansion).
			// 🔍 SEARCH: "shift click add one item" | "shift add edge face" - Shift+click adds edge or face+edges to selection
			// CRITICAL for next agent:
			// 1) Shift+click edge = add exactly one edge id.
			// 2) Shift+click face interior = add face + all connected border edges (same as piece+face).
			// 3) Endpoint snap (if present) adds exactly that one edge.
			// 4) do-not-break rule: shift bypasses piece/part/block routing; addToSelection=true passed to helpers.
			if (!!modifiers.shift && !modifiers.alt) {
				if (objectTarget.kind === 'face' && objectTarget.itemId) {
					// Face shift-click: add face + all connected edges
					this.selectFaceWithConnectedEdgesFromSeedId(objectTarget.itemId, true);
					
				} else {
					// Edge shift-click: add exactly one edge
					const addId = objectSnapEndpoint?.itemId
						?? (objectTarget.kind === 'edge' ? objectTarget.itemId : null)
						?? this.resolveAdditivePieceTargetIdAtPoint(objectPoint);
					if (addId && !this.selectedItemIds.includes(addId)) {
						this.selectedItemIds = [...this.selectedItemIds, addId];
						this.endpointEdit = null;
						this.shapeGeometryEditItemId = null;
						this.syncColorsFromItem(addId);
					}
					
				}
				this.selectionInteraction = { mode: 'none' };
				this.isDrawing = false;
				return;
			}
			if (objectPolicy !== 'draw' && objectPolicy !== 'none' && objectTarget.kind !== 'none') {
				if (
					objectPolicy === 'piece' &&
					!modifiers.shift &&
					!modifiers.alt &&
					!!objectTarget.itemId &&
					this.selectedItemIds.includes(objectTarget.itemId) &&
					this.beginSelectionInteraction(objectPoint, false, false)
				) {
					
					this.isDrawing = this.selectionInteraction.mode !== 'none';
					return;
				}
				const applied = this.applySelectionPolicyAtPoint(objectPolicy, objectPoint, objectTarget, !!modifiers.shift);
				
				if (applied) {
					this.selectionInteraction = { mode: 'none' };
					this.isDrawing = false;
					return;
				}
			}
			if (!this.beginSelectionInteraction(objectPoint, !!modifiers.alt, !!modifiers.shift)) {
				if (this.beginAreaTransformInteraction(point, modifiers)) {
					this.isDrawing = true;
					return;
				}
				// Empty space: start marquee with explicit set-math mode.
				const setMode = this.resolveSelectionSetMode(modifiers);
				if (setMode === 'replace') {
					this.selectedItemIds = [];
					this.shapeGeometryEditItemId = null;
					this.selectionAreaSelected = false;
				}
				this.selectionInteraction = {
					mode: 'marquee',
					startPoint: point,
					currentPoint: point,
					setMode,
					target: 'objects',
					baseSelectionIds: [...this.selectedItemIds],
					baseSelectionArea: this.cloneActiveAreaSelection(this.activeAreaSelection)
				};
			}
			this.isDrawing = this.selectionInteraction.mode !== 'none';
			return;
		}

		// Picker tool always picks
		if (this.activeTool === 'picker') {
			this.pickColorFromItems(point);
			return;
		}

		// Lock guard: block pixel-writing tools on locked layers
		if (this.isPixelLocked) return;
		// Fill bucket: flood-fill SVG items (bucket mode) or start gradient drag (gradient mode)
		if (this.activeTool === 'fill-bucket') {
			// 🔍 SEARCH: gradient-init
			if (this.fillMode === 'gradient') {
				let clip: { x: number; y: number; w: number; h: number } | undefined;
				if (this.areaSelectionBounds) {
					const sa = this.areaSelectionBounds;
					if (sa) {
						clip = {
							x: sa.minX,
							y: sa.minY,
							w: Math.max(0.001, sa.maxX - sa.minX),
							h: Math.max(0.001, sa.maxY - sa.minY)
						};
					}
				} else if (this.fillSelectionOnly && this.selectedItemIds.length > 0) {
					const selected = this.selectedItems;
					if (selected.length > 0) {
						const b = selected.map((it) => getItemBounds(it)).reduce((acc, cur) => ({
							minX: Math.min(acc.minX, cur.minX),
							minY: Math.min(acc.minY, cur.minY),
							maxX: Math.max(acc.maxX, cur.maxX),
							maxY: Math.max(acc.maxY, cur.maxY)
						}), { minX: 1, minY: 1, maxX: 0, maxY: 0 });
						clip = { x: b.minX, y: b.minY, w: Math.max(0.001, b.maxX - b.minX), h: Math.max(0.001, b.maxY - b.minY) };
					}
				}
				this.draftItem = {
					id: createId('grad'),
					type: 'gradient',
					x1: point.x, y1: point.y,
					x2: point.x, y2: point.y,
					colorFrom: this.strokeColor,
					colorTo: this.fillColor,
					gradientType: this.gradientType,
					reverse: this.gradientReverse,
					midpoint: this.gradientMidpoint,
					dither: this.gradientDither,
					clip,
					color: this.strokeColor,
					width: 0,
					opacity: this.opacity,
					createdAt: Date.now(),
				} satisfies GradientItem;
				this.isDrawing = true;
				return;
			}
			const idsToFill = this.fillMode === 'smart'
				? this.resolveSmartFillTargetIds(point)
				: this.resolveBucketTargetIds(point);
			if (idsToFill.length === 0) {
				this.clearFillPreview();
				return;
			}
			if (this.fillPreviewEnabled) {
				const prev = this.bucketPreviewItemIds;
				const same = prev.length === idsToFill.length && prev.every((id, i) => id === idsToFill[i]) && this.bucketPreviewColor === this.strokeColor;
				if (!same) {
					this.bucketPreviewItemIds = idsToFill;
					this.bucketPreviewColor = this.strokeColor;
					return;
				}
			}
			this.applyBucketFill(idsToFill);
			this.clearFillPreview();
			return;
		}
		// Straighten: record start point; rotation computed in updateDraw
		if (this.activeTool === 'straighten') {
			this.straightenStartPoint = point;
			this.isDrawing = true;
			return;
		}
		if (this.activeTool === 'lasso') {
			this.selectedItemIds = [];
			this.lassoPoints = [point];
			this.isDrawing = true;
			return;
		}
		if (this.activeTool === 'text' || this.activeTool === 'vector-annotations') {
			this.textBackground = this.activeTool === 'vector-annotations';
			// If currently editing text, let the input's blur handler commit it
			if (this.isTextEditing) return;
			// 🔍 SEARCH: "text click select" - single click on placed text item SELECTS (not edits)
			// Intent: select → drag to move; double-click or F2 to enter edit mode.
			const CLICK_R = 0.015;
			const visLayers = [...this.layers]
				.filter(l => l.visible && !l.locked)
				.sort((a, b) => b.order - a.order);
			const imageShortSide = this.getImageShortSideForStrokeSizing();
			let hitText: DrawingItem | undefined;
			for (const layer of visLayers) {
				hitText = [...layer.items].reverse().find(
					(it) => it.type === 'text' && isPointOnItem(it, point, CLICK_R, imageShortSide)
				);
				if (hitText) break;
			}
			if (hitText && hitText.type === 'text') {
				this.selectedItemIds = [hitText.id];
				this.syncColorsFromItem(hitText.id);
				// Set up for drag/move (same pattern as select tool)
				this.history.push(this.layers);
				this.selectionInteraction = { mode: 'move', itemIds: [hitText.id], startPoint: point, moved: false, isDuplicate: false };
				this.isDrawing = true;
				return;
			}
			// New text on empty space: start in edit mode
			this.selectedItemIds = [];
			this.textEditingItemId = null;
			this.isTextEditing = true;
			this.textAnchor = point;
			this.textValue = '';
			return;
		}
		if (this.activeTool === 'node-edit') {
			// Check if clicking near a bezier control handle of the selected item
			const selBez = this.selectedItemIds.length === 1
				? (this.getItemById(this.selectedItemIds[0]))
				: null;
			if (selBez?.type === 'bezier') {
				const SNAP_R = 0.025;
				const handles = [
					{ key: 'x1' as const,  x: selBez.x1,   y: selBez.y1 },
					{ key: 'cp1' as const, x: selBez.cp1x, y: selBez.cp1y },
					{ key: 'cp2' as const, x: selBez.cp2x, y: selBez.cp2y },
					{ key: 'x2' as const,  x: selBez.x2,   y: selBez.y2 },
				];
				const hit = handles.find((h) => Math.hypot(h.x - point.x, h.y - point.y) < SNAP_R);
				if (hit) {
					this.history.push(this.layers); // snapshot before drag
					this.nodeEditHandle = { key: hit.key, itemId: selBez.id };
					this.isDrawing = true;
					return;
				}
			}
			// No bezier handle hit — fall through to regular selection (click body to select)
			if (this.beginSelectionInteraction(point, !!modifiers.alt, !!modifiers.shift)) {
				this.isDrawing = true;
				return;
			}
			if (!modifiers.shift) this.selectedItemIds = [];
			this.isDrawing = false;
			return;
		}
		if (this.activeTool === 'eraser') {
			this.resetEraserStrokeTargetLock();
			this.eraseAtPointer(point, modifiers, true);
			this.isDrawing = true;
			return;
		}

		if (this.activeTool === 'offset') {
			this.resetChain();
			this.chainSegmentCenterStart = null;
			const started = this.beginOffsetDraft(point);
			if (!started) {
				this.offsetDraft = null;
				this.offsetPreviewDistancePx = null;
				this.draftItem = null;
				this.isDrawing = false;
			}
			return;
		}

		// 🔍 SEARCH: "line tool piece part routing" - line-like tools keep draw-first single click; multi-click maps to piece/part with face double-click escalation
		// CRITICAL: 1) line-like: 1=draw, 2=piece, 3+=part. 2) Double-click on polyline face escalates to connected faces + outer border edges. 3) Triple-click must not select connected block.
		const isLineLikeDrawTool = this.activeTool === 'line' || this.activeTool === 'dashed-line' ||
			this.activeTool === 'arrow' || this.activeTool === 'double-arrow';
		const isShapeDrawTool = this.isShapeDrawTool(this.activeTool);
		
		if (isLineLikeDrawTool && clickCount >= 2 && this.draftItem) {
			// Cancel pending draft so multi-click can proceed to selection
			this.cancelDraw();
		}
		if (isLineLikeDrawTool && clickCount === 2 && this.selectedItemIds.length === 1) {
			const selectedId = this.selectedItemIds[0];
			const selectedItem = this.getItemById(selectedId);
			const endpointHit = this.getLineContinuationEndpointAtPoint(point, this.getLineEndpointToleranceNorm(), false);
			const bodyHit = this.resolveSelectionClickTargetAtPoint(point, true);
			const hitSelectedLine = (
				!!endpointHit && endpointHit.itemId === selectedId
			) || (
				bodyHit.kind === 'edge' && bodyHit.itemId === selectedId
			);
			if (hitSelectedLine && this.isLineLikeEndpointItem(selectedItem) && this.finishLineLikeEditMode()) {
				return;
			}
		}
		if (isLineLikeDrawTool) {
			const lineLikePolicy = resolveSelectionClickPolicy('line-like', clickCount);
			if (lineLikePolicy !== 'draw' && lineLikePolicy !== 'none') {
				const lineLikeTarget = this.resolveSelectionClickTargetAtPoint(point, true);
				const lineLikeTargetItem = lineLikeTarget.itemId ? this.getItemById(lineLikeTarget.itemId) : null;
				
				if (clickCount >= 3) {
					
				}
				if (clickCount === 2) {
					
				}
				// 🔍 SEARCH: "line tool temporary shape edit" | "editing rectangle without switching tool" - double-clicking a face while Line stays active arms shape edit mode in-place.
				// CRITICAL for next agent:
				// 1) This bypasses piece/block selection for the face case so the edited shape stays single-selected.
				// 2) activeTool remains line/dashed/arrow; only geometry edit state changes.
				// 3) Esc exits this temporary mode via exitTemporaryCrossToolEditMode().
				if (
					clickCount === 2 &&
					lineLikePolicy === 'piece' &&
					lineLikeTarget.kind === 'face' &&
					lineLikeTarget.itemId &&
					this.isCrossToolEditableShapeItem(lineLikeTargetItem) &&
					!(lineLikeTargetItem && this.isPolylineFacePolygon(lineLikeTargetItem)) &&
					this.beginTemporaryShapeEditMode(lineLikeTarget.itemId)
				) {
					this.selectionInteraction = { mode: 'none' };
					this.isDrawing = false;
					return;
				}
				let applied = false;
				// 🔍 SEARCH: "line double-click split room" - escalate face double-click from piece to connected B/C + outer border edges
				// CRITICAL: this applies only when target is face; edge double-click semantics remain unchanged.
				if (
					clickCount === 2 &&
					lineLikePolicy === 'piece' &&
					lineLikeTarget.kind === 'face' &&
					!!lineLikeTarget.itemId
				) {
					applied = this.selectConnectedPolylineFacesWithBorderEdgesFromSeedId(lineLikeTarget.itemId, !!modifiers.shift)
						|| this.applyGeometrySelection([lineLikeTarget.itemId], !!modifiers.shift);
				}
				if (!applied) {
					applied = this.applySelectionPolicyAtPoint(lineLikePolicy, point, lineLikeTarget, !!modifiers.shift);
				}
				
				if (applied) {
					this.selectionInteraction = { mode: 'none' };
					this.isDrawing = false;
					return;
				}
			}
		}

		// 🔍 SEARCH: "measure tool double-click select" | "tape measure draw-first selection gate"
		// CRITICAL for next agent:
		// 1) Tape Measure must stay draw-first on single click so taking a measurement over existing objects does not hijack selection.
		// 2) Existing-object selection under Tape Measure is intentionally delayed to double-click so users can still inspect/move an object when needed.
		// 3) do-not-break rule: reuse beginSelectionInteraction here so non-geometry items (for example rectangles/text) keep their normal selection behavior.
		const isMeasureDrawTool = this.activeTool === 'tape-measure';
		if (this.isDimensionMeasureToolActive() && clickCount === 1) {
			const hitDimension = this.resolveDimensionItemAtPoint(point);
			if (hitDimension && this.beginDimensionOffsetInteraction(hitDimension.id, point)) {
				this.dimensionStartHintVisible = false;
				this.isDrawing = true;
				return;
			}
			const snappedSource = this.resolveDimensionSourceAtPoint(point);
			if (snappedSource && this.isDimensionSourceInteriorClick(snappedSource, point)) {
				const existingSourceDimension = this.findExistingDimensionForSource(snappedSource);
				if (!existingSourceDimension && this.beginDimensionDraftFromSource(snappedSource, point)) {
					return;
				}
				this.dimensionStartHintVisible = false;
				this.dimensionPlacementCommitRequested = false;
				this.isDrawing = false;
				return;
			}
			const snappedAnchor = this.resolveDimensionAnchorAtPoint(point);
			if (!snappedAnchor) {
				this.dimensionStartHintVisible = true;
				this.dimensionPlacementCommitRequested = false;
				this.isDrawing = false;
				return;
			}
			this.dimensionStartHintVisible = false;
			this.selectedItemIds = [];
			this.resetChain();
			this.chainSegmentCenterStart = null;
			this.draftItem = startMeasureDraft(snappedAnchor.point, this.styleState, 'dimension');
			this.dimensionPlacementStage = 'pick-end';
			this.dimensionPlacementCommitRequested = false;
			this.isDrawing = true;
			return;
		}
		if (
			isMeasureDrawTool &&
			!this.measurePreviewArmed &&
			clickCount >= 2 &&
			this.beginSelectionInteraction(point, !!modifiers.alt, !!modifiers.shift)
		) {
			this.isDrawing = true;
			return;
		}

		// 🔍 SEARCH: "shape tool temporary line edit" | "editing line without switching shape tool" - double-clicking a line from the Shape family arms endpoint editing while Shape remains the active toolbar tool.
		// CRITICAL for next agent:
		// 1) Restrict this to double-click + shape-family tools so normal single-click selection/move behavior stays intact.
		// 2) Only true line-like endpoint items (line/arrow/wall) may enter this path.
		// 3) Esc exits back to the original shape tool without changing activeTool.
		if (isShapeDrawTool && clickCount === 2) {
			const shapeTarget = this.resolveSelectionClickTargetAtPoint(point, false);
			const shapeTargetItem = shapeTarget.itemId ? this.getItemById(shapeTarget.itemId) : null;
			if (
				shapeTarget.kind === 'edge' &&
				shapeTarget.itemId &&
				this.isLineLikeEndpointItem(shapeTargetItem) &&
				this.beginTemporaryLineEditMode(shapeTarget.itemId, point)
			) {
				this.selectionInteraction = { mode: 'none' };
				this.isDrawing = false;
				return;
			}
		}

		if (this.activeTool === 'rect' && this.shapeContinuation && this.beginArmedShapeContinuation()) {
			return;
		}

		if (this.activeTool === 'rect' && modifiers.alt && this.tryCutRectEdgeForShapeContinuation(point)) {
			return;
		}

		const lineReselectAfterEscapeArmed = this.activeTool === 'line' && clickCount === 1 && !modifiers.alt && !modifiers.lineChainRearm && this.lineReselectAfterEscapeArmed;
		if (lineReselectAfterEscapeArmed) this.lineReselectAfterEscapeArmed = false;

		if (this.isLineLikeDrawTool() && clickCount === 1 && !temporaryLineAltSnapBypass) {
			const continuation = this.getLineContinuationEndpointAtPoint(point, this.getLineEndpointToleranceNorm());
			if (continuation) {
				const selectedContinuationItem = this.getItemById(continuation.itemId);
				if (
					this.selectedItemIds.length === 1 &&
					this.selectedItemIds[0] === continuation.itemId &&
					this.isLineLikeEndpointItem(selectedContinuationItem)
				) {
					this._extendCandidate = null;
					this.resetChain();
					if (this.beginSelectionInteraction(point, false, !!modifiers.shift)) {
						this.isDrawing = true;
						return;
					}
				}

				const extendCandidateItem = this.getItemById(continuation.itemId);
				if (
					this.selectedItemIds.length === 1 &&
					this.selectedItemIds[0] === continuation.itemId &&
					this.isLineLikeEndpointItem(extendCandidateItem)
				) {
					const lineLikeItem = extendCandidateItem as LineItem | ArrowItem;
					const origAngle = Math.atan2(lineLikeItem.y2 - lineLikeItem.y1, lineLikeItem.x2 - lineLikeItem.x1) * (180 / Math.PI);
					this._extendCandidate = { itemId: continuation.itemId, endpoint: continuation.endpoint, origAngleDeg: origAngle };
				} else {
					this._extendCandidate = null;
				}
				if (this.beginLineLikeContinuationFromEndpoint(continuation, modifiers)) return;
			}

			const lineBodyTargetId = this.resolveLineBodySelectionTargetIdAtPoint(point);
			if (lineBodyTargetId) {
				this.resetChain();
				if (this.beginSelectionInteraction(point, false, !!modifiers.shift)) {
					this.isDrawing = true;
					return;
				}
			}

			const genericHitId = this.hitTopItemId(point);
			const genericHitItem = genericHitId ? this.getItemById(genericHitId) : null;
			if (
				genericHitItem &&
				genericHitItem.type !== 'line' &&
				genericHitItem.type !== 'arrow' &&
				!this.isPolylineFacePolygon(genericHitItem) &&
				this.beginSelectionInteraction(point, false, !!modifiers.shift)
			) {
				this.resetChain();
				this.isDrawing = true;
				return;
			}
		}

		const canContinueFromEndpoint = this.activeTool === 'wall' || this.activeTool === 'rect';
		if (canContinueFromEndpoint && !temporaryLineAltSnapBypass) {
			const continuation = this.getLineContinuationEndpointAtPoint(point, this.getLineEndpointToleranceNorm());
			if (continuation && this.beginLineLikeContinuationFromEndpoint(continuation, modifiers)) return;
		}

		if (this.activeTool === 'wall') {
			this.commitWallPoint(point, modifiers);
			return;
		}

		// 🔍 SEARCH: "line single-click draw first" | "selection interaction steal click" - dashed/arrow-style line tools must not let generic single-click selection block drawing on existing shapes.
		// CRITICAL for next agent:
		// 1) Dashed/Arrow/Double-Arrow already route multi-click selection above; single-click must stay draw-first.
		// 2) Plain Line is handled above with edit-first-on-existing-line behavior, then falls through to draw on empty space.
		// 3) beginSelectionInteraction remains enabled for other tools and for explicit select-mode editing.
		// 4) do-not-break rule: endpoint continuation logic above still handles non-Line tool continuation before this gate.
		const allowSingleClickSelectionInteraction = !isLineLikeDrawTool && !isMeasureDrawTool;
		// For non-line-like drawing tools: if clicking on selected item or on any existing item,
		// enter selection interaction (move/handle) instead of starting a new draw.
		// Alt+drag = duplicate selected item.
		if (allowSingleClickSelectionInteraction && this.beginSelectionInteraction(point, !!modifiers.alt, !!modifiers.shift)) {
			this.isDrawing = true;
			return;
		}

		if (this.isAreaTransformClickTool(this.activeTool) && this.beginAreaTransformInteraction(point, modifiers)) {
			this.isDrawing = true;
			return;
		}

		// Alt+click on empty space → pick color shortcut
		if (modifiers.alt && !temporaryLineAltSnapBypass) {
			this.pickColorFromItems(point);
			return;
		}

		// Empty space — clear selection and start new drawing
		this.selectedItemIds = [];
		this.resetChain();
		this.chainSegmentCenterStart = null;
		if (this.isRetouchActiveTool(this.activeTool)) {
			//llog('DRAW', 'RETOUCH_APPLY_BEGIN', `subtool=${this.activeRetouchSubtool}`, `tool=${this.activeTool}`);
		}

		if (this.activeTool === 'brush') this.draftItem = startBrushDraft(point, this.styleState);
		else if (this.activeTool === 'pen') this.draftItem = startPenDraft(point, this.styleState);
		else if (this.activeTool === 'line') { const _ld = startLineDraft(point, this.styleState); this.draftItem = this.lineStyle !== 'solid' ? { ..._ld, dash: this.lineStyle } : _ld; }
		else if (this.activeTool === 'dashed-line') this.draftItem = { ...startLineDraft(point, this.styleState), dash: 'dashed' };
		else if (this.activeTool === 'arrow') this.draftItem = startArrowDraft(point, this.styleState);
		else if (this.activeTool === 'double-arrow') this.draftItem = { ...startArrowDraft(point, this.styleState), startHead: true };
		else if (this.activeTool === 'rect') {
			const rounded = this.activeShapeSubtool === 'rounded-rect';
			const base = startRectDraft(point, this.styleState);
			this.draftItem = {
				...base,
				dash: this.lineStyle,
				strokeAlign: this.strokeAlign,
				cornerRadius: rounded ? this.cornerRadius / 100 : 0
			};
		}
		else if (this.activeTool === 'rotated-rect') {
			// Snap the starting rotation to angleSnapStep if configured
			const rawAngle = this.overlayRotation || 0;
			const snappedAngle = this.angleSnapStep > 0
				? Math.round(rawAngle / this.angleSnapStep) * this.angleSnapStep
				: rawAngle;
			this.draftItem = {
				...startRectDraft(point, this.styleState),
				dash: this.lineStyle,
				rotation: snappedAngle,
				strokeAlign: this.strokeAlign,
				cornerRadius: 0
			};
		}
		else if (this.activeTool === 'ellipse') this.draftItem = { ...startEllipseDraft(point, this.styleState), dash: this.lineStyle, strokeAlign: this.strokeAlign };
		else if (this.activeTool === 'polygon') {
			this.draftItem = { ...startPolygonDraft(point, this.styleState, this.polygonSides), dash: this.lineStyle, strokeAlign: this.strokeAlign };
		}
		else if (this.activeTool === 'arc') this.draftItem = startArcDraft(point, this.styleState);
		else if (this.activeTool === 'pie') this.draftItem = startPieDraft(point, this.styleState);
		else if (this.activeTool === 'ruler') this.draftItem = startRulerDraft(point, this.styleState);
		// 🔍 SEARCH: "guide lines edge start" | "guide line source metadata"
		// CRITICAL for next agent:
		// 1) Guide Lines stores the clicked source edge id/key only when the first click lands on the interior of a measurable edge.
		// 2) The draft still stays a normal measure line so readout distance keeps following the perpendicular cursor drag.
		// 3) do-not-break rule: plain Measure/Guide Point drafts still start as free-space measure geometry here.
		else if (this.activeTool === 'tape-measure') {
			const guideLineSource = this.activeMeasureSubtool === 'guide-lines'
				? this.resolveDimensionSourceAtPoint(point)
				: null;
			const guideLineSourceSegment = guideLineSource && this.isDimensionSourceInteriorClick(guideLineSource, point)
				? { itemId: guideLineSource.itemId, edgeKey: guideLineSource.edgeKey }
				: null;
			const nextMeasureDraft = startMeasureDraft(point, this.styleState, this.getStoredMeasureKind(), { measureFrom: this.dimensionMeasureFrom });
			this.draftItem = guideLineSourceSegment
				? {
					...nextMeasureDraft,
					dimensionSourceItemId: guideLineSourceSegment.itemId,
					dimensionSourceEdgeKey: guideLineSourceSegment.edgeKey
				}
				: nextMeasureDraft;
		}
		else if (this.activeTool === 'blur') this.draftItem = startBlurDraft(point, this.styleState);
		else if (this.activeTool === 'bezier') this.draftItem = startBezierDraft(point, this.styleState);
		else if (this.activeTool === 'selection-mask') this.draftItem = startMaskDraft(point, this.styleState);
		else if (this.activeTool === 'heal') this.draftItem = startHealDraft(point, this.styleState);
		else if (this.activeTool === 'clone') this.draftItem = startCloneDraft(point, this.styleState);
		else if (this.activeTool === 'smudge') this.draftItem = { ...startBrushDraft(point, this.styleState), type: 'smudge-stroke' as const } as SmudgeStrokeItem;
		else this.draftItem = null;

		if (this.activeTool === 'tape-measure' && this.draftItem?.type === 'measure' && this.isPreviewMeasureSubtool()) {
			this.measurePreviewArmed = true;
			this.measurePreviewCommitRequested = false;
			this.measureNumericInput = '';
		}
		else {
			this.resetMeasurePreviewState();
		}

		this.isDrawing = !!this.draftItem;
	}

	updateDraw(point: PointN, modifiers: DrawModifiers = {}): void {
		if (!this.isEnabled || !this.isDrawing) return;
		if (
			!this.canMutateOnScreenEditPlane
			&& this.activeTool !== 'select'
			&& this.activeTool !== 'select-area'
			&& this.activeTool !== 'lasso'
		) {
			this.smartGuides.clear();
			return;
		}
		const rawPoint = point;
		if (!!modifiers.alt && this.activeTool === 'line') this.engageTemporaryLineAltSnapOverride(this.activeTool);
		const temporaryLineAltSnapBypass = this.isTemporaryLineAltSnapBypass(modifiers);
		const bypassArcDraftSnap = this.activeTool === 'arc';

		// 🔍 SEARCH: "snap priority default routing" | "update draw presnap" - default routing preserves legacy reference->grid behavior
		// CRITICAL for next agent:
		// 1) Non-line tools keep existing presnap behavior through this default point.
		// 2) Line/arrow override this with full priority resolver callsites below.
		// 3) do-not-break rule: keep default stages explicit to avoid hidden snap activation.
		point = temporaryLineAltSnapBypass || bypassArcDraftSnap
			? rawPoint
			: this.resolvePointBySnapPriority(rawPoint, {
				referenceGeometry: this.precisionSnapEnabled,
				guides: false,
				grid: true,
				pixel: false
			});

		// Node-edit: drag a bezier control handle live
		if (this.activeTool === 'node-edit' && this.nodeEditHandle) {
			const { key, itemId } = this.nodeEditHandle;
			const curr = this.getItemById(itemId);
			if (curr && curr.type === 'bezier') {
				const b = curr as BezierItem;
				const px = clamp01(point.x), py = clamp01(point.y);
				let next: DrawingItem;
				if (key === 'x1')       next = { ...b, x1:   px, y1:   py };
				else if (key === 'cp1') next = { ...b, cp1x: px, cp1y: py };
				else if (key === 'cp2') next = { ...b, cp2x: px, cp2y: py };
				else if (key === 'x2')  next = { ...b, x2:   px, y2:   py };
				else next = b;
				this.patchItem(itemId, next);
			}
			return;
		}

		// Route selection interaction for any tool
		if (this.selectionInteraction.mode !== 'none') {
			this.updateSelectionInteraction(point, modifiers);
			return;
		}

		if (this.activeTool === 'eraser') {
			this.smartGuides.clear();
			this.eraseAtPointer(point, modifiers, false);
			return;
		}
		if (this.activeTool === 'offset') {
			this.smartGuides.clear();
			this.updateOffsetDraftFromPointer(point);
			return;
		}
		// Straighten: drag horizontal baseline to set overlay rotation
		if (this.activeTool === 'straighten' && this.straightenStartPoint) {
			this.smartGuides.clear();
			const dx = point.x - this.straightenStartPoint.x;
			const dy = point.y - this.straightenStartPoint.y;
			if (Math.hypot(dx, dy) > 0.002) {
				this.overlayRotation = Math.atan2(dy, dx) * (180 / Math.PI);
			}
			return;
		}
		// Lasso: accumulate selection polygon points
		if (this.activeTool === 'lasso') {
			this.smartGuides.clear();
			const last = this.lassoPoints[this.lassoPoints.length - 1];
			if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 0.005) {
				this.lassoPoints = [...this.lassoPoints, point];
			}
			return;
		}
		if (!this.draftItem) return;
		let chainEndpointOffsetXPx = 0;
		let chainEndpointOffsetYPx = 0;
		if (this.draftItem.type === 'wall') {
			const end = this.applyWallLoopCloseAssist(
				this.resolveWallDraftEndpoint(rawPoint, { x: this.draftItem.x1, y: this.draftItem.y1 }, modifiers)
			);
			this.draftItem = {
				...this.draftItem,
				x2: end.x,
				y2: end.y
			};
			return;
		}

		if (this.draftItem.type === 'stroke') this.draftItem = extendBrushDraft(this.draftItem, point, this.brushSpacing);
		else if (this.draftItem.type === 'pen') this.draftItem = extendPenDraft(this.draftItem, point);
		else if (this.draftItem.type === 'line') {
			const disableAllSnap = this.getDisableAllSnap() || temporaryLineAltSnapBypass;
			const smartPoint = temporaryLineAltSnapBypass
				? rawPoint
				: this.resolvePointBySnapPriority(rawPoint, {
					referenceGeometry: this.precisionSnapEnabled,
					guides: true,
					grid: true,
					pixel: false
				});
			const lineStart = this.chainSegmentCenterStart ?? { x: this.draftItem.x1, y: this.draftItem.y1 };
			// 🔍 SEARCH: "snap priority" | "history commit" - line live-update snap order must stay stable before commit.
			// CRITICAL for next agent:
			// 1) Keep guides/grid smartPoint calculation before any angle constraints.
			// 2) Angle-lock (H/V) has higher snap priority than step snapping.
			// 3) Do-not-break rule: Shift fallback stays 15° when no explicit angleSnapStep exists.
			if (!disableAllSnap && this.angleLockEnabled) {
				// angleLockEnabled (Alt+A) = H/V only — takes highest priority
				const locked = constrainAngle90(lineStart, smartPoint);
				this.draftItem = updateLineDraft(this.draftItem, locked, false);
			} else if (!disableAllSnap && (this.angleSnapStep > 0 || !!modifiers.shift || this.snapEnabled)) {
				// Persistent angleSnapStep OR Shift/S-key modifier → snap to step
				const step = this.angleSnapStep > 0 ? this.angleSnapStep : (!!modifiers.shift ? 15 : 45);
				const snapped = constrainAngleN(lineStart, smartPoint, step);
				this.draftItem = updateLineDraft(this.draftItem, snapped, false);
			} else {
				const axisAssisted = disableAllSnap ? smartPoint : this.applyLineAxisAssist(lineStart, smartPoint);
				this.draftItem = updateLineDraft(this.draftItem, axisAssisted, false);
			}
		}
		else if (this.draftItem.type === 'arrow') {
			const disableAllSnap = this.getDisableAllSnap();
			const smartPoint = this.resolvePointBySnapPriority(rawPoint, {
				referenceGeometry: this.precisionSnapEnabled,
				guides: true,
				grid: true,
				pixel: false
			});
			const lineStart = this.chainSegmentCenterStart ?? { x: this.draftItem.x1, y: this.draftItem.y1 };
			// 🔍 SEARCH: "snap priority" | "selection state" - arrow live-update must mirror line snap precedence.
			// CRITICAL for next agent:
			// 1) Use the same smartPoint→angle-lock→step-snap order as line.
			// 2) Keep chainSegmentCenterStart as the snap origin when chain drawing is active.
			// 3) Do-not-break rule: do not diverge arrow fallback snap step from line behavior.
			if (!disableAllSnap && this.angleLockEnabled) {
				// angleLockEnabled = H/V only — takes highest priority
				const locked = constrainAngle90(lineStart, smartPoint);
				this.draftItem = updateArrowDraft(this.draftItem, locked, false);
			} else if (!disableAllSnap && (this.angleSnapStep > 0 || !!modifiers.shift || this.snapEnabled)) {
				// Persistent angleSnapStep OR Shift/S-key modifier → snap to step
				const step = this.angleSnapStep > 0 ? this.angleSnapStep : (!!modifiers.shift ? 15 : 45);
				const snapped = constrainAngleN(lineStart, smartPoint, step);
				this.draftItem = updateArrowDraft(this.draftItem, snapped, false);
			} else {
				const axisAssisted = (disableAllSnap || modifiers.alt) ? smartPoint : this.applyLineAxisAssist(lineStart, smartPoint);
				this.draftItem = updateArrowDraft(this.draftItem, axisAssisted, false);
			}
		}

		// 🔍 SEARCH: "extend candidate polyline skip" - suppress chain offset only when live angle confirms extension, not polyline
		// CRITICAL for next agent:
		// 1) When _extendCandidate set AND draft angle < 25° from original → user is extending → skip seam offset (no gap in preview).
		// 2) When _extendCandidate set AND draft angle >= 25° → user is starting polyline → keep seam offset (correct corner).
		// 3) do-not-break rule: never skip offset for unrelated (non-extendCandidate) chain draws.
		const _skipChainOffset = (() => {
			if (!this._extendCandidate) return false;
			if (this.draftItem.type !== 'line' && this.draftItem.type !== 'arrow') return false;
			const _da = Math.atan2(this.draftItem.y2 - this.draftItem.y1, this.draftItem.x2 - this.draftItem.x1) * (180 / Math.PI);
			let _ad = Math.abs(_da - this._extendCandidate.origAngleDeg) % 360;
			if (_ad > 180) _ad = 360 - _ad;
			return _ad < 25;
		})();
		if (
			this.chainSegmentCenterStart &&
			!_skipChainOffset &&
			(this.draftItem.type === 'line' || this.draftItem.type === 'arrow')
		) {
			// LEGACY (replaced): previous width-coupled seam-offset algorithm lived here.
			// It was removed from active runtime because it made topology stroke-width dependent.
			// 🔍 SEARCH: "canonical chain draft anchor" - keep chain topology width-independent by anchoring centerline only
			// CRITICAL: 1) Start point is canonical chain center. 2) No stroke-width seam offsets in stored geometry.
			const anchored = buildCanonicalChainDraftLine(this.chainSegmentCenterStart, {
				x: this.draftItem.x2,
				y: this.draftItem.y2
			});
			this.draftItem = {
				...this.draftItem,
				x1: anchored.x1,
				y1: anchored.y1,
				x2: anchored.x2,
				y2: anchored.y2
			};
			chainEndpointOffsetXPx = 0;
			chainEndpointOffsetYPx = 0;
			if (this.chainStartPoint && !this.chainOffsetLoggedForSegment) {
				this.chainOffsetLoggedForSegment = true;
			}
		}
		else if (this.draftItem.type === 'rect') {
			const currentRect = this.draftItem;
			let tempRect = updateRectDraft(currentRect, point, !!modifiers.shift, !!modifiers.alt);
			if (!isRectItem(tempRect)) {
				this.draftItem = tempRect;
				return;
			}
			tempRect = this.softSnapRectDraftToStep(currentRect, tempRect);
			if (!isRectItem(tempRect)) {
				this.draftItem = tempRect;
				return;
			}
			if (isRectItem(tempRect)) {
				tempRect = this.shiftItemBySmartGuides(tempRect as RectItem, new Set([tempRect.id]));
			}
			this.draftItem = tempRect;
		}
		else if (this.draftItem.type === 'ellipse') {
			const currentEllipse = this.draftItem;
			let tempEllipse = updateEllipseDraft(currentEllipse, point, !!modifiers.shift);
			if (!modifiers.shift && isEllipseItem(tempEllipse) && isEllipseItem(currentEllipse)) {
				tempEllipse = this.softSnapEllipseToOneToOne(currentEllipse, tempEllipse);
			}
			if (!isEllipseItem(tempEllipse)) {
				this.draftItem = tempEllipse;
				return;
			}
			if (isEllipseItem(tempEllipse)) {
				tempEllipse = this.shiftItemBySmartGuides(tempEllipse as EllipseItem, new Set([tempEllipse.id]));
			}
			this.draftItem = tempEllipse;
		}
		else if (this.draftItem.type === 'polygon') {
			this.smartGuides.clear();
			if (Array.isArray(this.draftItem.points)) {
				const points = [...this.draftItem.points];
				if (points.length > 0) points[points.length - 1] = this.polygonSnapEnabled ? this.applyPrecisionSnap(point) : point;
				this.draftItem = { ...this.draftItem, points };
			} else {
				const target = this.polygonSnapEnabled ? this.applyPrecisionSnap(point) : point;
				const aspect = this.imageNatW > 0 && this.imageNatH > 0 ? this.imageNatW / this.imageNatH : 1;
				const updated = updatePolygonDraft(this.draftItem, target, aspect);
				const alignBaseOnX = this.polygonMode === 'regular' && [3, 5, 7, 8, 9, 11].includes(this.draftItem.sides);
				const rotation = (this.polygonRotationLocked || alignBaseOnX) ? 0 : updated.rotation;
				this.draftItem = { ...updated, rotation };
			}
		}
		else if (this.draftItem.type === 'arc') { this.smartGuides.clear(); this.draftItem = updateArcDraft(this.draftItem, rawPoint); }
		else if (this.draftItem.type === 'pie') { this.smartGuides.clear(); this.draftItem = updatePieDraft(this.draftItem, point); }
		else if (this.draftItem.type === 'ruler') { this.smartGuides.clear(); this.draftItem = updateRulerDraft(this.draftItem, point, !!modifiers.shift, this.angleLockEnabled); }
		else if (this.draftItem.type === 'measure') {
			const isPreviewMeasure = this.isPreviewMeasureSubtool();
			const isStagedDimension = this.isDimensionMeasureToolActive() && this.dimensionPlacementStage !== null;
			if (!isPreviewMeasure && !isStagedDimension) this.smartGuides.clear();
			const editRefW = this.imageNatW > 0 ? this.imageNatW : (this.displayW > 0 ? this.displayW : 1200);
			const editRefH = this.imageNatH > 0 ? this.imageNatH : (this.displayH > 0 ? this.displayH : 1200);
			if (this.isDimensionMeasureToolActive() && this.dimensionPlacementStage === 'pick-end') {
				this.smartGuides.clear();
				const snappedAnchor = this.resolveDimensionAnchorAtPoint(rawPoint, { excludeDraftStart: true });
				if (!snappedAnchor) return;
				this.draftItem = {
					...this.draftItem,
					measureKind: 'dimension',
					x2: snappedAnchor.point.x,
					y2: snappedAnchor.point.y
				};
				return;
			}
			if (this.isDimensionMeasureToolActive() && this.dimensionPlacementStage === 'place-offset') {
				this.smartGuides.clear();
				this.draftItem = {
					...this.draftItem,
					measureKind: 'dimension',
					dimensionOffset: projectDimensionOffsetHandle(this.draftItem, rawPoint, editRefW, editRefH, Math.max(1, this.draftItem.width))
				};
				return;
			}
			const snappedMeasurePoint = isPreviewMeasure
				? this.resolvePointBySnapPriority(rawPoint, {
					referenceGeometry: this.precisionSnapEnabled,
					guides: true,
					grid: true,
					pixel: false
				})
				: point;
			let nextMeasureDraft = updateMeasureDraft(this.draftItem, snappedMeasurePoint, !!modifiers.shift, this.angleLockEnabled, editRefW, editRefH);
			if (isPreviewMeasure && this.measureNumericInput.trim().length > 0) {
				nextMeasureDraft = this.applyMeasureNumericInputToDraft(nextMeasureDraft);
			}
			this.draftItem = nextMeasureDraft;
		}
		else if (this.draftItem.type === 'blur') { this.smartGuides.clear(); this.draftItem = updateBlurDraft(this.draftItem, point, !!modifiers.shift); }
		else if (this.draftItem.type === 'bezier') { this.smartGuides.clear(); this.draftItem = updateBezierDraft(this.draftItem, point, !!modifiers.shift); }
		else if (this.draftItem.type === 'mask') { this.smartGuides.clear(); this.draftItem = extendMaskDraft(this.draftItem, point); }
		else if (this.draftItem.type === 'heal-region') { this.smartGuides.clear(); this.draftItem = updateHealDraft(this.draftItem, point, !!modifiers.shift); }
		else if (this.draftItem.type === 'clone') { this.smartGuides.clear(); this.draftItem = updateCloneDraft(this.draftItem, point); }
		else if (this.draftItem.type === 'smudge-stroke') {
			this.smartGuides.clear();
			const asStroke = { ...this.draftItem, type: 'stroke' as const } as StrokeItem;
			const extended = extendBrushDraft(asStroke, point, this.brushSpacing);
			this.draftItem = { ...extended, type: 'smudge-stroke' as const } as SmudgeStrokeItem;
		}
		else if (this.draftItem.type === 'gradient') {
			this.smartGuides.clear();
			// 🔍 SEARCH: gradient-linear-render / gradient-radial-render — live drag preview
			const gd = this.draftItem as GradientItem;
			const end = modifiers.shift && gd.gradientType === 'linear'
				? constrainAngle45({ x: gd.x1, y: gd.y1 }, point)
				: point;
			this.draftItem = { ...gd, x2: end.x, y2: end.y };
		}

		// Snap-to-close: when chaining lines and endpoint is near chain start, snap exactly.
		// Two modes:
		//   1. Axis snap (chainLineIds >= 2): snap X or Y individually when within threshold → guides line 3 to align
		//   2. Full snap (both axes within threshold): lock endpoint to chainStartPoint + orange feedback
		if (
			this.chainStartPoint &&
			this.chainLineIds.length >= 2 &&
			this.draftItem &&
			(this.draftItem.type === 'line' || this.draftItem.type === 'arrow') &&
			!temporaryLineAltSnapBypass
		) {
			const SNAP = Math.max(this.getLineEndpointToleranceNorm(), 0.001);
			const SNAP_RELEASE = Math.max(SNAP * 1.6, SNAP + 0.001);
			const snapDw = this.displayW > 0 ? this.displayW : this.imageNatW;
			const snapDh = this.displayH > 0 ? this.displayH : this.imageNatH;
			const endpointCenterX = snapDw > 0
				? this.draftItem.x2 - (chainEndpointOffsetXPx / snapDw)
				: this.draftItem.x2;
			const endpointCenterY = snapDh > 0
				? this.draftItem.y2 - (chainEndpointOffsetYPx / snapDh)
				: this.draftItem.y2;
			const dx = Math.abs(endpointCenterX - this.chainStartPoint.x);
			const dy = Math.abs(endpointCenterY - this.chainStartPoint.y);
			const dist = Math.hypot(dx, dy);

			// Full snap: both axes close → lock to chainStartPoint
			const wasSnapping = this.isChainSnapping;
			if (!this.isChainSnapping && dist < SNAP) {
				this.isChainSnapping = true;
			} else if (this.isChainSnapping && dist > SNAP_RELEASE) {
				this.isChainSnapping = false;
			}

			// 🔍 SEARCH: "chain close snap lock" - closing endpoint must be exactly chainStartPoint (line1 center), no offset added
			// CRITICAL for next agent:
			// 1) x2/y2 = chainStartPoint exactly — do NOT add chainEndpointOffset (that shifts it by +halfDoc).
			// 2) do-not-break rule: do NOT touch axis-snap (else) branch — that handles line3/4 alignment and uses offset correctly.
			if (this.isChainSnapping) {
				// Full lock: land exactly on chainStartPoint (line1's center)
				this.draftItem = { ...this.draftItem, x2: this.chainStartPoint.x, y2: this.chainStartPoint.y };
				this.isChainAxisSnap = true;
				this.closeLoopPreview = this.chainLineIds.length >= 2
					? { x: this.chainStartPoint.x, y: this.chainStartPoint.y }
					: null;
			} else {
				// Axis-aligned snap: snap X or Y independently when close (helps line 3 align with start)
				let snappedCenterX = endpointCenterX;
				let snappedCenterY = endpointCenterY;
				if (dx < SNAP) snappedCenterX = this.chainStartPoint.x;
				if (dy < SNAP) snappedCenterY = this.chainStartPoint.y;
				const snappedX = snapDw > 0
					? clamp01(snappedCenterX + (chainEndpointOffsetXPx / snapDw))
					: snappedCenterX;
				const snappedY = snapDh > 0
					? clamp01(snappedCenterY + (chainEndpointOffsetYPx / snapDh))
					: snappedCenterY;
				const didSnap = snappedCenterX !== endpointCenterX || snappedCenterY !== endpointCenterY;
				if (didSnap) {
					this.draftItem = { ...this.draftItem, x2: snappedX, y2: snappedY };
				}
				this.isChainAxisSnap = didSnap;
				this.closeLoopPreview = didSnap && this.chainLineIds.length >= 2
					? { x: this.chainStartPoint.x, y: this.chainStartPoint.y }
					: null;
			}
		} else {
			if (this.isChainSnapping) {
				//llog('DrawChain', 'SNAP_RESET', `chainLen=${this.chainLineIds.length} hasStart=${!!this.chainStartPoint} hasDraft=${!!this.draftItem}`, 'conditions not met');
			}
			this.isChainSnapping = false;
			this.isChainAxisSnap = false;
			this.closeLoopPreview = null;
		}
	}

	// 🔍 SEARCH: "drawing commit logic" - finalizes draft into persistent item list with history snapshot
	// Intent: Commit is the single mutation gateway for adding overlay items.
	// Suppresses zero-length/zero-size items (click without drag).
	private screenPxToNormDistance(screenPx: number): number {
		const displayShort = Math.min(
			this.displayW > 0 ? this.displayW : 1200,
			this.displayH > 0 ? this.displayH : 1200
		);
		return Math.max(0.0005, screenPx / Math.max(1, displayShort));
	}

	// 🔍 SEARCH: "selection state" | "history commit" - tiny-item suppression must track screen px (zoom-stable) not fixed doc ratio
	// CRITICAL for next agent:
	// 1) Line-like minimum size uses screen-pixel threshold converted through current display size.
	// 2) UX threshold is stable on screen while normalized threshold changes with zoom.
	// 3) do-not-break rule: keep non-line shape minimum behavior compatible with existing defaults.
	private isItemTooSmall(item: DrawingItem): boolean {
		const MIN = 0.007; // legacy baseline for non-line geometry
		const lineMinNorm = this.screenPxToNormDistance(6);
		if (item.type === 'wall') return Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < lineMinNorm;
		if (item.type === 'measure' && isDimensionMeasureItem(item)) {
			return Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < lineMinNorm || !this.hasValidDimensionOffset(item);
		}
		if (item.type === 'line' || item.type === 'arrow' || item.type === 'ruler' || item.type === 'measure') {
			return Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < lineMinNorm;
		}
		if (item.type === 'bezier') return Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < lineMinNorm;
		if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') return (item as { w: number; h: number }).w < MIN && (item as { w: number; h: number }).h < MIN;
		if (item.type === 'ellipse') return item.rx < MIN && item.ry < MIN;
		if (item.type === 'stroke' || item.type === 'pen' || item.type === 'mask' || item.type === 'smudge-stroke') return (item as { points: unknown[] }).points.length < 2;
		if (item.type === 'polygon') return item.r < MIN;
		if (item.type === 'arc' || item.type === 'pie') return item.rx < MIN || item.ry < MIN;
		if (item.type === 'clone') return Math.hypot(item.dstX - item.srcX, item.dstY - item.srcY) < MIN;
		if (item.type === 'gradient') return Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < MIN;
		return false; // text always valid
	}

	private buildRegularPolygonFromDragPoints(points: PointN[]): PolygonItem | null {
		if (points.length < 2) return null;
		const start = points[0];
		const end = points[points.length - 1];
		const dx = end.x - start.x;
		const dy = end.y - start.y;
		const dist = Math.hypot(dx, dy);
		const MIN = 0.007;
		if (dist < MIN) return null;

		const minX = Math.min(start.x, end.x);
		const maxX = Math.max(start.x, end.x);
		const minY = Math.min(start.y, end.y);
		const maxY = Math.max(start.y, end.y);
		const cx = clamp01((minX + maxX) * 0.5);
		const cy = clamp01((minY + maxY) * 0.5);
		const rx = Math.max(0.0005, (maxX - minX) * 0.5);
		const ry = Math.max(0.0005, (maxY - minY) * 0.5);
		const aspect = this.imageNatW > 0 && this.imageNatH > 0 ? this.imageNatW / this.imageNatH : 1;
		const r = clamp01(Math.min(ry, rx * aspect));

		const base = startPolygonDraft(start, this.styleState, this.polygonSides);
		const alignBaseOnX = this.polygonMode === 'regular' && [3, 5, 7, 8, 9, 11].includes(this.polygonSides);
		const rotation = (this.polygonRotationLocked || alignBaseOnX) ? 0 : base.rotation;
		return {
			...base,
			dash: this.lineStyle,
			cx,
			cy,
			r,
			rotation,
			strokeAlign: this.strokeAlign
		};
	}

	commitDraw(): void {
		this.releaseTemporaryLineAltSnapOverride();
		if (!this.isEnabled) return;
		// _extendCandidate cleared inside draftItem block or here as safety
		this.lastCommitAutoClosedLoop = false;
		this.smartGuides.clear();
		if (this.activeTool === 'wall') {
			this.resetWallChain();
			this.isDrawing = false;
			return;
		}

		if (this.draftItem && !this.canMutateOnScreenEditPlane) {
			this.offsetDraft = null;
			this.offsetPreviewDistancePx = null;
			this.draftItem = null;
			this.isDrawing = false;
			this.closeLoopPreview = null;
			return;
		}

		if (this.activeTool === 'polygon' && this.polygonMode === 'free' && this.draftItem?.type === 'polygon' && Array.isArray(this.draftItem.points)) {
			// Free mode click-click remains unchanged, but drag-release should still produce a polygon.
			if (this.draftItem.points.length <= 2) {
				const fallback = this.buildRegularPolygonFromDragPoints(this.draftItem.points);
				if (fallback && !this.isItemTooSmall(fallback)) {
					const freeFallbackRaw = this.toFreeformPolygon(fallback);
					const freeFallback = this.is3DViewing ? (this.withEnsuredFlatDepth(freeFallbackRaw) as PolygonItem) : freeFallbackRaw;
					this.history.push(this.layers);
					this.items = [...this.items, freeFallback];
					this.selectedItemIds = [freeFallback.id];
					this.draftItem = null;
					this.isDrawing = false;
					return;
				}
			}
			this.isDrawing = true;
			return;
		}

		// End selection interaction for any tool
		if (this.selectionInteraction.mode !== 'none') {
			this.endSelectionInteraction();
			this.isDrawing = false;
			return;
		}

		// Straighten: commit finalized rotation
		if (this.activeTool === 'straighten') {
			this.straightenStartPoint = null;
			this.isDrawing = false;
			return;
		}

		// Lasso: finalize selection from polygon
		if (this.activeTool === 'lasso') {
			if (this.lassoPoints.length >= 3) {
				const ids = this.allItems.filter((it) => isItemInLasso(it, this.lassoPoints)).map((it) => it.id);
				this.selectedItemIds = ids;
			}
			this.lassoPoints = [];
			this.isDrawing = false;
			return;
		}

		// Node-edit: finish handle drag
		if (this.activeTool === 'node-edit' && this.nodeEditHandle) {
			this.nodeEditHandle = null;
			this.isDrawing = false;
			return;
		}

		if (this.activeTool === 'eraser') {
			this.resetEraserStrokeTargetLock();
			this.draftItem = null;
			this.isDrawing = false;
			return;
		}

		if (this.draftItem) {
			let commitItem: DrawingItem = this.draftItem;
			// 🔍 SEARCH: "extend candidate" | "line extend vs chain" - angle-based extend: same direction = extend original, different = chain
			// CRITICAL for next agent:
			// 1) Threshold 25° — small enough to catch intentional extension, large enough to let polylines through.
			// 2) Extend updates original item endpoint; draft is discarded (not committed as new item).
			// 3) do-not-break rule: NEVER extend when endpoint is near chainStartPoint — that is a loop-close, not an extend.
			// 4) do-not-break rule: only intercept line/arrow drafts with _extendCandidate set; all other paths unchanged.
			if (
				this._extendCandidate &&
				(commitItem.type === 'line' || commitItem.type === 'arrow') &&
				!this.isItemTooSmall(commitItem)
			) {
				const _ec = this._extendCandidate;
				this._extendCandidate = null;
				const _draftAngle = Math.atan2(commitItem.y2 - commitItem.y1, commitItem.x2 - commitItem.x1) * (180 / Math.PI);
				let _angleDiff = Math.abs(_draftAngle - _ec.origAngleDeg) % 360;
				if (_angleDiff > 180) _angleDiff = 360 - _angleDiff;
				// Guard: if endpoint is near chain start, this is loop-close — do NOT extend, fall through to chain detection
				const _closeTol = Math.max(this.getLineEndpointToleranceNorm(), 0.001) * 2;
				const _nearChainStart = this.chainStartPoint && this.chainLineIds.length >= 2 &&
					Math.hypot(commitItem.x2 - this.chainStartPoint.x, commitItem.y2 - this.chainStartPoint.y) < _closeTol;
				if (_angleDiff < 25 && !_nearChainStart) {
					// Same direction and not closing a loop → extend original line to draft's far endpoint
					const _orig = this.getItemById(_ec.itemId);
					if (_orig && this.isLineLikeEndpointItem(_orig)) {
						const _newPt = { x: commitItem.x2, y: commitItem.y2 };
						const _patched = _ec.endpoint === 'end'
							? { ..._orig, x2: _newPt.x, y2: _newPt.y }
							: { ..._orig, x1: _newPt.x, y1: _newPt.y };
						this.history.push(this.layers);
						this.patchItem(_ec.itemId, _patched);
						this.selectedItemIds = [_ec.itemId];
						this.lastLineEndpoint = _newPt;
						this.resetChain();
						this.draftItem = null;
						this.isDrawing = false;
						this.lastCommitAutoClosedLoop = false;
						return;
					}
				}
				// angle >= 25° or near chain start → fall through to normal chain commit
			} else {
				this._extendCandidate = null;
			}
			if (commitItem.type === 'polygon' && this.polygonMode === 'free' && (!Array.isArray(commitItem.points) || commitItem.points.length === 0)) {
				commitItem = this.toFreeformPolygon(commitItem);
			}
			if (commitItem.type === 'blur' || commitItem.type === 'heal-region' || commitItem.type === 'clone' || commitItem.type === 'smudge-stroke') {
				const clipped = this.clipEffectItemToArea(commitItem);
				if (!clipped) {
					this.draftItem = null;
					this.isDrawing = false;
					return;
				}
				commitItem = clipped;
			}
			// 🔍 SEARCH: "dimension third click offset" | "dimension staged commit gate" - Dimension commits only after two snapped anchors and an explicit offset placement click.
			// CRITICAL for next agent:
			// 1) Stage one keeps drawing alive after the first snapped anchor; stage two freezes anchors and waits for offset placement.
			// 2) Final persistence is blocked while offset stays visually flat on the measured edge.
			// 3) do-not-break rule: Measure/Guide preview flow below remains untouched and still owns only the preview subtools.
			if (this.activeTool === 'tape-measure' && commitItem.type === 'measure' && this.isDimensionMeasureToolActive() && this.dimensionPlacementStage) {
				if (this.dimensionPlacementStage === 'pick-end') {
					if (!this.dimensionPlacementCommitRequested) {
						this.isDrawing = true;
						return;
					}
					this.dimensionPlacementCommitRequested = false;
					if (!this.hasValidDimensionAnchorSpan(commitItem)) {
						this.isDrawing = true;
						return;
					}
					const matchedSource = this.resolveDimensionSourceForAnchorPair(
						{ x: commitItem.x1, y: commitItem.y1 },
						{ x: commitItem.x2, y: commitItem.y2 }
					);
					const {
						dimensionSourceItemId: _unusedSourceItemId,
						dimensionSourceEdgeKey: _unusedSourceEdgeKey,
						...dimensionBase
					} = commitItem;
					commitItem = matchedSource
						? {
							...dimensionBase,
							measureKind: 'dimension',
							dimensionOffset: 0,
							dimensionSourceItemId: matchedSource.itemId,
							dimensionSourceEdgeKey: matchedSource.edgeKey
						}
						: {
							...dimensionBase,
							measureKind: 'dimension',
							dimensionOffset: 0
						};
					this.draftItem = commitItem;
					this.dimensionPlacementStage = 'place-offset';
					this.isDrawing = true;
					return;
				}
				if (!this.dimensionPlacementCommitRequested) {
					this.isDrawing = true;
					return;
				}
				this.dimensionPlacementCommitRequested = false;
				commitItem = {
					...commitItem,
					measureKind: 'dimension',
					dimensionOffset: Number.isFinite(commitItem.dimensionOffset) ? commitItem.dimensionOffset : 0
				};
				if (!this.hasValidDimensionOffset(commitItem)) {
					this.draftItem = commitItem;
					this.isDrawing = true;
					return;
				}
			}
			// 🔍 SEARCH: "measure guide commit bridge" | "guide point tape measure" - route measure-family guide variants into workspace guides instead of geometry items.
			// CRITICAL for next agent:
			// 1) 'measure', 'dimension', and 'auto-dimensions' keep committing MeasureItem geometry.
			// 2) Only 'guide-lines' commits one snapped workspace guide, 'guide-point' commits both X+Y guides.
			// 3) do-not-break rule: still record the final endpoints so readout UI can show the last result.
			// 🔍 SEARCH: "measure guide-only commit gate" | "auto dimensions measure commit" - keep guide conversion isolated from measure-like subtools.
			// CRITICAL for next agent:
			// 1) Measure, Dimension, and Auto Dimensions are measure-like, not guide conversion modes.
			// 2) Only explicit guide variants may bypass geometry commit.
			// 3) do-not-break rule: keep final readout recording for every measure-family commit path.
			const isGuideMeasureSubtool = this.activeMeasureSubtool === 'guide-lines' || this.activeMeasureSubtool === 'guide-point';
			const isPreviewMeasureSubtool = this.isPreviewMeasureSubtool();
			if (this.activeTool === 'tape-measure' && commitItem.type === 'measure' && isPreviewMeasureSubtool) {
				if (!this.measurePreviewCommitRequested) {
					this.measurePreviewArmed = true;
					this.isDrawing = true;
					return;
				}
				if (this.measureNumericInput.trim().length > 0) {
					commitItem = this.applyMeasureNumericInputToDraft(commitItem);
				}
				if (this.isItemTooSmall(commitItem)) {
					this.resetMeasurePreviewState();
					this.offsetDraft = null;
					this.offsetPreviewDistancePx = null;
					this.draftItem = null;
					this.isDrawing = false;
					this.closeLoopPreview = null;
					return;
				}
				if (!isDimensionMeasureItem(commitItem)) {
					this.recordMeasureReadout(commitItem.x1, commitItem.y1, commitItem.x2, commitItem.y2, this.activeMeasureSubtool);
				}
				if (isGuideMeasureSubtool) {
					const endX = Math.round(clamp01(commitItem.x2) * Math.max(1, this.imageNatW || this.displayW || 1));
					const endY = Math.round(clamp01(commitItem.y2) * Math.max(1, this.imageNatH || this.displayH || 1));
					if (this.activeMeasureSubtool === 'guide-lines') {
						const axis = this.getGuideAxisForMeasureItem(commitItem);
						if (axis === 'x') this.addGuideIfMissing('x', endX);
						else this.addGuideIfMissing('y', endY);
					}
					else {
						this.addGuideIfMissing('x', endX);
						this.addGuideIfMissing('y', endY);
					}
					this.savePrefs();
				}
				this.selectedItemIds = [];
				this.resetMeasurePreviewState();
				this.offsetDraft = null;
				this.offsetPreviewDistancePx = null;
				this.draftItem = null;
				this.isDrawing = false;
				this.closeLoopPreview = null;
				return;
			}
			if (this.activeTool === 'tape-measure' && commitItem.type === 'measure' && !isGuideMeasureSubtool) {
				const storedMeasureKind = this.getStoredMeasureKind();
				commitItem = {
					...commitItem,
					measureKind: storedMeasureKind,
					...(storedMeasureKind === 'dimension'
						? { dimensionOffset: Number.isFinite(commitItem.dimensionOffset) ? commitItem.dimensionOffset : 0 }
						: {})
				};
			}
			if (this.is3DViewing) {
				commitItem = this.withEnsuredFlatDepth(commitItem);
			}
			if (!this.isItemTooSmall(commitItem)) {
			if (commitItem.type === 'line') {
				const reusedLineId = this.tryCommitLineByReusingOverlap(commitItem);
				if (reusedLineId) {
					this.lastLineEndpoint = { x: commitItem.x2, y: commitItem.y2 };
					this.resetChain();
					this.offsetDraft = null;
					this.offsetPreviewDistancePx = null;
					this.draftItem = null;
					this.isDrawing = false;
					this.closeLoopPreview = null;
					return;
				}
			}
			this.history.push(this.layers);
			this.items = [...this.items, commitItem];
			if (this.activeTool === 'tape-measure' && commitItem.type === 'measure') {
				if (!isDimensionMeasureItem(commitItem)) {
					this.recordMeasureReadout(
						commitItem.x1,
						commitItem.y1,
						commitItem.x2,
						commitItem.y2,
						this.activeMeasureSubtool
					);
				}
			}
			const lineLikeToolCommit = this.isLineLikeDrawTool() && (commitItem.type === 'line' || commitItem.type === 'arrow');
			const hadOpenChainBeforeCommit = lineLikeToolCommit && !!this.chainStartPoint && this.chainLineIds.length > 0;
			if (commitItem.type === 'line' || commitItem.type === 'arrow') {
				this.maybeSplitPolylineFaceByDividerLine(commitItem);
			}
			if (commitItem.type === 'line' || commitItem.type === 'arrow') {
				this.lastLineEndpoint = { x: commitItem.x2, y: commitItem.y2 };
				if (lineLikeToolCommit && !hadOpenChainBeforeCommit) {
					this.chainStartPoint = { x: commitItem.x1, y: commitItem.y1 };
					this.chainLineIds = [commitItem.id];
					this.chainCommittedLineIds = [commitItem.id];
					this.logChainLineGeometry(commitItem, 1, 'seed');
				}
			}
			if (commitItem.type === 'blur' || commitItem.type === 'heal-region' || commitItem.type === 'clone' || commitItem.type === 'smudge-stroke') {
				//llog('DRAW', 'RETOUCH_APPLY_COMMIT', `subtool=${this.activeRetouchSubtool}`, `item=${commitItem.type}`);
			}
			if (commitItem.type === 'gradient') {
				this.pushRecentFillColor(commitItem.colorFrom);
			}
			this.selectedItemIds = lineLikeToolCommit ? [] : [commitItem.id];
			if (this.activeTool === 'offset') {
				this.offsetArmedItemId = commitItem.id;
				this.offsetDistancePx = Math.max(1, Math.min(99999, Math.round(this.offsetPreviewDistancePx ?? this.offsetDistancePx)));
				this.savePrefs();
			}

			// Chain closure detection: if chaining lines and the endpoint is near the chain start, prompt
			if (
				hadOpenChainBeforeCommit &&
				this.chainStartPoint &&
				(commitItem.type === 'line' || commitItem.type === 'arrow')
			) {
				this.chainLineIds = [...this.chainLineIds, commitItem.id];
				if (!this.chainCommittedLineIds.includes(commitItem.id)) {
					this.chainCommittedLineIds = [...this.chainCommittedLineIds, commitItem.id];
				}
				this.logChainLineGeometry(commitItem, this.chainLineIds.length, 'commit');
				const ep = { x: commitItem.x2, y: commitItem.y2 };
				const dist = Math.hypot(ep.x - this.chainStartPoint.x, ep.y - this.chainStartPoint.y);
				const closeTolerance = Math.max(this.getLineEndpointToleranceNorm(), 0.001) + ((this.strokeWidth / Math.max(1, this.displayW, this.displayH)) * 1.5);
				const closeMissTolerance = 0.002;
				const closeMiss = Math.abs(dist - closeTolerance);
				const hasVisualCloseAssist = this.isChainAxisSnap || this.isChainSnapping;
				const shouldAutoClose = dist < closeTolerance || (hasVisualCloseAssist && closeMiss < closeMissTolerance);
				// 🔍 SEARCH: "chain close commit tolerance" | "face creation close gate" - allow tiny absolute close misses under 0.002 normalized units
				// CRITICAL for next agent:
				// 1) Base closeTolerance remains the primary auto-close gate for chained lines.
				// 2) Visual assist may only forgive a tiny absolute miss band (`|dist - closeTolerance| < 0.002`).
				// 3) do-not-break rule: avoid broadening generic non-snapped chain closure behavior.
				//llog('DrawChain', 'COMMIT_SEGMENT', `chainLen=${this.chainLineIds.length} dist=${dist.toFixed(4)} threshold=${closeTolerance.toFixed(4)}`, `ep=${ep.x.toFixed(3)},${ep.y.toFixed(3)} start=${this.chainStartPoint.x.toFixed(3)},${this.chainStartPoint.y.toFixed(3)}`);
				if (shouldAutoClose && this.chainLineIds.length >= 3) {
					// 🔍 SEARCH: "chain close patch" | "loop close straight" - tiny visual-close misses should commit exactly onto chainStartPoint.
					// CRITICAL for next agent:
					// 1) If the miss versus closeTolerance is under 0.002 normalized units, force the endpoint exactly onto chainStartPoint.
					// 2) This converts tiny misses like 0.0016 into deterministic closed geometry.
					// 3) do-not-break rule: keep miss forgiveness gated behind visual close assist; exact-under-threshold closes remain unconditional.
					const snappedCommit = {
						...commitItem,
						x2: this.chainStartPoint.x,
						y2: this.chainStartPoint.y
					};
					this.patchItem(commitItem.id, snappedCommit);
					commitItem = snappedCommit;
					this.lastLineEndpoint = { x: commitItem.x2, y: commitItem.y2 };
					const autoCreated = this.maybeAutoCreateFaceFromClosedLoop(this.chainLineIds, this.chainStartPoint, snappedCommit);
					if (autoCreated) {
						this.lastCommitAutoClosedLoop = true;
						this.chainClosePrompt = null;
						this.resetChain();
					} else {
						// 🔍 SEARCH: "chain auto join default" | "hide keep lines chip" - closed non-face loops now default to joined shape without showing the old chip.
						// CRITICAL for next agent:
						// 1) Keep legacy prompt/join/keep methods in code for fallback/manual reuse.
						// 2) Runtime default is now: close tiny loop -> join shape automatically.
						// 3) do-not-break rule: mark lastCommitAutoClosedLoop so pointer-up auto-redraw does not immediately start another segment from the closed result.
						const joinedShape = this.replaceClosedChainWithJoinedShape(this.chainLineIds);
						if (joinedShape) {
							this.lastCommitAutoClosedLoop = true;
							this.chainClosePrompt = null;
							this.resetChain();
						}
					}
				} else if ((dist < closeTolerance || (hasVisualCloseAssist && closeMiss < closeMissTolerance))) {
					//llog('DrawChain', 'CLOSE_TOO_FEW', `chainLen=${this.chainLineIds.length}`, 'need >= 3 segments to show chip');
				}
			}
			}
		}
		this.offsetDraft = null;
		this.offsetPreviewDistancePx = null;
		this.resetMeasurePreviewState();
		this.draftItem = null;
		this.isDrawing = false;
		this.closeLoopPreview = null;
	}

	finishFreePolygon(): void {
		if (this.activeTool !== 'polygon') return;
		if (this.polygonMode !== 'free') return;
		if (!this.canMutateOnScreenEditPlane) {
			this.cancelDraw();
			return;
		}
		if (!this.draftItem || this.draftItem.type !== 'polygon' || !Array.isArray(this.draftItem.points)) return;
		const rawPoints = this.draftItem.points;
		const points = rawPoints.length > 1 ? rawPoints.slice(0, -1) : rawPoints;
		if (points.length < 3) {
			this.cancelDraw();
			return;
		}

		const xs = points.map((p) => p.x);
		const ys = points.map((p) => p.y);
		const minX = Math.min(...xs);
		const maxX = Math.max(...xs);
		const minY = Math.min(...ys);
		const maxY = Math.max(...ys);
		const cx = (minX + maxX) / 2;
		const cy = (minY + maxY) / 2;
		const r = points.reduce((m, p) => Math.max(m, Math.hypot(p.x - cx, p.y - cy)), 0);
		const finalized = {
			...this.draftItem,
			points,
			cx,
			cy,
			r: clamp01(r)
		};
		const committed = this.is3DViewing ? (this.withEnsuredFlatDepth(finalized) as PolygonItem) : finalized;

		this.history.push(this.layers);
		this.items = [...this.items, committed];
		this.selectedItemIds = [committed.id];
		this.draftItem = null;
		this.isDrawing = false;
	}

	/** Convert chained lines into a proper RectItem. */
	convertChainToRect(): void {
		if (this.isPixelLocked) return;
		const prompt = this.chainClosePrompt;
		if (!prompt || prompt.lineIds.length !== 4) return;

		const idSet = new Set(prompt.lineIds);
		const pts: PointN[] = [];
		let firstItem: DrawingItem | null = null;
		for (const id of prompt.lineIds) {
			const it = this.items.find((i) => i.id === id);
			if (!it || (it.type !== 'line' && it.type !== 'arrow')) return;
			if (!firstItem) firstItem = it;
			if (pts.length === 0) pts.push({ x: it.x1, y: it.y1 });
			pts.push({ x: it.x2, y: it.y2 });
		}
		if (pts.length < 4 || !firstItem) return;

		const xs = pts.map((p) => p.x);
		const ys = pts.map((p) => p.y);
		const minX = Math.min(...xs), maxX = Math.max(...xs);
		const minY = Math.min(...ys), maxY = Math.max(...ys);

		const rect: RectItem = {
			id: createId(),
			type: 'rect',
			color: firstItem.color,
			width: firstItem.width,
			opacity: firstItem.opacity,
			createdAt: Date.now(),
			x: minX,
			y: minY,
			w: maxX - minX,
			h: maxY - minY
		};

		this.history.push(this.layers);
		this.items = [...this.items.filter((it) => !idSet.has(it.id)), rect];
		this.selectedItemIds = [rect.id];
		this.resetChain();
	}

	/** Join chained lines into a single closed polygon stroke. */
	joinChainAsShape(): void {
		if (this.isPixelLocked) return;
		const prompt = this.chainClosePrompt;
		if (!prompt || prompt.lineIds.length < 3) return;

		this.history.push(this.layers);
		if (!this.replaceClosedChainWithJoinedShape(prompt.lineIds)) return;
		this.resetChain();
	}

	/** Keep chained lines as separate line items, dismiss the prompt. */
	keepChainAsLines(): void {
		// 🔍 SEARCH: "keep lines continue endpoint" | "dismiss prompt keep chain" - legacy keep-lines path must preserve continuation state.
		// CRITICAL for next agent:
		// 1) Hide/don't render the old chip in UI, but keep this code path available.
		// 2) Dismissing the prompt must NOT clear chainStartPoint/chainLineIds so endpoint continuation still works.
		// 3) do-not-break rule: only clear prompt/preview state here.
		this.chainClosePrompt = null;
		this.closeLoopPreview = null;
		this.isChainSnapping = false;
		this.isChainAxisSnap = false;
	}

	/** Delete all currently selected items from their respective layers. */
	deleteItemById(itemId: string): boolean {
		const item = this.getItemById(itemId);
		const layer = this.getLayerForItem(itemId);
		if (!item || !layer || layer.locked || this.isFullLocked) return false;
		const idSet = new Set<string>([itemId]);
		if (this.isGeometryEdgeItem(item)) {
			const pad = this.geometrySelectionToleranceNorm();
			for (const candidate of this.allItems) {
				if (idSet.has(candidate.id)) continue;
				if (!this.isPolylineFacePolygon(candidate)) continue;
				if (this.isEdgeConnectedToPolylineFace(item, candidate, pad)) idSet.add(candidate.id);
			}
		}
		this.history.push(this.layers);
		this.layers = this.layers.map((candidateLayer) => {
			const filtered = candidateLayer.items.filter((candidateItem) => !idSet.has(candidateItem.id));
			return filtered.length !== candidateLayer.items.length ? { ...candidateLayer, items: filtered } : candidateLayer;
		});
		this.selectedItemIds = this.selectedItemIds.filter((id) => !idSet.has(id));
		if (this.endpointEdit && idSet.has(this.endpointEdit.itemId)) this.endpointEdit = null;
		if (this.shapeGeometryEditItemId && idSet.has(this.shapeGeometryEditItemId)) this.shapeGeometryEditItemId = null;
		if (this.shapeContinuation && idSet.has(this.shapeContinuation.itemId)) this.shapeContinuation = null;
		this.selectionInteraction = { mode: 'none' };
		return true;
	}

	/** Delete all currently selected items from their respective layers. */
	deleteSelected(): boolean {
		if (this.areaSelectionBounds && this.selectionAreaSelected && this.selectedItemIds.length === 0) {
			this.setActiveAreaSelection(null);
			this.selectionAreaSelected = false;
			this.selectionInteraction = { mode: 'none' };
			return true;
		}
		if (this.selectedItemIds.length === 0) return false;
		if (this.isFullLocked) return false;
		const idSet = new Set(this.selectedItemIds);
		// 🔍 SEARCH: "delete edge remove face fill" - deleting a connected edge also removes auto-created filled face
		// CRITICAL: 1) Remove only polyline faces that are boundary-connected to selected edges. 2) Keep remaining edges untouched.
		const selectedEdges = this.selectedItemIds
			.map((id) => this.getItemById(id))
			.filter((item): item is DrawingItem => !!item && this.isGeometryEdgeItem(item));
		if (selectedEdges.length > 0) {
			const pad = this.geometrySelectionToleranceNorm();
			for (const edge of selectedEdges) {
				for (const item of this.allItems) {
					if (idSet.has(item.id)) continue;
					if (!this.isPolylineFacePolygon(item)) continue;
					if (this.isEdgeConnectedToPolylineFace(edge, item, pad)) idSet.add(item.id);
				}
			}
		}
		this.history.push(this.layers);
		this.layers = this.layers.map(l => {
			const filtered = l.items.filter(it => !idSet.has(it.id));
			return filtered.length !== l.items.length ? { ...l, items: filtered } : l;
		});
		this.selectedItemIds = [];
		this.selectionInteraction = { mode: 'none' };
		return true;
	}

	/** Nudge all selected items by a normalized delta (arrow keys). */
	nudgeSelected(dx: number, dy: number): boolean {
		if (this.areaSelectionBounds && this.selectionAreaSelected && this.selectedItemIds.length === 0) {
			this.moveSelectionAreaByDelta(dx, dy);
			return true;
		}
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPositionLocked) return false;
		let moveDx = dx;
		let moveDy = dy;
		const selectedBounds = this.boundsForItemIds(this.selectedItemIds);
		if (selectedBounds) {
			const active: SmartGuideBounds = {
				minX: selectedBounds.minX + moveDx,
				minY: selectedBounds.minY + moveDy,
				maxX: selectedBounds.maxX + moveDx,
				maxY: selectedBounds.maxY + moveDy
			};
			const guideSnap = this.applySmartGuidesToBounds(active, new Set(this.selectedItemIds));
			const snapDx = dx === 0 || Math.sign(guideSnap.dx) === Math.sign(dx) ? guideSnap.dx : 0;
			const snapDy = dy === 0 || Math.sign(guideSnap.dy) === Math.sign(dy) ? guideSnap.dy : 0;
			moveDx += snapDx;
			moveDy += snapDy;
			const activeAfterGuide: SmartGuideBounds = {
				minX: selectedBounds.minX + moveDx,
				minY: selectedBounds.minY + moveDy,
				maxX: selectedBounds.maxX + moveDx,
				maxY: selectedBounds.maxY + moveDy
			};
			const gridSnap = this.applyGridSnapToBounds(activeAfterGuide);
			if (Math.abs(snapDx) < 1e-9) moveDx += gridSnap.dx;
			if (Math.abs(snapDy) < 1e-9) moveDy += gridSnap.dy;
		}
		this.history.push(this.layers);
		for (const id of this.selectedItemIds) {
			const item = this.getItemById(id);
			if (item) {
				const moved = moveItemByDelta(item, moveDx, moveDy);
				this.patchItem(id, moved);
			}
		}
		return true;
	}

	/** Select all items across all visible unlocked layers. */
	selectAll(): void {
		this.selectedItemIds = this.allItems.map((it) => it.id);
	}

	/** Duplicate selected items in-place with a small offset, select the copies. */
	duplicateSelected(): boolean {
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPixelLocked) return false;
		this.history.push(this.layers);
		const OFFSET = 0.015; // ~15px shift so copies are visible
		const clones: DrawingItem[] = [];
		const newIds: string[] = [];
		for (const id of this.selectedItemIds) {
			const item = this.getItemById(id);
			if (item) {
				const clone = duplicateItem(item);
				const moved = moveItemByDelta(clone, OFFSET, OFFSET);
				clones.push(moved);
				newIds.push(moved.id);
			}
		}
		this.items = [...this.items, ...clones];
		this.selectedItemIds = newIds;
		return true;
	}

	/** Move selected items one step forward in z-order within their respective layers. */
	bringForward(): boolean {
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPositionLocked) return false;
		const idSet = new Set(this.selectedItemIds);
		this.history.push(this.layers);
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => idSet.has(it.id))) return l;
			const arr = [...l.items];
			for (let i = arr.length - 2; i >= 0; i--) {
				if (idSet.has(arr[i].id) && !idSet.has(arr[i + 1].id)) {
					[arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
				}
			}
			return { ...l, items: arr };
		});
		return true;
	}

	/** Move selected items one step backward in z-order within their respective layers. */
	sendBackward(): boolean {
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPositionLocked) return false;
		const idSet = new Set(this.selectedItemIds);
		this.history.push(this.layers);
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => idSet.has(it.id))) return l;
			const arr = [...l.items];
			for (let i = 1; i < arr.length; i++) {
				if (idSet.has(arr[i].id) && !idSet.has(arr[i - 1].id)) {
					[arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
				}
			}
			return { ...l, items: arr };
		});
		return true;
	}

	/** Move selected items to the very front within their respective layers. */
	bringToFront(): boolean {
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPositionLocked) return false;
		const idSet = new Set(this.selectedItemIds);
		this.history.push(this.layers);
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => idSet.has(it.id))) return l;
			const rest = l.items.filter(it => !idSet.has(it.id));
			const sel = l.items.filter(it => idSet.has(it.id));
			return { ...l, items: [...rest, ...sel] };
		});
		return true;
	}

	/** Move selected items to the very back within their respective layers. */
	sendToBack(): boolean {
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPositionLocked) return false;
		const idSet = new Set(this.selectedItemIds);
		this.history.push(this.layers);
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => idSet.has(it.id))) return l;
			const rest = l.items.filter(it => !idSet.has(it.id));
			const sel = l.items.filter(it => idSet.has(it.id));
			return { ...l, items: [...sel, ...rest] };
		});
		return true;
	}

	/** Adjust opacity of all selected items by a delta (clamped 0..1). */
	adjustSelectedOpacity(delta: number): boolean {
		if (this.selectedItemIds.length === 0) return false;
		if (this.isPropertyLocked) return false;
		this.history.push(this.layers);
		for (const id of this.selectedItemIds) {
			const item = this.getItemById(id);
			if (!item) continue;
			if (item.type === 'group') {
				// Adjust opacity of all children recursively
				const adjustChildren = (children: DrawingItem[]): DrawingItem[] =>
					children.map((c) => c.type === 'group'
						? { ...c, children: adjustChildren(c.children) }
						: { ...c, opacity: clampOpacity(c.opacity + delta) });
				this.patchItem(id, { ...item, children: adjustChildren(item.children) });
			} else {
				this.patchItem(id, { ...item, opacity: clampOpacity(item.opacity + delta) });
			}
		}
		// Also update the style state so new items follow
		this.opacity = clampOpacity(this.opacity + delta);
		return true;
	}

	/** Group all selected items into a single GroupItem. Collects across layers, places in active layer. */
	groupSelected(): boolean {
		if (this.selectedItemIds.length < 2) return false;
		if (this.isPixelLocked) return false;
		const idSet = new Set(this.selectedItemIds);
		// Collect selected items across all layers in z-order
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		const grouped: DrawingItem[] = [];
		for (const l of sorted) {
			for (const it of l.items) {
				if (idSet.has(it.id)) grouped.push(it);
			}
		}
		if (grouped.length < 2) return false;
		const group: GroupItem = {
			id: createId('group'),
			type: 'group',
			children: grouped,
			createdAt: Date.now()
		};
		this.history.push(this.layers);
		// Remove grouped items from all layers
		this.layers = this.layers.map(l => {
			const filtered = l.items.filter(it => !idSet.has(it.id));
			return filtered.length !== l.items.length ? { ...l, items: filtered } : l;
		});
		// Add group to active layer
		this.items = [...this.items, group];
		this.selectedItemIds = [group.id];
		return true;
	}

	/** Ungroup all selected groups, replacing each with its children in their respective layers. */
	ungroupSelected(): boolean {
		if (this.isPixelLocked) return false;
		const groups = this.selectedItems.filter((it): it is GroupItem => it.type === 'group');
		if (groups.length === 0) return false;
		const groupIdSet = new Set(groups.map((g) => g.id));
		this.history.push(this.layers);
		const newSelectedIds: string[] = [];
		this.layers = this.layers.map(l => {
			if (!l.items.some(it => groupIdSet.has(it.id))) return l;
			const next: DrawingItem[] = [];
			for (const it of l.items) {
				if (groupIdSet.has(it.id) && it.type === 'group') {
					for (const child of it.children) {
						next.push(child);
						newSelectedIds.push(child.id);
					}
				} else {
					next.push(it);
					if (this.isSelected(it.id)) newSelectedIds.push(it.id);
				}
			}
			return { ...l, items: next };
		});
		this.selectedItemIds = newSelectedIds;
		return true;
	}

	commitWallPoint(point: PointN, modifiers: DrawModifiers = {}): void {
		if (!this.isEnabled || this.activeTool !== 'wall' || this.isPixelLocked) return;
		const wallFillColor = this.resolveWallFillColor();
		const startContinuation = (this.getDisableAllSnap() || modifiers.alt)
			? null
			: this.getLineContinuationEndpointAtPoint(point, this.getLineEndpointToleranceNorm());
		const snappedPoint = startContinuation?.point ?? this.resolvePointBySnapPriority(point, {
			referenceGeometry: this.precisionSnapEnabled,
			guides: true,
			grid: true,
			pixel: false
		});
		const chainSeedPoint = {
			x: clamp01(snappedPoint.x),
			y: clamp01(snappedPoint.y)
		};

		if (!this.wallChainStartPoint) {
			this.wallChainStartPoint = chainSeedPoint;
			this.wallChainLoopStartPoint = startContinuation?.oppositePoint
				? { x: startContinuation.oppositePoint.x, y: startContinuation.oppositePoint.y }
				: chainSeedPoint;
			this.wallChainSegmentIds = startContinuation?.oppositePoint ? [startContinuation.itemId] : [];
			this.closeLoopPreview = null;
			this.isChainSnapping = false;
			this.isChainAxisSnap = false;
			this.draftItem = {
				id: createId('wall'),
				type: 'wall',
				color: this.strokeColor,
				width: this.strokeWidth,
				opacity: this.opacity,
				createdAt: Date.now(),
				x1: chainSeedPoint.x,
				y1: chainSeedPoint.y,
				x2: chainSeedPoint.x,
				y2: chainSeedPoint.y,
				thickness: this.wallThickness,
				dash: this.lineStyle,
				filled: this.fillEnabled,
				fillColor: this.fillEnabled ? wallFillColor : undefined,
				snap90: this.wallSnap90,
				autoJoin: this.wallAutoJoin,
				cornerType: this.wallCornerType,
				showCenterline: this.wallShowCenterline,
				lengthLabel: this.wallLengthLabel
			} satisfies WallItem;
			this.isDrawing = true;
			return;
		}

		const draft = this.draftItem?.type === 'wall'
			? this.draftItem
			: {
				id: createId('wall'),
				type: 'wall',
				color: this.strokeColor,
				width: this.strokeWidth,
				opacity: this.opacity,
				createdAt: Date.now(),
				x1: this.wallChainStartPoint.x,
				y1: this.wallChainStartPoint.y,
				x2: this.wallChainStartPoint.x,
				y2: this.wallChainStartPoint.y,
				thickness: this.wallThickness,
				dash: this.lineStyle,
				filled: this.fillEnabled,
				fillColor: this.fillEnabled ? wallFillColor : undefined,
				snap90: this.wallSnap90,
				autoJoin: this.wallAutoJoin,
				cornerType: this.wallCornerType,
				showCenterline: this.wallShowCenterline,
				lengthLabel: this.wallLengthLabel
			} satisfies WallItem;

		let end = this.draftItem?.type === 'wall'
			? { x: this.draftItem.x2, y: this.draftItem.y2 }
			: this.resolveWallDraftEndpoint(point, { x: draft.x1, y: draft.y1 }, modifiers);
		end = this.applyWallLoopCloseAssist(end);

		const loopStart = this.wallChainLoopStartPoint;
		const closeTolerance = Math.max(this.getLineEndpointToleranceNorm(), 0.001) + ((this.strokeWidth / Math.max(1, this.displayW, this.displayH)) * 1.5);
		const closeMissTolerance = 0.002;
		const distToLoopStart = loopStart ? Math.hypot(end.x - loopStart.x, end.y - loopStart.y) : Number.POSITIVE_INFINITY;
		const hasVisualCloseAssist = this.isChainAxisSnap || this.isChainSnapping;
		const shouldAutoClose = !!loopStart && (distToLoopStart < closeTolerance || (hasVisualCloseAssist && Math.abs(distToLoopStart - closeTolerance) < closeMissTolerance));
		if (shouldAutoClose) {
			end = { x: loopStart.x, y: loopStart.y };
		}

		const segment: WallItem = {
			...draft,
			x2: end.x,
			y2: end.y
		};

		if (this.isItemTooSmall(segment)) {
			this.draftItem = segment;
			this.isDrawing = true;
			return;
		}

		const nextWallChainSegmentIds = [...this.wallChainSegmentIds, segment.id];
		this.wallChainSegmentIds = nextWallChainSegmentIds;
		this.history.push(this.layers);
		this.items = [...this.items, segment];
		this.selectedItemIds = [segment.id];

		if (shouldAutoClose && nextWallChainSegmentIds.length >= 3) {
			this.resetWallChain();
			this.isDrawing = false;
			return;
		}

		const nextStart = { x: segment.x2, y: segment.y2 };
		this.wallChainStartPoint = nextStart;
		this.draftItem = {
			id: createId('wall'),
			type: 'wall',
			color: this.strokeColor,
			width: this.strokeWidth,
			opacity: this.opacity,
			createdAt: Date.now(),
			x1: nextStart.x,
			y1: nextStart.y,
			x2: nextStart.x,
			y2: nextStart.y,
			thickness: this.wallThickness,
			dash: this.lineStyle,
				filled: this.fillEnabled,
				fillColor: this.fillEnabled ? wallFillColor : undefined,
			snap90: this.wallSnap90,
			autoJoin: this.wallAutoJoin,
			cornerType: this.wallCornerType,
			showCenterline: this.wallShowCenterline,
			lengthLabel: this.wallLengthLabel
		} satisfies WallItem;
		this.isDrawing = true;
	}

	cancelDraw(): void {
		const shouldArmLineReselect = this.activeTool === 'line';
		this.releaseTemporaryLineAltSnapOverride();
		this._extendCandidate = null;
		this.smartGuides.clear();
		this.resetEraserStrokeTargetLock();
		this.offsetDraft = null;
		this.offsetPreviewDistancePx = null;
		this.resetMeasurePreviewState();
		this.draftItem = null;
		this.isDrawing = false;
		this.lastCommitAutoClosedLoop = false;
		this.resetChain();
		this.closeLoopPreview = null;
		this.lassoPoints = [];
		this.selectionInteraction = { mode: 'none' };
		this.clearFillPreview();
		this.resetWallChain();
		this.drawingLibraryPlacementSession = null;
		this.lineReselectAfterEscapeArmed = shouldArmLineReselect;
	}

	// 🔍 SEARCH: "commit text" - saves inline text input as a new or updated text item
	// Intent: if editing existing item, replace it; otherwise create new text item.
	commitText(text: string): void {
		if (!this.textAnchor) {
			this.isTextEditing = false;
			this.textBackground = false;
			this.textEditingItemId = null;
			return;
		}
		if (this.isPixelLocked) { this.cancelText(); return; }
		const value = text.trim();
		if (value.length > 0) {
			this.history.push(this.layers);
			if (this.textEditingItemId) {
				// Edit existing text item in-place (may be in any layer)
				const editId = this.textEditingItemId;
				const existing = this.getItemById(editId);
				if (existing && existing.type === 'text') {
					this.patchItem(editId, { ...existing, text: value });
				}
				this.selectedItemIds = [editId];
			} else {
				// 🕐 CHANGED: 2026-06-08 00:00 — pass rich text extras so created item matches WYSIWYG preview
				// 🔍 SEARCH: "drawing commitText rich extras" - send font family, bold, italic etc. into createTextItem
				const base = createTextItem(this.textAnchor, value, this.styleState, {
					fontFamily:       this.textFontFamily,
					fontBold:         this.textBold,
					fontItalic:       this.textItalic,
					fontUnderline:    this.textUnderline,
					fontStrikethrough:this.textStrikethrough,
					textAlign:        this.textAlign,
					lineHeight:       this.textLineHeight,
					letterSpacing:    this.textLetterSpacing,
				});
				const item = this.textBackground ? { ...base, background: true, bgColor: this.textBgColor || 'rgba(255,255,255,0.75)' } : base;
				this.items = [...this.items, item];
				this.selectedItemIds = [item.id];
			}
		}
		this.textAnchor = null;
		this.textValue = '';
		this.isTextEditing = false;
		this.textBackground = false;
		this.textEditingItemId = null;
	}

	cancelText(): void {
		this.textAnchor = null;
		this.textValue = '';
		this.isTextEditing = false;
		this.textEditingItemId = null;
	}

	/** Enter edit mode for an existing text item (double-click or F2). */
	beginTextEdit(itemId: string): void {
		if (this.isPropertyLocked) return;
		const item = this.getItemById(itemId);
		if (!item || item.type !== 'text') return;
		this.selectedItemIds = [itemId];
		this.syncColorsFromItem(itemId);
		this.textEditingItemId = itemId;
		this.textAnchor = { x: item.x, y: item.y };
		this.textValue = item.text;
		this.textBackground = !!item.background;
		// 🕐 CHANGED: 2026-06-08 00:00 — sync rich text style fields from existing item on edit
		// 🔍 SEARCH: "drawing beginTextEdit sync rich" - hydrate popup/WYSIWYG with existing item font props
		if (item.fontFamily)      this.textFontFamily    = item.fontFamily;
		if (item.fontBold   != null) this.textBold       = !!item.fontBold;
		if (item.fontItalic != null) this.textItalic     = !!item.fontItalic;
		if (item.fontUnderline    != null) this.textUnderline    = !!item.fontUnderline;
		if (item.fontStrikethrough!= null) this.textStrikethrough= !!item.fontStrikethrough;
		if (item.textAlign)       this.textAlign         = item.textAlign;
		if (typeof item.lineHeight === 'number') this.textLineHeight = item.lineHeight;
		if (typeof item.letterSpacing === 'number') this.textLetterSpacing = item.letterSpacing;
		if (item.bgColor)         this.textBgColor       = item.bgColor;
		this.isTextEditing = true;
	}

	/** Enter edit mode for the currently selected text item (F2 / Enter shortcut). */
	beginTextEditSelected(): boolean {
		if (this.selectedItemIds.length !== 1) return false;
		const item = this.selectedItem;
		if (!item || item.type !== 'text') return false;
		this.beginTextEdit(item.id);
		return true;
	}

	// 🔍 SEARCH: "drawing undo redo wiring" - binds history state transitions to controller layer state
	// Intent: Keep keyboard/buttons and item rendering in sync via controller methods.
	undo(): void {
		if (!this.canMutateOnScreenEditPlane) return;
		let changed = false;
		const prev = this.history.undo(this.layers);
		if (prev) {
			const isBitmapMarker = this.areLayerSnapshotsEqual(prev, this.layers);
			if (!isBitmapMarker) {
				this.layers = prev;
				changed = true;
			} else {
				changed = this.restoreBitmapUndo();
			}
		} else {
			changed = this.restoreBitmapUndo();
		}
		if (!changed) return;
		this.setActiveAreaSelection(null);
		this.selectionAreaSelected = false;
		this.smartGuides.clear();
		this.draftItem = null;
		this.isDrawing = false;
		this.resetMeasurePreviewState();
		this.lastCommitAutoClosedLoop = false;
		this.resetChain();
		this.resetWallChain();
		this.shapeContinuation = null;
		this.selectedItemIds = this.selectedItemIds.filter((id) => this.getItemById(id));
	}

	redo(): void {
		if (!this.canMutateOnScreenEditPlane) return;
		let changed = false;
		const next = this.history.redo(this.layers);
		if (next) {
			const isBitmapMarker = this.areLayerSnapshotsEqual(next, this.layers);
			if (!isBitmapMarker) {
				this.layers = next;
				changed = true;
			} else {
				changed = this.restoreBitmapRedo();
			}
		} else {
			changed = this.restoreBitmapRedo();
		}
		if (!changed) return;
		this.setActiveAreaSelection(null);
		this.selectionAreaSelected = false;
		this.smartGuides.clear();
		this.draftItem = null;
		this.isDrawing = false;
		this.resetMeasurePreviewState();
		this.lastCommitAutoClosedLoop = false;
		this.resetChain();
		this.resetWallChain();
		this.shapeContinuation = null;
		this.selectedItemIds = this.selectedItemIds.filter((id) => this.getItemById(id));
	}

	/**
	 * Expose saveable document state from current controller layers.
	 * Includes both flat items (active layer, backward compat) and full layers[].
	 */
	serializeDocumentSnapshot(): DrawingControllerDocumentSnapshot {
		const baseContent: DocumentBaseContent | null = this.documentBaseContent
			? {
				...this.cloneSnapshotValue(this.documentBaseContent),
				width: this.imageNatW || this.documentBaseContent.width || undefined,
				height: this.imageNatH || this.documentBaseContent.height || undefined,
				sourcePath: this.documentBaseContent.kind === 'none'
					? undefined
					: (this.currentImagePath || this.documentBaseContent.sourcePath || undefined)
			}
			: (this.currentImagePath || this.imageNatW > 0 || this.imageNatH > 0
				? {
					kind: 'image',
					sourcePath: this.currentImagePath || undefined,
					width: this.imageNatW || undefined,
					height: this.imageNatH || undefined
				}
				: null);

		const workspace: Partial<DocumentWorkspaceState> = {
			overlayRotation: this.overlayRotation,
			rulersVisible: this.isUserRulersOn,
			gridVisible: this.isUserGridOn,
			guidesVisible: this.guides.length > 0,
			viewState: this.cloneSnapshotValue(this.workspaceViewState),
			activeEditPlane: this.cloneSnapshotValue(this.workspaceActiveEditPlane),
			camera3d: this.cloneSnapshotValue(this.workspaceCamera3D),
			selection3d: this.cloneSnapshotValue(this.workspaceSelection3D),
			extrude3d: this.cloneSnapshotValue(this.workspaceExtrude3D),
			bodyTransforms3d: this.cloneSnapshotValue(this.workspaceBodyTransforms3D),
			bitmapEraseOps: this.bitmapEraseOpsSnapshot,
			gridSize: this.gridSize,
			gridMajorEvery: this.gridMajorEvery,
			gridShowMinor: this.gridShowMinor,
			gridColor: this.gridColor,
			gridMinorColor: this.gridMinorColor,
			gridMajorColor: this.gridMajorColor,
			gridMinorLineWidth: this.gridMinorLineWidth,
			gridMinorLineType: this.gridMinorLineType,
			gridMinorOpacity: this.gridMinorOpacity,
			gridMajorLineWidth: this.gridMajorLineWidth,
			gridMajorLineType: this.gridMajorLineType,
			gridMajorOpacity: this.gridMajorOpacity,
			gridCenterLineWidth: this.gridCenterLineWidth,
			gridCenterLineType: this.gridCenterLineType,
			gridCenterLineColor: this.gridCenterLineColor,
			gridCenterLineOpacity: this.gridCenterLineOpacity,
			guidesLineWidth: this.guidesLineWidth,
			guidesLineType: this.guidesLineType,
			guidesLineColor: this.guidesLineColor,
			guidesLineOpacity: this.guidesLineOpacity,
			gridSnapDistance: this.gridSnapDistance,
			gridOffsetX: this.gridOffsetX,
			gridOffsetY: this.gridOffsetY,
			gridIsometricType: this.gridIsometricType,
			rulerMode: this.rulerMode,
			rulerUnit: this.rulerUnit,
			rulerScaleFactor: this.rulerScaleFactor,
			rulerFontSize: this.rulerFontSize,
			rulerBgColor: this.rulerBgColor,
			rulerCursorFontSize: this.rulerCursorFontSize,
			rulerCursorGuidesVisible: this.rulerCursorGuidesVisible,
			rulerCursorGuideWidth: this.rulerCursorGuideWidth,
			rulerCursorGuideType: this.rulerCursorGuideType,
			rulerCursorGuideColor: this.rulerCursorGuideColor,
			rulerCursorGuideOpacity: this.rulerCursorGuideOpacity,
			guides: this.cloneSnapshotValue(this.guides)
		};

		const styleDefaults: Partial<DocumentStyleDefaults> = {
			strokeColor: this.strokeColor,
			fillColor: this.fillColor,
			strokeWidth: this.strokeWidth,
			opacity: this.opacity,
			fontSize: this.fontSize,
			arrowHead: this.arrowHead,
			fillEnabled: this.fillEnabled,
			brushHardness: this.brushHardness,
			brushFlow: this.brushFlow,
			strokeAlign: this.strokeAlign,
			lineEndShape: this.lineEndShape,
			lineStyle: this.lineStyle,
			angleSnapStep: this.angleSnapStep,
			lengthSnapStep: this.lengthSnapStep,
			fillTolerance: this.fillTolerance,
			fillContiguous: this.fillContiguous,
			fillAllLayers: this.fillAllLayers,
			fillDiagonalNeighbors: this.fillDiagonalNeighbors,
			fillAlphaAware: this.fillAlphaAware,
			fillPreviewEnabled: this.fillPreviewEnabled,
			fillSelectionOnly: this.fillSelectionOnly,
			smartGuidesEnabled: this.smartGuides.enabled,
			smartGuidesTolerancePx: this.smartGuides.tolerancePx,
			smartFillStrength: this.smartFillStrength,
			smartFillFeather: this.smartFillFeather,
			smartFillPreserveEdges: this.smartFillPreserveEdges,
			fillMode: this.fillMode,
			gradientType: this.gradientType,
			gradientReverse: this.gradientReverse,
			gradientDither: this.gradientDither,
			gradientMidpoint: this.gradientMidpoint,
			textBackground: this.textBackground
		};

		return {
			items: this.cloneSnapshotValue(this.items),
			layers: this.cloneSnapshotValue(this.layers),
			baseContent,
			workspace,
			styleDefaults
		};
	}

	/**
	 * Produce the full FilesUp document from current controller state.
	 * Uses layers[] directly — no single-layer wrapping needed.
	 */
	serializeDocument(): FilesUpDocument {
		return snapshotToDocument(this.serializeDocumentSnapshot());
	}

	get renderDocument(): FilesUpDocument {
		return this.serializeDocument();
	}

	// 🔍 SEARCH: "render layers" - visible layers sorted by order for canvas rendering
	// Intent: Canvas iterates this to render layer groups; hidden layers excluded.
	get renderLayers(): DocumentLayer[] {
		return [...this.layers]
			.filter(l => l.visible)
			.sort((a, b) => a.order - b.order)
			.map(l => ({ ...l, items: this.cloneSnapshotValue(l.items) }));
	}

	get renderItems(): DrawingItem[] {
		return this.renderLayers.flatMap(l => l.items);
	}

	/**
	 * Load document state into controller. Supports multi-layer documents.
	 * If snapshot has layers[], uses them directly; otherwise wraps flat items[] into one default layer.
	 */
	loadDocumentSnapshot(snapshot: DrawingControllerDocumentSnapshot): void {
		if (snapshot.layers && snapshot.layers.length > 0) {
			this.layers = this.cloneSnapshotValue(snapshot.layers);
			const active = this.layers.find(l => l.visible && !l.locked) ?? this.layers[0];
			this.activeLayerId = active?.id ?? 'layer-drawing';
		} else {
			this.layers = [createDefaultLayer(this.cloneSnapshotValue(snapshot.items ?? []))];
			this.activeLayerId = 'layer-drawing';
		}
		this.draftItem = null;
		this.isDrawing = false;
		this.resetMeasurePreviewState();
		this.selectedItemIds = [];
		this.setActiveAreaSelection(null);
		this.selectionAreaSelected = false;
		this.selectionInteraction = { mode: 'none' };
		this.resetChain();
		this.shapeContinuation = null;
		this.cancelText();

		const workspace = snapshot.workspace ?? {};
		// 🔍 SEARCH: "workspace view fallback load" | "active plane fallback load" - legacy-safe load normalization for UCV2-08/09 fields
		// CRITICAL for next agent:
		// 1) Accept legacy string aliases (`viewMode`, `editPlane`, `activePlane`) when structured fields are absent.
		// 2) Unknown values fallback to 2d + screen.
		// 3) do-not-break rule: this normalization must not alter existing draw behavior.
		const legacyViewMode = (workspace as unknown as { viewMode?: unknown }).viewMode;
		const viewMode =
			workspace.viewState?.mode === '3d' ||
			(typeof legacyViewMode === 'string' && legacyViewMode.toLowerCase() === '3d')
				? '3d'
				: '2d';
		this.workspaceViewState = { mode: viewMode };

		const normalizeEditPlaneId = (raw: unknown): DocumentActiveEditPlane['id'] | null => {
			if (typeof raw !== 'string') return null;
			const key = raw.trim().toLowerCase().replace(/_/g, '-');
			if (key === 'screen' || key === 'screen-plane') return 'screen';
			if (key === 'world-xy' || key === 'xy') return 'world-xy';
			if (key === 'world-xz' || key === 'xz') return 'world-xz';
			if (key === 'world-yz' || key === 'yz') return 'world-yz';
			return null;
		};
		const legacyPlane = (workspace as unknown as { editPlane?: unknown; activePlane?: unknown }).editPlane
			?? (workspace as unknown as { activePlane?: unknown }).activePlane;
		const normalizedPlane =
			normalizeEditPlaneId(workspace.activeEditPlane?.id)
			?? normalizeEditPlaneId(workspace.activeEditPlane as unknown)
			?? normalizeEditPlaneId(legacyPlane)
			?? 'screen';
		this.workspaceActiveEditPlane = { id: normalizedPlane };
		this.workspaceCamera3D = normalizeWorkspaceCamera3DState(workspace.camera3d, {
			fallback: DEFAULT_3D_CAMERA_STATE,
			legacy: workspace as unknown as Record<string, unknown>
		});
		this.workspaceSelection3D = normalizeWorkspace3DSelectionState(workspace.selection3d, {
			fallback: DEFAULT_3D_SELECTION_STATE,
			legacy: workspace as unknown as Record<string, unknown>
		});
		this.workspaceExtrude3D = normalizeWorkspace3DExtrudeState(workspace.extrude3d, {
			fallback: DEFAULT_3D_EXTRUDE_STATE,
			legacy: workspace as unknown as Record<string, unknown>
		});
		this.workspaceBodyTransforms3D = normalizeWorkspace3DBodyTransforms(workspace.bodyTransforms3d);
		if (this.workspaceViewState.mode === '3d') {
			this.ensureFlatDepthAcrossDocument();
		}

		this.overlayRotation = workspace.overlayRotation ?? 0;
		this.isUserRulersOn = workspace.rulersVisible ?? false;
		this.hasUserRulersPreference = workspace.rulersVisible != null;
		this.isUserGridOn = workspace.gridVisible ?? false;
		this.gridSize = workspace.gridSize ?? 50;
		this.gridMajorEvery = workspace.gridMajorEvery ?? 4;
		this.gridShowMinor = workspace.gridShowMinor ?? true;
		this.gridColor = workspace.gridColor ?? '#7f8799';
		this.gridMinorColor = workspace.gridMinorColor ?? workspace.gridColor ?? '#7f8799';
		this.gridMajorColor = workspace.gridMajorColor ?? workspace.gridColor ?? '#7f8799';
		this.gridMinorLineWidth = workspace.gridMinorLineWidth ?? 1;
		this.gridMinorLineType = workspace.gridMinorLineType ?? 'dotted';
		this.gridMinorOpacity = workspace.gridMinorOpacity ?? 70;
		this.gridMajorLineWidth = workspace.gridMajorLineWidth ?? 1;
		this.gridMajorLineType = workspace.gridMajorLineType ?? 'solid';
		this.gridMajorOpacity = workspace.gridMajorOpacity ?? 70;
		this.gridCenterLineWidth = workspace.gridCenterLineWidth ?? 0;
		this.gridCenterLineType = workspace.gridCenterLineType ?? 'center';
		this.gridCenterLineColor = workspace.gridCenterLineColor ?? '#f59e0b';
		this.gridCenterLineOpacity = workspace.gridCenterLineOpacity ?? 70;
		this.guidesLineWidth = workspace.guidesLineWidth ?? 1;
		this.guidesLineType = workspace.guidesLineType ?? 'solid';
		this.guidesLineColor = workspace.guidesLineColor ?? '#00bcd4';
		this.guidesLineOpacity = workspace.guidesLineOpacity ?? 70;
		this.gridSnapDistance = Math.max(0, Math.min(99, Math.round(workspace.gridSnapDistance ?? 6)));
		this.gridOffsetX = workspace.gridOffsetX ?? 0;
		this.gridOffsetY = workspace.gridOffsetY ?? 0;
		this.gridIsometricType = workspace.gridIsometricType ?? 'square';
		this.rulerMode = workspace.rulerMode ?? 'pixel';
		this.rulerUnit = workspace.rulerUnit ?? 'px';
		this.rulerScaleFactor = workspace.rulerScaleFactor ?? 1;
		this.rulerFontSize = workspace.rulerFontSize ?? 9;
		this.rulerCursorFontSize = workspace.rulerCursorFontSize ?? 18;
		this.rulerBgColor = workspace.rulerBgColor ?? '#616161';
		this.rulerCursorGuidesVisible = workspace.rulerCursorGuidesVisible ?? false;
		this.rulerCursorGuideWidth = (workspace.rulerCursorGuideWidth ?? 1) as 0 | 1;
		this.rulerCursorGuideType = workspace.rulerCursorGuideType ?? 'solid';
		this.rulerCursorGuideColor = workspace.rulerCursorGuideColor ?? '#00d4ff';
		this.rulerCursorGuideOpacity = workspace.rulerCursorGuideOpacity ?? 70;
		this.guides = this.cloneSnapshotValue(workspace.guides ?? []);
		this.bitmapEraseOps = normalizeBitmapEraseOps(workspace.bitmapEraseOps);
		this.bitmapPast = [];
		this.bitmapFuture = [];
		this.bumpBitmapEditVersion();
		this.guidesVisible = true;

		const styleDefaults = snapshot.styleDefaults;
		if (styleDefaults) {
			this.strokeColor = styleDefaults.strokeColor ?? this.strokeColor;
			this.fillColor = styleDefaults.fillColor ?? this.fillColor;
			this.strokeWidth = styleDefaults.strokeWidth ?? this.strokeWidth;
			this.opacity = styleDefaults.opacity ?? this.opacity;
			this.fontSize = styleDefaults.fontSize ?? this.fontSize;
			this.arrowHead = styleDefaults.arrowHead ?? this.arrowHead;
			this.fillEnabled = styleDefaults.fillEnabled ?? this.fillEnabled;
			this.brushHardness = styleDefaults.brushHardness ?? this.brushHardness;
			this.brushFlow = styleDefaults.brushFlow ?? this.brushFlow;
			this.strokeAlign = styleDefaults.strokeAlign ?? this.strokeAlign;
			this.lineEndShape = styleDefaults.lineEndShape ?? this.lineEndShape;
			this.lineStyle = styleDefaults.lineStyle ?? this.lineStyle;
			this.angleSnapStep = styleDefaults.angleSnapStep ?? this.angleSnapStep;
			this.lengthSnapStep = styleDefaults.lengthSnapStep ?? this.lengthSnapStep;
			this.fillTolerance = styleDefaults.fillTolerance ?? this.fillTolerance;
			this.fillContiguous = styleDefaults.fillContiguous ?? this.fillContiguous;
			this.fillAllLayers = styleDefaults.fillAllLayers ?? this.fillAllLayers;
			this.fillDiagonalNeighbors = styleDefaults.fillDiagonalNeighbors ?? this.fillDiagonalNeighbors;
			this.fillAlphaAware = styleDefaults.fillAlphaAware ?? this.fillAlphaAware;
			this.fillPreviewEnabled = styleDefaults.fillPreviewEnabled ?? this.fillPreviewEnabled;
			this.fillSelectionOnly = styleDefaults.fillSelectionOnly ?? this.fillSelectionOnly;
			this.smartGuides.setEnabled(styleDefaults.smartGuidesEnabled ?? this.smartGuides.enabled);
			this.smartGuides.setTolerancePx(styleDefaults.smartGuidesTolerancePx ?? this.smartGuides.tolerancePx);
			this.smartFillStrength = styleDefaults.smartFillStrength ?? this.smartFillStrength;
			this.smartFillFeather = styleDefaults.smartFillFeather ?? this.smartFillFeather;
			this.smartFillPreserveEdges = styleDefaults.smartFillPreserveEdges ?? this.smartFillPreserveEdges;
			this.fillMode = styleDefaults.fillMode ?? this.fillMode;
			this.gradientType = styleDefaults.gradientType ?? this.gradientType;
			this.gradientReverse = styleDefaults.gradientReverse ?? this.gradientReverse;
			this.gradientDither = styleDefaults.gradientDither ?? this.gradientDither;
			this.gradientMidpoint = styleDefaults.gradientMidpoint ?? this.gradientMidpoint;
			this.textBackground = styleDefaults.textBackground ?? this.textBackground;
		}

		if (snapshot.baseContent) {
			this.documentBaseContent = this.cloneSnapshotValue(snapshot.baseContent);
			this.currentImagePath = snapshot.baseContent.sourcePath ?? '';
			this.imageNatW = snapshot.baseContent.width ?? 0;
			this.imageNatH = snapshot.baseContent.height ?? 0;
		} else {
			this.documentBaseContent = null;
			this.currentImagePath = '';
			this.imageNatW = 0;
			this.imageNatH = 0;
		}
	}

	/**
	 * Phase 2 migration helper: declares which document base-content kinds the current
	 * overlay renderer/controller can safely work with today.
	 */
	canLoadDocumentKind(kind: DocumentBaseContentKind): boolean {
		return kind === 'image' || kind === 'reference-image' || kind === 'none';
	}

	setActiveEditPlane(id: DocumentActiveEditPlane['id'] | string): void {
		const key = typeof id === 'string' ? id.trim().toLowerCase().replace(/_/g, '-') : 'screen';
		if (key === 'world-xy' || key === 'xy') {
			this.workspaceActiveEditPlane = { id: 'world-xy' };
			return;
		}
		if (key === 'world-xz' || key === 'xz') {
			this.workspaceActiveEditPlane = { id: 'world-xz' };
			return;
		}
		if (key === 'world-yz' || key === 'yz') {
			this.workspaceActiveEditPlane = { id: 'world-yz' };
			return;
		}
		this.workspaceActiveEditPlane = { id: 'screen' };
	}

	// 🔍 SEARCH: "workspace view mode setter" | "3d toggle controller"
	// CRITICAL for next agent:
	// 1) 3D toggle changes camera/navigation mode and seeds missing flat-shape depth metadata.
	// 2) Existing explicit depth values must be preserved.
	// 3) do-not-break rule: mode transitions keep selection and project structure stable.
	setWorkspaceViewMode(mode: DocumentViewState['mode']): void {
		const nextMode: DocumentViewState['mode'] = mode === '3d' ? '3d' : '2d';
		const entering3D = nextMode === '3d' && this.workspaceViewState.mode !== '3d';
		this.workspaceViewState = { mode: nextMode };
		if (entering3D) this.ensureFlatDepthAcrossDocument();
	}

	toggle3DView(force?: boolean): void {
		if (typeof force === 'boolean') {
			this.setWorkspaceViewMode(force ? '3d' : '2d');
			return;
		}
		this.setWorkspaceViewMode(this.is3DViewing ? '2d' : '3d');
	}

	set3DCameraProjection(projection: Document3DCameraState['projection']): void {
		this.workspaceCamera3D = with3DCameraProjection(this.workspaceCamera3D, projection);
	}

	set3DSelectionMode(mode: Document3DSelectionMode): void {
		this.workspaceSelection3D = with3DSelectionMode(this.workspaceSelection3D, mode);
	}

	set3DSelectedProfiles(ids: string[]): void {
		this.workspaceSelection3D = with3DProfileSelection(this.workspaceSelection3D, ids);
	}

	set3DSelectedBodies(ids: string[]): void {
		this.workspaceSelection3D = with3DBodySelection(this.workspaceSelection3D, ids);
	}

	clear3DSelection(): void {
		this.workspaceSelection3D = clear3DSelectionState(this.workspaceSelection3D);
	}

	begin3DExtrudeFlow(): boolean {
		const sourceMode = this.workspaceSelection3D.mode;
		const sourceIds =
			sourceMode === 'body'
				? this.workspaceSelection3D.bodyIds
				: (this.workspaceSelection3D.profileIds.length > 0 ? this.workspaceSelection3D.profileIds : this.selectedItemIds);
		if (!sourceIds.length) return false;

		if (sourceMode === 'profile' && this.workspaceSelection3D.profileIds.length === 0) {
			this.workspaceSelection3D = with3DProfileSelection(this.workspaceSelection3D, sourceIds);
		}

		this.workspaceExtrude3D = start3DExtrudePreview(this.workspaceExtrude3D, {
			sourceMode,
			sourceIds
		});
		this.setWorkspaceViewMode('3d');
		return true;
	}

	adjust3DExtrudeDepthBy(delta: number): void {
		if (this.workspaceExtrude3D.phase !== 'preview') return;
		const safeDelta = Number.isFinite(delta) ? delta : 0;
		if (safeDelta === 0) return;
		this.workspaceExtrude3D = with3DExtrudeDepth(this.workspaceExtrude3D, this.workspaceExtrude3D.depth + safeDelta);
	}

	commit3DExtrudeFlow(): boolean {
		if (this.workspaceExtrude3D.phase !== 'preview') return false;
		const sourceIds = this.workspaceExtrude3D.sourceIds;
		if (!sourceIds.length) return false;
		const generatedBodyIds = sourceIds.map((id, index) => `body-${id}-${index + 1}`);
		this.workspaceExtrude3D = commit3DExtrudePreview(this.workspaceExtrude3D, generatedBodyIds);
		this.workspaceSelection3D = with3DBodySelection(with3DSelectionMode(this.workspaceSelection3D, 'body'), generatedBodyIds);
		this.workspaceBodyTransforms3D = reset3DBodyTransforms(this.workspaceBodyTransforms3D ?? {}, generatedBodyIds);
		return true;
	}

	cancel3DExtrudeFlow(): void {
		this.workspaceExtrude3D = cancel3DExtrudePreview(this.workspaceExtrude3D);
	}

	nudge3DBodySelection(axis: 'x' | 'y' | 'z', delta: number): boolean {
		const selectedBodyIds = this.workspaceSelection3D.bodyIds;
		if (!selectedBodyIds.length) return false;
		const safe = Number.isFinite(delta) ? delta : 0;
		if (safe === 0) return false;
		const deltaArg = axis === 'x' ? { x: safe } : axis === 'y' ? { y: safe } : { z: safe };
		this.workspaceBodyTransforms3D = translate3DBodiesBy(this.workspaceBodyTransforms3D ?? {}, selectedBodyIds, deltaArg);
		return true;
	}

	rotate3DBodySelection(axis: 'x' | 'y' | 'z', deltaDeg: number): boolean {
		const selectedBodyIds = this.workspaceSelection3D.bodyIds;
		if (!selectedBodyIds.length) return false;
		const safe = Number.isFinite(deltaDeg) ? deltaDeg : 0;
		if (safe === 0) return false;
		const deltaArg = axis === 'x' ? { x: safe } : axis === 'y' ? { y: safe } : { z: safe };
		this.workspaceBodyTransforms3D = rotate3DBodiesBy(this.workspaceBodyTransforms3D ?? {}, selectedBodyIds, deltaArg);
		return true;
	}

	reset3DBodySelectionTransform(): boolean {
		const selectedBodyIds = this.workspaceSelection3D.bodyIds;
		if (!selectedBodyIds.length) return false;
		this.workspaceBodyTransforms3D = reset3DBodyTransforms(this.workspaceBodyTransforms3D ?? {}, selectedBodyIds);
		return true;
	}

	set3DCameraPreset(preset: Document3DCameraPreset): void {
		this.workspaceCamera3D = with3DCameraPreset(this.workspaceCamera3D, preset);
	}

	reset3DCamera(): void {
		this.workspaceCamera3D = {
			...DEFAULT_3D_CAMERA_STATE
		};
	}

	orbit3DCameraBy(deltaYawDeg: number, deltaPitchDeg: number): void {
		this.workspaceCamera3D = orbit3DCameraBy(this.workspaceCamera3D, deltaYawDeg, deltaPitchDeg);
	}

	pan3DCameraBy(deltaX: number, deltaY: number): void {
		this.workspaceCamera3D = pan3DCameraBy(this.workspaceCamera3D, deltaX, deltaY);
	}

	zoom3DCameraBy(deltaScale: number): void {
		this.workspaceCamera3D = zoom3DCameraBy(this.workspaceCamera3D, deltaScale);
	}

	focus3DCameraAt(point: PointN): void {
		this.workspaceCamera3D = focus3DCameraAt(this.workspaceCamera3D, point, this.displayW, this.displayH);
	}

	// ========================================================================
	// 🔍 SEARCH: "layer CRUD" - multi-layer management methods
	// Intent: Full API for layer add/remove/rename/reorder/toggle/move so UI can be built on top.
	// ========================================================================

	/** Add a new empty layer. Sets it as active. Returns the new layer id. */
	addLayer(name?: string): string {
		if (!this.canMutateOnScreenEditPlane) return this.activeLayerId;
		const maxOrder = this.layers.reduce((m, l) => Math.max(m, l.order), 0);
		const id = `layer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const layer: DocumentLayer = {
			id,
			name: name ?? `Layer ${this.layers.length + 1}`,
			visible: true,
			locked: false,
			order: maxOrder + 1,
			items: []
		};
		this.history.push(this.layers);
		this.layers = [...this.layers, layer];
		this.activeLayerId = id;
		return id;
	}

	/** Remove a layer by id. Cannot remove the last remaining layer. Moves active to nearest. */
	removeLayer(id: string): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		if (this.layers.length <= 1) return false;
		const layer = this.layers.find(l => l.id === id);
		if (layer?.locked === 'full') return false;
		const idx = this.layers.findIndex(l => l.id === id);
		if (idx < 0) return false;
		this.history.push(this.layers);
		this.layers = this.layers.filter(l => l.id !== id);
		if (this.activeLayerId === id) {
			const nearest = this.layers[Math.min(idx, this.layers.length - 1)];
			this.activeLayerId = nearest?.id ?? this.layers[0].id;
		}
		this.selectedItemIds = [];
		return true;
	}

	/** Rename a layer. */
	renameLayer(id: string, name: string): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const idx = this.layers.findIndex(l => l.id === id);
		if (idx < 0) return;
		if (this.layers[idx].locked === 'full') return;
		this.layers[idx] = { ...this.layers[idx], name };
	}

	/** Toggle layer visibility. */
	toggleLayerVisibility(id: string): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const idx = this.layers.findIndex(l => l.id === id);
		if (idx < 0) return;
		this.history.push(this.layers);
		this.layers[idx] = { ...this.layers[idx], visible: !this.layers[idx].visible };
	}

	/** Toggle layer lock. */
	toggleLayerLock(id: string): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const idx = this.layers.findIndex(l => l.id === id);
		if (idx < 0) return;
		this.layers[idx] = { ...this.layers[idx], locked: this.layers[idx].locked ? false : 'full' };
	}

	/** Set a specific lock mode on a layer. */
	setLayerLockMode(id: string, mode: import('./document-model').LockMode): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const idx = this.layers.findIndex(l => l.id === id);
		if (idx < 0) return;
		this.layers[idx] = { ...this.layers[idx], locked: mode };
	}

	// ── Lock guard helpers ───────────────────────────────────────────
	// 🔍 SEARCH: "active edit plane screen guard" - runtime mutation gate for UCV2-10
	// CRITICAL for next agent:
	// 1) Overlay draw/edit mutations are only allowed when activeEditPlane is 'screen'.
	// 2) Unknown/missing values remain backward compatible via 'screen' fallback.
	// 3) do-not-break rule: selection-only interactions stay available via explicit non-mutation paths.
	private get canMutateOnScreenEditPlane(): boolean {
		const activePlaneId = this.workspaceActiveEditPlane?.id ?? 'screen';
		return activePlaneId === 'screen';
	}

	/** True if active layer has full lock (blocks everything). */
	get isFullLocked(): boolean {
		if (!this.canMutateOnScreenEditPlane) return true;
		return this.activeLayer?.locked === 'full';
	}
	/** True if active layer blocks pixel writes (full or image-pixels). */
	get isPixelLocked(): boolean {
		if (!this.canMutateOnScreenEditPlane) return true;
		const m = this.activeLayer?.locked;
		return m === 'full' || m === 'image-pixels';
	}
	/** True if active layer blocks move/nudge/transform (full or position). */
	get isPositionLocked(): boolean {
		if (!this.canMutateOnScreenEditPlane) return true;
		const m = this.activeLayer?.locked;
		return m === 'full' || m === 'position';
	}
	/** True if active layer blocks property edits (full or transparent-pixels). */
	get isPropertyLocked(): boolean {
		if (!this.canMutateOnScreenEditPlane) return true;
		const m = this.activeLayer?.locked;
		return m === 'full' || m === 'transparent-pixels';
	}

	/** Set the active layer (receives new drawn items). */
	setActiveLayer(id: string): void {
		if (this.layers.some(l => l.id === id)) {
			this.activeLayerId = id;
			this.selectedItemIds = [];
			this.selectionInteraction = { mode: 'none' };
		}
	}

	/** Reorder a layer to a new order position. Re-normalizes all layer orders. */
	reorderLayer(id: string, newOrder: number): void {
		if (!this.canMutateOnScreenEditPlane) return;
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		const fromIdx = sorted.findIndex(l => l.id === id);
		if (fromIdx < 0) return;
		const toIdx = Math.max(0, Math.min(sorted.length - 1, newOrder));
		if (fromIdx === toIdx) return;
		this.history.push(this.layers);
		const [moved] = sorted.splice(fromIdx, 1);
		sorted.splice(toIdx, 0, moved);
		this.layers = sorted.map((l, i) => ({ ...l, order: i }));
	}

	/** Move selected items from their current layer to a target layer. */
	moveItemsToLayer(itemIds: string[], targetLayerId: string): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		if (itemIds.length === 0) return false;
		const targetIdx = this.layers.findIndex(l => l.id === targetLayerId);
		if (targetIdx < 0) return false;
		const idSet = new Set(itemIds);
		this.history.push(this.layers);
		const movedItems: DrawingItem[] = [];
		// Remove items from all source layers
		this.layers = this.layers.map(l => {
			const kept: DrawingItem[] = [];
			for (const item of l.items) {
				if (idSet.has(item.id)) movedItems.push(item);
				else kept.push(item);
			}
			return kept.length !== l.items.length ? { ...l, items: kept } : l;
		});
		// Add to target layer
		const target = this.layers[targetIdx];
		this.layers[targetIdx] = { ...target, items: [...target.items, ...movedItems] };
		this.activeLayerId = targetLayerId;
		return true;
	}

	/** Duplicate a layer with all its items (fresh IDs). Returns new layer id. */
	duplicateLayer(id: string): string | null {
		if (!this.canMutateOnScreenEditPlane) return null;
		const source = this.layers.find(l => l.id === id);
		if (!source) return null;
		const maxOrder = this.layers.reduce((m, l) => Math.max(m, l.order), 0);
		const newId = `layer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const clonedItems = this.cloneSnapshotValue(source.items).map((item: DrawingItem) => ({
			...item,
			id: createId(item.type)
		}));
		const newLayer: DocumentLayer = {
			id: newId,
			name: `${source.name} copy`,
			visible: true,
			locked: false,
			order: maxOrder + 1,
			items: clonedItems
		};
		this.history.push(this.layers);
		this.layers = [...this.layers, newLayer];
		this.activeLayerId = newId;
		return newId;
	}

	/** Merge multiple layers into one target. Items are combined in layer order. */
	mergeLayers(sourceIds: string[], targetId: string): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		const targetIdx = this.layers.findIndex(l => l.id === targetId);
		if (targetIdx < 0) return false;
		const sourceSet = new Set(sourceIds.filter(id => id !== targetId));
		if (sourceSet.size === 0) return false;
		this.history.push(this.layers);
		const mergedItems: DrawingItem[] = [];
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		for (const l of sorted) {
			if (sourceSet.has(l.id)) mergedItems.push(...l.items);
		}
		const target = this.layers[targetIdx];
		this.layers[targetIdx] = { ...target, items: [...target.items, ...mergedItems] };
		this.layers = this.layers.filter(l => !sourceSet.has(l.id));
		// Re-normalize orders
		const reSorted = [...this.layers].sort((a, b) => a.order - b.order);
		this.layers = reSorted.map((l, i) => ({ ...l, order: i }));
		this.activeLayerId = targetId;
		return true;
	}

	/** Flatten all layers into one. Preserves z-order. */
	flattenAllLayers(): void {
		if (!this.canMutateOnScreenEditPlane) return;
		if (this.layers.length <= 1) return;
		this.history.push(this.layers);
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		const allItems = sorted.flatMap(l => l.items);
		this.layers = [createDefaultLayer(allItems)];
		this.activeLayerId = 'layer-drawing';
	}

	/** Switch active to the layer above (higher order) in the stack. */
	activateLayerAbove(): boolean {
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		const idx = sorted.findIndex(l => l.id === this.activeLayerId);
		if (idx < 0 || idx >= sorted.length - 1) return false;
		this.setActiveLayer(sorted[idx + 1].id);
		return true;
	}

	/** Switch active to the layer below (lower order) in the stack. */
	activateLayerBelow(): boolean {
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		const idx = sorted.findIndex(l => l.id === this.activeLayerId);
		if (idx <= 0) return false;
		this.setActiveLayer(sorted[idx - 1].id);
		return true;
	}

	/** Merge active layer down into the nearest layer below. */
	mergeActiveLayerDown(): boolean {
		if (!this.canMutateOnScreenEditPlane) return false;
		const sorted = [...this.layers].sort((a, b) => a.order - b.order);
		const idx = sorted.findIndex(l => l.id === this.activeLayerId);
		if (idx <= 0) return false;
		return this.mergeLayers([this.activeLayerId], sorted[idx - 1].id);
	}

	clear(): void {
		if (this.isPixelLocked) return;
		if (this.items.length === 0 && !this.draftItem && this.bitmapEraseOps.length === 0) return;
		this.history.push(this.layers);
		if (this.bitmapEraseOps.length > 0) this.pushBitmapHistory();
		this.items = [];
		if (this.bitmapEraseOps.length > 0) this.setBitmapEraseOps([]);
		this.draftItem = null;
		this.isDrawing = false;
		this.selectedItemIds = [];
		this.setActiveAreaSelection(null);
		this.selectionAreaSelected = false;
		this.selectionInteraction = { mode: 'none' };
		this.resetChain();
		this.shapeContinuation = null;
		this.cancelText();
	}
}

