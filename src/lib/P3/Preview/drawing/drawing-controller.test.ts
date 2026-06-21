import { describe, expect, it } from 'vitest';
import { DrawingController } from './drawing-controller.svelte';
import { getSelectionHandles } from './drawing-selection';
import { handleDrawingShortcut } from './drawing-shortcuts';

describe('drawing controller visibility toggles', () => {
	it('defaults Smart Guides to enabled with snapping and 6px tolerance', () => {
		const controller = new DrawingController();

		expect(controller.smartGuides.enabled).toBe(true);
		expect(controller.smartGuides.snapEnabled).toBe(true);
		expect(controller.smartGuides.tolerancePx).toBe(6);
	});

	it('updates Smart Guides settings through controller setters', () => {
		const controller = new DrawingController();

		controller.setSmartGuidesEnabled(false);
		controller.setSmartGuidesSnapEnabled(false);
		controller.setSmartGuidesTolerancePx(8);

		expect(controller.smartGuides.enabled).toBe(false);
		expect(controller.smartGuides.snapEnabled).toBe(false);
		expect(controller.smartGuides.tolerancePx).toBe(8);
	});

	it('auto-shows rulers for large images and allows toggle off/on', () => {
		const controller = new DrawingController();
		controller.setImageContext('large.png', 2200, 1200);

		expect(controller.isShowRules).toBe(true);
		expect(controller.isUserRulesOff).toBe(false);

		controller.toggleRulers();

		expect(controller.isUserRulesOff).toBe(true);
		expect(controller.isShowRules).toBe(false);

		controller.toggleRulers();

		expect(controller.isUserRulesOff).toBe(false);
		expect(controller.isShowRules).toBe(true);
	});

	it('keeps rulers auto-hidden for small images until user opens them', () => {
		const controller = new DrawingController();
		controller.setImageContext('small.png', 900, 600);

		expect(controller.isShowRules).toBe(false);
		expect(controller.isUserRulesOff).toBe(false);

		controller.toggleRulers();

		expect(controller.isShowRules).toBe(true);
		expect(controller.isUserRulesForcedOn).toBe(true);

		controller.toggleRulers();

		expect(controller.isShowRules).toBe(false);
		expect(controller.isUserRulesOff).toBe(true);
	});

	it('toggles grid visibility off again after enabling it', () => {
		const controller = new DrawingController();

		expect(controller.isUserGridOn).toBe(false);

		controller.toggleGrid();
		expect(controller.isUserGridOn).toBe(true);

		controller.toggleGrid();
		expect(controller.isUserGridOn).toBe(false);
	});

	it('turning Show minor grid on enables grid when grid is off', () => {
		const controller = new DrawingController();

		expect(controller.isUserGridOn).toBe(false);
		expect(controller.gridShowMinor).toBe(true);

		controller.toggleGridMinor();
		expect(controller.gridShowMinor).toBe(false);
		expect(controller.isUserGridOn).toBe(false);

		controller.toggleGridMinor();
		expect(controller.gridShowMinor).toBe(true);
		expect(controller.isUserGridOn).toBe(true);
	});

	it('exposes current drawing content through a document-shaped render boundary', () => {
		const controller = new DrawingController();
		controller.items = [
			{ id: 'line-1', type: 'line', color: '#000', width: 2, opacity: 1, createdAt: 1, x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.8 }
		];

		expect(controller.renderDocument.layers).toHaveLength(1);
		expect(controller.renderLayers).toHaveLength(1);
		expect(controller.renderLayers[0].name).toBe('Drawing');
		expect(controller.renderItems.map((item) => item.id)).toEqual(['line-1']);
	});
});

