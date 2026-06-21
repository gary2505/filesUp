/**
 * FILE: src/lib/P3/Preview/drawing/drawing-shortcuts.ts
 * USED BY: P3-preview.svelte
 * PURPOSE: Keyboard shortcut dispatcher for draw-mode — translates KeyboardEvent → DrawAction → controller call.
 * TRIGGER: Preview keydown while draw mode enabled.
 * EVENT FLOW: keydown → comboFromEvent → hotkeyMap lookup → action handler → DrawingController.
 * FUNCTIONS: handleDrawingShortcut
 * CRITICAL:
 * - Hotkey bindings live in drawing-hotkeys.ts (separate for i18n / rebinding).
 * - Text editing blocks all shortcuts except Escape.
 */

import type { DrawingController } from './drawing-controller.svelte';
import { type DrawAction, comboFromEvent, DEFAULT_HOTKEYS, buildHotkeyMap } from './drawing-hotkeys';
import { ALL_TOOLS } from './tools/tool-registry';
import { llog } from '$lib/system/logging/llog';

const WIDTH_PRESETS = [1, 2, 3, 4, 6, 8, 12, 16, 24] as const;

const hotkeyMap = buildHotkeyMap(DEFAULT_HOTKEYS);

/** Nudge step sizes in image pixels. */
const NUDGE_PX = 1;
const NUDGE_LARGE_PX = 10;

// 🔍 SEARCH: "drawing shortcut nudge trace" - keyboard nudge diagnostics for blocked Arrow keys
// CRITICAL for next agent: temporary debug trace to explain why selected-object arrow movement is skipped.
const DRAW_NUDGE_TRACE_ID = 'NUD1';
function logNudge(event: string, ctl: DrawingController, note: string): void {
	llog('P3K', event, `tool=${ctl.activeTool}`, `T:${DRAW_NUDGE_TRACE_ID} ${note}`);
}

const OPACITY_STEP = 0.1;

function activeToolHasSize(ctl: DrawingController): boolean {
	const entry = ALL_TOOLS.find((t) => t.controllerTool === ctl.activeTool);
	return entry?.properties.includes('size') ?? false;
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (typeof HTMLElement === 'undefined') return false;
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	const tag = target.tagName.toLowerCase();
	return tag === 'input' || tag === 'textarea' || tag === 'select';
}

function isNudgeAction(action: DrawAction): boolean {
	return (
		action === 'nudgeUp' ||
		action === 'nudgeDown' ||
		action === 'nudgeLeft' ||
		action === 'nudgeRight' ||
		action === 'nudgeUpLarge' ||
		action === 'nudgeDownLarge' ||
		action === 'nudgeLeftLarge' ||
		action === 'nudgeRightLarge'
	);
}

function hasSelectionTarget(ctl: DrawingController): boolean {
	return (
		ctl.selectedItemIds.length > 0 ||
		ctl.selectionAreaSelected ||
		!!ctl.selectionArea
	);
}

function isToolAction(action: DrawAction): boolean {
	return (
		action.startsWith('tool') ||
		action === 'cycleBrushFamily' ||
		action === 'cycleRetouchHealingFamily' ||
		action === 'cycleRetouchRFamily' ||
		action === 'cycleRetouchOFamily'
	);
}

function arrowDeltaPx(key: string, stepPx: number): { dx: number; dy: number } | null {
	if (key === 'ArrowLeft') return { dx: -stepPx, dy: 0 };
	if (key === 'ArrowRight') return { dx: stepPx, dy: 0 };
	if (key === 'ArrowUp') return { dx: 0, dy: -stepPx };
	if (key === 'ArrowDown') return { dx: 0, dy: stepPx };
	return null;
}

