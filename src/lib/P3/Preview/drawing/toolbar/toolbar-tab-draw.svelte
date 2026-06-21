<script lang="ts">
// --- Text tool extension menu state ---
let textMenuOpen = $state(false);
let textLongPressTimer: ReturnType<typeof setTimeout> | null = null;

function openTextMenu(e: MouseEvent | PointerEvent): void {
	e.preventDefault();
	e.stopPropagation();
	const opening = !textMenuOpen;
	closeAllMenus();
	textMenuOpen = opening;
	if (opening) positionEmNear(e);
}
function textPointerDown(e: PointerEvent): void {
	if (e.button !== 0) return;
	const btn = (e.currentTarget as HTMLElement);
	emAnchorRect = btn.getBoundingClientRect();
	textLongPressTimer = setTimeout(() => {
		textLongPressTimer = null;
		closeAllMenus();
		textMenuOpen = true;
		positionEmFromSaved();
	}, 400);
}
function textPointerUp(): void {
	if (textLongPressTimer) { clearTimeout(textLongPressTimer); textLongPressTimer = null; }
}
function textPointerLeave(): void {
	if (textLongPressTimer) { clearTimeout(textLongPressTimer); textLongPressTimer = null; }
}
function textMenuAction(mode: 'text' | 'vector-annotation') {
	controller.setTextMode?.(mode);
	textMenuOpen = false;
}

$effect(() => {
	const anyOpen = textMenuOpen;
	if (!anyOpen) return;
	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			textMenuOpen = false;
		}
	}
	function onPointerDown(e: PointerEvent): void {
		const t = e.target as HTMLElement;
		if (t.closest('.em-popup')) return;
		textMenuOpen = false;
	}
	window.addEventListener('keydown', onKey, true);
	window.addEventListener('pointerdown', onPointerDown, true);
	return () => {
		window.removeEventListener('keydown', onKey, true);
		window.removeEventListener('pointerdown', onPointerDown, true);
	};
});
// --- Pen tool extension menu state ---
let penMenuOpen = $state(false);
let penLongPressTimer: ReturnType<typeof setTimeout> | null = null;

function openPenMenu(e: MouseEvent | PointerEvent): void {
	e.preventDefault();
	e.stopPropagation();
	const opening = !penMenuOpen;
	closeAllMenus();
	penMenuOpen = opening;
	if (opening) positionEmNear(e);
}
function penPointerDown(e: PointerEvent): void {
	if (e.button !== 0) return;
	const btn = (e.currentTarget as HTMLElement);
	emAnchorRect = btn.getBoundingClientRect();
	penLongPressTimer = setTimeout(() => {
		penLongPressTimer = null;
		closeAllMenus();
		penMenuOpen = true;
		positionEmFromSaved();
	}, 400);
}
function penPointerUp(): void {
	if (penLongPressTimer) { clearTimeout(penLongPressTimer); penLongPressTimer = null; }
}
function penPointerLeave(): void {
	if (penLongPressTimer) { clearTimeout(penLongPressTimer); penLongPressTimer = null; }
}
function penMenuAction(mode: 'pen' | 'bezier' | 'arc' | 'pie') {
	controller.setPenMode?.(mode);
	penMenuOpen = false;
}

$effect(() => {
	const anyOpen = penMenuOpen;
	if (!anyOpen) return;
	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			penMenuOpen = false;
		}
	}
	function onPointerDown(e: PointerEvent): void {
		const t = e.target as HTMLElement;
		if (t.closest('.em-popup')) return;
		penMenuOpen = false;
	}
	window.addEventListener('keydown', onKey, true);
	window.addEventListener('pointerdown', onPointerDown, true);
	return () => {
		window.removeEventListener('keydown', onKey, true);
		window.removeEventListener('pointerdown', onPointerDown, true);
	};
});
/*
FILE: src/lib/P3/Preview/drawing/toolbar/toolbar-tab-draw.svelte
USED BY: drawing-toolbar-v2.svelte
PURPOSE: Tab 1 "Draw" — 15 everyday tools in 2-column grid with inline SVG icons.
TRIGGER: Rendered when Draw tab is active.
EVENT FLOW: tool button click → controller.setTool() or action → canvas.
FUNCTIONS: tool grid render + click handlers
CRITICAL:
- 2-column layout for compact floating panel.
- Active tool gets btn-primary highlight.
- Unimplemented tools get reduced opacity.
- Tooltips include full description from tool registry.
====================================================================
*/
// --- Select tool extension menu state ---
let eraserMenuOpen = $state(false);
let eraserLongPressTimer: ReturnType<typeof setTimeout> | null = null;

const ERASER_MENU_TOOLTIPS: Record<'smart' | 'object' | 'background' | 'magic' | 'segment' | 'point', string> = {
	smart: 'Smart Eraser (E). Click an object to remove it. Drag on background pixels to erase. Hold Alt to force Object. Hold Shift to force Background.',
	object: 'Object Eraser. Removes the whole object under the cursor. Use Hit Size to control pick range.',
	background: 'Background Eraser. Erases image or background pixels only. Does not remove whole objects.',
	magic: 'Magic Eraser. Removes pixels by color match. Use Connected for touching areas only, or Similar for matching areas anywhere.',
	segment: 'Segment Eraser (Shift+E). Removes one path edge or stroke segment without deleting the whole shape.',
	point: 'Point Eraser (Shift+Alt+E). Removes one node from a path or polygon and rebuilds the shape.'
};

// 🔍 SEARCH: "wand tooltip width" | "wand tooltip multiline" - compact multi-line helper text for Magic Wand property labels
// CRITICAL for next agent:
// 1) Keep these tooltip strings short + line-broken because tooltip width is intentionally narrow.
// 2) Keep labels on data-tip + tooltip classes (native title tooltips cannot wrap).
// 3) do-not-break rule: if copy changes, preserve 2-3 line readability and compact width behavior.
const WAND_TOOLTIP_MODE = 'Connected: picks touching similar-color pixels.\nSimilar: picks similar-color pixels across separate areas.';
const WAND_TOOLTIP_TOL = 'Tolerance controls color match range.\nLower = stricter.\nHigher = broader.';
const WAND_TOOLTIP_AA = 'Anti-alias smooths the selection edge\nand reduces jagged pixels.';
const WAND_TOOLTIP_SAMPLE = 'Sample All Layers uses visible layers\nfor color matching.\nOff = current layer only.';

function openEraserMenu(e: MouseEvent | PointerEvent): void {
	e.preventDefault();
	e.stopPropagation();
	e.stopImmediatePropagation?.();
	const opening = !eraserMenuOpen;
	closeAllMenus();
	eraserMenuOpen = opening;
	if (opening) positionEmNear(e);
}
function eraserPointerDown(e: PointerEvent): void {
	if (e.button !== 0) return;
	const btn = (e.currentTarget as HTMLElement);
	emAnchorRect = btn.getBoundingClientRect();
	eraserLongPressTimer = setTimeout(() => {
		eraserLongPressTimer = null;
		closeAllMenus();
		eraserMenuOpen = true;
		positionEmFromSaved();
	}, 400);
}
function eraserPointerUp(): void {
	if (eraserLongPressTimer) { clearTimeout(eraserLongPressTimer); eraserLongPressTimer = null; }
}
function eraserPointerLeave(): void {
	if (eraserLongPressTimer) { clearTimeout(eraserLongPressTimer); eraserLongPressTimer = null; }
}
// 🔍 SEARCH: "eraser menu actions" | "selection state" - routes extension menu modes into controller smart eraser state
// CRITICAL for next agent:
// 1) Keep Smart/Object/Background as top-level modes.
// 2) Keep all eraser modes directly reachable.
// 3) do-not-break rule: eraser click should still open style popup.
function eraserMenuAction(mode: 'smart' | 'object' | 'background' | 'magic' | 'segment' | 'point') {
	controller.setEraserMode?.(mode);
	onOpenStylePopup?.();
	eraserMenuOpen = false;
}

function handleEraserClick(e?: MouseEvent): void {
	if (e && e.button !== 0) return;
	clearFavoritesTool();
	closeAllMenus();
	if (controller.setEraserMode) controller.setEraserMode(controller.eraserMode ?? 'smart');
	else controller.setTool('eraser');
	onOpenStylePopup?.();
}

$effect(() => {
	const anyOpen = eraserMenuOpen;
	if (!anyOpen) return;
	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			eraserMenuOpen = false;
		}
	}
	function onPointerDown(e: PointerEvent): void {
		const t = e.target as HTMLElement;
		if (t.closest('.em-popup')) return;
		eraserMenuOpen = false;
	}
	window.addEventListener('keydown', onKey, true);
	window.addEventListener('pointerdown', onPointerDown, true);
	return () => {
		window.removeEventListener('keydown', onKey, true);
		window.removeEventListener('pointerdown', onPointerDown, true);
	};
});
let selectMenuOpen = $state(false);
let selectLongPressTimer: ReturnType<typeof setTimeout> | null = null;
let areaMenuOpen = $state(false);
let areaLongPressTimer: ReturnType<typeof setTimeout> | null = null;
type AreaMenuMode = 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand' | 'mask';
let areaMenuMode = $state<AreaMenuMode>('rect');

function openSelectMenu(e: MouseEvent | PointerEvent): void {
	e.preventDefault();
	e.stopPropagation();
	const opening = !selectMenuOpen;
	closeAllMenus();
	selectMenuOpen = opening;
	if (opening) positionEmNear(e);
}
function selectPointerDown(e: PointerEvent): void {
	if (e.button !== 0) return;
	const btn = (e.currentTarget as HTMLElement);
	emAnchorRect = btn.getBoundingClientRect();
	selectLongPressTimer = setTimeout(() => {
		selectLongPressTimer = null;
		closeAllMenus();
		selectMenuOpen = true;
		positionEmFromSaved();
	}, 400);
}
function selectPointerUp(): void {
	if (selectLongPressTimer) { clearTimeout(selectLongPressTimer); selectLongPressTimer = null; }
}
function selectPointerLeave(): void {
	if (selectLongPressTimer) { clearTimeout(selectLongPressTimer); selectLongPressTimer = null; }
}
// 🔍 SEARCH: "select menu actions" - maps Object Select extension menu options to controller tools
// Intent: Keep new menu naming (Object/Path/Direct/Node) while routing safely to valid DrawingTool ids.
function selectMenuAction(mode: 'object' | 'box' | 'lasso' | 'path' | 'direct' | 'node') {
	if (mode === 'object' || mode === 'box' || mode === 'path') controller.setTool('select');
	if (mode === 'lasso') controller.setTool('lasso');
	if (mode === 'direct' || mode === 'node') controller.setTool('node-edit');
	selectMenuOpen = false;
	onOpenStylePopup?.();
}