describe('drawing controller geometry default widths', () => {
	function line(id: string, x1: number, y1: number, x2: number, y2: number, width = 2) {
		return {
			id,
			type: 'line' as const,
			color: '#111111',
			width,
			opacity: 1,
			createdAt: 1,
			x1,
			y1,
			x2,
			y2
		};
	}

	it('reuses existing line instead of committing an exact duplicate edge', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('base-line', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		expect(controller.selectedItemIds).toEqual(['base-line']);
	});

	it('extends existing line when a longer overlapping line is drawn over it', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('base-line', 0.2, 0.2, 0.5, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		const extended = controller.getItemById('base-line');
		expect(extended?.type).toBe('line');
		if (!extended || extended.type !== 'line') return;
		expect(extended.x1).toBeCloseTo(0.2, 4);
		expect(extended.x2).toBeCloseTo(0.8, 4);
		expect(controller.selectedItemIds).toEqual(['base-line']);
	});

	it('merges partial overlapping line commits into one shared edge instead of stacking', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('base-line', 0.2, 0.2, 0.5, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.4, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		const merged = controller.getItemById('base-line');
		expect(merged?.type).toBe('line');
		if (!merged || merged.type !== 'line') return;
		expect(merged.x1).toBeCloseTo(0.2, 4);
		expect(merged.x2).toBeCloseTo(0.8, 4);
		expect(controller.selectedItemIds).toEqual(['base-line']);
	});

	it('reuses existing line when overlap is drawn back from the far endpoint in reverse direction', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('base-line', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.45, y: 0.2 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		const reused = controller.getItemById('base-line');
		expect(reused?.type).toBe('line');
		if (!reused || reused.type !== 'line') return;
		expect(reused.x1).toBeCloseTo(0.2, 4);
		expect(reused.x2).toBeCloseTo(0.8, 4);
		expect(controller.selectedItemIds).toEqual(['base-line']);
	});

	it('keeps a near-parallel line separate when it is offset by more than 1 display pixel', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('base-line', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.22 });
		controller.updateDraw({ x: 0.8, y: 0.22 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(2);
		expect(controller.selectedItem?.type).toBe('line');
		if (!controller.selectedItem || controller.selectedItem.type !== 'line') return;
		expect(controller.selectedItem.id).not.toBe('base-line');
	});

	it('merges thick visually overlapping partial lines into one shared edge instead of stacking bars', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('base-line', 0.2, 0.2, 0.5, 0.2, 20)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.4, y: 0.25 });
		controller.updateDraw({ x: 0.8, y: 0.25 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		const merged = controller.getItemById('base-line');
		expect(merged?.type).toBe('line');
		if (!merged || merged.type !== 'line') return;
		expect(merged.x1).toBeCloseTo(0.2, 4);
		expect(merged.y1).toBeCloseTo(0.2, 4);
		expect(merged.x2).toBeCloseTo(0.8, 4);
		expect(merged.y2).toBeCloseTo(0.2, 4);
		expect(controller.selectedItemIds).toEqual(['base-line']);
	});

	it('holding Alt in line tool starts an unsnapped draft instead of triggering picker mode', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('alt-line-start.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.gridSnapEnabled = true;
		controller.setGridSize(10);
		controller.setGridSnapDistance(99);
		controller.setTool('line');

		controller.beginDraw({ x: 0.23, y: 0.27 }, { alt: true });

		expect(controller.isDrawing).toBe(true);
		expect(controller.draftItem?.type).toBe('line');
		if (!controller.draftItem || controller.draftItem.type !== 'line') return;
		expect(controller.draftItem.x1).toBeCloseTo(0.23, 4);
		expect(controller.draftItem.y1).toBeCloseTo(0.27, 4);
		expect(controller.draftItem.x2).toBeCloseTo(0.23, 4);
		expect(controller.draftItem.y2).toBeCloseTo(0.27, 4);
	});

	it('line tool single-click on an existing line selects it instead of starting a new draft', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			line('line-1', 0.2, 0.2, 0.8, 0.2),
			line('line-2', 0.2, 0.4, 0.8, 0.4)
		];
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.2 });

		expect(controller.draftItem).toBeNull();
		expect(controller.selectedItemIds).toEqual(['line-1']);
		expect(controller.selectionInteraction.mode).toBe('move');
		controller.endSelectionInteraction();
		expect(controller.selectedItemIds).toEqual(['line-1']);
	});

	it('line tool shift-click adds an existing line to selection instead of starting a new draft', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			line('line-1', 0.2, 0.2, 0.8, 0.2),
			line('line-2', 0.2, 0.4, 0.8, 0.4)
		];
		controller.selectedItemIds = ['line-2'];
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.2 }, { shift: true });

		expect(controller.draftItem).toBeNull();
		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('line-1');
		expect(controller.selectedItemIds).toContain('line-2');
	});

	it('line tool reselects an existing line after Escape clears selection', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');
		controller.selectItemById('line-1');

		const handled = handleDrawingShortcut({
			key: 'Escape',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller);

		expect(handled).toBe(true);
		expect(controller.selectedItemIds).toEqual([]);

		controller.beginDraw({ x: 0.5, y: 0.2 });

		expect(controller.draftItem).toBeNull();
		expect(controller.selectedItemIds).toEqual(['line-1']);
		expect(controller.selectionInteraction.mode).toBe('move');
	});

	it('line tool double-click on the selected line finishes edit mode', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();
		expect(controller.selectedItemIds).toEqual(['line-1']);

		controller.beginDraw({ x: 0.5, y: 0.2 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.selectionInteraction.mode).toBe('none');
		expect(controller.draftItem).toBeNull();
		expect(controller.isDrawing).toBe(false);
	});

	it('reports idle line edit mode for the footer after selecting a line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');

		expect(controller.isLineToolEditModeActive).toBe(false);

		controller.beginDraw({ x: 0.5, y: 0.2 });
		controller.commitDraw();

		expect(controller.selectedItemIds).toEqual(['line-1']);
		expect(controller.isLineToolEditModeActive).toBe(true);

		controller.finishLineLikeEditMode();

		expect(controller.isLineToolEditModeActive).toBe(false);
	});

	it('flags geometry edge hits so guides can yield to overlapping drawing items', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];

		expect(controller.shouldGuidePointerYieldToDrawing({ x: 0.5, y: 0.2 })).toBe(true);
		expect(controller.shouldGuidePointerYieldToDrawing({ x: 0.5, y: 0.5 })).toBe(false);
	});

	it('line release commits a segment without auto-selecting it and endpoint click starts continuation', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.isDrawing).toBe(false);

		controller.beginDraw({ x: 0.8, y: 0.2 });

		expect(controller.isDrawing).toBe(true);
		expect(controller.draftItem?.type).toBe('line');
		if (!controller.draftItem || controller.draftItem.type !== 'line') return;
		expect(controller.draftItem.x1).toBeCloseTo(0.8, 4);
		expect(controller.draftItem.y1).toBeCloseTo(0.2, 4);
		expect(controller.draftItem.x2).toBeCloseTo(0.8, 4);
		expect(controller.draftItem.y2).toBeCloseTo(0.2, 4);
	});

	it('selected line endpoint drag shortens the line instead of starting continuation', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');
		controller.selectItemById('line-1');

		controller.beginDraw({ x: 0.8, y: 0.2 });

		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') {
			expect(controller.selectionInteraction.itemId).toBe('line-1');
			expect(controller.selectionInteraction.handle).toBe('end');
		}

		controller.updateDraw({ x: 0.5, y: 0.2 });
		controller.commitDraw();

		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		expect(controller.draftItem).toBeNull();
		expect(controller.selectionInteraction.mode).toBe('none');
		const shortened = controller.getItemById('line-1');
		expect(shortened?.type).toBe('line');
		if (!shortened || shortened.type !== 'line') return;
		expect(shortened.x1).toBeCloseTo(0.2, 4);
		expect(shortened.y1).toBeCloseTo(0.2, 4);
		expect(shortened.x2).toBeCloseTo(0.5, 4);
		expect(shortened.y2).toBeCloseTo(0.2, 4);
	});

	it('line tool can shorten an endpoint after selecting the line with a click', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.2 });
		expect(controller.selectedItemIds).toEqual(['line-1']);
		expect(controller.selectionInteraction.mode).toBe('move');
		controller.commitDraw();

		expect(controller.selectionInteraction.mode).toBe('none');
		expect(controller.selectedItemIds).toEqual(['line-1']);

		controller.beginDraw({ x: 0.8, y: 0.2 });
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') {
			expect(controller.selectionInteraction.handle).toBe('end');
		}

		controller.updateDraw({ x: 0.45, y: 0.2 });
		controller.commitDraw();

		const shortened = controller.getItemById('line-1');
		expect(shortened?.type).toBe('line');
		if (!shortened || shortened.type !== 'line') return;
		expect(shortened.x1).toBeCloseTo(0.2, 4);
		expect(shortened.y1).toBeCloseTo(0.2, 4);
		expect(shortened.x2).toBeCloseTo(0.45, 4);
		expect(shortened.y2).toBeCloseTo(0.2, 4);
	});

	it('Enter finishes an open line chain after committed segments without changing them', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();
		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.6 });
		controller.commitDraw();

		const handled = handleDrawingShortcut({
			key: 'Enter',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller);

		expect(handled).toBe(true);
		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(2);
		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();
		expect(controller.hasActiveLineChain()).toBe(false);
		expect(controller.selectedItemIds).toEqual([]);
	});

	it('Escape discards the live preview segment but keeps committed segments', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();
		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.6 });

		const handled = handleDrawingShortcut({
			key: 'Escape',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller);

		expect(handled).toBe(true);
		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();
		expect(controller.hasActiveLineChain()).toBe(false);
		expect(controller.selectedItemIds).toEqual([]);
	});

	it('Backspace removes the last committed line-chain segment while idle', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();
		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.6 });
		controller.commitDraw();

		const handled = handleDrawingShortcut({
			key: 'Backspace',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller);

		expect(handled).toBe(true);
		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();
		expect(controller.hasActiveLineChain()).toBe(true);
		expect(controller.selectedItemIds).toEqual([]);
	});

	it('selected line exposes a midpoint handle that moves the whole line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('line-midpoint-handle.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];
		controller.setTool('line');
		controller.selectItemById('line-1');

		const middleHandle = getSelectionHandles(controller.selectedItem!, 1200, 1200).find((handle) => handle.key === 'offset');
		expect(middleHandle).toBeTruthy();
		if (!middleHandle) return;

		expect(controller.beginSelectionInteraction({ x: middleHandle.x, y: middleHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('offset');

		controller.updateSelectionInteraction({ x: middleHandle.x + 0.1, y: middleHandle.y + 0.05 });
		controller.endSelectionInteraction();

		const moved = controller.getItemById('line-1');
		expect(moved?.type).toBe('line');
		if (!moved || moved.type !== 'line') return;
		expect(moved.x1).toBeCloseTo(0.3, 4);
		expect(moved.y1).toBeCloseTo(0.25, 4);
		expect(moved.x2).toBeCloseTo(0.9, 4);
		expect(moved.y2).toBeCloseTo(0.25, 4);
	});

	it('holding Alt in line tool temporarily flips disable-all-snap on and restores it after release', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('alt-line-snap-toggle.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');

		controller.beginDraw({ x: 0.23, y: 0.27 }, { alt: true });

		expect(controller.getDisableAllSnap()).toBe(true);

		controller.releaseTemporaryLineAltSnapOverride();

		expect(controller.getDisableAllSnap()).toBe(false);
	});

	it('restores the previous disable-all-snap state after a temporary Alt line override ends', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('alt-line-snap-restore.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');
		controller.setDisableAllSnap(true);

		controller.beginDraw({ x: 0.23, y: 0.27 }, { alt: true });

		expect(controller.getDisableAllSnap()).toBe(true);

		controller.releaseTemporaryLineAltSnapOverride();

		expect(controller.getDisableAllSnap()).toBe(true);
	});

	it('holding Alt while drawing a line bypasses live precision and grid snapping', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('alt-line-update.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.gridSnapEnabled = true;
		controller.precisionSnapEnabled = true;
		controller.setGridSize(10);
		controller.setGridSnapDistance(99);
		controller.items = [line('snap-target', 0.8, 0.8, 0.9, 0.8)];
		controller.setTool('line');

		controller.beginDraw({ x: 0.12, y: 0.14 });
		controller.updateDraw({ x: 0.79, y: 0.78 }, { alt: true });

		expect(controller.draftItem?.type).toBe('line');
		if (!controller.draftItem || controller.draftItem.type !== 'line') return;
		expect(controller.draftItem.x2).toBeCloseTo(0.79, 4);
		expect(controller.draftItem.y2).toBeCloseTo(0.78, 4);
	});

	it('defaults line properties snapping to ON on first line-tool entry', () => {
		const controller = new DrawingController();

		controller.setDisableAllSnap(true);
		expect(controller.getDisableAllSnap()).toBe(true);

		controller.setTool('line');

		expect(controller.getDisableAllSnap()).toBe(false);
	});

	it('preserves line snapping override after line session exists', () => {
		const controller = new DrawingController();

		controller.setTool('line');
		controller.setDisableAllSnap(true);
		expect(controller.getDisableAllSnap()).toBe(true);

		controller.setTool('rect');
		controller.setTool('line');

		expect(controller.getDisableAllSnap()).toBe(true);
	});

	it('applies shape=round(shortSide*0.5%) and line/arrow=round(shortSide*1%) defaults on first use', () => {
		const controller = new DrawingController();
		controller.setImageContext('width-defaults.png', 2000, 1200);
		const expectedShape = Math.max(1, Math.round(1200 * 0.005));
		const expectedLineArrow = Math.max(1, Math.round(1200 * 0.01));

		controller.setWidthManual(17);
		controller.setTool('rect');
		expect(controller.strokeWidth).toBe(expectedShape);

		controller.setWidthManual(11);
		controller.setTool('ellipse');
		expect(controller.strokeWidth).toBe(expectedShape);

		controller.setWidthManual(9);
		controller.setTool('polygon');
		expect(controller.strokeWidth).toBe(expectedShape);

		controller.setWidthManual(7);
		controller.setTool('line');
		expect(controller.strokeWidth).toBe(expectedLineArrow);

		controller.setWidthManual(5);
		controller.setTool('arrow');
		expect(controller.strokeWidth).toBe(expectedLineArrow);
	});

	it('restores saved geometry width per image and falls back to round(shortSide*1%) on new image', () => {
		const controller = new DrawingController();
		controller.setImageContext('image-a.png', 2000, 1200);
		const expected = Math.max(1, Math.round(1200 * 0.01));

		controller.setTool('line');
		expect(controller.strokeWidth).toBe(expected);

		controller.setWidthManual(8);
		controller.setImageContext('image-b.png', 2000, 1200);
		expect(controller.strokeWidth).toBe(expected);

		controller.setImageContext('image-a.png', 2000, 1200);
		expect(controller.strokeWidth).toBe(8);
	});

	it('adding an anchor keeps one line object and upgrades it into a path-backed line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [line('line-1', 0.2, 0.2, 0.8, 0.2)];

		expect(controller.insertAnchorOnItemAtPoint('line-1', { x: 0.5, y: 0.2 })).toBe(true);
		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(1);
		expect(controller.selectedItemIds).toEqual(['line-1']);

		const upgraded = controller.getItemById('line-1');
		expect(upgraded?.type).toBe('line');
		if (!upgraded || upgraded.type !== 'line') return;
		expect(upgraded.points).toEqual([
			{ x: 0.2, y: 0.2 },
			{ x: 0.5, y: 0.2 },
			{ x: 0.8, y: 0.2 }
		]);
		expect(upgraded.x1).toBeCloseTo(0.2, 4);
		expect(upgraded.x2).toBeCloseTo(0.8, 4);
	});
});

