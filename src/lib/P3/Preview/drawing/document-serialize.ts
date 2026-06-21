/**
 * FILE: src/lib/P3/Preview/drawing/document-serialize.ts
 * PURPOSE: Pure conversion helpers between controller-friendly snapshots and FilesUp documents.
 * NOTES:
 * - Supports multi-layer round-trip: snapshot.layers[] preserved across save/load.
 * - Backward-compat: if snapshot has no layers, wraps flat items into one default layer.
 * - Keep transient editor/session state outside of these helpers.
 */

import {
	createDefaultLayer,
	createDefaultStyleDefaults,
	createDefaultWorkspaceState,
	createEmptyDocument,
	type DocumentBaseContent,
	type DocumentLayer,
	type DocumentStyleDefaults,
	type DocumentWorkspaceState,
	type FilesUpDocument
} from './document-model';
import type { DrawingItem } from './drawing-model';
import { normalizeWorkspaceCamera3DState } from './workspace-3d-camera';
import { normalizeWorkspace3DExtrudeState } from './workspace-3d-extrude';
import { normalizeWorkspace3DSelectionState } from './workspace-3d-selection';
import { normalizeWorkspace3DBodyTransforms } from './workspace-3d-transform';

export interface DrawingControllerDocumentSnapshot {
	items: DrawingItem[];
	/** Full multi-layer state. When present, takes priority over flat items[] for serialization. */
	layers?: DocumentLayer[];
	baseContent: DocumentBaseContent | null;
	workspace: Partial<DocumentWorkspaceState>;
	styleDefaults?: Partial<DocumentStyleDefaults>;
}

