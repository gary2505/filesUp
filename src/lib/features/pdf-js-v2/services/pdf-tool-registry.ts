/**
 * FILE: src/lib/features/pdf-js-v2/services/pdf-tool-registry.ts
 * USED BY: pdf-shortcuts.ts, pdf-v2-tools-panel.svelte
 * PURPOSE: Metadata-driven tool registry for the PDF annotation editor.
 *          Mirrors drawing/tools/tool-registry.ts pattern but scoped to PDF-only tools.
 * TRIGGER: Imported at module load by PDF toolbar and shortcut dispatcher.
 * EVENT FLOW: Registry → toolbar renders tool buttons → user clicks → controller.activeTool.
 * FUNCTIONS: getPdfToolById, ALL_PDF_TOOLS
 * CRITICAL:
 * - shortcut field is the canonical key shown in tooltips.
 * - controllerTool maps to PdfActiveTool values on PdfAnnotationController.
 * - No drawing-specific tools (brush, retouch, pen, etc.) exist here.
 * - Adapted from drawing/tools/tool-registry.ts — keep structure in sync.
 */

import type { PdfActiveTool } from './pdf-annotation-controller.svelte';

// 🔍 SEARCH: "pdf tool registry types" - property flags for PDF tools
export type PdfToolPropertyKey = 'color' | 'opacity' | 'strokeWidth' | 'lineStyle' | 'shadow';

export interface PdfToolFlags {
	/** Tool is fully wired and usable */
	implemented?: boolean;
}

export interface PdfToolEntry {
	id: string;
	label: string;
	tooltip: string;
	/** Shortcut label shown in tooltip, e.g. "V", "Shift+R" */
	shortcut?: string;
	/** Maps to PdfAnnotationController.activeTool */
	controllerTool?: PdfActiveTool;
	/** Which property controls appear when this tool is active */
	properties: PdfToolPropertyKey[];
	flags: PdfToolFlags;
}

// 🔍 SEARCH: "pdf tool registry main list" - all PDF annotation tools with shortcut labels
// CRITICAL for next agent:
// 1) shortcut values here are display-only labels; actual key bindings live in pdf-hotkeys.ts.
// 2) controllerTool must match PdfActiveTool union exactly.
// 3) do-not-break rule: never map PDF tools to drawing-only keys (B, J, P, etc.).
export const ALL_PDF_TOOLS: PdfToolEntry[] = [
	{
		id: 'select',
		label: 'Select',
		tooltip: 'Select / move annotations (V)',
		shortcut: 'V',
		controllerTool: 'select',
		properties: [],
		flags: { implemented: true },
	},
	{
		id: 'shape',
		label: 'Shape',
		tooltip: 'Draw shape — rectangle, ellipse, polygon (R / double-click for type)',
		shortcut: 'R',
		controllerTool: 'shape',
		properties: ['color', 'opacity', 'strokeWidth', 'lineStyle', 'shadow'],
		flags: { implemented: true },
	},
	{
		id: 'text',
		label: 'Text',
		tooltip: 'Add text annotation (T)',
		shortcut: 'T',
		controllerTool: 'text',
		properties: ['color', 'opacity'],
		flags: { implemented: true },
	},
	{
		id: 'line',
		label: 'Line',
		tooltip: 'Draw straight line (L)',
		shortcut: 'L',
		controllerTool: 'line',
		properties: ['color', 'opacity', 'strokeWidth', 'lineStyle'],
		flags: { implemented: true },
	},
	{
		id: 'dash-line',
		label: 'Dash Line',
		tooltip: 'Draw dashed line (Shift+L)',
		shortcut: 'Shift+L',
		controllerTool: 'dash-line',
		properties: ['color', 'opacity', 'strokeWidth', 'lineStyle'],
		flags: { implemented: true },
	},
	{
		id: 'arrow',
		label: 'Arrow',
		tooltip: 'Draw arrow (A)',
		shortcut: 'A',
		controllerTool: 'arrow',
		properties: ['color', 'opacity', 'strokeWidth'],
		flags: { implemented: true },
	},
	{
		id: 'highlight',
		label: 'Highlight',
		tooltip: 'Highlight area (H)',
		shortcut: 'H',
		controllerTool: 'highlight',
		properties: ['color', 'opacity'],
		flags: { implemented: true },
	},
	{
		id: 'whiteout',
		label: 'Whiteout',
		tooltip: 'Mask area with white rectangle (W)',
		shortcut: 'W',
		controllerTool: 'whiteout',
		properties: ['opacity'],
		flags: { implemented: true },
	},
	{
		id: 'eraser',
		label: 'Eraser',
		tooltip: 'Erase annotation (E)',
		shortcut: 'E',
		controllerTool: 'eraser',
		properties: [],
		flags: { implemented: true },
	},
];

// 🔍 SEARCH: "pdf tool registry lookup" - fast id lookup for shortcut dispatcher
export function getPdfToolById(id: string): PdfToolEntry | undefined {
	return ALL_PDF_TOOLS.find((t) => t.id === id);
}