describe('drawing controller area selection rules', () => {
	function createAreaSelection(controller: DrawingController, start = { x: 0.2, y: 0.2 }, end = { x: 0.8, y: 0.8 }) {
		controller.setEnabled(true);
		controller.setTool('select-area');
		controller.beginDraw(start);
		controller.updateDraw(end);
		controller.commitDraw();
	}

	function createRect(controller: DrawingController, start = { x: 0.3, y: 0.3 }, end = { x: 0.45, y: 0.45 }) {
		controller.setTool('rect');
		controller.beginDraw(start);
		controller.updateDraw(end);
		controller.commitDraw();
	}

	it('clears active area when draw mode is disabled (session-only policy)', () => {
		const controller = new DrawingController();
		createAreaSelection(controller);

		expect(controller.areaSelectionBounds).not.toBeNull();
		expect(controller.selectionAreaSelected).toBe(true);

		controller.setEnabled(false);

		expect(controller.areaSelectionBounds).toBeNull();
		expect(controller.selectionAreaSelected).toBe(false);
	});

	it('uses ellipse geometry for inside/outside interaction in move tool area transform', () => {
		const controller = new DrawingController();
		controller.setAreaSelectionMode('ellipse');
		createAreaSelection(controller);
		controller.setTool('move');

		controller.beginDraw({ x: 0.5, y: 0.5 });
		expect(controller.selectionInteraction.mode).toBe('move-area');
		controller.cancelDraw();

		controller.beginDraw({ x: 0.1, y: 0.1 });
		expect(controller.selectionInteraction.mode).toBe('none');
	});

	it('clicking outside area deactivates but keeps area bounds', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 });

		expect(controller.areaSelectionBounds).not.toBeNull();
		expect(controller.selectionAreaSelected).toBe(true);

		controller.beginDraw({ x: 0.05, y: 0.05 });
		controller.commitDraw();

		expect(controller.areaSelectionBounds).not.toBeNull();
		expect(controller.selectionAreaSelected).toBe(false);
	});

	it('select-area drag from inside existing area creates another area instead of moving old one', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.5, y: 0.5 });

		controller.setTool('select-area');
		controller.beginDraw({ x: 0.3, y: 0.3 });
		expect(controller.selectionInteraction.mode).toBe('marquee');
		controller.updateDraw({ x: 0.85, y: 0.85 });
		controller.commitDraw();

		expect(controller.areaSelectionBounds).not.toBeNull();
		if (controller.areaSelectionBounds) {
			expect(controller.areaSelectionBounds.minX).toBeCloseTo(0.3, 4);
			expect(controller.areaSelectionBounds.minY).toBeCloseTo(0.3, 4);
			expect(controller.areaSelectionBounds.maxX).toBeCloseTo(0.85, 4);
			expect(controller.areaSelectionBounds.maxY).toBeCloseTo(0.85, 4);
		}
	});

	it('creating a second area replaces the first area by default', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 });

		controller.setTool('select-area');
		controller.beginDraw({ x: 0.7, y: 0.7 });
		controller.updateDraw({ x: 0.9, y: 0.9 });
		controller.commitDraw();

		expect(controller.areaSelectionBounds).not.toBeNull();
		if (controller.areaSelectionBounds) {
			expect(controller.areaSelectionBounds.minX).toBeCloseTo(0.7, 4);
			expect(controller.areaSelectionBounds.minY).toBeCloseTo(0.7, 4);
			expect(controller.areaSelectionBounds.maxX).toBeCloseTo(0.9, 4);
			expect(controller.areaSelectionBounds.maxY).toBeCloseTo(0.9, 4);
		}
	});

	it('shift-drag adds disjoint area islands to one active area selection', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 });

		controller.setTool('select-area');
		controller.beginDraw({ x: 0.7, y: 0.7 }, { shift: true });
		controller.updateDraw({ x: 0.9, y: 0.9 }, { shift: true });
		controller.commitDraw();

		expect(controller.activeAreaSelection).not.toBeNull();
		expect(controller.activeAreaSelection?.parts.length).toBe(2);
		expect(controller.areaSelectionBounds?.minX).toBeCloseTo(0.1, 4);
		expect(controller.areaSelectionBounds?.minY).toBeCloseTo(0.1, 4);
		expect(controller.areaSelectionBounds?.maxX).toBeCloseTo(0.9, 4);
		expect(controller.areaSelectionBounds?.maxY).toBeCloseTo(0.9, 4);
	});

	it('alt-drag subtract removes covered area from the active multipart mask', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 });

		controller.setTool('select-area');
		controller.beginDraw({ x: 0.4, y: 0.4 }, { alt: true });
		controller.updateDraw({ x: 0.6, y: 0.6 }, { alt: true });
		controller.commitDraw();

		expect(controller.activeAreaSelection).not.toBeNull();
		expect((controller.activeAreaSelection?.parts.length ?? 0)).toBeGreaterThan(1);

		controller.setTool('clone');
		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.5, y: 0.5 }); // destination in subtracted center
		controller.commitDraw();

		expect(controller.items.length).toBe(0);
	});

	it('shift+alt-drag intersects with existing area selection', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 });

		controller.setTool('select-area');
		controller.beginDraw({ x: 0.5, y: 0.5 }, { shift: true, alt: true });
		controller.updateDraw({ x: 0.95, y: 0.95 }, { shift: true, alt: true });
		controller.commitDraw();

		expect(controller.areaSelectionBounds).not.toBeNull();
		if (controller.areaSelectionBounds) {
			expect(controller.areaSelectionBounds.minX).toBeCloseTo(0.5, 4);
			expect(controller.areaSelectionBounds.minY).toBeCloseTo(0.5, 4);
			expect(controller.areaSelectionBounds.maxX).toBeCloseTo(0.8, 4);
			expect(controller.areaSelectionBounds.maxY).toBeCloseTo(0.8, 4);
		}
	});

	it('switching to object select and clicking canvas keeps area bounds', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 });

		controller.setTool('select');
		controller.beginDraw({ x: 0.05, y: 0.05 });
		controller.commitDraw();

		expect(controller.areaSelectionBounds).not.toBeNull();
		expect(controller.selectionAreaSelected).toBe(false);
	});

	it('line tool clicks inside area start move-area interaction', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 });

		controller.setTool('line');
		controller.beginDraw({ x: 0.4, y: 0.4 });

		expect(controller.selectionInteraction.mode).toBe('move-area');
		expect(controller.selectionAreaSelected).toBe(true);
	});

	it('line tool still prioritizes object hit over area interaction', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		createRect(controller, { x: 0.3, y: 0.3 }, { x: 0.45, y: 0.45 });
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 });

		controller.setTool('line');
		controller.beginDraw({ x: 0.35, y: 0.35 });

		expect(controller.selectionInteraction.mode).toBe('move');
		expect(controller.selectedItemIds.length).toBe(1);
	});

	it('select-area tool still prioritizes object hit over area interaction', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		createRect(controller, { x: 0.3, y: 0.3 }, { x: 0.45, y: 0.45 });
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 });

		controller.setTool('select-area');
		controller.beginDraw({ x: 0.35, y: 0.35 });

		expect(controller.selectionInteraction.mode).toBe('move');
		expect(controller.selectedItemIds.length).toBe(1);
		expect(controller.selectionAreaSelected).toBe(false);
	});

	it('gradient drag clips to active area bounds', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.25, y: 0.25 }, { x: 0.55, y: 0.55 });

		controller.setTool('fill-bucket');
		controller.setFillMode('gradient');
		controller.beginDraw({ x: 0.3, y: 0.3 });

		expect(controller.draftItem?.type).toBe('gradient');
		if (controller.draftItem?.type === 'gradient') {
			expect(controller.draftItem.clip).toBeDefined();
			expect(controller.draftItem.clip?.x).toBeCloseTo(0.25, 4);
			expect(controller.draftItem.clip?.y).toBeCloseTo(0.25, 4);
			expect(controller.draftItem.clip?.w).toBeCloseTo(0.3, 4);
			expect(controller.draftItem.clip?.h).toBeCloseTo(0.3, 4);
		}
	});

	it('clips clone effect to active area by dropping out-of-area destination commits', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.4, y: 0.4 });

		controller.setTool('clone');
		controller.beginDraw({ x: 0.3, y: 0.3 });
		controller.updateDraw({ x: 0.9, y: 0.9 });
		controller.commitDraw();

		expect(controller.items.length).toBe(0);
	});

	it('clips smudge effect points to active area bounds', () => {
		const controller = new DrawingController();
		createAreaSelection(controller, { x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 });

		controller.setTool('smudge');
		controller.beginDraw({ x: 0.3, y: 0.3 });
		controller.updateDraw({ x: 0.5, y: 0.5 });
		controller.updateDraw({ x: 0.95, y: 0.95 });
		controller.commitDraw();

		expect(controller.items.length).toBe(1);
		const smudge = controller.items[0];
		expect(smudge.type).toBe('smudge-stroke');
		if (smudge.type === 'smudge-stroke') {
			expect(smudge.points.length).toBeGreaterThanOrEqual(2);
			for (const p of smudge.points) {
				expect(p.x).toBeGreaterThanOrEqual(0.2);
				expect(p.x).toBeLessThanOrEqual(0.8);
				expect(p.y).toBeGreaterThanOrEqual(0.2);
				expect(p.y).toBeLessThanOrEqual(0.8);
			}
		}
	});
});

describe('drawing controller chained line edge anchoring', () => {
	it('anchors line2 start exactly at line1 endpoint with canonical centerline geometry', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('edge-anchor-line2.png', 100, 100);
		controller.setTool('line');
		controller.setWidthManual(20);

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.7 });

		expect(controller.draftItem?.type).toBe('line');
		if (controller.draftItem?.type !== 'line') return;

		expect(controller.draftItem.x1).toBeCloseTo(0.8, 4);
		expect(controller.draftItem.y1).toBeCloseTo(0.2, 4);
		expect(controller.draftItem.x2).toBeCloseTo(0.8, 4);
		expect(controller.draftItem.y2).toBeCloseTo(0.7, 4);
	});

	it('anchors line3 start exactly at line2 endpoint without width-derived shift', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('edge-anchor-line3.png', 100, 100);
		controller.setTool('line');
		controller.setWidthManual(20);

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.7 });
		controller.commitDraw();

		const line2 = controller.selectedItem;
		expect(line2?.type).toBe('line');
		if (!line2 || line2.type !== 'line') return;

		controller.beginDraw({ x: line2.x2, y: line2.y2 });
		controller.updateDraw({ x: 0.2, y: line2.y2 });

		expect(controller.draftItem?.type).toBe('line');
		if (controller.draftItem?.type !== 'line') return;

		expect(controller.draftItem.x1).toBeCloseTo(line2.x2, 4);
		expect(controller.draftItem.y1).toBeCloseTo(line2.y2, 4);
		expect(controller.draftItem.x2).toBeCloseTo(0.2, 4);
		expect(controller.draftItem.y2).toBeCloseTo(line2.y2, 4);
	});

	it('anchors line4 start exactly at line3 endpoint without width-derived shift', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('edge-anchor-line4.png', 100, 100);
		controller.setTool('line');
		controller.setWidthManual(20);

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.7 });
		controller.commitDraw();

		const line2 = controller.selectedItem;
		expect(line2?.type).toBe('line');
		if (!line2 || line2.type !== 'line') return;

		controller.beginDraw({ x: line2.x2, y: line2.y2 });
		controller.updateDraw({ x: 0.2, y: line2.y2 });
		controller.commitDraw();

		const line3 = controller.selectedItem;
		expect(line3?.type).toBe('line');
		if (!line3 || line3.type !== 'line') return;

		controller.beginDraw({ x: line3.x2, y: line3.y2 });
		controller.updateDraw({ x: line3.x2, y: 0.2 });

		expect(controller.draftItem?.type).toBe('line');
		if (controller.draftItem?.type !== 'line') return;

		expect(controller.draftItem.x1).toBeCloseTo(line3.x2, 4);
		expect(controller.draftItem.y1).toBeCloseTo(line3.y2, 4);
		expect(controller.draftItem.x2).toBeCloseTo(line3.x2, 4);
		expect(controller.draftItem.y2).toBeCloseTo(0.2, 4);
	});

	it('keeps canonical line2 endpoint anchoring stable at 2x display scale', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('edge-anchor-zoom2x.png', 100, 100);
		controller.displayW = 200;
		controller.displayH = 200;
		controller.setTool('line');
		controller.setWidthManual(20);

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.7 });

		expect(controller.draftItem?.type).toBe('line');
		if (controller.draftItem?.type !== 'line') return;

		expect(controller.draftItem.x1).toBeCloseTo(0.8, 4);
		expect(controller.draftItem.y1).toBeCloseTo(0.2, 4);
		expect(controller.draftItem.x2).toBeCloseTo(0.8, 4);
		expect(controller.draftItem.y2).toBeCloseTo(0.7, 4);
	});
});

describe('drawing controller node-aware line offset', () => {
	it('miter-adjusts offset endpoint at connected polyline corner', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('offset-node-corner.png', 100, 100);
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.7 });
		controller.commitDraw();

		controller.setTool('offset');
		controller.setOffsetDistancePx(10, { persist: false });
		controller.beginDraw({ x: 0.5, y: 0.2 });

		expect(controller.draftItem?.type).toBe('line');
		if (controller.draftItem?.type !== 'line') return;

		expect(controller.draftItem.x1).toBeCloseTo(0.2, 3);
		expect(controller.draftItem.y1).toBeCloseTo(0.3, 3);
		expect(controller.draftItem.x2).toBeCloseTo(0.7, 3);
		expect(controller.draftItem.y2).toBeCloseTo(0.3, 3);
		expect(controller.draftItem.x2).not.toBeCloseTo(0.8, 3);
	});

	it('keeps isolated line offset as parallel translation', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('offset-isolated-line.png', 100, 100);
		controller.setTool('line');

		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.2 });
		controller.commitDraw();

		controller.setTool('offset');
		controller.setOffsetDistancePx(10, { persist: false });
		controller.beginDraw({ x: 0.5, y: 0.2 });

		expect(controller.draftItem?.type).toBe('line');
		if (controller.draftItem?.type !== 'line') return;

		expect(controller.draftItem.x1).toBeCloseTo(0.2, 3);
		expect(controller.draftItem.y1).toBeCloseTo(0.3, 3);
		expect(controller.draftItem.x2).toBeCloseTo(0.8, 3);
		expect(controller.draftItem.y2).toBeCloseTo(0.3, 3);
	});
});

