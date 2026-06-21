/**
 * FILE: src/lib/P3/Preview/drawing/document-migrations.ts
 * PURPOSE: Versioned migration/normalization entry point for FilesUp drawing documents.
 * NOTES:
 * - Phase 1 only supports v1, but keeping the boundary now avoids future schema archaeology.
 * - Supports a temporary legacy shape with top-level `items` for easier transition.
 */

import {
	FILESUP_DOCUMENT_VERSION,
	createDefaultLayer,
	createDefaultStyleDefaults,
	createDefaultWorkspaceState,
	createEmptyDocument,
	type DocumentBaseContent,
	type DocumentLayer,
	type DocumentMetadata,
	type DocumentStyleDefaults,
	type DocumentWorkspaceState,
	type FilesUpDocument
} from './document-model';
import type { DrawingItem } from './drawing-model';
import { normalizeBitmapEraseOps } from './tools/bitmap-erase';
import { normalizeWorkspaceCamera3DState } from './workspace-3d-camera';
import { normalizeWorkspace3DExtrudeState } from './workspace-3d-extrude';
import { normalizeWorkspace3DSelectionState } from './workspace-3d-selection';
import { normalizeWorkspace3DBodyTransforms } from './workspace-3d-transform';

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asNumber(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
	return typeof value === 'boolean' ? value : undefined;
}

function asString(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined;
}

function normalizeBaseContent(value: unknown): DocumentBaseContent | null {
	if (value == null) return null;
	if (!isRecord(value)) return null;
	return {
		kind: (asString(value.kind) as DocumentBaseContent['kind']) ?? 'none',
		sourcePath: asString(value.sourcePath),
		sourceName: asString(value.sourceName),
		mimeType: asString(value.mimeType),
		width: asNumber(value.width),
		height: asNumber(value.height),
		embeddedAssetPath: asString(value.embeddedAssetPath),
		importFormat: asString(value.importFormat)
	};
}

// 🔍 SEARCH: "workspace view migration" | "edit plane migration" - normalizes legacy/partial workspace fields into UCV2-08/09 contract
// CRITICAL for next agent:
// 1) Accept both structured objects and legacy string aliases.
// 2) Unknown values must fallback to defaults from createDefaultWorkspaceState().
// 3) do-not-break rule: legacy docs without these fields must continue loading as 2d + screen.
function normalizeWorkspaceViewState(
	value: unknown,
	legacyMode: unknown,
	base: DocumentWorkspaceState['viewState']
): DocumentWorkspaceState['viewState'] {
	const fromLegacy = typeof legacyMode === 'string' ? legacyMode.toLowerCase() : '';
	if (isRecord(value)) {
		const mode = asString(value.mode)?.toLowerCase();
		if (mode === '2d' || mode === '3d') return { mode };
	}
	if (typeof value === 'string') {
		const mode = value.toLowerCase();
		if (mode === '2d' || mode === '3d') return { mode };
	}
	if (fromLegacy === '2d' || fromLegacy === '3d') return { mode: fromLegacy };
	return base;
}

function normalizeWorkspaceActiveEditPlane(
	value: unknown,
	legacyPlane: unknown,
	base: DocumentWorkspaceState['activeEditPlane']
): DocumentWorkspaceState['activeEditPlane'] {
	const normalizeId = (raw: unknown): DocumentWorkspaceState['activeEditPlane']['id'] | null => {
		if (typeof raw !== 'string') return null;
		const key = raw.trim().toLowerCase().replace(/_/g, '-');
		if (key === 'screen' || key === 'screen-plane') return 'screen';
		if (key === 'world-xy' || key === 'xy') return 'world-xy';
		if (key === 'world-xz' || key === 'xz') return 'world-xz';
		if (key === 'world-yz' || key === 'yz') return 'world-yz';
		return null;
	};

	if (isRecord(value)) {
		const id = normalizeId(value.id);
		if (id) return { id };
	}
	const direct = normalizeId(value);
	if (direct) return { id: direct };
	const fromLegacy = normalizeId(legacyPlane);
	if (fromLegacy) return { id: fromLegacy };
	return base;
}