// 🔍 SEARCH: "dimension escape cancel" | "pending dimension hint escape" - Escape must clear staged Dimension state even before the first snapped anchor is accepted.
// CRITICAL for next agent:
// 1) A failed Dimension start click leaves isDrawing=false, so Escape cannot rely on ctl.isDrawing alone.
// 2) Any pending Dimension hint/stage/draft must route through cancelDraw() to clear controller state consistently.
// 3) do-not-break rule: non-Dimension Escape order stays preview -> temp edit -> endpoint edit -> draw cancel -> selection clear.
function hasPendingDimensionState(ctl: DrawingController): boolean {
	return ctl.activeTool === 'tape-measure'
		&& ctl.activeMeasureSubtool === 'dimension'
		&& (
			ctl.dimensionStartHintVisible
			|| ctl.dimensionPlacementMode !== null
			|| ctl.draftItem?.type === 'measure'
		);
}

	// 🔍 SEARCH: "dimension escape deselect" | "offset interaction escape clears selection"
	// CRITICAL for next agent:
	// 1) Clicking a Dimension body inside the Dimension tool enters the move/offset interaction path before any drag occurs.
	// 2) Escape must clear that selected Dimension after cancelDraw() so users get the expected “cancel last action / unselect” behavior.
	// 3) do-not-break rule: keep regular Escape behavior unchanged for non-Dimension tools and for staged Dimension placement with no selected item.
function shouldClearDimensionSelectionOnEscapeCancel(ctl: DrawingController): boolean {
	return ctl.activeTool === 'tape-measure'
		&& ctl.activeMeasureSubtool === 'dimension'
		&& ctl.selectedItem?.type === 'measure'
		&& ctl.selectedItem.measureKind === 'dimension';
}

// 🔍 SEARCH: "library placement escape cancel" | "pending asset placement escape" - Escape must clear armed library placement before falling through to selection clearing.
// CRITICAL for next agent:
// 1) Armed library placement is neither text edit nor draw draft, so Escape cannot rely on ctl.isDrawing.
// 2) Placement cancel must happen before generic selection clear so the same selected source item can remain selected after cancel.
// 3) do-not-break rule: keep existing preview/temp-edit/endpoint/draw cancel order intact around this extra branch.
function hasPendingLibraryPlacementState(ctl: DrawingController): boolean {
	return ctl.hasPendingLibraryAssetPlacement === true;
}

function handleEscapeAction(ctl: DrawingController): boolean {
	if (ctl.cancelTransientPreviews()) return true;
	if (hasPendingLibraryPlacementState(ctl)) {
		ctl.cancelDrawingLibraryAssetPlacement();
		return true;
	}
	if (ctl.isTemporaryCrossToolEditMode) { ctl.exitTemporaryCrossToolEditMode(); return true; }
	if (ctl.hasActiveEndpointEdit) { ctl.exitEndpointEditMode(); return true; }
	if (ctl.isLineChainDraftActive()) {
		if (ctl.discardActiveLineDraft()) {
			if (ctl.hasActiveLineChain()) ctl.finishActiveLineChain();
			return true;
		}
	}
	if (ctl.hasActiveLineChain()) {
		ctl.finishActiveLineChain();
		return true;
	}
	if (ctl.isDrawing || hasPendingDimensionState(ctl)) {
		const clearDimensionSelection = shouldClearDimensionSelectionOnEscapeCancel(ctl);
		ctl.cancelDraw();
		if (clearDimensionSelection && ctl.selectedItemIds.length > 0) ctl.clearSelection();
		return true;
	}
	if (ctl.selectedItemIds.length > 0 || ctl.selectionAreaSelected || !!ctl.selectionArea) { ctl.clearSelection(); return true; }
	return true;
}

