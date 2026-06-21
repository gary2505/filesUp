/**
 * FILE: src/lib/features/pdf-js-v2/presets/pdf-preset-defaults.ts
 * PURPOSE: Built-in default presets, components, tool preset lists, and settings seed.
 * CRITICAL:
 *   1) All IDs are deterministic — never use crypto.randomUUID() here.
 *   2) builtIn: true, locked: false for all defaults (user can still edit appearance).
 *   3) buildDefaultSettings() is the single source of seed data.
 */

// 🔍 SEARCH: "pdf-preset-defaults" - seed data for first-run and corrupt-file recovery

import type {
	PdfPreset, PdfComponent, PdfToolPresetList, PdfSettingsFile, PdfPresetAppearance, PdfPresetShadow,
} from './pdf-preset-types';
import { SHAPE_REGISTRY } from './pdf-shape-registry';

// ── Shadow default ────────────────────────────────────────────────────────────

function noShadow(): PdfPresetShadow {
	return { enabled: false, color: '#00000055', offsetX: 2, offsetY: 2, blur: 4 };
}

// ── Appearance builders ───────────────────────────────────────────────────────

function shapeAppearance(fill: string, stroke: string, width = 2, radius = 0): PdfPresetAppearance {
	return { fillColor: fill, strokeColor: stroke, strokeWidth: width, strokeStyle: 'solid', opacity: 1, cornerRadius: radius, shadow: noShadow() };
}

function lineAppearance(stroke: string, width = 2, style: PdfPresetAppearance['strokeStyle'] = 'solid'): PdfPresetAppearance {
	return { fillColor: 'none', strokeColor: stroke, strokeWidth: width, strokeStyle: style, opacity: 1, cornerRadius: 0, shadow: noShadow() };
}

// ── Default presets ───────────────────────────────────────────────────────────

