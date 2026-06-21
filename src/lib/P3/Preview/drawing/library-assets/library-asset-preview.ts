/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-preview.ts
 * LINES: ≤200 target
 * USED BY: UNKNOWN (TODO: wire into style-popup.svelte object-library tiles and future active/inactive library lists)
 * PURPOSE: Small preview-label helpers for library assets so UI can render clean titles, glyphs, and size summaries.
 * TRIGGER: Imported by future popup tiles, asset pickers, and library-management lists.
 * EVENT FLOW: library asset definition -> preview helpers -> tile label/glyph/size summary -> click to place asset.
 * FUNCTIONS: getLibraryAssetSizeSummary, getLibraryAssetPreviewGlyph, getLibraryAssetPreviewTitle
 * CRITICAL:
 * - Preview helpers stay data-only and must not inspect controller runtime state.
 * - Door/window assets should surface width and height defaults whenever available.
 * - Keep fallback glyphs simple for tiny popup tiles.
 */

import type { DrawingLibraryAssetDefinition, DrawingLibraryDimensionValue } from './library-asset-types.ts';

function formatDimension(value: DrawingLibraryDimensionValue | null | undefined): string | null {
	if (!value) return null;
	return value.display?.trim() ? value.display : `${value.value}${value.unit}`;
}

// 🔍 SEARCH: "library asset size summary" - compact width/height summary for popup tiles and active library lists
// CRITICAL: 1) summary order must stay W then H 2) do-not-break rule: omit missing dimensions instead of emitting placeholder noise
export function getLibraryAssetSizeSummary(asset: DrawingLibraryAssetDefinition): string | null {
	const width = formatDimension(asset.defaultSize.width);
	const height = formatDimension(asset.defaultSize.height);
	if (width && height) return `W${width} · H${height}`;
	if (width) return `W${width}`;
	if (height) return `H${height}`;
	return null;
}

export function getLibraryAssetPreviewGlyph(asset: DrawingLibraryAssetDefinition): string {
	if (asset.preview.glyph?.trim()) return asset.preview.glyph;
	if (asset.category === 'door') return 'D';
	if (asset.category === 'window') return 'W';
	if (asset.category === 'label') return 'L';
	if (asset.category === 'furniture') return 'F';
	return asset.name.trim().slice(0, 1).toUpperCase() || '?';
}

// 🔍 SEARCH: "library asset preview title" - stable tile title text with fallback to the preview label when present
// CRITICAL: 1) prefer explicit preview label when provided 2) do-not-break rule: never return empty title strings for asset tiles
export function getLibraryAssetPreviewTitle(asset: DrawingLibraryAssetDefinition): string {
	return asset.preview.label?.trim() || asset.name.trim() || 'Unnamed Asset';
}