function normalizeWorkspace(value: unknown): DocumentWorkspaceState {
	const base = createDefaultWorkspaceState();
	if (!isRecord(value)) return base;
	const legacyCameraFields = value as Record<string, unknown>;
	return {
		overlayRotation: asNumber(value.overlayRotation) ?? base.overlayRotation,
		rulersVisible: asBoolean(value.rulersVisible) ?? base.rulersVisible,
		gridVisible: asBoolean(value.gridVisible) ?? base.gridVisible,
		guidesVisible: asBoolean(value.guidesVisible) ?? base.guidesVisible,
		viewState: normalizeWorkspaceViewState(value.viewState, value.viewMode, base.viewState),
		activeEditPlane: normalizeWorkspaceActiveEditPlane(value.activeEditPlane, value.editPlane ?? value.activePlane, base.activeEditPlane),
		camera3d: normalizeWorkspaceCamera3DState(value.camera3d, {
			fallback: base.camera3d ?? createDefaultWorkspaceState().camera3d!,
			legacy: legacyCameraFields
		}),
		selection3d: normalizeWorkspace3DSelectionState(value.selection3d, {
			fallback: base.selection3d ?? createDefaultWorkspaceState().selection3d!,
			legacy: legacyCameraFields
		}),
		extrude3d: normalizeWorkspace3DExtrudeState(value.extrude3d, {
			fallback: base.extrude3d ?? createDefaultWorkspaceState().extrude3d!,
			legacy: legacyCameraFields
		}),
		bodyTransforms3d: normalizeWorkspace3DBodyTransforms(value.bodyTransforms3d),
		bitmapEraseOps: normalizeBitmapEraseOps(value.bitmapEraseOps),
		gridSize: asNumber(value.gridSize) ?? base.gridSize,
		gridMajorEvery: asNumber(value.gridMajorEvery) ?? base.gridMajorEvery,
		gridShowMinor: asBoolean(value.gridShowMinor) ?? base.gridShowMinor,
		snapToGrid: asBoolean(value.snapToGrid) ?? base.snapToGrid,
		gridColor: asString(value.gridColor) ?? base.gridColor,
		gridMinorColor: asString(value.gridMinorColor) ?? asString(value.gridColor) ?? base.gridMinorColor,
		gridMajorColor: asString(value.gridMajorColor) ?? asString(value.gridColor) ?? base.gridMajorColor,
		gridMinorLineWidth: asNumber(value.gridMinorLineWidth) ?? base.gridMinorLineWidth,
		gridMinorLineType: (asString(value.gridMinorLineType) as DocumentWorkspaceState['gridMinorLineType']) ?? base.gridMinorLineType,
		gridMinorOpacity: asNumber(value.gridMinorOpacity) ?? base.gridMinorOpacity,
		gridMajorLineWidth: asNumber(value.gridMajorLineWidth) ?? base.gridMajorLineWidth,
		gridMajorLineType: (asString(value.gridMajorLineType) as DocumentWorkspaceState['gridMajorLineType']) ?? base.gridMajorLineType,
		gridMajorOpacity: asNumber(value.gridMajorOpacity) ?? base.gridMajorOpacity,
		gridCenterLineWidth: asNumber(value.gridCenterLineWidth) ?? base.gridCenterLineWidth,
		gridCenterLineType: (asString(value.gridCenterLineType) as DocumentWorkspaceState['gridCenterLineType']) ?? base.gridCenterLineType,
		gridCenterLineColor: asString(value.gridCenterLineColor) ?? base.gridCenterLineColor,
		gridCenterLineOpacity: asNumber(value.gridCenterLineOpacity) ?? base.gridCenterLineOpacity,
		guidesLineWidth: asNumber(value.guidesLineWidth) ?? base.guidesLineWidth,
		guidesLineType: (asString(value.guidesLineType) as DocumentWorkspaceState['guidesLineType']) ?? base.guidesLineType,
		guidesLineColor: asString(value.guidesLineColor) ?? base.guidesLineColor,
		guidesLineOpacity: asNumber(value.guidesLineOpacity) ?? base.guidesLineOpacity,
		gridSnapDistance: Math.max(0, Math.min(99, Math.round(asNumber(value.gridSnapDistance) ?? base.gridSnapDistance ?? 0))),
		gridOffsetX: asNumber(value.gridOffsetX) ?? base.gridOffsetX,
		gridOffsetY: asNumber(value.gridOffsetY) ?? base.gridOffsetY,
		gridIsometricType: (asString(value.gridIsometricType) as DocumentWorkspaceState['gridIsometricType']) ?? base.gridIsometricType,
		zoom: asNumber(value.zoom),
		panX: asNumber(value.panX),
		panY: asNumber(value.panY),
		rulerMode: asString(value.rulerMode) as DocumentWorkspaceState['rulerMode'],
		rulerUnit: asString(value.rulerUnit) as DocumentWorkspaceState['rulerUnit'],
		rulerScaleFactor: asNumber(value.rulerScaleFactor),
		rulerFontSize: asNumber(value.rulerFontSize),
		rulerCursorFontSize: asNumber(value.rulerCursorFontSize),
		rulerBgColor: asString(value.rulerBgColor) as DocumentWorkspaceState['rulerBgColor'],
		rulerCursorGuidesVisible: asBoolean(value.rulerCursorGuidesVisible),
		rulerCursorGuideWidth: (asNumber(value.rulerCursorGuideWidth) === 0 ? 0 : (asNumber(value.rulerCursorGuideWidth) === 1 ? 1 : undefined)) as DocumentWorkspaceState['rulerCursorGuideWidth'],
		rulerCursorGuideType: (asString(value.rulerCursorGuideType) as DocumentWorkspaceState['rulerCursorGuideType']),
		rulerCursorGuideColor: asString(value.rulerCursorGuideColor),
		rulerCursorGuideOpacity: asNumber(value.rulerCursorGuideOpacity),
		guides: Array.isArray(value.guides)
			? value.guides
				.filter((g): g is { axis: 'x' | 'y'; pos: number; locked?: boolean } => isRecord(g) && (g.axis === 'x' || g.axis === 'y') && typeof g.pos === 'number')
				.map((g) => ({ axis: g.axis, pos: g.pos, locked: g.locked === true }))
			: base.guides
	};
}

