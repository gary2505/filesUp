/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-defaults.ts
 * LINES: ≤200 target
 * USED BY: UNKNOWN (TODO: wire into library store and popup initialization)
 * PURPOSE: Default built-in library definitions and small factory helpers for future custom drawing-library creation.
 * TRIGGER: Imported when the drawing-library state is first created or normalized.
 * EVENT FLOW: empty/invalid storage -> default libraries -> active/inactive library UI -> asset placement flows.
 * FUNCTIONS: createDrawingLibraryId, createDrawingLibraryAssetId, createEmptyCustomDrawingLibrary, createDefaultDrawingLibraryState
 * CRITICAL:
 * - Built-in libraries start empty so future product teams can seed assets incrementally.
 * - Doors starts active because architectural placement is the main MVP target.
 * - Helpers must stay deterministic and serializable.
 */

import type {
	DrawingLibraryAssetDefinition,
	DrawingLibraryDefinition,
	DrawingLibraryDimensionValue,
	DrawingLibraryState
} from './library-asset-types.ts';

export const DRAWING_LIBRARY_STATE_VERSION = 1;
export const BUILT_IN_DRAWING_LIBRARY_IDS = {
	doors: 'built-in-doors',
	windows: 'built-in-windows',
	labels: 'built-in-labels'
} as const;

// 🔍 SEARCH: "library id factories" - stable id helpers for new libraries and assets
// CRITICAL: 1) ids must be unique enough for local persistence 2) do-not-break rule: keep prefixes stable for future favorites and migrations
export function createDrawingLibraryId(prefix = 'drawing-library'): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDrawingLibraryAssetId(prefix = 'library-asset'): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDimensionValue(value: number, unit: DrawingLibraryDimensionValue['unit'], display: string): DrawingLibraryDimensionValue {
	return { value, unit, display };
}

function createBuiltInLibrary(id: string, name: string, active: boolean): DrawingLibraryDefinition {
	const now = Date.now();
	return {
		id,
		name,
		kind: 'built-in',
		active,
		items: [],
		createdAt: now,
		updatedAt: now
	};
}

export function createEmptyCustomDrawingLibrary(name = 'My Library'): DrawingLibraryDefinition {
	const now = Date.now();
	return {
		id: createDrawingLibraryId('custom-library'),
		name,
		kind: 'custom',
		active: true,
		items: [],
		createdAt: now,
		updatedAt: now
	};
}

// 🔍 SEARCH: "default drawing libraries" - base active and inactive library buckets for the architectural asset MVP
// CRITICAL: 1) Doors stays active by default 2) do-not-break rule: keep built-in ids stable for future seeded assets and migrations
export function createDefaultDrawingLibraries(): DrawingLibraryDefinition[] {
	return [
		createBuiltInLibrary(BUILT_IN_DRAWING_LIBRARY_IDS.doors, 'Door Library', true),
		createBuiltInLibrary(BUILT_IN_DRAWING_LIBRARY_IDS.windows, 'Window Library', false),
		createBuiltInLibrary(BUILT_IN_DRAWING_LIBRARY_IDS.labels, 'Label Library', false)
	];
}

export function createDefaultDrawingLibraryState(): DrawingLibraryState {
	return {
		version: DRAWING_LIBRARY_STATE_VERSION,
		libraries: createDefaultDrawingLibraries()
	};
}

export function cloneDrawingLibraryAsset(asset: DrawingLibraryAssetDefinition): DrawingLibraryAssetDefinition {
	return JSON.parse(JSON.stringify(asset)) as DrawingLibraryAssetDefinition;
}
