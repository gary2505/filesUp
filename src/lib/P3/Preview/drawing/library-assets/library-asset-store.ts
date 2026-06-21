/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-store.ts
 * LINES: ≤250 target
 * USED BY: UNKNOWN (TODO: wire into style-popup.svelte and save-as-template flows)
 * PURPOSE: Storage path, serialization, and normalization helpers for persisted drawing-library state.
 * TRIGGER: Imported by future library-store service before saving/loading drawing-library JSON.
 * EVENT FLOW: app-data path -> read raw JSON -> normalize -> active library state -> save normalized JSON back.
 * FUNCTIONS: resolveDrawingLibraryStoragePath, serializeDrawingLibraryState, parseDrawingLibraryState, normalizeDrawingLibraryState
 * CRITICAL:
 * - Keep storage helpers pure so UI/controller code can decide when to invoke Tauri.
 * - Invalid storage must fall back to a valid default state without throwing UI-breaking errors.
 * - Persisted schema version stays explicit for future migrations.
 */

import { createDefaultDrawingLibraries, createDefaultDrawingLibraryState, DRAWING_LIBRARY_STATE_VERSION } from './library-asset-defaults';
import type {
	DrawingLibraryAssetDefinition,
	DrawingLibraryDefinition,
	DrawingLibraryDimensionValue,
	DrawingLibraryAssetSizeDefaults,
	DrawingLibraryState
} from './library-asset-types.ts';

export const DRAWING_LIBRARY_STORAGE_FILE = 'drawing\\library-assets.json';

// 🔍 SEARCH: "drawing library storage path" - pure app-data relative path builder for persisted library JSON
// CRITICAL: 1) keep this path stable for migrations and backups 2) do-not-break rule: normalize path separator from the detected app-data root only
export function resolveDrawingLibraryStoragePath(appDataDir: string): string {
	const separator = appDataDir.includes('\\') ? '\\' : '/';
	return `${appDataDir}${separator}${DRAWING_LIBRARY_STORAGE_FILE.replace(/\\/g, separator)}`;
}

export function serializeDrawingLibraryState(state: DrawingLibraryState): string {
	return JSON.stringify(normalizeDrawingLibraryState(state), null, 2);
}

