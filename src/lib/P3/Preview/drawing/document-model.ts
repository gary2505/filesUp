/**
 * FILE: src/lib/P3/Preview/drawing/document-model.ts
 * PURPOSE: Canonical document-layer model for FilesUp drawing documents.
 * NOTES:
 * - Phase 1 keeps one default internal layer even before a visible layer UI exists.
 * - DrawingItem remains the item-level primitive; document structure wraps it.
 */

import type { BitmapEraseOp, DrawStyleState, DrawingItem, GradientType } from './drawing-model';

export const FILESUP_DOCUMENT_VERSION = 1;
export const DEFAULT_DOCUMENT_LAYER_NAME = 'Drawing';

export type DocumentKind = 'filesup-document';
export type DocumentBaseContentKind = 'image' | 'reference-image' | 'imported-vector' | 'imported-cad' | 'none';

/** Lock modes for layers — from fully editable to fully locked. */
export type LockMode =
	| false                  // unlocked
	| 'full'                // fully locked: no edits at all
	| 'transparent-pixels'  // only existing opaque pixels can be edited
	| 'image-pixels'        // painting tools can't change this layer
	| 'position'            // layer can't be moved
	| 'group-inherited'     // locked by parent group
	| 'background';         // background layer restrictions

export interface DocumentBaseContent {
	kind: DocumentBaseContentKind;
	sourcePath?: string;
	sourceName?: string;
	mimeType?: string;
	width?: number;
	height?: number;
	backgroundColor?: string;
	colorMode?: 'RGB';
	bitDepth?: 8;
	embeddedAssetPath?: string;
	importFormat?: string;
}

export interface DocumentLayer {
	id: string;
	name: string;
	visible: boolean;
	locked: LockMode;
	order: number;
	items: DrawingItem[];
	sourceLayerName?: string;
}

export type DocumentViewMode = '2d' | '3d';
export type DocumentEditPlaneId = 'screen' | 'world-xy' | 'world-xz' | 'world-yz';
export type Document3DCameraProjection = 'perspective' | 'isometric';
export type Document3DCameraPreset = 'iso' | 'top' | 'front' | 'right' | 'left' | 'back' | 'bottom';
export type Document3DSelectionMode = 'profile' | 'body';
export type Document3DExtrudePhase = 'idle' | 'preview' | 'committed';

// 🔍 SEARCH: "workspace view state contract" | "active edit plane contract" - canonical schema nodes for UCV2-08/09 view + edit-plane
// CRITICAL for next agent:
// 1) `viewState` captures representation mode only (model data remains shared).
// 2) `activeEditPlane` is explicit and serializable for deterministic edit routing.
// 3) do-not-break rule: legacy payloads must fallback to 2d + screen semantics.
export interface DocumentViewState {
	mode: DocumentViewMode;
}

export interface DocumentActiveEditPlane {
	id: DocumentEditPlaneId;
}

// 🔍 SEARCH: "workspace 3d camera contract" | "camera nav persistence"
// CRITICAL for next agent:
// 1) Camera state is view/navigation-only; it must never imply geometry mutation.
// 2) Keep defaults stable and deterministic for first 3D activation.
// 3) do-not-break rule: missing camera payloads must fall back to these defaults.
export interface Document3DCameraState {
	projection: Document3DCameraProjection;
	preset: Document3DCameraPreset;
	orbitYawDeg: number;
	orbitPitchDeg: number;
	zoom: number;
	panX: number;
	panY: number;
}

export interface Document3DSelectionState {
	mode: Document3DSelectionMode;
	profileIds: string[];
	bodyIds: string[];
}

export interface Document3DExtrudeState {
	phase: Document3DExtrudePhase;
	sourceMode: Document3DSelectionMode;
	sourceIds: string[];
	depth: number;
	taperDeg: number;
	segments: number;
	keepProfile: boolean;
	resultBodyIds: string[];
}

export interface Document3DBodyTransformState {
	tx: number;
	ty: number;
	tz: number;
	rxDeg: number;
	ryDeg: number;
	rzDeg: number;
}

