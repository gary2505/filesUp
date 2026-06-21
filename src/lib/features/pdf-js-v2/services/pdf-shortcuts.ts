/**
 * FILE: src/lib/features/pdf-js-v2/services/pdf-shortcuts.ts
 * USED BY: pdf-v2-workspace.svelte  (wire: handlePdfShortcut(e, controller, selectTool))
 * PURPOSE: Keyboard shortcut dispatcher for the PDF annotation editor.
 *          Translates KeyboardEvent → PdfAction → controller / selectTool call.
 *          Mirrors drawing/drawing-shortcuts.ts pattern exactly.
 *
 * EVENT FLOW:
 *   svelte:window onkeydown (in pdf-v2-workspace)
 *     → handlePdfShortcut(e, controller, selectTool)
 *       → pdfComboFromEvent → hotkeyMap lookup → executePdfAction
 *         → controller method or selectTool callback
 *
 * CRITICAL:
 *   1) Text editing (controller.isTextEditing) blocks all shortcuts except Escape.
 *   2) Input/textarea focus blocks tool letters but allows Delete/Undo/Redo/Arrows with selection.
 *   3) Escape priority: palette open → style popup open → draw cancel → deselect.
 *   4) Nudge uses normalized 0-1 coords: 1px / pageWidthPx per step (Shift = 10×).
 *   5) Arrow keys are consumed here; do NOT let them bubble to the pdf-v2-viewer scroll handler
 *      when annotations are selected.
 *   6) This file has ZERO Svelte dependencies — plain TypeScript only.
 *
 * HOW TO WIRE (pdf-v2-workspace.svelte):
 *   import { handlePdfShortcut } from '../services/pdf-shortcuts';
 *   <svelte:window onkeydown={(e) => handlePdfShortcut(e, controller, (tool) => selectTool(tool))} />
 */

import { llog } from '$lib/system/logging/llog';
import type {
	PdfAnnotationController,
	PdfActiveTool,
	PdfShapeSubtool,
} from './pdf-annotation-controller.svelte';
import {
	type PdfAction,
	pdfComboFromEvent,
	PDF_DEFAULT_HOTKEYS,
	buildPdfHotkeyMap,
} from './pdf-hotkeys';

// 🔍 SEARCH: "pdf shortcut map singleton" - built once at module load, never rebuilt
const hotkeyMap = buildPdfHotkeyMap(PDF_DEFAULT_HOTKEYS);

// 🔍 SEARCH: "pdf nudge step" - 1 normalized unit per page-px; Shift multiplies by 10
const NUDGE_NORM_STEP   = 0.001;   // ~1 px on a 1000 px-wide page
const NUDGE_NORM_LARGE  = 0.010;   // ~10 px

const PDF_SHORTCUT_TRACE = 'PDFK';
function logPdfShortcut(event: string, note: string): void {
	llog('PDF', event, 'shortcut', `T:${PDF_SHORTCUT_TRACE} ${note}`);
}

// ── Guards ────────────────────────────────────────────────────────────────

// 🔍 SEARCH: "pdf shortcut editable guard" - same pattern as drawing-shortcuts.ts isEditableTarget
function isEditableTarget(target: EventTarget | null): boolean {
	if (typeof HTMLElement === 'undefined') return false;
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	const tag = target.tagName.toLowerCase();
	return tag === 'input' || tag === 'textarea' || tag === 'select';
}

function isNudgeAction(action: PdfAction): boolean {
	return action.startsWith('nudge');
}

function isToolAction(action: PdfAction): boolean {
	return action.startsWith('tool');
}

// ── Escape handler ────────────────────────────────────────────────────────

// 🔍 SEARCH: "pdf escape priority chain" - mirrors drawing handleEscapeAction priority order
// CRITICAL for next agent:
// 1) Close any open palette/style popup first (caller passes optional onClosePopup).
// 2) Cancel in-progress draw second.
// 3) Clear selection third.
// 4) do-not-break rule: never bubble Escape to the P3-preview close handler from here.
function handlePdfEscape(
	ctl: PdfAnnotationController,
	onClosePopup?: () => boolean,
): boolean {
	// 1) Caller-supplied popup close (palette, style popup, etc.)
	if (onClosePopup?.()) return true;
	// 2) Text editing in progress
	if (ctl.isTextEditing) {
		ctl.cancelTextInput();
		return true;
	}
	// 3) Active draw in progress
	if (ctl.isDrawing) {
		ctl.cancelDraw();
		return true;
	}
	// 4) Selection clear
	if (ctl.selectedIds.length > 0) {
		ctl.clearSelection();
		return true;
	}
	return true; // always consume Escape so it never closes the PDF doc
}