export function parseDrawingLibraryState(raw: string): DrawingLibraryState {
	try {
		const parsed = JSON.parse(raw) as unknown;
		return normalizeDrawingLibraryState(parsed);
	} catch {
		return createDefaultDrawingLibraryState();
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeDimensionValue(value: unknown): DrawingLibraryDimensionValue | null {
	if (!isRecord(value)) return null;
	if (!Number.isFinite(value.value)) return null;
	if (typeof value.display !== 'string') return null;
	const unit = value.unit === 'in' || value.unit === 'ft' ? value.unit : 'px';
	return {
		value: Number(value.value),
		unit,
		display: value.display
	};
}

// 🔍 SEARCH: "drawing library default size normalize" - normalize persisted size defaults into nullable width and height records
// CRITICAL: 1) width and height must always exist in the normalized object 2) do-not-break rule: optional min/max values stay nullable instead of inventing defaults
function normalizeAssetDefaultSize(value: Record<string, unknown>): DrawingLibraryAssetSizeDefaults {
	return {
		width: normalizeDimensionValue(value.width),
		height: normalizeDimensionValue(value.height),
		minWidth: normalizeDimensionValue(value.minWidth),
		maxWidth: normalizeDimensionValue(value.maxWidth),
		minHeight: normalizeDimensionValue(value.minHeight),
		maxHeight: normalizeDimensionValue(value.maxHeight)
	};
}

function normalizeLibraryAsset(asset: unknown, libraryId: string): DrawingLibraryAssetDefinition | null {
	if (!isRecord(asset)) return null;
	if (typeof asset.id !== 'string' || !asset.id) return null;
	if (typeof asset.name !== 'string' || !asset.name.trim()) return null;
	if (!isRecord(asset.snapshot) || !Array.isArray(asset.snapshot.items)) return null;
	if (!isRecord(asset.placement) || !isRecord(asset.preview) || !isRecord(asset.defaultSize)) return null;

	return {
		id: asset.id,
		libraryId,
		name: asset.name,
		kind: asset.kind === 'architectural-asset' ? 'architectural-asset' : 'object-template',
		category: asset.category === 'door' || asset.category === 'window' || asset.category === 'label' || asset.category === 'furniture' ? asset.category : 'custom',
		snapshot: {
			items: asset.snapshot.items as DrawingLibraryAssetDefinition['snapshot']['items'],
			sourceSelectionMode:
				asset.snapshot.sourceSelectionMode === 'single-item' ||
				asset.snapshot.sourceSelectionMode === 'group' ||
				asset.snapshot.sourceSelectionMode === 'multi-selection'
					? asset.snapshot.sourceSelectionMode
					: 'single-item'
		},
		defaultSize: normalizeAssetDefaultSize(asset.defaultSize),
		placement: {
			mode: asset.placement.mode === 'edge-attach' ? 'edge-attach' : 'free-place',
			defaultAnchor:
				asset.placement.defaultAnchor === 'hinge-start' || asset.placement.defaultAnchor === 'hinge-end'
					? asset.placement.defaultAnchor
					: 'center',
			allowDimensionOverride: asset.placement.allowDimensionOverride !== false,
			requiresEdgeTarget: asset.placement.requiresEdgeTarget === true
		},
		preview: {
			label: typeof asset.preview.label === 'string' && asset.preview.label.trim() ? asset.preview.label : asset.name,
			glyph: typeof asset.preview.glyph === 'string' ? asset.preview.glyph : null,
			accentColor: typeof asset.preview.accentColor === 'string' ? asset.preview.accentColor : null,
			sizeSummary: typeof asset.preview.sizeSummary === 'string' ? asset.preview.sizeSummary : null
		},
		createdAt: Number.isFinite(asset.createdAt) ? Number(asset.createdAt) : Date.now(),
		updatedAt: Number.isFinite(asset.updatedAt) ? Number(asset.updatedAt) : Date.now()
	};
}

function normalizeLibraryDefinition(library: unknown): DrawingLibraryDefinition | null {
	if (!isRecord(library)) return null;
	if (typeof library.id !== 'string' || !library.id) return null;
	if (typeof library.name !== 'string' || !library.name.trim()) return null;
	const libraryId = library.id;
	const items = Array.isArray(library.items)
		? library.items
				.map((asset) => normalizeLibraryAsset(asset, libraryId))
				.filter((asset): asset is DrawingLibraryAssetDefinition => !!asset)
		: [];

	return {
		id: libraryId,
		name: library.name,
		kind: library.kind === 'custom' ? 'custom' : 'built-in',
		active: library.active !== false,
		items,
		createdAt: Number.isFinite(library.createdAt) ? Number(library.createdAt) : Date.now(),
		updatedAt: Number.isFinite(library.updatedAt) ? Number(library.updatedAt) : Date.now()
	};
}

// 🔍 SEARCH: "drawing library normalize" - fallback-safe normalization for persisted library JSON
// CRITICAL: 1) always return a valid state shape 2) do-not-break rule: never drop all libraries; default libraries must be restored if storage is empty or malformed
export function normalizeDrawingLibraryState(input: unknown): DrawingLibraryState {
	if (!isRecord(input)) return createDefaultDrawingLibraryState();
	const libraries = Array.isArray(input.libraries)
		? input.libraries
				.map(normalizeLibraryDefinition)
				.filter((library): library is DrawingLibraryDefinition => !!library)
		: [];

	return {
		version: Number.isFinite(input.version) ? Number(input.version) : DRAWING_LIBRARY_STATE_VERSION,
		libraries: libraries.length > 0 ? libraries : createDefaultDrawingLibraries()
	};
}
