/**
 * FILE: src/lib/features/pdf-js-v2/presets/pdf-shape-registry.ts
 * PURPOSE: Master catalog of all objects a user can create. Never shown directly in carousel.
 *          Used only as the source for the "Add" dropdown, filtered by tool.
 * CRITICAL:
 *   1) Registry entries are immutable constants — never mutated at runtime.
 *   2) Always filter by `tool` field before showing to user.
 *   3) `key` must match the sourceObjectKey used in presets and SVG renderer.
 */

// 🔍 SEARCH: "pdf-shape-registry" - master object catalog

import type { PdfRegistryObject } from './pdf-preset-types';

export const SHAPE_REGISTRY: readonly PdfRegistryObject[] = [
	// Shape tool objects
	{ id: 1,  key: 'basic.rectangle',         tool: 'shape', label: 'Rectangle',         category: 'basic',      objectType: 'shape' },
	{ id: 2,  key: 'basic.rounded-rectangle',  tool: 'shape', label: 'Rounded Rectangle', category: 'basic',      objectType: 'shape' },
	{ id: 3,  key: 'basic.ellipse',            tool: 'shape', label: 'Ellipse',            category: 'basic',      objectType: 'shape' },
	{ id: 4,  key: 'basic.polygon',            tool: 'shape', label: 'Polygon',            category: 'basic',      objectType: 'shape' },
	{ id: 5,  key: 'basic.callout',            tool: 'shape', label: 'Callout',            category: 'basic',      objectType: 'smart-shape' },
	// Line tool objects
	{ id: 6,  key: 'basic.line',               tool: 'line',  label: 'Line',               category: 'basic',      objectType: 'shape' },
	{ id: 7,  key: 'basic.dashed-line',        tool: 'line',  label: 'Dashed Line',        category: 'basic',      objectType: 'shape' },
	// Arrow tool objects
	{ id: 8,  key: 'connector.arrow',          tool: 'arrow', label: 'Arrow',              category: 'connector',  objectType: 'shape' },
	{ id: 9,  key: 'connector.double-arrow',   tool: 'arrow', label: 'Double Arrow',       category: 'connector',  objectType: 'shape' },
	{ id: 10, key: 'connector.curved-arrow',   tool: 'arrow', label: 'Curved Arrow',       category: 'connector',  objectType: 'shape' },
	// Text tool objects
	{ id: 11, key: 'annotation.text-box',      tool: 'text',  label: 'Text',           category: 'annotation', objectType: 'shape' },
	{ id: 12, key: 'annotation.sticky-note',   tool: 'text',  label: 'Sticky Note',        category: 'annotation', objectType: 'smart-shape' },
] as const;

/**
 * Returns registry objects for a specific tool.
 * Used to populate the "Add" dropdown in the context menu.
 */
// 🔍 SEARCH: "getRegistryByTool" - filter registry for Add dropdown
export function getRegistryByTool(tool: string): PdfRegistryObject[] {
	return SHAPE_REGISTRY.filter(obj => obj.tool === tool);
}

/**
 * Looks up a registry entry by its key. Returns undefined if not found.
 */
export function getRegistryByKey(key: string): PdfRegistryObject | undefined {
	return SHAPE_REGISTRY.find(obj => obj.key === key);
}