export const DEFAULT_PRESETS: PdfPreset[] = [
	// 🕐 CHANGED: 2026-06-11 — uniform transparent fill + blue border for all shape presets
	// ── Shape tool ─────────────────────────────────────────────────────────────
	{
		id: 'shape-preset-rectangle', kind: 'preset', tool: 'shape', name: 'Rectangle',
		sourceObjectKey: 'basic.rectangle', isFavorite: true, sortOrder: 10,
		appearance: shapeAppearance('#00000000', '#2563EB'),
		geometry: { defaultWidth: 120, defaultHeight: 80, minWidth: 20, minHeight: 20, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'shape-preset-rounded-rectangle', kind: 'preset', tool: 'shape', name: 'Rounded Rect',
		sourceObjectKey: 'basic.rounded-rectangle', isFavorite: false, sortOrder: 20,
		appearance: shapeAppearance('#00000000', '#2563EB', 2, 10),
		geometry: { defaultWidth: 120, defaultHeight: 80, minWidth: 20, minHeight: 20, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'shape-preset-ellipse', kind: 'preset', tool: 'shape', name: 'Ellipse',
		sourceObjectKey: 'basic.ellipse', isFavorite: false, sortOrder: 30,
		appearance: shapeAppearance('#00000000', '#2563EB'),
		geometry: { defaultWidth: 100, defaultHeight: 70, minWidth: 20, minHeight: 20, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'shape-preset-polygon', kind: 'preset', tool: 'shape', name: 'Polygon',
		sourceObjectKey: 'basic.polygon', isFavorite: false, sortOrder: 40,
		appearance: shapeAppearance('#00000000', '#2563EB'),
		geometry: { defaultWidth: 80, defaultHeight: 80, minWidth: 20, minHeight: 20, aspectRatioLocked: true },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'shape-preset-callout', kind: 'preset', tool: 'shape', name: 'Callout',
		sourceObjectKey: 'basic.callout', isFavorite: false, sortOrder: 50,
		appearance: shapeAppearance('#00000000', '#2563EB'),
		geometry: { defaultWidth: 130, defaultHeight: 80, minWidth: 40, minHeight: 40, aspectRatioLocked: false },
		text: { enabled: true, defaultValue: '', fontFamily: 'Arial', fontSize: 12, fontColor: '#111827', align: 'center', verticalAlign: 'middle', padding: 8, autoFit: true },
		meta: { builtIn: true, locked: false },
	},
	// ── Line tool ──────────────────────────────────────────────────────────────
	{
		id: 'line-preset-solid', kind: 'preset', tool: 'line', name: 'Solid Line',
		sourceObjectKey: 'basic.line', isFavorite: false, sortOrder: 10,
		appearance: lineAppearance('#374151', 2, 'solid'),
		geometry: { defaultWidth: 120, defaultHeight: 4, minWidth: 10, minHeight: 1, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'line-preset-dashed', kind: 'preset', tool: 'line', name: 'Dashed Line',
		sourceObjectKey: 'basic.dashed-line', isFavorite: false, sortOrder: 20,
		appearance: lineAppearance('#374151', 2, 'dashed'),
		geometry: { defaultWidth: 120, defaultHeight: 4, minWidth: 10, minHeight: 1, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	// ── Arrow tool ─────────────────────────────────────────────────────────────
	{
		id: 'arrow-preset-red', kind: 'preset', tool: 'arrow', name: 'Red Arrow',
		sourceObjectKey: 'connector.arrow', isFavorite: true, sortOrder: 10,
		appearance: lineAppearance('#EF4444', 4, 'solid'),
		geometry: { defaultWidth: 120, defaultHeight: 4, minWidth: 20, minHeight: 1, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'arrow-preset-blue-double', kind: 'preset', tool: 'arrow', name: 'Double Arrow',
		sourceObjectKey: 'connector.double-arrow', isFavorite: false, sortOrder: 20,
		appearance: lineAppearance('#2563EB', 4, 'solid'),
		geometry: { defaultWidth: 120, defaultHeight: 4, minWidth: 20, minHeight: 1, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'arrow-preset-green-dot', kind: 'preset', tool: 'arrow', name: 'Dot-Tail Arrow',
		sourceObjectKey: 'connector.curved-arrow', isFavorite: false, sortOrder: 30,
		appearance: lineAppearance('#16A34A', 4, 'solid'),
		geometry: { defaultWidth: 120, defaultHeight: 4, minWidth: 20, minHeight: 1, aspectRatioLocked: false },
		text: { enabled: false },
		meta: { builtIn: true, locked: false },
	},
	// ── Text tool ──────────────────────────────────────────────────────────────
	{
		id: 'text-preset-default', kind: 'preset', tool: 'text', name: 'Normal',
		sourceObjectKey: 'annotation.text-box', isFavorite: false, sortOrder: 10,
		appearance: shapeAppearance('transparent', 'transparent', 0),
		geometry: { defaultWidth: 150, defaultHeight: 40, minWidth: 40, minHeight: 20, aspectRatioLocked: false },
		text: { enabled: true, defaultValue: '', fontFamily: 'Arial', fontSize: 14, fontColor: '#000000', fontWeight: 400, fontStyle: 'normal', align: 'left', verticalAlign: 'top', padding: 4, autoFit: true },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'text-preset-bold', kind: 'preset', tool: 'text', name: 'Bold',
		sourceObjectKey: 'annotation.text-box', isFavorite: false, sortOrder: 11,
		appearance: shapeAppearance('transparent', 'transparent', 0),
		geometry: { defaultWidth: 150, defaultHeight: 40, minWidth: 40, minHeight: 20, aspectRatioLocked: false },
		text: { enabled: true, defaultValue: '', fontFamily: 'Arial', fontSize: 14, fontColor: '#000000', fontWeight: 700, fontStyle: 'normal', align: 'left', verticalAlign: 'top', padding: 4, autoFit: true },
		meta: { builtIn: true, locked: false },
	},
	{
		id: 'text-preset-italic', kind: 'preset', tool: 'text', name: 'Italic',
		sourceObjectKey: 'annotation.text-box', isFavorite: false, sortOrder: 12,
		appearance: shapeAppearance('transparent', 'transparent', 0),
		geometry: { defaultWidth: 150, defaultHeight: 40, minWidth: 40, minHeight: 20, aspectRatioLocked: false },
		text: { enabled: true, defaultValue: '', fontFamily: 'Arial', fontSize: 14, fontColor: '#000000', fontWeight: 400, fontStyle: 'italic', align: 'left', verticalAlign: 'top', padding: 4, autoFit: true },
		meta: { builtIn: true, locked: false },
	},
];

// ── Default components ────────────────────────────────────────────────────────

export const DEFAULT_COMPONENTS: PdfComponent[] = [
	// Rectangle + Text label
	{
		id: 'component-rect-label', kind: 'component', tool: 'shape', name: 'Box Label',
		isFavorite: false, sortOrder: 100,
		children: [
			{
				childId: 'c-box', sourceObjectKey: 'basic.rounded-rectangle',
				relativeX: 0, relativeY: 0, width: 120, height: 40,
				appearance: shapeAppearance('#FFFFFF', '#374151', 1, 6),
				text: { enabled: true, defaultValue: 'Label', fontFamily: 'Arial', fontSize: 11, fontColor: '#111827', align: 'center', verticalAlign: 'middle', padding: 4, autoFit: true },
			},
		],
		boundingBox: { width: 120, height: 40 },
		meta: { builtIn: true, locked: false },
	},
	// Rectangle + Arrow + Text  (classic "Arrow Label" component)
	{
		id: 'component-arrow-label', kind: 'component', tool: 'shape', name: 'Arrow Label',
		isFavorite: false, sortOrder: 110,
		children: [
			{
				childId: 'c-box', sourceObjectKey: 'basic.rounded-rectangle',
				relativeX: 0, relativeY: 0, width: 120, height: 40,
				appearance: shapeAppearance('#FFFFFF', '#374151', 1, 6),
				text: { enabled: true, defaultValue: 'Label', fontFamily: 'Arial', fontSize: 11, fontColor: '#111827', align: 'center', verticalAlign: 'middle', padding: 4, autoFit: true },
			},
			{
				childId: 'c-arrow', sourceObjectKey: 'connector.arrow',
				relativeX: 128, relativeY: 18, width: 44, height: 4,
				appearance: lineAppearance('#374151', 2),
			},
		],
		boundingBox: { width: 172, height: 40 },
		meta: { builtIn: true, locked: false },
	},
	// Decision box (diamond)
	{
		id: 'component-decision-box', kind: 'component', tool: 'shape', name: 'Decision',
		isFavorite: false, sortOrder: 120,
		children: [
			{
				childId: 'c-diamond', sourceObjectKey: 'basic.polygon',
				relativeX: 0, relativeY: 0, width: 100, height: 60,
				appearance: shapeAppearance('#FEF3C7', '#D97706'),
				text: { enabled: true, defaultValue: 'Decision?', fontFamily: 'Arial', fontSize: 10, fontColor: '#111827', align: 'center', verticalAlign: 'middle', padding: 4, autoFit: true },
			},
			{
				childId: 'c-yes', sourceObjectKey: 'annotation.text-box',
				relativeX: 108, relativeY: 22, width: 30, height: 16,
				appearance: shapeAppearance('transparent', 'transparent', 0),
				text: { enabled: true, defaultValue: 'Yes', fontFamily: 'Arial', fontSize: 9, fontColor: '#16A34A', align: 'left', verticalAlign: 'middle', padding: 0, autoFit: false },
			},
			{
				childId: 'c-no', sourceObjectKey: 'annotation.text-box',
				relativeX: 35, relativeY: 68, width: 30, height: 16,
				appearance: shapeAppearance('transparent', 'transparent', 0),
				text: { enabled: true, defaultValue: 'No', fontFamily: 'Arial', fontSize: 9, fontColor: '#DC2626', align: 'center', verticalAlign: 'middle', padding: 0, autoFit: false },
			},
		],
		boundingBox: { width: 140, height: 86 },
		meta: { builtIn: true, locked: false },
	},
];

// ── Default tool preset lists ─────────────────────────────────────────────────

export const DEFAULT_TOOL_PRESET_LISTS: Record<string, PdfToolPresetList> = {
	shape: {
		activePresetId: 'shape-preset-rectangle',
		presetIds: [
			'shape-preset-rectangle',
			'shape-preset-rounded-rectangle',
			'shape-preset-ellipse',
			'shape-preset-polygon',
			'shape-preset-callout',
		],
	},
	line: {
		activePresetId: 'line-preset-solid',
		presetIds: ['line-preset-solid', 'line-preset-dashed'],
	},
	arrow: {
		activePresetId: 'arrow-preset-red',
		presetIds: ['arrow-preset-red', 'arrow-preset-blue-double', 'arrow-preset-green-dot'],
	},
	text: {
		activePresetId: 'text-preset-default',
		presetIds: ['text-preset-default', 'text-preset-bold', 'text-preset-italic'],
	},
};

// ── Settings seed ─────────────────────────────────────────────────────────────

// 🔍 SEARCH: "buildDefaultSettings" - called when settings file is missing or corrupt
export function buildDefaultSettings(): PdfSettingsFile {
	return {
		version: '1.0',
		shapeRegistry: {
			version: '1.0',
			objects: [...SHAPE_REGISTRY],
		},
		toolPresetLists: structuredClone(DEFAULT_TOOL_PRESET_LISTS),
		presets: structuredClone(DEFAULT_PRESETS),
		components: structuredClone(DEFAULT_COMPONENTS),
	};
}