function normalizeStyleDefaults(value: unknown): DocumentStyleDefaults {
	const base = createDefaultStyleDefaults();
	if (!isRecord(value)) return base;
	return {
		...base,
		strokeColor: asString(value.strokeColor) ?? base.strokeColor,
		fillColor: asString(value.fillColor) ?? base.fillColor,
		strokeWidth: asNumber(value.strokeWidth) ?? base.strokeWidth,
		opacity: asNumber(value.opacity) ?? base.opacity,
		fontSize: asNumber(value.fontSize) ?? base.fontSize,
		arrowHead: asBoolean(value.arrowHead) ?? base.arrowHead,
		fillEnabled: asBoolean(value.fillEnabled) ?? base.fillEnabled,
		brushHardness: asNumber(value.brushHardness) ?? base.brushHardness,
		brushFlow: asNumber(value.brushFlow) ?? base.brushFlow,
		strokeAlign: (asString(value.strokeAlign) as DocumentStyleDefaults['strokeAlign']) ?? base.strokeAlign,
		lineEndShape: (asString(value.lineEndShape) as DocumentStyleDefaults['lineEndShape']) ?? base.lineEndShape,
		lineStyle: (asString(value.lineStyle) as DocumentStyleDefaults['lineStyle']) ?? base.lineStyle,
		angleSnapStep: (asNumber(value.angleSnapStep) as DocumentStyleDefaults['angleSnapStep']) ?? base.angleSnapStep,
		lengthSnapStep: (asNumber(value.lengthSnapStep) as DocumentStyleDefaults['lengthSnapStep']) ?? base.lengthSnapStep,
		fillTolerance: asNumber(value.fillTolerance) ?? base.fillTolerance,
		fillContiguous: asBoolean(value.fillContiguous) ?? base.fillContiguous,
		fillAllLayers: asBoolean(value.fillAllLayers) ?? base.fillAllLayers,
		fillDiagonalNeighbors: asBoolean(value.fillDiagonalNeighbors) ?? base.fillDiagonalNeighbors,
		fillAlphaAware: asBoolean(value.fillAlphaAware) ?? base.fillAlphaAware,
		fillPreviewEnabled: asBoolean(value.fillPreviewEnabled) ?? base.fillPreviewEnabled,
		fillSelectionOnly: asBoolean(value.fillSelectionOnly) ?? base.fillSelectionOnly,
		smartGuidesEnabled: asBoolean(value.smartGuidesEnabled) ?? base.smartGuidesEnabled,
		smartGuidesSnapEnabled: asBoolean(value.smartGuidesSnapEnabled) ?? base.smartGuidesSnapEnabled,
		smartGuidesTolerancePx: Math.max(0, Math.min(99, Math.round(asNumber(value.smartGuidesTolerancePx) ?? base.smartGuidesTolerancePx))),
		smartFillStrength: asNumber(value.smartFillStrength) ?? base.smartFillStrength,
		smartFillFeather: asNumber(value.smartFillFeather) ?? base.smartFillFeather,
		smartFillPreserveEdges: asBoolean(value.smartFillPreserveEdges) ?? base.smartFillPreserveEdges,
		fillMode: (asString(value.fillMode) as DocumentStyleDefaults['fillMode']) ?? base.fillMode,
		gradientType: (asString(value.gradientType) as DocumentStyleDefaults['gradientType']) ?? base.gradientType,
		gradientReverse: asBoolean(value.gradientReverse) ?? base.gradientReverse,
		gradientDither: asBoolean(value.gradientDither) ?? base.gradientDither,
		gradientMidpoint: asNumber(value.gradientMidpoint) ?? base.gradientMidpoint,
		textBackground: asBoolean(value.textBackground) ?? base.textBackground
	};
}