function executeAction(action: DrawAction, ctl: DrawingController): boolean {
	switch (action) {
		// History
		case 'undo':            ctl.undo(); return true;
		case 'redo':            ctl.redo(); return true;

		// Selection
		case 'selectAll':       ctl.selectAll(); return true;
		case 'deleteSelected':  return ctl.deleteSelected();

		// Duplicate
		case 'duplicate':       return ctl.duplicateSelected();

		// Group
		case 'group':           return ctl.groupSelected();
		case 'ungroup':         return ctl.ungroupSelected();

		// Nudge
		case 'nudgeUp':         return ctl.nudgeSelectedByPixels(0, -NUDGE_PX);
		case 'nudgeDown':       return ctl.nudgeSelectedByPixels(0, NUDGE_PX);
		case 'nudgeLeft':       return ctl.nudgeSelectedByPixels(-NUDGE_PX, 0);
		case 'nudgeRight':      return ctl.nudgeSelectedByPixels(NUDGE_PX, 0);
		case 'nudgeUpLarge':    return ctl.nudgeSelectedByPixels(0, -NUDGE_LARGE_PX);
		case 'nudgeDownLarge':  return ctl.nudgeSelectedByPixels(0, NUDGE_LARGE_PX);
		case 'nudgeLeftLarge':  return ctl.nudgeSelectedByPixels(-NUDGE_LARGE_PX, 0);
		case 'nudgeRightLarge': return ctl.nudgeSelectedByPixels(NUDGE_LARGE_PX, 0);

		// Z-order
		case 'bringForward':    return ctl.bringForward();
		case 'sendBackward':    return ctl.sendBackward();
		case 'bringToFront':    return ctl.bringToFront();
		case 'sendToBack':      return ctl.sendToBack();

		// Properties
		case 'widthDecrease':   ctl.setWidth(ctl.strokeWidth - 1); return true;
		case 'widthIncrease':   ctl.setWidth(ctl.strokeWidth + 1); return true;
		case 'widthPreset1':    ctl.setWidth(WIDTH_PRESETS[0]); return true;
		case 'widthPreset2':    ctl.setWidth(WIDTH_PRESETS[1]); return true;
		case 'widthPreset3':    ctl.setWidth(WIDTH_PRESETS[2]); return true;
		case 'widthPreset4':    ctl.setWidth(WIDTH_PRESETS[3]); return true;
		case 'widthPreset5':    ctl.setWidth(WIDTH_PRESETS[4]); return true;
		case 'widthPreset6':    ctl.setWidth(WIDTH_PRESETS[5]); return true;
		case 'widthPreset7':    ctl.setWidth(WIDTH_PRESETS[6]); return true;
		case 'widthPreset8':    ctl.setWidth(WIDTH_PRESETS[7]); return true;
		case 'widthPreset9':    ctl.setWidth(WIDTH_PRESETS[8]); return true;
		case 'opacityIncrease':
			if (activeToolHasSize(ctl)) { ctl.setWidth(ctl.strokeWidth + 1); return true; }
			return ctl.adjustSelectedOpacity(OPACITY_STEP) || (ctl.setOpacity(ctl.opacity + OPACITY_STEP), true);
		case 'opacityDecrease':
			if (activeToolHasSize(ctl)) { ctl.setWidth(ctl.strokeWidth - 1); return true; }
			return ctl.adjustSelectedOpacity(-OPACITY_STEP) || (ctl.setOpacity(ctl.opacity - OPACITY_STEP), true);
		case 'swapColors':           ctl.swapColors(); return true;
		case 'toggleDefaultColors':  ctl.toggleDefaultColors(); return true;

		// Tools
		case 'toolSelect':      ctl.setTool('select'); return true;
		case 'toolBrush':       ctl.setBrushSubtool(ctl.activeBrushSubtool); return true;
		case 'toolRetouch':     ctl.setRetouchSubtool(ctl.activeRetouchSubtool); return true;
		case 'cycleBrushFamily': ctl.cycleBrushSubtool(); return true;
		case 'cycleRetouchHealingFamily': ctl.cycleRetouchHealingSubtool(); return true;
		case 'cycleRetouchRFamily': ctl.cycleRetouchRSubtool(); return true;
		case 'cycleRetouchOFamily': ctl.cycleRetouchOSubtool(); return true;
		case 'toolPen':         ctl.setTool('pen'); return true;
		case 'toolEraser':
			if (ctl.setEraserMode) ctl.setEraserMode('smart');
			else ctl.setTool('eraser');
			return true;
		case 'toolLine':        ctl.setTool('line'); return true;
		case 'toolOffset':      ctl.setTool('offset'); return true;
		case 'toolArrow':       ctl.setTool('arrow'); return true;
		case 'toolRect':        ctl.setTool('rect'); return true;
		case 'toolEllipse':     ctl.setTool('ellipse'); return true;
		case 'toolText':        ctl.setTool('text'); return true;
		case 'toolPicker':      ctl.setTool('picker'); return true;
		case 'toolFillBucket':  ctl.setTool('fill-bucket'); return true;
		case 'toolStraighten':  ctl.setTool('straighten'); return true;
		case 'toolLasso':       ctl.setTool('lasso'); return true;
		case 'toolRuler':       ctl.setTool('ruler'); return true;
		// 🔍 SEARCH: "toolMeasure grouped family" | "tape measure shortcut route" - keyboard activation must restore the remembered measure-family subtype.
		// CRITICAL for next agent:
		// 1) toolMeasure should re-open whichever Tape Measure family variant was last active.
		// 2) Fallback to the legacy base tool when older controllers don't expose setMeasureSubtool.
		// 3) do-not-break rule: hotkey path must still work even if only the base tape-measure tool exists.
		case 'toolMeasure':
			if (ctl.setMeasureSubtool) ctl.setMeasureSubtool(ctl.activeMeasureSubtool ?? 'measure');
			else ctl.setTool('tape-measure');
			return true;
		// 🔍 SEARCH: "dimension direct hotkey" | "tape measure dimension shortcut" - dedicated Dimension shortcut must activate the anchored Dimension variant directly.
		// CRITICAL for next agent:
		// 1) This must set the remembered measure subtype to 'dimension', not merely open the tape-measure family.
		// 2) Fallback still opens tape-measure on older controllers without setMeasureSubtool.
		// 3) do-not-break rule: grouped Tape Measure activation on T remains unchanged.
		case 'toolDimension':
			if (ctl.setMeasureSubtool) ctl.setMeasureSubtool('dimension');
			else ctl.setTool('tape-measure');
			return true;
		case 'togglePrecisionSnap': ctl.togglePrecisionSnap(); return true;
		case 'toolBlur':        ctl.setRetouchSubtool('blur'); return true;
		case 'toolVectorAnnotations': ctl.setTool('vector-annotations'); return true;
		case 'toolBezier':            ctl.setTool('bezier'); return true;
		case 'toolNodeEdit':          ctl.setTool('node-edit'); return true;
		case 'toolSelectionMask':     ctl.setTool('selection-mask'); return true;
		case 'toolAreaSelect':        ctl.setTool('select-area'); return true;
		case 'toolAreaRect':          ctl.setAreaSelectionMode('rect'); ctl.setTool('select-area'); return true;
		case 'toolAreaEllipse':       ctl.setAreaSelectionMode('ellipse'); ctl.setTool('select-area'); return true;
		case 'toolAreaLasso':         ctl.setAreaSelectionMode('lasso'); ctl.setTool('select-area'); return true;
		case 'toolAreaPolygon':       ctl.setAreaSelectionMode('polygon'); ctl.setTool('select-area'); return true;
		case 'toolAreaMagicWand':     ctl.setAreaSelectionMode('wand'); ctl.setTool('select-area'); return true;
		case 'toolSmudge':            ctl.setRetouchSubtool('smudge'); return true;
		case 'toolHeal':              ctl.setRetouchSubtool('spot-healing-brush'); return true;
		case 'toolClone':             ctl.setRetouchSubtool('clone-tool'); return true;
		case 'toggleLayerDraw':       ctl.toggleLayerDraw(); return true;
		case 'toggleRulers':          ctl.toggleRulers(); return true;
		case 'toggleGrid':            ctl.toggleGrid(); return true;
		case 'editSelectedText':      return ctl.beginTextEditSelected();
		case 'toggleSnap':      ctl.toggleSnap(); return true;
		case 'toggleAngleLock': ctl.toggleAngleLock(); return true;
		case 'toggleFillMode':  ctl.toggleFillMode(); return true;
		case 'cycleStrokeMode': ctl.cycleStrokeMode(); return true;
		case 'cycleBrushHardness': ctl.cycleBrushHardness(); return true;
		case 'cycleBrushSpacing':  ctl.cycleBrushSpacing(); return true;
		case 'hardnessDecrease':   ctl.adjustBrushHardness(-0.1); return true;
		case 'hardnessIncrease':   ctl.adjustBrushHardness(0.1); return true;

		// Layers
		case 'layerNew':               ctl.addLayer(); return true;
		case 'layerDelete':            return ctl.removeLayer(ctl.activeLayerId);
		case 'layerUp':                return ctl.activateLayerAbove();
		case 'layerDown':              return ctl.activateLayerBelow();
		case 'layerMergeDown':         return ctl.mergeActiveLayerDown();
		case 'layerFlatten':           ctl.flattenAllLayers(); return true;
		case 'layerDuplicate':         return ctl.duplicateLayer(ctl.activeLayerId) !== null;
		case 'layerToggleVisibility':  ctl.toggleLayerVisibility(ctl.activeLayerId); return true;
		case 'layerToggleLock':        ctl.toggleLayerLock(ctl.activeLayerId); return true;

		// Escape: cancel draw first, then clear selection
		case 'escape':
			return handleEscapeAction(ctl);

		default: return false;
	}
}