describe('drawing controller edit-plane runtime gating (UCV2-13)', () => {
	function createRectOnScreen(controller: DrawingController, start = { x: 0.2, y: 0.2 }, end = { x: 0.45, y: 0.45 }) {
		controller.setActiveEditPlane('screen');
		controller.setTool('rect');
		controller.beginDraw(start);
		controller.updateDraw(end);
		controller.commitDraw();
	}

	it('blocks draw lifecycle commit off-screen and restores normal draw when switched back to screen', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setTool('line');
		controller.setActiveEditPlane('screen');

		controller.beginDraw({ x: 0.1, y: 0.1 });
		controller.updateDraw({ x: 0.8, y: 0.8 });
		expect(controller.draftItem?.type).toBe('line');

		controller.setActiveEditPlane('world-xy');
		controller.updateDraw({ x: 0.9, y: 0.9 });
		controller.commitDraw();

		expect(controller.items.length).toBe(0);
		expect(controller.draftItem).toBeNull();
		expect(controller.isDrawing).toBe(false);

		controller.setActiveEditPlane('screen');
		controller.beginDraw({ x: 0.1, y: 0.1 });
		controller.updateDraw({ x: 0.8, y: 0.8 });
		controller.commitDraw();

		expect(controller.items.length).toBe(1);
		expect(controller.items[0]?.type).toBe('line');
	});

	it('keeps selection/read interactions available in non-screen planes', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		createRectOnScreen(controller);

		const rect = controller.items[0];
		expect(rect?.type).toBe('rect');
		if (!rect || rect.type !== 'rect') return;

		controller.setTool('select');
		controller.setActiveEditPlane('world-xz');

		const interacted = controller.beginSelectionInteraction({ x: 0.3, y: 0.3 });
		expect(interacted).toBe(true);
		expect(controller.selectedItemIds).toEqual([rect.id]);
		expect(controller.selectionInteraction.mode).toBe('none');
	});

	it('stops selection move mutation safely when switching from screen to non-screen mid-flow, then allows move again on screen', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		createRectOnScreen(controller, { x: 0.2, y: 0.2 }, { x: 0.35, y: 0.35 });
		controller.setTool('select');

		const before = controller.items[0];
		expect(before?.type).toBe('rect');
		if (!before || before.type !== 'rect') return;

		controller.setActiveEditPlane('screen');
		expect(controller.beginSelectionInteraction({ x: 0.25, y: 0.25 })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('move');

		controller.setActiveEditPlane('world-yz');
		controller.updateSelectionInteraction({ x: 0.55, y: 0.55 });
		controller.endSelectionInteraction();

		const blocked = controller.items.find((it) => it.id === before.id);
		expect(blocked?.type).toBe('rect');
		if (!blocked || blocked.type !== 'rect') return;
		expect(blocked.x).toBeCloseTo(before.x, 6);
		expect(blocked.y).toBeCloseTo(before.y, 6);

		controller.setActiveEditPlane('screen');
		expect(controller.beginSelectionInteraction({ x: 0.25, y: 0.25 })).toBe(true);
		controller.updateSelectionInteraction({ x: 0.55, y: 0.55 });
		controller.endSelectionInteraction();

		const moved = controller.items.find((it) => it.id === before.id);
		expect(moved?.type).toBe('rect');
		if (!moved || moved.type !== 'rect') return;
		expect(moved.x).not.toBeCloseTo(before.x, 6);
		expect(moved.y).not.toBeCloseTo(before.y, 6);
	});

	it('allows rectangle corner and edge handles directly in select mode', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('rect-standard-handles.png', 100, 100);
		createRectOnScreen(controller, { x: 0.2, y: 0.2 }, { x: 0.4, y: 0.4 });
		controller.setTool('select');

		const rect = controller.items[0];
		expect(rect?.type).toBe('rect');
		if (!rect || rect.type !== 'rect') return;

		controller.selectItemById(rect.id);
		const handles = getSelectionHandles(rect, 1200, 1200);
		const topHandle = handles.find((handle) => handle.key === 'top');
		const cornerHandle = handles.find((handle) => handle.key === 'nw');
		expect(topHandle).toBeTruthy();
		expect(cornerHandle).toBeTruthy();
		if (!topHandle || !cornerHandle) return;

		expect(controller.beginSelectionInteraction({ x: topHandle.x, y: topHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('top');
		controller.endSelectionInteraction();

		expect(controller.beginSelectionInteraction({ x: cornerHandle.x, y: cornerHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('nw');
	});

	it('allows rectangle rotate handle directly in select mode', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('rect-rotate-handle.png', 100, 100);
		createRectOnScreen(controller, { x: 0.25, y: 0.25 }, { x: 0.5, y: 0.45 });
		controller.setTool('select');

		const rect = controller.items[0];
		expect(rect?.type).toBe('rect');
		if (!rect || rect.type !== 'rect') return;

		controller.selectItemById(rect.id);
		const rotateHandle = getSelectionHandles(rect, 1200, 1200).find((handle) => handle.key === 'rotate');
		expect(rotateHandle).toBeTruthy();
		if (!rotateHandle) return;

		expect(controller.beginSelectionInteraction({ x: rotateHandle.x, y: rotateHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('rotate');
	});

	it('allows bezier endpoints and control handles directly in select mode', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('bezier-select-handles.png', 100, 100);
		controller.items = [
			{
				id: 'bezier-1',
				type: 'bezier',
				color: '#111111',
				width: 2,
				opacity: 1,
				createdAt: 1,
				x1: 0.2,
				y1: 0.7,
				cp1x: 0.35,
				cp1y: 0.2,
				cp2x: 0.65,
				cp2y: 0.8,
				x2: 0.8,
				y2: 0.3
			}
		];
		controller.setTool('select');
		controller.selectItemById('bezier-1');

		const handles = getSelectionHandles(controller.selectedItem!, 1200, 1200);
		expect(handles.map((handle) => handle.key)).toEqual(['start', 'cp1', 'cp2', 'end']);
		const cp1Handle = handles.find((handle) => handle.key === 'cp1');
		const endHandle = handles.find((handle) => handle.key === 'end');
		expect(cp1Handle).toBeTruthy();
		expect(endHandle).toBeTruthy();
		if (!cp1Handle || !endHandle) return;

		expect(controller.beginSelectionInteraction({ x: cp1Handle.x, y: cp1Handle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('cp1');
		controller.endSelectionInteraction();

		expect(controller.beginSelectionInteraction({ x: endHandle.x, y: endHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('end');
	});

	it('allows arc endpoints and curve control directly in select mode', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('arc-select-handles.png', 100, 100);
		controller.items = [
			{
				id: 'arc-1',
				type: 'arc',
				color: '#111111',
				width: 2,
				opacity: 1,
				createdAt: 1,
				cx: 0.5,
				cy: 0.65,
				rx: 0.22,
				ry: 0.18,
				startAngle: 180,
				endAngle: 0
			}
		];
		controller.setTool('select');
		controller.selectItemById('arc-1');

		const handles = getSelectionHandles(controller.selectedItem!, 1200, 1200);
		expect(handles.map((handle) => handle.key)).toEqual(['start', 'control', 'end']);
		const controlHandle = handles.find((handle) => handle.key === 'control');
		const startHandle = handles.find((handle) => handle.key === 'start');
		expect(controlHandle).toBeTruthy();
		expect(startHandle).toBeTruthy();
		if (!controlHandle || !startHandle) return;

		expect(controller.beginSelectionInteraction({ x: controlHandle.x, y: controlHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('control');
		controller.endSelectionInteraction();

		expect(controller.beginSelectionInteraction({ x: startHandle.x, y: startHandle.y })).toBe(true);
		expect(controller.selectionInteraction.mode).toBe('handle');
		if (controller.selectionInteraction.mode === 'handle') expect(controller.selectionInteraction.handle).toBe('start');
	});

	it('keeps arc control handle free from grid snapping while editing', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('arc-free-control-grid.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.gridSnapEnabled = true;
		controller.setGridSize(10);
		controller.setGridSnapDistance(99);
		controller.items = [
			{
				id: 'arc-free-control',
				type: 'arc',
				color: '#111111',
				width: 2,
				opacity: 1,
				createdAt: 1,
				cx: 0.5,
				cy: 0.55,
				rx: 0.2,
				ry: 0.1,
				startAngle: 180,
				endAngle: 0
			}
		];
		controller.setTool('select');
		controller.selectItemById('arc-free-control');

		const controlHandle = getSelectionHandles(controller.selectedItem!, 1200, 1200).find((handle) => handle.key === 'control');
		expect(controlHandle).toBeTruthy();
		if (!controlHandle) return;

		expect(controller.beginSelectionInteraction({ x: controlHandle.x, y: controlHandle.y })).toBe(true);
		controller.updateSelectionInteraction({ x: 0.53, y: 0.47 });
		controller.endSelectionInteraction();

		const next = controller.getItemById('arc-free-control');
		expect(next?.type).toBe('arc');
		if (!next || next.type !== 'arc') return;
		expect(next.controlX).toBeCloseTo(0.53, 4);
		expect(next.controlY).toBeCloseTo(0.47, 4);
	});

	it('keeps arc drafting free from begin/update grid presnap', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('arc-free-draft.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.gridSnapEnabled = true;
		controller.setGridSize(10);
		controller.setGridSnapDistance(99);
		controller.setTool('arc');

		controller.beginDraw({ x: 0.23, y: 0.61 });
		controller.updateDraw({ x: 0.57, y: 0.49 });

		expect(controller.draftItem?.type).toBe('arc');
		if (!controller.draftItem || controller.draftItem.type !== 'arc') return;
		expect(controller.draftItem.cx).toBeCloseTo(0.23, 4);
		expect(controller.draftItem.cy).toBeCloseTo(0.61, 4);
		expect(controller.draftItem.controlX).toBeCloseTo(0.57, 4);
		expect(controller.draftItem.controlY).toBeCloseTo(0.49, 4);
	});

	it('blocks direct mutators off-screen and restores them on screen', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		createRectOnScreen(controller);

		const rect = controller.items[0];
		expect(rect?.type).toBe('rect');
		if (!rect || rect.type !== 'rect') return;

		controller.selectedItemIds = [rect.id];
		const before = { color: rect.color, opacity: rect.opacity, width: rect.width };

		controller.setActiveEditPlane('world-xy');
		controller.setStrokeColor('#ff0000');
		controller.setOpacity(0.25);
		controller.setWidthManual(12);

		const blocked = controller.items.find((it) => it.id === rect.id);
		expect(blocked?.type).toBe('rect');
		if (!blocked || blocked.type !== 'rect') return;
		expect(blocked.color).toBe(before.color);
		expect(blocked.opacity).toBe(before.opacity);
		expect(blocked.width).toBe(before.width);

		controller.setActiveEditPlane('screen');
		controller.setStrokeColor('#ff0000');
		controller.setOpacity(0.25);
		controller.setWidthManual(12);

		const restored = controller.items.find((it) => it.id === rect.id);
		expect(restored?.type).toBe('rect');
		if (!restored || restored.type !== 'rect') return;
		expect(restored.color).toBe('#ff0000');
		expect(restored.opacity).toBeCloseTo(0.25, 4);
		expect(restored.width).toBe(12);
	});

	it('blocks layer/document mutation APIs off-screen and allows them on screen', () => {
		const controller = new DrawingController();
		const initialLayerName = controller.layers[0]?.name;
		const initialLayerVisible = controller.layers[0]?.visible;
		const initialLayerLock = controller.layers[0]?.locked;
		const initialLayerCount = controller.layers.length;
		const activeId = controller.activeLayerId;

		controller.setActiveEditPlane('world-xy');

		expect(controller.addLayer('Blocked Layer')).toBe(activeId);
		expect(controller.layers.length).toBe(initialLayerCount);

		expect(controller.removeLayer(activeId)).toBe(false);
		controller.renameLayer(activeId, 'Renamed Offscreen');
		controller.toggleLayerVisibility(activeId);
		controller.toggleLayerLock(activeId);
		controller.setLayerLockMode(activeId, 'full');
		controller.reorderLayer(activeId, 0);
		expect(controller.moveItemsToLayer(['missing-item'], activeId)).toBe(false);
		expect(controller.duplicateLayer(activeId)).toBeNull();
		expect(controller.mergeLayers([activeId], activeId)).toBe(false);
		controller.flattenAllLayers();
		expect(controller.mergeActiveLayerDown()).toBe(false);

		expect(controller.layers[0]?.name).toBe(initialLayerName);
		expect(controller.layers[0]?.visible).toBe(initialLayerVisible);
		expect(controller.layers[0]?.locked).toBe(initialLayerLock);
		expect(controller.layers.length).toBe(initialLayerCount);

		controller.setActiveEditPlane('screen');
		const newLayerId = controller.addLayer('Allowed Layer');
		expect(newLayerId).not.toBe(activeId);
		expect(controller.layers.length).toBe(initialLayerCount + 1);
	});
});

describe('drawing controller object/line click selection routing', () => {
	function line(id: string, x1: number, y1: number, x2: number, y2: number) {
		return { id, type: 'line' as const, color: '#111111', width: 2, opacity: 1, createdAt: Date.now(), x1, y1, x2, y2 };
	}

	function seedRectangleObject(controller: DrawingController) {
		controller.setEnabled(true);
		controller.setTool('rect');
		controller.beginDraw({ x: 0.2, y: 0.2 });
		controller.updateDraw({ x: 0.5, y: 0.45 });
		controller.commitDraw();
		const rectId = controller.selectedItemIds[0] ?? null;
		controller.selectedItemIds = [];
		controller.selectionInteraction = { mode: 'none' };
		return rectId;
	}

	function seedStraightWall(controller: DrawingController) {
		controller.setEnabled(true);
		controller.items = [
			line('w-1', 0.2, 0.2, 0.5, 0.2),
			line('w-2', 0.5, 0.2, 0.8, 0.2),
			line('w-3', 0.5, 0.2, 0.5, 0.5)
		];
	}

	function seedRoomWithBorder(controller: DrawingController) {
		controller.setEnabled(true);
		controller.items = [
			line('room-e1', 0.2, 0.2, 0.8, 0.2),
			line('room-e2', 0.8, 0.2, 0.8, 0.8),
			line('room-e3', 0.8, 0.8, 0.2, 0.8),
			line('room-e4', 0.2, 0.8, 0.2, 0.2),
			{
				id: 'room-face',
				type: 'polygon',
				color: '#1f2937',
				width: 2,
				opacity: 1,
				createdAt: Date.now(),
				cx: 0.5,
				cy: 0.5,
				r: 0.3,
				sides: 4,
				rotation: 0,
				points: [
					{ x: 0.2, y: 0.2 },
					{ x: 0.8, y: 0.2 },
					{ x: 0.8, y: 0.8 },
					{ x: 0.2, y: 0.8 }
				],
				cornerRadius: 0,
				filled: true,
				fillColor: '#cbd5e1',
				dash: 'solid'
			}
		];
	}

	function seedRoomWithBorderAndInteriorLineTop(controller: DrawingController) {
		seedRoomWithBorder(controller);
		controller.items = [
			...controller.items,
			line('room-mid', 0.3, 0.5, 0.7, 0.5)
		];
	}

	function seedJoinedBCWalls(controller: DrawingController) {
		controller.setEnabled(true);
		controller.items = [
			line('B1', 0.1, 0.2, 0.4, 0.2),
			line('C1', 0.4, 0.2, 0.7, 0.2),
			line('C2', 0.7, 0.2, 0.7, 0.8),
			line('C3', 0.7, 0.8, 0.4, 0.8),
			line('B3', 0.4, 0.8, 0.1, 0.8),
			line('B4', 0.1, 0.8, 0.1, 0.2),
			line('B2/C4', 0.4, 0.2, 0.4, 0.8)
		];
	}

	function seedJoinedBCRoomFaces(controller: DrawingController) {
		seedJoinedBCWalls(controller);
		controller.items = [
			...controller.items,
			{
				id: 'room-B-face',
				type: 'polygon',
				color: '#1f2937',
				width: 2,
				opacity: 1,
				createdAt: Date.now(),
				cx: 0.25,
				cy: 0.5,
				r: 0.3,
				sides: 4,
				rotation: 0,
				points: [
					{ x: 0.1, y: 0.2 },
					{ x: 0.4, y: 0.2 },
					{ x: 0.4, y: 0.8 },
					{ x: 0.1, y: 0.8 }
				],
				cornerRadius: 0,
				filled: true,
				fillColor: '#bfdbfe',
				dash: 'solid'
			},
			{
				id: 'room-C-face',
				type: 'polygon',
				color: '#1f2937',
				width: 2,
				opacity: 1,
				createdAt: Date.now(),
				cx: 0.55,
				cy: 0.5,
				r: 0.3,
				sides: 4,
				rotation: 0,
				points: [
					{ x: 0.4, y: 0.2 },
					{ x: 0.7, y: 0.2 },
					{ x: 0.7, y: 0.8 },
					{ x: 0.4, y: 0.8 }
				],
				cornerRadius: 0,
				filled: true,
				fillColor: '#bfdbfe',
				dash: 'solid'
			}
		];
	}

	it('object select single-click edge selects one edge (piece)', () => {
		const controller = new DrawingController();
		seedStraightWall(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.35, y: 0.2 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual(['w-1']);
	});

	it('object select single-click border edge still selects edge when room face is top-most', () => {
		const controller = new DrawingController();
		seedRoomWithBorder(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.5, y: 0.2 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual(['room-e1']);
	});

	it('object select single-click inside room prefers room face over interior line overlap', () => {
		const controller = new DrawingController();
		seedRoomWithBorderAndInteriorLineTop(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual(['room-face']);
	});

	it('object select double-click edge selects straight wall only (part)', () => {
		const controller = new DrawingController();
		seedStraightWall(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.35, y: 0.2 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('w-1');
		expect(controller.selectedItemIds).toContain('w-2');
		expect(controller.selectedItemIds).not.toContain('w-3');
	});

	it('object select double-click B1 selects B1 + C1 straight top wall', () => {
		const controller = new DrawingController();
		seedJoinedBCWalls(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.2 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('C1');
	});

	it('object select double-click B3 selects B3 + C3 straight bottom wall', () => {
		const controller = new DrawingController();
		seedJoinedBCWalls(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.8 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('B3');
		expect(controller.selectedItemIds).toContain('C3');
	});

	it('object select double-click B2/C4 selects only middle join wall', () => {
		const controller = new DrawingController();
		seedJoinedBCWalls(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.4, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual(['B2/C4']);
	});

	it('object select double-click B4 selects only B4', () => {
		const controller = new DrawingController();
		seedJoinedBCWalls(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.1, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual(['B4']);
	});

	it('object select double-click C2 selects only C2', () => {
		const controller = new DrawingController();
		seedJoinedBCWalls(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.7, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual(['C2']);
	});

	it('object select double-click inside B face selects B+C faces and all outer border edges', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(8);
		expect(controller.selectedItemIds).toContain('room-B-face');
		expect(controller.selectedItemIds).toContain('room-C-face');
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('C1');
		expect(controller.selectedItemIds).toContain('C2');
		expect(controller.selectedItemIds).toContain('C3');
		expect(controller.selectedItemIds).toContain('B3');
		expect(controller.selectedItemIds).toContain('B4');
		expect(controller.selectedItemIds).not.toContain('B2/C4');
	});

	it('object select shift-click keeps additive single-edge behavior for B1 then C1', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.2 }, { clickCount: 1 });
		expect(controller.selectedItemIds).toEqual(['B1']);

		controller.beginDraw({ x: 0.55, y: 0.2 }, { clickCount: 1, shift: true });
		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('C1');
	});

	it('object select shift-click on B2 adds only B2 (no B3/B4 expansion)', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.2 }, { clickCount: 1 });
		expect(controller.selectedItemIds).toEqual(['B1']);

		controller.beginDraw({ x: 0.4, y: 0.5 }, { clickCount: 1, shift: true });
		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('B2/C4');
		expect(controller.selectedItemIds).not.toContain('B3');
		expect(controller.selectedItemIds).not.toContain('B4');
	});

	it('object select shift-click with clickCount=2 on B2 still adds only B2', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.2 }, { clickCount: 1 });
		expect(controller.selectedItemIds).toEqual(['B1']);

		controller.beginDraw({ x: 0.4, y: 0.5 }, { clickCount: 2, shift: true });
		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('B2/C4');
		expect(controller.selectedItemIds).not.toContain('B3');
		expect(controller.selectedItemIds).not.toContain('B4');
	});

	it('object select shift-click on B face interior does not expand when edge selection exists', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.25, y: 0.2 }, { clickCount: 1 });
		expect(controller.selectedItemIds).toEqual(['B1']);

		controller.beginDraw({ x: 0.25, y: 0.5 }, { clickCount: 1, shift: true });
		expect(controller.selectedItemIds).toEqual(['B1']);
		expect(controller.selectedItemIds).not.toContain('B2/C4');
		expect(controller.selectedItemIds).not.toContain('B3');
		expect(controller.selectedItemIds).not.toContain('B4');
	});

	it('object select double-click inside room selects room + border edges (part)', () => {
		const controller = new DrawingController();
		seedRoomWithBorder(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(5);
		expect(controller.selectedItemIds).toContain('room-face');
		expect(controller.selectedItemIds).toContain('room-e1');
		expect(controller.selectedItemIds).toContain('room-e2');
		expect(controller.selectedItemIds).toContain('room-e3');
		expect(controller.selectedItemIds).toContain('room-e4');
	});

	it('object select triple-click edge selects connected block', () => {
		const controller = new DrawingController();
		seedStraightWall(controller);
		controller.setTool('select');

		controller.beginDraw({ x: 0.35, y: 0.2 }, { clickCount: 3 });

		expect(controller.selectedItemIds).toHaveLength(3);
		expect(controller.selectedItemIds).toContain('w-1');
		expect(controller.selectedItemIds).toContain('w-2');
		expect(controller.selectedItemIds).toContain('w-3');
	});

	it('line tool double-click edge selects one edge (piece)', () => {
		const controller = new DrawingController();
		seedStraightWall(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.35, y: 0.2 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual(['w-1']);
	});

	it('line tool triple-click edge selects straight wall only (part, not block)', () => {
		const controller = new DrawingController();
		seedStraightWall(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.35, y: 0.2 }, { clickCount: 3 });

		expect(controller.selectedItemIds).toHaveLength(2);
		expect(controller.selectedItemIds).toContain('w-1');
		expect(controller.selectedItemIds).toContain('w-2');
		expect(controller.selectedItemIds).not.toContain('w-3');
	});

	it('line tool triple-click inside room selects room + border edges (part)', () => {
		const controller = new DrawingController();
		seedRoomWithBorder(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 3 });

		expect(controller.selectedItemIds).toHaveLength(5);
		expect(controller.selectedItemIds).toContain('room-face');
		expect(controller.selectedItemIds).toContain('room-e1');
		expect(controller.selectedItemIds).toContain('room-e2');
		expect(controller.selectedItemIds).toContain('room-e3');
		expect(controller.selectedItemIds).toContain('room-e4');
	});

	it('line tool double-click inside room prefers room face over interior line overlap', () => {
		const controller = new DrawingController();
		seedRoomWithBorderAndInteriorLineTop(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual(['room-face']);
	});

	it('line tool double-click inside B face selects B+C faces and all outer border edges', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.25, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(8);
		expect(controller.selectedItemIds).toContain('room-B-face');
		expect(controller.selectedItemIds).toContain('room-C-face');
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('C1');
		expect(controller.selectedItemIds).toContain('C2');
		expect(controller.selectedItemIds).toContain('C3');
		expect(controller.selectedItemIds).toContain('B3');
		expect(controller.selectedItemIds).toContain('B4');
		expect(controller.selectedItemIds).not.toContain('B2/C4');
	});

	it('line tool double-click inside C face also selects B+C faces and all outer border edges', () => {
		const controller = new DrawingController();
		seedJoinedBCRoomFaces(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.55, y: 0.5 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toHaveLength(8);
		expect(controller.selectedItemIds).toContain('room-B-face');
		expect(controller.selectedItemIds).toContain('room-C-face');
		expect(controller.selectedItemIds).toContain('B1');
		expect(controller.selectedItemIds).toContain('C1');
		expect(controller.selectedItemIds).toContain('C2');
		expect(controller.selectedItemIds).toContain('C3');
		expect(controller.selectedItemIds).toContain('B3');
		expect(controller.selectedItemIds).toContain('B4');
		expect(controller.selectedItemIds).not.toContain('B2/C4');
	});

	it('line tool triple-click inside room selects room + border only (excludes interior line)', () => {
		const controller = new DrawingController();
		seedRoomWithBorderAndInteriorLineTop(controller);
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 3 });

		expect(controller.selectedItemIds).toHaveLength(5);
		expect(controller.selectedItemIds).toContain('room-face');
		expect(controller.selectedItemIds).toContain('room-e1');
		expect(controller.selectedItemIds).toContain('room-e2');
		expect(controller.selectedItemIds).toContain('room-e3');
		expect(controller.selectedItemIds).toContain('room-e4');
		expect(controller.selectedItemIds).not.toContain('room-mid');
	});

	it('tape-measure single-click over a rectangle starts measuring instead of selecting the rectangle', () => {
		const controller = new DrawingController();
		const rectId = seedRectangleObject(controller);
		expect(rectId).toBeTruthy();
		if (!rectId) return;

		controller.setTool('tape-measure');
		controller.beginDraw({ x: 0.35, y: 0.3 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.selectionInteraction.mode).toBe('none');
		expect(controller.draftItem?.type).toBe('measure');
	});

	it('tape-measure double-click over a rectangle selects the rectangle instead of starting a measure draft', () => {
		const controller = new DrawingController();
		const rectId = seedRectangleObject(controller);
		expect(rectId).toBeTruthy();
		if (!rectId) return;

		controller.setTool('tape-measure');
		controller.beginDraw({ x: 0.35, y: 0.3 }, { clickCount: 2 });

		expect(controller.selectedItemIds).toEqual([rectId]);
		expect(controller.draftItem).toBeNull();
		expect(controller.selectionInteraction.mode).toBe('move');
	});

	it('measure subtool keeps first click as preview and finalizes readout without persisting a measure object', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('measure-preview-only.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;

		controller.setMeasureSubtool('measure');
		controller.beginDraw({ x: 0.2, y: 0.3 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.isDrawing).toBe(true);
		expect(controller.draftItem?.type).toBe('measure');
		expect(controller.items).toHaveLength(0);

		controller.updateDraw({ x: 0.7, y: 0.3 });
		controller.beginDraw({ x: 0.7, y: 0.3 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.isDrawing).toBe(false);
		expect(controller.items).toHaveLength(0);
		expect(controller.lastMeasureReadout).not.toBeNull();
		expect(controller.lastMeasureReadout?.subtool).toBe('measure');
		expect(controller.lastMeasureReadout?.x1).toBeCloseTo(0.2, 6);
		expect(controller.lastMeasureReadout?.x2).toBeCloseTo(0.7, 6);
	});

	it('guide-lines reuses the preview flow but commits only a guide line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('measure-guide-lines.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;

		controller.setMeasureSubtool('guide-lines');
		controller.beginDraw({ x: 0.2, y: 0.3 }, { clickCount: 1 });
		controller.commitDraw();
		controller.updateDraw({ x: 0.7, y: 0.3 });
		controller.beginDraw({ x: 0.7, y: 0.3 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.items).toHaveLength(0);
		expect(controller.guides).toEqual([{ axis: 'y', pos: 30 }]);
		expect(controller.lastMeasureReadout?.subtool).toBe('guide-lines');
	});

	it('guide-lines keeps the committed guide parallel to the clicked source edge', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('measure-guide-lines-source-edge.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [{
			id: 'base-line',
			type: 'line',
			color: '#111111',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x1: 0.4,
			y1: 0.2,
			x2: 0.4,
			y2: 0.8
		}];

		controller.setMeasureSubtool('guide-lines');
		controller.beginDraw({ x: 0.4, y: 0.5 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.draftItem?.type).toBe('measure');
		if (!controller.draftItem || controller.draftItem.type !== 'measure') return;
		expect(controller.draftItem.dimensionSourceItemId).toBe('base-line');
		expect(controller.draftItem.dimensionSourceEdgeKey).toBe('segment');

		controller.updateDraw({ x: 0.7, y: 0.5 });
		controller.beginDraw({ x: 0.7, y: 0.5 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.items).toHaveLength(1);
		expect(controller.guides).toEqual([{ axis: 'x', pos: 70 }]);
		expect(controller.lastMeasureReadout?.subtool).toBe('guide-lines');
	});

	it('guide-lines numeric preview input applies an exact perpendicular offset and commits on Enter', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('measure-guide-lines-numeric-offset.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [{
			id: 'base-line',
			type: 'line',
			color: '#111111',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x1: 0.4,
			y1: 0.2,
			x2: 0.4,
			y2: 0.8
		}];

		controller.setMeasureSubtool('guide-lines');
		controller.beginDraw({ x: 0.4, y: 0.5 }, { clickCount: 1 });
		controller.commitDraw();
		controller.updateDraw({ x: 0.7, y: 0.5 });

		expect(handleDrawingShortcut({
			key: '1',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller)).toBe(true);
		expect(handleDrawingShortcut({
			key: '5',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller)).toBe(true);

		expect(controller.draftItem?.type).toBe('measure');
		if (!controller.draftItem || controller.draftItem.type !== 'measure') return;
		expect(controller.measureNumericInput).toBe('15');
		expect(controller.draftItem.x2).toBeCloseTo(0.55, 6);
		expect(controller.draftItem.y2).toBeCloseTo(0.5, 6);

		expect(handleDrawingShortcut({
			key: 'Enter',
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {}
		} as KeyboardEvent, controller)).toBe(true);

		expect(controller.guides).toEqual([{ axis: 'x', pos: 55 }]);
		expect(controller.isDrawing).toBe(false);
	});

	it('guide-point reuses the preview flow but commits only point guides', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('measure-guide-point.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;

		controller.setMeasureSubtool('guide-point');
		controller.beginDraw({ x: 0.2, y: 0.3 }, { clickCount: 1 });
		controller.commitDraw();
		controller.updateDraw({ x: 0.7, y: 0.6 });
		controller.beginDraw({ x: 0.7, y: 0.6 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.items).toHaveLength(0);
		expect(controller.guides).toEqual([
			{ axis: 'x', pos: 70 },
			{ axis: 'y', pos: 60 }
		]);
		expect(controller.lastMeasureReadout?.subtool).toBe('guide-point');
	});

	it('active measure preview ignores double-click selection side effects and finalizes the measure instead', () => {
		const controller = new DrawingController();
		const rectId = seedRectangleObject(controller);
		expect(rectId).toBeTruthy();
		if (!rectId) return;
		controller.setImageContext('measure-double-click-preview.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;

		controller.setMeasureSubtool('measure');
		controller.beginDraw({ x: 0.2, y: 0.3 }, { clickCount: 1 });
		controller.commitDraw();
		controller.updateDraw({ x: 0.35, y: 0.3 });
		controller.beginDraw({ x: 0.35, y: 0.3 }, { clickCount: 2 });
		controller.commitDraw();

		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.items).toHaveLength(1);
		expect(controller.items[0]?.id).toBe(rectId);
		expect(controller.lastMeasureReadout?.subtool).toBe('measure');
	});

	it('auto-dimensions creates a linked 4-side dimension set plus centered size label', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('auto-dimensions-measure.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'room-1', type: 'rect', color: '#111111', width: 2, opacity: 1, createdAt: 1, x: 0.2, y: 0.25, w: 0.5, h: 0.35, filled: true, fillColor: '#ffffff' }
		];

		controller.setMeasureSubtool('auto-dimensions');
		controller.beginDraw({ x: 0.35, y: 0.4 });

		expect(controller.items).toHaveLength(6);
		expect(controller.items.filter((item) => item.type === 'measure')).toHaveLength(4);
		expect(controller.items.filter((item) => item.type === 'text')).toHaveLength(1);
		expect(controller.guides).toEqual([]);
		expect(controller.selectedItemIds).toHaveLength(5);
	});

	it('auto-dimensions pointer intent distinguishes eligible unsupported and empty clicks', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('auto-dimensions-pointer-intent.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'room-1', type: 'rect', color: '#111111', width: 2, opacity: 1, createdAt: 1, x: 0.2, y: 0.25, w: 0.5, h: 0.35, filled: true, fillColor: '#ffffff' },
			{ id: 'line-1', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.05, y1: 0.1, x2: 0.15, y2: 0.18 }
		];

		expect(controller.getAutoDimensionPointerIntentAtPoint({ x: 0.35, y: 0.4 })).toBe('eligible');
		expect(controller.getAutoDimensionPointerIntentAtPoint({ x: 0.1, y: 0.14 })).toBe('unsupported');
		expect(controller.getAutoDimensionPointerIntentAtPoint({ x: 0.9, y: 0.9 })).toBe('empty');
	});

	it('dimension subtool blocks free-start clicks when no snap point is nearby', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-snap-only-start.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;

		controller.setMeasureSubtool('dimension');
		controller.beginDraw({ x: 0.18, y: 0.18 }, { clickCount: 1 });

		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();
		expect(controller.dimensionPlacementMode).toBeNull();
		expect(controller.items.filter((item) => item.type === 'measure')).toHaveLength(0);
	});

	it('dimension subtool requires snapped start/end anchors before a third offset placement click commits', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-third-step-offset.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'base-line', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.2 }
		];

		controller.setMeasureSubtool('dimension');
		controller.beginDraw({ x: 0.21, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.isDrawing).toBe(true);
		expect(controller.dimensionPlacementMode).toBe('pick-end');
		expect(controller.draftItem?.type).toBe('measure');
		if (!controller.draftItem || controller.draftItem.type !== 'measure') return;
		expect(controller.draftItem.x1).toBeCloseTo(0.2, 6);
		expect(controller.draftItem.y1).toBeCloseTo(0.2, 6);

		controller.updateDraw({ x: 0.79, y: 0.2 });
		controller.beginDraw({ x: 0.79, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.isDrawing).toBe(true);
		expect(controller.dimensionPlacementMode).toBe('place-offset');
		expect(controller.items.filter((item) => item.type === 'measure')).toHaveLength(0);

		controller.beginDraw({ x: 0.79, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.isDrawing).toBe(true);
		expect(controller.dimensionPlacementMode).toBe('place-offset');
		expect(controller.items.filter((item) => item.type === 'measure')).toHaveLength(0);

		controller.updateDraw({ x: 0.79, y: 0.34 });
		controller.beginDraw({ x: 0.79, y: 0.34 }, { clickCount: 1 });
		controller.commitDraw();

		const committedDimensions = controller.items.filter((item) => item.type === 'measure');
		expect(controller.isDrawing).toBe(false);
		expect(controller.dimensionPlacementMode).toBeNull();
		expect(committedDimensions).toHaveLength(1);
		const committed = committedDimensions[0];
		expect(committed.type).toBe('measure');
		if (committed.type !== 'measure') return;
		expect(committed.measureKind).toBe('dimension');
		expect(committed.measureFrom).toBe('centerline');
		expect(Math.abs(committed.dimensionOffset ?? 0)).toBeGreaterThan(0.03);
		expect(committed.dimensionSourceItemId).toBe('base-line');
		expect(committed.dimensionSourceEdgeKey).toBe('segment');
	});

	it('dimension subtool clicking the middle of a side starts full-side offset placement instead of a 0px anchor span', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-side-interior-full-span.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'base-line', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.2 }
		];

		controller.setMeasureSubtool('dimension');
		controller.beginDraw({ x: 0.5, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();

		expect(controller.isDrawing).toBe(true);
		expect(controller.dimensionPlacementMode).toBe('place-offset');
		expect(controller.draftItem?.type).toBe('measure');
		if (!controller.draftItem || controller.draftItem.type !== 'measure') return;
		expect(controller.draftItem.x1).toBeCloseTo(0.2, 6);
		expect(controller.draftItem.y1).toBeCloseTo(0.2, 6);
		expect(controller.draftItem.x2).toBeCloseTo(0.8, 6);
		expect(controller.draftItem.y2).toBeCloseTo(0.2, 6);
		expect(controller.draftItem.dimensionSourceItemId).toBe('base-line');
		expect(controller.draftItem.dimensionSourceEdgeKey).toBe('segment');

		controller.updateDraw({ x: 0.5, y: 0.34 });
		controller.beginDraw({ x: 0.5, y: 0.34 }, { clickCount: 1 });
		controller.commitDraw();

		const committedDimensions = controller.items.filter((item) => item.type === 'measure');
		expect(controller.isDrawing).toBe(false);
		expect(controller.dimensionPlacementMode).toBeNull();
		expect(committedDimensions).toHaveLength(1);
		const committed = committedDimensions[0];
		expect(committed.type).toBe('measure');
		if (committed.type !== 'measure') return;
		expect(committed.measureKind).toBe('dimension');
		expect(Math.abs(committed.dimensionOffset ?? 0)).toBeGreaterThan(0.03);
		expect(controller.lastMeasureReadout).toBeNull();
	});

	it('dimension subtool clicking a measured source edge does not select the existing dimension line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-source-edge-no-select.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'base-line', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.2 },
			{
				id: 'dimension-1',
				type: 'measure',
				color: '#AAAAAA',
				width: 1,
				opacity: 1,
				createdAt: 2,
				x1: 0.2,
				y1: 0.2,
				x2: 0.8,
				y2: 0.2,
				measureKind: 'dimension',
				measureFrom: 'centerline',
				dimensionOffset: 0.08,
				dimensionSourceItemId: 'base-line',
				dimensionSourceEdgeKey: 'segment'
			}
		];

		controller.setMeasureSubtool('dimension');
		controller.beginDraw({ x: 0.5, y: 0.2 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.isDrawing).toBe(false);
		expect(controller.dimensionPlacementMode).toBeNull();
	});

	it('dimension subtool Escape clears a selected dimension body interaction', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-escape-clear-selection.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{
				id: 'dimension-1',
				type: 'measure',
				color: '#AAAAAA',
				width: 1,
				opacity: 1,
				createdAt: 1,
				x1: 0.2,
				y1: 0.2,
				x2: 0.8,
				y2: 0.2,
				measureKind: 'dimension',
				measureFrom: 'centerline',
				dimensionOffset: 0.08
			}
		];

		controller.setMeasureSubtool('dimension');
		controller.beginDraw({ x: 0.5, y: 0.28 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual(['dimension-1']);
		expect(controller.isDrawing).toBe(true);

		const handled = handleDrawingShortcut({
			key: 'Escape',
			preventDefault() {},
			stopPropagation() {},
			stopImmediatePropagation() {},
			target: null
		} as unknown as KeyboardEvent, controller);

		expect(handled).toBe(true);
		expect(controller.isDrawing).toBe(false);
		expect(controller.selectedItemIds).toEqual([]);
	});

	it('dimension subtool anchor clicks start a new dimension instead of selecting an existing dimension body', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-anchor-start-new.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'base-line', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.2 },
			{
				id: 'dimension-1',
				type: 'measure',
				color: '#AAAAAA',
				width: 1,
				opacity: 1,
				createdAt: 2,
				x1: 0.2,
				y1: 0.2,
				x2: 0.8,
				y2: 0.2,
				measureKind: 'dimension',
				measureFrom: 'centerline',
				dimensionOffset: 0.08,
				dimensionSourceItemId: 'base-line',
				dimensionSourceEdgeKey: 'segment'
			}
		];

		controller.setMeasureSubtool('dimension');
		controller.beginDraw({ x: 0.2, y: 0.2 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.isDrawing).toBe(true);
		expect(controller.dimensionPlacementMode).toBe('pick-end');
		expect(controller.draftItem?.type).toBe('measure');
		if (!controller.draftItem || controller.draftItem.type !== 'measure') return;
		expect(controller.draftItem.measureKind).toBe('dimension');
		expect(controller.draftItem.x1).toBeCloseTo(0.2, 6);
		expect(controller.draftItem.y1).toBeCloseTo(0.2, 6);
	});

	it('dimension subtool reapplies 1px gray defaults after switching from another tool', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-default-style.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setTool('line');
		controller.setStrokeColor('#ff0000');
		controller.setWidth(9);

		controller.setMeasureSubtool('dimension');

		expect(controller.activeTool).toBe('tape-measure');
		expect(controller.activeMeasureSubtool).toBe('dimension');
		expect(controller.strokeWidth).toBe(1);
		expect(controller.strokeColor).toBe('#AAAAAA');
	});

	it('dimension measure-from setter updates selected dimension items and future defaults', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-measure-from.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{
				id: 'dimension-1',
				type: 'measure',
				color: '#AAAAAA',
				width: 1,
				opacity: 1,
				createdAt: 1,
				x1: 0.2,
				y1: 0.2,
				x2: 0.8,
				y2: 0.2,
				measureKind: 'dimension',
				measureFrom: 'centerline',
				dimensionOffset: 0.08
			}
		];
		controller.selectedItemIds = ['dimension-1'];

		controller.setDimensionMeasureFrom('outer-face');

		expect(controller.dimensionMeasureFrom).toBe('outer-face');
		const updated = controller.items[0];
		expect(updated?.type).toBe('measure');
		if (!updated || updated.type !== 'measure') return;
		expect(updated.measureFrom).toBe('outer-face');
	});

	it('dimension offset validation stays stable across zoom levels', () => {
		const dimension = {
			id: 'dimension-zoom-check',
			type: 'measure' as const,
			color: '#AAAAAA',
			width: 1,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.2,
			x2: 0.8,
			y2: 0.2,
			measureKind: 'dimension' as const,
			dimensionOffset: 0.025
		};

		const zoom1x = new DrawingController();
		zoom1x.setImageContext('dimension-zoom-check.png', 100, 100);
		zoom1x.displayW = 100;
		zoom1x.displayH = 100;

		const zoom4x = new DrawingController();
		zoom4x.setImageContext('dimension-zoom-check.png', 100, 100);
		zoom4x.displayW = 400;
		zoom4x.displayH = 400;

		expect((zoom1x as any).hasValidDimensionOffset(dimension)).toBe(false);
		expect((zoom4x as any).hasValidDimensionOffset(dimension)).toBe(false);
		expect((zoom1x as any).hasValidDimensionAnchorSpan(dimension)).toBe(true);
		expect((zoom4x as any).hasValidDimensionAnchorSpan(dimension)).toBe(true);
	});
});