function normalizeLayer(value: unknown, fallbackOrder: number): DocumentLayer {
	if (!isRecord(value)) return createDefaultLayer();
	const items = Array.isArray(value.items) ? (value.items as DrawingItem[]) : [];
	return {
		id: asString(value.id) ?? `layer-${fallbackOrder}`,
		name: asString(value.name) ?? (fallbackOrder === 0 ? 'Drawing' : `Layer ${fallbackOrder + 1}`),
		visible: asBoolean(value.visible) ?? true,
		locked: (typeof value.locked === 'string' ? value.locked : asBoolean(value.locked) ? 'full' : false) as import('./document-model').LockMode,
		order: asNumber(value.order) ?? fallbackOrder,
		items,
		sourceLayerName: asString(value.sourceLayerName)
	};
}

export function migrateDocument(raw: unknown): FilesUpDocument {
	if (!isRecord(raw)) throw new TypeError('Invalid document payload');

	const base = createEmptyDocument(normalizeBaseContent(raw.baseContent));
	const version = asNumber(raw.version) ?? FILESUP_DOCUMENT_VERSION;
	const legacyItems = Array.isArray(raw.items) ? (raw.items as DrawingItem[]) : null;
	const layers = Array.isArray(raw.layers)
		? raw.layers.map((layer, index) => normalizeLayer(layer, index))
		: legacyItems
			? [createDefaultLayer(legacyItems)]
			: base.layers;

	return {
		version,
		kind: 'filesup-document',
		baseContent: normalizeBaseContent(raw.baseContent),
		layers,
		workspace: normalizeWorkspace(raw.workspace),
		styleDefaults: normalizeStyleDefaults(raw.styleDefaults),
		metadata: isRecord(raw.metadata)
			? {
				createdAt: asString(raw.metadata.createdAt),
				updatedAt: asString(raw.metadata.updatedAt),
				appVersion: asString(raw.metadata.appVersion),
				sourceFormat: asString(raw.metadata.sourceFormat),
				importMode: asString(raw.metadata.importMode) as DocumentMetadata['importMode']
			}
			: undefined
	};
}