// ── Action executor ───────────────────────────────────────────────────────

// 🔍 SEARCH: "pdf execute action" - maps PdfAction → controller call, mirrors drawing executeAction
function executePdfAction(
	action: PdfAction,
	ctl: PdfAnnotationController,
	selectTool: (tool: PdfActiveTool) => void,
	nudgeStep: number,
	onClosePopup?: () => boolean,
): boolean {
	switch (action) {
		// ── History ──────────────────────────────────────
		case 'undo':
			ctl.undo();
			return true;
		case 'redo':
			ctl.redo();
			return true;

		// ── Selection ────────────────────────────────────
		case 'selectAll':
			// PDF has no selectAll yet; no-op but consume.
			return true;
		case 'deleteSelected':
			ctl.deleteSelected();
			return true;
		case 'duplicate':
			ctl.duplicateSelected();
			return true;
		case 'escape':
			return handlePdfEscape(ctl, onClosePopup);

		// ── Nudge ────────────────────────────────────────
		case 'nudgeUp':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, 0, -nudgeStep);
			ctl.commitMove();
			return true;
		case 'nudgeDown':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, 0, nudgeStep);
			ctl.commitMove();
			return true;
		case 'nudgeLeft':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, -nudgeStep, 0);
			ctl.commitMove();
			return true;
		case 'nudgeRight':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, nudgeStep, 0);
			ctl.commitMove();
			return true;
		case 'nudgeUpLarge':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, 0, -nudgeStep * 10);
			ctl.commitMove();
			return true;
		case 'nudgeDownLarge':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, 0, nudgeStep * 10);
			ctl.commitMove();
			return true;
		case 'nudgeLeftLarge':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, -nudgeStep * 10, 0);
			ctl.commitMove();
			return true;
		case 'nudgeRightLarge':
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, nudgeStep * 10, 0);
			ctl.commitMove();
			return true;

		// ── Z-order ──────────────────────────────────────
		case 'bringForward':
			for (const id of ctl.selectedIds) ctl.bringForward(id);
			return true;
		case 'sendBackward':
			for (const id of ctl.selectedIds) ctl.sendBackward(id);
			return true;
		case 'bringToFront':
			for (const id of ctl.selectedIds) ctl.bringToFront(id);
			return true;
		case 'sendToBack':
			for (const id of ctl.selectedIds) ctl.sendToBack(id);
			return true;

		// ── Tools ────────────────────────────────────────
		// 🔍 SEARCH: "pdf tool hotkey dispatch" - each tool action calls selectTool so panel state stays in sync
		case 'toolSelect':
			selectTool('select');
			return true;
		case 'toolShape':
			selectTool('shape');
			return true;
		case 'toolShapeEllipse':
			ctl.setShapeSubtool('ellipse' as PdfShapeSubtool);
			selectTool('shape');
			return true;
		case 'toolShapePolygon':
			ctl.setShapeSubtool('polygon' as PdfShapeSubtool);
			selectTool('shape');
			return true;
		case 'toolText':
			selectTool('text');
			return true;
		case 'toolLine':
			selectTool('line');
			return true;
		case 'toolDashLine':
			selectTool('dash-line');
			return true;
		case 'toolArrow':
			selectTool('arrow');
			return true;
		case 'toolHighlight':
			selectTool('highlight');
			return true;
		case 'toolWhiteout':
			selectTool('whiteout');
			return true;
		case 'toolEraser':
			selectTool('eraser');
			return true;

		// ── Edit ─────────────────────────────────────────
		case 'editSelectedText':
			return ctl.beginTextEditSelected();
		case 'lockSelected':
			for (const id of ctl.selectedIds) ctl.toggleLock(id);
			return true;
		case 'toggleSnap':
			ctl.snapEnabled = !ctl.snapEnabled;
			return true;

		default:
			return false;
	}
}

// ── Public entry point ────────────────────────────────────────────────────

/**
 * Main shortcut handler — call from svelte:window onkeydown in pdf-v2-workspace.svelte.
 *
 * @param e            The keyboard event.
 * @param ctl          PdfAnnotationController instance.
 * @param selectTool   Callback that sets the active tool on the tools panel (selectTool(id)).
 * @param onClosePopup Optional: called first on Escape; return true if a popup was closed.
 * @returns            true if the event was handled and should be consumed.
 *
 * 🔍 SEARCH: "pdf handle shortcut entry" - main dispatch function, wire to svelte:window onkeydown
 */