describe('drawing controller object select tolerance settings', () => {
	function line(id: string, x1: number, y1: number, x2: number, y2: number) {
		return { id, type: 'line' as const, color: '#111111', width: 2, opacity: 1, createdAt: Date.now(), x1, y1, x2, y2 };
	}

	function seedRoomWithBorder(controller: DrawingController) {
		controller.setEnabled(true);
		controller.items = [
			line('room-e1', 0.2, 0.2, 0.8, 0.2),
			line('room-e2', 0.8, 0.2, 0.8, 0.8),
			line('room-e3', 0.8, 0.8, 0.2, 0.8),
			line('room-e4', 0.2, 0.8, 0.2, 0.2),
			{
				id: 'room-face',
				type: 'polygon',
				color: '#1f2937',
				width: 2,
				opacity: 1,
				createdAt: Date.now(),
				cx: 0.5,
				cy: 0.5,
				r: 0.3,
				sides: 4,
				rotation: 0,
				points: [
					{ x: 0.2, y: 0.2 },
					{ x: 0.8, y: 0.2 },
					{ x: 0.8, y: 0.8 },
					{ x: 0.2, y: 0.8 }
				],
				cornerRadius: 0,
				filled: true,
				fillColor: '#cbd5e1',
				dash: 'solid'
			}
		];
	}

	function seedRoomWithBorderAndInteriorLineTop(controller: DrawingController) {
		controller.setEnabled(true);
		controller.items = [
			line('room-e1', 0.2, 0.2, 0.8, 0.2),
			line('room-e2', 0.8, 0.2, 0.8, 0.8),
			line('room-e3', 0.8, 0.8, 0.2, 0.8),
			line('room-e4', 0.2, 0.8, 0.2, 0.2),
			{
				id: 'room-face',
				type: 'polygon',
				color: '#1f2937',
				width: 2,
				opacity: 1,
				createdAt: Date.now(),
				cx: 0.5,
				cy: 0.5,
				r: 0.3,
				sides: 4,
				rotation: 0,
				points: [
					{ x: 0.2, y: 0.2 },
					{ x: 0.8, y: 0.2 },
					{ x: 0.8, y: 0.8 },
					{ x: 0.2, y: 0.8 }
				],
				cornerRadius: 0,
				filled: true,
				fillColor: '#cbd5e1',
				dash: 'solid'
			},
			line('room-mid', 0.3, 0.5, 0.7, 0.5)
		];
	}

	it('defaults to 6px and accepts valid 0..99 values', () => {
		const controller = new DrawingController();

		expect(controller.getObjectSelectClickTolerancePx()).toBe(6);
		expect(controller.getObjectSelectEdgePriorityTolerancePx()).toBe(6);
		expect(controller.getObjectSelectSnapToEndpoints()).toBe(true);
		expect(controller.getObjectSelectPreferEdgeOverFace()).toBe(true);

		controller.setObjectSelectClickTolerancePx(0);
		controller.setObjectSelectEdgePriorityTolerancePx(99);

		expect(controller.getObjectSelectClickTolerancePx()).toBe(0);
		expect(controller.getObjectSelectEdgePriorityTolerancePx()).toBe(99);
	});

	it('resets invalid or out-of-range values back to default 6px', () => {
		const controller = new DrawingController();

		controller.setObjectSelectClickTolerancePx(-1);
		expect(controller.getObjectSelectClickTolerancePx()).toBe(6);

		controller.setObjectSelectClickTolerancePx(Number.NaN);
		expect(controller.getObjectSelectClickTolerancePx()).toBe(6);

		controller.setObjectSelectEdgePriorityTolerancePx(100);
		expect(controller.getObjectSelectEdgePriorityTolerancePx()).toBe(6);
	});

	it('converts object select tolerance to normalized units using display short side', () => {
		const controller = new DrawingController();
		controller.displayW = 1200;
		controller.displayH = 600;

		controller.setObjectSelectClickTolerancePx(9);
		controller.setObjectSelectEdgePriorityTolerancePx(12);

		expect(controller.getObjectSelectClickToleranceNorm()).toBeCloseTo(9 / 600, 6);
		expect(controller.getObjectSelectEdgePriorityToleranceNorm()).toBeCloseTo(12 / 600, 6);
	});

	it('snaps object select clicks near endpoints onto line endpoints when enabled', () => {
		const withoutSnap = new DrawingController();
		seedRoomWithBorder(withoutSnap);
		withoutSnap.displayW = 100;
		withoutSnap.displayH = 100;
		withoutSnap.setTool('select');
		withoutSnap.setObjectSelectSnapToEndpoints(false);
		withoutSnap.setObjectSelectPreferEdgeOverFace(false);

		withoutSnap.beginDraw({ x: 0.23, y: 0.23 }, { clickCount: 1 });
		expect(withoutSnap.selectedItemIds).toEqual(['room-face']);

		const withSnap = new DrawingController();
		seedRoomWithBorder(withSnap);
		withSnap.displayW = 100;
		withSnap.displayH = 100;
		withSnap.setTool('select');
		withSnap.setObjectSelectPreferEdgeOverFace(false);

		withSnap.beginDraw({ x: 0.23, y: 0.23 }, { clickCount: 1 });
		expect(withSnap.selectedItemIds).toHaveLength(1);
		expect(['room-e1', 'room-e4']).toContain(withSnap.selectedItemIds[0]);
	});

	it('higher edge-priority tolerance favors interior edge over room face', () => {
		const controller = new DrawingController();
		seedRoomWithBorderAndInteriorLineTop(controller);
		controller.setTool('select');

		controller.setObjectSelectEdgePriorityTolerancePx(0);
		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 1 });
		expect(controller.selectedItemIds).toEqual(['room-face']);

		controller.setObjectSelectEdgePriorityTolerancePx(20);
		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 1 });
		expect(controller.selectedItemIds).toEqual(['room-mid']);
	});

	it('prefer-edge-over-face toggle keeps face selection when turned off', () => {
		const controller = new DrawingController();
		seedRoomWithBorderAndInteriorLineTop(controller);
		controller.setTool('select');
		controller.setObjectSelectEdgePriorityTolerancePx(20);
		controller.setObjectSelectPreferEdgeOverFace(false);

		controller.beginDraw({ x: 0.5, y: 0.5 }, { clickCount: 1 });

		expect(controller.selectedItemIds).toEqual(['room-face']);
	});

	it('keeps object select halo settings separate from selected item properties', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.items = [line('sel-line', 0.2, 0.2, 0.8, 0.2)];
		controller.selectItemById('sel-line');

		controller.setObjectSelectHaloColor('#ff00aa');
		controller.setObjectSelectHaloOpacity(0.25);
		controller.setObjectSelectHaloWidthPx(7);
		controller.setObjectSelectHaloStyle('animated-dashed');

		expect(controller.getObjectSelectHaloColor()).toBe('#ff00aa');
		expect(controller.getObjectSelectHaloOpacity()).toBeCloseTo(0.25, 6);
		expect(controller.getObjectSelectHaloWidthPx()).toBe(7);
		expect(controller.getObjectSelectHaloStyle()).toBe('animated-dashed');

		const selected = controller.selectedItem;
		expect(selected?.type).toBe('line');
		if (!selected || selected.type !== 'line') return;
		expect(selected.color).toBe('#111111');
		expect(selected.opacity).toBe(1);
		expect(selected.width).toBe(2);
	});

	it('defaults object select halo to animated dashed with dedicated line styling', () => {
		const controller = new DrawingController();

		expect(controller.getObjectSelectHaloStyle()).toBe('animated-dashed');
		expect(controller.getObjectSelectHaloColor()).toBe('#005FCC');
		expect(controller.getObjectSelectHaloOpacity()).toBeCloseTo(1, 6);
		expect(controller.getObjectSelectHaloWidthPx()).toBe(2);
	});

	it('restores object select halo settings after reload from persisted prefs', async () => {
		if (typeof localStorage === 'undefined') return;
		const storageKey = 'draw_tool_prefs_v1';
		const previous = localStorage.getItem(storageKey);

		try {
			const saved = new DrawingController();
			saved.setObjectSelectHaloColor('#22c55e');
			saved.setObjectSelectHaloOpacity(0.42);
			saved.setObjectSelectHaloWidthPx(9);
			saved.setObjectSelectHaloStyle('moving-outline');

			const restored = new DrawingController();
			await restored.loadPrefs();

			expect(restored.getObjectSelectHaloColor()).toBe('#22c55e');
			expect(restored.getObjectSelectHaloOpacity()).toBeCloseTo(0.42, 6);
			expect(restored.getObjectSelectHaloWidthPx()).toBe(9);
			expect(restored.getObjectSelectHaloStyle()).toBe('moving-outline');
		} finally {
			if (previous == null) localStorage.removeItem(storageKey);
			else localStorage.setItem(storageKey, previous);
		}
	});

	it('keeps object select halo style when switching tools before drawing a selected line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);

		controller.setTool('line');
		controller.setTool('select');
		controller.setObjectSelectHaloStyle('doted');

		controller.setTool('line');
		controller.beginDraw({ x: 0.15, y: 0.2 });
		controller.updateDraw({ x: 0.75, y: 0.2 });
		controller.commitDraw();

		expect(controller.getObjectSelectHaloStyle()).toBe('doted');
		expect(controller.selectedItem?.type).toBe('line');
	});
});