function openAreaMenu(e: MouseEvent | PointerEvent): void {
	e.preventDefault();
	e.stopPropagation();
	const opening = !areaMenuOpen;
	closeAllMenus();
	areaMenuOpen = opening;
	if (opening) positionEmNear(e);
}
function areaPointerDown(e: PointerEvent): void {
	if (e.button !== 0) return;
	const btn = (e.currentTarget as HTMLElement);
	emAnchorRect = btn.getBoundingClientRect();
	areaLongPressTimer = setTimeout(() => {
		areaLongPressTimer = null;
		closeAllMenus();
		areaMenuOpen = true;
		positionEmFromSaved();
	}, 400);
}
function areaPointerUp(): void {
	if (areaLongPressTimer) { clearTimeout(areaLongPressTimer); areaLongPressTimer = null; }
}
function areaPointerLeave(): void {
	if (areaLongPressTimer) { clearTimeout(areaLongPressTimer); areaLongPressTimer = null; }
}
// 🔍 SEARCH: "area select menu actions" - maps Area Select extension menu options to available controller tools
// Intent: expose requested Area Select variants while routing to existing stable drawing tools.
function areaMenuAction(mode: AreaMenuMode) {
	areaMenuMode = mode;
	if (mode === 'mask') controller.setTool('selection-mask');
	else {
		if (mode === 'wand') controller.setWandMode?.('connected');
		controller.setAreaSelectionMode?.(mode);
		controller.setTool('select-area');
	}
	areaMenuOpen = false;
	onOpenStylePopup?.();
}
function handleAreaClick(e?: MouseEvent): void {
	clearFavoritesTool();
	if ((controller.activeTool === 'select-area' || controller.activeTool === 'selection-mask') && e) {
		openAreaMenu(e);
		return;
	}
	closeAllMenus();
	if (areaMenuMode === 'mask') controller.setTool('selection-mask');
	else {
		controller.setAreaSelectionMode?.(areaMenuMode);
		controller.setTool('select-area');
	}
	onOpenStylePopup?.();
}

$effect(() => {
	if (controller.activeTool === 'selection-mask') {
		if (areaMenuMode !== 'mask') areaMenuMode = 'mask';
		return;
	}
	const current = controller.areaSelectionMode;
	if (!current) return;
	if (areaMenuMode !== current) areaMenuMode = current;
});

$effect(() => {
	const anyOpen = selectMenuOpen;
	if (!anyOpen) return;
	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			selectMenuOpen = false;
		}
	}
	function onPointerDown(e: PointerEvent): void {
		const t = e.target as HTMLElement;
		if (t.closest('.em-popup')) return;
		selectMenuOpen = false;
	}
	window.addEventListener('keydown', onKey, true);
	window.addEventListener('pointerdown', onPointerDown, true);
	return () => {
		window.removeEventListener('keydown', onKey, true);
		window.removeEventListener('pointerdown', onPointerDown, true);
	};
});

