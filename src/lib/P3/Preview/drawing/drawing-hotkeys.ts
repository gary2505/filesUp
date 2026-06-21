/**
 * FILE: src/lib/P3/Preview/drawing/drawing-hotkeys.ts
 * PURPOSE: Hotkey-to-action map for draw-mode overlay (separated for i18n / rebinding).
 * USED BY: drawing-shortcuts.ts
 *
 * Each entry maps a keyboard combo to a named action.
 * The combo format: "ctrl+shift+key" (lowercase, sorted modifiers).
 * Special keys: arrowup, arrowdown, arrowleft, arrowright, delete, backspace, escape, [, ], +, -
 */

/** All named drawing actions that can be triggered by a hotkey. */
export type DrawAction =
	// History
	| 'undo'
	| 'redo'
	// Selection
	| 'selectAll'
	| 'clearSelection'
	| 'deleteSelected'
	// Clipboard-style
	| 'duplicate'
	// Group
	| 'group'
	| 'ungroup'
	// Nudge
	| 'nudgeUp'
	| 'nudgeDown'
	| 'nudgeLeft'
	| 'nudgeRight'
	| 'nudgeUpLarge'
	| 'nudgeDownLarge'
	| 'nudgeLeftLarge'
	| 'nudgeRightLarge'
	// Z-order
	| 'bringForward'
	| 'sendBackward'
	| 'bringToFront'
	| 'sendToBack'
	// Properties
	| 'widthDecrease'
	| 'widthIncrease'
	| 'widthPreset1'
	| 'widthPreset2'
	| 'widthPreset3'
	| 'widthPreset4'
	| 'widthPreset5'
	| 'widthPreset6'
	| 'widthPreset7'
	| 'widthPreset8'
	| 'widthPreset9'
	| 'opacityIncrease'
	| 'opacityDecrease'
	| 'swapColors'
	| 'toggleDefaultColors'
	// Tools
	| 'toolSelect'
	| 'toolBrush'
	| 'toolRetouch'
	| 'cycleBrushFamily'
	| 'cycleRetouchHealingFamily'
	| 'cycleRetouchRFamily'
	| 'cycleRetouchOFamily'
	| 'toolPen'
	| 'toolEraser'
	| 'toolLine'
	| 'toolOffset'
	| 'toolArrow'
	| 'toolRect'
	| 'toolEllipse'
	| 'toolText'
	| 'toolPicker'
	| 'toolFillBucket'
	| 'toolStraighten'
	// Other
	| 'toggleSnap'
	| 'toggleAngleLock'
	| 'toggleFillMode'
	| 'cycleStrokeMode'
	| 'cycleBrushHardness'
	| 'cycleBrushSpacing'
	| 'hardnessDecrease'
	| 'hardnessIncrease'
	| 'toolLasso'
	| 'toolRuler'
	| 'toolMeasure'
	| 'toolDimension'
	| 'togglePrecisionSnap'
	| 'toolBlur'
	| 'toolVectorAnnotations'
	| 'toolBezier'
	| 'toolNodeEdit'
	| 'toolSelectionMask'
	| 'toolAreaSelect'
	| 'toolAreaRect'
	| 'toolAreaEllipse'
	| 'toolAreaLasso'
	| 'toolAreaPolygon'
	| 'toolAreaMagicWand'
	| 'toolSmudge'
	| 'toolHeal'
	| 'toolClone'
	| 'toggleLayerDraw'
	| 'toggleRulers'
	| 'toggleGrid'
	| 'editSelectedText'
	| 'cancelDraw'
	| 'escape'
	// Layers
	| 'layerNew'
	| 'layerDelete'
	| 'layerUp'
	| 'layerDown'
	| 'layerMergeDown'
	| 'layerFlatten'
	| 'layerDuplicate'
	| 'layerToggleVisibility'
	| 'layerToggleLock';

export interface HotkeyEntry {
	/** Normalized combo string, e.g. "ctrl+z", "shift+arrowup" */
	combo: string;
	action: DrawAction;
}

/**
 * Build a normalized combo string from a KeyboardEvent.
 * Format: modifier+modifier+key (modifiers alphabetically sorted).
 */
export function comboFromEvent(e: KeyboardEvent): string {
	const parts: string[] = [];
	if (e.ctrlKey || e.metaKey) parts.push('ctrl');
	if (e.altKey) parts.push('alt');
	if (e.shiftKey) parts.push('shift');
	// Normalize key name
	let key = e.key;
	if (key.length === 1) key = key.toLowerCase();
	// Don't include modifier keys themselves
	if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return '';
	parts.push(key);
	return parts.join('+');
}

