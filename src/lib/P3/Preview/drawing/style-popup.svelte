<!--
FILE: src/lib/P3/Preview/drawing/style-popup.svelte
USED BY: drawing-toolbar-v2.svelte
PURPOSE: Draggable style popup with built-in shape template editing, quick presets, and compact property controls.
TRIGGER: Mounted while draw toolbar is active.
EVENT FLOW: style button/select/slider input → draft or controller setters → preview update → apply persists built-in template overrides.
FUNCTIONS: drag handlers, style preset applies, shape template edit/apply/cancel, width controls
CRITICAL:
- Popup is independently draggable.
- Shape tiles support right-click edit mode for built-in templates.
- Edit mode uses draft state until Apply to avoid mutating live controller defaults accidentally.
====================================================================
-->
<script lang="ts">
	import type { DrawingController, ObjectSelectHaloStyle } from './drawing-controller.svelte';
	import type { DimensionMeasureFrom, DrawingItem, StrokeAlign } from './drawing-model';
	import { getItemBounds } from './drawing-selection';
	import { getMeasureSubtool, type MeasureSubtoolId } from './tools/measure-subtools';
	import { ALL_TOOLS, DRAW_TOOLS, getToolById, type ToolEntry } from './tools/tool-registry';
	import { BRUSH_PRESETS, type BrushPresetId } from './tools/brush-presets';
	import {
		DRAW_FAVORITES_UPDATED_EVENT,
		DRAW_FAVORITE_APPLY_EVENT,
		DRAW_FAVORITES_PRESET_OPEN_EVENT,
		loadDrawFavorites,
		removeDrawFavorite,
		shapePresetFavoriteKey,
		toolFavoriteKey,
		type DrawFavorite,
		upsertDrawFavorite
	} from './favorites';
	import { getLibraryAssetPreviewGlyph, getLibraryAssetPreviewTitle, getLibraryAssetSizeSummary } from './library-assets/library-asset-preview';
	import type { DrawingLibraryAssetDefinition, DrawingLibraryDefinition } from './library-assets/library-asset-types';
	import { llog } from '$lib/system/logging/llog';
	import { drawing } from '$lib/settings/registry';
	import ColorMiniPalette from './color-mini-palette.svelte';
	import FlatDepthStyleControl from './flat-depth-style-control.svelte';

	interface Props {
		controller: DrawingController;
		anchorX?: number;
		anchorY?: number;
		openSignal?: number;
		showStructureTab?: boolean;
		onOpenStructureTab?: (() => void) | null;
	}

	let {
		controller,
		anchorX = 120,
		anchorY = 120,
		openSignal = 0,
		showStructureTab = true,
		onOpenStructureTab = null
	}: Props = $props();

	let popupEl: HTMLDivElement | null = $state(null);
	let x = $state(0);
	let y = $state(0);
	let visible = $state(true);
	let dragging = $state(false);
	let positioned = $state(false);
	let lastOpenSignal = 0;
	let dragOffX = 0;
	let dragOffY = 0;

	let fillControlEl: HTMLDivElement | null = $state(null);
	let fillPaletteOpen = $state(false);
	let fillPaletteAnchorRect = $state<{ left: number; bottom: number } | null>(null);

	let strokeControlEl: HTMLDivElement | null = $state(null);
	let strokePaletteOpen = $state(false);
	let strokePaletteAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let shapeTypeOpen = $state(false);
	let shapeTypeControlEl: HTMLDivElement | null = $state(null);
	let lineStyleControlEl: HTMLDivElement | null = $state(null);
	let capControlEl: HTMLDivElement | null = $state(null);
	let shapeTemplateMenuOpen = $state(false);
	let shapeTemplateMenuX = $state(0);
	let shapeTemplateMenuY = $state(0);
	let shapeTemplateMenuTarget = $state<string | null>(null);
	let toolFavoriteMenuOpen = $state(false);
	let toolFavoriteMenuX = $state(0);
	let toolFavoriteMenuY = $state(0);
	let activeShapePresetId = $state<string | null>(null);
	let sizePairInputEl: HTMLInputElement | null = $state(null);
	let lineLengthInputEl: HTMLInputElement | null = $state(null);
	let offsetDistanceInputEl: HTMLInputElement | null = $state(null);
	let prevWasDrawing = false; // plain let — must NOT be $state to avoid read-write cycle in the isDrawing transition effect
	let drawCommitFocusTick = $state(0);

	let selectedPreset = $state<'red-arrow' | 'blue-double-arrow' | 'green-dot-tail'>('red-arrow');
	let ratioPercent = $state(50);
	let ratioInputEditing = $state(false);
	let ratioInputValue = $state('2');
	let brushAntiAlias = $state(true);
	let markerSoftness = $state(0.45);
	let markerBuildMode = $state<'build-up' | 'multiply'>('build-up');
	let retouchPetEye = $state(false);
	let retouchTransformOnDrop = $state(true);
	let retouchAligned = $state(true);
	// 🕐 CHANGED: 2026-06-08 00:00 — text tool rich style popup state
	// 🔍 SEARCH: "drawing text style popup state" - font family dropdown open flag
	const TEXT_FONT_POPULAR = [
		'Arial', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Georgia', 'Times New Roman',
		'Courier New', 'Verdana', 'Trebuchet MS', 'Poppins', 'Inter', 'Playfair Display', 'Oswald', 'Raleway',
	];
	const TEXT_FONT_ALL = [...new Set([
		...TEXT_FONT_POPULAR,
		'sans-serif', 'serif', 'monospace', 'system-ui', 'Segoe UI', 'Tahoma', 'Helvetica', 'Arial Black',
		'Gill Sans', 'Cambria', 'Garamond', 'Palatino', 'Book Antiqua', 'Impact', 'Consolas', 'Lucida Sans Unicode',
		'Lucida Console', 'Franklin Gothic Medium', 'Century Gothic', 'Baskerville', 'Futura', 'Aptos', 'Ubuntu', 'Merriweather',
	])].sort((a, b) => a.localeCompare(b));
	let textFontDropdownOpen = $state(false);
	let textFontTab = $state<'popular' | 'all'>('popular');
	const visibleTextFonts = $derived(textFontTab === 'popular' ? TEXT_FONT_POPULAR : TEXT_FONT_ALL);
	// 🕐 CHANGED: 2026-06-08 00:10 — bg color palette state for text tool
	// 🔍 SEARCH: "drawing text bg palette" - mini palette for text background color
	let textBgPaletteOpen = $state(false);
	let textBgPaletteAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let textBgBtnEl = $state<HTMLButtonElement | null>(null);
	const TEXT_BG_COLORS_KEY = 'draw_style_popup_text_bg_colors_v1';
	let retouchProtectDetail = $state(true);
	let retouchFingerPaint = $state(false);

	const isShapeTool = $derived(['rect', 'rounded-rect', 'ellipse', 'polygon'].includes(controller.activeTool));
	// 🔍 SEARCH: "line family popup" | "double line wall alias" - Double Line now reuses the wall tool but should render with Line-family controls.
	// CRITICAL for next agent:
	// 1) Keep wall-backed Double Line inside the Line family UI so it gets the same look controls.
	// 2) `isOffsetTool` here means the Double Line variant should expose the 1..99 Offset/thickness control.
	// 3) do-not-break rule: selection/shape/fill branches below still rely on these family guards staying mutually sensible.
	const isLineTool = $derived(controller.activeTool === 'line' || controller.activeTool === 'offset' || controller.activeTool === 'wall' || controller.activeTool === 'arc' || controller.activeTool === 'bezier');
	const isSingleLineTool = $derived(controller.activeLineSubtool === 'line' || controller.activeTool === 'line');
	const isDoubleLineTool = $derived(controller.activeTool === 'wall' || controller.activeLineSubtool === 'double-line' || controller.activeTool === 'offset');
	const isArcLineTool = $derived(controller.activeLineSubtool === 'arc' || controller.activeTool === 'arc');
	const isBezierLineTool = $derived(controller.activeLineSubtool === 'bezier' || controller.activeTool === 'bezier');
	// Face object detection for line tool
	const hasLineFace = $derived(controller.activeTool === 'wall' || controller.activeLineSubtool === 'double-line' || controller.hasLineFace);
	const isOffsetTool = $derived(isDoubleLineTool);

	let lineStyleMenuOpen = $state(false);
	let capMenuOpen = $state(false);

	const isArrowTool = $derived(controller.activeTool === 'arrow' || controller.activeTool === 'double-arrow');
	const isTextTool = $derived(controller.activeTool === 'text' || controller.activeTool === 'vector-annotations');
	const isBrushTool = $derived(controller.activeTool === 'brush');
	const isRetouchTool = $derived(['heal', 'clone', 'blur', 'smudge'].includes(controller.activeTool));
	const isEraserTool = $derived(controller.activeTool === 'eraser');
	// 🔍 SEARCH: "measure popup family" | "guide style popup" - Tape Measure family gets dedicated presets + split tool/display sections.
	// CRITICAL for next agent:
	// 1) Guide Lines + Guide Point share the same base activeTool ('tape-measure').
	// 2) Measure uses normal stroke styling; guide variants edit the persisted guide overlay styling.
	// 3) do-not-break rule: keep guide-style routing isolated to the measure family only.
	const isMeasureTool = $derived(controller.activeTool === 'tape-measure');
	// 🔍 SEARCH: "guide-only measure popup branch" | "auto dimensions look section" - only explicit guide variants should switch the popup into guide-style editing.
	// CRITICAL for next agent:
	// 1) Measure, Dimension, and Auto Dimensions are measure-like and must stay on the normal styling branch.
	// 2) Only Guide Lines + Guide Point use guide color/width/style controls.
	// 3) do-not-break rule: keep tape-measure base tool visible for all measure-family variants.
	const isGuideMeasureTool = $derived(
		isMeasureTool && (controller.activeMeasureSubtool === 'guide-lines' || controller.activeMeasureSubtool === 'guide-point')
	);
	const isDimensionMeasureTool = $derived(
		isMeasureTool && (controller.activeMeasureSubtool === 'dimension' || controller.activeMeasureSubtool === 'auto-dimensions')
	);
	// 🔍 SEARCH: "style popup tool families" | "selection state" - explicit family flags for dedicated style sections
	// CRITICAL for next agent:
	// 1) Keep these in sync with toolbar tools that must open style popup on click.
	// 2) Keep fill/pen/select/move/area-select out of generic fallback controls.
	// 3) do-not-break rule: add new families here before wiring template branches.
	const isSelectTool = $derived(controller.activeTool === 'select' || controller.activeTool === 'lasso' || controller.activeTool === 'node-edit');
	const isAreaSelectTool = $derived(controller.activeTool === 'select-area');
	const isMoveTool = $derived(controller.activeTool === 'move');
	const isPenTool = $derived(['pen', 'bezier', 'arc', 'pie'].includes(controller.activeTool));
	const isFillTool = $derived(controller.activeTool === 'fill-bucket');
	type StylePopupHeaderTab = 'style' | 'lib';
	let activeHeaderTab = $state<StylePopupHeaderTab>('style');
	const showStructureTabInHeader = $derived(showStructureTab && !isSelectTool);

	type SelectPresetId = 'object' | 'box' | 'lasso' | 'path' | 'direct' | 'node';
	type SelectMainPresetId = 'object' | 'box' | 'path';
	type MovePresetId = 'objects' | 'selection-area';
	let activeSelectNodePreset = $state<'direct' | 'node'>('direct');
	let activeSelectMainPreset = $state<SelectMainPresetId>('object');
	let activeMovePreset = $state<MovePresetId>('objects');
	let favorites = $state<DrawFavorite[]>([]);
	let favoritesPresetMode = $state(false);
	// 🔍 SEARCH: "style popup drawing libraries" - active and inactive drawing library groups rendered in the popup header section
	// CRITICAL: 1) keep library assets separate from shape presets 2) do-not-break rule: placement highlight follows controller.placingDrawingLibraryAsset
	const activeDrawingLibraries = $derived.by<DrawingLibraryDefinition[]>(() => controller.activeDrawingLibraries);
	const inactiveDrawingLibraries = $derived.by<DrawingLibraryDefinition[]>(() => controller.inactiveDrawingLibraries);
	const placingDrawingLibraryAsset = $derived.by<DrawingLibraryAssetDefinition | null>(() => controller.placingDrawingLibraryAsset);
	const hasLibraryTabContent = $derived.by<boolean>(() =>
		activeDrawingLibraries.length > 0 ||
		inactiveDrawingLibraries.length > 0 ||
		controller.canSaveSelectionAsLibraryAsset ||
		!!placingDrawingLibraryAsset
	);
	const showLibraryTabInHeader = $derived(hasLibraryTabContent);

	type FavoriteToolPreset = {
		key: string;
		toolId: string;
		label: string;
	};

	type FavoritePresetEntry = {
		key: string;
		label: string;
		kind: DrawFavorite['kind'];
		toolId?: string;
		shapePresetId?: string;
	};

	const favoriteToolPresets = $derived.by<FavoriteToolPreset[]>(() => {
		const next: FavoriteToolPreset[] = [];
		const seenToolIds = new Set<string>();
		for (const favorite of favorites) {
			if (favorite.kind !== 'tool' || !favorite.toolId) continue;
			const tool = resolveFavoriteToolEntry(favorite.toolId);
			if (!tool?.controllerTool) continue;
			if (seenToolIds.has(tool.id)) continue;
			seenToolIds.add(tool.id);
			next.push({
				key: favorite.key,
				toolId: tool.id,
				label: favorite.label || tool.label
			});
		}
		return next;
	});

	const favoritePresetEntries = $derived.by<FavoritePresetEntry[]>(() => {
		const entries: FavoritePresetEntry[] = [];
		const seenToolIds = new Set<string>();
		const seenShapePresetIds = new Set<string>();
		for (const favorite of favorites) {
			if (favorite.kind === 'tool' && favorite.toolId) {
				const tool = resolveFavoriteToolEntry(favorite.toolId);
				if (!tool?.controllerTool) continue;
				if (seenToolIds.has(tool.id)) continue;
				seenToolIds.add(tool.id);
				entries.push({
					key: favorite.key,
					kind: 'tool',
					toolId: tool.id,
					label: favorite.label || tool.label
				});
				continue;
			}
			if (favorite.kind === 'shape-preset' && favorite.shapePresetId) {
				if (seenShapePresetIds.has(favorite.shapePresetId)) continue;
				seenShapePresetIds.add(favorite.shapePresetId);
				entries.push({
					key: favorite.key,
					kind: 'shape-preset',
					shapePresetId: favorite.shapePresetId,
					label: favorite.label
				});
			}
		}
		return entries;
	});

	type EraserModeId = 'smart' | 'object' | 'background' | 'magic' | 'segment' | 'point';
	type EraserTargetId = 'auto' | 'object' | 'pixels';
	type EraserSegmentAffectedTarget = 'path' | 'stroke' | 'polygon-edge';
	type EraserPrimaryMode = {
		id: EraserModeId;
		label: string;
		tooltip: string;
		requiresObjects?: boolean;
	};
	const ERASER_PRIMARY_MODES: EraserPrimaryMode[] = [
		{
			id: 'smart',
			label: 'Smart',
			tooltip: 'Smart Eraser (E). Click an object to remove it. Drag on background pixels to erase. Hold Alt to force Object. Hold Shift to force Background.'
		},
		{
			id: 'object',
			label: 'Object',
			requiresObjects: true,
			tooltip: 'Object Eraser. Removes the whole object under the cursor. Use Hit Size to control pick range.'
		},
		{
			id: 'background',
			label: 'BG',
			tooltip: 'Background Eraser. Erases image or background pixels only. Does not remove whole objects.'
		},
		{
			id: 'magic',
			label: 'Magic',
			tooltip: 'Magic Eraser. Removes pixels by color match. Use Connected for touching areas only, or Similar for matching areas anywhere.'
		},
		{
			id: 'segment',
			label: 'Segment',
			requiresObjects: true,
			tooltip: 'Segment Eraser (Shift+E). Removes one path edge or stroke segment without deleting the whole shape.'
		},
		{
			id: 'point',
			label: 'Point',
			requiresObjects: true,
			tooltip: 'Point Eraser (Shift+Alt+E). Removes one node from a path or polygon and rebuilds the shape.'
		}
	];
	const ERASER_TARGET_OPTIONS: { id: EraserTargetId; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: 'object', label: 'Object' },
		{ id: 'pixels', label: 'BG' }
	];
	const ERASER_SEGMENT_AFFECTED_OPTIONS: { id: EraserSegmentAffectedTarget; label: string; requiresPolygon?: boolean }[] = [
		{ id: 'path', label: 'Path' },
		{ id: 'stroke', label: 'Stroke' },
		{ id: 'polygon-edge', label: 'Polygon Edge', requiresPolygon: true }
	];
	const ERASER_TOOLTIP_TARGET = 'Auto follows Smart behavior. Object deletes whole objects. BG erases pixels only.';
	const ERASER_TOOLTIP_HIT_SIZE = 'Controls how close the cursor must be to pick an object, segment, or point.';
	const ERASER_TOOLTIP_HARDNESS = 'Brush edge softness. Lower is softer. Higher is sharper.';
	const ERASER_TOOLTIP_OPACITY = 'Controls erase strength on pixel-based modes.';
	const ERASER_TOOLTIP_KEEP_FILL = 'Keeps the fill after cutting a segment when possible.';
	const ERASER_TOOLTIP_AUTO_CLOSE = 'Auto Close Shape after a segment cut when endpoints can be rejoined.';
	const ERASER_TOOLTIP_PREVIEW = 'Shows the affected segment or point before applying erase.';
	const ERASER_TOOLTIP_MORE = 'Shows advanced geometry options.';
	const ERASER_TOOLTIP_AFFECTED = 'Limits segment erase to Path, Stroke, or Polygon Edge.';
	const ERASER_TOOLTIP_SNAP_NODE = 'Snap to nearby node for cleaner geometric cuts.';
	const ERASER_TOOLTIP_RECONNECT = 'Reconnect neighboring points after deleting a node when possible.';
	const ERASER_TOOLTIP_KEEP_CLOSED = 'Keep the shape closed after point deletion when possible.';
	const ERASER_TOOLTIP_POINT_TYPE = 'Limit point erase to Corner, Smooth, or Any node type.';
	const ERASER_TOOLTIP_BG = 'Background pixels only.';
	// 🔍 SEARCH: "tooltip width compact" | "tooltip multiline wrap" - compact multi-line helper text for Magic Eraser property labels
	// CRITICAL for next agent:
	// 1) Keep these tooltip strings short + line-broken because tooltip width is intentionally narrow.
	// 2) Keep labels on data-tip + tooltip classes (native title tooltips cannot wrap).
	// 3) do-not-break rule: if copy changes, preserve 2-3 line readability and compact width behavior.
	const ERASER_MAGIC_TOOLTIP_MODE = 'Connected = touching areas only.\nSimilar = matching areas anywhere.';
	const ERASER_MAGIC_TOOLTIP_TOL = 'Color match tolerance.\nLower is stricter.\nHigher is broader.';
	const ERASER_MAGIC_TOOLTIP_AA = 'Anti-alias selection edges\nto reduce jagged pixels.';
	const ERASER_MAGIC_TOOLTIP_SAMPLE = 'Sample visible layers for color matching.\nOff = current layer only.';
	let eraserMoreOpen = $state(false);

	function hasPolygonItems(items: DrawingItem[]): boolean {
		for (const item of items) {
			if (item.type === 'polygon') return true;
			if (item.type === 'group' && hasPolygonItems(item.children)) return true;
		}
		return false;
	}
	// 🔍 SEARCH: "eraser popup object visibility" | "selection state" - hide object-specific options when there are no object erase candidates
	// CRITICAL for next agent:
	// 1) "Object" primary mode tile should be hidden if no object candidates exist.
	// 2) Target select should hide "Object" option in the same condition.
	// 3) do-not-break rule: keep Smart/Background paths always visible.
	const hasEraserObjectCandidates = $derived(controller.hasEraserObjectCandidates);
	const eraserPrimaryModes = $derived.by(() =>
		hasEraserObjectCandidates
			? ERASER_PRIMARY_MODES
			: ERASER_PRIMARY_MODES.filter((mode) => !mode.requiresObjects)
	);
	const eraserTargetOptions = $derived.by(() =>
		hasEraserObjectCandidates
			? ERASER_TARGET_OPTIONS
			: ERASER_TARGET_OPTIONS.filter((option) => option.id !== 'object')
	);
	const eraserTargetSelectValue = $derived.by<EraserTargetId>(() => {
		const target = controller.eraserTarget;
		if (!hasEraserObjectCandidates && target === 'object') return 'auto';
		return target;
	});
	const hasPolygonOnCanvas = $derived.by(() =>
		controller.renderLayers.some((layer) => hasPolygonItems(layer.items))
	);
	const eraserSegmentAffectedOptions = $derived.by(() =>
		hasPolygonOnCanvas
			? ERASER_SEGMENT_AFFECTED_OPTIONS
			: ERASER_SEGMENT_AFFECTED_OPTIONS.filter((option) => !option.requiresPolygon)
	);
	const eraserSegmentAffectedSelectValue = $derived.by<EraserSegmentAffectedTarget>(() => {
		const target = controller.eraserSegmentAffectedTarget;
		if (!hasPolygonOnCanvas && target === 'polygon-edge') return 'path';
		return target;
	});
	const eraserSliderMinWidth = $derived(Math.max(1, controller.eraserSliderMinWidth));
	const eraserSliderMaxWidth = $derived(Math.max(1, controller.eraserSliderMaxWidth));
	const eraserManualMinWidth = $derived(Math.max(1, controller.eraserManualMinWidth));
	const eraserManualMaxWidth = $derived(Math.max(1, controller.eraserManualMaxWidth));
	// 🔍 SEARCH: "popup close guard" | "selection state" - shape width controls use displayed-size profile from controller
	// CRITICAL for next agent:
	// 1) Rectangle/Ellipse/Polygon share one shape stroke profile (0.1%..1.2%, default 0.4%).
	// 2) Popup limits must come from controller getters (single source of truth).
	// 3) do-not-break rule: keep these getters aligned with controller getShapeStrokeWidthProfile().
	const shapeStrokeSliderMinWidth = $derived(Math.max(1, controller.shapeStrokeSliderMinWidth));
	const shapeStrokeSliderMaxWidth = $derived(Math.max(1, controller.shapeStrokeSliderMaxWidth));
	const shapeStrokeManualMinWidth = $derived(Math.max(1, controller.shapeStrokeManualMinWidth));
	const shapeStrokeManualMaxWidth = $derived(Math.max(1, controller.shapeStrokeManualMaxWidth));
	const isObjectEraser = $derived(controller.eraserMode === 'object');
	const isSegmentEraser = $derived(controller.eraserMode === 'segment');
	const isPointEraser = $derived(controller.eraserMode === 'point');
	// 🔍 SEARCH: "popup close guard" | "selection state" - object/segment/point use hit-size terminology in eraser properties
	// CRITICAL for next agent:
	// 1) Hit-size label must appear for object/segment/point only.
	// 2) Size label stays for smart/background/magic pixel workflows.
	// 3) do-not-break rule: mode gates here must match controller getEraserWidthProfile ranges.
	const showEraserHitSizeControl = $derived(isObjectEraser || isSegmentEraser || isPointEraser);
	const showEraserLookSection = $derived(!isSegmentEraser && !isPointEraser);

	type ShapeSubtoolId = 'rect' | 'rounded-rect' | 'ellipse' | 'polygon' | 'wall';
	const SHAPE_SUBTOOL_OPTIONS: { id: ShapeSubtoolId; label: string }[] = [
		{ id: 'rect',         label: 'Rectangle' },
		{ id: 'rounded-rect', label: 'Rounded Rectangle' },
		{ id: 'ellipse',      label: 'Ellipse' },
		{ id: 'polygon',      label: 'Polygon' },
		{ id: 'wall',         label: 'Wall' },
	];

	type LineStyle = 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
		type GuideLineStyle = 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
	type LineEndShape = 'flat' | 'round';
	type BuiltInShapeTemplate = {
		strokeColor: string;
		fillColor: string;
		fillEnabled: boolean;
		strokeWidth: number;
		strokeAlign: StrokeAlign;
		opacity: number;
		lineStyle: LineStyle;
		shadowCell: number;
		previewW: number;
		previewH: number;
		cornerRadius: number;
		polygonSides: number;
		polygonMode: 'regular' | 'free';
	};
	type CustomShapePreset = {
		id: string;
		type: ShapeSubtoolId;
		template: BuiltInShapeTemplate;
	};
	type ShapePresetTile = {
		id: string;
		type: ShapeSubtoolId;
		label: string;
		builtIn: boolean;
	};
	const LINE_STYLES: { id: LineStyle; label: string; dash: string }[] = [
		{ id: 'solid',    label: 'Solid',    dash: '────────────' },
		{ id: 'dashed',   label: 'Dashed',   dash: '— — — — —' },
		{ id: 'dash-dot', label: 'Dash-Dot', dash: '— · — · —' },
		{ id: 'dotted',   label: 'Dotted',   dash: '· · · · · · ·' },
		{ id: 'center',   label: 'Center',   dash: '── · ── · ──' },
		{ id: 'phantom',  label: 'Phantom',  dash: '── · · ── · ·' },
		{ id: 'hidden',   label: 'Hidden',   dash: '– – – – – – –' },
		{ id: 'break',    label: 'Break',    dash: '──   ──   ──' },
		{ id: 'revision', label: 'Revision', dash: '﹏﹏﹏﹏﹏' }
	];
	const GUIDE_LINE_STYLE_IDS: GuideLineStyle[] = ['solid', 'dashed', 'dash-dot', 'dotted', 'center', 'phantom'];
	const GUIDE_LINE_STYLES = LINE_STYLES.filter((style): style is { id: GuideLineStyle; label: string; dash: string } => GUIDE_LINE_STYLE_IDS.includes(style.id as GuideLineStyle));
	const SHADOW_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
	const POLYGON_SIDE_PRESETS = [
		{ value: 3, label: '3 - Triangle' },
		{ value: 4, label: '4 - Diamond' },
		{ value: 5, label: '5 - Pentagom (lay on side)' },
		{ value: 6, label: '6 - Hexagon' },
		{ value: 7, label: '7 - Heptagon' },
		{ value: 8, label: '8 - Octagon (lay on side)' },
		{ value: 9, label: '9 - Nonagon' },
		{ value: 10, label: '10 - Star' },
		{ value: 11, label: '11 - Hendecagon' },
		{ value: 12, label: '12 - Hexagram' }
	] as const;
	const STROKE_ALIGN_OPTIONS: Array<{ id: StrokeAlign; label: string }> = [
		{ id: 'center', label: 'Center' },
		{ id: 'inside', label: 'Inside' },
		{ id: 'outside', label: 'Outside' }
	];
	const DEFAULT_SHAPE_TEMPLATES: Record<ShapeSubtoolId, BuiltInShapeTemplate> = {
		rect: {
			strokeColor: '#3b82f6', fillColor: '#00000000', fillEnabled: false, strokeWidth: 2, strokeAlign: 'center', opacity: 1,
			lineStyle: 'solid', shadowCell: 4, previewW: 66, previewH: 42, cornerRadius: 0, polygonSides: 6, polygonMode: 'regular'
		},
		'rounded-rect': {
			strokeColor: '#3b82f6', fillColor: '#00000000', fillEnabled: false, strokeWidth: 2, strokeAlign: 'center', opacity: 1,
			lineStyle: 'solid', shadowCell: 4, previewW: 66, previewH: 42, cornerRadius: 18, polygonSides: 6, polygonMode: 'regular'
		},
		ellipse: {
			strokeColor: '#3b82f6', fillColor: '#00000000', fillEnabled: false, strokeWidth: 2, strokeAlign: 'center', opacity: 1,
			lineStyle: 'solid', shadowCell: 4, previewW: 60, previewH: 40, cornerRadius: 0, polygonSides: 6, polygonMode: 'regular'
		},
		polygon: {
			strokeColor: '#3b82f6', fillColor: '#00000000', fillEnabled: false, strokeWidth: 2, strokeAlign: 'center', opacity: 1,
			lineStyle: 'solid', shadowCell: 4, previewW: 58, previewH: 48, cornerRadius: 0, polygonSides: 6, polygonMode: 'regular'
		},
		wall: {
			strokeColor: '#3b82f6', fillColor: '#00000000', fillEnabled: false, strokeWidth: 2, strokeAlign: 'center', opacity: 1,
			lineStyle: 'solid', shadowCell: 4, previewW: 66, previewH: 42, cornerRadius: 0, polygonSides: 6, polygonMode: 'regular'
		}
	};
	const FILL_MY_COLORS_KEY = 'draw_style_popup_my_fill_colors_v1';
	const STROKE_MY_COLORS_KEY = 'draw_style_popup_my_stroke_colors_v1';
	const STYLE_POPUP_Y_OFFSET = 20;
	const FAVORITES_PRESET_OPEN_GRACE_MS = 120;
	// 🔍 SEARCH: "style popup text selection" | "popup close guard" - enable text selection via global class without breaking drag grip
	// CRITICAL for next agent:
	// 1) Popup root must keep `draw-style-popup-selectable` so text/labels are selectable.
	// 2) Header grip must keep `draw-style-popup-grip` so drag interaction remains clean.
	// 3) do-not-break rule: do not reintroduce `select-none` on the popup root container.
	type PrimaryUnit = 'px' | '%' | 'inches' | 'mm' | 'more';
	type ExtraUnit = 'points' | 'picas' | 'ft' | 'yards' | 'cm' | 'm' | 'tpgr.points' | 'tpgr.pecas';
	type SizeUnit = Exclude<PrimaryUnit, 'more'> | ExtraUnit;
	const PRIMARY_UNITS_INCH: { id: PrimaryUnit; label: string }[] = [
		{ id: 'px', label: 'px' },
		{ id: '%', label: '%' },
		{ id: 'inches', label: 'inches' },
		{ id: 'mm', label: 'mm' },
		{ id: 'more', label: 'more' }
	];
	const PRIMARY_UNITS_MM: { id: PrimaryUnit; label: string }[] = [
		{ id: 'px', label: 'px' },
		{ id: '%', label: '%' },
		{ id: 'mm', label: 'mm' },
		{ id: 'inches', label: 'inches' },
		{ id: 'more', label: 'more' }
	];
	const EXTRA_UNITS_INCH: { id: ExtraUnit; label: string }[] = [
		{ id: 'points', label: 'Points' },
		{ id: 'picas', label: 'picas' },
		{ id: 'ft', label: 'ft' },
		{ id: 'yards', label: 'yards' },
		{ id: 'cm', label: 'cm' },
		{ id: 'm', label: 'm' },
		{ id: 'tpgr.points', label: 'tpgr.points' },
		{ id: 'tpgr.pecas', label: 'tpgr.pecas' }
	];
	const EXTRA_UNITS_MM: { id: ExtraUnit; label: string }[] = [
		{ id: 'points', label: 'Points' },
		{ id: 'picas', label: 'picas' },
		{ id: 'cm', label: 'cm' },
		{ id: 'm', label: 'm' },
		{ id: 'ft', label: 'ft' },
		{ id: 'yards', label: 'yards' },
		{ id: 'tpgr.points', label: 'tpgr.points' },
		{ id: 'tpgr.pecas', label: 'tpgr.pecas' }
	];
	let builtInShapeTemplates = $state<Partial<Record<ShapeSubtoolId, BuiltInShapeTemplate>>>({});
	let builtInShapeTemplatesLoaded = false;
	let customShapePresets = $state<CustomShapePreset[]>([]);
	let customShapePresetsLoaded = false;
	let lastFavoritesPresetOpenAt = 0;
	let templateEditMode = $state(false);
	let editingTemplateType = $state<ShapeSubtoolId | null>(null);
	let editingTemplatePresetId = $state<string | null>(null);
	let templateDraft = $state<BuiltInShapeTemplate | null>(null);
	const shapePresetTiles = $derived.by<ShapePresetTile[]>(() => [
		...SHAPE_SUBTOOL_OPTIONS.map((opt) => ({
			id: builtInPresetId(opt.id),
			type: opt.id,
			label: opt.label,
			builtIn: true
		})),
		...customShapePresets.map((preset, index) => ({
			id: preset.id,
			type: preset.type,
			label: `Custom ${shapeLabel(preset.type)} ${index + 1}`,
			builtIn: false
		}))
	]);

	const selectedShapeItem = $derived.by(() => {
		const item = controller.selectedItem;
		if (!item) return null;
		if (item.type === 'rect' || item.type === 'ellipse' || item.type === 'polygon' || item.type === 'wall') return item;
		return null;
	});
	const selectedLineItem = $derived.by(() => {
		const item = controller.selectedItem;
		if (!item) return null;
		if (item.type === 'line') return item;
		return null;
	});
	const selectedDimensionMeasureItem = $derived.by(() => {
		const item = controller.selectedItem;
		if (!item || item.type !== 'measure') return null;
		if (item.measureKind === 'dimension' || item.measureKind === 'auto-dimensions') return item;
		return null;
	});
	// 🔍 SEARCH: "arrow length properties" | "selection state" - length input should work for both line and arrow selections
	// CRITICAL for next agent:
	// 1) Keep line-only UI (end-shape) bound to selectedLineItem.
	// 2) Length input eligibility must include both line + arrow selections.
	// 3) do-not-break rule: style popup length input must call controller selectedLineLengthPx/setSelectedLineLengthPx.
	const selectedLineLengthItem = $derived.by(() => {
		const item = controller.selectedItem;
		if (!item) return null;
		if (item.type === 'line' || item.type === 'arrow' || item.type === 'wall') return item;
		return null;
	});
	const selectedShapeSizePx = $derived.by(() => {
		if (templateDraft) {
			return {
				w: Math.max(1, Math.round(templateDraft.previewW)),
				h: Math.max(1, Math.round(templateDraft.previewH))
			};
		}
		if (selectedShapeItem) {
			const b = getItemBounds(selectedShapeItem);
			const natW = controller.imageNatW > 0 ? controller.imageNatW : 1;
			const natH = controller.imageNatH > 0 ? controller.imageNatH : 1;
			return {
				w: Math.max(1, Math.round((b.maxX - b.minX) * natW)),
				h: Math.max(1, Math.round((b.maxY - b.minY) * natH))
			};
		}
		return null;
	});
	const selectedLineLengthPx = $derived.by(() => {
		if (!selectedLineLengthItem) return null;
		return controller.selectedLineLengthPx;
	});
	const lineEndpointTolerancePx = $derived.by(() => controller.getLineEndpointTolerancePx());
	const disableAllSnap = $derived.by(() => controller.getDisableAllSnap());
	const objectSelectEdgePriorityTolerancePx = $derived.by(() => controller.getObjectSelectEdgePriorityTolerancePx());
	const objectSelectSnapToEndpoints = $derived.by(() => controller.getObjectSelectSnapToEndpoints());
	const objectSelectHaloStyle = $derived.by(() => controller.getObjectSelectHaloStyle());
	const canEditShapeSize = $derived(!!templateDraft || selectedShapeItem?.type === 'rect');
	const canEditLineLength = $derived(!!selectedLineLengthItem);
	// 🔍 SEARCH: "line arrow manual width cap popup" | "popup close guard" - manual max for width input must follow controller profiles
	// CRITICAL for next agent:
	// 1) Rect/Ellipse/Polygon use controller.shapeStrokeManualMaxWidth.
	// 2) Line/Arrow tools use controller.lineArrowManualMaxWidth.
	// 3) do-not-break rule: keep this aligned with controller.setWidthManual clamp logic.
	const popupManualStrokeMax = $derived.by(() => {
		if (controller.activeTool === 'rect' || controller.activeTool === 'ellipse' || controller.activeTool === 'polygon') {
			return controller.shapeStrokeManualMaxWidth;
		}
		if (
			controller.activeTool === 'line' ||
			controller.activeTool === 'offset' ||
			controller.activeTool === 'wall' ||
			controller.activeTool === 'dashed-line' ||
			controller.activeTool === 'arrow' ||
			controller.activeTool === 'double-arrow'
		) {
			return controller.lineArrowManualMaxWidth;
		}
		return 99;
	});
	let unitSystem = $state<'inch' | 'mm'>(detectMeasurementSystem());
	let sizePrimaryUnit = $state<PrimaryUnit>('px');
	let sizeExtraUnit = $state<ExtraUnit>('points');
	let sizePairInput = $state('');
	let sizePairEditing = $state(false);
	let lineLengthInput = $state('');
	let lineLengthEditing = $state(false);
	let offsetDistanceInput = $state('');
	let offsetDistanceEditing = $state(false);
	const primaryUnitOptions = $derived(unitSystem === 'inch' ? PRIMARY_UNITS_INCH : PRIMARY_UNITS_MM);
	const extraUnitOptions = $derived(unitSystem === 'inch' ? EXTRA_UNITS_INCH : EXTRA_UNITS_MM);
	const activeSizeUnit = $derived<SizeUnit>(sizePrimaryUnit === 'more' ? sizeExtraUnit : sizePrimaryUnit);

	const CSS_DPI = 96;
	const INCH_PER_MM = 1 / 25.4;
	const POINTS_PER_INCH = 72;
	const PICAS_PER_INCH = 6;

	const displaySize = $derived.by(() => {
		if (templateDraft) {
			return {
				w: pxToDisplay(templateDraft.previewW, activeSizeUnit, Math.max(1, templateDraft.previewW)),
				h: pxToDisplay(templateDraft.previewH, activeSizeUnit, Math.max(1, templateDraft.previewH))
			};
		}
		const size = selectedShapeSizePx;
		if (!size) return null;
		const natW = controller.imageNatW > 0 ? controller.imageNatW : 1;
		const natH = controller.imageNatH > 0 ? controller.imageNatH : 1;
		return {
			w: pxToDisplay(size.w, activeSizeUnit, natW),
			h: pxToDisplay(size.h, activeSizeUnit, natH)
		};
	});

	// 🔍 SEARCH: "line length image-space conversion" | "selection state" - keep line/arrow length conversion aligned with rectangle size math
	// CRITICAL for next agent:
	// 1) Use image-space length (`selectedLineLengthPx`) for popup value display/edit.
	// 2) Unit conversion base for length must use image diagonal, not display diagonal.
	// 3) do-not-break rule: length in popup stays stable across zoom changes.
	const displayLineLength = $derived.by(() => {
		const len = selectedLineLengthPx;
		if (len == null) return null;
		const baseW = controller.imageNatW > 0 ? controller.imageNatW : 1;
		const baseH = controller.imageNatH > 0 ? controller.imageNatH : 1;
		const base = Math.max(1, Math.hypot(baseW, baseH));
		return pxToDisplay(len, activeSizeUnit, base);
	});

	const liveRectRatio = $derived.by(() => {
		if (templateDraft) {
			const longSide = Math.max(templateDraft.previewW, templateDraft.previewH);
			const shortSide = Math.max(1, Math.min(templateDraft.previewW, templateDraft.previewH));
			return longSide / shortSide;
		}
		const natW = controller.imageNatW > 0 ? controller.imageNatW : 1;
		const natH = controller.imageNatH > 0 ? controller.imageNatH : 1;

		if (controller.draftItem?.type === 'rect') {
			const wPx = Math.max(1, Math.round(Math.abs(controller.draftItem.w) * natW));
			const hPx = Math.max(1, Math.round(Math.abs(controller.draftItem.h) * natH));
			const longSide = Math.max(wPx, hPx);
			const shortSide = Math.max(1, Math.min(wPx, hPx));
			return longSide / shortSide;
		}

		if (controller.draftItem?.type === 'ellipse') {
			const wPx = Math.max(1, Math.round(Math.abs(controller.draftItem.rx * 2) * natW));
			const hPx = Math.max(1, Math.round(Math.abs(controller.draftItem.ry * 2) * natH));
			const longSide = Math.max(wPx, hPx);
			const shortSide = Math.max(1, Math.min(wPx, hPx));
			return longSide / shortSide;
		}

		if (selectedShapeItem?.type === 'rect' || selectedShapeItem?.type === 'ellipse') {
			const b = getItemBounds(selectedShapeItem);
			const wPx = Math.max(1, Math.round((b.maxX - b.minX) * natW));
			const hPx = Math.max(1, Math.round((b.maxY - b.minY) * natH));
			const longSide = Math.max(wPx, hPx);
			const shortSide = Math.max(1, Math.min(wPx, hPx));
			return longSide / shortSide;
		}

		return null;
	});

	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function isRepairRetouchSubtool(): boolean {
		return ['spot-healing-brush', 'healing-brush', 'magic-replace', 'patch', 'red-eye', 'content-aware-move'].includes(controller.activeRetouchSubtool);
	}

	function isToneRetouchSubtool(): boolean {
		return ['dodge', 'burn', 'sponge'].includes(controller.activeRetouchSubtool);
	}

	function setEraserMode(mode: EraserModeId): void {
		if (controller.eraserMode !== mode) eraserMoreOpen = false;
		controller.setEraserMode?.(mode);
		if (!controller.setEraserMode) controller.setTool('eraser');
	}

	function setEraserTarget(value: EraserTargetId): void {
		const normalized = (!hasEraserObjectCandidates && value === 'object') ? 'auto' : value;
		controller.setEraserTarget?.(normalized);
	}

	function setEraserSegmentAffectedTarget(value: EraserSegmentAffectedTarget): void {
		const normalized = (!hasPolygonOnCanvas && value === 'polygon-edge') ? 'path' : value;
		controller.setEraserSegmentAffectedTarget(normalized);
	}

	$effect(() => {
		if (hasPolygonOnCanvas) return;
		if (controller.eraserSegmentAffectedTarget !== 'polygon-edge') return;
		controller.setEraserSegmentAffectedTarget('path');
	});

	function cloneTemplate(template: BuiltInShapeTemplate): BuiltInShapeTemplate {
		return { ...template };
	}

	function refreshFavorites(): void {
		favorites = loadDrawFavorites();
	}

	// 🔍 SEARCH: "style popup library actions" - popup controls for library activation, save-selection, and placement arming
	// CRITICAL: 1) popup actions should delegate to controller methods only 2) do-not-break rule: keep popup visible when arming placement
	function toggleDrawingLibraryActive(libraryId: string, nextActive?: boolean): void {
		controller.toggleDrawingLibraryActive(libraryId, nextActive);
	}

	function startDrawingLibraryPlacement(assetId: string): void {
		if (placingDrawingLibraryAsset?.id === assetId) {
			controller.cancelDrawingLibraryAssetPlacement();
			visible = true;
			return;
		}
		controller.startDrawingLibraryAssetPlacement(assetId);
		visible = true;
	}

	function setDrawingLibraryPlacementWidthPx(value: number): void {
		if (!Number.isFinite(value) || value <= 0) return;
		controller.setDrawingLibraryPlacementSizePx({ widthPx: value });
	}

	function setDrawingLibraryPlacementHeightPx(value: number): void {
		if (!Number.isFinite(value) || value <= 0) return;
		controller.setDrawingLibraryPlacementSizePx({ heightPx: value });
	}

	function saveCurrentSelectionAsLibraryAsset(): void {
		void controller.saveSelectionAsLibraryAsset();
	}

	function saveCurrentSelectionAsDoorAsset(): void {
		void controller.saveSelectionAsLibraryAsset({ category: 'door' });
	}

	function saveCurrentSelectionAsWindowAsset(): void {
		void controller.saveSelectionAsLibraryAsset({ category: 'window' });
	}

	function isFavoriteKey(key: string): boolean {
		return favorites.some((favorite) => favorite.key === key);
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
		return isFavoriteKey(toolFavoriteKey(candidate.toolId));
	}

	function toggleActiveToolFavorite(): void {
		const candidate = activeToolFavoriteCandidate();
		if (!candidate) return;
		const key = toolFavoriteKey(candidate.toolId);
		if (isFavoriteKey(key)) {
			removeDrawFavorite(key);
			refreshFavorites();
			return;
		}
		upsertDrawFavorite({
			key,
			kind: 'tool',
			label: candidate.label,
			toolId: candidate.toolId,
			createdAt: Date.now()
		});
		refreshFavorites();
	}

	function activeToolFavoriteActionLabel(): string {
		return isActiveToolFavorited()
			? 'Remove current tool from Favorites'
			: 'Add current tool to Favorites';
	}

	function openToolFavoriteMenu(e: MouseEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const menuWidth = 188;
		const menuHeight = 48;
		toolFavoriteMenuX = clamp(e.clientX, 8, window.innerWidth - menuWidth - 8);
		toolFavoriteMenuY = clamp(e.clientY, 8, window.innerHeight - menuHeight - 8);
		shapeTemplateMenuOpen = false;
		toolFavoriteMenuOpen = true;
	}

	function toggleToolFavoriteFromMenu(): void {
		toggleActiveToolFavorite();
		toolFavoriteMenuOpen = false;
	}

	function isShapePresetFavorited(presetId: string): boolean {
		return isFavoriteKey(shapePresetFavoriteKey(presetId));
	}

	function toggleShapePresetFavorite(presetId: string): void {
		const preset = findShapePresetTile(presetId);
		if (!preset) return;
		const key = shapePresetFavoriteKey(presetId);
		if (isFavoriteKey(key)) {
			removeDrawFavorite(key);
			refreshFavorites();
			return;
		}
		upsertDrawFavorite({
			key,
			kind: 'shape-preset',
			label: preset.label,
			shapePresetId: preset.id,
			createdAt: Date.now()
		});
		refreshFavorites();
	}

	function removeFavoriteEntry(favorite: DrawFavorite): void {
		removeDrawFavorite(favorite.key);
		refreshFavorites();
	}

	function applyFavoriteEntry(favorite: DrawFavorite): void {
		if (favorite.kind === 'shape-preset' && favorite.shapePresetId) {
			handleShapeTileClick(favorite.shapePresetId);
			visible = true;
			return;
		}
		if (favorite.kind === 'tool' && favorite.toolId) {
			const tool = resolveFavoriteToolEntry(favorite.toolId);
			if (tool?.controllerTool) {
				controller.setTool(tool.controllerTool);
				visible = true;
			}
		}
	}

	function applyFavoriteToolPreset(toolId: string): void {
		const tool = resolveFavoriteToolEntry(toolId);
		if (!tool?.controllerTool) return;
		controller.setTool(tool.controllerTool);
		visible = true;
	}

	function applyFavoritePresetEntry(entry: FavoritePresetEntry): void {
		if (entry.kind === 'tool' && entry.toolId) {
			applyFavoriteToolPreset(entry.toolId);
			return;
		}
		if (entry.kind === 'shape-preset' && entry.shapePresetId) {
			applyFavoriteEntry({
				key: entry.key,
				kind: 'shape-preset',
				label: entry.label,
				shapePresetId: entry.shapePresetId,
				createdAt: Date.now()
			});
		}
	}

	function isFavoriteToolPresetActive(toolId: string): boolean {
		const tool = resolveFavoriteToolEntry(toolId);
		if (!tool?.controllerTool) return false;
		if (tool.controllerTool === 'rect') return isShapeTool;
		return controller.activeTool === tool.controllerTool;
	}

	function isFavoritePresetEntryActive(entry: FavoritePresetEntry): boolean {
		if (entry.kind === 'tool' && entry.toolId) return isFavoriteToolPresetActive(entry.toolId);
		if (entry.kind === 'shape-preset' && entry.shapePresetId) return isShapeTool && activeShapePresetId === entry.shapePresetId;
		return false;
	}

	function openFavoritesPresetMode(targetKey?: string): void {
		const latest = loadDrawFavorites();
		favorites = latest;
		favoritesPresetMode = true;
		if (targetKey) {
			const target = latest.find((entry) => entry.key === targetKey);
			if (target?.kind === 'tool' && target.toolId) {
				applyFavoriteToolPreset(target.toolId);
				return;
			}
			if (target) {
				applyFavoriteEntry(target);
				return;
			}
		}
		const firstTool = latest.find((entry) => entry.kind === 'tool' && !!entry.toolId);
		if (firstTool?.toolId) {
			applyFavoriteToolPreset(firstTool.toolId);
			return;
		}
		const firstShape = latest.find((entry) => entry.kind === 'shape-preset' && !!entry.shapePresetId);
		if (firstShape) applyFavoriteEntry(firstShape);
	}

	function builtInPresetId(type: ShapeSubtoolId): string {
		return `builtin:${type}`;
	}

	function createCustomShapePresetId(): string {
		try {
			if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
				return `custom:${crypto.randomUUID()}`;
			}
		} catch {
			// ignore and fall back below
		}
		return `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	}

	function isShapeSubtoolId(value: unknown): value is ShapeSubtoolId {
		return typeof value === 'string' && SHAPE_SUBTOOL_OPTIONS.some((opt) => opt.id === value);
	}

	function normalizeTemplate(template: Partial<BuiltInShapeTemplate> | null | undefined, fallback: BuiltInShapeTemplate): BuiltInShapeTemplate {
		const entry = template ?? {};
		return {
			...fallback,
			...entry,
			strokeWidth: clamp(Number(entry.strokeWidth ?? fallback.strokeWidth), 1, 64),
			strokeAlign: entry.strokeAlign === 'inside' || entry.strokeAlign === 'outside' ? entry.strokeAlign : 'center',
			opacity: clamp(Number(entry.opacity ?? fallback.opacity), 0, 1),
			shadowCell: clamp(Number(entry.shadowCell ?? fallback.shadowCell), 0, 8),
			previewW: clamp(Number(entry.previewW ?? fallback.previewW), 24, 160),
			previewH: clamp(Number(entry.previewH ?? fallback.previewH), 24, 160),
			cornerRadius: clamp(Number(entry.cornerRadius ?? fallback.cornerRadius), 0, 50),
			polygonSides: clamp(Number(entry.polygonSides ?? fallback.polygonSides), 3, 24),
			polygonMode: entry.polygonMode === 'free' ? 'free' : 'regular'
		};
	}

	function shapeLabel(type: ShapeSubtoolId): string {
		return SHAPE_SUBTOOL_OPTIONS.find((opt) => opt.id === type)?.label ?? type;
	}

	function findShapePresetTile(presetId: string): ShapePresetTile | null {
		return shapePresetTiles.find((preset) => preset.id === presetId) ?? null;
	}

	function getStoredPresetTemplate(presetId: string, type: ShapeSubtoolId): BuiltInShapeTemplate {
		if (presetId === builtInPresetId(type)) return getStoredShapeTemplate(type);
		const custom = customShapePresets.find((preset) => preset.id === presetId);
		return custom ? cloneTemplate(custom.template) : getStoredShapeTemplate(type);
	}

	function getStoredShapeTemplate(type: ShapeSubtoolId): BuiltInShapeTemplate {
		return cloneTemplate(builtInShapeTemplates[type] ?? DEFAULT_SHAPE_TEMPLATES[type]);
	}

	function getDisplayedShapeTemplate(presetId: string, type: ShapeSubtoolId): BuiltInShapeTemplate {
		if (templateEditMode && editingTemplatePresetId === presetId && templateDraft) return templateDraft;
		return getStoredPresetTemplate(presetId, type);
	}

	function saveBuiltInShapeTemplates(): void {
		void drawing.saveSettings({ builtinShapeTemplates: builtInShapeTemplates });
	}

	function saveCustomShapePresets(): void {
		void drawing.saveSettings({ customShapePresets: customShapePresets });
	}

	function loadBuiltInShapeTemplates(): void {
		if (builtInShapeTemplatesLoaded) return;
		builtInShapeTemplatesLoaded = true;
		void drawing.loadSettings().then((file) => {
			const parsed = (file.builtinShapeTemplates as Partial<Record<string, Partial<BuiltInShapeTemplate>>>) ?? {};
			const next: Partial<Record<ShapeSubtoolId, BuiltInShapeTemplate>> = {};
			for (const opt of SHAPE_SUBTOOL_OPTIONS) {
				const entry = parsed?.[opt.id];
				if (!entry || typeof entry !== 'object') continue;
				next[opt.id] = normalizeTemplate(entry, DEFAULT_SHAPE_TEMPLATES[opt.id]);
			}
			builtInShapeTemplates = next;
		}).catch(() => { builtInShapeTemplates = {}; });
	}

	function loadCustomShapePresets(): void {
		if (customShapePresetsLoaded) return;
		customShapePresetsLoaded = true;
		void drawing.loadSettings().then((file) => {
			const parsed = (file.customShapePresets as Array<{ id?: string; type?: unknown; template?: Partial<BuiltInShapeTemplate> }>) ?? [];
			if (!Array.isArray(parsed)) return;
			customShapePresets = parsed
				.filter((entry) => isShapeSubtoolId(entry?.type))
				.map((entry) => ({
					id: typeof entry.id === 'string' && entry.id ? entry.id : createCustomShapePresetId(),
					type: entry.type as ShapeSubtoolId,
					template: normalizeTemplate(entry.template, DEFAULT_SHAPE_TEMPLATES[entry.type as ShapeSubtoolId])
				}));
		}).catch(() => { customShapePresets = []; });
	}

	function updateTemplateDraft(patch: Partial<BuiltInShapeTemplate>): void {
		if (!templateDraft) return;
		templateDraft = { ...templateDraft, ...patch };
	}

	function dashArrayForStyle(style: LineStyle, width: number): string | undefined {
		const w = Math.max(1, width);
		if (style === 'dashed') return `${w * 3} ${w * 2}`;
		if (style === 'dash-dot') return `${w * 3} ${w * 1.4} ${w * 0.8} ${w * 1.4}`;
		if (style === 'dotted') return `${w * 0.8} ${w * 1.6}`;
		if (style === 'center') return `${w * 4} ${w * 1.4} ${w * 1} ${w * 1.4}`;
		if (style === 'phantom') return `${w * 4} ${w * 1.2} ${w * 1} ${w * 1.2} ${w * 1} ${w * 1.2}`;
		if (style === 'hidden') return `${w * 2} ${w * 1.6}`;
		if (style === 'break') return `${w * 5} ${w * 3}`;
		if (style === 'revision') return `${w * 1.2} ${w * 0.8}`;
		return undefined;
	}

	function compactDashArrayForStyle(style: LineStyle, width: number): string | undefined {
		const w = Math.max(1, width);
		if (style === 'dashed') return `${w * 1.15} ${w * 0.85}`;
		if (style === 'dash-dot') return `${w * 1.2} ${w * 0.7} ${w * 0.45} ${w * 0.7}`;
		if (style === 'dotted') return `${w * 0.35} ${w * 0.75}`;
		if (style === 'center') return `${w * 1.5} ${w * 0.75} ${w * 0.45} ${w * 0.75}`;
		if (style === 'phantom') return `${w * 1.6} ${w * 0.7} ${w * 0.45} ${w * 0.65} ${w * 0.45} ${w * 0.65}`;
		if (style === 'hidden') return `${w * 0.95} ${w * 0.75}`;
		if (style === 'break') return `${w * 1.8} ${w * 1}`;
		if (style === 'revision') return `${w * 0.85} ${w * 0.55}`;
		return undefined;
	}

	function previewStrokeWidth(width: number): number {
		return clamp(width / 2, 1, 6);
	}

	function previewShadowOffset(cell: number, scale = 2.4): { dx: number; dy: number } {
		const row = Math.floor(cell / 3) - 1;
		const col = (cell % 3) - 1;
		return { dx: col * scale, dy: row * scale };
	}

	function previewFrame(template: BuiltInShapeTemplate, boxW: number, boxH: number): { x: number; y: number; w: number; h: number } {
		const safeW = Math.max(1, template.previewW);
		const safeH = Math.max(1, template.previewH);
		const scale = Math.min((boxW - 12) / safeW, (boxH - 12) / safeH);
		const w = safeW * scale;
		const h = safeH * scale;
		return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
	}

	function previewPolygonPoints(template: BuiltInShapeTemplate, boxW: number, boxH: number): string {
		const sides = clamp(template.polygonSides, 3, 24);
		const frame = previewFrame(template, boxW, boxH);
		const cx = frame.x + frame.w / 2;
		const cy = frame.y + frame.h / 2;
		const rx = frame.w / 2;
		const ry = frame.h / 2;
		const points: string[] = [];
		const startAngle = -Math.PI / 2;
		for (let i = 0; i < sides; i++) {
			const a = startAngle + (Math.PI * 2 * i) / sides;
			points.push(`${cx + Math.cos(a) * rx},${cy + Math.sin(a) * ry}`);
		}
		return points.join(' ');
	}

	function currentShapeSubtool(): ShapeSubtoolId {
		return templateEditMode && editingTemplateType ? editingTemplateType : controller.activeShapeSubtool;
	}

	function currentStrokeColor(): string {
		if (isGuideMeasureTool) return controller.guidesLineColor;
		return templateEditMode && templateDraft ? templateDraft.strokeColor : controller.strokeColor;
	}

	function isObjectSelectModeActive(): boolean {
		return isSelectTool && controller.activeTool === 'select' && activeSelectMainPreset === 'object';
	}

	function currentObjectSelectLineColor(): string {
		if (!isObjectSelectModeActive()) return currentStrokeColor();
		return controller.getObjectSelectHaloColor();
	}

	function currentFillColor(): string {
		// For line tool with face, default to #E5E5E5 if no fill color is set
				if (isLineTool && hasLineFace && !(controller.fillColor && controller.fillColor !== '#00000000')) {
					return '#E5E5E5';
				}
		return templateEditMode && templateDraft ? templateDraft.fillColor : controller.fillColor;
	}

	function currentFillEnabled(): boolean {
		return templateEditMode && templateDraft ? templateDraft.fillEnabled : controller.fillEnabled;
	}

	function currentStrokeWidth(): number {
		if (isGuideMeasureTool) return controller.guidesLineWidth;
		return templateEditMode && templateDraft ? templateDraft.strokeWidth : controller.strokeWidth;
	}

	function currentStrokeAlign(): StrokeAlign {
		if (templateEditMode && templateDraft) return templateDraft.strokeAlign;
		if (selectedShapeItem && (selectedShapeItem.type === 'rect' || selectedShapeItem.type === 'ellipse' || selectedShapeItem.type === 'polygon')) {
			return selectedShapeItem.strokeAlign ?? 'center';
		}
		return controller.strokeAlign;
	}

	function currentOpacity(): number {
		if (isGuideMeasureTool) return controller.guidesLineOpacity;
		return templateEditMode && templateDraft ? templateDraft.opacity : controller.opacity;
	}

	function currentObjectSelectLineOpacity(): number {
		if (!isObjectSelectModeActive()) return currentOpacity();
		return controller.getObjectSelectHaloOpacity();
	}

	function currentObjectSelectLineWidth(): number {
		if (!isObjectSelectModeActive()) return currentStrokeWidth();
		return controller.getObjectSelectHaloWidthPx();
	}

	function setCurrentObjectSelectLineColor(value: string): void {
		controller.setObjectSelectHaloColor(value || '');
	}

	function setCurrentObjectSelectLineOpacity(value: number): void {
		controller.setObjectSelectHaloOpacity(value);
	}

	function setCurrentObjectSelectLineWidth(value: number): void {
		const safe = Math.round(Number.isFinite(value) ? value : 2);
		controller.setObjectSelectHaloWidthPx(safe);
	}

	function currentLineStyle(): LineStyle {
		if (isGuideMeasureTool) return GUIDE_LINE_STYLE_IDS.includes(controller.guidesLineType as GuideLineStyle) ? controller.guidesLineType : 'dashed';
		return templateEditMode && templateDraft ? templateDraft.lineStyle : controller.lineStyle;
	}

	function currentDimensionMeasureFrom(): DimensionMeasureFrom {
		const value = selectedDimensionMeasureItem?.measureFrom ?? controller.dimensionMeasureFrom;
		return value === 'inner-face' || value === 'outer-face' ? value : 'centerline';
	}

	function currentLineEndShape(): LineEndShape {
		if (selectedLineItem) return selectedLineItem.endShape === 'round' ? 'round' : 'flat';
		return controller.lineEndShape;
	}

	function currentShadowCell(): number {
		return templateEditMode && templateDraft ? templateDraft.shadowCell : controller.rectShadowCell;
	}

	function currentCornerRadiusPercent(): number {
		return templateEditMode && templateDraft ? templateDraft.cornerRadius : controller.cornerRadius;
	}

	function currentPolygonSides(): number {
		return templateEditMode && templateDraft ? templateDraft.polygonSides : controller.polygonSides;
	}

	function currentPolygonMode(): 'regular' | 'free' {
		return templateEditMode && templateDraft ? templateDraft.polygonMode : controller.polygonMode;
	}

	function setCurrentStrokeColor(value: string): void {
		if (isGuideMeasureTool) {
			controller.setGuidesLineColor(value || '#22d3ee');
			return;
		}
		if (templateEditMode) updateTemplateDraft({ strokeColor: value || '#3b82f6' });
		else if (isObjectSelectModeActive()) setCurrentObjectSelectLineColor(value);
		else controller.setStrokeColor(value);
	}

	function setCurrentFillColor(value: string): void {
		if (templateEditMode) updateTemplateDraft({ fillColor: value || '#00000000' });
		else {
			controller.setFillColor(value);
			controller.updateSelectedObjectFillColor(value || '#00000000');
		}
	}

	function setCurrentFillEnabled(next: boolean): void {
		if (templateEditMode) updateTemplateDraft({ fillEnabled: !!next });
		else controller.setFillEnabled(next);
	}

	function setCurrentStrokeWidth(value: number, manual = false): void {
		if (isGuideMeasureTool) {
			controller.setGuidesLineWidth(clamp(Math.round(Number.isFinite(value) ? value : 1), 1, 99));
			return;
		}
		if (templateEditMode) {
			const max = 99;
			updateTemplateDraft({ strokeWidth: clamp(Math.round(Number.isFinite(value) ? value : 1), 1, manual ? max : controller.maxStrokeWidth) });
			return;
		}
		if (manual) controller.setWidthManual(value);
		else controller.setWidth(value);
	}

	function setCurrentStrokeAlign(value: StrokeAlign): void {
		const next: StrokeAlign = value === 'inside' || value === 'outside' ? value : 'center';
		if (templateEditMode) {
			updateTemplateDraft({ strokeAlign: next });
			return;
		}
		controller.setStrokeAlign(next);
	}

	function setCurrentOpacity(value: number): void {
		if (isGuideMeasureTool) {
			controller.setGuidesLineOpacity(clamp(value, 0, 1));
			return;
		}
		if (templateEditMode) updateTemplateDraft({ opacity: clamp(value, 0, 1) });
		else if (isObjectSelectModeActive()) setCurrentObjectSelectLineOpacity(value);
		else controller.setOpacity(value);
	}

	function setCurrentLineStyle(style: LineStyle): void {
		if (isGuideMeasureTool) {
			controller.setGuidesLineType(GUIDE_LINE_STYLE_IDS.includes(style as GuideLineStyle) ? (style as GuideLineStyle) : 'dashed');
			return;
		}
		if (templateEditMode) updateTemplateDraft({ lineStyle: style });
		else controller.setLineStyle(style);
	}

	function measurePresetLabel(mode: MeasureSubtoolId): string {
		return getMeasureSubtool(mode).label;
	}

	function measurePresetTooltip(mode: MeasureSubtoolId): string {
		return getMeasureSubtool(mode).tooltip;
	}

	function applyMeasurePreset(mode: MeasureSubtoolId): void {
		controller.setMeasureSubtool(mode);
	}

	function setCurrentDimensionMeasureFrom(value: DimensionMeasureFrom): void {
		controller.setDimensionMeasureFrom(value);
	}

	function setCurrentLineEndShape(shape: LineEndShape): void {
		controller.setLineEndShape(shape);
	}

	function setCurrentShadowCell(cell: number): void {
		if (templateEditMode) updateTemplateDraft({ shadowCell: clamp(Math.round(cell), 0, 8) });
		else controller.setRectShadowCell(cell);
	}

	function setCurrentCornerRadius(value: number): void {
		if (templateEditMode) updateTemplateDraft({ cornerRadius: clamp(Math.round(value), 0, 50) });
		else controller.setCornerRadius(value);
	}

	function setCurrentPolygonSides(value: number): void {
		if (templateEditMode) updateTemplateDraft({ polygonSides: clamp(Math.round(value), 3, 24) });
		else controller.setPolygonSides(value);
	}

	function setCurrentPolygonMode(value: 'regular' | 'free'): void {
		if (templateEditMode) updateTemplateDraft({ polygonMode: value });
		else controller.setPolygonMode(value);
	}

	function applyTemplateToController(type: ShapeSubtoolId, template: BuiltInShapeTemplate, presetId = builtInPresetId(type)): void {
		controller.setShapeSubtool(type);
		controller.setStrokeColor(template.strokeColor);
		controller.setFillColor(template.fillColor);
		controller.setFillEnabled(template.fillEnabled);
		controller.setWidthManual(template.strokeWidth);
		controller.setStrokeAlign(template.strokeAlign);
		controller.setOpacity(template.opacity);
		controller.setLineStyle(template.lineStyle);
		controller.setRectShadowCell(template.shadowCell);
		controller.setCornerRadius(template.cornerRadius);
		controller.setPolygonSides(template.polygonSides);
		controller.setPolygonMode(template.polygonMode);
		activeShapePresetId = presetId;
	}

	function startEditShapeTemplate(presetId: string): void {
		loadBuiltInShapeTemplates();
		loadCustomShapePresets();
		const preset = findShapePresetTile(presetId);
		if (!preset) return;
		editingTemplateType = preset.type;
		editingTemplatePresetId = preset.id;
		templateDraft = cloneTemplate(getStoredPresetTemplate(preset.id, preset.type));
		templateEditMode = true;
		shapeTemplateMenuOpen = false;
		shapeTypeOpen = false;
		visible = true;
		popupEl?.focus();
	}

	function cancelTemplateEdit(): void {
		templateEditMode = false;
		editingTemplateType = null;
		editingTemplatePresetId = null;
		templateDraft = null;
	}

	function applyTemplateEdit(): void {
		if (!editingTemplateType || !editingTemplatePresetId || !templateDraft) return;
		const nextType = editingTemplateType;
		const nextTemplate = cloneTemplate(templateDraft);
		if (editingTemplatePresetId === builtInPresetId(editingTemplateType)) {
			builtInShapeTemplates = {
				...builtInShapeTemplates,
				[nextType]: nextTemplate
			};
			saveBuiltInShapeTemplates();
		} else {
			customShapePresets = customShapePresets.map((preset) =>
				preset.id === editingTemplatePresetId
					? { ...preset, type: nextType, template: nextTemplate }
					: preset
			);
			saveCustomShapePresets();
		}
		applyTemplateToController(nextType, nextTemplate, editingTemplatePresetId);
		cancelTemplateEdit();
	}

	function handleShapeTileClick(presetId: string): void {
		loadBuiltInShapeTemplates();
		loadCustomShapePresets();
		const preset = findShapePresetTile(presetId);
		if (!preset) return;
		if (templateEditMode && editingTemplatePresetId === presetId) return;
		applyTemplateToController(preset.type, getStoredPresetTemplate(preset.id, preset.type), preset.id);
	}

	function detectMeasurementSystem(): 'inch' | 'mm' {
		try {
			if (typeof Intl !== 'undefined' && typeof (Intl as any).Locale === 'function') {
				const localeCode = (typeof navigator !== 'undefined' && (navigator.language || navigator.languages?.[0])) || 'en-US';
				const locale = new (Intl as any).Locale(localeCode);
				const ms = locale?.measurementSystem;
				if (ms === 'us' || ms === 'uk' || ms === 'imperial') return 'inch';
				if (ms === 'metric') return 'mm';
			}
		} catch {
			// fallback below
		}
		try {
			if (typeof navigator !== 'undefined') {
				const localeCode = navigator.language || navigator.languages?.[0] || 'en-US';
				const region = localeCode.split('-')[1]?.toUpperCase();
				if (region === 'US' || region === 'LR' || region === 'MM' || region === 'GB') return 'inch';
			}
		} catch {
			// ignore
		}
		return 'mm';
	}

	function pxToDisplay(px: number, unit: SizeUnit, basePx: number): number {
		if (unit === 'px') return px;
		if (unit === '%') return (px / Math.max(1, basePx)) * 100;
		if (unit === 'inches') return px / CSS_DPI;
		if (unit === 'mm') return (px / CSS_DPI) / INCH_PER_MM;
		if (unit === 'cm') return ((px / CSS_DPI) / INCH_PER_MM) / 10;
		if (unit === 'm') return ((px / CSS_DPI) / INCH_PER_MM) / 1000;
		if (unit === 'points' || unit === 'tpgr.points') return (px / CSS_DPI) * POINTS_PER_INCH;
		if (unit === 'picas' || unit === 'tpgr.pecas') return (px / CSS_DPI) * PICAS_PER_INCH;
		if (unit === 'ft') return (px / CSS_DPI) / 12;
		if (unit === 'yards') return (px / CSS_DPI) / 36;
		return px;
	}

	function displayToPx(value: number, unit: SizeUnit, basePx: number): number {
		if (unit === 'px') return value;
		if (unit === '%') return (value / 100) * Math.max(1, basePx);
		if (unit === 'inches') return value * CSS_DPI;
		if (unit === 'mm') return value * INCH_PER_MM * CSS_DPI;
		if (unit === 'cm') return value * 10 * INCH_PER_MM * CSS_DPI;
		if (unit === 'm') return value * 1000 * INCH_PER_MM * CSS_DPI;
		if (unit === 'points' || unit === 'tpgr.points') return (value / POINTS_PER_INCH) * CSS_DPI;
		if (unit === 'picas' || unit === 'tpgr.pecas') return (value / PICAS_PER_INCH) * CSS_DPI;
		if (unit === 'ft') return value * 12 * CSS_DPI;
		if (unit === 'yards') return value * 36 * CSS_DPI;
		return value;
	}

	function sizeStepByUnit(unit: SizeUnit): string {
		if (unit === 'px') return '1';
		if (unit === '%') return '0.1';
		if (unit === 'mm' || unit === 'cm' || unit === 'inches' || unit === 'ft' || unit === 'yards' || unit === 'm') return '0.01';
		return '0.1';
	}

	function formatDisplayValue(v: number, unit: SizeUnit): string {
		const decimals = unit === 'px' ? 0 : unit === '%' ? 1 : 2;
		return v.toFixed(decimals);
	}

	function ratioValueFromPercent(percent: number): number {
		if (percent <= 0) return 0;
		return 100 / percent;
	}

	function formatRatioValue(percent: number): string {
		const ratio = ratioValueFromPercent(percent);
		if (!Number.isFinite(ratio) || ratio <= 0) return '0';
		const rounded = Math.round(ratio * 100) / 100;
		return String(rounded).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
	}

	function maybeSoftSnapEllipseRatio(ratioInput: number): number {
		if (selectedShapeItem?.type !== 'ellipse') return ratioInput;
		const ratio = Math.max(1, ratioInput);
		return Math.abs(ratio - 1) <= 0.08 ? 1 : ratio;
	}

	function roundedRectRadiusRefShortPx(): number {
		if (templateEditMode && templateDraft) {
			return Math.max(1, Math.min(templateDraft.previewW, templateDraft.previewH));
		}
		if (selectedShapeItem?.type === 'rect') {
			const b = getItemBounds(selectedShapeItem);
			const natW = controller.imageNatW > 0 ? controller.imageNatW : 1;
			const natH = controller.imageNatH > 0 ? controller.imageNatH : 1;
			const wPx = Math.max(1, Math.round((b.maxX - b.minX) * natW));
			const hPx = Math.max(1, Math.round((b.maxY - b.minY) * natH));
			return Math.max(1, Math.min(wPx, hPx));
		}
		const shortSide = Math.min(controller.imageNatW > 0 ? controller.imageNatW : 0, controller.imageNatH > 0 ? controller.imageNatH : 0);
		return shortSide > 0 ? shortSide : 500;
	}

	function roundedRectRadiusPx(): number {
		return Math.max(0, Math.round((currentCornerRadiusPercent() / 100) * roundedRectRadiusRefShortPx()));
	}

	function roundedRectRadiusMaxPx(): number {
		return Math.max(1, Math.round(roundedRectRadiusRefShortPx() * 0.5));
	}

	function setRoundedRectRadiusPx(px: number): void {
		const ref = roundedRectRadiusRefShortPx();
		if (!Number.isFinite(px) || ref <= 0) return;
		const clamped = Math.max(0, Math.min(roundedRectRadiusMaxPx(), Math.round(px)));
		const percent = (clamped / ref) * 100;
		setCurrentCornerRadius(percent);
	}

	function onRatioInput(value: string): void {
		ratioInputValue = value;
		const parsed = Number(value);
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		const snapped = maybeSoftSnapEllipseRatio(parsed);
		applyRatioToSelectedRect(snapped);
		ratioPercent = Math.max(0, Math.min(100, 100 / snapped));
	}

	function applyRatioToSelectedRect(ratioInput: number): void {
		if (templateEditMode && templateDraft) {
			const ratio = Math.max(1, maybeSoftSnapEllipseRatio(ratioInput));
			const currW = Math.max(1, templateDraft.previewW);
			const currH = Math.max(1, templateDraft.previewH);
			const longSide = Math.max(currW, currH);
			const shortSide = Math.max(1, Math.round(longSide / ratio));
			const widthIsLong = currW >= currH;
			updateTemplateDraft({
				previewW: widthIsLong ? longSide : shortSide,
				previewH: widthIsLong ? shortSide : longSide
			});
			return;
		}
		if (!selectedShapeSizePx || !selectedShapeItem || (selectedShapeItem.type !== 'rect' && selectedShapeItem.type !== 'ellipse')) return;
		const ratio = Math.max(1, maybeSoftSnapEllipseRatio(ratioInput));
		const currW = Math.max(1, selectedShapeSizePx.w);
		const currH = Math.max(1, selectedShapeSizePx.h);
		const longSide = Math.max(currW, currH);
		const shortSide = Math.max(1, Math.round(longSide / ratio));
		const widthIsLong = currW >= currH;
		const nextW = widthIsLong ? longSide : shortSide;
		const nextH = widthIsLong ? shortSide : longSide;
		if (selectedShapeItem.type === 'rect') {
			controller.setSelectedRectSizePxKeepBottom(nextW, nextH);
			return;
		}
		controller.setSelectedEllipseSizePxKeepBottom(nextW, nextH);
	}

	$effect(() => {
		if (ratioInputEditing) return;
		if (liveRectRatio && Number.isFinite(liveRectRatio) && liveRectRatio > 0) {
			const nextRatioPercent = Math.max(0, Math.min(100, 100 / liveRectRatio));
			const nextRatioInput = (Math.round(liveRectRatio * 10) / 10).toFixed(1);
			if (ratioPercent !== nextRatioPercent) ratioPercent = nextRatioPercent;
			if (ratioInputValue !== nextRatioInput) ratioInputValue = nextRatioInput;
			return;
		}
		const nextRatioInput = formatRatioValue(ratioPercent);
		if (ratioInputValue !== nextRatioInput) ratioInputValue = nextRatioInput;
	});

	function clampToViewport(nextX: number, nextY: number): { x: number; y: number } {
		const rect = popupEl?.getBoundingClientRect();
		const w = rect?.width ?? 224;
		const h = rect?.height ?? 520;
		const margin = 6;
		return {
			x: clamp(nextX, margin, window.innerWidth - w - margin),
			y: clamp(nextY, margin, window.innerHeight - h - margin)
		};
	}

	$effect(() => {
		if (positioned && anchorX === 120 && anchorY === 120) return;
		if (positioned) return;
		const next = clampToViewport(anchorX, anchorY + STYLE_POPUP_Y_OFFSET);
		if (x !== next.x) x = next.x;
		if (y !== next.y) y = next.y;
		if (anchorX !== 120 || anchorY !== 120) positioned = true;
	});

	// 🔍 SEARCH: "style popup library load" - eager drawing library load on popup mount/open lifecycle
	// CRITICAL: 1) library loading must stay non-blocking 2) do-not-break rule: popup open positioning logic below remains unchanged
	$effect(() => {
		void controller.ensureDrawingLibrariesLoaded();
	});

	$effect(() => {
		if (openSignal === lastOpenSignal) return;
		lastOpenSignal = openSignal;
		if (!visible) visible = true;
		if (!templateEditMode && activeHeaderTab !== 'style') activeHeaderTab = 'style';
		if (favoritesPresetMode) {
			const elapsed = Date.now() - lastFavoritesPresetOpenAt;
			if (elapsed > FAVORITES_PRESET_OPEN_GRACE_MS) favoritesPresetMode = false;
		}
		const next = clampToViewport(anchorX, anchorY + STYLE_POPUP_Y_OFFSET);
		if (x !== next.x) x = next.x;
		if (y !== next.y) y = next.y;
	});

	// 🔍 SEARCH: "style popup auto open" | "polyline shape fill visible" - auto-open popup when tool or face changes
	// CRITICAL for next agent:
	// 1) isLineTool + hasLineFace must both be true to auto-open for line face fill (prevents premature open while drawing).
	// 2) do-not-break rule: other tool auto-open conditions must stay in the same effect.
	// 3) autoOpenKey guard: only auto-open when the tool/face identity CHANGES. Without this, manually
	//    closing the popup (X button or Esc) re-triggers this effect (it reads `visible`) and immediately
	//    reopens it — making the close button appear "broken".
	let lastAutoOpenKey = '';
	$effect(() => {
		const shouldAutoOpen =
			isShapeTool ||
			isArrowTool ||
			isMeasureTool ||
			isOffsetTool ||
			isBrushTool ||
			isRetouchTool ||
			isEraserTool ||
			isSelectTool ||
			isAreaSelectTool ||
			isMoveTool ||
			isPenTool ||
			isFillTool ||
			(isLineTool && hasLineFace);
		const autoOpenKey = `${controller.activeTool}|${controller.activeLineSubtool ?? ''}|${hasLineFace ? 'lf' : ''}`;
		if (!shouldAutoOpen) {
			lastAutoOpenKey = autoOpenKey;
			return;
		}
		if (autoOpenKey === lastAutoOpenKey) return; // same tool/face — respect a manual close
		lastAutoOpenKey = autoOpenKey;
		if (!visible) visible = true;
	});

	$effect(() => {
		if (templateEditMode && activeHeaderTab !== 'style') {
			activeHeaderTab = 'style';
			return;
		}
		if (!hasLibraryTabContent && activeHeaderTab === 'lib') {
			activeHeaderTab = 'style';
		}
	});

	$effect(() => {
		if (!visible) return;
		function onKey(e: KeyboardEvent): void {
			if (e.key !== 'Escape') return;
			if (e.defaultPrevented) return;
			if (controller.isEnabled && (controller.activeTool === 'select-area' || controller.selectionAreaSelected || !!controller.areaSelectionBounds || controller.isDrawing)) return;
			if (strokePaletteOpen || fillPaletteOpen || lineStyleMenuOpen || capMenuOpen) return; // menus handle their own Esc
			visible = false;
		}
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	// 🕐 CHANGED: 2026-06-14 00:00 — line-face fill default on with hidden toggle
	// 🔍 SEARCH: "line face fill forced on hidden toggle" - keep line-face fill enabled when Look row is shown
	// CRITICAL for next agent:
	// 1) Line-face fill toggle is hidden in UI, so fill must be enabled by default in code.
	// 2) Guard template edit mode; do not mutate template draft state from this effect.
	// 3) do-not-break rule: only applies to line-family tools with face support.
	$effect(() => {
		if (templateEditMode) return;
		if (!isLineTool || !hasLineFace) return;
		if (controller.fillEnabled) return;
		controller.setFillEnabled(true);
	});

	// 🕐 CHANGED: 2026-06-15 — use window-level drag listeners so canvas pointer capture cannot block popup drag
	// 🔍 SEARCH: "style popup drag window listeners" - window move/up/cancel during drag so drawing canvas cannot swallow events
	// CRITICAL for next agent:
	// 1) setPointerCapture kept for visual cursor; window listeners are the real drag path.
	// 2) Listeners are added on grip pointerdown and removed on pointerup/cancel — no leaks.
	// 3) do-not-break rule: do NOT remove onpointermove/onpointerup from the root div (they still act as fallback).
	let _dragPointerId = -1;

	function onGripPointerDown(e: PointerEvent): void {
		if (!popupEl) return;
		dragging = true;
		_dragPointerId = e.pointerId;
		const rect = popupEl.getBoundingClientRect();
		dragOffX = e.clientX - rect.left;
		dragOffY = e.clientY - rect.top;
		try { popupEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }

		function onWinMove(ev: PointerEvent): void {
			if (ev.pointerId !== _dragPointerId) return;
			const next = clampToViewport(ev.clientX - dragOffX, ev.clientY - dragOffY);
			x = next.x;
			y = next.y;
			ev.preventDefault();
			ev.stopPropagation();
		}
		function onWinUp(ev: PointerEvent): void {
			if (ev.pointerId !== _dragPointerId) return;
			dragging = false;
			_dragPointerId = -1;
			const next = clampToViewport(x, y);
			x = next.x;
			y = next.y;
			window.removeEventListener('pointermove', onWinMove, true);
			window.removeEventListener('pointerup', onWinUp, true);
			window.removeEventListener('pointercancel', onWinUp, true);
			ev.preventDefault();
			ev.stopPropagation();
		}
		window.addEventListener('pointermove', onWinMove, true);
		window.addEventListener('pointerup', onWinUp, true);
		window.addEventListener('pointercancel', onWinUp, true);
		e.preventDefault();
		e.stopPropagation();
	}

	function onPopupPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		x = next.x;
		y = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	function onPopupPointerUp(e: PointerEvent): void {
		if (!dragging) return;
		dragging = false;
		const next = clampToViewport(x, y);
		x = next.x;
		y = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	// 🔍 SEARCH: "style popup input focus select" | "selection state" - auto-select focused input value for direct overwrite typing
	// CRITICAL for next agent:
	// 1) Applies only to editable text-like inputs (text/number/etc.), never checkbox/range/radio.
	// 2) Runs on popup-level focusin so new inputs inherit behavior without per-input wiring.
	// 3) do-not-break rule: preserve existing input onfocus handlers (editing flags/logic) while adding selection.
	function onPopupInputFocusIn(event: FocusEvent): void {
		const target = event.target;
		if (!(target instanceof HTMLInputElement)) return;
		if (target.disabled || target.readOnly) return;
		const type = (target.type || '').toLowerCase();
		if (
			type === 'checkbox' ||
			type === 'radio' ||
			type === 'range' ||
			type === 'color' ||
			type === 'button' ||
			type === 'submit' ||
			type === 'reset' ||
			type === 'file' ||
			type === 'hidden'
		) {
			return;
		}
		setTimeout(() => {
			if (document.activeElement !== target) return;
			try {
				target.select();
			} catch {
				// no-op: some input types may not support select()
			}
		}, 0);
	}

	function applyStylePreset(id: 'red-arrow' | 'blue-double-arrow' | 'green-dot-tail'): void {
		selectedPreset = id;
		if (id === 'red-arrow') {
			controller.setTool('arrow');
			controller.setStrokeColor('#ef4444');
			controller.arrowHead = true;
			controller.setWidth(Math.max(controller.strokeWidth, 6));
			return;
		}
		if (id === 'blue-double-arrow') {
			controller.setTool('double-arrow');
			controller.setStrokeColor('#2563eb');
			controller.arrowHead = true;
			controller.setWidth(Math.max(controller.strokeWidth, 7));
			return;
		}
		controller.setTool('arrow');
		controller.setStrokeColor('#16a34a');
		controller.arrowHead = true;
		controller.setWidth(Math.max(controller.strokeWidth, 6));
	}

	function applySelectPreset(mode: SelectPresetId): void {
		if (mode === 'object' || mode === 'box' || mode === 'path') {
			activeSelectMainPreset = mode;
			controller.setTool('select');
		}
		if (mode === 'lasso') controller.setTool('lasso');
		if (mode === 'direct' || mode === 'node') {
			activeSelectNodePreset = mode;
			controller.setTool('node-edit');
		}
	}

	function isSelectPresetActive(mode: SelectPresetId): boolean {
		if (mode === 'lasso') return controller.activeTool === 'lasso';
		if (mode === 'direct' || mode === 'node') {
			return controller.activeTool === 'node-edit' && activeSelectNodePreset === mode;
		}
		return controller.activeTool === 'select' && activeSelectMainPreset === mode;
	}

	function currentSelectPresetValue(): SelectPresetId {
		if (controller.activeTool === 'lasso') return 'lasso';
		if (controller.activeTool === 'node-edit') return activeSelectNodePreset;
		return activeSelectMainPreset;
	}

	function applyAreaSelectPreset(mode: 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand'): void {
		if (mode === 'wand') controller.setWandMode?.('connected');
		controller.setAreaSelectionMode?.(mode);
		controller.setTool('select-area');
	}

	function applyMovePreset(mode: MovePresetId): void {
		activeMovePreset = mode;
		if (mode === 'objects') {
			controller.setTool('move');
			return;
		}
		controller.setTool('select-area');
	}

	function applyPenPreset(mode: 'pen' | 'bezier' | 'arc' | 'pie'): void {
		controller.setPenMode(mode);
	}

	function applyFillPreset(mode: 'bucket' | 'gradient' | 'smart'): void {
		controller.setFillMode(mode);
		controller.setTool('fill-bucket');
	}

	function applyBrushPreset(id: BrushPresetId): void {
		controller.setBrushPreset(id);
		controller.setTool('brush');
	}

	function openFillPalette(): void {
		if (fillPaletteOpen) { fillPaletteOpen = false; return; }
		const rect = fillControlEl?.getBoundingClientRect();
		if (rect) fillPaletteAnchorRect = { left: rect.left - 2, bottom: rect.bottom + 4 };
		fillPaletteOpen = true;
	}

	// 🕐 CHANGED: 2026-06-08 00:10 — open bg mini palette for text tool
	// 🔍 SEARCH: "drawing text bg palette open" - mirrors openFillPalette pattern
	function openTextBgPalette(): void {
		if (textBgPaletteOpen) { textBgPaletteOpen = false; return; }
		const rect = textBgBtnEl?.getBoundingClientRect();
		if (rect) textBgPaletteAnchorRect = { left: rect.left - 2, bottom: rect.bottom + 4 };
		textBgPaletteOpen = true;
	}

	function openStrokePalette(): void {
		if (strokePaletteOpen) { strokePaletteOpen = false; return; }
		const rect = strokeControlEl?.getBoundingClientRect();
		if (rect) strokePaletteAnchorRect = { left: rect.left - 2, bottom: rect.bottom + 4 };
		strokePaletteOpen = true;
	}

	function toggleShapeTypeMenu(): void {
		shapeTypeOpen = !shapeTypeOpen;
	}

	function selectShapeType(type: ShapeSubtoolId): void {
		controller.setShapeSubtool(type);
		activeShapePresetId = builtInPresetId(type);
		shapeTypeOpen = false;
	}

	function openShapeTemplateMenu(e: MouseEvent, presetId: string): void {
		e.preventDefault();
		e.stopPropagation();
		const menuWidth = 148;
		const menuHeight = 116;
		shapeTemplateMenuTarget = presetId;
		shapeTemplateMenuX = clamp(e.clientX, 8, window.innerWidth - menuWidth - 8);
		shapeTemplateMenuY = clamp(e.clientY, 8, window.innerHeight - menuHeight - 8);
		toolFavoriteMenuOpen = false;
		shapeTemplateMenuOpen = true;
	}

	// 🔍 SEARCH: "shape template edit action" - right-click edit entry for shape tiles
	// Intent: lets the user open a shape-specific edit action from the tile before full template-pack support exists.
	function editShapeTemplate(): void {
		if (!shapeTemplateMenuTarget) return;
		startEditShapeTemplate(shapeTemplateMenuTarget);
	}

	function toggleShapeTemplateMenuFavorite(): void {
		if (!shapeTemplateMenuTarget) return;
		toggleShapePresetFavorite(shapeTemplateMenuTarget);
		shapeTemplateMenuOpen = false;
	}

	function shapeTemplateMenuFavoriteLabel(): string {
		if (!shapeTemplateMenuTarget) return 'Add to Favorites';
		return isShapePresetFavorited(shapeTemplateMenuTarget)
			? 'Remove from Favorites'
			: 'Add to Favorites';
	}

	function addNewShapeTemplate(): void {
		if (!shapeTemplateMenuTarget) return;
		loadBuiltInShapeTemplates();
		loadCustomShapePresets();
		const preset = findShapePresetTile(shapeTemplateMenuTarget);
		if (!preset) return;
		const newId = createCustomShapePresetId();
		customShapePresets = [
			...customShapePresets,
			{
				id: newId,
				type: preset.type,
				template: cloneTemplate(getStoredPresetTemplate(preset.id, preset.type))
			}
		];
		saveCustomShapePresets();
		activeShapePresetId = newId;
		startEditShapeTemplate(newId);
	}

	function formatSizePairValue(): string {
		if (!displaySize) return '';
		return `${formatDisplayValue(displaySize.w, activeSizeUnit)},${formatDisplayValue(displaySize.h, activeSizeUnit)}`;
	}

	function formatLineLengthValue(): string {
		if (displayLineLength == null) return '';
		return formatDisplayValue(displayLineLength, activeSizeUnit);
	}

	function formatOffsetDistanceValue(): string {
		if (controller.activeTool === 'wall') {
			return `${clamp(controller.getWallThicknessPx(), 1, 99)}`;
		}
		return `${clamp(Math.round(controller.offsetPreviewDistancePx ?? controller.offsetDistancePx), 1, 99)}`;
	}

	function parseSizePairValue(value: string): { w: number; h: number } | null {
		const parts = value
			.trim()
			.split(/[,xX\s]+/)
			.filter(Boolean);
		if (parts.length !== 2) return null;
		const w = Number(parts[0]);
		const h = Number(parts[1]);
		if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
		return { w, h };
	}

	function applySizePairInput(value: string): void {
		if (!canEditShapeSize) return;
		const parsed = parseSizePairValue(value);
		if (!parsed) return;
		if (templateEditMode && templateDraft) {
			const baseW = Math.max(1, templateDraft.previewW);
			const baseH = Math.max(1, templateDraft.previewH);
			updateTemplateDraft({
				previewW: Math.max(1, Math.round(displayToPx(parsed.w, activeSizeUnit, baseW))),
				previewH: Math.max(1, Math.round(displayToPx(parsed.h, activeSizeUnit, baseH)))
			});
			return;
		}
		const natW = controller.imageNatW > 0 ? controller.imageNatW : 1;
		const natH = controller.imageNatH > 0 ? controller.imageNatH : 1;
		const nextWpx = Math.max(1, Math.round(displayToPx(parsed.w, activeSizeUnit, natW)));
		const nextHpx = Math.max(1, Math.round(displayToPx(parsed.h, activeSizeUnit, natH)));
		controller.setSelectedRectSizePx(nextWpx, nextHpx);
	}

	// 🔍 SEARCH: "line length input max clamp" | "line properties max" - line length input uses 5-digit px cap + orientation-aware max
	// CRITICAL for next agent:
	// 1) px input is capped to 99999 (5 digits).
	// 2) Length is clamped by line orientation: horizontal->image width, vertical->image height, angled->image diagonal.
	// 3) do-not-break rule: keep this aligned with controller.selectedLineLengthMaxPx and controller.setSelectedLineLengthPx.
	function lineLengthInputMaxPx(): number {
		const byOrientation = controller.selectedLineLengthMaxPx;
		if (byOrientation == null || !Number.isFinite(byOrientation)) return 99999;
		return clamp(Math.round(byOrientation), 1, 99999);
	}

	// 🔍 SEARCH: "line endpoint tolerance popup" | "selection state" - style popup line tolerance control drives endpoint continuation/loop-close threshold
	// CRITICAL for next agent:
	// 1) Keep this bound to controller.getLineEndpointTolerancePx/setLineEndpointTolerancePx.
	// 2) Tolerance is screen/display px (not image-space units).
	// 3) do-not-break rule: tolerance edits must not affect line length conversion paths.
	function lineEndpointToleranceInputMaxPx(): number {
		const maxPx = controller.lineEndpointToleranceMaxPx;
		if (!Number.isFinite(maxPx)) return 64;
		return clamp(Math.round(maxPx), 1, 999);
	}

	function setLineEndpointToleranceFromInput(value: number): void {
		if (!Number.isFinite(value)) return;
		controller.setLineEndpointTolerancePx(Math.round(value));
	}

	function setDisableAllSnap(next: boolean): void {
		controller.setDisableAllSnap(next);
	}

	function objectSelectToleranceSliderMaxPx(): number {
		const maxPx = controller.objectSelectToleranceSliderMaxPx;
		if (!Number.isFinite(maxPx)) return 20;
		return clamp(Math.round(maxPx), 0, 20);
	}

	function objectSelectToleranceManualMaxPx(): number {
		const maxPx = controller.objectSelectToleranceManualMaxPx;
		if (!Number.isFinite(maxPx)) return 99;
		return clamp(Math.round(maxPx), 0, 999);
	}

	function setObjectSelectEdgePriorityToleranceFromInput(value: number): void {
		controller.setObjectSelectEdgePriorityTolerancePx(value);
	}

	function setObjectSelectSnapToEndpoints(next: boolean): void {
		controller.setObjectSelectSnapToEndpoints(next);
	}

	function setObjectSelectHaloStyle(value: ObjectSelectHaloStyle): void {
		const next = (
			value === 'solid' ||
			value === 'dashed' ||
			value === 'doted' ||
			value === 'moving-outline' ||
			value === 'animated-dashed' ||
			value === 'glow-pulse'
		)
			? value
			: 'solid';
		if (controller.getObjectSelectHaloStyle() === next) return;
		controller.setObjectSelectHaloStyle(next);
	}

	function applyLineLengthInput(value: string, normalizeInput = false): void {
		if (!canEditLineLength) return;
		const parsed = Number(value.trim());
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		const baseW = controller.imageNatW > 0 ? controller.imageNatW : 1;
		const baseH = controller.imageNatH > 0 ? controller.imageNatH : 1;
		const base = Math.max(1, Math.hypot(baseW, baseH));
		const unitInput = activeSizeUnit === 'px' ? Math.min(parsed, 99999) : parsed;
		const rawLenPx = displayToPx(unitInput, activeSizeUnit, base);
		const nextLenPx = clamp(Math.round(rawLenPx), 1, lineLengthInputMaxPx());
		controller.setSelectedLineLengthPx(nextLenPx);
		if (normalizeInput) {
			const normalizedDisplay = pxToDisplay(nextLenPx, activeSizeUnit, base);
			lineLengthInput = formatDisplayValue(normalizedDisplay, activeSizeUnit);
		}
	}

	function onSizePairInput(value: string): void {
		sizePairInput = value;
		applySizePairInput(value);
	}

	function onLineLengthInput(value: string): void {
		lineLengthInput = value;
		applyLineLengthInput(value, activeSizeUnit === 'px');
	}

	function applyOffsetDistanceInput(value: string, normalizeInput = false): void {
		const parsed = Number(value.trim());
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		const next = clamp(Math.round(parsed), 1, 99);
		if (controller.activeTool === 'wall') {
			controller.setWallThicknessPx(next, { updateDraft: true, updateSelection: true, persist: true });
		} else {
			controller.setOffsetDistancePx(next, { updateDraft: true, persist: true });
		}
		if (normalizeInput) {
			offsetDistanceInput = formatOffsetDistanceValue();
		}
	}

	function onOffsetDistanceInput(value: string): void {
		offsetDistanceInput = value;
		applyOffsetDistanceInput(value, false);
	}

	function onPrimaryUnitChange(value: string): void {
		sizePrimaryUnit = (value as PrimaryUnit);
	}

	function onExtraUnitChange(value: string): void {
		sizeExtraUnit = (value as ExtraUnit);
	}

	function onPolygonVertexInput(value: string): void {
		const next = Number(value);
		if (!Number.isFinite(next)) return;
		setCurrentPolygonSides(next);
	}

	function onPolygonSidesPresetChange(value: string): void {
		const next = Number(value);
		if (!Number.isFinite(next)) return;
		setCurrentPolygonSides(next);
	}

	function onPolygonSidesSelectEvent(e: Event): void {
		const sel = e.currentTarget as HTMLSelectElement | null;
		if (!sel) return;
		onPolygonSidesPresetChange(sel.value);
	}

	// 🔍 SEARCH: "style popup size input sync guard" | "effect loop guard" - avoid writing identical state inside reactive sync effects
	// CRITICAL for next agent:
	// 1) Only assign when formatted value changed.
	// 2) Prevent effect update depth loops when derived inputs churn.
	// 3) do-not-break rule: preserve live UI sync when selection/unit changes.
	$effect(() => {
		if (sizePairEditing) return;
		const next = formatSizePairValue();
		if (sizePairInput === next) return;
		sizePairInput = next;
	});

	$effect(() => {
		if (lineLengthEditing) return;
		const next = formatLineLengthValue();
		if (lineLengthInput === next) return;
		lineLengthInput = next;
	});

	$effect(() => {
		if (offsetDistanceEditing) return;
		const next = formatOffsetDistanceValue();
		if (offsetDistanceInput === next) return;
		offsetDistanceInput = next;
	});

	// 🔍 SEARCH: "draw commit focus tick" - detects isDrawing false-edge to auto-focus line-length input after commit
	// CRITICAL: 1) prevWasDrawing must be plain let, NOT $state — effect must not subscribe to it (self-read/write cycle). 2) drawCommitFocusTick += 1 is safe because condition guards prevent re-entry.
	$effect(() => {
		const nowDrawing = controller.isDrawing;
		if (prevWasDrawing && !nowDrawing) {
			drawCommitFocusTick += 1;
		}
		prevWasDrawing = nowDrawing;
	});

	$effect(() => {
		if (!visible) return;
		const tick = drawCommitFocusTick;
		if (tick <= 0) return;
		if (controller.isDrawing) return;
		setTimeout(() => {
			if (drawCommitFocusTick !== tick) return;
			if (selectedLineLengthPx !== null && lineLengthInputEl) {
				lineLengthInputEl.focus();
				lineLengthInputEl.select();
				drawCommitFocusTick = 0;
				return;
			}
			if (selectedShapeSizePx && sizePairInputEl) {
				sizePairInputEl.focus();
				sizePairInputEl.select();
				drawCommitFocusTick = 0;
				return;
			}
			drawCommitFocusTick = 0;
		}, 30);
	});

	$effect(() => {
		loadBuiltInShapeTemplates();
		loadCustomShapePresets();
	});

	$effect(() => {
		refreshFavorites();
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		const onFavoritesUpdated = (): void => refreshFavorites();
		const onApplyFavorite = (event: Event): void => {
			const key = (event as CustomEvent<{ key?: string }>).detail?.key;
			if (!key) return;
			const favorite = loadDrawFavorites().find((entry) => entry.key === key);
			if (!favorite) return;
			applyFavoriteEntry(favorite);
		};
		const onOpenFavoritesPreset = (event: Event): void => {
			const key = (event as CustomEvent<{ key?: string }>).detail?.key;
			lastFavoritesPresetOpenAt = Date.now();
			openFavoritesPresetMode(key);
		};

		window.addEventListener(DRAW_FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
		window.addEventListener(DRAW_FAVORITE_APPLY_EVENT, onApplyFavorite as EventListener);
		window.addEventListener(DRAW_FAVORITES_PRESET_OPEN_EVENT, onOpenFavoritesPreset as EventListener);
		return () => {
			window.removeEventListener(DRAW_FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
			window.removeEventListener(DRAW_FAVORITE_APPLY_EVENT, onApplyFavorite as EventListener);
			window.removeEventListener(DRAW_FAVORITES_PRESET_OPEN_EVENT, onOpenFavoritesPreset as EventListener);
		};
	});

	$effect(() => {
		if (!favoritesPresetMode) return;
		if (templateEditMode) {
			favoritesPresetMode = false;
			return;
		}
		if (favoritePresetEntries.length === 0) return;
		const hasActiveFavoriteEntry = favoritePresetEntries.some((entry) => isFavoritePresetEntryActive(entry));
		if (hasActiveFavoriteEntry) return;
		favoritesPresetMode = false;
	});

	$effect(() => {
		loadCustomShapePresets();
		const builtinId = builtInPresetId(controller.activeShapeSubtool);
		if (!activeShapePresetId) {
			activeShapePresetId = builtinId;
			return;
		}
		const activeCustom = customShapePresets.find((preset) => preset.id === activeShapePresetId);
		if (activeCustom) {
			if (controller.activeShapeSubtool !== activeCustom.type) activeShapePresetId = builtinId;
			return;
		}
		if (activeShapePresetId !== builtinId) activeShapePresetId = builtinId;
	});

	$effect(() => {
		if (controller.activeTool !== 'select') return;
		if (activeSelectMainPreset === 'object' || activeSelectMainPreset === 'box' || activeSelectMainPreset === 'path') return;
		activeSelectMainPreset = 'object';
	});

	$effect(() => {
		if (!shapeTypeOpen) return;
		function onDown(ev: PointerEvent): void {
			const target = ev.target as Node | null;
			if (!shapeTypeControlEl || (target && shapeTypeControlEl.contains(target))) return;
			shapeTypeOpen = false;
		}
		window.addEventListener('pointerdown', onDown);
		return () => window.removeEventListener('pointerdown', onDown);
	});

	$effect(() => {
		if (!shapeTemplateMenuOpen) return;
		function onDown(ev: PointerEvent): void {
			const target = ev.target as Node | null;
			if (target && (target as HTMLElement).closest('[data-shape-template-menu]')) return;
			shapeTemplateMenuOpen = false;
		}
		function onKey(ev: KeyboardEvent): void {
			if (ev.key !== 'Escape') return;
			shapeTemplateMenuOpen = false;
		}
		window.addEventListener('pointerdown', onDown);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDown);
			window.removeEventListener('keydown', onKey);
		};
	});

	$effect(() => {
		if (!toolFavoriteMenuOpen) return;
		function onDown(ev: PointerEvent): void {
			const target = ev.target as Node | null;
			if (target && (target as HTMLElement).closest('[data-tool-favorite-menu]')) return;
			toolFavoriteMenuOpen = false;
		}
		function onKey(ev: KeyboardEvent): void {
			if (ev.key !== 'Escape') return;
			toolFavoriteMenuOpen = false;
		}
		window.addEventListener('pointerdown', onDown);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDown);
			window.removeEventListener('keydown', onKey);
		};
	});

	// 🔍 SEARCH: "line style dropdown close" - close line/cap dropdown menus on outside click and Escape
	// CRITICAL: 1) Escape closes dropdown first (not popup). 2) Outside click closes whichever dropdown is open.
	$effect(() => {
		if (!lineStyleMenuOpen && !capMenuOpen) return;
		function onDown(ev: PointerEvent): void {
			const target = ev.target as Node | null;
			if (
				(target && lineStyleControlEl && lineStyleControlEl.contains(target)) ||
				(target && capControlEl && capControlEl.contains(target))
			) {
				return;
			}
			lineStyleMenuOpen = false;
			capMenuOpen = false;
		}
		function onKey(ev: KeyboardEvent): void {
			if (ev.key !== 'Escape') return;
			lineStyleMenuOpen = false;
			capMenuOpen = false;
		}
		window.addEventListener('pointerdown', onDown);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDown);
			window.removeEventListener('keydown', onKey);
		};
	});

	// 🕐 CHANGED: 2026-06-08 00:55 — text font dropdown close guard aligned with PDF text popup
	// 🔍 SEARCH: "drawing text font dropdown close guard" - close on outside click and Escape
	$effect(() => {
		if (!textFontDropdownOpen) return;
		function onDown(ev: PointerEvent): void {
			const target = ev.target as HTMLElement | null;
			if (target?.closest('.drawing-text-font-dropdown')) return;
			textFontDropdownOpen = false;
		}
		function onKey(ev: KeyboardEvent): void {
			if (ev.key !== 'Escape') return;
			ev.preventDefault();
			ev.stopPropagation();
			textFontDropdownOpen = false;
		}
		window.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey, true);
		return () => {
			window.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey, true);
		};
	});
</script>


{#if visible}
<div
	bind:this={popupEl}
	class="fixed z-40 card bg-base-200/95 shadow-lg border-2 border-base-300 backdrop-blur-sm draw-style-popup-selectable w-[220px] rounded-[4px] p-1"
	style={`left:${x}px; top:${y}px;`}
	onpointermove={onPopupPointerMove}
	onpointerup={onPopupPointerUp}
	onfocusin={onPopupInputFocusIn}
	role="dialog"
	aria-label="Quick Styles popup"
	tabindex="0"
>
	<div class="px-3 py-2 border-b border-base-300/70 flex items-center justify-between">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="draw-style-popup-grip flex items-center justify-between w-full cursor-grab active:cursor-grabbing" onpointerdown={onGripPointerDown}>
			{#if templateEditMode}
				<div class="text-sm font-semibold text-base-content/85">Edit</div>
			{:else}
				<!-- 🔍 SEARCH: "inspector tab visibility" | "inspector tab css" | "lib tab" - keep Style/Lib/Tree header tabs visually aligned with the main tab system -->
				<!-- CRITICAL for next agent: -->
				<!-- 1) Style tab stays local to this popup; Lib swaps in the drawing-library panel without opening another surface. -->
				<!-- 2) Tree button must render only when parent says structure content exists. -->
				<!-- 3) do-not-break rule: keep tab class pattern aligned with src/lib/features/tabs/tab-bar.svelte main tabs. -->
				<div class="flex items-end gap-1" onpointerdown={(e) => e.stopPropagation()}>
					<button
						class={`tab-btn fu-tab-btn ${activeHeaderTab === 'style' ? 'fu-tab-btn-active' : 'fu-tab-btn-inactive'}`}
						type="button"
						aria-label={isSelectTool ? 'Object Select tab' : 'Style tab'}
						onclick={() => { activeHeaderTab = 'style'; }}
					>
						{isSelectTool ? 'Object Select' : 'Style'}
					</button>
					{#if showLibraryTabInHeader && !isTextTool}
						<button
							class={`tab-btn fu-tab-btn ${activeHeaderTab === 'lib' ? 'fu-tab-btn-active' : 'fu-tab-btn-inactive'}`}
							type="button"
							aria-label="Lib tab"
							onclick={() => { activeHeaderTab = 'lib'; }}
						>
							Lib
						</button>
					{/if}
					{#if showStructureTabInHeader}
						<button
							class="tab-btn fu-tab-btn fu-tab-btn-inactive"
							type="button"
							aria-label="Tree tab"
							onclick={() => onOpenStructureTab?.()}
						>
							Tree
						</button>
					{/if}
				</div>
			{/if}
			<div class="flex items-center gap-1">
				{#if templateEditMode}
					<button class="btn btn-info btn-xs h-6 min-h-6 px-2 rounded-[4px]" aria-label="Apply template edit" onclick={applyTemplateEdit} onpointerdown={(e) => e.stopPropagation()}>
						Apply
					</button>
				{/if}
					<button class="btn btn-ghost btn-xs p-0 min-h-6 h-6 w-6 rounded-[4px]" title={templateEditMode ? 'Exit edit mode' : 'Close popup'} aria-label={templateEditMode ? 'Exit edit mode' : 'Close popup'} onclick={() => { if (templateEditMode) cancelTemplateEdit(); else visible = false; }} onpointerdown={(e) => e.stopPropagation()}>
			<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<line x1="18" y1="6" x2="6" y2="18" />
				<line x1="6" y1="6" x2="18" y2="18" />
			</svg>
				</button>
			</div>
		</div>
	</div>

		<!-- 🔍 SEARCH: "style popup library asset section" | "lib tab body" - drawing-library save/place controls now live behind the popup's Lib tab -->
		<!-- CRITICAL: 1) Lib tab must own all library save/place controls 2) do-not-break rule: template edit mode hides library controls and stays on Style -->
		{#if !templateEditMode && activeHeaderTab === 'lib'}
		<div class="px-3 pt-2 pb-3 space-y-2">
			{#if hasLibraryTabContent}
			{#if placingDrawingLibraryAsset}
				<div class="rounded-[4px] border border-primary/30 bg-primary/10 px-2 py-1.5 text-[10px] text-primary flex items-center justify-between gap-2">
					<div class="truncate">Placing {getLibraryAssetPreviewTitle(placingDrawingLibraryAsset)} · {placingDrawingLibraryAsset.placement.mode === 'edge-attach' ? 'click edge to insert' : 'click to insert'}{controller.drawingLibraryPlacementSession?.previewSize.width?.display ? ` · W${controller.drawingLibraryPlacementSession.previewSize.width.display}` : ''}{controller.drawingLibraryPlacementSession?.previewSize.height?.display ? ` · H${controller.drawingLibraryPlacementSession.previewSize.height.display}` : ''}</div>
					<button type="button" class="btn btn-ghost btn-xs min-h-5 h-5 px-1.5" onclick={() => controller.cancelDrawingLibraryAssetPlacement()}>
						Esc
					</button>
				</div>
				{#if placingDrawingLibraryAsset.placement.allowDimensionOverride && controller.drawingLibraryPlacementSession}
					<!-- 🔍 SEARCH: "style popup library placement size inputs" - compact armed-placement width/height overrides for reusable asset insertion -->
					<!-- CRITICAL: 1) inputs edit only the live placement session 2) do-not-break rule: keep width/height proportional through controller updates -->
					<div class="grid grid-cols-2 gap-1.5">
						<label class="flex items-center gap-1 rounded-[4px] border border-base-300 bg-base-100 px-1.5 py-1 text-[10px]">
							<span class="font-semibold opacity-70">W</span>
							<input
								type="number"
								class="input input-xs h-5 min-h-5 w-full text-center no-spin border-none rounded-[4px] bg-transparent px-0 text-[10px]"
								min="1"
								max="99999"
								value={controller.drawingLibraryPlacementSession.previewSize.width?.unit === 'px' ? Math.round(controller.drawingLibraryPlacementSession.previewSize.width.value) : ''}
								oninput={(e) => setDrawingLibraryPlacementWidthPx(Number((e.target as HTMLInputElement).value))}
							/>
							<span class="opacity-55">px</span>
						</label>
						<label class="flex items-center gap-1 rounded-[4px] border border-base-300 bg-base-100 px-1.5 py-1 text-[10px]">
							<span class="font-semibold opacity-70">H</span>
							<input
								type="number"
								class="input input-xs h-5 min-h-5 w-full text-center no-spin border-none rounded-[4px] bg-transparent px-0 text-[10px]"
								min="1"
								max="99999"
								value={controller.drawingLibraryPlacementSession.previewSize.height?.unit === 'px' ? Math.round(controller.drawingLibraryPlacementSession.previewSize.height.value) : ''}
								oninput={(e) => setDrawingLibraryPlacementHeightPx(Number((e.target as HTMLInputElement).value))}
							/>
							<span class="opacity-55">px</span>
						</label>
					</div>
				{/if}
			{/if}
			{#if controller.canSaveSelectionAsLibraryAsset}
				<!-- 🔍 SEARCH: "style popup library save presets" - quick-save actions for generic, door, and window asset categories -->
				<!-- CRITICAL: 1) category buttons must delegate category selection to the controller save path 2) do-not-break rule: generic save remains the default free-place asset action -->
				<div class="space-y-1">
					<button
						type="button"
						class="w-full h-7 px-2 rounded-[4px] border border-base-300 bg-base-100 hover:bg-base-200 text-[11px] font-medium text-left"
						onclick={saveCurrentSelectionAsLibraryAsset}
					>
						Save selection as ...
					</button>
					<div class="grid grid-cols-2 gap-1.5">
						<button
							type="button"
							class="h-6 px-2 rounded-[4px] border border-base-300 bg-base-100 hover:bg-base-200 text-[10px] font-medium"
							onclick={saveCurrentSelectionAsDoorAsset}
						>
							Save as door
						</button>
						<button
							type="button"
							class="h-6 px-2 rounded-[4px] border border-base-300 bg-base-100 hover:bg-base-200 text-[10px] font-medium"
							onclick={saveCurrentSelectionAsWindowAsset}
						>
							Save as window
						</button>
					</div>
				</div>
			{/if}
			{#each activeDrawingLibraries as library (library.id)}
				<div class="space-y-1">
					<div class="flex items-center justify-between gap-2">
						<div class="text-[10px] font-semibold uppercase tracking-[0.08em] opacity-70 truncate">{library.name}</div>
						<button type="button" class="btn btn-ghost btn-xs min-h-5 h-5 px-1.5" onclick={() => toggleDrawingLibraryActive(library.id, false)}>Hide</button>
					</div>
					{#if library.items.length === 0}
						<div class="h-10 rounded-[4px] border border-base-300 bg-base-100 flex items-center justify-center text-[10px] text-base-content/55">
							No assets yet
						</div>
					{:else}
						<div class="grid grid-cols-4 gap-1.5">
							{#each library.items as asset (asset.id)}
								<button
									type="button"
									class={`h-14 rounded-[4px] border p-1.5 flex flex-col items-center justify-center text-center gap-0.5 ${placingDrawingLibraryAsset?.id === asset.id ? 'border-primary/60 bg-primary/12 text-primary shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
									onclick={() => startDrawingLibraryPlacement(asset.id)}
									title={getLibraryAssetPreviewTitle(asset)}
								>
									<div class="text-[12px] font-semibold leading-none">{getLibraryAssetPreviewGlyph(asset)}</div>
									<div class="text-[9px] leading-tight truncate w-full">{getLibraryAssetPreviewTitle(asset)}</div>
									{#if getLibraryAssetSizeSummary(asset)}
										<div class="text-[8px] opacity-65 truncate w-full">{getLibraryAssetSizeSummary(asset)}</div>
									{/if}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
			{#if inactiveDrawingLibraries.length > 0}
				<div class="space-y-1">
					<div class="text-[10px] font-semibold uppercase tracking-[0.08em] opacity-60">{inactiveDrawingLibraries.length === 1 ? 'Inactive library' : 'Inactive libraries'}</div>
					<div class="flex flex-wrap gap-1">
						{#each inactiveDrawingLibraries as library (library.id)}
							<button
								type="button"
								class="h-6 px-2 rounded-[4px] border border-base-300 bg-base-100 hover:bg-base-200 text-[10px]"
								onclick={() => toggleDrawingLibraryActive(library.id, true)}
							>
								{library.name}
							</button>
						{/each}
					</div>
				</div>
			{/if}
			{:else}
				<div class="h-12 rounded-[4px] border border-base-300 bg-base-100 flex items-center justify-center text-[11px] text-base-content/70">
					No libraries yet
				</div>
			{/if}
		</div>
		{/if}

	<div class:hidden={!templateEditMode && activeHeaderTab === 'lib'}>
	<!-- 🔍 SEARCH: "favorites preset strip" | "line favorites parity"
	CRITICAL for next agent:
	1) Favorites preset mode must work for line tools too; do NOT exclude isLineTool here.
	2) Preset block should switch to favorites strip, while Look/Properties continue using the active tool family below.
	3) This fixes the mismatch where line favorites added from Style popup existed in Favorites menu but never appeared after clicking the Favorites icon. -->
	{#if !templateEditMode && favoritesPresetMode}
	<div class="px-3 pt-2 pb-3">
		{#if favoritePresetEntries.length === 0}
			<div class="h-12 rounded-[4px] border border-base-300 bg-base-100 flex items-center justify-center text-[11px] text-base-content/70">
				No favorites yet
			</div>
		{:else}
			<div class="grid grid-cols-3 gap-1.5">
				{#each favoritePresetEntries as preset (preset.key)}
					<button
						type="button"
						class={`h-9 px-2 rounded-[4px] border text-[11px] font-medium transition-colors truncate ${isFavoritePresetEntryActive(preset) ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
						onclick={() => applyFavoritePresetEntry(preset)}
						title={preset.label}
						aria-label={preset.label}
					>
						{preset.label}
					</button>
				{/each}
			</div>
		{/if}
	</div>
	{:else if isLineTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<!-- 🔍 SEARCH: "line popup subtype tiles" | "double line preset" - mirror the shape-style grouped preset chooser for line family variants. -->
		<!-- CRITICAL for next agent:
		1) Line tile activates controller.setLineSubtool('line').
		2) Arc + Bezier stay inside the same line-family preset block as straight/double line.
		3) Double Line tile activates controller.setLineSubtool('double-line') and stays in the same popup family.
		4) do-not-break rule: keep all tiles using the same active styling pattern as other preset groups. -->
		<div class="grid grid-cols-4 gap-1.5">
			<button
				type="button"
				class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden ${isSingleLineTool ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`}
				onclick={() => controller.setLineSubtool?.('line')}
				oncontextmenu={openToolFavoriteMenu}
				aria-label="Line preset"
				title="Line"
			>
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
					<line x1="12" y1="28" x2="88" y2="12" stroke="currentColor" stroke-width="4" stroke-linecap={currentLineEndShape() === 'round' ? 'round' : 'butt'} stroke-dasharray={currentLineStyle() === 'solid' ? undefined : dashArrayForStyle(currentLineStyle(), 2)} />
				</svg>
			</button>
			<button
				type="button"
				class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden ${isDoubleLineTool ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`}
				onclick={() => controller.setLineSubtool?.('double-line')}
				oncontextmenu={openToolFavoriteMenu}
				aria-label="Double line preset"
				title="Double Line"
			>
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
					<line x1="12" y1="24" x2="88" y2="8" stroke="currentColor" stroke-width="3" stroke-linecap={currentLineEndShape() === 'round' ? 'round' : 'butt'} stroke-dasharray={currentLineStyle() === 'solid' ? undefined : dashArrayForStyle(currentLineStyle(), 1.5)} />
					<line x1="12" y1="32" x2="88" y2="16" stroke="currentColor" stroke-width="3" stroke-linecap={currentLineEndShape() === 'round' ? 'round' : 'butt'} stroke-dasharray={currentLineStyle() === 'solid' ? undefined : dashArrayForStyle(currentLineStyle(), 1.5)} opacity="0.85" />
				</svg>
			</button>
			<button
				type="button"
				class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden ${isArcLineTool ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`}
				onclick={() => controller.setLineSubtool?.('arc')}
				oncontextmenu={openToolFavoriteMenu}
				aria-label="Arc preset"
				title="Arc"
			>
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
					<path d="M12 26 Q 54 4 88 20" stroke="currentColor" stroke-width="4" stroke-linecap={currentLineEndShape() === 'round' ? 'round' : 'butt'} fill="none" />
				</svg>
			</button>
			<button
				type="button"
				class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden ${isBezierLineTool ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`}
				onclick={() => controller.setLineSubtool?.('bezier')}
				oncontextmenu={openToolFavoriteMenu}
				aria-label="Bezier preset"
				title="Bezier"
			>
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
					<path d="M12 28 C 26 4 72 34 88 10" stroke="currentColor" stroke-width="4" stroke-linecap={currentLineEndShape() === 'round' ? 'round' : 'butt'} fill="none" />
				</svg>
			</button>
		</div>
	</div>
	{:else if isShapeTool}
	<div class="px-3 pt-2 pb-3">
		<div class="grid grid-cols-5 gap-1 overflow-visible">
			{#each shapePresetTiles as preset}
			{@const shapeTemplate = getDisplayedShapeTemplate(preset.id, preset.type)}
			{@const isEditingThisTile = templateEditMode && editingTemplatePresetId === preset.id}
			{@const tileFrame = previewFrame(shapeTemplate, 24, 24)}
			{@const tileShadow = previewShadowOffset(shapeTemplate.shadowCell, 1.3)}
			{@const tileStroke = isEditingThisTile ? previewStrokeWidth(shapeTemplate.strokeWidth) : clamp(previewStrokeWidth(shapeTemplate.strokeWidth), 1.4, 2.3)}
			{@const tileDash = isEditingThisTile ? compactDashArrayForStyle(shapeTemplate.lineStyle, tileStroke) : dashArrayForStyle(shapeTemplate.lineStyle, tileStroke)}
			{@const tileRadius = preset.type === 'rounded-rect' ? Math.max(3, Math.min(6, 2 + (shapeTemplate.cornerRadius / 100) * 6)) : 1.5}
			{@const isFavoritePreset = isShapePresetFavorited(preset.id)}
			<button
				oncontextmenu={(e) => openShapeTemplateMenu(e, preset.id)}
				class="relative aspect-square rounded-[4px] border flex items-center justify-center p-1 transition-all duration-150 origin-center {(templateEditMode && editingTemplatePresetId === preset.id) || activeShapePresetId === preset.id ? 'border-primary/50 bg-primary/12 text-primary shadow-inner' : 'border-transparent text-base-content/70 hover:bg-base-300/60 hover:border-base-300/80 hover:text-base-content'} {isEditingThisTile ? 'z-20 scale-150 shadow-lg' : ''}"
				onclick={() => handleShapeTileClick(preset.id)}
				title={preset.label}
				aria-label={preset.label}
			>
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class={`absolute -top-0.5 -right-0.5 w-3.5 h-3.5 flex items-center justify-center z-10 hover:scale-125 transition-transform cursor-pointer ${isFavoritePreset ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
					onclick={(e) => { e.stopPropagation(); toggleShapePresetFavorite(preset.id); }}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleShapePresetFavorite(preset.id); } }}
						role="button"
						tabindex="-1"
						title={isFavoritePreset ? 'Remove from Favorites' : 'Add to Favorites'}
						aria-label={isFavoritePreset ? 'Remove from Favorites' : 'Add to Favorites'}
					>
						<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill={isFavoritePreset ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
					</div>
				<div class="w-full h-full rounded-[3px] border border-base-300/70 bg-base-100/95 flex items-center justify-center overflow-hidden">
					<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						{#if isEditingThisTile}
							{#if shapeTemplate.shadowCell !== 4}
								{#if preset.type === 'ellipse'}
									<ellipse cx={tileFrame.x + tileFrame.w / 2 + tileShadow.dx} cy={tileFrame.y + tileFrame.h / 2 + tileShadow.dy} rx={tileFrame.w / 2} ry={tileFrame.h / 2} fill="rgb(15 23 42 / 0.12)" />
								{:else if preset.type === 'polygon'}
									<polygon points={previewPolygonPoints(shapeTemplate, 24, 24)} transform={`translate(${tileShadow.dx} ${tileShadow.dy})`} fill="rgb(15 23 42 / 0.12)" />
								{:else}
									<rect x={tileFrame.x + tileShadow.dx} y={tileFrame.y + tileShadow.dy} width={tileFrame.w} height={tileFrame.h} rx={preset.type === 'rounded-rect' ? Math.max(2, (shapeTemplate.cornerRadius / 100) * Math.min(tileFrame.w, tileFrame.h)) : 0.8} fill="rgb(15 23 42 / 0.12)" />
								{/if}
							{/if}
							{#if preset.type === 'rect' || preset.type === 'rounded-rect' || preset.type === 'wall'}
								<rect x={tileFrame.x} y={tileFrame.y} width={tileFrame.w} height={tileFrame.h} rx={preset.type === 'rounded-rect' ? Math.max(2, (shapeTemplate.cornerRadius / 100) * Math.min(tileFrame.w, tileFrame.h)) : 0.8} fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} stroke-linejoin="round" />
								{#if preset.type === 'wall'}
									<line x1={tileFrame.x} y1={tileFrame.y + tileFrame.h / 2} x2={tileFrame.x + tileFrame.w} y2={tileFrame.y + tileFrame.h / 2} stroke={shapeTemplate.strokeColor} stroke-width={Math.max(1, tileStroke - 0.3)} opacity={shapeTemplate.opacity} />
									<line x1={tileFrame.x + tileFrame.w * 0.33} y1={tileFrame.y} x2={tileFrame.x + tileFrame.w * 0.33} y2={tileFrame.y + tileFrame.h / 2} stroke={shapeTemplate.strokeColor} stroke-width={Math.max(1, tileStroke - 0.3)} opacity={shapeTemplate.opacity} />
									<line x1={tileFrame.x + tileFrame.w * 0.66} y1={tileFrame.y + tileFrame.h / 2} x2={tileFrame.x + tileFrame.w * 0.66} y2={tileFrame.y + tileFrame.h} stroke={shapeTemplate.strokeColor} stroke-width={Math.max(1, tileStroke - 0.3)} opacity={shapeTemplate.opacity} />
								{/if}
							{:else if preset.type === 'ellipse'}
								<ellipse cx={tileFrame.x + tileFrame.w / 2} cy={tileFrame.y + tileFrame.h / 2} rx={tileFrame.w / 2} ry={tileFrame.h / 2} fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} />
							{:else if preset.type === 'polygon'}
								<polygon points={previewPolygonPoints(shapeTemplate, 24, 24)} fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} stroke-linejoin="round" />
							{/if}
						{:else if preset.type === 'rect' || preset.type === 'rounded-rect'}
							<rect x="4" y="6" width="16" height="12" rx={tileRadius} fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} stroke-linejoin="round" />
						{:else if preset.type === 'ellipse'}
							<ellipse cx="12" cy="12" rx="8" ry="6" fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} />
						{:else if preset.type === 'polygon'}
							<polygon points="12,4 19,8.5 19,15.5 12,20 5,15.5 5,8.5" fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} stroke-linejoin="round" />
						{:else}
							<rect x="3.5" y="6" width="17" height="12" rx="0" fill={shapeTemplate.fillEnabled ? shapeTemplate.fillColor : 'transparent'} stroke={shapeTemplate.strokeColor} stroke-width={tileStroke} stroke-dasharray={tileDash} opacity={shapeTemplate.opacity} stroke-linejoin="round" />
							<line x1="3.5" y1="12" x2="20.5" y2="12" stroke={shapeTemplate.strokeColor} stroke-width="1.5" opacity={shapeTemplate.opacity} />
							<line x1="9" y1="6" x2="9" y2="12" stroke={shapeTemplate.strokeColor} stroke-width="1.5" opacity={shapeTemplate.opacity} />
							<line x1="15" y1="12" x2="15" y2="18" stroke={shapeTemplate.strokeColor} stroke-width="1.5" opacity={shapeTemplate.opacity} />
						{/if}
					</svg>
				</div>
			</button>
			{/each}
		</div>
	</div>
	{:else if isBrushTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-4 gap-1 overflow-visible">
			{#each ([
				{ id: 'brush', label: 'Brush', hardness: 1, flow: 1 },
				{ id: 'pencil', label: 'Pencil', hardness: 0.8, flow: 0.8 },
				{ id: 'marker', label: 'Marker', hardness: 1, flow: 0.9 },
				{ id: 'color-replacement', label: 'Color Replacement', hardness: 0.5, flow: 0.9 }
			] as const) as preset}
				<button
					type="button"
					class={`relative aspect-square rounded-[4px] border flex items-center justify-center p-1 transition-all duration-150 ${controller.activeBrushSubtool === preset.id ? 'border-primary/50 bg-primary/12 text-primary shadow-inner' : 'border-transparent text-base-content/70 hover:bg-base-300/60 hover:border-base-300/80 hover:text-base-content'}`}
					onclick={() => controller.setBrushSubtool(preset.id)}
					oncontextmenu={openToolFavoriteMenu}
					title={preset.label}
					aria-label={preset.label}
				>
					<div class="w-full h-full rounded-[3px] border border-base-300/70 bg-base-100/95 flex items-center justify-center overflow-hidden">
						<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<path d="M4 12 Q12 12 20 12" stroke="currentColor" stroke-width={Math.max(1.2, Math.min(4.8, 1 + preset.hardness * 3.4))} stroke-linecap="round" opacity={Math.max(0.35, preset.flow)} />
						</svg>
					</div>
				</button>
			{/each}
		</div>
	</div>
	{:else if isArrowTool}
	<div class="px-3 pt-2 pb-3 flex flex-col gap-2.5">
		<div class="flex justify-end -mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-3 gap-1.5">
			<button class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden transition-colors ${selectedPreset === 'red-arrow' ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`} onclick={() => applyStylePreset('red-arrow')} oncontextmenu={openToolFavoriteMenu} aria-label="Red arrow preset">
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
				<line x1="10" y1="20" x2="78" y2="20" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/>
				<path d="M74 10L92 20L74 30" stroke="#ef4444" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
				</svg>
			</button>

			<button class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden transition-colors ${selectedPreset === 'blue-double-arrow' ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`} onclick={() => applyStylePreset('blue-double-arrow')} oncontextmenu={openToolFavoriteMenu} aria-label="Blue double arrow preset">
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
				<path d="M16 20H84" stroke="#2563eb" stroke-width="4" stroke-linecap="round"/>
				<path d="M16 20L28 10M16 20L28 30" stroke="#2563eb" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
				<path d="M84 20L72 10M84 20L72 30" stroke="#2563eb" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
				</svg>
			</button>

			<button class={`relative w-full h-12 rounded-[4px] border flex items-center justify-center overflow-hidden transition-colors ${selectedPreset === 'green-dot-tail' ? 'border-primary/60 bg-primary/12 shadow-inner' : 'border-base-300 bg-base-100 hover:bg-base-100/80'}`} onclick={() => applyStylePreset('green-dot-tail')} oncontextmenu={openToolFavoriteMenu} aria-label="Green arrow with dot tail preset">
				<svg viewBox="0 0 100 40" class="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
				<circle cx="14" cy="20" r="6" fill="#16a34a"/>
				<line x1="22" y1="20" x2="78" y2="20" stroke="#16a34a" stroke-width="4" stroke-linecap="round"/>
				<path d="M74 10L92 20L74 30" stroke="#16a34a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
				</svg>
			</button>
		</div>
	</div>
	{:else if isMeasureTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<!-- 🔍 SEARCH: "measure popup presets" | "dimension popup tiles" - measure family preset tiles requested by the user. -->
		<!-- CRITICAL for next agent:
		1) Measure-family preset tiles are intentionally icon-only in the popup.
		2) Tooltip/title copy must come from shared measure-subtool metadata, not inline strings.
		3) do-not-break rule: keep aria-labels even though visible text is removed. -->
		<div class="grid grid-cols-5 gap-1.5">
			<button
				type="button"
				class={`h-12 rounded-[4px] border p-0 flex items-center justify-center transition-colors ${controller.activeMeasureSubtool === 'measure' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMeasurePreset('measure')}
				oncontextmenu={openToolFavoriteMenu}
				title={measurePresetTooltip('measure')}
				aria-label={measurePresetLabel('measure')}
			>
				<svg class="w-6 h-5" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><line x1="3" y1="13" x2="21" y2="3" stroke-dasharray="4 2"/><circle cx="3" cy="13" r="1.6" fill="currentColor" stroke="none"/><circle cx="21" cy="3" r="1.6" fill="currentColor" stroke="none"/></svg>
			</button>
			<button
				type="button"
				class={`h-12 rounded-[4px] border p-0 flex items-center justify-center transition-colors ${controller.activeMeasureSubtool === 'dimension' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMeasurePreset('dimension')}
				oncontextmenu={openToolFavoriteMenu}
				title={measurePresetTooltip('dimension')}
				aria-label={measurePresetLabel('dimension')}
			>
				<svg class="w-6 h-5" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 3v10"/><path d="M20 3v10"/><path d="M4 13h16" stroke-dasharray="4 2"/></svg>
			</button>
			<button
				type="button"
				class={`h-12 rounded-[4px] border p-0 flex items-center justify-center transition-colors ${controller.activeMeasureSubtool === 'auto-dimensions' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMeasurePreset('auto-dimensions')}
				oncontextmenu={openToolFavoriteMenu}
				title={measurePresetTooltip('auto-dimensions')}
				aria-label={measurePresetLabel('auto-dimensions')}
			>
				<svg class="w-6 h-5" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 3v10"/><path d="M20 3v10"/><path d="M4 13h16" stroke-dasharray="4 2"/><path d="M8 8h8" opacity="0.92"/></svg>
			</button>
			<button
				type="button"
				class={`h-12 rounded-[4px] border p-0 flex items-center justify-center transition-colors ${controller.activeMeasureSubtool === 'guide-lines' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMeasurePreset('guide-lines')}
				oncontextmenu={openToolFavoriteMenu}
				title={measurePresetTooltip('guide-lines')}
				aria-label={measurePresetLabel('guide-lines')}
			>
				<svg class="w-6 h-5" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 4h18" stroke-dasharray="3 2"/><path d="M12 1v14" stroke-dasharray="3 2" opacity="0.82"/></svg>
			</button>
			<button
				type="button"
				class={`h-12 rounded-[4px] border p-0 flex items-center justify-center transition-colors ${controller.activeMeasureSubtool === 'guide-point' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMeasurePreset('guide-point')}
				oncontextmenu={openToolFavoriteMenu}
				title={measurePresetTooltip('guide-point')}
				aria-label={measurePresetLabel('guide-point')}
			>
				<svg class="w-6 h-5" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 1v14M3 8h18" stroke-dasharray="2.5 1.6"/><circle cx="12" cy="8" r="1.9" fill="currentColor" stroke="none"/></svg>
			</button>
		</div>
	</div>
	{:else if isSelectTool}
	<div class="px-3 pt-2 pb-3">
		<div class="grid grid-cols-3 gap-1.5">
			{#each ([
				{ id: 'object', label: 'Object' },
				{ id: 'box', label: 'Box' },
				{ id: 'lasso', label: 'Lasso' },
				{ id: 'path', label: 'Path' },
				{ id: 'direct', label: 'Direct' },
				{ id: 'node', label: 'Node' }
			] as const) as preset}
				<button
					type="button"
					class={`h-8 rounded-[4px] border text-[11px] font-medium transition-colors ${isSelectPresetActive(preset.id) ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
					onclick={() => applySelectPreset(preset.id)}
					oncontextmenu={openToolFavoriteMenu}
					title={`Select ${preset.label} preset`}
					aria-label={`Select ${preset.label} preset`}
				>{preset.label}</button>
			{/each}
		</div>
	</div>
	{:else if isAreaSelectTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-5 gap-1.5">
			{#each ([
				{ id: 'rect', label: 'Rect' },
				{ id: 'ellipse', label: 'Ellipse' },
				{ id: 'lasso', label: 'Lasso' },
				{ id: 'polygon', label: 'Poly' },
				{ id: 'wand', label: 'Wand' }
			] as const) as preset}
				<button
					type="button"
					class={`h-8 rounded-[4px] border text-[11px] font-medium transition-colors ${(controller.areaSelectionMode ?? 'rect') === preset.id ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
					onclick={() => applyAreaSelectPreset(preset.id)}
					oncontextmenu={openToolFavoriteMenu}
				>{preset.label}</button>
			{/each}
		</div>
	</div>
	{:else if isMoveTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-2 gap-1.5">
			<button
				type="button"
				class={`h-8 rounded-[4px] border text-[11px] font-medium transition-colors ${activeMovePreset === 'objects' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMovePreset('objects')}
				oncontextmenu={openToolFavoriteMenu}
			>Objects</button>
			<button
				type="button"
				class={`h-8 rounded-[4px] border text-[11px] font-medium transition-colors ${activeMovePreset === 'selection-area' ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
				onclick={() => applyMovePreset('selection-area')}
				oncontextmenu={openToolFavoriteMenu}
			>Sel Area</button>
		</div>
	</div>
	{:else if isPenTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-4 gap-1.5">
			{#each ([
				{ id: 'pen', label: 'Pen' },
				{ id: 'bezier', label: 'Bezier' },
				{ id: 'arc', label: 'Arc' },
				{ id: 'pie', label: 'Pie' }
			] as const) as preset}
				<button
					type="button"
					class={`h-8 rounded-[4px] border text-[11px] font-medium transition-colors ${controller.penMode === preset.id ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
					onclick={() => applyPenPreset(preset.id)}
					oncontextmenu={openToolFavoriteMenu}
				>{preset.label}</button>
			{/each}
		</div>
	</div>
	{:else if isFillTool}
	<div class="px-3 pt-2 pb-3">
		<div class="flex justify-end mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-3 gap-1.5">
			{#each ([
				{ id: 'bucket', label: 'Bucket' },
				{ id: 'gradient', label: 'Grad' },
				{ id: 'smart', label: 'Smart' }
			] as const) as preset}
				<button
					type="button"
					class={`h-8 rounded-[4px] border text-[11px] font-medium transition-colors ${controller.fillMode === preset.id ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
					onclick={() => applyFillPreset(preset.id)}
					oncontextmenu={openToolFavoriteMenu}
				>{preset.label}</button>
			{/each}
		</div>
	</div>
	{:else if isEraserTool}
	<div class="px-3 pt-2 pb-3 flex flex-col gap-2">
		<div class="flex justify-end -mb-1">
			<button
				type="button"
				class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
				onclick={toggleActiveToolFavorite}
				title={activeToolFavoriteActionLabel()}
				aria-label={activeToolFavoriteActionLabel()}
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
			</button>
		</div>
		<div class="grid grid-cols-3 gap-1.5">
			{#each eraserPrimaryModes as mode}
				<button
					type="button"
					class={`h-9 rounded-[4px] border text-[11px] font-medium transition-colors ${controller.eraserMode === mode.id ? 'border-primary/60 bg-primary/12 text-primary' : 'border-base-300 bg-base-100 hover:bg-base-200 text-base-content/85'}`}
					onclick={() => setEraserMode(mode.id)}
					oncontextmenu={openToolFavoriteMenu}
					title={mode.tooltip}
					aria-label={`${mode.label} eraser style`}
				>
					{mode.label}
				</button>
			{/each}
		</div>
	</div>
	{/if}

	<div class="px-3 pb-5 border-t border-base-300/70 pt-2 rounded-[4px]">
		<!-- 🕐 CHANGED: 2026-06-08 00:10 — text tool preset row above Look header -->
		<!-- 🔍 SEARCH: "drawing text preset row" - Normal/Bold/Italic above Look -->
		{#if isTextTool && !templateEditMode}
		<div class="flex gap-1 mb-2">
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] border border-base-300 transition-colors ${
					!controller.textBold && !controller.textItalic ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'
				}`}
				onclick={() => { controller.setTextBold(false); controller.setTextItalic(false); }}
			>Normal</button>
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] font-bold border border-base-300 transition-colors ${
					controller.textBold && !controller.textItalic ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'
				}`}
				onclick={() => { controller.setTextBold(true); controller.setTextItalic(false); }}
			>Bold</button>
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] italic border border-base-300 transition-colors ${
					controller.textItalic && !controller.textBold ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'
				}`}
				onclick={() => { controller.setTextBold(false); controller.setTextItalic(true); }}
			>Italic</button>
		</div>
		{/if}
		{#if !isEraserTool || showEraserLookSection}
		<div id="draw-popup-propertise" class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200 flex items-center gap-1.5">
			<span>Look</span>
			{#if isSelectTool}
				<button
					type="button"
					class={`w-4 h-4 flex items-center justify-center transition-colors ${isActiveToolFavorited() ? 'text-warning' : 'text-base-content/45 hover:text-warning'}`}
					onclick={toggleActiveToolFavorite}
					title={activeToolFavoriteActionLabel()}
					aria-label={activeToolFavoriteActionLabel()}
				>
					<svg class="w-3 h-3" viewBox="0 0 24 24" fill={isActiveToolFavorited() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>
				</button>
			{/if}
		</div>
		{/if}
			{#if isMeasureTool}
			<div class="grid grid-cols-2 gap-2 mb-2">
				<div class="text-center relative" bind:this={strokeControlEl}>
					<div class="text-[11px] opacity-75 mb-1">{isGuideMeasureTool ? 'Guide color' : 'Measure color'}</div>
					<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Measure color">
						<div class={`w-5 h-5 rounded-sm ${currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? 'border border-neutral/40 fill-swatch-transparent' : 'border-[5px]'}`} style={currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? '' : `border-color:${currentStrokeColor()};`}></div>
					</button>
				</div>
				<div class="text-center">
					<div class="text-[11px] opacity-75 mb-1">Opacity</div>
					<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
						<input
							type="range"
							class="flex-1 min-w-0 popup-slider"
							style={`--pct:${Math.round(currentOpacity() * 100)}%`}
							min="0"
							max="100"
							value={Math.round(currentOpacity() * 100)}
							oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
						/>
						<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
					</div>
				</div>
			</div>

			<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Tool Properties</div>
			<div class="flex items-center gap-1">
				<span class="text-[11px] opacity-80 w-10 shrink-0">Readout</span>
				<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.measureReadoutPosition} onchange={(e) => controller.setMeasureReadoutPosition((e.target as HTMLSelectElement).value as 'near-cursor' | 'status-bar' | 'both')}>
					<option value="near-cursor">Near cursor</option>
					<option value="status-bar">In status bar</option>
					<option value="both">Both places</option>
				</select>
			</div>
			{#if isDimensionMeasureTool}
				<!-- 🔍 SEARCH: "dimension measure from property" | "inner outer face dimension" - face-reference selector for Dimension and Auto Dimensions. -->
				<!-- CRITICAL for next agent:
				1) Generic stroke-only shapes default to centerline / center path.
				2) Room dimensions default to inner face; overall exterior dimensions default to outer face.
				3) Wall layout dimensions must stay on one consistent wall face.
				4) do-not-break rule: keep persisting the chosen mode even before geometry-specific face projection is implemented. -->
				<div class="flex items-center gap-1 mt-1.5">
					<span class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-16 shrink-0 cursor-help" data-tip="Choose which part of the object the dimension is measured from.">Measure from</span>
					<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={currentDimensionMeasureFrom()} onchange={(e) => setCurrentDimensionMeasureFrom((e.target as HTMLSelectElement).value as DimensionMeasureFrom)}>
						<option value="centerline">Centerline</option>
						<option value="inner-face">Inner face</option>
						<option value="outer-face">Outer face</option>
					</select>
				</div>
			{/if}
			<div class="flex items-center justify-between gap-2 mt-1.5 text-[11px]">
				<span class="opacity-80">Measure continuously</span>
				<input type="checkbox" class="toggle toggle-xs toggle-info" checked={controller.measureContinuous} onchange={(e) => controller.setMeasureContinuous((e.target as HTMLInputElement).checked)} />
			</div>
			<div class="flex items-center justify-between gap-2 mt-1.5 text-[11px]">
				<span class="opacity-80">Show delta X / Y</span>
				<input type="checkbox" class="toggle toggle-xs toggle-info" checked={controller.measureShowDeltas} onchange={(e) => controller.setMeasureShowDeltas((e.target as HTMLInputElement).checked)} />
			</div>
			<div class="flex items-center justify-between gap-2 mt-1.5 text-[11px]">
				<span class="opacity-80">Scale by reference</span>
				<input type="checkbox" class="toggle toggle-xs toggle-info" checked={controller.measureScaleByReference} onchange={(e) => controller.setMeasureScaleByReference((e.target as HTMLInputElement).checked)} />
			</div>

			<div class="text-sm font-semibold text-base-content/85 mb-1.5 mt-2.5 -mx-3 px-3 py-1 bg-base-200">Display / Style Properties</div>
			<div class="flex items-center gap-1">
				<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
				<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.max(0, Math.min(100, ((Math.max(1, Math.min(currentStrokeWidth(), 99)) - 1) / 98) * 100))}%`} min="1" max="99" value={Math.max(1, Math.min(currentStrokeWidth(), 99))} oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value), true)} />
				<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="1" max="99" value={currentStrokeWidth()} oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value), true)} />
			</div>
			<div class="flex items-center gap-1 mt-1.5">
				<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
				<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={currentLineStyle()} onchange={(e) => setCurrentLineStyle((e.target as HTMLSelectElement).value as LineStyle)}>
					{#each GUIDE_LINE_STYLES as style}
						<option value={style.id}>{style.label}</option>
					{/each}
				</select>
			</div>
		{:else if isSelectTool}
		<div class="grid grid-cols-2 gap-2 mb-2">
			<div class="text-center relative" bind:this={strokeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">Color</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Selection color">
					<div class="w-5 h-5 rounded-sm border-[5px]" style={`border-color:${currentObjectSelectLineColor()};`}></div>
				</button>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Mode</div>
				<select
					class="w-full h-10 text-[11px] border-none rounded-[4px] bg-base-100 px-2 outline-none"
					value={currentSelectPresetValue()}
					onchange={(e) => applySelectPreset((e.target as HTMLSelectElement).value as SelectPresetId)}
				>
					<option value="object">Object</option>
					<option value="box">Box</option>
					<option value="lasso">Lasso</option>
					<option value="path">Path</option>
					<option value="direct">Direct</option>
					<option value="node">Node</option>
				</select>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>
		<!-- 🔍 SEARCH: "object select width opacity order" | "selection state" - keep Width first, Opacity second with matching slider+manual input layout -->
		<!-- CRITICAL for next agent:
		1) Width row stays first for Object Select properties.
		2) Opacity row must use slider + numeric input (same structure style as Width row).
		3) do-not-break rule: opacity value remains 0..100 UI mapped to 0..1 controller value. -->
		<div class="flex items-center gap-1">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((Math.max(controller.lineArrowSliderMinWidth, Math.min(currentObjectSelectLineWidth(), controller.lineArrowSliderMaxWidth)) - controller.lineArrowSliderMinWidth) / Math.max(1, controller.lineArrowSliderMaxWidth - controller.lineArrowSliderMinWidth)) * 100))}%`}
				min={controller.lineArrowSliderMinWidth}
				max={controller.lineArrowSliderMaxWidth}
				value={Math.max(controller.lineArrowSliderMinWidth, Math.min(currentObjectSelectLineWidth(), controller.lineArrowSliderMaxWidth))}
				oninput={(e) => setCurrentObjectSelectLineWidth(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min={controller.lineArrowManualMinWidth}
				max={controller.lineArrowManualMaxWidth}
				value={currentObjectSelectLineWidth()}
				oninput={(e) => setCurrentObjectSelectLineWidth(Number((e.target as HTMLInputElement).value))}
			/>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(currentObjectSelectLineOpacity() * 100)}%`}
				min="0"
				max="100"
				value={Math.round(currentObjectSelectLineOpacity() * 100)}
				oninput={(e) => setCurrentObjectSelectLineOpacity(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="100"
				value={Math.round(currentObjectSelectLineOpacity() * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 100) setCurrentObjectSelectLineOpacity(v / 100);
				}}
			/>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={objectSelectHaloStyle}
				onchange={(e) => setObjectSelectHaloStyle((e.target as HTMLSelectElement).value as ObjectSelectHaloStyle)}
			>
				<option value="solid">Solid</option>
				<option value="dashed">Dashed</option>
				<option value="doted">Doted</option>
				<option value="moving-outline">Moving Outline</option>
				<option value="animated-dashed">Animated Dashed</option>
				<option value="glow-pulse">Glow Pulse</option>
			</select>
		</div>
		<!-- 🔍 SEARCH: "object select snapping property hidden" | "selection state" - Object Select Snapping row intentionally hidden in UI -->
		<!-- CRITICAL for next agent:
		1) Endpoint snapping behavior still exists in controller prefs; only UI row is hidden.
		2) Object Select Click tolerance is intentionally hidden and fixed to default 6px in controller.
		3) do-not-break rule: keep Edge tolerance property visible below. -->
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0" title="Tolerance. How close you need to click to select an edge. Higher values make it easier.">Edge</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, (Math.max(0, Math.min(objectSelectEdgePriorityTolerancePx, objectSelectToleranceSliderMaxPx())) / Math.max(1, objectSelectToleranceSliderMaxPx())) * 100))}%`}
				min="0"
				max={objectSelectToleranceSliderMaxPx()}
				value={Math.max(0, Math.min(objectSelectEdgePriorityTolerancePx, objectSelectToleranceSliderMaxPx()))}
				oninput={(e) => setObjectSelectEdgePriorityToleranceFromInput(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max={objectSelectToleranceManualMaxPx()}
				value={objectSelectEdgePriorityTolerancePx}
				oninput={(e) => setObjectSelectEdgePriorityToleranceFromInput(Number((e.target as HTMLInputElement).value))}
			/>
		</div>
		{:else if isAreaSelectTool}
		<div class="grid grid-cols-2 gap-2 mb-2">
			<div class="text-center relative" bind:this={strokeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">Color</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Area select color">
					<div class={`w-5 h-5 rounded-sm ${currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? 'border border-neutral/40 fill-swatch-transparent' : 'border-[5px]'}`} style={currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? '' : `border-color:${currentStrokeColor()};`}></div>
				</button>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Opacity</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
					<input
						type="range"
						class="flex-1 min-w-0 popup-slider"
						style={`--pct:${Math.round(currentOpacity() * 100)}%`}
						min="0"
						max="100"
						value={Math.round(currentOpacity() * 100)}
						oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
					/>
					<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
				</div>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={controller.areaSelectionMode ?? 'rect'}
				onchange={(e) => applyAreaSelectPreset((e.target as HTMLSelectElement).value as 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand')}
			>
				<option value="rect">Rectangle</option>
				<option value="ellipse">Ellipse</option>
				<option value="lasso">Lasso</option>
				<option value="polygon">Polygon</option>
				<option value="wand">Magic Wand</option>
			</select>
		</div>
		{#if (controller.areaSelectionMode ?? 'rect') === 'wand'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Tol.</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round((controller.fillTolerance / 255) * 100)}%`}
				min="0"
				max="255"
				value={controller.fillTolerance}
				oninput={(e) => controller.setFillTolerance(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="255"
				value={controller.fillTolerance}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 255) controller.setFillTolerance(v);
				}}
			/>
		</div>
		<div class="flex items-center gap-2 mt-1.5">
			<label class="flex items-center gap-1 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillContiguous} onchange={(e) => controller.setWandMode((e.target as HTMLInputElement).checked ? 'connected' : 'similar')} /> Connected</label>
			<label class="flex items-center gap-1 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillAllLayers} onchange={(e) => controller.setFillAllLayers((e.target as HTMLInputElement).checked)} /> All layers</label>
		</div>
		{/if}
		{:else if isMoveTool}
		<div class="grid grid-cols-2 gap-2 mb-2">
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Active</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center text-[11px]">Move</div>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Opacity</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
					<input
						type="range"
						class="flex-1 min-w-0 popup-slider"
						style={`--pct:${Math.round(currentOpacity() * 100)}%`}
						min="0"
						max="100"
						value={Math.round(currentOpacity() * 100)}
						oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
					/>
					<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
				</div>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={activeMovePreset} onchange={(e) => applyMovePreset((e.target as HTMLSelectElement).value as MovePresetId)}>
				<option value="objects">Move Objects</option>
				<option value="selection-area">Move Selection Area</option>
			</select>
		</div>
		{:else if isPenTool}
		<div class="grid grid-cols-2 gap-2 mb-2">
			<div class="text-center relative" bind:this={strokeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">Color</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Pen color">
					<div class={`w-5 h-5 rounded-sm ${currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? 'border border-neutral/40 fill-swatch-transparent' : 'border-[5px]'}`} style={currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? '' : `border-color:${currentStrokeColor()};`}></div>
				</button>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Opacity</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
					<input
						type="range"
						class="flex-1 min-w-0 popup-slider"
						style={`--pct:${Math.round(currentOpacity() * 100)}%`}
						min="0"
						max="100"
						value={Math.round(currentOpacity() * 100)}
						oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
					/>
					<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
				</div>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.max(0, Math.min(100, ((Math.min(currentStrokeWidth(), controller.maxStrokeWidth) - 1) / Math.max(1, controller.maxStrokeWidth - 1)) * 100))}%`} min="1" max={controller.maxStrokeWidth} value={Math.min(currentStrokeWidth(), controller.maxStrokeWidth)} oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value))} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="1" max="99" value={currentStrokeWidth()} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) setCurrentStrokeWidth(v, true); }} />
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.penMode} onchange={(e) => applyPenPreset((e.target as HTMLSelectElement).value as 'pen' | 'bezier' | 'arc' | 'pie')}>
				<option value="pen">Pen</option>
				<option value="bezier">Bezier</option>
				<option value="arc">Arc</option>
				<option value="pie">Pie</option>
			</select>
		</div>
		{:else if isFillTool}
		<div class="grid grid-cols-2 gap-2 mb-2">
			<div class="text-center relative" bind:this={fillControlEl}>
				<div class="text-[11px] opacity-75 mb-1">Fill</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openFillPalette} aria-label="Fill color">
					<div class={`w-5 h-5 rounded-sm border border-neutral/40 ${currentFillColor().length >= 9 && currentFillColor().endsWith('00') ? 'fill-swatch-transparent' : ''}`} style={currentFillColor().length >= 9 && currentFillColor().endsWith('00') ? '' : `background:${currentFillColor() || '#E5E5E5'};`}></div>
				</button>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Opacity</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
					<input
						type="range"
						class="flex-1 min-w-0 popup-slider"
						style={`--pct:${Math.round(currentOpacity() * 100)}%`}
						min="0"
						max="100"
						value={Math.round(currentOpacity() * 100)}
						oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
					/>
					<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
				</div>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.fillMode} onchange={(e) => applyFillPreset((e.target as HTMLSelectElement).value as 'bucket' | 'gradient' | 'smart')}>
				<option value="bucket">Bucket</option>
				<option value="gradient">Gradient</option>
				<option value="smart">Smart</option>
			</select>
		</div>
		{#if controller.fillMode !== 'gradient'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Tol.</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.round((controller.fillTolerance / 255) * 100)}%`} min="0" max="255" value={controller.fillTolerance} oninput={(e) => controller.setFillTolerance(Number((e.target as HTMLInputElement).value))} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="0" max="255" value={controller.fillTolerance} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v) && v >= 0 && v <= 255) controller.setFillTolerance(v); }} />
		</div>
		{/if}
		<div class="flex items-center gap-2 mt-1.5">
			<label class="flex items-center gap-1 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillContiguous} onchange={(e) => controller.setFillContiguous((e.target as HTMLInputElement).checked)} /> Contig.</label>
			<label class="flex items-center gap-1 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={controller.fillAllLayers} onchange={(e) => controller.setFillAllLayers((e.target as HTMLInputElement).checked)} /> All layers</label>
		</div>
		{:else if isBrushTool}
		<div class="grid grid-cols-2 gap-2 mb-2">
			<div class="text-center relative" bind:this={strokeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">Color</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Choose brush color">
					<div class={`w-5 h-5 rounded-sm ${currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? 'border border-neutral/40 fill-swatch-transparent' : 'border-[5px]'}`} style={currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? '' : `border-color:${currentStrokeColor()};`}></div>
				</button>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Opacity</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
					<input
						type="range"
						class="flex-1 min-w-0 popup-slider"
						style={`--pct:${Math.round(currentOpacity() * 100)}%`}
						min="0"
						max="100"
						value={Math.round(currentOpacity() * 100)}
						oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
					/>
					<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
				</div>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>

		{@const widthSliderMin = isShapeTool ? shapeStrokeSliderMinWidth : 1}
		{@const widthSliderMax = isShapeTool ? shapeStrokeSliderMaxWidth : controller.maxStrokeWidth}
		{@const widthManualMin = isShapeTool ? shapeStrokeManualMinWidth : 1}
		{@const widthManualMax = isShapeTool ? shapeStrokeManualMaxWidth : 99}
		<div class="flex items-center gap-1">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((Math.max(widthSliderMin, Math.min(currentStrokeWidth(), widthSliderMax)) - widthSliderMin) / Math.max(1, widthSliderMax - widthSliderMin)) * 100))}%`}
				min={widthSliderMin}
				max={widthSliderMax}
				value={Math.max(widthSliderMin, Math.min(currentStrokeWidth(), widthSliderMax))}
				oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min={widthManualMin}
				max={widthManualMax}
				value={currentStrokeWidth()}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (!Number.isFinite(v)) {
						setCurrentStrokeWidth(widthManualMax, true);
						return;
					}
					setCurrentStrokeWidth(v, true);
				}}
			/>
		</div>

		<FlatDepthStyleControl {controller} {templateEditMode} />

		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(currentOpacity() * 100)}%`}
				min="0"
				max="100"
				value={Math.round(currentOpacity() * 100)}
				oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="100"
				value={Math.round(currentOpacity() * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 100) setCurrentOpacity(v / 100);
				}}
			/>
		</div>

		{#if controller.activeBrushSubtool !== 'pencil'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Hardn.</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(controller.brushHardness * 100)}%`}
				min="5"
				max="100"
				value={Math.round(controller.brushHardness * 100)}
				oninput={(e) => controller.setBrushHardness(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="5"
				max="100"
				value={Math.round(controller.brushHardness * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 5 && v <= 100) controller.setBrushHardness(v / 100);
				}}
			/>
		</div>
		{/if}

		{#if controller.activeBrushSubtool === 'brush'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Spacing</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(((controller.brushSpacing - 0.25) / 3.75) * 100)}%`}
				min="0.25"
				max="4"
				step="0.05"
				value={controller.brushSpacing}
				oninput={(e) => controller.setBrushSpacing(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0.25"
				max="4"
				step="0.1"
				value={controller.brushSpacing.toFixed(1)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0.25 && v <= 4) controller.setBrushSpacing(v);
				}}
			/>
		</div>
		{/if}

		{#if controller.activeBrushSubtool === 'brush' || controller.activeBrushSubtool === 'marker'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Flow</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(controller.brushFlow * 100)}%`}
				min="5"
				max="100"
				value={Math.round(controller.brushFlow * 100)}
				oninput={(e) => controller.setBrushFlow(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="5"
				max="100"
				value={Math.round(controller.brushFlow * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 5 && v <= 100) controller.setBrushFlow(v / 100);
				}}
			/>
		</div>
		{/if}

		{#if controller.activeBrushSubtool === 'brush'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Smooth</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(controller.brushSmoothing * 100)}%`}
				min="0"
				max="100"
				value={Math.round(controller.brushSmoothing * 100)}
				oninput={(e) => controller.setBrushSmoothing(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="100"
				value={Math.round(controller.brushSmoothing * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 100) controller.setBrushSmoothing(v / 100);
				}}
			/>
		</div>
		{/if}

		{#if controller.activeBrushSubtool === 'pencil'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Hard Ed</span>
			<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked disabled /> Always on</label>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">AA</span>
			<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={brushAntiAlias} onchange={(e) => (brushAntiAlias = (e.target as HTMLInputElement).checked)} /> Anti-alias</label>
		</div>
		{/if}

		{#if controller.activeBrushSubtool === 'marker'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Soft</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.round(markerSoftness * 100)}%`} min="0" max="100" value={Math.round(markerSoftness * 100)} oninput={(e) => (markerSoftness = Number((e.target as HTMLInputElement).value) / 100)} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="0" max="100" value={Math.round(markerSoftness * 100)} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v) && v >= 0 && v <= 100) markerSoftness = v / 100; }} />
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={markerBuildMode} onchange={(e) => (markerBuildMode = (e.target as HTMLSelectElement).value as 'build-up' | 'multiply')}>
				<option value="build-up">Build-up</option>
				<option value="multiply">Multiply</option>
			</select>
		</div>
		{/if}

		{#if controller.activeBrushSubtool === 'color-replacement'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Tol.</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.round((controller.colorReplaceTolerance / 255) * 100)}%`} min="0" max="255" value={controller.colorReplaceTolerance} oninput={(e) => controller.setColorReplaceTolerance(Number((e.target as HTMLInputElement).value))} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="0" max="255" value={controller.colorReplaceTolerance} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v) && v >= 0 && v <= 255) controller.setColorReplaceTolerance(v); }} />
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Sample</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.colorReplaceSampling} onchange={(e) => controller.setColorReplaceSampling((e.target as HTMLSelectElement).value as 'continuous' | 'once' | 'background-swatch')}>
				<option value="continuous">Continuous</option>
				<option value="once">Once</option>
				<option value="background-swatch">Background</option>
			</select>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Limits</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.colorReplaceLimits} onchange={(e) => controller.setColorReplaceLimits((e.target as HTMLSelectElement).value as 'contiguous' | 'discontiguous')}>
				<option value="contiguous">Contiguous</option>
				<option value="discontiguous">Discontiguous</option>
			</select>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">AA</span>
			<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={brushAntiAlias} onchange={(e) => (brushAntiAlias = (e.target as HTMLInputElement).checked)} /> Anti-alias</label>
		</div>
		{/if}
		{:else if isRetouchTool}
		<div class="grid grid-cols-1 gap-2 mb-2">
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Styles</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center text-[10px] px-1 truncate">
					{controller.activeRetouchSubtool.includes('blur') || controller.activeRetouchSubtool === 'sharpen' || controller.activeRetouchSubtool === 'smudge' ? 'Blur / Sharpen / Smudge' : controller.activeRetouchSubtool === 'clone-tool' ? 'Clone' : controller.activeRetouchSubtool === 'dodge' || controller.activeRetouchSubtool === 'burn' || controller.activeRetouchSubtool === 'sponge' ? 'Dodge / Burn / Sponge' : 'Repair'}
				</div>
			</div>
		</div>
		<div class="grid grid-cols-1 gap-2 mb-2">
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Opacity</div>
				<div class="w-full h-10 rounded border border-base-300 bg-base-100 px-1 flex items-center gap-1">
					<input
						type="range"
						class="flex-1 min-w-0 popup-slider"
						style={`--pct:${Math.round(currentOpacity() * 100)}%`}
						min="0"
						max="100"
						value={Math.round(currentOpacity() * 100)}
						oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
					/>
					<span class="text-[10px] w-7 text-right">{Math.round(currentOpacity() * 100)}</span>
				</div>
			</div>
		</div>

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>
		<div class="flex items-center gap-1">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.max(0, Math.min(100, ((Math.min(currentStrokeWidth(), controller.maxStrokeWidth) - 1) / Math.max(1, controller.maxStrokeWidth - 1)) * 100))}%`} min="1" max={controller.maxStrokeWidth} value={Math.min(currentStrokeWidth(), controller.maxStrokeWidth)} oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value))} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="1" max="99" value={currentStrokeWidth()} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) setCurrentStrokeWidth(v, true); }} />
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Hardn.</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.round(controller.brushHardness * 100)}%`} min="5" max="100" value={Math.round(controller.brushHardness * 100)} oninput={(e) => controller.setBrushHardness(Number((e.target as HTMLInputElement).value) / 100)} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="5" max="100" value={Math.round(controller.brushHardness * 100)} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v) && v >= 5 && v <= 100) controller.setBrushHardness(v / 100); }} />
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Strength</span>
			<input type="range" class="flex-1 min-w-0 popup-slider" style={`--pct:${Math.round(controller.retouchStrength * 100)}%`} min="0" max="100" value={Math.round(controller.retouchStrength * 100)} oninput={(e) => controller.setRetouchStrength(Number((e.target as HTMLInputElement).value) / 100)} />
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" min="0" max="100" value={Math.round(controller.retouchStrength * 100)} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v) && v >= 0 && v <= 100) controller.setRetouchStrength(v / 100); }} />
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.retouchMode} onchange={(e) => controller.setRetouchMode((e.target as HTMLSelectElement).value as 'content-aware' | 'source' | 'destination' | 'replace' | 'move' | 'extend' | 'saturate' | 'desaturate' | 'shadows' | 'midtones' | 'highlights')}>
				<option value="content-aware">Content-Aware</option>
				<option value="source">Source</option>
				<option value="destination">Destination</option>
				<option value="replace">Replace</option>
				<option value="move">Move</option>
				<option value="extend">Extend</option>
				<option value="saturate">Saturate</option>
				<option value="desaturate">Desaturate</option>
				<option value="shadows">Shadows</option>
				<option value="midtones">Midtones</option>
				<option value="highlights">Highlights</option>
			</select>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">All Lyr</span>
			<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" class="checkbox checkbox-xs" checked={controller.retouchSampleAllLayers} onchange={(e) => controller.setRetouchSampleAllLayers((e.target as HTMLInputElement).checked)} /> Sample all</label>
		</div>
		{:else if isEraserTool}
		{#if showEraserLookSection}
		<div class="grid grid-cols-1 gap-2 mb-2">
			<div class="flex items-center gap-1">
				<span
					class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help"
					data-tip={ERASER_TOOLTIP_TARGET}
				>Target</span>
				<select
					class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
					value={eraserTargetSelectValue}
					onchange={(e) => setEraserTarget((e.target as HTMLSelectElement).value as EraserTargetId)}
				>
					{#each eraserTargetOptions as option}
						<option value={option.id} title={option.id === 'pixels' ? ERASER_TOOLTIP_BG : undefined}>{option.label}</option>
					{/each}
				</select>
			</div>
		</div>
		{/if}

		<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>

		<div class="flex items-center gap-1">
			{#if showEraserHitSizeControl}
			<span
				class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-12 shrink-0 cursor-help text-left"
				data-tip={ERASER_TOOLTIP_HIT_SIZE}
			>Hit size</span>
			{:else}
			<span class="text-[11px] opacity-80 w-12 shrink-0">Size</span>
			{/if}
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((Math.max(eraserSliderMinWidth, Math.min(currentStrokeWidth(), eraserSliderMaxWidth)) - eraserSliderMinWidth) / Math.max(1, eraserSliderMaxWidth - eraserSliderMinWidth)) * 100))}%`}
				min={eraserSliderMinWidth}
				max={eraserSliderMaxWidth}
				value={Math.max(eraserSliderMinWidth, Math.min(currentStrokeWidth(), eraserSliderMaxWidth))}
				oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min={eraserManualMinWidth}
				max={eraserManualMaxWidth}
				value={currentStrokeWidth()}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (!Number.isFinite(v)) return;
					setCurrentStrokeWidth(v, true);
				}}
			/>
		</div>

		{#if isSegmentEraser}
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_KEEP_FILL}>Keep Fill</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserSegmentKeepFillAfterCut}
					onchange={(e) => controller.setEraserSegmentKeepFillAfterCut((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_AUTO_CLOSE}>Auto Cls</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserSegmentAutoCloseShape}
					onchange={(e) => controller.setEraserSegmentAutoCloseShape((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_PREVIEW}>Preview</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserSegmentPreviewHighlight}
					onchange={(e) => controller.setEraserSegmentPreviewHighlight((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help" data-tip={ERASER_TOOLTIP_AFFECTED}>Affected</span>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={eraserSegmentAffectedSelectValue}
				onchange={(e) => setEraserSegmentAffectedTarget((e.target as HTMLSelectElement).value as EraserSegmentAffectedTarget)}
			>
				{#each eraserSegmentAffectedOptions as option}
					<option value={option.id}>{option.label}</option>
				{/each}
			</select>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_SNAP_NODE}>Snap Nd</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserSegmentSnapToNode}
					onchange={(e) => controller.setEraserSegmentSnapToNode((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>

		{:else if isPointEraser}
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_RECONNECT}>Reconnect</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserPointAutoReconnect}
					onchange={(e) => controller.setEraserPointAutoReconnect((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_KEEP_CLOSED}>Keep Cls</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserPointKeepShapeClosed}
					onchange={(e) => controller.setEraserPointKeepShapeClosed((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_PREVIEW}>Preview</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserPointPreviewHighlight}
					onchange={(e) => controller.setEraserPointPreviewHighlight((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help" data-tip={ERASER_TOOLTIP_MORE}>More</span>
			<button
				type="button"
				class="h-6 px-2 text-[11px] border-none rounded-[4px] bg-base-100 hover:bg-base-200"
				onclick={() => (eraserMoreOpen = !eraserMoreOpen)}
			>
				{eraserMoreOpen ? 'Hide' : 'Show'}
			</button>
		</div>
		{#if eraserMoreOpen}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help" data-tip={ERASER_TOOLTIP_POINT_TYPE}>Type</span>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={controller.eraserPointTypeFilter}
				onchange={(e) => controller.setEraserPointTypeFilter((e.target as HTMLSelectElement).value as 'corner' | 'smooth' | 'any')}
			>
				<option value="corner">Corner</option>
				<option value="smooth">Smooth</option>
				<option value="any">Any</option>
			</select>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 cursor-help" data-tip={ERASER_TOOLTIP_SNAP_NODE}>Snap Nd</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserPointSnapToNode}
					onchange={(e) => controller.setEraserPointSnapToNode((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		{/if}

		{:else if !isObjectEraser}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help" data-tip={ERASER_TOOLTIP_HARDNESS}>Hardn.</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(controller.eraserHardness * 100)}%`}
				min="0"
				max="100"
				value={Math.round(controller.eraserHardness * 100)}
				oninput={(e) => controller.setEraserHardness?.(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="100"
				value={Math.round(controller.eraserHardness * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 100) controller.setEraserHardness?.(v / 100);
				}}
			/>
		</div>

		<div class="flex items-center gap-1 mt-1.5">
			<span class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-10 shrink-0 cursor-help" data-tip={ERASER_TOOLTIP_OPACITY}>Opacity</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(currentOpacity() * 100)}%`}
				min="0"
				max="100"
				value={Math.round(currentOpacity() * 100)}
				oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="100"
				value={Math.round(currentOpacity() * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 100) setCurrentOpacity(v / 100);
				}}
			/>
		</div>
		{/if}

		{#if controller.eraserMode === 'magic'}
		<div class="flex items-center gap-1 mt-1.5">
			<div
				class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-12 shrink-0 cursor-help text-left whitespace-nowrap leading-none"
				data-tip={ERASER_MAGIC_TOOLTIP_MODE}
			>Mode</div>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={controller.eraserMagicContiguous ? 'connected' : 'similar'}
				onchange={(e) => controller.setEraserMagicMode?.((e.target as HTMLSelectElement).value as 'connected' | 'similar')}
			>
				<option value="connected">Connected</option>
				<option value="similar">Similar</option>
			</select>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<div
				class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-12 shrink-0 cursor-help text-left whitespace-nowrap leading-none"
				data-tip={ERASER_MAGIC_TOOLTIP_TOL}
			>Tol.</div>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round((controller.eraserTolerance / 255) * 100)}%`}
				min="0"
				max="255"
				value={controller.eraserTolerance}
				oninput={(e) => controller.setEraserTolerance?.(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="255"
				value={controller.eraserTolerance}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 255) controller.setEraserTolerance?.(v);
				}}
			/>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div
				class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-12 shrink-0 cursor-help text-left whitespace-nowrap leading-none"
				data-tip={ERASER_MAGIC_TOOLTIP_AA}
			>AA</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserMagicAntiAlias}
					onchange={(e) => controller.setEraserMagicAntiAlias?.((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		<div class="flex items-center justify-between gap-2 mt-1.5">
			<div
				class="tooltip tooltip-right tooltip-compact-draw text-[11px] opacity-80 w-12 shrink-0 cursor-help text-left whitespace-nowrap leading-none"
				data-tip={ERASER_MAGIC_TOOLTIP_SAMPLE}
			>Sample</div>
			<div class="flex items-center gap-2 text-[11px]">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={controller.eraserMagicSampleAllLayers}
					onchange={(e) => controller.setEraserMagicSampleAllLayers?.((e.target as HTMLInputElement).checked)}
				/>
			</div>
		</div>
		{/if}
		{:else}

		{#if isLineTool}
		<div class="grid grid-cols-4 gap-2 mb-2">
			<div class="text-center relative" bind:this={strokeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">Color</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Choose line color">
					<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<line x1="4" y1="18" x2="20" y2="6" stroke={currentStrokeColor()} stroke-width="3" stroke-linecap={currentLineEndShape() === 'round' ? 'round' : 'butt'} />
					</svg>
				</button>
			</div>
			{#if hasLineFace}
				<div class="text-center relative" bind:this={fillControlEl}>
					<label class="hidden" title="Enable fill for closed shapes">
						<input
							type="checkbox"
							class="checkbox checkbox-xs border-success"
							style="--chkbg: white; --chkfg: green;"
							checked={true}
							onchange={(e) => setCurrentFillEnabled((e.target as HTMLInputElement).checked)}
							onpointerdown={(e) => e.stopPropagation()}
							aria-label="Fill enabled"
						/>
					</label>
					<div class="text-[11px] opacity-75 mb-1">Fill</div>
					<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openFillPalette} aria-label="Choose fill color">
						<div class={`w-5 h-5 rounded-sm border border-neutral/40 ${currentFillColor().length >= 9 && currentFillColor().endsWith('00') ? 'fill-swatch-transparent' : ''}`} style={currentFillColor().length >= 9 && currentFillColor().endsWith('00') ? '' : `background:${currentFillColor() || '#E5E5E5'};`}></div>
					</button>
				</div>
			{/if}
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Cup</div>
				<div class="relative h-10 w-full" bind:this={capControlEl}>
					<button
						class="h-10 w-full text-[11px] border border-base-300 rounded-[4px] bg-base-100 px-1 outline-none text-center"
						onclick={() => capMenuOpen = !capMenuOpen}
						aria-label="Cap style"
					>{currentLineEndShape() === 'round' ? 'Round' : 'Flat'}</button>
					{#if capMenuOpen}
						<div class="absolute top-full left-0 z-[100] w-[120%] mt-1 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 flex flex-col">
							<button class={`w-full px-2 py-1 text-[11px] text-center cursor-pointer fu-list-row-hover ${currentLineEndShape() === 'flat' ? 'fu-list-row-selected' : ''}`} onclick={() => { setCurrentLineEndShape('flat'); capMenuOpen = false; }}>Flat</button>
							<button class={`w-full px-2 py-1 text-[11px] text-center cursor-pointer fu-list-row-hover ${currentLineEndShape() === 'round' ? 'fu-list-row-selected' : ''}`} onclick={() => { setCurrentLineEndShape('round'); capMenuOpen = false; }}>Round</button>
						</div>
					{/if}
				</div>
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Shadow</div>
				<div class="h-10 rounded border border-base-content/20 bg-base-200 grid grid-cols-3 grid-rows-3 p-1 gap-[2px]">
					{#each SHADOW_CELLS as cell}
						<label class="w-full h-full rounded-[2px] border border-base-content/10 bg-base-100 hover:bg-base-300 cursor-pointer flex items-center justify-center">
							<input
								type="checkbox"
								class="sr-only"
								checked={currentShadowCell() === cell}
								onchange={(e) => {
									const checked = (e.target as HTMLInputElement).checked;
									if (checked) setCurrentShadowCell(cell);
									else setCurrentShadowCell(4);
								}}
								aria-label={`Line shadow cell ${cell + 1}`}
							/>
							<div class={`w-2 h-2 rounded-[1px] transition-colors ${currentShadowCell() === cell ? 'bg-primary shadow shadow-primary/40' : 'bg-base-content/20'}`}></div>
						</label>
					{/each}
				</div>
			</div>
		</div>
		{:else}
		<div class={`grid ${isTextTool ? 'grid-cols-3' : 'grid-cols-4'} gap-2 mb-2`}>
			<div class="text-center relative" bind:this={strokeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">{isShapeTool ? 'Border' : 'Color'}</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label={isShapeTool ? 'Choose border color' : 'Choose color'}>
					<div class={`w-5 h-5 rounded-sm ${currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? 'border border-neutral/40 fill-swatch-transparent' : 'border-[5px]'}`} style={currentStrokeColor().length >= 9 && currentStrokeColor().endsWith('00') ? '' : `border-color:${currentStrokeColor()};`}></div>
				</button>
			</div>
			<div class="text-center relative" bind:this={fillControlEl}>
				<label class="absolute -top-1 -left-1 z-10 cursor-pointer" title="Enable fill">
					<input
						type="checkbox"
						class="checkbox checkbox-xs border-success"
						style="--chkbg: white; --chkfg: green;"
						checked={currentFillEnabled()}
						onchange={(e) => setCurrentFillEnabled((e.target as HTMLInputElement).checked)}
						onpointerdown={(e) => e.stopPropagation()}
						aria-label="Fill enabled"
					/>
				</label>
				<div class="text-[11px] opacity-75 mb-1">{isTextTool ? 'Outline' : 'Fill'}</div>
				<button class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openFillPalette} aria-label={isTextTool ? 'Choose outline color' : 'Choose fill color'}>
					<div class={`w-5 h-5 rounded-sm border border-neutral/40 ${currentFillColor().length >= 9 && currentFillColor().endsWith('00') ? 'fill-swatch-transparent' : ''}`} style={currentFillColor().length >= 9 && currentFillColor().endsWith('00') ? '' : `background:${currentFillColor()};`}></div>
				</button>
			</div>
			<!-- 🕐 CHANGED: 2026-06-08 00:00 — text tool BG color swatch (3rd column) -->
			<!-- 🔍 SEARCH: "drawing text bg swatch" - background fill for text, visible only for text tool -->
			{#if isTextTool}
			<div class="text-center relative">
				<label class="absolute -top-1 -left-1 z-10 cursor-pointer" title="Enable background">
					<input
						type="checkbox"
						class="checkbox checkbox-xs border-success"
						style="--chkbg: white; --chkfg: green;"
						checked={controller.textBackground}
						onchange={(e) => { controller.textBackground = (e.target as HTMLInputElement).checked; }}
						onpointerdown={(e) => e.stopPropagation()}
						aria-label="Background enabled"
					/>
				</label>
				<div class="text-[11px] opacity-75 mb-1">Bg</div>
				<button bind:this={textBgBtnEl}
					class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center"
					onclick={openTextBgPalette}
					aria-label="Choose background color">
					<div class="w-5 h-5 rounded-sm border border-neutral/40" style={`background:${controller.textBgColor};`}></div>
				</button>
			</div>
			{/if}
			{#if !isTextTool}
			<div class="text-center relative" bind:this={shapeTypeControlEl}>
				<div class="text-[11px] opacity-75 mb-1">{isArrowTool ? 'Type' : 'Shape'}</div>
				<button
					type="button"
					class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center relative disabled:opacity-60"
					onclick={() => { if (!templateEditMode) toggleShapeTypeMenu(); }}
					disabled={templateEditMode}
					aria-label="Select shape type"
				>
					{#if currentShapeSubtool() === 'rect'}
						<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1"/></svg>
					{:else if currentShapeSubtool() === 'rounded-rect'}
						<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="5"/></svg>
					{:else if currentShapeSubtool() === 'ellipse'}
						<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><ellipse cx="12" cy="12" rx="10" ry="7"/></svg>
					{:else if currentShapeSubtool() === 'polygon'}
						<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/></svg>
					{:else}
						<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="0"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="8" y1="5" x2="8" y2="12"/><line x1="16" y1="12" x2="16" y2="19"/></svg>
					{/if}
					{#if !templateEditMode}
						<svg class="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 opacity-70" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M1 3h8L5 7z"/></svg>
					{/if}
				</button>
				{#if shapeTypeOpen}
				<div class="absolute left-0 top-[calc(100%+4px)] z-50 w-[180px] rounded-[4px] border border-base-300 bg-base-100 shadow-lg p-1 flex flex-col gap-0.5 text-left">
					{#each SHAPE_SUBTOOL_OPTIONS as opt}
						<button
							type="button"
							class="h-8 px-2 rounded-[3px] flex items-center gap-2 text-[11px] {controller.activeShapeSubtool === opt.id ? 'bg-primary/20 text-primary' : 'hover:bg-base-200 text-base-content'}"
							onclick={() => selectShapeType(opt.id)}
						>
							{#if opt.id === 'rect'}
								<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1"/></svg>
							{:else if opt.id === 'rounded-rect'}
								<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="5"/></svg>
							{:else if opt.id === 'ellipse'}
								<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><ellipse cx="12" cy="12" rx="10" ry="7"/></svg>
							{:else if opt.id === 'polygon'}
								<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/></svg>
							{:else}
								<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="0"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="8" y1="5" x2="8" y2="12"/><line x1="16" y1="12" x2="16" y2="19"/></svg>
							{/if}
							<span>{opt.label}</span>
						</button>
					{/each}
				</div>
				{/if}
			</div>
			<div class="text-center">
				<div class="text-[11px] opacity-75 mb-1">Shadow</div>
				<!-- � CHANGED: 2026-06-15 — show interactive shadow grid for ALL shape subtypes, not just rect -->
				<!-- 🔍 SEARCH: "rectangle shadow checkbox grid" - 3x3 direction selector for rect shadow -->
				<!-- Intent: Selecting one cell sets shadow direction for selected rectangles and for the next new rectangle. -->
				{#if isShapeTool || isArrowTool}
					<div class="h-10 rounded border border-base-content/20 bg-base-200 grid grid-cols-3 grid-rows-3 p-1 gap-[2px]">
						{#each SHADOW_CELLS as cell}
							<label class="w-full h-full rounded-[2px] border border-base-content/10 bg-base-100 hover:bg-base-300 cursor-pointer flex items-center justify-center">
								<input
									type="checkbox"
									class="sr-only"
									checked={currentShadowCell() === cell}
									onchange={(e) => {
										const checked = (e.target as HTMLInputElement).checked;
										if (checked) setCurrentShadowCell(cell);
										else setCurrentShadowCell(4);
									}}
									aria-label={`Shadow cell ${cell + 1}`}
								/>
								<div class={`w-2 h-2 rounded-[1px] transition-colors ${currentShadowCell() === cell ? 'bg-primary shadow shadow-primary/40' : 'bg-base-content/20'}`}></div>
							</label>
						{/each}
					</div>
				{:else}
					<div class="h-10 rounded border border-base-content/20 bg-base-200 grid grid-cols-3 grid-rows-2 p-1 gap-[2px]">
						{#each Array(6) as _}
							<div class="bg-base-content/10 rounded-[2px]"></div>
						{/each}
					</div>
				{/if}
			</div>
			{/if}
		</div>
		{/if}

		<div class="flex items-center gap-1">
			<span class="text-[11px] opacity-80 w-10 shrink-0">{isTextTool ? 'Size' : 'Width'}</span>
			{#if isTextTool}
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((controller.fontSize - 8) / (96 - 8)) * 100))}%`}
				min="8"
				max="96"
				value={controller.fontSize}
				oninput={(e) => { controller.setFontSize(Number((e.target as HTMLInputElement).value)); }}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="8"
				max="96"
				value={controller.fontSize}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 8 && v <= 96) controller.setFontSize(Math.round(v));
				}}
			/>
			{:else}
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((Math.min(currentStrokeWidth(), controller.maxStrokeWidth) - 1) / Math.max(1, controller.maxStrokeWidth - 1)) * 100))}%`}
				min="1"
				max={controller.maxStrokeWidth}
				value={Math.min(currentStrokeWidth(), controller.maxStrokeWidth)}
				oninput={(e) => setCurrentStrokeWidth(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="1"
				max={popupManualStrokeMax}
				value={currentStrokeWidth()}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (!Number.isFinite(v)) {
						setCurrentStrokeWidth(controller.maxStrokeWidth, true);
						return;
					}
					setCurrentStrokeWidth(v, true);
				}}
			/>
			{/if}
		</div>

		<!-- 🕐 CHANGED: 2026-06-08 00:00 — text tool: B/I/U/S icons + align + font family + line + letter rows -->
		<!-- 🔍 SEARCH: "drawing text rich controls" - mirrors PDF text popup for text tool in drawing -->
		{#if isTextTool}
		<div class="flex gap-1 mt-1.5">
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] font-bold border border-base-300 transition-colors ${controller.textBold ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'}`}
				onclick={() => { controller.setTextBold(!controller.textBold); }}
				aria-label="Bold">B</button>
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] italic border border-base-300 transition-colors ${controller.textItalic ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'}`}
				onclick={() => { controller.setTextItalic(!controller.textItalic); }}
				aria-label="Italic">I</button>
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] underline border border-base-300 transition-colors ${controller.textUnderline ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'}`}
				onclick={() => { controller.setTextUnderline(!controller.textUnderline); }}
				aria-label="Underline">U</button>
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] text-[11px] line-through border border-base-300 transition-colors ${controller.textStrikethrough ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'}`}
				onclick={() => { controller.setTextStrikethrough(!controller.textStrikethrough); }}
				aria-label="Strikethrough">S</button>
		</div>
		<div class="flex gap-1 mt-1">
			{#each (['left','center','right','justify'] as const) as al}
			<button type="button"
				class={`flex-1 h-7 rounded-[4px] border border-base-300 flex items-center justify-center transition-colors ${controller.textAlign === al ? 'bg-primary text-primary-content' : 'bg-base-100 hover:bg-base-200'}`}
				onclick={() => { controller.setTextAlign(al); }}
				aria-label={`Align ${al}`}>
				{#if al === 'left'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="2" width="14" height="2"/><rect x="1" y="6" width="9" height="2"/><rect x="1" y="10" width="12" height="2"/><rect x="1" y="14" width="7" height="2"/></svg>
				{:else if al === 'center'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="2" width="14" height="2"/><rect x="3.5" y="6" width="9" height="2"/><rect x="2" y="10" width="12" height="2"/><rect x="4.5" y="14" width="7" height="2"/></svg>
				{:else if al === 'right'}
					<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="2" width="14" height="2"/><rect x="6" y="6" width="9" height="2"/><rect x="3" y="10" width="12" height="2"/><rect x="8" y="14" width="7" height="2"/></svg>
				{:else}
					<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="2" width="14" height="2"/><rect x="1" y="6" width="14" height="2"/><rect x="1" y="10" width="14" height="2"/><rect x="1" y="14" width="14" height="2"/></svg>
				{/if}
			</button>
			{/each}
		</div>
		<!-- 🕐 CHANGED: 2026-06-08 00:55 — text font dropdown UI matched to PDF text style popup -->
		<!-- 🔍 SEARCH: "drawing text font dropdown pdf-matched" - same trigger/tabs/list style as PDF text popup -->
		<div class="mt-1.5 relative drawing-text-font-dropdown">
			<button type="button"
				class="w-full h-9 px-3 rounded-[6px] border border-base-300 bg-base-100 flex items-center justify-between text-xs"
				style={`font-family:${controller.textFontFamily};`}
				onclick={() => { textFontDropdownOpen = !textFontDropdownOpen; }}
				aria-label="Font family">
				<span class="truncate">{controller.textFontFamily}</span>
				<span class="opacity-60">▾</span>
			</button>
			{#if textFontDropdownOpen}
			<div class="absolute left-0 right-0 top-[calc(100%+6px)] z-[720] rounded-[6px] border border-base-300 bg-base-100 shadow-xl overflow-hidden">
				<div class="grid grid-cols-2 bg-base-200/80 text-xs font-semibold">
					<button
						type="button"
						class={`h-9 ${textFontTab === 'popular' ? 'bg-base-100 text-primary border-b-2 border-primary' : 'text-base-content/60'}`}
						onclick={() => { textFontTab = 'popular'; }}
					>Popular</button>
					<button
						type="button"
						class={`h-9 ${textFontTab === 'all' ? 'bg-base-100 text-primary border-b-2 border-primary' : 'text-base-content/60'}`}
						onclick={() => { textFontTab = 'all'; }}
					>All</button>
				</div>
				<div class="max-h-48 overflow-auto py-1">
					{#each visibleTextFonts as font}
					<button type="button"
						class={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between hover:bg-base-200 ${controller.textFontFamily === font ? 'bg-primary/10 text-primary' : ''}`}
						style={`font-family:${font};`}
						onclick={() => { controller.setTextFontFamily(font); textFontDropdownOpen = false; }}>
						<span class="truncate">{font}</span>
						{#if controller.textFontFamily === font}<span>✓</span>{/if}
					</button>
					{/each}
				</div>
			</div>
			{/if}
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Line</span>
			<input type="range" class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((controller.textLineHeight - 0.8) / (3 - 0.8)) * 100))}%`}
				min="0.8" max="3" step="0.05" value={controller.textLineHeight}
				oninput={(e) => { controller.setTextLineHeight(Number((e.target as HTMLInputElement).value)); }}
			/>
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0.8" max="3" step="0.05" value={controller.textLineHeight}
				oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v) && v >= 0.8 && v <= 3) controller.setTextLineHeight(v); }}
			/>
		</div>
		<div class="flex items-center gap-1 mt-1">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Letter</span>
			<input type="range" class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((controller.textLetterSpacing + 5) / 20) * 100))}%`}
				min="-5" max="15" step="0.5" value={controller.textLetterSpacing}
				oninput={(e) => { controller.setTextLetterSpacing(Number((e.target as HTMLInputElement).value)); }}
			/>
			<input type="number" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				value={controller.textLetterSpacing}
				oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) controller.setTextLetterSpacing(v); }}
			/>
		</div>
		{/if}

		{#if isShapeTool && ['rect', 'rounded-rect', 'ellipse', 'polygon'].includes(currentShapeSubtool())}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Align</span>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={currentStrokeAlign()}
				onchange={(e) => setCurrentStrokeAlign((e.target as HTMLSelectElement).value as StrokeAlign)}
			>
				{#each STROKE_ALIGN_OPTIONS as opt}
					<option value={opt.id}>{opt.label}</option>
				{/each}
			</select>
		</div>
		{/if}

		{#if isShapeTool}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0" title="Aspect ratio = width ÷ height. The golden ratio is 1:1.62.">Ratio</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider ratio-slider"
				style={`--pct:${ratioPercent}%`}
				min="0"
				max="100"
				step="0.01"
				value={ratioPercent}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (!Number.isFinite(v)) return;
					ratioPercent = Math.max(0, Math.min(100, v));
					const ratio = maybeSoftSnapEllipseRatio(ratioValueFromPercent(ratioPercent));
					ratioPercent = Math.max(0, Math.min(100, 100 / ratio));
					if (ratio > 0) applyRatioToSelectedRect(ratio);
				}}
			/>
			<input
				type="text"
				class="input input-xs w-7 text-center border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				value={ratioInputValue}
				onfocus={() => { ratioInputEditing = true; }}
				onblur={() => {
					ratioInputEditing = false;
					const parsed = Number(ratioInputValue);
					if (Number.isFinite(parsed) && parsed > 0) {
						const snapped = maybeSoftSnapEllipseRatio(parsed);
						applyRatioToSelectedRect(snapped);
						ratioPercent = Math.max(0, Math.min(100, 100 / snapped));
					}
					ratioInputValue = formatRatioValue(ratioPercent);
				}}
				oninput={(e) => onRatioInput((e.target as HTMLInputElement).value)}
			/>
		</div>
		{/if}

		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(currentOpacity() * 100)}%`}
				min="0"
				max="100"
				value={Math.round(currentOpacity() * 100)}
				oninput={(e) => setCurrentOpacity(Number((e.target as HTMLInputElement).value) / 100)}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="100"
				value={Math.round(currentOpacity() * 100)}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0 && v <= 100) setCurrentOpacity(v / 100);
				}}
			/>
		</div>

		{#if isLineTool}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0" title="How close the pointer must be to continue from an endpoint and auto-close loops.">Tol.</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.max(0, Math.min(100, ((lineEndpointTolerancePx - 1) / Math.max(1, lineEndpointToleranceInputMaxPx() - 1)) * 100))}%`}
				min="1"
				max={lineEndpointToleranceInputMaxPx()}
				value={lineEndpointTolerancePx}
				oninput={(e) => setLineEndpointToleranceFromInput(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="1"
				max={lineEndpointToleranceInputMaxPx()}
				value={lineEndpointTolerancePx}
				oninput={(e) => setLineEndpointToleranceFromInput(Number((e.target as HTMLInputElement).value))}
			/>
		</div>
		{/if}

		<!-- 🕐 CHANGED: 2026-06-08 00:40 — hide line Style dropdown for text tool popup -->
		<!-- 🔍 SEARCH: "hide text style dropdown" - remove Solid/Dashed property dropdown from Text tool -->
		{#if !isTextTool}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
			<div class="flex-1 min-w-0 flex justify-start relative" bind:this={lineStyleControlEl}>
				<button 
					class="w-full h-6 border border-base-300 rounded-[4px] text-[10px] bg-base-100 px-1.5 outline-none flex items-center relative"
					onclick={() => lineStyleMenuOpen = !lineStyleMenuOpen}
				>
					{#if LINE_STYLES.find(s => s.id === currentLineStyle())}
						{@const active = LINE_STYLES.find(s => s.id === currentLineStyle())}
						<!-- 🔍 SEARCH: "line style selected value spacing" | "dash label compact" - keep dash sample and label visually contiguous -->
						<!-- CRITICAL for next agent:
						1) Selected row should read like "dash + label" without wide center gap.
						2) Keep dash sample truncation-safe, but do not push label to far right.
						3) do-not-break rule: dropdown button width and menu behavior stay unchanged. -->
						<div class="flex items-center gap-1 w-full overflow-hidden">
							<span class="flex-1 min-w-0 overflow-hidden whitespace-nowrap font-mono text-left">{`${active?.dash ?? ''}${active?.dash ?? ''}${active?.dash ?? ''}`}</span>
							<span class="shrink-0 text-left truncate">{active?.label ?? ''}</span>
						</div>
					{/if}
				</button>

				{#if lineStyleMenuOpen}
					<div class="absolute top-full left-0 z-[100] w-[140px] mt-1 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 flex flex-col">
						{#each LINE_STYLES as style}
							<button 
								class={`flex items-center gap-1 w-full px-2 py-1 text-[10px] text-left cursor-pointer fu-list-row-focus ${currentLineStyle() === style.id ? 'fu-list-row-selected' : 'fu-list-row-hover'}`}
								onclick={() => { setCurrentLineStyle(style.id); lineStyleMenuOpen = false; }}
							>
								<span class="w-[60%] overflow-hidden whitespace-nowrap font-mono text-left tracking-widest">{style.dash}</span>
								<span class="flex-1 text-left truncate">{style.label}</span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>
		{/if}

		{#if isLineTool}
		<!-- 🔍 SEARCH: "line properties snapping toggle" | "snapping default on" - compact snapping toggle after style row -->
		<!-- CRITICAL for next agent:
		1) UI is positive semantics: checked=true means snapping ON (default).
		2) Controller stores inverse flag (`disableAllSnap`), so write `setDisableAllSnap(!checked)`.
		3) do-not-break rule: keep this block after Style row and remove On/Off helper text labels. -->
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-14 shrink-0" title="Enable/disable magnet snapping (endpoints, grid, guides, axis/angle).">Snapping</span>
			<label class="flex-1 h-6 rounded-[4px] px-2 flex items-center justify-end cursor-pointer">
				<input
					type="checkbox"
					class="toggle toggle-xs toggle-info"
					checked={!disableAllSnap}
					onchange={(e) => setDisableAllSnap(!(e.target as HTMLInputElement).checked)}
				/>
			</label>
		</div>
		{/if}

		{#if selectedShapeSizePx}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Size</span>
			<input
				bind:this={sizePairInputEl}
				type="text"
				class="input input-xs w-20 text-center border-none rounded-[4px] bg-base-100 px-1 text-[11px] shrink-0 disabled:opacity-60"
				placeholder="W,H"
				disabled={!canEditShapeSize}
				value={sizePairInput}
				onfocus={() => { sizePairEditing = true; }}
				onblur={() => { sizePairEditing = false; applySizePairInput(sizePairInput); sizePairInput = formatSizePairValue(); }}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						applySizePairInput(sizePairInput);
						(e.currentTarget as HTMLInputElement).blur();
					}
				}}
				oninput={(e) => onSizePairInput((e.target as HTMLInputElement).value)}
			/>
			<select
				class="h-6 w-14 ml-auto text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none text-center"
				value={sizePrimaryUnit}
				onchange={(e) => onPrimaryUnitChange((e.target as HTMLSelectElement).value)}
			>
				{#each primaryUnitOptions as opt}
					<option value={opt.id}>{opt.label}</option>
				{/each}
			</select>
			{#if sizePrimaryUnit === 'more'}
			<select
				class="h-6 w-16 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none text-center"
				value={sizeExtraUnit}
				onchange={(e) => onExtraUnitChange((e.target as HTMLSelectElement).value)}
			>
				{#each extraUnitOptions as opt}
					<option value={opt.id}>{opt.label}</option>
				{/each}
			</select>
			{/if}
		</div>
		{/if}

		{#if selectedLineLengthPx !== null}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Length</span>
			<input
				bind:this={lineLengthInputEl}
				type="text"
				inputmode={activeSizeUnit === 'px' ? 'numeric' : 'decimal'}
				maxlength={activeSizeUnit === 'px' ? 5 : 14}
				class="input input-xs w-20 text-center border-none rounded-[4px] bg-base-100 px-1 text-[11px] shrink-0 disabled:opacity-60"
				placeholder="L"
				disabled={!canEditLineLength}
				value={lineLengthInput}
				onfocus={() => { lineLengthEditing = true; }}
				onblur={() => { lineLengthEditing = false; applyLineLengthInput(lineLengthInput, true); lineLengthInput = formatLineLengthValue(); }}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						applyLineLengthInput(lineLengthInput, true);
						(e.currentTarget as HTMLInputElement).blur();
					}
				}}
				oninput={(e) => onLineLengthInput((e.target as HTMLInputElement).value)}
			/>
			<select
				class="h-6 w-14 ml-auto text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none text-center"
				value={sizePrimaryUnit}
				onchange={(e) => onPrimaryUnitChange((e.target as HTMLSelectElement).value)}
			>
				{#each primaryUnitOptions as opt}
					<option value={opt.id}>{opt.label}</option>
				{/each}
			</select>
			{#if sizePrimaryUnit === 'more'}
			<select
				class="h-6 w-16 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none text-center"
				value={sizeExtraUnit}
				onchange={(e) => onExtraUnitChange((e.target as HTMLSelectElement).value)}
			>
				{#each extraUnitOptions as opt}
					<option value={opt.id}>{opt.label}</option>
				{/each}
			</select>
			{/if}
		</div>
		{/if}

		{#if isOffsetTool}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Offset</span>
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round(((clamp(Number(offsetDistanceInput || formatOffsetDistanceValue()), 1, 99) - 1) / 98) * 100)}%`}
				min="1"
				max="99"
				value={clamp(Number(offsetDistanceInput || formatOffsetDistanceValue()), 1, 99)}
				oninput={(e) => {
					const next = (e.target as HTMLInputElement).value;
					offsetDistanceEditing = false;
					offsetDistanceInput = next;
					applyOffsetDistanceInput(next, true);
				}}
			/>
			<input
				bind:this={offsetDistanceInputEl}
				type="number"
				inputmode="numeric"
				maxlength="5"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="1"
				max="99"
				value={offsetDistanceInput}
				onfocus={() => { offsetDistanceEditing = true; }}
				onblur={() => { offsetDistanceEditing = false; applyOffsetDistanceInput(offsetDistanceInput, true); offsetDistanceInput = formatOffsetDistanceValue(); }}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						applyOffsetDistanceInput(offsetDistanceInput, true);
						if (controller.isDrawing) controller.commitDraw();
						(e.currentTarget as HTMLInputElement).blur();
					}
				}}
				oninput={(e) => onOffsetDistanceInput((e.target as HTMLInputElement).value)}
			/>
		</div>
		{/if}

		{#if isShapeTool && currentShapeSubtool() === 'polygon'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Sides</span>
			<select
				class="h-6 w-[118px] text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				oninput={onPolygonSidesSelectEvent}
				onchange={onPolygonSidesSelectEvent}
			>
				{#each POLYGON_SIDE_PRESETS as opt}
					<option value={opt.value} selected={currentPolygonSides() === opt.value}>{opt.label}</option>
				{/each}
			</select>
			<input
				type="number"
				class="input input-xs w-10 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="3"
				max="24"
				value={currentPolygonSides()}
				oninput={(e) => onPolygonVertexInput((e.target as HTMLInputElement).value)}
			/>
		</div>
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
			<select
				class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none"
				value={currentPolygonMode()}
				onchange={(e) => setCurrentPolygonMode((e.target as HTMLSelectElement).value as 'regular' | 'free')}
			>
				<option value="regular">Regular</option>
				<option value="free">Freeform</option>
			</select>
		</div>
		{/if}
		{#if !templateEditMode && (isShapeTool || isLineTool) && (controller.guides.length > 0 || controller.isUserGridOn)}
		<div class="flex items-center gap-3 mt-1.5 whitespace-nowrap overflow-x-auto">
			<span class="text-[11px] opacity-80 shrink-0">Snap to:</span>
			{#if controller.guides.length > 0}
				<label class="flex items-center gap-1.5 text-[11px] cursor-pointer" title="Global setting shared with Grid popup">
					<span class="opacity-80">Guide</span>
					<input
						type="checkbox"
						class="toggle toggle-xs toggle-info"
						checked={controller.smartGuides.snapEnabled}
						onchange={(e) => controller.setSmartGuidesSnapEnabled((e.target as HTMLInputElement).checked)}
					/>
				</label>
			{/if}
			{#if controller.isUserGridOn}
				<label class="flex items-center gap-1.5 text-[11px] cursor-pointer" title="Global setting shared with Grid popup">
					<span class="opacity-80">Grid</span>
					<input
						type="checkbox"
						class="toggle toggle-xs toggle-info"
						checked={controller.gridSnapEnabled}
						onchange={(e) => {
							const checked = (e.target as HTMLInputElement).checked;
							if (checked !== controller.gridSnapEnabled) controller.toggleGridSnap();
						}}
					/>
				</label>
			{/if}
		</div>
		{/if}

		{#if currentShapeSubtool() === 'rounded-rect' || currentShapeSubtool() === 'polygon'}
		<div class="flex items-center gap-1 mt-1.5">
			<span class="text-[11px] opacity-80 w-10 shrink-0">Radius</span>
			{#if currentShapeSubtool() === 'rounded-rect'}
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round((roundedRectRadiusPx() / roundedRectRadiusMaxPx()) * 100)}%`}
				min="0"
				max={roundedRectRadiusMaxPx()}
				value={roundedRectRadiusPx()}
				oninput={(e) => setRoundedRectRadiusPx(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max={roundedRectRadiusMaxPx()}
				value={roundedRectRadiusPx()}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0) setRoundedRectRadiusPx(v);
				}}
			/>
			{:else}
			<input
				type="range"
				class="flex-1 min-w-0 popup-slider"
				style={`--pct:${Math.round((currentCornerRadiusPercent() / 50) * 100)}%`}
				min="0"
				max="50"
				value={currentCornerRadiusPercent()}
				oninput={(e) => setCurrentCornerRadius(Number((e.target as HTMLInputElement).value))}
			/>
			<input
				type="number"
				class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
				min="0"
				max="50"
				value={currentCornerRadiusPercent()}
				oninput={(e) => {
					const v = Number((e.target as HTMLInputElement).value);
					if (Number.isFinite(v) && v >= 0) setCurrentCornerRadius(v);
				}}
			/>
			{/if}
		</div>
		{/if}
		{/if}
	</div>
</div>
</div>
{/if}


{#if visible}
<ColorMiniPalette
	title="Stroke colors"
	storageKey={STROKE_MY_COLORS_KEY}
	currentColor={isSelectTool ? currentObjectSelectLineColor() : currentStrokeColor()}
	onchange={(c) => setCurrentStrokeColor(c)}
	bind:open={strokePaletteOpen}
	anchorRect={strokePaletteAnchorRect}
	closeOnEscape={false}
	onclose={() => { strokePaletteOpen = false; }}
/>

<ColorMiniPalette
	title="Fill colors"
	storageKey={FILL_MY_COLORS_KEY}
	currentColor={currentFillColor()}
	allowTransparent={true}
	onchange={(c) => { setCurrentFillEnabled(true); setCurrentFillColor(c); }}
	bind:open={fillPaletteOpen}
	anchorRect={fillPaletteAnchorRect}
	onclose={() => { fillPaletteOpen = false; }}
/>

<!-- 🕐 CHANGED: 2026-06-08 00:10 — bg color mini palette for drawing text tool -->
<!-- 🔍 SEARCH: "drawing text bg mini palette" - separate palette for text background fill color -->
<ColorMiniPalette
	title="Background color"
	storageKey={TEXT_BG_COLORS_KEY}
	currentColor={controller.textBgColor}
	allowTransparent={true}
	onchange={(c) => { controller.textBgColor = c; controller.textBackground = true; }}
	bind:open={textBgPaletteOpen}
	anchorRect={textBgPaletteAnchorRect}
	onclose={() => { textBgPaletteOpen = false; }}
/>

{#if shapeTemplateMenuOpen && shapeTemplateMenuTarget}
	<div
		data-shape-template-menu
		class="fixed z-[90] min-w-[148px] rounded-[4px] border border-base-300 bg-base-100 shadow-lg p-1"
		style={`left:${shapeTemplateMenuX}px; top:${shapeTemplateMenuY}px;`}
		role="menu"
		aria-label={`${shapeTemplateMenuTarget} template menu`}
	>
		<button
			type="button"
			class="w-full h-8 px-2 rounded-[3px] text-left text-[11px] hover:bg-base-200 text-base-content"
			onclick={toggleShapeTemplateMenuFavorite}
			role="menuitem"
		>
			{shapeTemplateMenuFavoriteLabel()}
		</button>
		<button
			type="button"
			class="w-full h-8 px-2 rounded-[3px] text-left text-[11px] hover:bg-base-200 text-base-content"
			onclick={editShapeTemplate}
			role="menuitem"
		>
			Edit
		</button>
		<button
			type="button"
			class="w-full h-8 px-2 rounded-[3px] text-left text-[11px] hover:bg-base-200 text-base-content"
			onclick={addNewShapeTemplate}
			role="menuitem"
		>
			Add new
		</button>
	</div>
{/if}

{#if toolFavoriteMenuOpen}
	<div
		data-tool-favorite-menu
		class="fixed z-[90] min-w-[188px] rounded-[4px] border border-base-300 bg-base-100 shadow-lg p-1"
		style={`left:${toolFavoriteMenuX}px; top:${toolFavoriteMenuY}px;`}
		role="menu"
		aria-label="Tool favorites menu"
	>
		<button
			type="button"
			class="w-full h-8 px-2 rounded-[3px] text-left text-[11px] hover:bg-base-200 text-base-content"
			onclick={toggleToolFavoriteFromMenu}
			role="menuitem"
		>
			{activeToolFavoriteActionLabel()}
		</button>
	</div>
{/if}
{/if}

<style>
	:global(.no-spin::-webkit-outer-spin-button),
	:global(.no-spin::-webkit-inner-spin-button) {
		appearance: none;
		-webkit-appearance: none;
		margin: 0;
	}

	:global(.no-spin[type='number']) {
		appearance: textfield;
		-moz-appearance: textfield;
	}

	:global(.bg-base-400) {
		background: color-mix(in oklab, var(--b3) 25%, black) !important;
	}

	:global(.tooltip.tooltip-compact-draw[data-tip]::before) {
		width: 9rem;
		max-width: 9rem;
		white-space: pre-line;
		line-height: 1.2;
		text-wrap: pretty;
		word-break: break-word;
		text-align: left;
	}

	:global(.draw-style-popup-selectable) {
		user-select: text;
		-webkit-user-select: text;
	}

	:global(.draw-style-popup-grip) {
		user-select: none;
		-webkit-user-select: none;
	}

	:global(.popup-slider[type='range']) {
		height: 14px;
		appearance: none;
		-webkit-appearance: none;
		--thumb-size: 11px;
		--track-h: 3px;
		--clr: #1e90e6;
		--bg: #dfe6eb;
		--half: calc(var(--thumb-size) / 2);
		background: linear-gradient(90deg,
			var(--clr) 0%, var(--clr) var(--pct),
			var(--bg) var(--pct), var(--bg) 100%)
			no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
		border-radius: 9999px;
	}

	:global(.popup-slider[type='range']::-webkit-slider-runnable-track) {
		height: var(--track-h);
		border-radius: 9999px;
		background: transparent;
	}

	:global(.popup-slider[type='range']::-webkit-slider-thumb) {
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

	:global(.popup-slider[type='range']::-moz-range-track) {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--bg);
	}

	:global(.popup-slider[type='range']::-moz-range-progress) {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--clr);
	}

	:global(.popup-slider[type='range']::-moz-range-thumb) {
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 9999px;
		background: var(--clr);
		border: none;
		box-shadow: none;
	}

	:global(.ratio-slider[type='range']) {
		--clr: #1e90e6;
		--bg: #f59e0b;
	}

	.fill-swatch-transparent {
		background-color: #ffffff;
		background-image:
			linear-gradient(45deg, #d1d5db 25%, transparent 25%),
			linear-gradient(-45deg, #d1d5db 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #d1d5db 75%),
			linear-gradient(-45deg, transparent 75%, #d1d5db 75%);
		background-size: 8px 8px;
		background-position: 0 0, 0 4px, 4px -4px, -4px 0;
	}
</style>