$effect(() => {
	const anyOpen = areaMenuOpen;
	if (!anyOpen) return;
	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			areaMenuOpen = false;
		}
	}
	function onPointerDown(e: PointerEvent): void {
		const t = e.target as HTMLElement;
		if (t.closest('.em-popup')) return;
		areaMenuOpen = false;
	}
	window.addEventListener('keydown', onKey, true);
	window.addEventListener('pointerdown', onPointerDown, true);
	return () => {
		window.removeEventListener('keydown', onKey, true);
		window.removeEventListener('pointerdown', onPointerDown, true);
	};
});
	import type { DrawingController } from '../drawing-controller.svelte';
	import { DRAW_TOOLS, getToolById, ALL_TOOLS, type ToolEntry } from '../tools/tool-registry';
	import { MEASURE_SUBTOOLS as SHARED_MEASURE_SUBTOOLS, type MeasureSubtoolId } from '../tools/measure-subtools';
	import {
		DRAW_FAVORITES_UPDATED_EVENT,
		dispatchApplyDrawFavorite,
		dispatchOpenDrawFavoritesPreset,
		loadDrawFavorites,
		removeDrawFavorite,
		toolFavoriteKey,
		type DrawFavorite,
		upsertDrawFavorite
	} from '../favorites';
	import { llog } from '$lib/system/logging/llog';

	interface Props {
		controller: DrawingController;
		horizontal?: boolean;
		onOpenStylePopup?: () => void;
	}

	let { controller, horizontal = false, onOpenStylePopup }: Props = $props();

	const commonColors = ['#00000000', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899'];
	// 🔍 SEARCH: "toolbar draw tools filter" | "hide offset button" - Line now owns the Double Line variant so the standalone offset button is hidden in this toolbar.
	// CRITICAL for next agent:
	// 1) Keep the registry entry for offset intact; only this toolbar view filters it out.
	// 2) Favorites/shortcuts may still activate offset directly.
	// 3) do-not-break rule: if offset returns as a standalone button later, remove this filter instead of duplicating line-family logic.
	const TOOLBAR_DRAW_TOOLS = DRAW_TOOLS.filter((tool) => tool.id !== 'offset');

	let undoRedoToggle = $state<'undo' | 'redo'>('undo');

	type LineStyle = 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
	type LineSubtool = 'line' | 'double-line' | 'arc' | 'bezier';
	type MeasureSubtool = MeasureSubtoolId;
	type BrushPresetId = 'round-hard' | 'round-soft' | 'pencil' | 'marker' | 'crayon' | 'airbrush' | 'watercolor' | 'oil' | 'calligraphy' | 'flat';
	const LINE_SUBTOOLS: { id: LineSubtool; label: string; shortcut: string }[] = [
		{ id: 'line', label: 'Line', shortcut: 'L' },
		{ id: 'double-line', label: 'Double Line', shortcut: 'F' },
		{ id: 'arc', label: 'Arc', shortcut: 'A' },
		{ id: 'bezier', label: 'Bezier', shortcut: 'B' }
	];
	// 🔍 SEARCH: "measure family toolbar menu" | "guide point button" - grouped Tape Measure family metadata for Draw toolbar parity with Shapes.
	// CRITICAL for next agent:
	// 1) Keep all five variants under the single tape-measure controller tool.
	// 2) Main button click must reopen the remembered activeMeasureSubtool.
	// 3) do-not-break rule: tooltips here must stay aligned with the user-requested copy.
	const MEASURE_SUBTOOLS: { id: MeasureSubtool; label: string; shortcut: string; tooltip: string }[] = SHARED_MEASURE_SUBTOOLS;
	const LINE_STYLES: { id: LineStyle; label: string; dasharray: string }[] = [
		{ id: 'solid',    label: 'Solid',    dasharray: '' },
		{ id: 'dashed',   label: 'Dashed',   dasharray: '6 3' },
		{ id: 'dash-dot', label: 'Dash-Dot', dasharray: '6 2 1 2' },
		{ id: 'dotted',   label: 'Dotted',   dasharray: '1 3' },
		{ id: 'center',   label: 'Center',   dasharray: '12 2 1 2' },
		{ id: 'phantom',  label: 'Phantom',  dasharray: '12 2 1 2 1 2' },
		{ id: 'hidden',   label: 'Hidden',   dasharray: '3 3' },
		{ id: 'break',    label: 'Break',    dasharray: '8 2 8' },
		{ id: 'revision', label: 'Revision', dasharray: '' },
	];
	let lineStyleMenuOpen = $state(false);
	let measureMenuOpen = $state(false);
	let longPressTimer: ReturnType<typeof setTimeout> | null = null;
	let measureLongPressTimer: ReturnType<typeof setTimeout> | null = null;

	let brushPresetMenuOpen = $state(false);
	let brushLongPressTimer: ReturnType<typeof setTimeout> | null = null;
	let retouchMenuOpen = $state(false);
	let retouchLongPressTimer: ReturnType<typeof setTimeout> | null = null;

	let fillMenuOpen = $state(false);
	let fillLongPressTimer: ReturnType<typeof setTimeout> | null = null;
	let favoritesMenuOpen = $state(false);
	let favoritesLongPressTimer: ReturnType<typeof setTimeout> | null = null;
	let drawFavorites = $state<DrawFavorite[]>([]);
	let favoritesToolActive = $state(false);

	function activateFavoritesTool(): void {
		favoritesToolActive = true;
	}

	function clearFavoritesTool(): void {
		if (!favoritesToolActive) return;
		favoritesToolActive = false;
	}

	// 🔍 SEARCH: "shape menu" - shape subtype picker (rect / rounded-rect / ellipse / polygon)
	let shapeMenuOpen = $state(false);
	let shapeLongPressTimer: ReturnType<typeof setTimeout> | null = null;

	type ShapeSubtool = 'rect' | 'rounded-rect' | 'ellipse' | 'polygon';
	const SHAPE_OPTIONS: { id: ShapeSubtool; label: string; rx: number }[] = [
		{ id: 'rect',         label: 'Rectangle',         rx: 0 },
		{ id: 'rounded-rect', label: 'Rounded Rectangle', rx: 6 },
		{ id: 'ellipse',      label: 'Ellipse',            rx: 999 },
		{ id: 'polygon',      label: 'Polygon',            rx: 0 },
	];

	// ── Extension menu position (fixed, draggable) ──────────────────
	let emX = $state(0);
	let emY = $state(0);
	let emDragging = $state(false);
	let emDragOffX = 0;
	let emDragOffY = 0;

	let emAnchorRect: DOMRect | null = null;
	let emContainerEl: HTMLElement | null = null;

	/** Get offset of nearest containing block (backdrop-filter breaks position:fixed). */
	function getContainerOffset(): { x: number; y: number } {
		if (!emContainerEl) {
			// lazily find it
			emContainerEl = document.querySelector('.draw-toolbar-panel');
		}
		if (emContainerEl) {
			const r = emContainerEl.getBoundingClientRect();
			return { x: r.left, y: r.top };
		}
		return { x: 0, y: 0 };
	}

	function positionEmFromRect(rect: DOMRect): void {
		const off = getContainerOffset();
		emX = Math.min(rect.right + 4, window.innerWidth - 200) - off.x;
		emY = Math.max(4, Math.min(rect.top, window.innerHeight - 300)) - off.y;
	}

	function positionEmNear(e: MouseEvent | PointerEvent): void {
		const t = (e.currentTarget ?? e.target) as HTMLElement;
		const btn = t.closest('.relative.grid')?.querySelector('button') ?? t.closest('button') ?? t;
		emAnchorRect = btn.getBoundingClientRect();
		positionEmFromRect(emAnchorRect);
	}

	/** Position from a saved rect (for long-press timers where event target is stale). */
	function positionEmFromSaved(): void {
		if (emAnchorRect) positionEmFromRect(emAnchorRect);
	}

	function emGripDown(e: PointerEvent): void {
		// 🔍 SEARCH: "popup drag start coordinates" - derive drag offsets in the same container-local space as emX/emY
		// Intent: prevent right-click-opened menus from jumping to icon/button due to viewport-vs-container coordinate mismatch.
		const off = getContainerOffset();
		const localX = e.clientX - off.x;
		const localY = e.clientY - off.y;
		emDragging = true;
		emDragOffX = localX - emX;
		emDragOffY = localY - emY;
		(e.currentTarget as HTMLElement).closest('.em-popup')?.setPointerCapture?.(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function emPointerMove(e: PointerEvent): void {
		if (!emDragging) return;
		// 🔍 SEARCH: "popup drag move coordinates" - keep drag movement in container-local coordinates
		// Intent: preserve stable cursor-to-popup offset while dragging across filtered/transformed containers.
		const off = getContainerOffset();
		const localX = e.clientX - off.x;
		const localY = e.clientY - off.y;
		emX = localX - emDragOffX;
		emY = localY - emDragOffY;
		e.preventDefault();
	}

	function emPointerUp(): void {
		emDragging = false;
	}

	// ── Escape + outside-click closes extension menus ──────────────
	$effect(() => {
		const anyOpen = lineStyleMenuOpen || measureMenuOpen || brushPresetMenuOpen || retouchMenuOpen || fillMenuOpen || shapeMenuOpen || favoritesMenuOpen;
		if (!anyOpen) return;
		function onKey(e: KeyboardEvent): void {
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				e.stopImmediatePropagation();
				closeAllMenus();
			}
		}
		function onPointerDown(e: PointerEvent): void {
			const t = e.target as HTMLElement;
			if (t.closest('.em-popup')) return;
			closeAllMenus();
		}
		window.addEventListener('keydown', onKey, true);
		window.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			window.removeEventListener('keydown', onKey, true);
			window.removeEventListener('pointerdown', onPointerDown, true);
		};
	});

	$effect(() => {
		refreshDrawFavorites();
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		const onFavoritesUpdated = (): void => refreshDrawFavorites();
		window.addEventListener(DRAW_FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
		return () => {
			window.removeEventListener(DRAW_FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
		};
	});

	/** Close all variant sub-menus. */
	function closeAllMenus(): void {
		lineStyleMenuOpen = false;
		measureMenuOpen = false;
		brushPresetMenuOpen = false;
		retouchMenuOpen = false;
		fillMenuOpen = false;
		shapeMenuOpen = false;
		eraserMenuOpen = false;
		selectMenuOpen = false;
		areaMenuOpen = false;
		textMenuOpen = false;
		penMenuOpen = false;
		favoritesMenuOpen = false;
	}

	function extensionMenuRowClass(active: boolean, compact = false): string {
		return `flex items-center gap-2 w-full px-2 ${compact ? 'py-1' : 'py-1.5'} text-[11px] text-left cursor-pointer fu-list-row-focus ${active ? 'fu-list-row-selected' : 'fu-list-row-hover'}`;
	}

	function openLineMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const opening = !lineStyleMenuOpen;
		closeAllMenus();
		lineStyleMenuOpen = opening;
		if (opening) positionEmNear(e);
	}
	function linePointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		longPressTimer = setTimeout(() => {
			longPressTimer = null;
			closeAllMenus();
			lineStyleMenuOpen = true;
			positionEmFromSaved();
		}, 400);
	}
	function linePointerUp(): void {
		if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
	}
	function linePointerLeave(): void {
		if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
	}
	// 🔍 SEARCH: "line toolbar subtype menu" | "double line alias" - grouped Line button routes between straight + curved line-family variants.
	// CRITICAL for next agent:
	// 1) Double Line intentionally maps to controller.setLineSubtool('double-line') -> wall tool.
	// 2) Arc + Bezier stay in this same grouped button even though their geometry comes from existing curve tools.
	// 2) Keep main button click aligned with the remembered activeLineSubtool, same as Shapes.
	// 3) do-not-break rule: the right-click menu is variant-only now; line styling stays in the style popup.
	function selectLineSubtool(type: LineSubtool): void {
		controller.setLineSubtool?.(type);
		lineStyleMenuOpen = false;
		onOpenStylePopup?.();
	}
	function handleLineClick(): void {
		if (longPressTimer) return;
		clearFavoritesTool();
		closeAllMenus();
		controller.setLineSubtool?.(controller.activeLineSubtool ?? 'line');
		onOpenStylePopup?.();
	}
	function openMeasureMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const opening = !measureMenuOpen;
		closeAllMenus();
		measureMenuOpen = opening;
		if (opening) positionEmNear(e);
	}
	function measurePointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		measureLongPressTimer = setTimeout(() => {
			measureLongPressTimer = null;
			closeAllMenus();
			measureMenuOpen = true;
			positionEmFromSaved();
		}, 400);
	}
	function measurePointerUp(): void {
		if (measureLongPressTimer) { clearTimeout(measureLongPressTimer); measureLongPressTimer = null; }
	}
	function measurePointerLeave(): void {
		if (measureLongPressTimer) { clearTimeout(measureLongPressTimer); measureLongPressTimer = null; }
	}
	// 🔍 SEARCH: "measure toolbar subtype menu" | "dimension subtype select" - grouped Tape Measure button routes between measure, dimension, auto-dimensions, guide-lines, and guide-point variants.
	// CRITICAL for next agent:
	// 1) Guide variants still activate the base 'tape-measure' tool underneath.
	// 2) Measure/Dimension/Auto Dimensions are measure-like and must keep the same base tool routing.
	// 3) Keep the main button aligned with controller.activeMeasureSubtool like Shape/Line families.
	// 3) do-not-break rule: clicking a measure-family variant should still open the style popup.
	function selectMeasureSubtool(type: MeasureSubtool): void {
		controller.setMeasureSubtool?.(type);
		measureMenuOpen = false;
		onOpenStylePopup?.();
	}
	function handleMeasureClick(): void {
		if (measureLongPressTimer) return;
		clearFavoritesTool();
		closeAllMenus();
		controller.setMeasureSubtool?.(controller.activeMeasureSubtool ?? 'measure');
		onOpenStylePopup?.();
	}
	function openBrushMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const opening = !brushPresetMenuOpen;
		closeAllMenus();
		brushPresetMenuOpen = opening;
		if (opening) {
			controller.setTool('brush');
			positionEmNear(e);
		}
	}
	function brushPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		brushLongPressTimer = setTimeout(() => {
			brushLongPressTimer = null;
			closeAllMenus();
			brushPresetMenuOpen = true;
			controller.setTool('brush');
			positionEmFromSaved();
		}, 400);
	}
	function brushPointerUp(): void {
		if (brushLongPressTimer) { clearTimeout(brushLongPressTimer); brushLongPressTimer = null; }
	}
	function brushPointerLeave(): void {
		if (brushLongPressTimer) { clearTimeout(brushLongPressTimer); brushLongPressTimer = null; }
	}
	function selectBrushSubtool(subtool: 'brush' | 'pencil' | 'marker' | 'color-replacement'): void {
		controller.setBrushSubtool(subtool);
		brushPresetMenuOpen = false;
		onOpenStylePopup?.();
	}

	function handleBrushClick(): void {
		clearFavoritesTool();
		closeAllMenus();
		controller.setBrushSubtool(controller.activeBrushSubtool);
		onOpenStylePopup?.();
	}

	function openRetouchMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const opening = !retouchMenuOpen;
		closeAllMenus();
		retouchMenuOpen = opening;
		if (opening) {
			positionEmNear(e);
		}
	}

	function retouchPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		retouchLongPressTimer = setTimeout(() => {
			retouchLongPressTimer = null;
			closeAllMenus();
			retouchMenuOpen = true;
			positionEmFromSaved();
		}, 400);
	}

	function retouchPointerUp(): void {
		if (retouchLongPressTimer) { clearTimeout(retouchLongPressTimer); retouchLongPressTimer = null; }
	}

	function retouchPointerLeave(): void {
		if (retouchLongPressTimer) { clearTimeout(retouchLongPressTimer); retouchLongPressTimer = null; }
	}

	function selectRetouchSubtool(subtool: 'spot-healing-brush' | 'healing-brush' | 'magic-replace' | 'patch' | 'red-eye' | 'content-aware-move' | 'clone-tool' | 'blur' | 'sharpen' | 'smudge' | 'dodge' | 'burn' | 'sponge'): void {
		controller.setRetouchSubtool(subtool);
		retouchMenuOpen = false;
		onOpenStylePopup?.();
	}

	function handleRetouchClick(): void {
		clearFavoritesTool();
		closeAllMenus();
		controller.setRetouchSubtool(controller.activeRetouchSubtool);
		onOpenStylePopup?.();
	}

	function openFillMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const opening = !fillMenuOpen;
		closeAllMenus();
		fillMenuOpen = opening;
		if (opening) { controller.setTool('fill-bucket'); positionEmNear(e); }
	}
	function fillPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		fillLongPressTimer = setTimeout(() => {
			fillLongPressTimer = null;
			closeAllMenus();
			fillMenuOpen = true;
			controller.setTool('fill-bucket');
			positionEmFromSaved();
		}, 400);
	}
	function fillPointerUp(): void {
		if (fillLongPressTimer) { clearTimeout(fillLongPressTimer); fillLongPressTimer = null; }
	}
	function fillPointerLeave(): void {
		if (fillLongPressTimer) { clearTimeout(fillLongPressTimer); fillLongPressTimer = null; }
	}
	function selectFillMode(mode: 'bucket' | 'gradient' | 'smart'): void {
		controller.setFillMode(mode);
		controller.setTool('fill-bucket');
		fillMenuOpen = false;
		onOpenStylePopup?.();
	}

	// 🔍 SEARCH: "shape menu handlers" - open/select/click for shape subtype picker
	function openShapeMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const opening = !shapeMenuOpen;
		closeAllMenus();
		shapeMenuOpen = opening;
		if (opening) positionEmNear(e);
	}
	function shapePointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		shapeLongPressTimer = setTimeout(() => {
			shapeLongPressTimer = null;
			closeAllMenus();
			shapeMenuOpen = true;
			positionEmFromSaved();
		}, 400);
	}
	function shapePointerUp(): void {
		if (shapeLongPressTimer) { clearTimeout(shapeLongPressTimer); shapeLongPressTimer = null; }
	}
	function shapePointerLeave(): void {
		if (shapeLongPressTimer) { clearTimeout(shapeLongPressTimer); shapeLongPressTimer = null; }
	}
	function selectShapeSubtool(type: ShapeSubtool): void {
		controller.setShapeSubtool(type);
		shapeMenuOpen = false;
		onOpenStylePopup?.();
	}
	function handleShapeClick(): void {
		if (shapeLongPressTimer) return; // long-press in progress
		clearFavoritesTool();
		closeAllMenus();
		controller.setShapeSubtool(controller.activeShapeSubtool);
		onOpenStylePopup?.();
	}

	function refreshDrawFavorites(): void {
		drawFavorites = loadDrawFavorites();
	}

	function resolveFavoriteToolEntry(rawToolId: string): ToolEntry | null {
		if (!rawToolId) return null;
		const byId = getToolById(rawToolId);
		if (byId?.controllerTool) {
			const drawMatch = DRAW_TOOLS.find((tool) => tool.controllerTool === byId.controllerTool && !tool.action);
			return drawMatch ?? byId;
		}
		const byControllerTool = ALL_TOOLS.find((tool) => tool.controllerTool === rawToolId && !tool.action);
		if (!byControllerTool?.controllerTool) return null;
		const drawMatch = DRAW_TOOLS.find((tool) => tool.controllerTool === byControllerTool.controllerTool && !tool.action);
		return drawMatch ?? byControllerTool;
	}

	function activeToolFavoriteCandidate(): { toolId: string; label: string } | null {
		const entry =
			DRAW_TOOLS.find((tool) => tool.controllerTool === controller.activeTool && !tool.action) ??
			ALL_TOOLS.find((tool) => tool.controllerTool === controller.activeTool && !tool.action);
		if (!entry) return null;
		return { toolId: entry.id, label: entry.label };
	}

	function isActiveToolFavorited(): boolean {
		const candidate = activeToolFavoriteCandidate();
		if (!candidate) return false;
		return drawFavorites.some((favorite) => favorite.key === toolFavoriteKey(candidate.toolId));
	}

	function toggleCurrentToolFavorite(): void {
		const candidate = activeToolFavoriteCandidate();
		if (!candidate) return;
		const key = toolFavoriteKey(candidate.toolId);
		const exists = drawFavorites.some((favorite) => favorite.key === key);
		if (exists) {
			removeDrawFavorite(key);
			refreshDrawFavorites();
			return;
		}
		upsertDrawFavorite({
			key,
			kind: 'tool',
			label: candidate.label,
			toolId: candidate.toolId,
			createdAt: Date.now()
		});
		refreshDrawFavorites();
	}

	function openFavoritesMenu(e: MouseEvent | PointerEvent): void {
		e.preventDefault();
		e.stopPropagation();
		activateFavoritesTool();
		const opening = !favoritesMenuOpen;
		closeAllMenus();
		favoritesMenuOpen = opening;
		if (opening) {
			refreshDrawFavorites();
			positionEmNear(e);
		}
	}

	function favoritesPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		activateFavoritesTool();
		const btn = (e.currentTarget as HTMLElement);
		emAnchorRect = btn.getBoundingClientRect();
		favoritesLongPressTimer = setTimeout(() => {
			favoritesLongPressTimer = null;
			closeAllMenus();
			favoritesMenuOpen = true;
			refreshDrawFavorites();
			positionEmFromSaved();
		}, 400);
	}

	function favoritesPointerUp(): void {
		if (favoritesLongPressTimer) { clearTimeout(favoritesLongPressTimer); favoritesLongPressTimer = null; }
	}

	function favoritesPointerLeave(): void {
		if (favoritesLongPressTimer) { clearTimeout(favoritesLongPressTimer); favoritesLongPressTimer = null; }
	}

	function removeFavoriteFromMenu(key: string): void {
		removeDrawFavorite(key);
		refreshDrawFavorites();
	}

	function applyFavoriteFromMenu(favorite: DrawFavorite): void {
		clearFavoritesTool();
		if (favorite.kind === 'shape-preset' && favorite.shapePresetId) {
			dispatchApplyDrawFavorite(favorite.key);
			onOpenStylePopup?.();
			favoritesMenuOpen = false;
			return;
		}
		if (favorite.kind === 'tool' && favorite.toolId) {
			const tool = resolveFavoriteToolEntry(favorite.toolId);
			if (tool?.controllerTool) {
				controller.setTool(tool.controllerTool);
				onOpenStylePopup?.();
			}
			favoritesMenuOpen = false;
		}
	}

	function firstFavoriteEntry(): DrawFavorite | null {
		const favorites = loadDrawFavorites();
		for (const favorite of favorites) {
			if (favorite.kind !== 'tool' || !favorite.toolId) continue;
			const tool = resolveFavoriteToolEntry(favorite.toolId);
			if (!tool?.controllerTool) continue;
			return favorite;
		}
		const firstShapePreset = favorites.find((entry) => entry.kind === 'shape-preset' && !!entry.shapePresetId) ?? null;
		if (firstShapePreset) {
			return firstShapePreset;
		}
		return null;
	}

	function handleClick(tool: ToolEntry): void {
		closeAllMenus();
		if (tool.icon !== 'favorites') clearFavoritesTool();
		if (tool.action === 'undo-redo') {
			if (undoRedoToggle === 'undo') { controller.undo(); undoRedoToggle = 'redo'; }
			else { controller.redo(); undoRedoToggle = 'undo'; }
			return;
		}
		if (tool.action === 'toggleView3D') {
			controller.setWorkspaceViewMode(controller.workspaceViewState.mode === '3d' ? '2d' : '3d');
			return;
		}
		if (tool.action === 'toggleSnap') { controller.toggleSnap(); return; }
		if (tool.icon === 'favorites') {
			activateFavoritesTool();
			const initial = firstFavoriteEntry();
			let presetKeyToOpen: string | undefined;
			if (initial?.toolId) {
				const initialTool = resolveFavoriteToolEntry(initial.toolId);
				if (initialTool?.controllerTool) controller.setTool(initialTool.controllerTool);
				presetKeyToOpen = initial.key;
			} else if (initial?.kind === 'shape-preset') {
				presetKeyToOpen = initial.key;
			}
			onOpenStylePopup?.();
			setTimeout(() => {
				dispatchOpenDrawFavoritesPreset(presetKeyToOpen);
			}, 0);
			return;
		}
		if (tool.controllerTool) {
			controller.setTool(tool.controllerTool);
			if (
				tool.icon === 'select' ||
				tool.icon === 'select-area' ||
				tool.icon === 'move' ||
				tool.icon === 'move-selection' ||
				tool.icon === 'pen' ||
				tool.icon === 'fill-bucket'
			) {
				onOpenStylePopup?.();
			}
		}
	}

	function isActive(tool: ToolEntry): boolean {
		if (tool.icon === 'favorites') return favoritesToolActive;
		if (tool.action) return false;
		if (favoritesToolActive) return false;
		// 🔍 SEARCH: "shape group active" - shape button stays active for all shape subtypes
		if (tool.icon === 'rect') return ['rect', 'ellipse', 'polygon'].includes(controller.activeTool);
		if (tool.icon === 'line') return controller.activeTool === 'line' || controller.activeTool === 'offset' || controller.activeTool === 'wall' || controller.activeTool === 'arc' || controller.activeTool === 'bezier';
		if (tool.icon === 'retouch') return ['heal', 'clone', 'blur', 'smudge'].includes(controller.activeTool);
		// 🔍 SEARCH: "area select active" - area-select button stays active for all area selection variants
		// Intent: preserve visual continuity when switching Area Select submenu modes.
		if (tool.icon === 'select-area') return controller.activeTool === 'select-area' || controller.activeTool === 'selection-mask';
		return tool.controllerTool === controller.activeTool && tool.id === controller.activeTool;
	}

	function isToggleOn(tool: ToolEntry): boolean {
		if (tool.action === 'toggleSnap') return controller.snapEnabled;
		if (tool.action === 'toggleView3D') return controller.workspaceViewState.mode === '3d';
		return false;
	}