/**
 * Default hotkey map — pro-app standard bindings.
 * Grouped by category for readability.
 */
export const DEFAULT_HOTKEYS: HotkeyEntry[] = [
	// ── History ──────────────────────────────────────
	{ combo: 'ctrl+z',             action: 'undo' },
	{ combo: 'ctrl+shift+z',      action: 'redo' },
	{ combo: 'ctrl+y',             action: 'redo' },

	// ── Selection ────────────────────────────────────
	{ combo: 'ctrl+a',             action: 'selectAll' },
	{ combo: 'Escape',             action: 'escape' },
	{ combo: 'Delete',             action: 'deleteSelected' },
	{ combo: 'Backspace',          action: 'deleteSelected' },

	// ── Duplicate ────────────────────────────────────
	{ combo: 'ctrl+d',             action: 'duplicate' },

	// ── Group ────────────────────────────────────────
	{ combo: 'ctrl+g',             action: 'group' },
	{ combo: 'ctrl+shift+g',      action: 'ungroup' },

	// ── Nudge ────────────────────────────────────────
	{ combo: 'ArrowUp',            action: 'nudgeUp' },
	{ combo: 'ArrowDown',          action: 'nudgeDown' },
	{ combo: 'ArrowLeft',          action: 'nudgeLeft' },
	{ combo: 'ArrowRight',         action: 'nudgeRight' },
	{ combo: 'shift+ArrowUp',      action: 'nudgeUpLarge' },
	{ combo: 'shift+ArrowDown',    action: 'nudgeDownLarge' },
	{ combo: 'shift+ArrowLeft',    action: 'nudgeLeftLarge' },
	{ combo: 'shift+ArrowRight',   action: 'nudgeRightLarge' },

	// ── Z-order ──────────────────────────────────────
	{ combo: 'ctrl+]',             action: 'bringForward' },
	{ combo: 'ctrl+[',             action: 'sendBackward' },
	{ combo: 'ctrl+shift+]',       action: 'bringToFront' },
	{ combo: 'ctrl+shift+[',       action: 'sendToBack' },

	// ── Properties ───────────────────────────────────
	{ combo: '[',                   action: 'widthDecrease' },
	{ combo: ']',                   action: 'widthIncrease' },
	{ combo: '1',                   action: 'widthPreset1' },
	{ combo: '2',                   action: 'widthPreset2' },
	{ combo: '3',                   action: 'widthPreset3' },
	{ combo: '4',                   action: 'widthPreset4' },
	{ combo: '5',                   action: 'widthPreset5' },
	{ combo: '6',                   action: 'widthPreset6' },
	{ combo: '7',                   action: 'widthPreset7' },
	{ combo: '8',                   action: 'widthPreset8' },
	{ combo: '9',                   action: 'widthPreset9' },
	{ combo: '+',                   action: 'opacityIncrease' },
	{ combo: '=',                   action: 'opacityIncrease' },  // unshifted + key
	{ combo: '-',                   action: 'opacityDecrease' },
	{ combo: 'x',                   action: 'swapColors' },
	{ combo: 'alt+d',               action: 'toggleDefaultColors' },

	// ── Tools ────────────────────────────────────────
	// 🔍 SEARCH: "select variant hotkeys" - keep Object/Path/Direct select accelerators conflict-free
	// Intent: Path Select uses Shift+V; Direct Select uses A; Arrow moves to Shift+A to avoid key collision.
	{ combo: 'v',                   action: 'toolSelect' },
	{ combo: 'shift+v',             action: 'toolSelect' },
	{ combo: 'b',                   action: 'toolBrush' },
	{ combo: 'shift+b',             action: 'cycleBrushFamily' },
	{ combo: 'j',                   action: 'toolRetouch' },
	{ combo: 'shift+j',             action: 'cycleRetouchHealingFamily' },
	{ combo: 's',                   action: 'toolClone' },
	{ combo: 'r',                   action: 'toolBlur' },
	{ combo: 'shift+r',             action: 'cycleRetouchRFamily' },
	{ combo: 'o',                   action: 'cycleRetouchOFamily' },
	{ combo: 'shift+o',             action: 'cycleRetouchOFamily' },
	{ combo: 'p',                   action: 'toolPen' },
	{ combo: 'e',                   action: 'toolEraser' },
	{ combo: 'l',                   action: 'toolLine' },
	{ combo: 'f',                   action: 'toolOffset' },
	{ combo: 'a',                   action: 'toolNodeEdit' },
	{ combo: 'shift+a',             action: 'toolArrow' },
	{ combo: 'r',                   action: 'toolRect' },
	{ combo: 'shift+e',             action: 'toolEllipse' },
	// 🔍 SEARCH: "tape measure shortcut migration" | "text alt+t" - T now activates the grouped Tape Measure family and Text moves to Alt+T.
	// CRITICAL for next agent:
	// 1) Keep bare T reserved for Tape Measure family activation.
	// 2) Text still needs a direct keyboard path on Alt+T.
	// 3) do-not-break rule: Shift+T remains Vector Annotations.
	// 🔍 SEARCH: "dimension direct hotkey" | "default colors remap" - D now opens the Dimension subtool; default colors moved off the bare key.
	// CRITICAL for next agent:
	// 1) Bare D must enter the Dimension subtool directly, not toggle colors.
	// 2) Default colors still need a keyboard path on Alt+D.
	// 3) do-not-break rule: bare T remains the grouped Tape Measure family activation.
	{ combo: 't',                   action: 'toolMeasure' },
	{ combo: 'd',                   action: 'toolDimension' },
	{ combo: 'alt+t',               action: 'toolText' },
	{ combo: 'i',                   action: 'toolPicker' },
	{ combo: 'shift+f',             action: 'toolFillBucket' },
	{ combo: 'alt+f',               action: 'toggleFillMode' },
	{ combo: 'shift+s',             action: 'toolStraighten' },
	// Snap / toggles
	{ combo: 'alt+s',               action: 'toggleSnap' },
	{ combo: 'q',                   action: 'toolLasso' },
	{ combo: 'shift+q',             action: 'cycleStrokeMode' },
	{ combo: 'h',                   action: 'cycleBrushHardness' },
	{ combo: 'shift+h',             action: 'cycleBrushSpacing' },
	{ combo: 'shift+{',             action: 'hardnessDecrease' },   // Shift+[ on US keyboard
	{ combo: 'shift+}',             action: 'hardnessIncrease' },   // Shift+] on US keyboard
	{ combo: 'alt+a',               action: 'toggleAngleLock' },
	{ combo: 'u',                   action: 'toolRuler' },
	{ combo: 'shift+u',             action: 'toolMeasure' },
	{ combo: 'alt+s',               action: 'togglePrecisionSnap' },
	{ combo: 'alt+b',               action: 'toolBlur' },
	{ combo: 'shift+t',             action: 'toolVectorAnnotations' },
	{ combo: 'F2',                  action: 'editSelectedText' },
	{ combo: 'Enter',               action: 'editSelectedText' },
	{ combo: 'c',                   action: 'toolBezier' },
	{ combo: 'n',                   action: 'toolNodeEdit' },
	// 🔍 SEARCH: "area select hotkeys" - requested area-selection shortcuts override older collisions by being declared later
	// Intent: match product keymap spec for Area Select modes.
	{ combo: 'w',                   action: 'toolAreaSelect' },
	{ combo: 'm',                   action: 'toolAreaRect' },
	{ combo: 'shift+m',             action: 'toolAreaEllipse' },
	{ combo: 'shift+l',             action: 'toolAreaLasso' },
	{ combo: 'shift+p',             action: 'toolAreaPolygon' },
	{ combo: 'y',                   action: 'toolAreaMagicWand' },
	{ combo: 'shift+w',             action: 'toolSmudge' },
	{ combo: 'alt+j',               action: 'toolHeal' },
	{ combo: 'alt+k',               action: 'toolClone' },
	{ combo: 'shift+k',             action: 'toggleLayerDraw' },
	// Rulers / Grid
	{ combo: 'ctrl+r',              action: 'toggleRulers' },
	{ combo: "ctrl+'",              action: 'toggleGrid' },
	{ combo: 'ctrl+shift+r',        action: 'toggleRulers' },
	{ combo: 'g',                   action: 'toggleGrid' },

	// ── Layers ───────────────────────────────────────
	{ combo: 'ctrl+shift+n',        action: 'layerNew' },
	{ combo: 'ctrl+shift+Backspace', action: 'layerDelete' },
	{ combo: 'alt+]',               action: 'layerUp' },
	{ combo: 'alt+[',               action: 'layerDown' },
	{ combo: 'ctrl+e',              action: 'layerMergeDown' },
	{ combo: 'ctrl+shift+e',        action: 'layerFlatten' },
	{ combo: 'ctrl+shift+d',        action: 'layerDuplicate' },
	{ combo: 'alt+.',               action: 'layerToggleVisibility' },
	{ combo: 'alt+/',               action: 'layerToggleLock' },
];

/** Build a fast lookup map from combo → action. */
export function buildHotkeyMap(entries: HotkeyEntry[]): Map<string, DrawAction> {
	const map = new Map<string, DrawAction>();
	for (const e of entries) map.set(e.combo, e.action);
	return map;
}
