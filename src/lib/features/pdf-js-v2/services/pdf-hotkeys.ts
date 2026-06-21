/**
 * FILE: src/lib/features/pdf-js-v2/services/pdf-hotkeys.ts
 * USED BY: pdf-shortcuts.ts
 * PURPOSE: Hotkey-to-action map for the PDF annotation editor.
 *          Mirrors drawing/drawing-hotkeys.ts pattern but scoped to PDF tools only.
 *          Separated from dispatcher for future i18n / user rebinding support.
 *
 * Combo format: "modifier+modifier+key" (modifiers alphabetically sorted, key lowercase).
 * Special keys: Escape, Delete, Backspace, ArrowUp, ArrowDown, ArrowLeft, ArrowRight
 *
 * KEY DESIGN DECISIONS vs drawing:
 *   V → select         (same as drawing)
 *   R → shape/rect     (same as drawing)
 *   T → text           (drawing uses Alt+T; PDF promotes T because there is no tape-measure)
 *   L → line           (same as drawing)
 *   Shift+L → dash-line (new PDF-specific)
 *   A → arrow          (drawing uses Shift+A; PDF promotes A because there is no node-edit)
 *   H → highlight      (drawing uses H for brush hardness; PDF repurposes it)
 *   W → whiteout       (drawing uses W for area-select; PDF repurposes it)
 *   E → eraser         (same as drawing)
 *   O → ellipse        (shortcut for shape→ellipse subtype)
 *   P → polygon        (shortcut for shape→polygon subtype)
 *   Escape → cancel / deselect (same priority as drawing)
 *   Delete/Backspace → delete selected (same as drawing)
 */

// 🔍 SEARCH: "pdf action type" - all named PDF actions that can be triggered by hotkey
export type PdfAction =
	// ── History ──────────────────────────────────────
	| 'undo'
	| 'redo'
	// ── Selection ────────────────────────────────────
	| 'selectAll'
	| 'deleteSelected'
	| 'duplicate'
	| 'escape'
	// ── Nudge (normalized units) ──────────────────────
	| 'nudgeUp'
	| 'nudgeDown'
	| 'nudgeLeft'
	| 'nudgeRight'
	| 'nudgeUpLarge'
	| 'nudgeDownLarge'
	| 'nudgeLeftLarge'
	| 'nudgeRightLarge'
	// ── Z-order ──────────────────────────────────────
	| 'bringForward'
	| 'sendBackward'
	| 'bringToFront'
	| 'sendToBack'
	// ── Tools ────────────────────────────────────────
	| 'toolSelect'
	| 'toolShape'
	| 'toolShapeEllipse'   // shape tool + switch to ellipse subtype
	| 'toolShapePolygon'   // shape tool + switch to polygon subtype
	| 'toolText'
	| 'toolLine'
	| 'toolDashLine'
	| 'toolArrow'
	| 'toolHighlight'
	| 'toolWhiteout'
	| 'toolEraser'
	// ── Edit ─────────────────────────────────────────
	| 'editSelectedText'
	| 'lockSelected'
	| 'toggleSnap';

export interface PdfHotkeyEntry {
	/** Normalized combo string, e.g. "ctrl+z", "shift+l" */
	combo: string;
	action: PdfAction;
}

// 🔍 SEARCH: "pdf combo from event" - produce normalized combo string from KeyboardEvent
// CRITICAL for next agent: must stay identical to drawing's comboFromEvent so key names are consistent.
export function pdfComboFromEvent(e: KeyboardEvent): string {
	const parts: string[] = [];
	if (e.ctrlKey || e.metaKey) parts.push('ctrl');
	if (e.altKey) parts.push('alt');
	if (e.shiftKey) parts.push('shift');
	let key = e.key;
	if (key.length === 1) key = key.toLowerCase();
	if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return '';
	parts.push(key);
	return parts.join('+');
}

// 🔍 SEARCH: "pdf default hotkeys" - canonical PDF editor key bindings
// CRITICAL for next agent:
// 1) Later entries for the same combo override earlier ones (Map.set semantics via buildPdfHotkeyMap).
// 2) Keep tool-letter assignments distinct from drawing where PDF tools differ.
// 3) do-not-break rule: Ctrl+Z/Y/D/A must match drawing parity so muscle-memory is shared.
export const PDF_DEFAULT_HOTKEYS: PdfHotkeyEntry[] = [
	// ── History ──────────────────────────────────────
	{ combo: 'ctrl+z',         action: 'undo' },
	{ combo: 'ctrl+shift+z',   action: 'redo' },
	{ combo: 'ctrl+y',         action: 'redo' },

	// ── Selection ────────────────────────────────────
	{ combo: 'ctrl+a',         action: 'selectAll' },
	{ combo: 'Escape',         action: 'escape' },
	{ combo: 'Delete',         action: 'deleteSelected' },
	{ combo: 'Backspace',      action: 'deleteSelected' },
	{ combo: 'ctrl+d',         action: 'duplicate' },

	// ── Nudge ────────────────────────────────────────
	{ combo: 'ArrowUp',        action: 'nudgeUp' },
	{ combo: 'ArrowDown',      action: 'nudgeDown' },
	{ combo: 'ArrowLeft',      action: 'nudgeLeft' },
	{ combo: 'ArrowRight',     action: 'nudgeRight' },
	{ combo: 'shift+ArrowUp',  action: 'nudgeUpLarge' },
	{ combo: 'shift+ArrowDown', action: 'nudgeDownLarge' },
	{ combo: 'shift+ArrowLeft', action: 'nudgeLeftLarge' },
	{ combo: 'shift+ArrowRight', action: 'nudgeRightLarge' },

	// ── Z-order ──────────────────────────────────────
	{ combo: 'ctrl+]',         action: 'bringForward' },
	{ combo: 'ctrl+[',         action: 'sendBackward' },
	{ combo: 'ctrl+shift+]',   action: 'bringToFront' },
	{ combo: 'ctrl+shift+[',   action: 'sendToBack' },

	// ── Tools ────────────────────────────────────────
	// 🔍 SEARCH: "pdf tool hotkeys" - V/R/T/L/A/H/W/E core PDF tool letters
	// Intent: keep V=select and L/A/R/E/T matching user expectations from drawing where possible.
	// PDF-specific differences: T=text (no tape-measure), A=arrow (no node-edit), H=highlight, W=whiteout.
	{ combo: 'v',              action: 'toolSelect' },
	{ combo: 'r',              action: 'toolShape' },
	{ combo: 'shift+r',        action: 'toolShape' },         // round-rect — same R family
	{ combo: 'o',              action: 'toolShapeEllipse' },  // O = ellipse (easy mnemonic)
	{ combo: 'p',              action: 'toolShapePolygon' },  // P = polygon
	{ combo: 't',              action: 'toolText' },
	{ combo: 'l',              action: 'toolLine' },
	{ combo: 'shift+l',        action: 'toolDashLine' },
	{ combo: 'a',              action: 'toolArrow' },
	{ combo: 'h',              action: 'toolHighlight' },
	{ combo: 'w',              action: 'toolWhiteout' },
	{ combo: 'e',              action: 'toolEraser' },

	// ── Edit shortcuts ────────────────────────────────
	{ combo: 'F2',             action: 'editSelectedText' },
	{ combo: 'Enter',          action: 'editSelectedText' },
];

/** Build a fast lookup map from combo → action. */
export function buildPdfHotkeyMap(entries: PdfHotkeyEntry[]): Map<string, PdfAction> {
	const map = new Map<string, PdfAction>();
	for (const entry of entries) map.set(entry.combo, entry.action);
	return map;
}
