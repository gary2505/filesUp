/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-types.ts
 * LINES: ≤250 target
 * USED BY: drawing-controller.svelte.ts, style-popup.svelte, library-asset helpers
 * PURPOSE: Canonical serializable types for reusable drawing libraries, library assets, size defaults, and placement metadata.
 * TRIGGER: Imported by the drawing library store, popup UI, and placement/runtime helpers.
 * EVENT FLOW: selected drawing items -> library asset definition -> persisted library state -> placement session -> committed canvas items.
 * FUNCTIONS: type declarations only
 * CRITICAL:
 * - Keep these types serializable because they persist to app-data JSON.
 * - Keep asset/library ids string-based for easy favorites/migration joins later.
 * - Placement session data must stay lightweight and UI-friendly.
 */

import type { DrawingItem } from '../drawing-model';

export type DrawingLibraryKind = 'built-in' | 'custom';
export type DrawingLibraryAssetKind = 'object-template' | 'architectural-asset';
export type DrawingLibraryCategory = 'door' | 'window' | 'label' | 'furniture' | 'custom';
export type DrawingLibraryPlacementMode = 'free-place' | 'edge-attach';
export type DrawingLibraryPlacementAnchor = 'center' | 'hinge-start' | 'hinge-end';
export type DrawingLibraryDimensionUnit = 'px' | 'in' | 'ft';
export type DrawingLibrarySourceSelectionMode = 'single-item' | 'group' | 'multi-selection';

export interface DrawingLibraryDimensionValue {
	value: number;
	unit: DrawingLibraryDimensionUnit;
	display: string;
}

export interface DrawingLibraryAssetSizeDefaults {
	width: DrawingLibraryDimensionValue | null;
	height: DrawingLibraryDimensionValue | null;
	minWidth: DrawingLibraryDimensionValue | null;
	maxWidth: DrawingLibraryDimensionValue | null;
	minHeight: DrawingLibraryDimensionValue | null;
	maxHeight: DrawingLibraryDimensionValue | null;
}

export interface DrawingLibraryPreviewMeta {
	label: string;
	glyph: string | null;
	accentColor: string | null;
	sizeSummary: string | null;
}

export interface DrawingLibraryPlacementMeta {
	mode: DrawingLibraryPlacementMode;
	defaultAnchor: DrawingLibraryPlacementAnchor;
	allowDimensionOverride: boolean;
	requiresEdgeTarget: boolean;
}

export interface DrawingLibraryAssetSnapshot {
	items: DrawingItem[];
	sourceSelectionMode: DrawingLibrarySourceSelectionMode;
}

export interface DrawingLibraryAssetDefinition {
	id: string;
	libraryId: string;
	name: string;
	kind: DrawingLibraryAssetKind;
	category: DrawingLibraryCategory;
	snapshot: DrawingLibraryAssetSnapshot;
	defaultSize: DrawingLibraryAssetSizeDefaults;
	placement: DrawingLibraryPlacementMeta;
	preview: DrawingLibraryPreviewMeta;
	createdAt: number;
	updatedAt: number;
}

export interface DrawingLibraryDefinition {
	id: string;
	name: string;
	kind: DrawingLibraryKind;
	active: boolean;
	items: DrawingLibraryAssetDefinition[];
	createdAt: number;
	updatedAt: number;
}

export interface DrawingLibraryState {
	version: number;
	libraries: DrawingLibraryDefinition[];
}

export interface DrawingLibraryPlacementSizeOverride {
	width?: DrawingLibraryDimensionValue | null;
	height?: DrawingLibraryDimensionValue | null;
}

export interface DrawingLibraryPlacementSession {
	libraryId: string;
	assetId: string;
	placementMode: DrawingLibraryPlacementMode;
	anchor: DrawingLibraryPlacementAnchor;
	previewSize: DrawingLibraryAssetSizeDefaults;
	startedAt: number;
}
