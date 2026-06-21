/**
 * FILE: src/lib/P3/Preview/drawing/brush-presets.ts
 * USED BY: drawing-controller.svelte.ts, toolbar-tab-draw.svelte
 * PURPOSE: Brush preset definitions — id, label, hardness, spacing, flow.
 * TRIGGER: Imported at module load.
 */

export type BrushPresetId =
	| 'round-hard'
	| 'round-soft'
	| 'pencil'
	| 'marker'
	| 'crayon'
	| 'airbrush'
	| 'watercolor'
	| 'oil'
	| 'calligraphy'
	| 'flat';

export interface BrushPreset {
	id: BrushPresetId;
	label: string;
	/** 0 = fully soft/blurred edge, 1 = hard sharp edge */
	hardness: number;
	/** Spacing multiplier: 1 = tight marks, higher = gaps between marks */
	spacing: number;
	/** Flow (paint amount per mark): 1 = full opacity, <1 = lighter layering */
	flow: number;
}

export const BRUSH_PRESETS: BrushPreset[] = [
	{ id: 'round-hard',  label: 'Round Hard',   hardness: 1.00, spacing: 1.0, flow: 1.0 },
	{ id: 'round-soft',  label: 'Round Soft',   hardness: 0.35, spacing: 1.0, flow: 0.9 },
	{ id: 'pencil',      label: 'Pencil',        hardness: 0.75, spacing: 1.2, flow: 0.8 },
	{ id: 'marker',      label: 'Marker',        hardness: 1.00, spacing: 0.5, flow: 1.0 },
	{ id: 'crayon',      label: 'Crayon',        hardness: 0.50, spacing: 1.5, flow: 0.7 },
	{ id: 'airbrush',    label: 'Airbrush',      hardness: 0.15, spacing: 1.0, flow: 0.5 },
	{ id: 'watercolor',  label: 'Watercolor',    hardness: 0.25, spacing: 1.2, flow: 0.6 },
	{ id: 'oil',         label: 'Oil Brush',     hardness: 0.80, spacing: 0.8, flow: 0.9 },
	{ id: 'calligraphy', label: 'Calligraphy',   hardness: 0.90, spacing: 0.6, flow: 1.0 },
	{ id: 'flat',        label: 'Flat / Chisel', hardness: 0.95, spacing: 0.7, flow: 1.0 },
];
