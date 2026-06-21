import { describe, expect, it, vi } from 'vitest';
import { handleDrawingShortcut } from './drawing-shortcuts';
import { DrawingController } from './drawing-controller.svelte';

type MockCtl = {
	isEnabled: boolean;
	isTextEditing: boolean;
	isDrawing: boolean;
	selectedItemIds: string[];
	selectionAreaSelected: boolean;
	selectionArea: { minX: number; minY: number; maxX: number; maxY: number } | null;
	strokeWidth: number;
	activeTool?: string;
	setWidth: (v: number) => void;
	swapColors: () => void;
	undo: () => void;
	redo: () => void;
	nudgeSelected: (dx: number, dy: number) => boolean;
	setTool: (t: string) => void;
	setEraserMode?: (mode: 'smart' | 'object' | 'background' | 'magic' | 'segment' | 'point') => void;
	cancelText: () => void;
};

function makeKeyEvent(key: string, opts: Partial<KeyboardEvent> = {}): KeyboardEvent {
	const ev = {
		key,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		altKey: false,
		target: null,
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
		stopImmediatePropagation: vi.fn(),
		...opts
	} as unknown as KeyboardEvent;
	return ev;
}

describe('drawing shortcuts', () => {
	it('maps number key to width presets', () => {
		let width = 4;
		const ctl: MockCtl = {
			isEnabled: true,
			isTextEditing: false,
			isDrawing: false,
			selectedItemIds: [],
			selectionAreaSelected: false,
			selectionArea: null,
			strokeWidth: width,
			setWidth: (v) => { width = v; ctl.strokeWidth = v; },
			swapColors: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			nudgeSelected: vi.fn(() => false),
			setTool: vi.fn(),
			cancelText: vi.fn()
		};
		const handled = handleDrawingShortcut(makeKeyEvent('9'), ctl as any);
		expect(handled).toBe(true);
		expect(width).toBe(24);
	});

	it('routes numeric typing to an active measure preview before generic width presets', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('measure-shortcut-preview.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.setMeasureSubtool('measure');

		controller.beginDraw({ x: 0.2, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();

		expect(handleDrawingShortcut(makeKeyEvent('1'), controller as any)).toBe(true);
		expect(handleDrawingShortcut(makeKeyEvent('0'), controller as any)).toBe(true);
		expect(controller.strokeWidth).toBe(4);
		expect(controller.draftItem?.type).toBe('measure');
		const draft = controller.draftItem;
		if (!draft || draft.type !== 'measure') throw new Error('Expected active measure draft');
		expect(draft.x2).toBeCloseTo(0.3, 6);
		expect(draft.y2).toBeCloseTo(0.2, 6);

		expect(handleDrawingShortcut(makeKeyEvent('Enter'), controller as any)).toBe(true);
		expect(controller.isDrawing).toBe(false);
		expect(controller.items).toHaveLength(0);
		expect(controller.lastMeasureReadout?.subtool).toBe('measure');
		expect(controller.lastMeasureReadout?.x2).toBeCloseTo(0.3, 6);
	});

	it('supports redo with Ctrl+Y alias', () => {
		const ctl: MockCtl = {
			isEnabled: true,
			isTextEditing: false,
			isDrawing: false,
			selectedItemIds: [],
			selectionAreaSelected: false,
			selectionArea: null,
			strokeWidth: 4,
			setWidth: vi.fn(),
			swapColors: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			nudgeSelected: vi.fn(() => false),
			setTool: vi.fn(),
			cancelText: vi.fn()
		};
		const handled = handleDrawingShortcut(makeKeyEvent('y', { ctrlKey: true }), ctl as any);
		expect(handled).toBe(true);
		expect(ctl.redo).toHaveBeenCalledTimes(1);
	});

	it('D activates the Dimension subtool instead of toggling default colors', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setTool('line');
		controller.setStrokeColor('#ff0000');
		controller.setFillColor('#00ff00');
		controller.setWidth(8);

		const handled = handleDrawingShortcut(makeKeyEvent('d'), controller as any);

		expect(handled).toBe(true);
		expect(controller.activeTool).toBe('tape-measure');
		expect(controller.activeMeasureSubtool).toBe('dimension');
		expect(controller.strokeWidth).toBe(1);
		expect(controller.strokeColor).toBe('#AAAAAA');
		expect(controller.fillColor).toBe('#00ff00');
	});

	it('Escape cancels pending Dimension hint and staged draft', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('dimension-escape-cancel.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'base-line', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.2 }
		];
		controller.setMeasureSubtool('dimension');

		const invalidStartHandled = handleDrawingShortcut(makeKeyEvent('d'), controller as any);
		void invalidStartHandled;
		controller.beginDraw({ x: 0.05, y: 0.05 }, { clickCount: 1 });
		expect(controller.dimensionStartHintVisible).toBe(true);
		expect(controller.isDrawing).toBe(false);

		expect(handleDrawingShortcut(makeKeyEvent('Escape'), controller as any)).toBe(true);
		expect(controller.dimensionStartHintVisible).toBe(false);
		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();

		controller.beginDraw({ x: 0.21, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();
		expect(controller.dimensionPlacementMode).toBe('pick-end');
		expect(controller.isDrawing).toBe(true);

		expect(handleDrawingShortcut(makeKeyEvent('Escape'), controller as any)).toBe(true);
		expect(controller.dimensionPlacementMode).toBeNull();
		expect(controller.dimensionStartHintVisible).toBe(false);
		expect(controller.isDrawing).toBe(false);
		expect(controller.draftItem).toBeNull();
	});

	it('Escape cancels armed library asset placement without clearing the existing selection', async () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.setImageContext('library-placement-escape.png', 100, 100);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'seed-line', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.4, y2: 0.2 }
		];
		controller.selectItemById('seed-line');
		await controller.saveSelectionAsLibraryAsset();
		const assetId = controller.activeDrawingLibraries
			.flatMap((library) => library.items)
			.find((asset) => asset.libraryId)?.id;

		expect(assetId).toBeTruthy();
		expect(controller.startDrawingLibraryAssetPlacement(assetId!)).toBe(true);
		expect(controller.hasPendingLibraryAssetPlacement).toBe(true);

		expect(handleDrawingShortcut(makeKeyEvent('Escape'), controller as any)).toBe(true);
		expect(controller.hasPendingLibraryAssetPlacement).toBe(false);
		expect(controller.selectedItemIds).toEqual(['seed-line']);
	});

	it('Enter exits line tool edit mode after selecting a line', () => {
		const controller = new DrawingController();
		controller.setEnabled(true);
		controller.displayW = 100;
		controller.displayH = 100;
		controller.items = [
			{ id: 'line-1', type: 'line', color: '#111111', width: 2, opacity: 1, createdAt: 1, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.2 }
		];
		controller.setTool('line');

		controller.beginDraw({ x: 0.5, y: 0.2 }, { clickCount: 1 });
		controller.commitDraw();
		expect(controller.selectedItemIds).toEqual(['line-1']);

		expect(handleDrawingShortcut(makeKeyEvent('Enter'), controller as any)).toBe(true);
		expect(controller.selectedItemIds).toEqual([]);
		expect(controller.selectionInteraction.mode).toBe('none');
		expect(controller.isDrawing).toBe(false);
	});

	it('blocks tool switching while text editing except Escape cancel', () => {
		const ctl: MockCtl = {
			isEnabled: true,
			isTextEditing: true,
			isDrawing: false,
			selectedItemIds: [],
			selectionAreaSelected: false,
			selectionArea: null,
			strokeWidth: 4,
			setWidth: vi.fn(),
			swapColors: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			nudgeSelected: vi.fn(() => false),
			setTool: vi.fn(),
			cancelText: vi.fn()
		};
		const blocked = handleDrawingShortcut(makeKeyEvent('b'), ctl as any);
		expect(blocked).toBe(false);
		expect(ctl.setTool).not.toHaveBeenCalled();

		const escHandled = handleDrawingShortcut(makeKeyEvent('Escape'), ctl as any);
		expect(escHandled).toBe(true);
		expect(ctl.cancelText).toHaveBeenCalledTimes(1);
	});

	it('allows ArrowLeft nudge when editable target is focused and a line is selected', () => {
		const editableTarget = {
			tagName: 'INPUT',
			isContentEditable: false
		} as unknown as HTMLElement;
		const ctl: MockCtl = {
			isEnabled: true,
			isTextEditing: false,
			isDrawing: false,
			selectedItemIds: ['line-1'],
			selectionAreaSelected: false,
			selectionArea: null,
			strokeWidth: 4,
			setWidth: vi.fn(),
			swapColors: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			nudgeSelected: vi.fn(() => true),
			setTool: vi.fn(),
			cancelText: vi.fn()
		};

		const handled = handleDrawingShortcut(makeKeyEvent('ArrowLeft', { target: editableTarget }), ctl as any);
		expect(handled).toBe(true);
		expect(ctl.nudgeSelected).toHaveBeenCalledWith(-0.002, 0);
	});

	it('allows tool switch hotkey from focused input while eraser is active', () => {
		const editableTarget = typeof document !== 'undefined' ? document.createElement('input') : null;
		const ctl: MockCtl = {
			isEnabled: true,
			isTextEditing: false,
			isDrawing: false,
			selectedItemIds: [],
			selectionAreaSelected: false,
			selectionArea: null,
			strokeWidth: 4,
			activeTool: 'eraser',
			setWidth: vi.fn(),
			swapColors: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			nudgeSelected: vi.fn(() => false),
			setTool: vi.fn(),
			cancelText: vi.fn()
		};

		const handled = handleDrawingShortcut(makeKeyEvent('l', { target: editableTarget }), ctl as any);
		expect(handled).toBe(true);
		expect(ctl.setTool).toHaveBeenCalledWith('line');
	});

	it('switches eraser mode to segment/point with Shift+E and Shift+Alt+E', () => {
		const setEraserMode = vi.fn();
		const ctl: MockCtl = {
			isEnabled: true,
			isTextEditing: false,
			isDrawing: false,
			selectedItemIds: [],
			selectionAreaSelected: false,
			selectionArea: null,
			strokeWidth: 4,
			activeTool: 'eraser',
			setWidth: vi.fn(),
			swapColors: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			nudgeSelected: vi.fn(() => false),
			setTool: vi.fn(),
			setEraserMode,
			cancelText: vi.fn()
		};

		const segmentHandled = handleDrawingShortcut(makeKeyEvent('e', { shiftKey: true }), ctl as any);
		expect(segmentHandled).toBe(true);
		expect(setEraserMode).toHaveBeenCalledWith('segment');

		const pointHandled = handleDrawingShortcut(makeKeyEvent('e', { shiftKey: true, altKey: true }), ctl as any);
		expect(pointHandled).toBe(true);
		expect(setEraserMode).toHaveBeenCalledWith('point');
	});
});