</script>

{#snippet brushThumb(id: BrushPresetId, hardness: number)}
	<svg class="w-10 h-3.5 shrink-0" viewBox="0 0 40 12" fill="none" xmlns="http://www.w3.org/2000/svg">
		{#if id === 'round-hard'}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="4" stroke-linecap="round" fill="none"/>
		{:else if id === 'round-soft'}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.45"/>
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.7"/>
		{:else if id === 'pencil'}
			<path d="M4,7 L9,5 L14,8 L19,5 L24,8 L29,5 L36,7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
		{:else if id === 'marker'}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="6" stroke-linecap="square" fill="none"/>
		{:else if id === 'crayon'}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="4" stroke-linecap="round" fill="none" stroke-dasharray="4 1.5" opacity="0.8"/>
		{:else if id === 'airbrush'}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none" opacity="0.22"/>
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.45"/>
		{:else if id === 'watercolor'}
			<path d="M4,7 Q12,4 20,7 Q28,10 36,7" stroke="currentColor" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.35"/>
			<path d="M6,7 Q14,5 22,7 Q30,9 36,7" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.5"/>
		{:else if id === 'oil'}
			<path d="M4,5 Q12,8 20,5 Q28,2 36,6" stroke="currentColor" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.8"/>
		{:else if id === 'calligraphy'}
			<path d="M4,9 L20,3 L36,9" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.9"/>
		{:else if id === 'flat'}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="3" stroke-linecap="square" fill="none"/>
		{:else}
			<path d="M4,6 Q20,6 36,6" stroke="currentColor" stroke-width="3" stroke-linecap="round" fill="none" opacity={hardness}/>
		{/if}
	</svg>
{/snippet}

{#snippet toolButton(tool: ToolEntry)}
	<div class={tool.icon === 'line' || tool.icon === 'tape-measure' || tool.icon === 'brush' || tool.icon === 'retouch' || tool.icon === 'fill-bucket' || tool.icon === 'rect' || tool.icon === 'select' || tool.icon === 'select-area' || tool.icon === 'favorites' ? 'relative grid' : 'contents'}>
	   <button
		   class={`btn btn-xs h-7 min-h-7 px-1 justify-center relative
			   ${isActive(tool) ? 'btn-primary' : isToggleOn(tool) ? 'btn-ghost ring-1 ring-info text-info' : 'btn-ghost'}
			   ${!tool.flags.implemented && !tool.action ? 'opacity-70 pointer-events-none' : ''}`}
		   onclick={tool.icon === 'line' ? handleLineClick : tool.icon === 'tape-measure' ? handleMeasureClick : tool.icon === 'rect' ? handleShapeClick : tool.icon === 'brush' ? handleBrushClick : tool.icon === 'retouch' ? handleRetouchClick : tool.icon === 'select-area' ? (e) => handleAreaClick(e as MouseEvent) : tool.icon === 'select' ? () => handleClick(tool) : tool.icon === 'eraser' ? (e) => handleEraserClick(e as MouseEvent) : tool.icon === 'pen' ? () => handleClick(tool) : () => handleClick(tool)}
		   oncontextmenu={tool.icon === 'line' ? openLineMenu : tool.icon === 'tape-measure' ? openMeasureMenu : tool.icon === 'brush' ? openBrushMenu : tool.icon === 'retouch' ? openRetouchMenu : tool.icon === 'fill-bucket' ? openFillMenu : tool.icon === 'rect' ? openShapeMenu : tool.icon === 'select' ? openSelectMenu : tool.icon === 'select-area' ? openAreaMenu : tool.icon === 'eraser' ? openEraserMenu : tool.icon === 'pen' ? openPenMenu : tool.icon === 'favorites' ? openFavoritesMenu : undefined}
		   onpointerdown={tool.icon === 'line' ? linePointerDown : tool.icon === 'tape-measure' ? measurePointerDown : tool.icon === 'brush' ? brushPointerDown : tool.icon === 'retouch' ? retouchPointerDown : tool.icon === 'fill-bucket' ? fillPointerDown : tool.icon === 'rect' ? shapePointerDown : tool.icon === 'select' ? selectPointerDown : tool.icon === 'select-area' ? areaPointerDown : tool.icon === 'eraser' ? eraserPointerDown : tool.icon === 'pen' ? penPointerDown : tool.icon === 'favorites' ? favoritesPointerDown : undefined}
		   onpointerup={tool.icon === 'line' ? linePointerUp : tool.icon === 'tape-measure' ? measurePointerUp : tool.icon === 'brush' ? brushPointerUp : tool.icon === 'retouch' ? retouchPointerUp : tool.icon === 'fill-bucket' ? fillPointerUp : tool.icon === 'rect' ? shapePointerUp : tool.icon === 'select' ? selectPointerUp : tool.icon === 'select-area' ? areaPointerUp : tool.icon === 'eraser' ? eraserPointerUp : tool.icon === 'pen' ? penPointerUp : tool.icon === 'favorites' ? favoritesPointerUp : undefined}
		   onpointerleave={tool.icon === 'line' ? linePointerLeave : tool.icon === 'tape-measure' ? measurePointerLeave : tool.icon === 'brush' ? brushPointerLeave : tool.icon === 'retouch' ? retouchPointerLeave : tool.icon === 'fill-bucket' ? fillPointerLeave : tool.icon === 'rect' ? shapePointerLeave : tool.icon === 'select' ? selectPointerLeave : tool.icon === 'select-area' ? areaPointerLeave : tool.icon === 'eraser' ? eraserPointerLeave : tool.icon === 'pen' ? penPointerLeave : tool.icon === 'favorites' ? favoritesPointerLeave : undefined}
		   title={tool.action === 'undo-redo' ? (undoRedoToggle === 'undo' ? 'Undo (Ctrl+Z)' : 'Redo (Ctrl+Shift+Z)') : tool.tooltip}
		   aria-label={tool.tooltip}
	   >
		<span class="w-4 h-4 flex items-center justify-center">
			{#if tool.icon === 'select'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l14 9-7 1-4 7z"/></svg>
				<!-- triangle indicator: click to open select extension menu -->
				   <div
					   role="button"
					   tabindex="0"
					   aria-label="Selection mode"
					   class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					   onclick={(e) => { e.stopPropagation(); openSelectMenu(e); }}
					   onpointerdown={(e) => e.stopPropagation()}
					   onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); selectMenuOpen = !selectMenuOpen; } }}
				   >
					   <svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				   </div>
				   {#if tool.icon === 'select' && selectMenuOpen}
					   <!-- 🔍 SEARCH: "select menu line parity" - keep Select menu visual states aligned with Line menu styling -->
					   <!-- Intent: Use neutral active-state/background typography to prevent theme-dependent blue/violet contrast mismatch. -->
					   <!-- svelte-ignore a11y_no_static_element_interactions -->
					   <div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[140px] select-none"
						   style={`left:${emX}px; top:${emY}px;`}
						   onpointermove={emPointerMove} onpointerup={emPointerUp}>
						   <!-- svelte-ignore a11y_no_static_element_interactions -->
						   <div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
							   <span class="text-[10px] font-medium opacity-60">Object Select</span>
							   <div role="button" tabindex="0" class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100 flex items-center justify-center" onpointerdown={(e) => { e.stopPropagation(); selectMenuOpen = false; }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); selectMenuOpen = false; } }} aria-label="Close">
								   <svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
							   </div>
						   </div>
						   <div class="py-1">
							   <div role="button" tabindex="0"
								   class={extensionMenuRowClass(controller.activeTool === 'select', true)}
								   title="Select and move whole objects. Drag handles to resize or rotate."
								   aria-label="Object Select"
								   onclick={() => selectMenuAction('object')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMenuAction('object'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 3l14 9-7 1-4 7z"/></svg>
								   <span>Object Select</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">V</span>
							   </div>
							   <div role="button" tabindex="0"
								   class={extensionMenuRowClass(controller.activeTool === 'select', true)}
								   title="Drag a rectangle to select multiple objects inside the box."
								   aria-label="Box Select"
								   onclick={() => selectMenuAction('box')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMenuAction('box'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" stroke-dasharray="4 2"/><path d="M8 8h8v8H8z" opacity="0.45"/></svg>
								   <span>Box Select</span>
							   </div>
							   <div role="button" tabindex="0"
								   class={extensionMenuRowClass(controller.activeTool === 'lasso', true)}
								   title="Draw a freeform loop to select objects inside it."
								   aria-label="Lasso Select"
								   onclick={() => selectMenuAction('lasso')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMenuAction('lasso'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="8" ry="6"/><path d="M4 12c0-4 8-8 8-8s8 4 8 8-8 8-8 8-8-4-8-8z" opacity="0.5"/></svg>
								   <span>Lasso Select</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">Q</span>
							   </div>
							   <div role="button" tabindex="0"
								   class={extensionMenuRowClass(controller.activeTool === 'select', true)}
								   title="Select an entire path or shape as one object."
								   aria-label="Path Select"
								   onclick={() => selectMenuAction('path')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMenuAction('path'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6h12v12H6z" opacity="0.5"/><path d="M9 9c0-1.5 1.5-3 3-3s3 1.5 3 3-1.5 3-3 3-3 1.5-3 3 1.5 3 3 3"/></svg>
								   <span>Path Select</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">Shift+V</span>
							   </div>
							   <div role="button" tabindex="0"
								   class={extensionMenuRowClass(controller.activeTool === 'node-edit', true)}
								   title="Select points and segments of a shape or path."
								   aria-label="Direct Select"
								   onclick={() => selectMenuAction('direct')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMenuAction('direct'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="7" cy="17" r="2"/><circle cx="17" cy="7" r="2"/><path d="M7 17L17 7"/></svg>
								   <span>Direct Select</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">A</span>
							   </div>
							   <div role="button" tabindex="0"
								   class={extensionMenuRowClass(controller.activeTool === 'node-edit', true)}
								   title="Edit nodes and handles to change the shape."
								   aria-label="Node Edit"
								   onclick={() => selectMenuAction('node')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMenuAction('node'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 2v8M12 14v8M2 12h8M14 12h8"/></svg>
								   <span>Node Edit</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">N</span>
							   </div>
						   </div>
					   </div>
				{/if}
			{:else if tool.icon === 'select-area'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<rect x="4" y="4" width="16" height="16" stroke-dasharray="4 2"/>
					<path d="M8 8h8v8H8z" opacity={controller.activeTool === 'select-area' || controller.activeTool === 'selection-mask' ? '0.95' : '0.45'}/>
				</svg>
				<div
					role="button"
					tabindex="0"
					aria-label="Area Select mode"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openAreaMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); areaMenuOpen = !areaMenuOpen; } }}
				>
					<svg
						viewBox="0 0 6 6"
						class={`w-2 h-2 transition-colors ${controller.activeTool === 'select-area' || controller.activeTool === 'selection-mask' ? 'text-current/95' : 'text-base-content/40 hover:text-base-content/80'}`}
						fill="currentColor"
					><polygon points="6,0 6,6 0,6"/></svg>
				</div>
				{#if tool.icon === 'select-area' && areaMenuOpen}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[190px] select-none"
						style={`left:${emX}px; top:${emY}px;`}
						onpointermove={emPointerMove} onpointerup={emPointerUp}>
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
							<span class="text-[10px] font-medium opacity-60">Area Select</span>
							<div role="button" tabindex="0" class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100 flex items-center justify-center" onpointerdown={(e) => { e.stopPropagation(); areaMenuOpen = false; }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); areaMenuOpen = false; } }} aria-label="Close">
								<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
							</div>
						</div>
						<div class="py-1">
							<div role="button" tabindex="0" class={extensionMenuRowClass(areaMenuMode === 'rect', true)} title="Drag a rectangle to select an area." aria-label="Rectangle Select" onclick={() => areaMenuAction('rect')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); areaMenuAction('rect'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" stroke-dasharray="4 2"/></svg>
								<span>Rectangle Select</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">M</span>
							</div>
							<div role="button" tabindex="0" class={extensionMenuRowClass(areaMenuMode === 'ellipse', true)} title="Drag an ellipse or circle to select an area." aria-label="Ellipse Select" onclick={() => areaMenuAction('ellipse')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); areaMenuAction('ellipse'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="8" ry="6"/></svg>
								<span>Ellipse Select</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">Shift+M</span>
							</div>
							<div role="button" tabindex="0" class={extensionMenuRowClass(areaMenuMode === 'lasso', true)} title="Draw a freeform shape to select an area." aria-label="Lasso Area" onclick={() => areaMenuAction('lasso')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); areaMenuAction('lasso'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12c0-5 4-8 8-8 5 0 8 3 8 8s-3 8-8 8c-4 0-8-3-8-8z"/></svg>
								<span>Lasso Area</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">Shift+L</span>
							</div>
							<div role="button" tabindex="0" class={extensionMenuRowClass(areaMenuMode === 'polygon', true)} title="Click point by point to create a straight-edge area selection." aria-label="Polygon Select" onclick={() => areaMenuAction('polygon')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); areaMenuAction('polygon'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/></svg>
								<span>Polygon Select</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">Shift+P</span>
							</div>
							<div role="button" tabindex="0" class={extensionMenuRowClass(areaMenuMode === 'wand', true)} title="Select a similar-color area with one click." aria-label="Magic Wand" onclick={() => areaMenuAction('wand')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); areaMenuAction('wand'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 19l6-6"/><path d="M13 11l6-6"/><path d="M3 21l2-2"/><path d="M11 3l2-2"/><path d="M16 8l5 5"/></svg>
								<span>Magic Wand</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">Y</span>
							</div>
							<div class="my-1 border-t border-base-300/60"></div>
							<div role="button" tabindex="0" class={extensionMenuRowClass(areaMenuMode === 'mask', true)} title="Draw a persistent freehand area mask item for export-time masking." aria-label="Area Mask" onclick={() => areaMenuAction('mask')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); areaMenuAction('mask'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 8c0-2 2-4 4-4h6c2 0 4 2 4 4v6c0 2-2 4-4 4H9c-2 0-4-2-4-4z" opacity="0.22" fill="currentColor" stroke="none"/><path d="M5 8c0-2 2-4 4-4h6c2 0 4 2 4 4v6c0 2-2 4-4 4H9c-2 0-4-2-4-4z" stroke-dasharray="3 2"/></svg>
								<span>Area Mask</span>
							</div>
							{#if areaMenuMode === 'wand'}
								<div class="my-1 border-t border-base-300/60"></div>
								<div class="px-2 pb-1 text-base-content">
									<div class="text-[10px] font-medium opacity-65 mb-1">Magic Wand</div>
									<div class="flex items-center gap-1 mb-1">
											<span
												class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help"
												data-tip={WAND_TOOLTIP_MODE}
											>Mode</span>
										<select
											class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-200 px-1 outline-none"
											value={controller.fillContiguous ? 'connected' : 'similar'}
											onchange={(e) => controller.setWandMode((e.target as HTMLSelectElement).value as 'connected' | 'similar')}
										>
											<option value="connected">Connected</option>
											<option value="similar">Similar</option>
										</select>
									</div>
									<div class="flex items-center gap-1 mb-1">
										<span
											class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help"
											data-tip={WAND_TOOLTIP_TOL}
										>Tol.</span>
										<input
											type="range"
											class="flex-1 min-w-0"
											style={`--pct:${Math.round((controller.fillTolerance / 255) * 100)}%`}
											min="0"
											max="255"
											value={controller.fillTolerance}
											oninput={(e) => controller.setFillTolerance(Number((e.target as HTMLInputElement).value))}
										/>
										<input
											type="number"
											class="input input-xs w-8 text-center no-spin border-none rounded-[4px] bg-base-200 px-0 text-[11px] shrink-0"
											min="0"
											max="255"
											value={controller.fillTolerance}
											oninput={(e) => {
												const v = Number((e.target as HTMLInputElement).value);
												if (Number.isFinite(v) && v >= 0 && v <= 255) controller.setFillTolerance(v);
											}}
										/>
									</div>
									<div class="flex items-center gap-1 mb-1">
										<span
											class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help"
											data-tip={WAND_TOOLTIP_AA}
										>AA</span>
										<label class="flex items-center gap-2 text-[11px]">
											<input
												type="checkbox"
												class="toggle toggle-xs toggle-info"
												checked={controller.wandAntiAlias}
												onchange={(e) => controller.setWandAntiAlias((e.target as HTMLInputElement).checked)}
											/>
										</label>
									</div>
									<div class="flex items-center gap-1">
										<span
											class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help"
											data-tip={WAND_TOOLTIP_SAMPLE}
										>Sample</span>
										<label class="flex items-center gap-2 text-[11px]">
											<input
												type="checkbox"
												class="toggle toggle-xs toggle-info"
												checked={controller.fillAllLayers}
												onchange={(e) => controller.setFillAllLayers((e.target as HTMLInputElement).checked)}
											/>
										</label>
									</div>
								</div>
							{/if}
						</div>
					</div>
				{/if}
			{:else if tool.icon === 'move'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M2 12h20"/><path d="M12 2l-3 3M12 2l3 3"/><path d="M12 22l-3-3M12 22l3-3"/><path d="M2 12l3-3M2 12l3 3"/><path d="M22 12l-3-3M22 12l-3 3"/></svg>
			{:else if tool.icon === 'move-selection'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<rect x="5" y="5" width="14" height="14" stroke-dasharray="3 2"/>
					<path d="M12 7v10M7 12h10" opacity="0.9"/>
				</svg>
			{:else if tool.icon === 'view-3d-toggle'}
				<span class="text-[10px] font-semibold leading-none tracking-tight">3D</span>
			{:else if tool.icon === 'brush'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.37 2.63a2.12 2.12 0 0 1 3 3L14 13l-4 1 1-4z"/><path d="M9 14c-2 2-3 4-3 6 0 1 1 2 3 2s3-.5 3-2c0-1.5-1-3-3-6"/></svg>
				<!-- triangle indicator: click to open brush preset menu -->
				<div
					role="button"
					tabindex="-1"
					aria-label="Brush preset"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openBrushMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); brushPresetMenuOpen = !brushPresetMenuOpen; } }}
				>
					<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				</div>
			{:else if tool.icon === 'retouch'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3-3"/><path d="M8 11h6"/></svg>
				<div
					role="button"
					tabindex="-1"
					aria-label="Retouch mode"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openRetouchMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); retouchMenuOpen = !retouchMenuOpen; } }}
				>
					<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				</div>
			   {:else if tool.icon === 'eraser'}
				   <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20H7L3 16c-.8-.8-.8-2 0-2.8L14.6 1.6c.8-.8 2-.8 2.8 0l4 4c.8.8.8 2 0 2.8L12 18"/><path d="M6 12l6 6"/></svg>
				   <!-- triangle indicator: click to open eraser extension menu -->
				   <div
					   role="button"
					   tabindex="0"
					   aria-label="Eraser mode"
					   class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					   onclick={(e) => { e.stopPropagation(); openEraserMenu(e); }}
					   onpointerdown={(e) => e.stopPropagation()}
					   onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); eraserMenuOpen = !eraserMenuOpen; } }}
				   >
					   <svg viewBox="0 0 6 6" class={`w-2 h-2 transition-colors ${controller.activeTool === 'eraser' ? 'text-current/95' : 'text-base-content/40 hover:text-base-content/80'}`} fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				   </div>
				   {#if tool.icon === 'eraser' && eraserMenuOpen}
					   <!-- svelte-ignore a11y_no_static_element_interactions -->
					   <div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[160px] select-none text-base-content"
						   style={`left:${emX}px; top:${emY}px;`}
						   onpointerdown={(e) => e.stopPropagation()}
						   onpointermove={emPointerMove} onpointerup={emPointerUp}>
						   <!-- svelte-ignore a11y_no_static_element_interactions -->
						   <div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
							   <span class="text-[10px] font-medium opacity-60">Eraser</span>
							   <div role="button" tabindex="0" class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100 flex items-center justify-center" onpointerdown={(e) => { e.stopPropagation(); eraserMenuOpen = false; }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuOpen = false; } }} aria-label="Close">
								   <svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
							   </div>
						   </div>
						   <div class="py-1">
							   <div class={extensionMenuRowClass(controller.eraserMode === 'smart', true)}
								title={ERASER_MENU_TOOLTIPS.smart}
								role="button" tabindex="0" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); eraserMenuAction('smart'); }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuAction('smart'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12h7"/><path d="M14 12h6"/><circle cx="12" cy="12" r="2.5"/></svg>
								   <span>Smart Eraser</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">Auto</span>
							   </div>
							   <div class={extensionMenuRowClass(controller.eraserMode === 'object', true)}
								title={ERASER_MENU_TOOLTIPS.object}
								role="button" tabindex="0" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); eraserMenuAction('object'); }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuAction('object'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M8 8h8v8H8z" opacity="0.45"/></svg>
								   <span>Object Eraser</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">Alt</span>
							   </div>
							   <div class={extensionMenuRowClass(controller.eraserMode === 'background', true)}
								title={ERASER_MENU_TOOLTIPS.background}
								role="button" tabindex="0" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); eraserMenuAction('background'); }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuAction('background'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 18h16"/><path d="M7 15l10-10"/></svg>
								   <span>Background Eraser</span>
								   <span class="ml-auto text-[9px] opacity-40" role="presentation">Shift</span>
							   </div>
							<div class={extensionMenuRowClass(controller.eraserMode === 'magic', true)}
								title={ERASER_MENU_TOOLTIPS.magic}
								role="button" tabindex="0" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); eraserMenuAction('magic'); }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuAction('magic'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20l8-8"/><path d="M11 5l2-2"/><path d="M15 9l2-2"/><path d="M17 13l2-2"/></svg>
								<span>Magic Eraser</span>
							</div>
							<div class={extensionMenuRowClass(controller.eraserMode === 'segment', true)}
								title={ERASER_MENU_TOOLTIPS.segment}
								role="button" tabindex="0" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); eraserMenuAction('segment'); }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuAction('segment'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="12" x2="20" y2="12"/><rect x="10" y="10" width="4" height="4"/></svg>
								<span>Segment Eraser</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">Shift+E</span>
							</div>
							<div class={extensionMenuRowClass(controller.eraserMode === 'point', true)}
								title={ERASER_MENU_TOOLTIPS.point}
								role="button" tabindex="0" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); eraserMenuAction('point'); }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); eraserMenuAction('point'); } }}>
								<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="2"/><rect x="10" y="10" width="4" height="4" opacity="0.3"/></svg>
								<span>Point Eraser</span>
								<span class="ml-auto text-[9px] opacity-40" role="presentation">Shift+Alt+E</span>
							</div>
						   </div>
					   </div>
				   {/if}
			   {:else if tool.icon === 'pen'}
				   <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838.838-2.872a2 2 0 0 1 .506-.855z"/></svg>
				   <!-- triangle indicator: click to open pen extension menu -->
				   <div
					   role="button"
					   tabindex="0"
					   aria-label="Pen mode"
					   class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					   onclick={(e) => { e.stopPropagation(); openPenMenu(e); }}
					   onpointerdown={(e) => e.stopPropagation()}
					   onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); penMenuOpen = !penMenuOpen; } }}
				   >
					   <svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				   </div>
				   {#if tool.icon === 'pen' && penMenuOpen}
					   <!-- svelte-ignore a11y_no_static_element_interactions -->
					   <div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[160px] select-none"
						   style={`left:${emX}px; top:${emY}px;`}
						   onpointermove={emPointerMove} onpointerup={emPointerUp}>
						   <!-- svelte-ignore a11y_no_static_element_interactions -->
						   <div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
							   <span class="text-[10px] font-medium opacity-60">Pen / Path</span>
							   <div role="button" tabindex="0" class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100 flex items-center justify-center" onpointerdown={(e) => { e.stopPropagation(); penMenuOpen = false; }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); penMenuOpen = false; } }} aria-label="Close">
								   <svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
							   </div>
						   </div>
						   <div class="py-1">
							   <div class={extensionMenuRowClass(controller.penMode === 'pen')}
								   role="button" tabindex="0" onclick={() => penMenuAction('pen')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); penMenuAction('pen'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838.838-2.872a2 2 0 0 1 .506-.855z"/></svg>
								   <span>Pen</span>
							   </div>
							   <div class={extensionMenuRowClass(controller.penMode === 'bezier')}
								   role="button" tabindex="0" onclick={() => penMenuAction('bezier')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); penMenuAction('bezier'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20C4 8 20 8 20 20"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="20" r="1.5"/></svg>
								   <span>Bezier</span>
							   </div>
							   <div class={extensionMenuRowClass(controller.penMode === 'arc')}
								   role="button" tabindex="0" onclick={() => penMenuAction('arc')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); penMenuAction('arc'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20A8 8 0 0 1 20 20"/></svg>
								   <span>Arc</span>
							   </div>
							   <div class={extensionMenuRowClass(controller.penMode === 'pie')}
								   role="button" tabindex="0" onclick={() => penMenuAction('pie')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); penMenuAction('pie'); } }}>
								   <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 12L20 20A8 8 0 1 1 12 4v8z"/></svg>
								   <span>Pie</span>
							   </div>
						   </div>
					   </div>
				   {/if}
			{:else if tool.icon === 'text'}
			<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4L6 20"/><path d="M12 4l6 16"/><path d="M8 14h8"/></svg>
			<!-- triangle indicator: click to open text extension menu -->
			<div
				role="button"
				tabindex="0"
				aria-label="Text mode"
				class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
				onclick={(e) => { e.stopPropagation(); openTextMenu(e); }}
				onpointerdown={(e) => e.stopPropagation()}
				onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); textMenuOpen = !textMenuOpen; } }}
			>
				<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
			</div>
			{#if tool.icon === 'text' && textMenuOpen}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[160px] select-none"
					style={`left:${emX}px; top:${emY}px;`}
					onpointermove={emPointerMove} onpointerup={emPointerUp}>
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
						<span class="text-[10px] font-medium opacity-60">Text</span>
						<div role="button" tabindex="0" class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100 flex items-center justify-center" onpointerdown={(e) => { e.stopPropagation(); textMenuOpen = false; }} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); textMenuOpen = false; } }} aria-label="Close">
							<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
						</div>
					</div>
					<div class="py-1">
						<div class={extensionMenuRowClass(controller.textMode === 'text')}
							role="button" tabindex="0" onclick={() => textMenuAction('text')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); textMenuAction('text'); } }}>
							<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20V4h16v16"/><path d="M9 4v16"/></svg>
							<span>Text</span>
						</div>
						<div class={extensionMenuRowClass(controller.textMode === 'vector-annotation')}
							role="button" tabindex="0" onclick={() => textMenuAction('vector-annotation')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); textMenuAction('vector-annotation'); } }}>
							<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12h8"/><path d="M12 8v8"/></svg>
							<span>Vector Annotation</span>
						</div>
					</div>
				</div>
			{/if}
			{:else if tool.icon === 'line'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					{#if controller.activeLineSubtool === 'double-line'}
						<polygon points="4.5,18.5 18.5,4.5 21.5,7.5 7.5,21.5" fill="currentColor" opacity="0.18" stroke="none"/>
						<line x1="4.5" y1="18.5" x2="18.5" y2="4.5" stroke-dasharray={LINE_STYLES.find(s => s.id === controller.lineStyle)?.dasharray || undefined}/>
						<line x1="7.5" y1="21.5" x2="21.5" y2="7.5" stroke-dasharray={LINE_STYLES.find(s => s.id === controller.lineStyle)?.dasharray || undefined} opacity="0.8"/>
					{:else if controller.activeLineSubtool === 'arc'}
						<path d="M5 19A10 10 0 0 1 19 5"/>
					{:else if controller.activeLineSubtool === 'bezier'}
						<path d="M5 19C8 6 16 18 19 5"/>
					{:else if controller.lineStyle === 'revision'}
						<path d="M5,19 A3.5,3.5,0,0,1,12,12 A3.5,3.5,0,0,1,19,5" fill="none"/>
					{:else}
						<line x1="5" y1="19" x2="19" y2="5" stroke-dasharray={LINE_STYLES.find(s => s.id === controller.lineStyle)?.dasharray || undefined}/>
					{/if}
				</svg>
				<!-- triangle: larger hit area, small visual -->
				<div
					role="button"
					tabindex="-1"
					aria-label="Line type"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openLineMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); lineStyleMenuOpen = !lineStyleMenuOpen; } }}
				>
					<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				</div>
			{:else if tool.icon === 'tape-measure'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					{#if controller.activeMeasureSubtool === 'guide-point'}
						<path d="M12 4v16M4 12h16" opacity="0.95"/>
						<circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/>
					{:else if controller.activeMeasureSubtool === 'guide-lines'}
						<path d="M6 6h12" stroke-dasharray="3 2"/>
						<path d="M12 4v16" stroke-dasharray="3 2" opacity="0.85"/>
					{:else if controller.activeMeasureSubtool === 'auto-dimensions'}
						<path d="M6 7v10M18 7v10" opacity="0.82"/>
						<path d="M6 17h12" stroke-dasharray="4 2"/>
						<path d="M9 13h6" opacity="0.92"/>
					{:else if controller.activeMeasureSubtool === 'dimension'}
						<path d="M6 7v10M18 7v10" opacity="0.82"/>
						<path d="M6 17h12" stroke-dasharray="4 2"/>
					{:else}
						<line x1="5" y1="18" x2="19" y2="6" stroke-dasharray="4 2"/>
						<circle cx="5" cy="18" r="1.75" fill="currentColor" stroke="none"/>
						<circle cx="19" cy="6" r="1.75" fill="currentColor" stroke="none"/>
					{/if}
				</svg>
				<div
					role="button"
					tabindex="-1"
					aria-label="Measure mode"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openMeasureMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); measureMenuOpen = !measureMenuOpen; } }}
				>
					<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				</div>
			{:else if tool.icon === 'offset'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<line x1="5" y1="17" x2="19" y2="3" opacity="0.95"/>
					<line x1="8" y1="20" x2="22" y2="6" opacity="0.75"/>
				</svg>
			{:else if tool.icon === 'arrow'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="19" x2="19" y2="5"/><path d="M13 5h6v6"/></svg>
			{:else if tool.icon === 'rect'}
				<!-- 🔍 SEARCH: "shape subtype icon" - shows active shape variant in button -->
				{#if controller.activeShapeSubtool === 'ellipse'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="10" ry="7"/></svg>
				{:else if controller.activeShapeSubtool === 'polygon'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/></svg>
				{:else if controller.activeShapeSubtool === 'rounded-rect'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="5"/></svg>
				{:else}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1"/></svg>
				{/if}
				<!-- triangle indicator: click to open shape picker -->
				<div
					role="button"
					tabindex="-1"
					aria-label="Shape type"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openShapeMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); shapeMenuOpen = !shapeMenuOpen; } }}
				>
					<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				</div>
			{:else if tool.icon === 'ellipse'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="10" ry="7"/></svg>
			{:else if tool.icon === 'fill-bucket'}
			{#if controller.fillMode === 'gradient'}
				<!-- gradient icon when gradient mode active -->
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="tb-grad-icon" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity="1"/><stop offset="100%" stop-color="currentColor" stop-opacity="0.15"/></linearGradient></defs><rect x="3" y="3" width="18" height="18" rx="2" fill="url(#tb-grad-icon)" stroke="currentColor"/><line x1="3" y1="21" x2="21" y2="3" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 2"/></svg>
			{:else if controller.fillMode === 'smart'}
				<!-- smart fill icon -->
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8" opacity="0.7"/><path d="M8 12h8"/><path d="M12 8v8"/><path d="M4 12h2M18 12h2M12 4v2M12 18v2" opacity="0.55"/></svg>
			{:else}
				<!-- bucket icon -->
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 14c0 2.2-1.8 4-4 8-2.2-4-4-5.8-4-8a4 4 0 0 1 8 0z"/><path d="M3 3l18 18"/><path d="M5 5C3.5 6.5 3 8.3 3 10c0 3.9 3.1 7 7 7"/><path d="M10.5 2.5 20 12l-5 5"/></svg>
			{/if}
			<!-- triangle indicator -->
			<div
				role="button"
				tabindex="-1"
				aria-label="Fill mode"
				class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
				onclick={(e) => { e.stopPropagation(); openFillMenu(e); }}
				onpointerdown={(e) => e.stopPropagation()}
				onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); fillMenuOpen = !fillMenuOpen; } }}
			>
				<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
			</div>
			{:else if tool.icon === 'picker'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 22l1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="M15 6l3.5-3.5a2.121 2.121 0 0 1 3 3L18 9l.5.5a2.121 2.121 0 0 1-3 3l-3-3"/></svg>
			{:else if tool.icon === 'undo-redo'}
				{#if undoRedoToggle === 'undo'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 14l-4-4 4-4"/><path d="M5 10h8a6 6 0 1 1 0 12h-1"/></svg>
				{:else}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 14l4-4-4-4"/><path d="M19 10h-8a6 6 0 1 0 0 12h1"/></svg>
				{/if}
			{:else if tool.icon === 'straighten'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="2" y1="18" x2="22" y2="6"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/></svg>
			{:else if tool.icon === 'favorites'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
				<div
					role="button"
					tabindex="-1"
					aria-label="Favorites list"
					class="absolute bottom-0 right-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
					onclick={(e) => { e.stopPropagation(); openFavoritesMenu(e); }}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); favoritesMenuOpen = !favoritesMenuOpen; } }}
				>
					<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
				</div>
			{:else if tool.icon === 'snap'}
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="3"/></svg>
			{/if}
		</span>
	</button>
	{#if tool.icon === 'rect' && shapeMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[160px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Shapes</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); shapeMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
			{#each SHAPE_OPTIONS as opt}
				<button
					class={extensionMenuRowClass(controller.activeShapeSubtool === opt.id)}
					onclick={() => selectShapeSubtool(opt.id)}
				>
					<svg class="w-5 h-4 shrink-0" viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
						{#if opt.id === 'ellipse'}
							<ellipse cx="10" cy="7" rx="9" ry="6"/>
						{:else if opt.id === 'polygon'}
							<polygon points="10,1 18,5.5 18,10.5 10,13 2,10.5 2,5.5"/>
						{:else}
							<rect x="1" y="2" width="18" height="10" rx={opt.rx}/>
						{/if}
					</svg>
					<span>{opt.label}</span>
				</button>
			{/each}
				{#if controller.activeShapeSubtool === 'rect' || controller.activeShapeSubtool === 'rounded-rect'}
					<div class="mt-1 px-2 pt-1 border-t border-base-300/60 text-[10px] opacity-70">
						Alt-click edge to cut and continue.
					</div>
				{/if}
			</div>
		</div>
	{/if}
	{#if tool.icon === 'line' && lineStyleMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[170px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Line</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); lineStyleMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
			{#each LINE_SUBTOOLS as opt}
				<button
					class={extensionMenuRowClass(controller.activeLineSubtool === opt.id, true)}
					onclick={() => selectLineSubtool(opt.id)}
				>
					<svg class="w-10 h-3 shrink-0" viewBox="0 0 40 6" fill="none">
						{#if opt.id === 'double-line'}
							<polygon points="1,1.2 39,1.2 39,4.8 1,4.8" fill="currentColor" opacity="0.18" stroke="none" />
							<line x1="1" y1="1.75" x2="39" y2="1.75" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-dasharray={LINE_STYLES.find(s => s.id === controller.lineStyle)?.dasharray || undefined} />
							<line x1="1" y1="4.25" x2="39" y2="4.25" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-dasharray={LINE_STYLES.find(s => s.id === controller.lineStyle)?.dasharray || undefined} opacity="0.8" />
						{:else if opt.id === 'arc'}
							<path d="M2 5A14 14 0 0 1 38 1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none" />
						{:else if opt.id === 'bezier'}
							<path d="M1 5C9 0.5 31 5.5 39 1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none" />
						{:else if controller.lineStyle === 'revision'}
							<path d="M1,3 A4.75,4.75,0,0,1,10.5,3 A4.75,4.75,0,0,1,20,3 A4.75,4.75,0,0,1,29.5,3 A4.75,4.75,0,0,1,39,3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none" />
						{:else}
							<line x1="1" y1="3" x2="39" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-dasharray={LINE_STYLES.find(s => s.id === controller.lineStyle)?.dasharray || undefined} />
						{/if}
					</svg>
					<span>{opt.label}</span>
					<span class="ml-auto text-[9px] opacity-40">{opt.shortcut}</span>
				</button>
			{/each}
			</div>
		</div>
	{/if}
	{#if tool.icon === 'tape-measure' && measureMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[196px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Tape Measure</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); measureMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
			{#each MEASURE_SUBTOOLS as opt}
				<button
					class={extensionMenuRowClass(controller.activeMeasureSubtool === opt.id, true)}
					onclick={() => selectMeasureSubtool(opt.id)}
					title={opt.tooltip}
				>
					<svg class="w-5 h-4 shrink-0" viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
						{#if opt.id === 'guide-point'}
							<path d="M10 1v12M1 7h18" stroke-dasharray="2.2 1.4"/>
							<circle cx="10" cy="7" r="1.8" fill="currentColor" stroke="none"/>
						{:else if opt.id === 'guide-lines'}
							<path d="M2 3h16" stroke-dasharray="2.2 1.4"/>
							<path d="M10 1v12" stroke-dasharray="2.2 1.4" opacity="0.85"/>
						{:else if opt.id === 'auto-dimensions'}
							<path d="M3 2.5v9"/>
							<path d="M17 2.5v9"/>
							<path d="M3 11h14" stroke-dasharray="3 2"/>
							<path d="M6 7h8" opacity="0.92"/>
						{:else if opt.id === 'dimension'}
							<path d="M3 2.5v9"/>
							<path d="M17 2.5v9"/>
							<path d="M3 11h14" stroke-dasharray="3 2"/>
						{:else}
							<line x1="2" y1="12" x2="18" y2="2" stroke-dasharray="3 2"/>
							<circle cx="2" cy="12" r="1.3" fill="currentColor" stroke="none"/>
							<circle cx="18" cy="2" r="1.3" fill="currentColor" stroke="none"/>
						{/if}
					</svg>
					<span>{opt.label}</span>
					<span class="ml-auto text-[9px] opacity-40">{opt.shortcut}</span>
				</button>
			{/each}
			</div>
		</div>
	{/if}
	{#if tool.icon === 'fill-bucket' && fillMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[120px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Fill Mode</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); fillMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
			<button
				class={extensionMenuRowClass(controller.fillMode === 'bucket')}
				onclick={() => selectFillMode('bucket')}
			>
				<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 14c0 2.2-1.8 4-4 8-2.2-4-4-5.8-4-8a4 4 0 0 1 8 0z"/><path d="M3 3l18 18"/><path d="M5 5C3.5 6.5 3 8.3 3 10c0 3.9 3.1 7 7 7"/><path d="M10.5 2.5 20 12l-5 5"/></svg>
				<span>Bucket</span>
			</button>
			<button
				class={extensionMenuRowClass(controller.fillMode === 'gradient')}
				onclick={() => selectFillMode('gradient')}
			>
				<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2" opacity="0.5"/><line x1="3" y1="21" x2="21" y2="3" stroke-width="1.2" stroke-dasharray="3 2"/></svg>
				<span>Gradient</span>
			</button>
			<button
				class={extensionMenuRowClass(controller.fillMode === 'smart')}
				onclick={() => selectFillMode('smart')}
			>
				<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12h8M12 8v8"/></svg>
				<span>Smart Fill</span>
			</button>
			</div>
		</div>
	{/if}
	{#if tool.icon === 'favorites' && favoritesMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[220px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Favorites</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); favoritesMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
				<button
					class={extensionMenuRowClass(false, true)}
					onclick={toggleCurrentToolFavorite}
				>
					<span>{isActiveToolFavorited() ? 'Remove current tool from Favorites' : 'Add current tool to Favorites'}</span>
				</button>
				<div class="my-1 border-t border-base-300/60"></div>
				{#if drawFavorites.length === 0}
					<div class="px-2 py-1 text-[11px] opacity-70">No favorites yet</div>
				{:else}
					<div class="max-h-40 overflow-auto flex flex-col gap-1 px-1">
						{#each drawFavorites as favorite (favorite.key)}
							<div class="flex items-center gap-1">
								<button
									type="button"
									class="flex-1 h-7 px-2 rounded-[4px] border border-base-300 bg-base-100 hover:bg-base-200 text-[11px] text-left truncate"
									title={favorite.label}
									onclick={() => applyFavoriteFromMenu(favorite)}
								>{favorite.label}</button>
								<button
									type="button"
									class="h-7 w-7 rounded-[4px] border border-base-300 bg-base-100 hover:bg-base-200 text-[11px]"
									aria-label={`Remove ${favorite.label} from Favorites`}
									onclick={() => removeFavoriteFromMenu(favorite.key)}
								>×</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	{/if}
	{#if tool.icon === 'brush' && brushPresetMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[170px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Brush</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); brushPresetMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
				<button class={extensionMenuRowClass(controller.activeBrushSubtool === 'brush')} onclick={() => selectBrushSubtool('brush')}>
					<span>Brush</span><span class="ml-auto text-[9px] opacity-40">B</span>
				</button>
				<button class={extensionMenuRowClass(controller.activeBrushSubtool === 'pencil')} onclick={() => selectBrushSubtool('pencil')}>
					<span>Pencil</span><span class="ml-auto text-[9px] opacity-40">Shift+B</span>
				</button>
				<button class={extensionMenuRowClass(controller.activeBrushSubtool === 'marker')} onclick={() => selectBrushSubtool('marker')}>
					<span>Marker</span><span class="ml-auto text-[9px] opacity-40">Shift+B</span>
				</button>
				<button class={extensionMenuRowClass(controller.activeBrushSubtool === 'color-replacement')} onclick={() => selectBrushSubtool('color-replacement')}>
					<span>Color Replacement</span><span class="ml-auto text-[9px] opacity-40">Shift+B</span>
				</button>
			</div>
		</div>
	{/if}
	{#if tool.icon === 'retouch' && retouchMenuOpen}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="em-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[210px] select-none"
			style={`left:${emX}px; top:${emY}px;`}
			onpointermove={emPointerMove} onpointerup={emPointerUp}>
			<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
				<span class="text-[10px] font-medium opacity-60">Retouch</span>
				<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); retouchMenuOpen = false; }} aria-label="Close">
					<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
				</button>
			</div>
			<div class="py-1">
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'spot-healing-brush', true)} onclick={() => selectRetouchSubtool('spot-healing-brush')}><span>Spot Healing Brush</span><span class="ml-auto text-[9px] opacity-40">J</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'healing-brush', true)} onclick={() => selectRetouchSubtool('healing-brush')}><span>Healing Brush</span><span class="ml-auto text-[9px] opacity-40">Shift+J</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'magic-replace', true)} onclick={() => selectRetouchSubtool('magic-replace')}><span>Magic Replace</span><span class="ml-auto text-[9px] opacity-40">Shift+J</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'patch', true)} onclick={() => selectRetouchSubtool('patch')}><span>Patch</span><span class="ml-auto text-[9px] opacity-40">Shift+J</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'red-eye', true)} onclick={() => selectRetouchSubtool('red-eye')}><span>Red Eye</span><span class="ml-auto text-[9px] opacity-40">Shift+J</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'content-aware-move', true)} onclick={() => selectRetouchSubtool('content-aware-move')}><span>Content-Aware Move</span><span class="ml-auto text-[9px] opacity-40">Shift+J</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'clone-tool', true)} onclick={() => selectRetouchSubtool('clone-tool')}><span>Clone Tool</span><span class="ml-auto text-[9px] opacity-40">S</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'blur', true)} onclick={() => selectRetouchSubtool('blur')}><span>Blur</span><span class="ml-auto text-[9px] opacity-40">R</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'sharpen', true)} onclick={() => selectRetouchSubtool('sharpen')}><span>Sharpen</span><span class="ml-auto text-[9px] opacity-40">Shift+R</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'smudge', true)} onclick={() => selectRetouchSubtool('smudge')}><span>Smudge</span><span class="ml-auto text-[9px] opacity-40">Shift+R</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'dodge', true)} onclick={() => selectRetouchSubtool('dodge')}><span>Dodge</span><span class="ml-auto text-[9px] opacity-40">O</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'burn', true)} onclick={() => selectRetouchSubtool('burn')}><span>Burn</span><span class="ml-auto text-[9px] opacity-40">Shift+O</span></button>
				<button class={extensionMenuRowClass(controller.activeRetouchSubtool === 'sponge', true)} onclick={() => selectRetouchSubtool('sponge')}><span>Sponge</span><span class="ml-auto text-[9px] opacity-40">Shift+O</span></button>
			</div>
		</div>
	{/if}
	</div>
{/snippet}