export function handlePdfShortcut(
	e: KeyboardEvent,
	ctl: PdfAnnotationController,
	selectTool: (tool: PdfActiveTool) => void,
	onClosePopup?: () => boolean,
): boolean {
	// 🔍 SEARCH: "pdf shortcut entry trace" - T:PDFK1 traces every keydown entering this function
	llog('PDF', 'KEYDOWN', 'shortcut', `T:PDFK1 key=${e.key} target=${(e.target as HTMLElement)?.tagName ?? '?'} textEdit=${ctl.isTextEditing} activeTool=${ctl.activeTool}`);

	// ── Escape: always handled, highest priority ──────
	if (e.key === 'Escape') {
		e.preventDefault();
		e.stopPropagation();
		e.stopImmediatePropagation();
		handlePdfEscape(ctl, onClosePopup);
		return true;
	}

	// ── Block shortcuts while inline text editor is open ─
	// 🔍 SEARCH: "pdf text edit blocks shortcuts" - same rule as drawing: text editing blocks all keys except Escape
	if (ctl.isTextEditing) {
		llog('PDF', 'KEYDOWN_BLOCKED', 'shortcut', `T:PDFK1 reason=textEditing key=${e.key}`);
		return false;
	}

	const targetIsEditable = isEditableTarget(e.target);

	// ── Arrow-key nudge (normalized coords) ──────────
	const isArrowKey =
		e.key === 'ArrowLeft' || e.key === 'ArrowRight' ||
		e.key === 'ArrowUp'   || e.key === 'ArrowDown';

	if (isArrowKey && !ctl.isDrawing) {
		const hasSelection = ctl.selectedIds.length > 0;

		// Let arrows through to editable targets only when nothing is selected
		if (targetIsEditable && !hasSelection) return false;

		if (hasSelection) {
			const step = e.shiftKey ? NUDGE_NORM_LARGE : NUDGE_NORM_STEP;
			const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
			const dy = e.key === 'ArrowUp'   ? -step : e.key === 'ArrowDown'  ? step : 0;
			logPdfShortcut('NV', `key=${e.key} step=${step} ids=${ctl.selectedIds.length}`);
			for (const id of ctl.selectedIds) ctl.moveAnnotation(id, dx, dy);
			ctl.commitMove();
			e.preventDefault();
			e.stopPropagation();
			return true;
		}
	}

	// ── Generic combo lookup ──────────────────────────
	const combo = pdfComboFromEvent(e);
	if (!combo) {
		llog('PDF', 'KEYDOWN_NOCOMBO', 'shortcut', `T:PDFK1 key=${e.key}`);
		return false;
	}

	const action = hotkeyMap.get(combo);
	if (!action) {
		llog('PDF', 'KEYDOWN_NOMATCH', 'shortcut', `T:PDFK1 combo=${combo}`);
		return false;
	}

	llog('PDF', 'KEYDOWN_MATCH', 'shortcut', `T:PDFK1 combo=${combo} action=${action} editable=${targetIsEditable}`);

	// ── Editable-target filter (same logic as drawing) ──
	// 🔍 SEARCH: "pdf editable target action filter" - allow undo/redo/delete/nudge while input focused
	if (targetIsEditable) {
		const hasSelection = ctl.selectedIds.length > 0;
		const allowed =
			action === 'deleteSelected' ||
			action === 'undo'           ||
			action === 'redo'           ||
			(isNudgeAction(action) && hasSelection && !ctl.isDrawing) ||
			(isToolAction(action) && hasSelection && !ctl.isDrawing);
		if (!allowed) {
			llog('PDF', 'KEYDOWN_BLOCKED', 'shortcut', `T:PDFK1 reason=editableTarget combo=${combo} action=${action}`);
			return false;
		}
	}

	const nudgeStep = e.shiftKey ? NUDGE_NORM_LARGE : NUDGE_NORM_STEP;
	const handled = executePdfAction(action, ctl, selectTool, nudgeStep, onClosePopup);

	if (handled) {
		logPdfShortcut('OK', `combo=${combo} action=${action}`);
		e.preventDefault();
		e.stopPropagation();
	}

	return handled;
}