describe('drawing controller chain reset for Esc/undo', () => {
	function drawLine(controller: DrawingController, from: { x: number; y: number }, to: { x: number; y: number }) {
		controller.beginDraw(from);
		controller.updateDraw(to);
		controller.commitDraw();
	}

	it('Esc cancel path clears active chain state and allows a fresh closed loop to auto-create a face', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('esc-chain-reset.png', 100, 100);
		controller.setTool('line');

		drawLine(controller, { x: 0.6, y: 0.1 }, { x: 0.9, y: 0.1 });
		controller.beginDraw({ x: 0.9, y: 0.1 });
		controller.updateDraw({ x: 0.9, y: 0.3 });

		expect(controller.isDrawing).toBe(true);
		expect(controller.chainStartPoint).not.toBeNull();
		expect(controller.chainLineIds.length).toBeGreaterThan(0);

		controller.cancelDraw();

		expect(controller.isDrawing).toBe(false);
		expect(controller.chainStartPoint).toBeNull();
		expect(controller.chainLineIds).toEqual([]);
		expect(controller.chainClosePrompt).toBeNull();

		drawLine(controller, { x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 });
		drawLine(controller, { x: 0.4, y: 0.1 }, { x: 0.4, y: 0.4 });
		drawLine(controller, { x: 0.4, y: 0.4 }, { x: 0.1, y: 0.4 });
		drawLine(controller, { x: 0.1, y: 0.4 }, { x: 0.1, y: 0.1 });

		const faces = controller.items.filter((item) => item.type === 'polygon' && item.filled);
		expect(faces).toHaveLength(1);
	});

	it('undo during an active line draft clears chain state', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('undo-chain-reset.png', 100, 100);
		controller.setTool('line');

		drawLine(controller, { x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 });
		controller.beginDraw({ x: 0.8, y: 0.2 });
		controller.updateDraw({ x: 0.8, y: 0.7 });

		expect(controller.isDrawing).toBe(true);
		expect(controller.chainStartPoint).not.toBeNull();
		expect(controller.chainLineIds.length).toBeGreaterThan(0);

		controller.undo();

		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();
		expect(controller.chainStartPoint).toBeNull();
		expect(controller.chainLineIds).toEqual([]);
		expect(controller.chainClosePrompt).toBeNull();
	});
});