function cloneJson<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 🔍 SEARCH: "workspace schema normalization" | "view edit plane serializer" - explicit UCV2-08/09 workspace contract guard at read/write boundary
// CRITICAL for next agent:
// 1) Serializer must normalize malformed/legacy workspace payloads before persistence/return.
// 2) Unknown view/plane values fallback to defaults (2d + screen).
// 3) do-not-break rule: preserve unrelated workspace fields via base+payload merge.
function normalizeWorkspaceViewState(
	value: unknown,
	legacyMode: unknown,
	base: DocumentWorkspaceState['viewState']
): DocumentWorkspaceState['viewState'] {
	const fromLegacy = typeof legacyMode === 'string' ? legacyMode.toLowerCase() : '';
	if (isRecord(value)) {
		const mode = typeof value.mode === 'string' ? value.mode.toLowerCase() : '';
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

function normalizeWorkspaceContract(value: unknown): DocumentWorkspaceState {
	const base = createDefaultWorkspaceState();
	if (!isRecord(value)) return base;
	const legacyCameraFields = value as Record<string, unknown>;
	const merged = {
		...base,
		...cloneJson(value as Partial<DocumentWorkspaceState>)
	};
	return {
		...merged,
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
		bodyTransforms3d: normalizeWorkspace3DBodyTransforms(value.bodyTransforms3d)
	};
}

// 🔍 SEARCH: "scene schema layer normalization" | "legacy flat items fallback" - normalize read/write layer shape for UCV2-06 transition
// CRITICAL for next agent:
// 1) Preserve existing layer ids when valid; only synthesize when missing/invalid.
// 2) Keep backward compatibility: if no valid layers, wrap legacy flat items into default layer.
// 3) do-not-break rule: normalization must not reorder render semantics beyond explicit `order` sorting already used downstream.
function normalizeLayerContract(layer: unknown, fallbackOrder: number): DocumentLayer {
	const fallbackName = fallbackOrder === 0 ? 'Drawing' : `Layer ${fallbackOrder + 1}`;
	if (!isRecord(layer)) {
		return {
			...createDefaultLayer([]),
			id: `layer-${fallbackOrder}`,
			name: fallbackName,
			order: fallbackOrder,
			items: []
		};
	}

	const rawLocked = layer.locked;
	const locked: DocumentLayer['locked'] =
		typeof rawLocked === 'string'
			? (rawLocked as DocumentLayer['locked'])
			: rawLocked === true
				? 'full'
				: false;

	return {
		id: typeof layer.id === 'string' && layer.id.trim().length > 0 ? layer.id : `layer-${fallbackOrder}`,
		name: typeof layer.name === 'string' && layer.name.trim().length > 0 ? layer.name : fallbackName,
		visible: typeof layer.visible === 'boolean' ? layer.visible : true,
		locked,
		order: typeof layer.order === 'number' && Number.isFinite(layer.order) ? layer.order : fallbackOrder,
		items: Array.isArray(layer.items) ? cloneJson(layer.items as DrawingItem[]) : [],
		sourceLayerName: typeof layer.sourceLayerName === 'string' ? layer.sourceLayerName : undefined
	};
}

// 🔍 SEARCH: "scene schema layers resolver" | "legacy layer adapter" - bridges layered scene and legacy flat snapshot payloads
// CRITICAL for next agent:
// 1) Prefer normalized layers[] when present and non-empty.
// 2) Fallback path must keep legacy flat item order intact.
// 3) do-not-break rule: always return at least one layer for serializer stability.
function resolveNormalizedLayers(layers: unknown, fallbackItems: DrawingItem[]): DocumentLayer[] {
	if (Array.isArray(layers) && layers.length > 0) {
		const normalized = layers.map((layer, index) => normalizeLayerContract(layer, index));
		if (normalized.length > 0) return normalized;
	}
	return [createDefaultLayer(cloneJson(fallbackItems ?? []))];
}

export function sortDocumentLayers(doc: FilesUpDocument): DocumentLayer[] {
	return [...doc.layers].sort((a, b) => a.order - b.order);
}

export function getRenderableDocumentLayers(doc: FilesUpDocument): DocumentLayer[] {
	return sortDocumentLayers(doc)
		.filter((layer) => layer.visible)
		.map((layer) => ({ ...layer, items: cloneJson(layer.items) }));
}

export function getRenderableDocumentItems(doc: FilesUpDocument): DrawingItem[] {
	return getRenderableDocumentLayers(doc).flatMap((layer) => layer.items);
}

// 🔍 SEARCH: "snapshot to document" - converts controller snapshot to FilesUp document
// Intent: Use layers[] when present (multi-layer); fall back to wrapping flat items[] in one default layer.
export function snapshotToDocument(snapshot: DrawingControllerDocumentSnapshot): FilesUpDocument {
	const doc = createEmptyDocument(snapshot.baseContent ?? null);
	// 🔍 SEARCH: "scene schema write normalization" | "snapshot to layered scene" - normalize outbound layers before persistence
	// CRITICAL for next agent:
	// 1) This is the write boundary for legacy flat snapshot -> layered document.
	// 2) Keep flat `items` fallback only when no usable `layers` payload exists.
	// 3) do-not-break rule: do not mutate snapshot ids or geometry payloads during normalization.
	doc.layers = resolveNormalizedLayers(snapshot.layers, snapshot.items ?? []);
	doc.workspace = normalizeWorkspaceContract(snapshot.workspace ?? {});
	doc.styleDefaults = {
		...createDefaultStyleDefaults(),
		...cloneJson(snapshot.styleDefaults ?? {})
	};
	return doc;
}

// 🔍 SEARCH: "document to snapshot" - converts FilesUp document back to controller snapshot
// Intent: Preserve ALL layers (visible + hidden + locked) for full round-trip fidelity.
export function documentToSnapshot(doc: FilesUpDocument): DrawingControllerDocumentSnapshot {
	// 🔍 SEARCH: "scene schema read normalization" | "layered to flat adapter" - normalize inbound layered payload and keep legacy fallback
	// CRITICAL for next agent:
	// 1) Read path must tolerate malformed/missing layers and still return a valid snapshot.
	// 2) Preserve hidden/locked layers in `snapshot.layers` for round-trip fidelity.
	// 3) do-not-break rule: `snapshot.items` remains renderable-visible flattening only.
	const legacyFlatItems = (doc as unknown as { items?: unknown }).items;
	const fallbackItems = Array.isArray(legacyFlatItems) ? (legacyFlatItems as DrawingItem[]) : [];
	const normalizedLayers = resolveNormalizedLayers(doc.layers, fallbackItems);
	const normalizedDoc: FilesUpDocument = {
		...doc,
		layers: normalizedLayers
	};
	const items = getRenderableDocumentItems(normalizedDoc);
	return {
		items: cloneJson(items),
		layers: cloneJson(normalizedLayers),
		baseContent: cloneJson(doc.baseContent),
		workspace: cloneJson(normalizeWorkspaceContract(doc.workspace)),
		styleDefaults: cloneJson(doc.styleDefaults)
	};
}
