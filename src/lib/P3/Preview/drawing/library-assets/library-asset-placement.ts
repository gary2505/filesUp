/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-placement.ts
 * LINES: ≤200 target
 * USED BY: UNKNOWN (TODO: wire into drawing-controller placement preview and edge-attach commit flow)
 * PURPOSE: Pure helpers for turning a saved library asset into a placement session with default or overridden size values.
 * TRIGGER: Imported when the user selects a library asset for free-place or edge-attach insertion.
 * EVENT FLOW: library asset click -> placement session -> preview size -> optional size override -> final commit metadata.
 * FUNCTIONS: resolveLibraryAssetPlacementSize, createDrawingLibraryPlacementSession, isEdgeAttachLibraryAsset
 * CRITICAL:
 * - Placement helpers must not mutate the stored asset definition.
 * - Door/window assets should keep default dimensions until the user overrides per instance.
 * - Size override fallback must remain stable so Enter can accept defaults instantly.
 */

import type {
	DrawingLibraryAssetDefinition,
	DrawingLibraryAssetSizeDefaults,
	DrawingLibraryPlacementSession,
	DrawingLibraryPlacementSizeOverride
} from './library-asset-types.ts';

function cloneSizeDefaults(size: DrawingLibraryAssetSizeDefaults): DrawingLibraryAssetSizeDefaults {
	return JSON.parse(JSON.stringify(size)) as DrawingLibraryAssetSizeDefaults;
}

// 🔍 SEARCH: "library placement size" - combine asset defaults with per-instance width and height overrides
// CRITICAL: 1) width/height fallback must preserve asset defaults 2) do-not-break rule: null defaults stay null unless the override provides a value
export function resolveLibraryAssetPlacementSize(
	asset: DrawingLibraryAssetDefinition,
	override?: DrawingLibraryPlacementSizeOverride | null
): DrawingLibraryAssetSizeDefaults {
	const next = cloneSizeDefaults(asset.defaultSize);
	if (override?.width) next.width = override.width;
	if (override?.height) next.height = override.height;
	return next;
}

export function isEdgeAttachLibraryAsset(asset: DrawingLibraryAssetDefinition): boolean {
	return asset.placement.mode === 'edge-attach' || asset.placement.requiresEdgeTarget;
}

// 🔍 SEARCH: "library placement session" - preview session payload used before a library asset becomes a committed canvas instance
// CRITICAL: 1) session must carry resolved size defaults for fast Enter-to-commit flows 2) do-not-break rule: anchor always defaults from the asset placement metadata
export function createDrawingLibraryPlacementSession(
	asset: DrawingLibraryAssetDefinition,
	override?: DrawingLibraryPlacementSizeOverride | null
): DrawingLibraryPlacementSession {
	return {
		libraryId: asset.libraryId,
		assetId: asset.id,
		placementMode: asset.placement.mode,
		anchor: asset.placement.defaultAnchor,
		previewSize: resolveLibraryAssetPlacementSize(asset, override),
		startedAt: Date.now()
	};
}