export function handleDrawingShortcut(e: KeyboardEvent, ctl: DrawingController): boolean {
	if (!ctl.isEnabled) return false;
	if (e.key === 'Escape') {
		e.preventDefault();
		e.stopPropagation();
		e.stopImmediatePropagation();
		if (ctl.isTextEditing) ctl.cancelText();
		else handleEscapeAction(ctl);
		return true;
	}

	// 🔍 SEARCH: "measure preview shortcut bridge" | "numeric tape measure typing" - preview-only Measure/Guide drafts capture direct numeric entry before generic hotkeys.
	// CRITICAL for next agent:
	// 1) This must run before combo/hotkey lookup so number keys become distance input, not width presets, during an active Measure preview.
	// 2) Enter finalizes the preview through the controller bridge; Escape stays handled above.
	// 3) do-not-break rule: when Measure preview is inactive, the normal shortcut map must stay untouched.
	const measurePreviewHandled = (ctl as unknown as {
		handleMeasurePreviewShortcut?: (event: KeyboardEvent) => boolean;
	}).handleMeasurePreviewShortcut?.(e);
	if (measurePreviewHandled) {
		e.preventDefault();
		e.stopPropagation();
		return true;
	}

	if (!e.ctrlKey && !e.metaKey && ctl.hasActiveLineChain()) {
		if (e.key === 'Enter') {
			const finished = ctl.finishActiveLineChain();
			if (finished) {
				e.preventDefault();
				e.stopPropagation();
			}
			return finished;
		}

		if (e.key === 'Backspace') {
			const rewound = ctl.removeLastCommittedLineChainSegment();
			if (rewound) {
				e.preventDefault();
				e.stopPropagation();
			}
			return rewound;
		}
	}

	if (!e.ctrlKey && !e.metaKey && e.key === 'Enter') {
		const finishedEditMode = ctl.finishLineLikeEditMode?.() ?? false;
		if (finishedEditMode) {
			e.preventDefault();
			e.stopPropagation();
		}
		return finishedEditMode;
	}

	// Text editing blocks all shortcuts except Escape
	if (ctl.isTextEditing) return false;

	const targetIsEditable = isEditableTarget(e.target);

	if (e.key === 'Tab' && ctl.hasActiveEndpointEdit) {
		if (targetIsEditable) return false;
		e.preventDefault();
		e.stopPropagation();
		ctl.cycleEndpointEditEndpoint();
		return true;
	}

	const nudgeStepPx = e.shiftKey ? NUDGE_LARGE_PX : NUDGE_PX;
	const arrowDelta = arrowDeltaPx(e.key, nudgeStepPx);
	if (arrowDelta) {
		const hasSelection = hasSelectionTarget(ctl);
		logNudge(
			'AR',
			ctl,
			`key=${e.key} step=${nudgeStepPx} isDrawing=${ctl.isDrawing ? 1 : 0} hasSel=${hasSelection ? 1 : 0} editable=${targetIsEditable ? 1 : 0} endpointEdit=${ctl.hasActiveEndpointEdit ? 1 : 0} alt=${e.altKey ? 1 : 0} ctrl=${(e.ctrlKey || e.metaKey) ? 1 : 0}`
		);
	}
	if (arrowDelta && !ctl.isDrawing) {
		const hasSelection = hasSelectionTarget(ctl);
		const allowArrowWhileInputFocused = ctl.hasActiveEndpointEdit || hasSelection;
		if (targetIsEditable && !allowArrowWhileInputFocused) {
			logNudge('BLK', ctl, `key=${e.key} reason=editable-no-selection`);
			return false;
		}

		if ((e.ctrlKey || e.metaKey) && ctl.hasActiveEndpointEdit) {
			const lengthDeltaPx = (e.key === 'ArrowLeft' || e.key === 'ArrowDown')
				? -nudgeStepPx
				: nudgeStepPx;
			e.preventDefault();
			e.stopPropagation();
			ctl.adjustActiveEndpointLengthByPixels(lengthDeltaPx);
			logNudge('OK', ctl, `key=${e.key} mode=endpoint-length delta=${lengthDeltaPx}`);
			return true;
		}

		if (ctl.hasActiveEndpointEdit) {
			e.preventDefault();
			e.stopPropagation();
			ctl.moveActiveEndpointByPixels(arrowDelta.dx, arrowDelta.dy, { keepAngle: !!e.altKey });
			logNudge('OK', ctl, `key=${e.key} mode=endpoint-move dx=${arrowDelta.dx} dy=${arrowDelta.dy}`);
			return true;
		}

		if (!e.altKey && hasSelection) {
			const changed = ctl.nudgeSelectedByPixels(arrowDelta.dx, arrowDelta.dy);
			if (changed) {
				e.preventDefault();
				e.stopPropagation();
				logNudge('OK', ctl, `key=${e.key} mode=selection-nudge dx=${arrowDelta.dx} dy=${arrowDelta.dy}`);
			} else {
				logNudge('BLK', ctl, `key=${e.key} mode=selection-nudge changed=0 locked=${ctl.isPositionLocked ? 1 : 0}`);
			}
			return changed;
		}

		if (e.altKey && hasSelection) {
			logNudge('BLK', ctl, `key=${e.key} reason=alt-reserved`);
		}
		if (!hasSelection && !ctl.hasActiveEndpointEdit) {
			logNudge('BLK', ctl, `key=${e.key} reason=no-selection`);
		}
	} else if (arrowDelta && ctl.isDrawing) {
		logNudge('BLK', ctl, `key=${e.key} reason=isDrawing`);
	}

	const combo = comboFromEvent(e);
	if (!combo) return false;
	const eraserModeSetter = (ctl as unknown as {
		setEraserMode?: (mode: 'smart' | 'object' | 'background' | 'magic' | 'segment' | 'point') => void;
	}).setEraserMode;
	if (ctl.activeTool === 'eraser') {
		if (combo === 'shift+e') {
			if (eraserModeSetter) eraserModeSetter('segment');
			e.preventDefault();
			e.stopPropagation();
			return true;
		}
		if (combo === 'alt+shift+e') {
			if (eraserModeSetter) eraserModeSetter('point');
			e.preventDefault();
			e.stopPropagation();
			return true;
		}
	}

	const action = hotkeyMap.get(combo);
	if (!action) return false;

	if (targetIsEditable) {
		// 🔍 SEARCH: "selection state" | "history commit" - keep core selection transforms + tool switching usable with focused inputs.
		// CRITICAL for next agent:
		// 1) Preserve undo/redo/delete access while an input is focused.
		// 2) Allow nudge + tool hotkeys when selection state exists OR eraser is currently active, and draw is not mid-stroke.
		// 3) Do-not-break rule: keep non-tool/non-nudge actions blocked from editable targets.
		const hasSelection = hasSelectionTarget(ctl);
		const allowNudgeWhileInputFocused =
			isNudgeAction(action) &&
			hasSelection &&
			!ctl.isDrawing;
		const allowToolHotkeyWhileInputFocused =
			isToolAction(action) &&
			(hasSelection || ctl.activeTool === 'eraser') &&
			!ctl.isDrawing;
		const allowedWhileInputFocused =
			action === 'deleteSelected' ||
			action === 'undo' ||
			action === 'redo' ||
			allowNudgeWhileInputFocused ||
			allowToolHotkeyWhileInputFocused;
		if (!allowedWhileInputFocused) return false;
	}

	if (isToolAction(action) && hasSelectionTarget(ctl)) {
		ctl.clearSelection();
	}

	const handled = executeAction(action, ctl);
	if (handled) {
		e.preventDefault();
		e.stopPropagation();
	}
	return handled;
}