describe('drawing controller closed-loop defaults', () => {
	function drawLine(controller: DrawingController, from: { x: number; y: number }, to: { x: number; y: number }) {
		controller.beginDraw(from);
		controller.updateDraw(to);
		controller.commitDraw();
	}

	it('snaps a tiny visually-closed final line exactly onto the start point before face creation', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('tiny-close-loop.png', 100, 100);
		controller.setTool('line');

		drawLine(controller, { x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 });
		drawLine(controller, { x: 0.4, y: 0.1 }, { x: 0.4, y: 0.4 });
		drawLine(controller, { x: 0.4, y: 0.4 }, { x: 0.1, y: 0.4 });
		drawLine(controller, { x: 0.1, y: 0.4 }, { x: 0.1, y: 0.1016 });

		const lines = controller.items.filter((item) => item.type === 'line');
		expect(lines).toHaveLength(4);
		const lastLine = lines[3];
		if (lastLine.type !== 'line') return;
		expect(lastLine.x2).toBeCloseTo(0.1, 6);
		expect(lastLine.y2).toBeCloseTo(0.1, 6);

		const faces = controller.items.filter((item) => item.type === 'polygon' && item.filled);
		expect(faces).toHaveLength(1);
		expect(controller.chainClosePrompt).toBeNull();
	});

	it('defaults closed dashed-line loops to joined shape without showing the old chip', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('joined-dashed-loop.png', 100, 100);
		controller.setTool('dashed-line');

		drawLine(controller, { x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 });
		drawLine(controller, { x: 0.4, y: 0.1 }, { x: 0.25, y: 0.4 });
		drawLine(controller, { x: 0.25, y: 0.4 }, { x: 0.1, y: 0.1 });

		const closedStrokes = controller.items.filter((item) => item.type === 'stroke' && item.closed);
		expect(closedStrokes).toHaveLength(1);
		expect(controller.items.filter((item) => item.type === 'line')).toHaveLength(0);
		expect(controller.chainClosePrompt).toBeNull();
		expect(controller.lastCommitAutoClosedLoop).toBe(true);
	});

	it('legacy keep-lines dismiss leaves chain continuation state intact', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.chainStartPoint = { x: 0.1, y: 0.1 };
		controller.chainLineIds = ['l1', 'l2', 'l3'];
		controller.chainClosePrompt = {
			point: { x: 0.1, y: 0.1 },
			lineIds: ['l1', 'l2', 'l3'],
			isRect: false
		};
		controller.closeLoopPreview = { x: 0.1, y: 0.1 };
		controller.isChainSnapping = true;
		controller.isChainAxisSnap = true;

		controller.keepChainAsLines();

		expect(controller.chainClosePrompt).toBeNull();
		expect(controller.chainStartPoint).toEqual({ x: 0.1, y: 0.1 });
		expect(controller.chainLineIds).toEqual(['l1', 'l2', 'l3']);
		expect(controller.closeLoopPreview).toBeNull();
		expect(controller.isChainSnapping).toBe(false);
		expect(controller.isChainAxisSnap).toBe(false);
	});
});