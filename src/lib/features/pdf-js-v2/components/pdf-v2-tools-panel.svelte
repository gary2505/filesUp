<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-tools-panel.svelte
USED BY: pdf-v2-toolbar.svelte
PURPOSE: Floating, draggable PDF annotation tools panel.
         Self-contained state: activeTool, strokeColor, fillColor, strokeWidth, opacity.
         Double-click on drag grip toggles vertical â†” horizontal layout.
         Tool UI only â€” wiring to actual canvas annotation is a future slice.
TRIGGER: Shown when user clicks the Tools icon in the pdf-v2 toolbar.
CRITICAL:
  1) No DrawingController dependency â€” plain $state only.
  2) Escape closes only this panel, not the whole PDF doc (handled on backdrop div).
  3) FG/BG color control mirrors drawing/toolbar/toolbar-colors.svelte layout.
====================================================================
-->
<script lang="ts">
	import ColorMiniPalette from '../color-mini-palette.svelte';
	import PdfV2StylePopup from './pdf-v2-style-popup.svelte';
	import { llog } from '$lib/system/logging/llog';
	import { untrack } from 'svelte';
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';

	interface Props {
		anchorRect?: DOMRect | null;
		onclose: () => void;
		// ðŸ” SEARCH: "pdf tools panel controller" | "annotation controller prop"
		// CRITICAL for next agent: controller wires this panel's activeTool + shape style to the annotation overlay.
		controller?: PdfAnnotationController | null;
		onselecttool?: ((tool: PdfTool) => void) | undefined;
		// 🔍 SEARCH: "pdf tools panel onregister" - workspace calls this to get selectTool + openStylePopup fn references for hotkey dispatch
		onregister?: ((api: { selectTool: (tool: PdfTool) => void; openStylePopup: (tool: PdfTool) => void }) => void) | undefined;
	}

	// 🔍 SEARCH: "pdf tools panel select tool callback" - exposed so workspace hotkey dispatcher can switch tools
	// CRITICAL for next agent: onselecttool is called by workspace svelte:window handler; keep in sync with selectTool() body.
	let { anchorRect, onclose, controller = null, onselecttool = undefined, onregister = undefined }: Props = $props();

	// 🔍 SEARCH: "pdf tools panel register on mount" - T:PDFK1 pass selectTool fn to workspace so hotkeys can switch tools
	// CRITICAL for next agent: untrack prevents effect loop — selectTool/openStylePopup close over reactive state;
	// without untrack every state change re-runs this effect → calls onregister → triggers workspace $state write → infinite loop.
	$effect(() => {
		untrack(() => onregister?.({ selectTool, openStylePopup }));
	});


	// 🔍 SEARCH: "pdf highlight color samples" | "highlight_colors palette"
	// CRITICAL for next agent:
	// 1) Keep exactly these three canonical quick colors for highlight in the edit bar.
	// 2) Clicking/double-clicking a sample applies BOTH foreground and background.
	// 3) do-not-break rule: only show this quick palette when highlight tool is active.
	const HIGHLIGHT_COLORS = {
		yellow: '#FFD700',
		red: '#FF4D4D',
		green: '#39D353'
	} as const;

	// ðŸ” SEARCH: "pdf-v2 tools panel orientation" | "tools panel drag"
	// CRITICAL for next agent:
	// 1) orientation is toggled by double-click on the drag grip only.
	// 2) tbX/tbY are clamped to viewport after orientation change so panel never escapes screen.
	// 3) Do-not-break rule: drag works in both orientations via the same pointer capture pattern.
	type Orientation = 'v' | 'h';
	let orientation = $state<Orientation>('v');

	let tbX = $state(80);
	let tbY = $state(60);
	let panelEl = $state<HTMLDivElement | null>(null);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let didPosition = false;

	function clamp(n: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, n)); }
	function clampToViewport(x: number, y: number) {
		const w = panelEl?.getBoundingClientRect().width ?? 120;
		const h = panelEl?.getBoundingClientRect().height ?? 300;
		return { x: clamp(x, 4, window.innerWidth - w - 4), y: clamp(y, 4, window.innerHeight - h - 4) };
	}

	// Position below the anchor button on first mount
	$effect(() => {
		if (!panelEl || didPosition) return;
		didPosition = true;
		const rect = anchorRect;
		if (rect) {
			const panelW = panelEl.getBoundingClientRect().width || 94;
			tbX = clamp(rect.left, 4, window.innerWidth - panelW - 4);
			tbY = rect.bottom + 4;
		}
		// Auto-focus so Esc keydown fires on this div, not on window
		panelEl.focus();
	});
	function onGripPointerDown(e: PointerEvent) {
		if (!panelEl) return;
		dragging = true;
		const r = panelEl.getBoundingClientRect();
		dragOffX = e.clientX - r.left;
		dragOffY = e.clientY - r.top;
		panelEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}
	function onPointerMove(e: PointerEvent) {
		if (dragging) {
			const n = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
			tbX = n.x; tbY = n.y;
			e.preventDefault();
			return;
		}
	}
	function onPointerUp() {
		dragging = false;
	}
	function onGripDblClick() {
		orientation = orientation === 'v' ? 'h' : 'v';
		requestAnimationFrame(() => {
			const n = clampToViewport(tbX, tbY);
			tbX = n.x; tbY = n.y;
		});
	}

	// â”€â”€ Tool state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
	// ðŸ” SEARCH: "pdf-v2 tools panel active tool" | "pdf annotation tool state"
	// CRITICAL for next agent:
	// 1) activeTool drives properties panel visibility.
	// 2) All property values default to sensible values; reset on tool switch is intentional.
	// 3) Do-not-break rule: adding a new tool requires only adding to TOOLS array and the properties map.
	type PdfTool =
		| 'select' | 'whiteout' | 'shape' | 'text' | 'line' | 'dash-line' | 'arrow'
		| 'highlight' | 'eraser' | 'crop' | 'rotate' | 'enhance' | 'clean-all'
		| 'undo' | 'redo';

	interface ToolDef {
		id: PdfTool;
		label: string;
		icon: string; // SVG path data or named shape
		title: string;
		isFavorite?: boolean;
		action?: boolean; // immediate action (no persistent state)
	}

	// 🕐 CHANGED: 2026-06-11 00:00 â€” add favorites metadata scaffold for tools panel list
	// ðŸ” SEARCH: "pdf tools favorites metadata" | "tool isFavorite"
	// Intent: tools can now be tagged with isFavorite and consumed by a toolbar favorite-filter control without changing per-tool behavior.
	const TOOLS: ToolDef[] = [
		{ id: 'select',    label: 'Select',    icon: 'select',    title: 'Select / move annotations (V)' },
		{ id: 'whiteout',  label: 'Whiteout',  icon: 'whiteout',  title: 'Whiteout: Mask area with a white rectangle.', isFavorite: true },
		{ id: 'shape',     label: 'Shape',     icon: 'shape',     title: 'Draw shape â€” right-click for types (S)', isFavorite: true },
		{ id: 'text',      label: 'Text',      icon: 'text',      title: 'Add text annotation (T)', isFavorite: true },
		{ id: 'line',      label: 'Line',      icon: 'line',      title: 'Draw straight line (L)', isFavorite: true },
		{ id: 'dash-line', label: 'Dash',      icon: 'dash-line', title: 'Draw dashed line' },
		{ id: 'arrow',     label: 'Arrow',     icon: 'arrow',     title: 'Draw arrow (A)', isFavorite: true },
		{ id: 'highlight', label: 'Highlight', icon: 'highlight', title: 'Highlight text' },
		{ id: 'eraser',    label: 'Eraser',    icon: 'eraser',    title: 'Erase annotation (E)' },
		{ id: 'crop',      label: 'Crop',      icon: 'crop',      title: 'Crop page view' },
		{ id: 'rotate',    label: 'Rotate',    icon: 'rotate',    title: 'Rotate page' },
		{ id: 'enhance',   label: 'Enhance',   icon: 'enhance',   title: 'Enhance / adjust page' },
		{ id: 'clean-all', label: 'Clean',     icon: 'clean-all', title: 'Remove all annotations', action: true },
	];

	// 🕐 CHANGED: 2026-06-12 00:00 — restore bottom favorites star toggle on PDF tools panel
	// 🔍 SEARCH: "pdf tools panel favorites toggle" - star button filters tools to favorite set
	// CRITICAL for next agent: keep this toggle state local to the panel and never mutate TOOLS; only derive a filtered view for rendering.
	let showFavoriteToolsOnly = $state(false);
	const visibleTools = $derived(
		showFavoriteToolsOnly
			? TOOLS.filter((tool) => tool.action || !!tool.isFavorite)
			: TOOLS
	);

	function toggleFavoriteToolsOnly(): void {
		const next = !showFavoriteToolsOnly;
		showFavoriteToolsOnly = next;
		if (!next) return;
		const activeDef = TOOLS.find((tool) => tool.id === activeTool);
		if (activeDef?.isFavorite) return;
		const fallback = TOOLS.find((tool) => !!tool.isFavorite && !tool.action);
		if (fallback) selectTool(fallback.id);
	}

	let activeTool = $state<PdfTool>('select');
	let historyToggle = $state<'undo' | 'redo'>('undo');

	// ðŸ” SEARCH: "pdf undo redo toggle" | "single history button"
	// CRITICAL for next agent:
	// 1) PDF tools panel intentionally mirrors the drawing toolbar's single-button undo/redo flow.
	// 2) The visible icon follows the next available history direction when one side is exhausted.
	// 3) do-not-break rule: disable the button only when BOTH undo and redo are unavailable.
	function canUndoRedo(): boolean {
		return !!controller && (controller.canUndo || controller.canRedo);
	}

	function historyAction(): 'undo' | 'redo' {
		if (!controller) return historyToggle;
		if (historyToggle === 'undo') {
			return controller.canUndo ? 'undo' : 'redo';
		}
		return controller.canRedo ? 'redo' : 'undo';
	}

	function runUndoRedo(): void {
		if (!controller || !canUndoRedo()) return;
		const action = historyAction();
		if (action === 'undo') {
			controller.undo();
			historyToggle = 'redo';
			return;
		}
		controller.redo();
		historyToggle = 'undo';
	}

	function selectTool(t: PdfTool) {
		activeTool = t;
		// 🔍 SEARCH: "pdf tools panel onselecttool notify" - T:PDFK1 trace: notify workspace so svelte:window hotkey handler stays in sync
		onselecttool?.(t);
		// 🔍 SEARCH: "pdf highlight opacity default 30" | "highlight slider default"
		// CRITICAL for next agent:
		// 1) Highlight tool opens with 30% opacity in the mini edit bar.
		// 2) Keep this local tools-panel default; do not force non-highlight tools.
		// 3) do-not-break rule: this should not alter text/shape/line popup opacity behavior.
		if (t === 'highlight') {
			setActiveOpacity(30);
			llog('V2TP', 'HL_OPA_DEF', 'highlight', 'opacity=30');
		}
		if (t === 'text') {
			shapeStylePopupOpen = false;
			lineStylePopupOpen = false;
			closeAllMenus();
			textStyleAnchorRect = textBtnEl?.getBoundingClientRect() ?? textStyleAnchorRect;
		} else if (t === 'whiteout') {
			shapeStylePopupOpen = false;
			lineStylePopupOpen = false;
			closeAllMenus();
			// 🕐 CHANGED: 2026-06-12 00:00 — whiteout tool sets FG/BG to white
			// 🔍 SEARCH: "pdf tools panel whiteout defaults" - enforce white foreground/background on whiteout selection
			// CRITICAL for next agent: selecting whiteout must immediately prepare white rectangle drawing defaults.
			strokeColor = '#ffffff';
			fillColor = '#ffffff';
			if (controller) controller.setWhiteoutDefaults();
		} else if (t === 'line' || t === 'dash-line' || t === 'arrow') {
			shapeStylePopupOpen = false;
			closeAllMenus();
		} else {
			lineStylePopupOpen = false;
			if (t !== 'shape') shapeStylePopupOpen = false;
		}
		// ðŸ” SEARCH: "pdf tools panel sync activeTool" | "annotation controller tool sync"
		if (controller) controller.activeTool = t as import('../services/pdf-annotation-controller.svelte').PdfActiveTool;
		if (controller && t === 'dash-line') controller.setLineStyle('dashed');
	}

	// 🔍 SEARCH: "pdf tools panel open style popup hotkey" - called by workspace hotkey dispatcher to select tool AND open its style popup
	// CRITICAL for next agent:
	// 1) Uses panelEl as anchor fallback when no specific tool button rect is available.
	// 2) Tools without style popups (select, eraser, whiteout, highlight, crop, rotate, enhance, clean-all) just close all popups.
	// 3) do-not-break rule: always call selectTool() first so controller.activeTool stays in sync.
	function openStylePopup(t: PdfTool): void {
		selectTool(t);
		const fallbackRect = panelEl?.getBoundingClientRect() ?? null;
		if (t === 'line' || t === 'dash-line' || t === 'arrow') {
			shapeStylePopupOpen = false;
			closeAllMenus();
			lineStylePopupMode = t as 'line' | 'dash-line' | 'arrow';
			lineStyleAnchorRect = fallbackRect;
			lineStylePopupOpen = true;
			llog('V2TP', 'OPEN_LINE_POPUP', 'hotkey', `T:PDFK1 tool=${t}`);
		} else if (t === 'shape') {
			lineStylePopupOpen = false;
			closeAllMenus();
			shapeStyleAnchorRect = fallbackRect;
			shapeStylePopupOpen = true;
			llog('V2TP', 'OPEN_SHAPE_POPUP', 'hotkey', `T:PDFK1 tool=${t}`);
		} else {
			// no style popup for this tool — just close all
			shapeStylePopupOpen = false;
			lineStylePopupOpen = false;
			closeAllMenus();
			llog('V2TP', 'OPEN_NO_POPUP', 'hotkey', `T:PDFK1 tool=${t}`);
		}
	}

	// ðŸ” SEARCH: "pdf tools panel action buttons" | "clean all undo redo immediate"
	// CRITICAL for next agent:
	// 1) Action tools execute immediately and must NOT become the persistent active tool.
	// 2) Clear All removes every annotation through the controller so undo/history still works.
	// 3) do-not-break rule: persistent tools still flow through selectTool() unchanged.
	function handleToolClick(tool: ToolDef, anchorEl?: HTMLElement | null): void {
		if (!tool.action) {
			selectTool(tool.id);
			if (controller && (tool.id === 'line' || tool.id === 'dash-line' || tool.id === 'arrow')) {
				lineStylePopupMode = tool.id;
				lineStyleAnchorRect = anchorEl?.getBoundingClientRect() ?? lineStyleAnchorRect;
				lineStylePopupOpen = true;
			}
			return;
		}
		if (!controller) return;
		if (tool.id === 'clean-all') {
			controller.clearAllAnnotations();
			shapeStylePopupOpen = false;
			lineStylePopupOpen = false;
			closeAllMenus();
			return;
		}
	}

	// â”€â”€ Shape tool state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
	// ðŸ” SEARCH: "pdf shape tool extension menu" | "shape subtype picker"
	// CRITICAL for next agent:
	// 1) activeShapeSubtool drives icon shown on the shape button (rect/rounded-rect/ellipse/polygon).
	// 2) shapeMenuOpen + emX/emY position the extension menu popup in viewport coords.
	// 3) Do-not-break rule: shapeStylePopupOpen and shapeMenuOpen are independent; closing one does not close the other.
	type ShapeSubtool = 'rect' | 'rounded-rect' | 'ellipse' | 'polygon';
	const SHAPE_OPTIONS: { id: ShapeSubtool; label: string; rx: number }[] = [
		{ id: 'rect',         label: 'Rectangle',         rx: 0 },
		{ id: 'rounded-rect', label: 'Rounded Rectangle', rx: 6 },
		{ id: 'ellipse',      label: 'Ellipse',            rx: 999 },
		{ id: 'polygon',      label: 'Polygon',            rx: 0 },
	];

	let activeShapeSubtool = $state<ShapeSubtool>('rect');
	let shapeMenuOpen = $state(false);
	let shapeLongPressTimer: ReturnType<typeof setTimeout> | null = null;
	let shapeClickTimer: ReturnType<typeof setTimeout> | null = null;
	let shapeStylePopupOpen = $state(false);
	let shapeStyleAnchorRect = $state<DOMRect | null>(null);
	let lineStylePopupOpen = $state(false);
	let lineStylePopupMode = $state<'line' | 'dash-line' | 'arrow'>('line');
	let lineStyleAnchorRect = $state<DOMRect | null>(null);
	let shapeCornerRadius = $state(12);

	// polygon state (local only â€” not synced to annotation model)
	let shapePolygonSides = $state(6);
	let shapePolygonMode  = $state<'regular' | 'free'>('regular');

	// 🕐 CHANGED: 2026-06-07 00:00 â€” stop preset popup from being overwritten by panel mirror state
	// ðŸ” SEARCH: "pdf tools panel subtype sync" | "activeShapeSubtool to controller"
	// Intent: the controller is the source of truth for active PDF shape subtype; popup preset clicks and extension-menu picks both go through controller setters, so the panel must mirror that state instead of writing stale local Rectangle/Ellipse values back into the controller.
	// ðŸ” SEARCH: "pdf tools panel shape reverse sync" | "shape icon follows controller"
	// CRITICAL for next agent:
	// 1) The panel icon/menu highlight must follow controller-side subtype changes from selection sync or popup preset clicks.
	// 2) Polygon side memory should also round-trip through the panel so reopening the popup shows the last real controller value.
	// 3) do-not-break rule: panel-local state is just a UI mirror; controller remains the source of truth.
	$effect(() => {
		if (!controller) return;
		if (activeShapeSubtool !== controller.activeSubtool) activeShapeSubtool = controller.activeSubtool;
		if (shapePolygonSides !== controller.shapePolygonSides) shapePolygonSides = controller.shapePolygonSides;
		if (shapeCornerRadius !== controller.shapeCornerRadius) shapeCornerRadius = controller.shapeCornerRadius;
	});

	function setShapeCornerRadius(value: number): void {
		const next = Math.max(0, Math.min(50, Math.round(Number.isFinite(value) ? value : 0)));
		if (controller) {
			controller.setCornerRadius(next);
			shapeCornerRadius = controller.shapeCornerRadius;
			return;
		}
		shapeCornerRadius = next;
	}

	// ðŸ” SEARCH: "pdf tools panel reverse sync activeTool" | "controller activeTool back to panel"
	// CRITICAL: commitDraw switches controller.activeTool to 'select' â€” sync back so panel reflects it.
	$effect(() => {
		if (!controller) return;
		const ct = controller.activeTool as PdfTool;
		if (ct !== activeTool) activeTool = ct;
	});

	// Extension menu position (container-local coords â€” backdrop-filter on panel breaks position:fixed viewport-absolute)
	// ðŸ” SEARCH: "pdf extension menu position" | "container offset fix"
	// CRITICAL for next agent: emX/emY are container-local (relative to .pdf-tools-panel), NOT viewport-absolute.
	let emX = $state(0);
	let emY = $state(0);
	let emDragging = $state(false);
	let emDragOffX = 0;
	let emDragOffY = 0;
	let emAnchorRect: DOMRect | null = null;
	let emContainerEl: HTMLElement | null = null;

	// ðŸ” SEARCH: "pdf extension menu container offset" | "backdrop-filter position fix"
	// CRITICAL for next agent: backdrop-blur-sm creates a CSS containing block â€” fixed children are relative to panel, not viewport.
	function getContainerOffset(): { x: number; y: number } {
		if (!emContainerEl) {
			emContainerEl = document.querySelector('.pdf-tools-panel');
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
	function positionEmFromSaved() {
		if (emAnchorRect) positionEmFromRect(emAnchorRect);
	}
	// ðŸ” SEARCH: "popup drag start coordinates" - derive drag offsets in container-local space
	function emGripDown(e: PointerEvent): void {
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
	// ðŸ” SEARCH: "popup drag move coordinates" - keep drag movement in container-local coordinates
	function emPointerMoveEm(e: PointerEvent): void {
		if (!emDragging) return;
		const off = getContainerOffset();
		const localX = e.clientX - off.x;
		const localY = e.clientY - off.y;
		emX = localX - emDragOffX;
		emY = localY - emDragOffY;
		e.preventDefault();
	}
	function emPointerUpEm() { emDragging = false; }

	// ðŸ” SEARCH: "pdf close all menus" | "shape menu close all"
	function closeAllMenus(): void {
		shapeMenuOpen = false;
		fgPaletteOpen = false;
		bgPaletteOpen = false;
	}

	// ðŸ” SEARCH: "shape menu handlers" - open/select/click for shape subtype picker
	// CRITICAL for next agent: toggle pattern â€” one click opens, second click closes. Uses closeAllMenus() to avoid stale state.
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
		emAnchorRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		shapeLongPressTimer = setTimeout(() => {
			shapeLongPressTimer = null;
			closeAllMenus();
			shapeMenuOpen = true;
			positionEmFromSaved();
		}, 400);
	}
	function shapePointerUp() {
		if (shapeLongPressTimer) { clearTimeout(shapeLongPressTimer); shapeLongPressTimer = null; }
	}
	function shapePointerLeave() {
		if (shapeLongPressTimer) { clearTimeout(shapeLongPressTimer); shapeLongPressTimer = null; }
	}
	// 🕐 CHANGED: 2026-06-11 00:00 â€” single-click opens extension menu, double-click opens style popup
	// ðŸ” SEARCH: "pdf shape click vs dblclick" | "shape extension menu single click"
	// Intent: tools with extension menus should open extension choices on one click; double-click is reserved for direct style popup access.
	function handleShapeClick(e: MouseEvent): void {
		if (shapeLongPressTimer) return; // long-press in progress â€” don't treat as click
		if (e.button !== 0) return;
		if (shapeClickTimer) {
			clearTimeout(shapeClickTimer);
			shapeClickTimer = null;
		}
		const btn = e.currentTarget as HTMLElement;
		shapeClickTimer = setTimeout(() => {
			shapeClickTimer = null;
			closeAllMenus();
			lineStylePopupOpen = false;
			shapeStylePopupOpen = false;
			selectTool('shape');
			emAnchorRect = btn.getBoundingClientRect();
			positionEmFromSaved();
			shapeMenuOpen = true;
		}, 220);
	}

	function handleShapeDblClick(e: MouseEvent): void {
		if (shapeClickTimer) {
			clearTimeout(shapeClickTimer);
			shapeClickTimer = null;
		}
		if (e.button !== 0) return;
		closeAllMenus();
		lineStylePopupOpen = false;
		selectTool('shape');
		const btn = e.currentTarget as HTMLElement;
		shapeStyleAnchorRect = btn.getBoundingClientRect();
		shapeStylePopupOpen = true;
	}
	function selectShapeSubtool(id: ShapeSubtool) {
		if (controller) {
			controller.setShapeSubtool(id);
			activeShapeSubtool = controller.activeSubtool;
		} else {
			activeShapeSubtool = id;
		}
		shapeMenuOpen = false;
		lineStylePopupOpen = false;
		selectTool('shape');
		if (emAnchorRect) shapeStyleAnchorRect = emAnchorRect;
		shapeStylePopupOpen = true;
	}
	function extensionMenuRowClass(active: boolean): string {
		return `flex items-center gap-2 w-full px-2 py-1.5 text-[11px] text-left cursor-pointer rounded ${
			active ? 'bg-primary/10 text-primary font-medium' : 'hover:bg-base-200'
		}`;
	}

	// ðŸ” SEARCH: "pdf esc outside-click effect" | "combined menu close effect"
	// CRITICAL for next agent: single $effect covers ALL extension menus via closeAllMenus().
	$effect(() => {
		const anyOpen = shapeMenuOpen;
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

	// â”€â”€ Properties â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
	let strokeColor = $state('#1d4ed8');
	let fillColor   = $state('#ffffff');
	let strokeWidth = $state(2);
	let opacity     = $state(100);           // 0-100
	let fontSize    = $state(14);
	let fontFamily  = $state('sans-serif');
	let eraserSize  = $state(12);
	let hardness    = $state(80);            // 0-100

	// â”€â”€ FG/BG color palette â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
	let fgPaletteOpen = $state(false);
	let bgPaletteOpen = $state(false);
	let fgAnchorRect  = $state<{ left: number; bottom: number } | null>(null);
	let bgAnchorRect  = $state<{ left: number; bottom: number } | null>(null);
	let fgBtnEl = $state<HTMLButtonElement | null>(null);
	let bgBtnEl = $state<HTMLButtonElement | null>(null);

	function openFg() {
		if (!fgBtnEl) return;
		if (fgPaletteOpen) { fgPaletteOpen = false; return; }
		bgPaletteOpen = false;
		const r = fgBtnEl.getBoundingClientRect();
		fgAnchorRect = { left: r.left, bottom: r.bottom + 4 };
		fgPaletteOpen = true;
	}
	function openBg() {
		if (!bgBtnEl) return;
		if (bgPaletteOpen) { bgPaletteOpen = false; return; }
		fgPaletteOpen = false;
		const r = bgBtnEl.getBoundingClientRect();
		bgAnchorRect = { left: r.left, bottom: r.bottom + 4 };
		bgPaletteOpen = true;
	}
	function isTransparentColor(color: string): boolean {
		return color === '#00000000' || color.toLowerCase().endsWith('00');
	}
	// 🕐 CHANGED: 2026-06-07 00:10 â€” wire toolbar text properties into controller-backed PDF text state
	// ðŸ” SEARCH: "pdf text toolbar bridge" | "currentStrokeColor setActiveFontSize"
	// Intent: the Text tool should use the same toolbar surface as drawing, but its colors/font/opacity must now round-trip through the PDF annotation controller so labels are created with real style + property state instead of dead local placeholders.
	function currentStrokeColor(): string {
		if (controller && activeTool === 'text') return controller.textColor;
		if (controller && activeTool === 'highlight') return controller.highlightStrokeColor;
		return strokeColor;
	}
	function currentFillColor(): string {
		if (controller && activeTool === 'text') return controller.textFillColor;
		if (controller && activeTool === 'highlight') return controller.highlightFillColor;
		return fillColor;
	}
	function currentOpacity(): number {
		if (controller && activeTool === 'text') return controller.textOpacity;
		if (controller && activeTool === 'highlight') return controller.highlightOpacity;
		return opacity;
	}
	function currentFontSize(): number {
		if (controller && activeTool === 'text') return controller.textFontSize;
		return fontSize;
	}
	function currentFontFamily(): string {
		if (controller && activeTool === 'text') return controller.textFontFamily;
		return fontFamily;
	}
	function setActiveStrokeColor(value: string): void {
		if (controller && activeTool === 'text') {
			controller.setTextColor(value);
			return;
		}
		if (controller && activeTool === 'highlight') {
			controller.setHighlightStrokeColor(value);
			llog('V2TP', 'HL_FG_SET', 'highlight', `fg=${value}`);
			return;
		}
		strokeColor = value;
	}
	function setActiveFillColor(value: string): void {
		if (controller && activeTool === 'text') {
			controller.setTextFillColor(value);
			controller.setTextFillEnabled(!isTransparentColor(value));
			return;
		}
		if (controller && activeTool === 'highlight') {
			controller.setHighlightFillColor(value);
			llog('V2TP', 'HL_BG_SET', 'highlight', `bg=${value}`);
			return;
		}
		fillColor = value;
	}
	function setActiveOpacity(value: number): void {
		if (controller && activeTool === 'text') {
			controller.setTextOpacity(value);
			return;
		}
		if (controller && activeTool === 'highlight') {
			controller.setHighlightOpacity(value);
			llog('V2TP', 'HL_OPA_SET', 'highlight', `opacity=${Math.max(0, Math.min(100, Math.round(value)))}`);
			return;
		}
		opacity = value;
	}
	function setActiveFontSize(value: number): void {
		if (controller && activeTool === 'text') {
			controller.setTextFontSize(value);
			return;
		}
		fontSize = value;
	}
	function setActiveFontFamily(value: string): void {
		if (controller && activeTool === 'text') {
			controller.setTextFontFamily(value);
			return;
		}
		fontFamily = value;
	}
	function swapColors() {
		if (controller && activeTool === 'text') {
			const nextStroke = currentFillColor();
			const nextFill = currentStrokeColor();
			controller.setTextColor(nextStroke);
			controller.setTextFillColor(nextFill);
			controller.setTextFillEnabled(!isTransparentColor(nextFill));
			return;
		}
		if (controller && activeTool === 'highlight') {
			const nextStroke = currentFillColor();
			const nextFill = currentStrokeColor();
			controller.setHighlightStrokeColor(nextStroke);
			controller.setHighlightFillColor(nextFill);
			llog('V2TP', 'HL_SWAP', 'highlight', `${nextStroke}|${nextFill}`);
			return;
		}
		const tmp = strokeColor;
		strokeColor = fillColor;
		fillColor = tmp;
	}
	function resetColors() {
		if (controller && activeTool === 'text') {
			controller.setTextColor('#111827');
			controller.setTextFillColor('#00000000');
			controller.setTextFillEnabled(false);
			return;
		}
		if (controller && activeTool === 'highlight') {
			controller.setHighlightStrokeColor(HIGHLIGHT_COLORS.yellow);
			controller.setHighlightFillColor(HIGHLIGHT_COLORS.yellow);
			llog('V2TP', 'HL_RESET', 'highlight', `color=${HIGHLIGHT_COLORS.yellow}`);
			return;
		}
		strokeColor = '#000000';
		fillColor = '#ffffff';
	}

	// 🔍 SEARCH: "pdf highlight sample apply" | "highlight swatch click"
	// CRITICAL for next agent:
	// 1) A quick sample applies both FG and BG for the highlight tool.
	// 2) Single and double click are intentionally identical per UX request.
	// 3) do-not-break rule: no effect when highlight tool is not active.
	function applyHighlightSample(color: string): void {
		if (activeTool !== 'highlight') return;
		setActiveStrokeColor(color);
		setActiveFillColor(color);
		llog('V2TP', 'HL_SAMPLE', 'highlight', color);
	}

	// â”€â”€ Helpers for property visibility â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
	const TOOL_PROPS: Record<PdfTool, string[]> = {
		select:    [],
		whiteout:  ['fill', 'opacity'],
		shape:     [], // shape uses popup + rounded-rect quick radius slider
		text:      [],
		line:      ['stroke', 'width', 'opacity'],
		'dash-line': ['stroke', 'width', 'opacity'],
		arrow:     ['stroke', 'width', 'opacity'],
		highlight: ['stroke', 'opacity'],
		eraser:    ['eraserSize', 'hardness', 'opacity'],
		crop:      [],
		rotate:    [],
		enhance:   [],
		'clean-all': [],
		undo:      [],
		redo:      [],
	};

	let activeProps = $derived(TOOL_PROPS[activeTool] ?? []);
	function has(k: string) { return activeProps.includes(k); }

	let textBtnEl = $state<HTMLButtonElement | null>(null);
	let textStyleAnchorRect = $state<DOMRect | null>(null);

	// 🕐 CHANGED: 2026-06-07 14:20 â€” auto-open floating text style popup when text tool or text selection is active
	// ðŸ” SEARCH: "pdf text popup visible" | "text style popup anchor"
	// CRITICAL for next agent:
	// 1) The popup stays visible while the Text tool is active or a text annotation is selected.
	// 2) Positioning anchors to the text tool button first, then falls back to the toolbar anchor.
	// 3) do-not-break rule: shape popup and text popup must never fight for the same click.
	const textPopupVisible = $derived.by(() => {
		if (!controller) return false;
		if (activeTool === 'text') return true;
		return controller.selectedAnnotations.some((ann) => ann.type === 'text');
	});
</script>

<svelte:window onpointermove={onPointerMove} onpointerup={onPointerUp} />

<!-- ðŸ” SEARCH: "pdf-v2 tools panel root" | "popup close guard" -->
<!-- CRITICAL: Escape on the panel div (not svelte:window) prevents P3-preview from also closing the PDF doc -->
<div
	bind:this={panelEl}
	class="pdf-tools-panel fixed z-[600] card bg-base-100/95 shadow-xl border border-base-300 backdrop-blur-sm select-none"
	style="left:{tbX}px; top:{tbY}px; {orientation === 'v' ? 'width:94px;' : 'width:auto;'}"
	role="toolbar"
	aria-label="Edit & Annotate"
	tabindex="-1"
	onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onclose(); } }}
>
	<!-- Header: drag grip + orientation toggle + close -->
	<div class="flex items-center justify-between px-1.5 pt-1 pb-0.5">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="cursor-grab active:cursor-grabbing flex items-center gap-1 flex-1 select-none"
			onpointerdown={onGripPointerDown}
			ondblclick={onGripDblClick}
			title="Drag to move · Double-click to toggle horizontal/vertical"
		>
			<!-- Drag grip dots (same pattern as drawing-toolbar-v2) -->
			<span class="text-xs opacity-50 hover:opacity-100 leading-none pointer-events-none">⠿</span>
			<span class="text-[10px] font-medium opacity-60 pointer-events-none">Tools</span>
		</div>
		<button
			class="btn btn-ghost btn-xs w-5 h-5 min-h-5 p-0 opacity-50 hover:opacity-100"
			onclick={onclose}
			onpointerdown={(e) => e.stopPropagation()}
			title="Close tools panel"
			aria-label="Close tools panel"
		>
			<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
				<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
			</svg>
		</button>
	</div>

	<!-- Tool grid: 2-col vertical or multi-col horizontal -->
	<div class="px-1.5 pt-1 pb-0.5">
		<div class="{orientation === 'v' ? 'grid grid-cols-2' : 'flex flex-row flex-wrap'} gap-0.5">
			{#each visibleTools as tool (tool.id)}
				{@const isActive = activeTool === tool.id && !tool.action}
				{#if tool.id === 'shape'}
					<!-- ðŸ” SEARCH: "pdf shape tool button" | "shape extension menu trigger" -->
					<!-- CRITICAL for next agent:
					     1) Triangle indicator is <div role="button"> NOT <button> to avoid nested-button SSR warning.
					     2) Extension menu (em-popup) is fixed z-[700] using viewport coords (emX/emY).
					     3) Do-not-break rule: oncontextmenu and long-press (shapePointerDown) both open the menu. -->
					<button
						class="btn btn-xs w-7 h-7 min-h-7 p-0 relative {activeTool === 'shape' ? 'btn-primary' : 'btn-ghost'} flex items-center justify-center"
						title={tool.title}
						aria-label="Shape"
						aria-pressed={activeTool === 'shape'}
						onclick={(e) => handleShapeClick(e as MouseEvent)}
						ondblclick={(e) => handleShapeDblClick(e as MouseEvent)}
						oncontextmenu={openShapeMenu}
						onpointerdown={shapePointerDown}
						onpointerup={shapePointerUp}
						onpointerleave={shapePointerLeave}
					>
						{#if activeShapeSubtool === 'ellipse'}
							<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="10" ry="7"/></svg>
						{:else if activeShapeSubtool === 'polygon'}
							<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/></svg>
						{:else if activeShapeSubtool === 'rounded-rect'}
							<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="5"/></svg>
						{:else}
							<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1"/></svg>
						{/if}
						<!-- Triangle indicator: opens shape picker extension menu -->
						<!-- ðŸ” SEARCH: "shape triangle open menu" | "popup close guard" -->
						<!-- CRITICAL for next agent:
						     1) Open on pointerdown (capture-stop) so the click never reaches the parent button (no tool select).
						     2) Right-click (oncontextmenu) on the triangle also opens the menu.
						     3) Do-not-break rule: stopPropagation+preventDefault required so global outside-click onPD doesn't fire on same event. -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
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
					</button>
					<!-- Shape extension menu (fixed viewport coords, z-700) -->
					{#if shapeMenuOpen}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							class="em-popup fixed z-[700] bg-base-100 border border-base-300 rounded shadow-lg min-w-[170px] select-none"
							style="left:{emX}px; top:{emY}px;"
							onpointermove={emPointerMoveEm} onpointerup={emPointerUpEm}
						>
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={emGripDown}>
								<span class="text-[10px] font-medium opacity-60">Shapes</span>
								<button
									class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100"
									onpointerdown={(e) => { e.stopPropagation(); shapeMenuOpen = false; }}
									aria-label="Close"
								>
									<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
								</button>
							</div>
							<div class="py-1">
								{#each SHAPE_OPTIONS as opt}
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<div
										class={extensionMenuRowClass(activeShapeSubtool === opt.id)}
										role="button"
										tabindex="0"
										onclick={() => selectShapeSubtool(opt.id)}
										onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectShapeSubtool(opt.id); } }}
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
									</div>
								{/each}
							</div>
						</div>
					{/if}
				{:else if tool.id === 'text'}
				<button
					bind:this={textBtnEl}
					class="btn btn-xs w-7 h-7 min-h-7 p-0 relative {isActive ? 'btn-primary' : 'btn-ghost'} flex items-center justify-center"
					title={tool.title}
					aria-label={tool.label}
					aria-pressed={isActive}
					onclick={(e) => {
						textStyleAnchorRect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
						handleToolClick(tool);
					}}
				>
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M12 4L6 20"/>
						<path d="M12 4l6 16"/>
						<path d="M8 14h8"/>
					</svg>
				</button>
				{:else}
				<button
					class="btn btn-xs w-7 h-7 min-h-7 p-0 relative {isActive ? 'btn-primary' : 'btn-ghost'} {tool.id === 'highlight' ? 'group' : ''} flex items-center justify-center"
					title={tool.title}
					aria-label={tool.label}
					aria-pressed={isActive}
					onclick={(e) => handleToolClick(tool, e.currentTarget as HTMLButtonElement)}
				>
					<!-- Inline SVG icons matching drawing toolbar style -->
					{#if tool.icon === 'select'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
							<path d="M3 2l10 6-5 1-2 5z"/>
						</svg>
					{:else if tool.icon === 'whiteout'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
							<rect x="3" y="3" width="10" height="10" rx="1" fill="white" stroke="currentColor"/>
						</svg>
					{:else if tool.icon === 'line'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
							<line x1="3" y1="13" x2="13" y2="3"/>
						</svg>
					{:else if tool.icon === 'dash-line'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-dasharray="3 2" aria-hidden="true">
							<line x1="3" y1="13" x2="13" y2="3"/>
						</svg>
					{:else if tool.icon === 'arrow'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<line x1="3" y1="13" x2="13" y2="3"/>
							<polyline points="8,3 13,3 13,8"/>
						</svg>
					{:else if tool.icon === 'highlight'}
						<svg class="w-3.5 h-3.5 text-base-content" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path class="group-hover:stroke-[#FFD700]" d="M9 11l-6 6v3h9l3-3"></path>
							<path d="M22 12l-4.6 4.6a2 2 0 01-2.8 0l-5.2-5.2a2 2 0 010-2.8L14 4"></path>
						</svg>
					{:else if tool.icon === 'eraser'}
						<svg class="w-3.5 h-3.5" version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" xml:space="preserve" aria-hidden="true">
							<path style="fill:#FECC97;" d="M495.278,510.992H16.722C7.49,510.992,0,503.507,0,494.27c0-9.237,7.49-16.722,16.722-16.722h478.555 c9.232,0,16.722,7.485,16.722,16.722C512,503.507,504.51,510.992,495.278,510.992z"></path>
							<path style="fill:#F37B2A;" d="M251.172,428.274H137.011c-13.369,0-25.954-5.221-35.448-14.698l-61.217-61.217 c-19.553-19.547-19.553-51.359,0-70.917l82.849-82.73c6.532-6.522,17.104-6.522,23.635,0.011l165.546,165.552 c3.146,3.14,4.9,7.398,4.9,11.839s-1.775,8.699-4.921,11.834l-25.748,25.644C277.126,423.053,264.541,428.274,251.172,428.274z"></path>
							<path style="fill:#E56722;" d="M286.608,413.593l25.748-25.644c3.146-3.136,4.921-7.392,4.921-11.834s-1.752-8.699-4.9-11.839 l-82.829-82.832L99.49,411.503l2.074,2.074c9.494,9.477,22.079,14.698,35.448,14.698h114.16 C264.541,428.274,277.126,423.053,286.608,413.593z"></path>
							<path style="fill:#3AACE6;" d="M439.569,253.806c-4.431,0-8.688-1.764-11.823-4.9L262.2,83.356 c-6.522-6.522-6.532-17.098-0.022-23.63l43.918-44.038c19.564-19.57,51.375-19.575,70.939-0.017l118.287,118.287 c19.553,19.547,19.553,51.364,0,70.911l-43.918,44.026c-3.125,3.14-7.381,4.91-11.823,4.91L439.569,253.806L439.569,253.806z"></path>
							<path style="fill:#2B9FD9;" d="M427.745,248.907c3.136,3.136,7.392,4.9,11.823,4.9h0.011c4.441,0,8.699-1.769,11.823-4.91 l43.918-44.026c19.553-19.547,19.553-51.364,0-70.911l-59.143-59.143l-91.261,91.261L427.745,248.907z"></path>
							<path style="fill:#EDF0F2;" d="M111.362,210.547L111.362,210.547L274.023,47.886l189.192,189.198l0,0L300.554,399.745 L111.362,210.547z"></path>
							<rect x="267.631" y="156.092" transform="matrix(0.7071 0.7071 -0.7071 0.7071 289.6909 -157.1631)" style="fill:#DAE1E6;" width="133.855" height="230.029"></rect>
						</svg>
					{:else if tool.icon === 'crop'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
							<path d="M4 1v9a1 1 0 001 1h9M1 4h9a1 1 0 011 1v9"/>
						</svg>
					{:else if tool.icon === 'rotate'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
							<path d="M12 4A5 5 0 1 0 13 9"/>
							<polyline points="10,2 12,4 10,6"/>
						</svg>
					{:else if tool.icon === 'enhance'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
							<circle cx="8" cy="8" r="5"/>
							<line x1="8" y1="3" x2="8" y2="13" stroke-dasharray="2 2"/>
							<line x1="3" y1="8" x2="13" y2="8" stroke-dasharray="2 2"/>
						</svg>
					{:else if tool.icon === 'clean-all'}
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M7 14l-3 8h4l1-4"/><path d="M10 14l0 8"/><path d="M13 14l0 8"/><path d="M16 14l2 8"/>
							<rect x="5" y="12" width="13" height="3" rx="1"/><line x1="11.5" y1="2" x2="11.5" y2="12"/>
						</svg>
					{:else if tool.icon === 'undo'}
						<svg class="w-3.5 h-3.5 text-base-content" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
							<path d="M4 8 A5 5 0 1 1 5 12"/><polyline points="1,5 4,8 7,5"/>
						</svg>
					{:else if tool.icon === 'redo'}
						<svg class="w-3.5 h-3.5 text-base-content" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
							<path d="M12 8 A5 5 0 1 0 11 12"/><polyline points="15,5 12,8 9,5"/>
						</svg>
					{/if}
				</button>
				{/if}
			{/each}
			<!-- 🔍 SEARCH: "pdf history undo redo toggle" | "single undo redo icon" -->
			<!-- 🕐 CHANGED: 2026-06-11 — single toggle undo/redo; lighter ghost via DaisyUI -->
			<button
				class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0 opacity-50 hover:opacity-80 disabled:opacity-20 flex items-center justify-center"
				onclick={runUndoRedo}
				disabled={!canUndoRedo()}
				title={historyAction() === 'undo' ? 'Undo (Ctrl+Z)' : 'Redo (Ctrl+Y)'}
				aria-label={historyAction() === 'undo' ? 'Undo' : 'Redo'}
			>
				{#if historyAction() === 'undo'}
					<svg class="w-3.5 h-3.5 text-base-content" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M9 14l-4-4 4-4"/><path d="M5 10h8a6 6 0 1 1 0 12h-1"/>
					</svg>
				{:else}
					<svg class="w-3.5 h-3.5 text-base-content" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M15 14l4-4-4-4"/><path d="M19 10h-8a6 6 0 1 0 0 12h1"/>
					</svg>
				{/if}
			</button>
			<!-- 🔍 SEARCH: "pdf tools panel bottom star button" - toggle favorite-tools-only mode -->
			<button
				class="btn btn-xs w-7 h-7 min-h-7 p-0 btn-ghost flex items-center justify-center {showFavoriteToolsOnly ? 'text-warning' : 'opacity-60 hover:opacity-100'}"
				onclick={toggleFavoriteToolsOnly}
				title={showFavoriteToolsOnly ? 'Show all tools' : 'Show favorite tools only'}
				aria-label="Toggle favorite tools"
				aria-pressed={showFavoriteToolsOnly}
			>
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill={showFavoriteToolsOnly ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M12 2.75l2.84 5.75 6.34.92-4.59 4.48 1.08 6.33L12 17.24l-5.67 2.99 1.08-6.33-4.59-4.48 6.34-.92L12 2.75z"/>
				</svg>
			</button>
		</div>
	</div>

	<!-- Divider -->
	{#if orientation === 'v'}
	<div class="mx-2 my-1 border-t border-base-300/60"></div>

	<!-- FG/BG color control (mirrors toolbar-colors.svelte) -->
	<!-- ðŸ” SEARCH: "pdf-v2 tools fg-bg color" | "fg bg swatches" -->
	<div class="px-2 pb-1">
		<div class="relative w-12 h-12 shrink-0 mx-auto">
			<!-- Reset / toggle defaults: bottom-left -->
			<button
				class="absolute bottom-0 left-0 w-3 h-3 p-0 z-[33] cursor-pointer"
				onclick={resetColors}
				title="Reset to default colors"
				aria-label="Reset to default colors"
			>
				<svg viewBox="0 0 12 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
					<rect x="4" y="4" width="8" height="8" fill="white" stroke="#888" stroke-width="1"/>
					<rect x="0" y="0" width="8" height="8" fill="black" stroke="#888" stroke-width="1"/>
				</svg>
			</button>
			<!-- Swap FG/BG: top-right -->
			<button
				class="absolute top-0 right-0 w-3 h-3 p-0 z-[33] cursor-pointer opacity-70 hover:opacity-100"
				onclick={swapColors}
				title="Swap FG/BG colors"
				aria-label="Swap colors"
			>
				<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="transform:rotate(180deg)">
					<path d="M13 3.5 A6 6 0 1 0 14 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>
					<polyline points="11,1 13,3.5 10.5,6" fill="currentColor" stroke="none"/>
				</svg>
			</button>
			<!-- BG swatch (behind, offset bottom-right) -->
			<span class="absolute bottom-0 right-0 z-[31]">
				<button
					bind:this={bgBtnEl}
					class="w-8 h-8 rounded border border-base-300 p-0 cursor-pointer block"
					style="background-color:{currentFillColor()};"
					title="Fill / background color"
					aria-label="Fill color"
					onclick={openBg}
				></button>
			</span>
			<!-- FG swatch (front, offset top-left) -->
			<span class="absolute top-0 left-0 z-[32]">
				<button
					bind:this={fgBtnEl}
					class="w-8 h-8 rounded border-2 border-base-content/30 p-0 cursor-pointer block"
					style="background-color:{currentStrokeColor()};"
					title="Stroke / foreground color"
					aria-label="Stroke color"
					onclick={openFg}
				></button>
			</span>
		</div>
		<div id="highlight_colors" class="mt-1.5 flex items-center justify-center gap-2 {activeTool === 'highlight' ? '' : 'hidden'}">
			{#each Object.entries(HIGHLIGHT_COLORS) as [name, color]}
				<button
					type="button"
					class="w-4 h-4 rounded-full border border-base-content/20 shadow-sm"
					style="background-color:{color};"
					title={`Highlight sample: ${name}`}
					aria-label={`Highlight ${name}`}
					onclick={() => applyHighlightSample(color)}
					ondblclick={() => applyHighlightSample(color)}
				/>
			{/each}
		</div>
	</div>

	<!-- Divider -->
	<div class="mx-2 my-0.5 border-t border-base-300/60"></div>

	<!-- Properties (context-sensitive) -->
	<!-- ðŸ” SEARCH: "pdf-v2 tools properties panel" -->
	{#if activeProps.length > 0 || (activeTool === 'shape' && activeShapeSubtool === 'rounded-rect')}
	<div class="px-2 pb-2 flex flex-col gap-1">
		<!-- 🕐 CHANGED: 2026-06-07 00:00 â€” expose rounded-rect radius slider in tools panel -->
		<!-- ðŸ” SEARCH: "pdf rounded rect quick radius slider" - mirror drawing-style radius access in the main tools panel -->
		<!-- Intent: rounded rectangles need a fast visible Radius control without forcing users to hunt through the popup; keep the same 0..50 percent semantics as the controller and overlay handles. -->
		{#if activeTool === 'shape' && activeShapeSubtool === 'rounded-rect'}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-6 shrink-0">Rad</span>
				<input
					type="range"
					min="0"
					max="50"
					step="1"
					class="flex-1 min-w-0"
					value={shapeCornerRadius}
					title={`Radius ${shapeCornerRadius}`}
					oninput={(e) => setShapeCornerRadius(Number((e.target as HTMLInputElement).value))}
				/>
				<input
					type="number"
					min="0"
					max="50"
					step="1"
					class="bg-base-200 hover:bg-base-300 rounded h-5 text-[10px] px-1 text-center w-9 shrink-0 outline-none"
					value={shapeCornerRadius}
					title="Rounded rectangle radius"
					onchange={(e) => setShapeCornerRadius(Number((e.target as HTMLInputElement).value))}
				/>
			</div>
		{/if}
		{#if activeTool === 'text'}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-6 shrink-0">Size</span>
				<input type="number" min="6" max="144"
					class="bg-base-200 hover:bg-base-300 rounded h-5 text-[10px] px-1 text-center flex-1 min-w-0 outline-none"
					value={currentFontSize()} title="Font size (px)"
					oninput={(e) => setActiveFontSize(Number((e.target as HTMLInputElement).value))} />
			</div>
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-6 shrink-0">Font</span>
				<select class="select select-xs h-5 min-h-5 flex-1 min-w-0 text-[10px] px-1" value={currentFontFamily()} title="Font family" onchange={(e) => setActiveFontFamily((e.target as HTMLSelectElement).value)}>
					<option value="sans-serif">Sans</option>
					<option value="serif">Serif</option>
					<option value="monospace">Mono</option>
					<option value="cursive">Cursive</option>
				</select>
			</div>
		{/if}

		{#if has('width')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-6 shrink-0">W</span>
				<input type="number" min="1" max="40"
					class="bg-base-200 hover:bg-base-300 rounded h-5 text-[10px] px-1 text-center flex-1 min-w-0 outline-none"
					bind:value={strokeWidth} title="Stroke width (px)" />
			</div>
		{/if}

		{#if has('eraserSize')}
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-6 shrink-0">Size</span>
				<input type="number" min="4" max="120"
					class="bg-base-200 hover:bg-base-300 rounded h-5 text-[10px] px-1 text-center flex-1 min-w-0 outline-none"
					bind:value={eraserSize} title="Eraser size (px)" />
			</div>
			<div class="flex items-center gap-1">
				<span class="text-[10px] opacity-60 w-6 shrink-0">Hard</span>
				<input type="range" min="0" max="100"
					class="flex-1 min-w-0"
					bind:value={hardness} title="Hardness {hardness}%" />
			</div>
		{/if}

		{#if has('opacity')}
			<div class="flex items-center gap-1">
				{#if activeTool === 'highlight'}
					<!-- 🔍 SEARCH: "pdf highlight opacity mini slider" | "Opacity: 30% tooltip" -->
					<!-- CRITICAL for next agent:
					     1) Highlight uses slider-only UI in tools panel (no Opa label, no numeric box).
					     2) Tooltip must show exact format: Opacity: {value}%.
					     3) do-not-break rule: keep other tools on existing numeric opacity control. -->
					<input
						type="range"
						min="0"
						max="100"
						class="pdf-tools-opacity-slider w-full min-w-0"
						style="--pct:{currentOpacity()}%"
						value={currentOpacity()}
						title={`Opacity: ${currentOpacity()}%`}
						oninput={(e) => setActiveOpacity(Number((e.target as HTMLInputElement).value))}
					/>
				{:else}
					<span class="text-[10px] opacity-60 w-6 shrink-0">Opa</span>
					<input type="number" min="1" max="100"
						class="bg-base-200 hover:bg-base-300 rounded h-5 text-[10px] px-1 text-center flex-1 min-w-0 outline-none"
						value={currentOpacity()} title="Opacity %" oninput={(e) => setActiveOpacity(Number((e.target as HTMLInputElement).value))} /><span class="text-[10px] opacity-50">%</span>
				{/if}
			</div>
		{/if}
	</div>
	{/if}
	{/if}
</div>

<!-- FG color palette -->
<ColorMiniPalette
	title="Stroke color"
	storageKey="pdf-tools-stroke-colors"
	currentColor={currentStrokeColor()}
	allowTransparent={false}
	open={fgPaletteOpen}
	anchorRect={fgAnchorRect}
	zIndex={700}
	onchange={(c) => { setActiveStrokeColor(c); fgPaletteOpen = false; }}
	onclose={() => { fgPaletteOpen = false; }}
/>

<!-- BG color palette -->
<ColorMiniPalette
	title="Fill color"
	storageKey="pdf-tools-fill-colors"
	currentColor={currentFillColor()}
	allowTransparent={true}
	open={bgPaletteOpen}
	anchorRect={bgAnchorRect}
	zIndex={700}
	onchange={(c) => { setActiveFillColor(c); bgPaletteOpen = false; }}
	onclose={() => { bgPaletteOpen = false; }}
/>

<!-- ðŸ” SEARCH: "pdf shape style popup mount" | "shape style popup open guard" -->
<!-- CRITICAL for next agent:
     1) Shape style popup is mounted OUTSIDE the panel div so it does not inherit the panel's transform/backdrop.
     2) anchorRect is set from shape button getBoundingClientRect on click.
     3) Do-not-break rule: closing the style popup must NOT close the tools panel or the PDF doc. -->
{#if shapeStylePopupOpen && controller}
	<PdfV2StylePopup
		{controller}
		mode="shape"
		anchorRect={shapeStyleAnchorRect}
		bind:polygonSides={shapePolygonSides}
		bind:polygonMode={shapePolygonMode}
		onclose={() => { shapeStylePopupOpen = false; }}
	/>
{/if}

{#if lineStylePopupOpen && controller}
	<PdfV2StylePopup
		{controller}
		mode={lineStylePopupMode}
		anchorRect={lineStyleAnchorRect}
		onclose={() => { lineStylePopupOpen = false; }}
	/>
{/if}

{#if textPopupVisible && controller}
	<PdfV2StylePopup
		{controller}
		mode="text"
		anchorRect={textStyleAnchorRect ?? textBtnEl?.getBoundingClientRect() ?? anchorRect ?? null}
		isTextToolActive={activeTool === 'text'}
		onclose={() => {
			if (activeTool === 'text') selectTool('select');
			else controller.clearSelection();
		}}
	/>
{/if}

<style>
:global(.pdf-tools-opacity-slider[type='range']) {
	height: 14px;
	appearance: none;
	-webkit-appearance: none;
	--thumb-size: 11px;
	--track-h: 3px;
	--clr: #1e90e6;
	--bg: #dfe6eb;
	background: linear-gradient(90deg, var(--clr) 0%, var(--clr) var(--pct), var(--bg) var(--pct), var(--bg) 100%)
		no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
	border-radius: 9999px;
}
:global(.pdf-tools-opacity-slider[type='range']::-webkit-slider-runnable-track) {
	height: var(--track-h);
	border-radius: 9999px;
	background: transparent;
}
:global(.pdf-tools-opacity-slider[type='range']::-webkit-slider-thumb) {
	appearance: none;
	-webkit-appearance: none;
	width: var(--thumb-size);
	height: var(--thumb-size);
	border-radius: 9999px;
	background: var(--clr);
	border: none;
	box-shadow: none;
	margin-top: -4px;
}
:global(.pdf-tools-opacity-slider[type='range']::-moz-range-track) {
	height: var(--track-h);
	border-radius: 9999px;
	background: var(--bg);
}
:global(.pdf-tools-opacity-slider[type='range']::-moz-range-progress) {
	height: var(--track-h);
	border-radius: 9999px;
	background: var(--clr);
}
:global(.pdf-tools-opacity-slider[type='range']::-moz-range-thumb) {
	width: var(--thumb-size);
	height: var(--thumb-size);
	border-radius: 9999px;
	background: var(--clr);
	border: none;
	box-shadow: none;
}
</style>