export interface DocumentWorkspaceState {
	overlayRotation: number;
	rulersVisible: boolean;
	gridVisible: boolean;
	guidesVisible: boolean;
	viewState: DocumentViewState;
	activeEditPlane: DocumentActiveEditPlane;
	camera3d?: Document3DCameraState;
	selection3d?: Document3DSelectionState;
	extrude3d?: Document3DExtrudeState;
	bodyTransforms3d?: Record<string, Document3DBodyTransformState>;
	bitmapEraseOps?: BitmapEraseOp[];
	gridSize: number;
	gridMajorEvery: number;
	gridShowMinor: boolean;
	snapToGrid: boolean;
	/** Legacy shared grid color (backward compatibility). */
	gridColor?: string;
	gridMinorColor?: string;
	gridMajorColor?: string;
	gridMinorLineWidth?: number;
	gridMinorLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
	gridMinorOpacity?: number;
	gridMajorLineWidth?: number;
	gridMajorLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
	gridMajorOpacity?: number;
	gridCenterLineWidth?: number;
	gridCenterLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
	gridCenterLineColor?: string;
	gridCenterLineOpacity?: number;
	guidesLineWidth?: number;
	guidesLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
	guidesLineColor?: string;
	guidesLineOpacity?: number;
	gridSnapDistance?: number;
	gridOffsetX?: number;
	gridOffsetY?: number;
	gridIsometricType?: 'square' | 'trixels' | 'ramp-right' | 'ramp-left' | 'ramp-forward' | 'shards';
	zoom?: number;
	panX?: number;
	panY?: number;
	rulerMode?: 'pixel' | 'print' | 'scale';
	rulerUnit?: 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'ft' | 'yard' | 'm';
	rulerScaleFactor?: number;
	rulerFontSize?: number;
	rulerCursorFontSize?: number;
	rulerBgColor?: string;
	rulerCursorGuidesVisible?: boolean;
	rulerCursorGuideWidth?: 0 | 1;
	rulerCursorGuideType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
	rulerCursorGuideColor?: string;
	rulerCursorGuideOpacity?: number;
	guides?: Array<{ axis: 'x' | 'y'; pos: number; locked?: boolean }>;
}

export interface DocumentStyleDefaults extends DrawStyleState {
	lineStyle: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	angleSnapStep: 0 | 15 | 30 | 45 | 60 | 90;
	lengthSnapStep: 0 | 50 | 100 | 200;
	fillTolerance: number;
	fillContiguous: boolean;
	fillAllLayers: boolean;
	fillDiagonalNeighbors: boolean;
	fillAlphaAware: boolean;
	fillPreviewEnabled: boolean;
	fillSelectionOnly: boolean;
	smartGuidesEnabled: boolean;
	smartGuidesSnapEnabled: boolean;
	smartGuidesTolerancePx: number;
	smartFillStrength: number;
	smartFillFeather: number;
	smartFillPreserveEdges: boolean;
	fillMode: 'bucket' | 'gradient' | 'smart';
	gradientType: GradientType;
	gradientReverse: boolean;
	gradientDither: boolean;
	gradientMidpoint: number;
	textBackground: boolean;
}

export interface DocumentMetadata {
	createdAt?: string;
	updatedAt?: string;
	appVersion?: string;
	sourceFormat?: string;
	importMode?: 'native' | 'converted' | 'overlay';
}

export interface FilesUpDocument {
	version: number;
	kind: DocumentKind;
	baseContent: DocumentBaseContent | null;
	layers: DocumentLayer[];
	workspace: DocumentWorkspaceState;
	styleDefaults: DocumentStyleDefaults;
	metadata?: DocumentMetadata;
}

export function createDefaultLayer(items: DrawingItem[] = []): DocumentLayer {
	return {
		id: 'layer-drawing',
		name: DEFAULT_DOCUMENT_LAYER_NAME,
		visible: true,
		locked: false,
		order: 0,
		items
	};
}