{#if horizontal}
	<div class="flex flex-row items-start gap-1.5">
		<!-- Tools: 10 per row (15 tools = 2 rows) -->
		<div class="grid grid-cols-10 gap-0.5 shrink-0">
				{#each TOOLBAR_DRAW_TOOLS as tool (tool.id)}{@render toolButton(tool)}{/each}
		</div>
		<!-- FG/BG swatch (col 9) -->
		<div class="relative w-12 h-12 shrink-0">
			<button
				class="absolute bottom-0 left-0 w-3 h-3 p-0 z-20 cursor-pointer"
				onclick={() => {
					if (controller.strokeColor === '#000000' && controller.fillColor === '#ffffff') {
						controller.setStrokeColor('#ffffff');
						controller.setFillColor('#000000');
					} else {
						controller.setStrokeColor('#000000');
						controller.setFillColor('#ffffff');
					}
				}}
				title="Toggle default colors"
				aria-label="Toggle default colors"
			>
				{#if controller.strokeColor === '#ffffff' && controller.fillColor === '#000000'}
					<svg viewBox="0 0 12 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
						<rect x="4" y="4" width="8" height="8" fill="black" stroke="#888" stroke-width="1"/>
						<rect x="0" y="0" width="8" height="8" fill="white" stroke="#888" stroke-width="1"/>
					</svg>
				{:else}
					<svg viewBox="0 0 12 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
						<rect x="4" y="4" width="8" height="8" fill="white" stroke="#888" stroke-width="1"/>
						<rect x="0" y="0" width="8" height="8" fill="black" stroke="#888" stroke-width="1"/>
					</svg>
				{/if}
			</button>
			<button
				class="absolute top-0 right-0 w-3 h-3 p-0 z-20 cursor-pointer opacity-70 hover:opacity-100"
				onclick={() => controller.swapColors()}
				title="Swap FG/BG (X)"
				aria-label="Swap colors"
			>
				<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="transform: rotate(180deg)">
					<path d="M13 3.5 A6 6 0 1 0 14 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>
					<polyline points="11,1 13,3.5 10.5,6" fill="currentColor" stroke="none"/>
				</svg>
			</button>
			<input type="color" class="absolute bottom-0 right-0 w-8 h-8 rounded border border-base-300 p-0 cursor-pointer"
				value={controller.fillColor} oninput={(e) => controller.setFillColor((e.target as HTMLInputElement).value)}
				title="Fill color" />
			<input type="color" class="absolute top-0 left-0 w-8 h-8 rounded border-2 border-base-content/30 p-0 cursor-pointer z-10"
				value={controller.strokeColor} oninput={(e) => controller.setStrokeColor((e.target as HTMLInputElement).value)}
				title="Stroke color" />
		</div>
		<!-- Preset colors: 3-col grid (col 10) -->
		<div class="grid grid-cols-3 gap-0.5 content-start shrink-0 pt-1">
			{#each commonColors as c}
				<button
					class="w-4 h-4 rounded-full border border-base-300/50 cursor-pointer hover:scale-110 transition-transform"
					style={`background:${c};`}
					onclick={() => controller.setStrokeColor(c)}
					title={c}
					aria-label={`Set stroke color ${c}`}
				></button>
			{/each}
		</div>
		<!-- Width + Opacity (col 11) -->
		<div class="flex flex-col gap-1 shrink-0 w-10 pt-1">
			<input
				type="number"
				class="input input-xs h-5 min-h-5 text-[10px] px-1 text-center w-full"
				min="1" max="99"
				value={controller.strokeWidth}
				oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v >= 1) controller.setWidthManual(v); }}
				title={(controller.activeTool === 'brush' || controller.activeTool === 'eraser') ? 'Size' : 'Stroke width'}
			/>
			<input
				type="number"
				class="input input-xs h-5 min-h-5 text-[10px] px-1 text-center w-full"
				min="1" max="100"
				value={Math.round(controller.opacity * 100)}
				oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v >= 1 && v <= 100) controller.setOpacity(v / 100); }}
				title="Opacity %"
			/>
		</div>
		<!-- Clear all broom / brush-->
		<div class="flex items-start pt-1 shrink-0">
			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" onclick={() => controller.clear()} title="Clear all" aria-label="Clear all">
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<!-- broom bristles -->
					<path d="M7 14l-3 8h4l1-4"/>
					<path d="M10 14l0 8"/>
					<path d="M13 14l0 8"/>
					<path d="M16 14l2 8"/>
					<!-- broom head -->
					<rect x="5" y="12" width="13" height="3" rx="1"/>
					<!-- handle -->
					<line x1="11.5" y1="2" x2="11.5" y2="12"/>
				</svg>
			</button>
		</div>
	</div>
{:else}
	<div class="grid grid-cols-2 gap-0.5">
		{#each TOOLBAR_DRAW_TOOLS as tool (tool.id)}{@render toolButton(tool)}{/each}
		<!-- 16th cell: sits in the empty right slot of the last row -->
		<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" onclick={() => controller.clear()} title="Clear all" aria-label="Clear all">
			<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<!-- broom bristles -->
				<path d="M7 14l-3 8h4l1-4"/>
				<path d="M10 14l0 8"/>
				<path d="M13 14l0 8"/>
				<path d="M16 14l2 8"/>
				<!-- broom head -->
				<rect x="5" y="12" width="13" height="3" rx="1"/>
				<!-- handle -->
				<line x1="11.5" y1="2" x2="11.5" y2="12"/>
			</svg>
		</button>
	</div>
{/if}

<style>
	:global(.tooltip.tooltip-compact-draw[data-tip]::before) {
		width: 9rem;
		max-width: 9rem;
		white-space: pre-line;
		line-height: 1.2;
		text-wrap: pretty;
		word-break: break-word;
		text-align: left;
	}
</style>