export function createDefaultWorkspaceState(): DocumentWorkspaceState {
	return {
		overlayRotation: 0,
		rulersVisible: false,
		gridVisible: false,
		guidesVisible: false,
		// 🔍 SEARCH: "workspace view fallback default" | "edit plane fallback default" - default legacy-safe workspace contract values
		// CRITICAL for next agent:
		// 1) Default view mode stays 2d to preserve current runtime behavior.
		// 2) Default edit plane is screen for existing 2D tooling compatibility.
		// 3) do-not-break rule: changing these defaults alters migration behavior for older documents.
		viewState: { mode: '2d' },
		activeEditPlane: { id: 'screen' },
		camera3d: {
			projection: 'perspective',
			preset: 'iso',
			orbitYawDeg: 32,
			orbitPitchDeg: 28,
			zoom: 1,
			panX: 0,
			panY: 0
		},
			selection3d: {
				mode: 'profile',
				profileIds: [],
				bodyIds: []
			},
			extrude3d: {
				phase: 'idle',
				sourceMode: 'profile',
				sourceIds: [],
				depth: 120,
				taperDeg: 0,
				segments: 1,
				keepProfile: true,
				resultBodyIds: []
			},
			bodyTransforms3d: {},
		bitmapEraseOps: [],
		gridSize: 50,
		gridMajorEvery: 4,
		gridShowMinor: true,
		snapToGrid: false,
		gridColor: '#7f8799',
		gridMinorColor: '#7f8799',
		gridMajorColor: '#7f8799',
		gridMinorLineWidth: 1,
		gridMinorLineType: 'dotted',
		gridMinorOpacity: 70,
		gridMajorLineWidth: 1,
		gridMajorLineType: 'solid',
		gridMajorOpacity: 70,
		gridCenterLineWidth: 0,
		gridCenterLineType: 'center',
		gridCenterLineColor: '#f59e0b',
		gridCenterLineOpacity: 70,
		guidesLineWidth: 1,
		guidesLineType: 'solid',
		guidesLineColor: '#00bcd4',
		guidesLineOpacity: 70,
		gridSnapDistance: 6,
		gridOffsetX: 0,
		gridOffsetY: 0,
		gridIsometricType: 'square',
		rulerBgColor: '#616161',
		rulerCursorFontSize: 18,
		rulerCursorGuidesVisible: false,
		rulerCursorGuideWidth: 1,
		rulerCursorGuideType: 'solid',
		rulerCursorGuideColor: '#00d4ff',
		rulerCursorGuideOpacity: 70,
		guides: []
	};
}

export function createDefaultStyleDefaults(): DocumentStyleDefaults {
	// 🔍 SEARCH: "style defaults schema parity" | "draw style state defaults" - keep document defaults aligned with DrawStyleState contract
	// CRITICAL for next agent:
	// 1) Every required DrawStyleState field must have an explicit default here.
	// 2) Defaults should mirror drawing-controller runtime defaults to avoid load/save drift.
	// 3) do-not-break rule: extending DrawStyleState requires adding matching defaults in this block.
	return {
		strokeColor: '#3b82f6',
		fillColor: '#00000000',
		strokeWidth: 4,
		opacity: 1,
		fontSize: 18,
		arrowHead: true,
		fillEnabled: false,
		brushHardness: 1,
		brushFlow: 1,
		brushSpacing: 1,
		brushSmoothing: 0.35,
		activeBrushSubtool: 'brush',
		activeRetouchSubtool: 'spot-healing-brush',
		colorReplaceTolerance: 40,
		colorReplaceSampling: 'continuous',
		colorReplaceLimits: 'contiguous',
		retouchStrength: 0.6,
		retouchExposure: 0.5,
		retouchFlow: 0.8,
		retouchSampleAllLayers: true,
		retouchSampleSource: 'all-layers',
		retouchStructure: 5,
		retouchColorBlend: 5,
		retouchMode: 'content-aware',
		strokeAlign: 'center',
		cornerRadius: 0,
		rectShadowCell: 4,
		lineEndShape: 'flat',
		lineStyle: 'solid',
		angleSnapStep: 0,
		lengthSnapStep: 0,
		fillTolerance: 40,
		fillContiguous: true,
		fillAllLayers: false,
		fillDiagonalNeighbors: false,
		fillAlphaAware: false,
		fillPreviewEnabled: true,
		fillSelectionOnly: false,
		smartGuidesEnabled: true,
		smartGuidesSnapEnabled: true,
		smartGuidesTolerancePx: 6,
		smartFillStrength: 0.65,
		smartFillFeather: 0.35,
		smartFillPreserveEdges: true,
		fillMode: 'bucket',
		gradientType: 'linear',
		gradientReverse: false,
		gradientDither: false,
		gradientMidpoint: 0.5,
		textBackground: false
	};
}

export function createEmptyDocument(baseContent: DocumentBaseContent | null = null): FilesUpDocument {
	return {
		version: FILESUP_DOCUMENT_VERSION,
		kind: 'filesup-document',
		baseContent,
		layers: [createDefaultLayer()],
		workspace: createDefaultWorkspaceState(),
		styleDefaults: createDefaultStyleDefaults()
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isFilesUpDocument(value: unknown): value is FilesUpDocument {
	if (!isRecord(value)) return false;
	if (value.kind !== 'filesup-document') return false;
	if (typeof value.version !== 'number') return false;
	if (!Array.isArray(value.layers)) return false;
	if (!isRecord(value.workspace)) return false;
	if (!isRecord(value.styleDefaults)) return false;
	return true;
}
