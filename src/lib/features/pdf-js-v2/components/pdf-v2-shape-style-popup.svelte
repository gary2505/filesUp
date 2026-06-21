<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-shape-style-popup.svelte
USED BY: pdf-v2-tools-panel.svelte
PURPOSE: Shape style popup — uses StylePopupShell for drag/position/header/edit-state/footer.
CRITICAL:
  1) All style reads come from controller.shape* — popup never owns style state.
  2) Shell owns drag, header, PdfPresetRow, edit-mode state, Cancel/Save footer.
  3) extraEscGuard closes inline shape-type/line-style menus before shell closes popup.
  4) ColorMiniPalette rendered via palettes snippet OUTSIDE backdrop-blur-sm div.
====================================================================
-->
<script lang="ts">
import StylePopupShell from './style-popup-shell.svelte';
import ColorMiniPalette from '../color-mini-palette.svelte';
import { isTransparentColor } from './pdf-style-utils';
import { pdfPresetStore } from '../presets/pdf-preset-store.svelte';
import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
import type { PdfPreset } from '../presets/pdf-preset-types';

type EditContext = { editMode: boolean; draftPreset: PdfPreset | null };

// 🔍 SEARCH: "pdf shape style popup types" | "shape subtype"
type ShapeSubtool = 'rect' | 'rounded-rect' | 'ellipse' | 'polygon';
type PolygonMode = 'regular' | 'free';

interface Props {
controller: PdfAnnotationController;
polygonSides?: number;
polygonMode?: PolygonMode;
anchorRect?: DOMRect | null;
onclose: () => void;
}

let {
controller,
polygonSides = $bindable(6),
polygonMode = $bindable<PolygonMode>('regular'),
anchorRect = null,
onclose,
}: Props = $props();

// ── Convenience reads from controller ────────────────────────────────────
// CRITICAL for next agent: all style values read from controller — never local $state copies.
const hasSelection = $derived(controller.selectedIds.length > 0);

// 🔍 SEARCH: "pdf shape first-change dual-write" - resolve fresh edit context after auto-enter
// CRITICAL for next agent: snippet params are stale in the same event; always resolve from callback return.
function resolveEditTarget(editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): EditContext {
const ensured = onPresetChange?.();
return {
editMode: editMode || !!ensured?.editMode,
draftPreset: draft ?? ensured?.draftPreset ?? null,
};
}

// Setters: always write controller; patch selected if any
function setStrokeColor(v: string, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
if (controller.shapeStrokeColor === v) return;
controller.shapeStrokeColor = v;
if (hasSelection) controller.patchSelected({ color: v });
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeColor = v;
}
function setFillColor(v: string, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
if (controller.shapeFillColor === v) return;
controller.shapeFillColor = v;
if (hasSelection) controller.patchSelected({ fillColor: v });
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.fillColor = v;
}
function setFillEnabled(v: boolean, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
if (controller.shapeFillEnabled === v) return;
controller.shapeFillEnabled = v;
if (hasSelection) controller.patchSelected({ fillEnabled: v });
if (target.editMode && target.draftPreset?.appearance) {
target.draftPreset.appearance.fillColor = v ? controller.shapeFillColor : '#00000000';
}
}
function setStrokeWidth(v: number, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
if (controller.shapeStrokeWidth === v) return;
controller.shapeStrokeWidth = v;
if (hasSelection) controller.patchSelected({ strokeWidth: v });
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeWidth = v;
}
function setStrokeAlign(v: 'center' | 'inside' | 'outside'): void {
if (controller.shapeStrokeAlign === v) return;
controller.shapeStrokeAlign = v;
if (hasSelection) controller.patchSelected({ strokeAlign: v });
}
function setLineStyle(v: ShapeLineStyleId, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
if (controller.shapeLineStyle === v) return;
controller.shapeLineStyle = v;
if (hasSelection) controller.patchSelected({ lineStyle: v });
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeStyle = v;
}
function setCornerRadius(v: number, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setCornerRadius(v);
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.cornerRadius = v;
}
function setOpacity(v: number, editMode = false, draft: PdfPreset | null = null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
if (controller.shapeOpacity === v) return;
controller.shapeOpacity = v;
if (hasSelection) controller.patchSelected({ opacity: v / 100 });
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.opacity = v / 100;
}
// 🔍 SEARCH: "pdf shape controller appearance" - live tile thumbnail from controller state
// 🕐 CHANGED: 2026-06-13 — passed to shell so active tile updates on every control change
function getControllerAppearance() {
	return {
		strokeColor: controller.shapeStrokeColor,
		fillColor: controller.shapeFillEnabled ? controller.shapeFillColor : '#00000000',
		strokeWidth: controller.shapeStrokeWidth,
		strokeStyle: controller.shapeLineStyle as 'solid' | 'dashed' | 'dash-dot' | 'dotted',
		opacity: controller.shapeOpacity / 100,
		cornerRadius: controller.shapeCornerRadius,
	};
}

function setShadow(v: boolean): void {
if (controller.shapeShadowEnabled === v) return;
controller.shapeShadowEnabled = v;
if (hasSelection) controller.patchSelected({ shadowEnabled: v });
}
function setSubtool(v: ShapeSubtool): void { controller.setShapeSubtool(v); }
function setPolygonSides(v: number): void { controller.setPolygonSides(v); }

// Z-order operations (selection only)
function bringToFront(): void { for (const id of controller.selectedIds) controller.bringToFront(id); }
function bringForward(): void { for (const id of controller.selectedIds) controller.bringForward(id); }
function sendBackward(): void { for (const id of controller.selectedIds) controller.sendBackward(id); }
function sendToBack(): void   { for (const id of controller.selectedIds) controller.sendToBack(id); }

// 🕐 CHANGED: 2026-06-14 09:20 — add "Save as New Preset" action for selected shape style
// 🔍 SEARCH: "pdf shape save as new preset" - create preset from current selected/controller appearance
// CRITICAL for next agent:
// 1) Action creates a brand-new shape preset (non-bookmark behavior).
// 2) Uses selected annotation style when available; otherwise falls back to current controller style.
// 3) New preset is activated by store.addPreset() and remains editable in the preset row.
function currentShapeRegistryKeyForPreset(): string {
	const selected = controller.singleSelected ?? controller.selectedAnnotations[0] ?? null;
	if (selected?.type === 'rounded-rect') return 'basic.rounded-rectangle';
	if (selected?.type === 'ellipse') return 'basic.ellipse';
	if (selected?.type === 'polygon') return 'basic.polygon';
	if (controller.activeSubtool === 'rounded-rect') return 'basic.rounded-rectangle';
	if (controller.activeSubtool === 'ellipse') return 'basic.ellipse';
	if (controller.activeSubtool === 'polygon') return 'basic.polygon';
	return 'basic.rectangle';
}

function saveAsNewPreset(): void {
	const source = controller.singleSelected ?? controller.selectedAnnotations[0] ?? null;
	const sourceObjectKey = currentShapeRegistryKeyForPreset();
	const created = pdfPresetStore.addPreset(sourceObjectKey, 'shape');
	if (!created) return;

	const strokeColor = source?.color ?? controller.shapeStrokeColor;
	const fillColor = source?.fillColor ?? controller.shapeFillColor;
	const strokeWidth = source?.strokeWidth ?? controller.shapeStrokeWidth;
	const strokeStyle = source?.lineStyle ?? controller.shapeLineStyle;
	const opacity = source?.opacity ?? (controller.shapeOpacity / 100);
	const cornerRadius = source?.type === 'rounded-rect'
		? (source.cornerRadius ?? controller.shapeCornerRadius)
		: (controller.activeSubtool === 'rounded-rect' ? controller.shapeCornerRadius : 0);
	const shadowEnabled = source?.shadowEnabled ?? controller.shapeShadowEnabled;

	pdfPresetStore.updatePreset(created.id, {
		name: `Preset ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
		sourceObjectKey,
		appearance: {
			...created.appearance,
			strokeColor,
			fillColor,
			strokeWidth,
			strokeStyle,
			opacity,
			cornerRadius,
			shadow: {
				...created.appearance.shadow,
				enabled: shadowEnabled,
			},
		},
	});
}

// 🕐 CHANGED: 2026-06-14 10:10 — add "Update Current Preset" action in shape popup
// 🔍 SEARCH: "pdf shape update current preset" - overwrite active shape preset with current selected/controller style
// CRITICAL for next agent:
// 1) Updates only the active shape preset tile JSON (no new preset is created).
// 2) Uses selected annotation style if available; otherwise controller shape defaults.
// 3) No-op when active tile is not a preset (e.g., component/empty).
function updateCurrentPreset(): void {
	const activeId = pdfPresetStore.getActivePresetId('shape');
	if (!activeId) return;
	const activeItem = pdfPresetStore.getToolItems('shape').find((item) => item.id === activeId);
	if (!activeItem || activeItem.kind !== 'preset') return;

	const source = controller.singleSelected ?? controller.selectedAnnotations[0] ?? null;
	const sourceObjectKey = currentShapeRegistryKeyForPreset();
	const strokeColor = source?.color ?? controller.shapeStrokeColor;
	const fillColor = source?.fillColor ?? controller.shapeFillColor;
	const strokeWidth = source?.strokeWidth ?? controller.shapeStrokeWidth;
	const strokeStyle = source?.lineStyle ?? controller.shapeLineStyle;
	const opacity = source?.opacity ?? (controller.shapeOpacity / 100);
	const cornerRadius = source?.type === 'rounded-rect'
		? (source.cornerRadius ?? controller.shapeCornerRadius)
		: (controller.activeSubtool === 'rounded-rect' ? controller.shapeCornerRadius : 0);
	const shadowEnabled = source?.shadowEnabled ?? controller.shapeShadowEnabled;

	pdfPresetStore.updatePreset(activeId, {
		sourceObjectKey,
		appearance: {
			...activeItem.appearance,
			strokeColor,
			fillColor,
			strokeWidth,
			strokeStyle,
			opacity,
			cornerRadius,
			shadow: {
				...activeItem.appearance.shadow,
				enabled: shadowEnabled,
			},
		},
	});
}

// Ratio: computed from singleSelected or current draw dimensions
const ratioValue = $derived.by(() => {
const size = selectedSizePx;
if (!size) return 1;
return Math.max(0.01, Math.min(1, Math.round((Math.min(size.w, size.h) / Math.max(size.w, size.h)) * 100) / 100));
});
const selectedSizePx = $derived.by(() => controller.singleSelectedSizePx);
const canEditGeometry = $derived.by(() => {
const ann = controller.singleSelected;
return !!ann && !!selectedSizePx && ['rect', 'rounded-rect', 'ellipse', 'polygon'].includes(ann.type);
});

function clampRatioValue(value: number): number { return Math.max(0.01, Math.min(1, value)); }
function formatRatioValue(value: number): string {
const rounded = Math.round(clampRatioValue(value) * 100) / 100;
return String(rounded).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}
function parseSizeValue(value: string): { w: number; h: number } | null {
const parts = value.trim().split(/[,xX\s]+/).filter(Boolean);
if (parts.length !== 2) return null;
const w = Number(parts[0]); const h = Number(parts[1]);
if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
return { w, h };
}
function formatSizeValue(size: { w: number; h: number } | null): string {
if (!size) return '';
return `${Math.max(1, Math.round(size.w))},${Math.max(1, Math.round(size.h))}`;
}
function applyGeometryRatio(value: number): void {
if (!canEditGeometry) return;
controller.setSingleSelectedAspectRatio(clampRatioValue(value));
}
function applyGeometrySize(value: string): void {
if (!canEditGeometry) return;
const parsed = parseSizeValue(value);
if (!parsed) return;
controller.setSingleSelectedSizePx(parsed.w, parsed.h);
}

// ── Inline menus ─────────────────────────────────────────────────────────
// 🔍 SEARCH: "pdf shape popup dropdown close guard" | "shape style outside click close"
// CRITICAL for next agent: Esc closes open menus first via extraEscGuard; popup closes only when no menu is open.
let shapeTypeMenuOpen = $state(false);
let lineStyleMenuOpen = $state(false);
let shadowCell = $state(4);
let ratioInputEditing = $state(false);
let ratioInputValue = $state('1');
let sizeInputEditing = $state(false);
let sizeInputValue = $state('');

function closeInlineMenus(): void { shapeTypeMenuOpen = false; lineStyleMenuOpen = false; }

// 🕐 CHANGED: 2026-06-12 00:00 — extraEscGuard: shell calls this before closing on Escape
// 🔍 SEARCH: "pdf shape extra esc guard" - return true to consume Esc, false to let shell close
function handleExtraEsc(): boolean {
if (shapeTypeMenuOpen || lineStyleMenuOpen) { closeInlineMenus(); return true; }
return false;
}

$effect(() => {
if (!shapeTypeMenuOpen && !lineStyleMenuOpen) return;
function onPointerDown(e: PointerEvent): void {
const t = e.target as HTMLElement;
if (t.closest('.shape-type-menu') || t.closest('.shape-type-toggle')) return;
if (t.closest('.line-style-menu') || t.closest('.line-style-toggle')) return;
closeInlineMenus();
}
window.addEventListener('pointerdown', onPointerDown, true);
return () => { window.removeEventListener('pointerdown', onPointerDown, true); };
});

$effect(() => {
if (polygonSides === controller.shapePolygonSides) return;
polygonSides = controller.shapePolygonSides;
});
$effect(() => {
if (ratioInputEditing) return;
ratioInputValue = formatRatioValue(ratioValue);
});
$effect(() => {
if (sizeInputEditing) return;
sizeInputValue = formatSizeValue(selectedSizePx);
});

// ── Color palettes ────────────────────────────────────────────────────────
let strokePaletteOpen = $state(false);
let strokePaletteAnchor = $state<{ left: number; bottom: number } | null>(null);
let strokeBtnEl = $state<HTMLButtonElement | null>(null);
let fillPaletteOpen = $state(false);
let fillPaletteAnchor = $state<{ left: number; bottom: number } | null>(null);
let fillBtnEl = $state<HTMLButtonElement | null>(null);

function openStrokePalette(): void {
if (!strokeBtnEl) return;
if (strokePaletteOpen) { strokePaletteOpen = false; return; }
fillPaletteOpen = false;
const r = strokeBtnEl.getBoundingClientRect();
strokePaletteAnchor = { left: r.left, bottom: r.bottom + 4 };
strokePaletteOpen = true;
}
function openFillPalette(): void {
if (!fillBtnEl) return;
if (fillPaletteOpen) { fillPaletteOpen = false; return; }
strokePaletteOpen = false;
const r = fillBtnEl.getBoundingClientRect();
fillPaletteAnchor = { left: r.left, bottom: r.bottom + 4 };
fillPaletteOpen = true;
}

// ── Static data ───────────────────────────────────────────────────────────
const SHAPE_OPTIONS: { id: ShapeSubtool; label: string; rx: number }[] = [
{ id: 'rect',         label: 'Rect',    rx: 0 },
{ id: 'rounded-rect', label: 'Round',   rx: 6 },
{ id: 'ellipse',      label: 'Ellipse', rx: 999 },
{ id: 'polygon',      label: 'Poly',    rx: 0 },
];
// 🕐 CHANGED: 2026-06-15 — expand shape line style list to match all Drawing styles
// 🔍 SEARCH: "pdf shape line style options full" - all 9 Drawing styles now available for shapes
// CRITICAL for next agent:
// 1) PdfLineStyle now includes center/phantom/hidden/break/revision.
// 2) normalizedShapeLineStyle no longer narrows to 3 options.
// 3) do-not-break rule: existing stored 'solid'/'dashed'/'dotted' data still works.
type ShapeLineStyleId = 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | 'hidden' | 'break' | 'revision';
const LINE_STYLE_OPTIONS: { id: ShapeLineStyleId; label: string; dash: string }[] = [
{ id: 'solid',    label: 'Solid',    dash: '────────────' },
{ id: 'dashed',   label: 'Dashed',   dash: '— — — — —' },
{ id: 'dash-dot', label: 'Dash-Dot', dash: '— · — · —' },
{ id: 'dotted',   label: 'Dotted',   dash: '· · · · · · ·' },
{ id: 'center',   label: 'Center',   dash: '── · ── · ──' },
{ id: 'phantom',  label: 'Phantom',  dash: '── · · ── · ·' },
{ id: 'hidden',   label: 'Hidden',   dash: '– – – – – – –' },
{ id: 'break',    label: 'Break',    dash: '──   ──   ──' },
{ id: 'revision', label: 'Revision', dash: '﹏﹏﹏﹏﹏' },
];

function normalizedShapeLineStyle(): ShapeLineStyleId {
	const s = controller.shapeLineStyle as ShapeLineStyleId;
	return LINE_STYLE_OPTIONS.some(o => o.id === s) ? s : 'solid';
}

function linePreviewDasharray(styleId: ShapeLineStyleId): string | undefined {
	switch (styleId) {
		case 'dashed':   return '8 4';
		case 'dash-dot': return '8 4 2 4';
		case 'dotted':   return '1.5 3.5';
		case 'center':   return '14 4 2 4';
		case 'phantom':  return '14 4 2 4 2 4';
		case 'hidden':   return '4 4';
		case 'break':    return '10 6';
		case 'revision': return '2 2';
		default:         return undefined;
	}
}

const activeLineStyle = $derived.by(() => normalizedShapeLineStyle());
const activeLineStyleOption = $derived.by(() => LINE_STYLE_OPTIONS.find((s) => s.id === activeLineStyle) ?? LINE_STYLE_OPTIONS[0]);
const STROKE_ALIGN_OPTIONS: { id: 'center' | 'inside' | 'outside'; label: string }[] = [
{ id: 'center', label: 'Center' }, { id: 'inside', label: 'Inside' }, { id: 'outside', label: 'Outside' },
];
const POLYGON_SIDE_PRESETS = [3, 4, 5, 6, 7, 8, 9, 10, 12];
const SHADOW_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const isRoundedRect = $derived(controller.activeSubtool === 'rounded-rect');
const isPolygon     = $derived(controller.activeSubtool === 'polygon');
const lockActionTooltip = $derived(
	controller.singleSelected?.locked
		? 'Unlock object'
		: 'Lock object to prevent moving, resizing, or editing'
);
</script>

<!-- 🔍 SEARCH: "pdf shape style popup root" - shape style popup using shared shell -->
<StylePopupShell
title="Shape Styles"
editTitle="Edit Shape Preset"
activeTool="shape"
{controller}
{anchorRect}
defaultWidth={248}
{getControllerAppearance}
{hasSelection}
extraEscGuard={handleExtraEsc}
{onclose}
>
{#snippet children(editMode, draftPreset, enterPresetModeIfNeeded)}
<div class="px-1 py-1">
<!-- Look section -->
<!-- 🔍 SEARCH: "pdf shape look section grid" | "fill stroke shape shadow 4-col" -->
<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200 flex items-center">
<span>Look</span>
</div>

<!-- 4-col: Border | Fill | Shape | Shadow -->
<div class="grid grid-cols-4 gap-2 mb-2">
<!-- Border -->
<div class="text-center relative">
<div class="text-[11px] opacity-75 mb-1">Border</div>
<button bind:this={strokeBtnEl} class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Border color">
<div class="w-5 h-5 rounded-sm border-[5px]" style="border-color:{controller.shapeStrokeColor};"></div>
</button>
</div>

<!-- Fill -->
<div class="text-center relative">
<!-- 🔍 SEARCH: "pdf shape fill checkbox hidden" - fill-enable checkbox intentionally hidden; default is enabled in controller -->
<div class="text-[11px] opacity-75 mb-1">Fill</div>
<button bind:this={fillBtnEl} class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openFillPalette} aria-label="Fill color">
<div class="w-5 h-5 rounded-sm border border-neutral/40 {isTransparentColor(controller.shapeFillColor) ? 'fill-swatch-transparent' : ''}" style="{isTransparentColor(controller.shapeFillColor) ? '' : `background:${controller.shapeFillColor};`}"></div>
</button>
</div>

<!-- Shape type picker -->
<div class="text-center relative">
<div class="text-[11px] opacity-75 mb-1">Shape</div>
<button type="button" class="shape-type-toggle w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center relative" onclick={() => { shapeTypeMenuOpen = !shapeTypeMenuOpen; lineStyleMenuOpen = false; }} aria-label="Select shape type">
{#if controller.activeSubtool === 'rect'}
<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1"/></svg>
{:else if controller.activeSubtool === 'rounded-rect'}
<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="5"/></svg>
{:else if controller.activeSubtool === 'ellipse'}
<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><ellipse cx="12" cy="12" rx="10" ry="7"/></svg>
{:else}
<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/></svg>
{/if}
<svg class="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 opacity-70" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M1 3h8L5 7z"/></svg>
</button>
{#if shapeTypeMenuOpen}
<div class="shape-type-menu absolute left-0 top-[calc(100%+4px)] z-50 w-[150px] rounded-[4px] border border-base-300 bg-base-100 shadow-lg p-1 flex flex-col gap-0.5 text-left">
{#each SHAPE_OPTIONS as opt}
<button type="button" class="h-7 px-2 rounded-[3px] flex items-center gap-2 text-[11px] {controller.activeSubtool === opt.id ? 'bg-primary/20 text-primary' : 'hover:bg-base-200 text-base-content'}" onclick={() => { setSubtool(opt.id); shapeTypeMenuOpen = false; }}>
<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
{#if opt.id === 'ellipse'}<ellipse cx="12" cy="12" rx="10" ry="7"/>
{:else if opt.id === 'polygon'}<polygon points="12,3 21,8.5 21,15.5 12,21 3,15.5 3,8.5"/>
{:else}<rect x="3" y="5" width="18" height="14" rx={opt.rx}/>{/if}
</svg>
<span>{opt.label}</span>
</button>
{/each}
</div>
{/if}
</div>

<!-- Shadow: 3×3 direction picker -->
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Shadow</div>
<!-- 🔍 SEARCH: "pdf shape shadow cell grid" | "3x3 shadow direction" -->
<div class="h-10 rounded border border-base-content/20 bg-base-200 grid grid-cols-3 grid-rows-3 p-1 gap-[2px]">
{#each SHADOW_CELLS as cell}
<label class="w-full h-full rounded-[2px] border border-base-content/10 bg-base-100 hover:bg-base-300 cursor-pointer flex items-center justify-center">
<input type="checkbox" class="sr-only"
checked={shadowCell === cell}
onchange={(e) => {
const on = (e.target as HTMLInputElement).checked && cell !== 4;
shadowCell = (e.target as HTMLInputElement).checked ? cell : 4;
setShadow(on);
}}
aria-label={`Shadow cell ${cell + 1}`} />
<div class="w-2 h-2 rounded-[1px] transition-colors {shadowCell === cell && cell !== 4 ? 'bg-primary shadow shadow-primary/40' : 'bg-base-content/20'}"></div>
</label>
{/each}
</div>
</div>
</div>

<!-- Properties section -->
<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>

<!-- Width slider -->
<div class="flex items-center gap-1">
<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
<input type="range" min="0.5" max="40" step="0.5" class="flex-1 min-w-0 popup-slider" style="--pct:{Math.max(0, Math.min(100, ((controller.shapeStrokeWidth - 0.5) / 39.5) * 100))}%" value={controller.shapeStrokeWidth} oninput={(e) => setStrokeWidth(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="0.5" max="40" step="0.5" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.shapeStrokeWidth} onchange={(e) => setStrokeWidth(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>

<!-- Stroke align -->
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Align</span>
<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.shapeStrokeAlign} onchange={(e) => setStrokeAlign((e.target as HTMLSelectElement).value as 'center' | 'inside' | 'outside')}>
{#each STROKE_ALIGN_OPTIONS as opt}
<option value={opt.id}>{opt.label}</option>
{/each}
</select>
</div>

<!-- Geometry: Ratio + Size (selection only) -->
<!-- 🔍 SEARCH: "pdf shape geometry rows" | "ratio size popup rows" -->
{#if canEditGeometry}
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0" title="Aspect ratio = short side ÷ long side. 1 = square.">Ratio</span>
<input type="range" min="0.01" max="1" step="0.01" class="flex-1 min-w-0 popup-slider ratio-slider" style="--pct:{ratioValue * 100}%" value={ratioValue} oninput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) applyGeometryRatio(v); }} />
<input type="number" min="0.01" max="1" step="0.01" class="input input-xs w-9 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={ratioInputValue} onfocus={() => { ratioInputEditing = true; }} onblur={() => { ratioInputEditing = false; const p = Number(ratioInputValue); if (Number.isFinite(p)) applyGeometryRatio(p); ratioInputValue = formatRatioValue(ratioValue); }} oninput={(e) => { ratioInputValue = (e.target as HTMLInputElement).value; const p = Number(ratioInputValue); if (Number.isFinite(p)) applyGeometryRatio(p); }} />
</div>
{#if selectedSizePx}
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Size</span>
<input type="text" class="input input-xs flex-1 text-center border-none rounded-[4px] bg-base-100 px-1 text-[11px]" placeholder="W,H" value={sizeInputValue} onfocus={() => { sizeInputEditing = true; }} onblur={() => { sizeInputEditing = false; applyGeometrySize(sizeInputValue); sizeInputValue = formatSizeValue(selectedSizePx); }} onkeydown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); applyGeometrySize(sizeInputValue); (e.currentTarget as HTMLInputElement).blur(); }} oninput={(e) => { sizeInputValue = (e.target as HTMLInputElement).value; applyGeometrySize(sizeInputValue); }} />
<span class="w-7 shrink-0 text-[10px] text-center opacity-60">px</span>
</div>
{/if}
{/if}

<!-- Opacity -->
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
<input type="range" min="0" max="100" class="flex-1 min-w-0 popup-slider" style="--pct:{controller.shapeOpacity}%" value={controller.shapeOpacity} oninput={(e) => setOpacity(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="0" max="100" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.shapeOpacity} onchange={(e) => setOpacity(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>

<!-- Z-order row (only when something is selected) -->
{#if hasSelection}
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Order</span>
<div class="flex gap-1">
<button type="button" class="btn btn-xs btn-ghost px-1 h-6 min-h-6 text-[10px]" title="Bring to Front" onclick={bringToFront}>
<svg viewBox="0 0 48 48" class="w-5 h-5 text-base-content" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M41 18H19C18.4477 18 18 18.4477 18 19V41C18 41.5523 18.4477 42 19 42H41C41.5523 42 42 41.5523 42 41V19C42 18.4477 41.5523 18 41 18Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="4" stroke-linejoin="round"></path><path d="M9.96906 6H6V10.0336" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M9.99705 30H6V26.012" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M26.0023 6H30V10.0152" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M16.0283 6H20.0083" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M6 16C6 18.6536 6 19.9869 6 20" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M30 16C30 18.6765 30 19.3456 30 18.0074" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M15.9927 30H18.0001" stroke="currentColor" stroke-width="4" stroke-linecap="round"></path></svg>
</button>
<button type="button" class="btn btn-xs btn-ghost px-1 h-6 min-h-6 text-[10px]" title="Bring Forward" onclick={bringForward}>
<svg viewBox="0 0 20 20" class="w-5 h-5" xmlns="http://www.w3.org/2000/svg" fill="#000000" aria-hidden="true"><g id="bring-forward-2" transform="translate(-2 -2)"><rect id="secondary" fill="#2ca9bc" width="12" height="12" rx="1" transform="translate(15 3) rotate(90)"></rect><path id="primary" d="M15,11h5a1,1,0,0,1,1,1v8a1,1,0,0,1-1,1H12a1,1,0,0,1-1-1V15" fill="none" stroke="#000000" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path><rect id="primary-2" data-name="primary" width="12" height="12" rx="1" transform="translate(15 3) rotate(90)" fill="none" stroke="#000000" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></rect></g></svg>
</button>
<button type="button" class="btn btn-xs btn-ghost px-1 h-6 min-h-6 text-[10px]" title="Send Backward" onclick={sendBackward}>
<svg viewBox="0 0 24 24" class="w-5 h-5 text-base-content" xmlns="http://www.w3.org/2000/svg" fill="currentColor" aria-hidden="true"><g><path fill="none" d="M0 0H24V24H0z"></path><path d="M14 3c.552 0 1 .448 1 1v5h5c.552 0 1 .448 1 1v10c0 .552-.448 1-1 1H10c-.552 0-1-.448-1-1v-5H4c-.552 0-1-.448-1-1V4c0-.552.448-1 1-1h10zm-1 2H5v8h8V5z"></path></g></svg>
</button>
<button type="button" class="btn btn-xs btn-ghost px-1 h-6 min-h-6 text-[10px]" title="Send to Back" onclick={sendToBack}>
<svg viewBox="0 0 48 48" class="w-5 h-5 text-base-content" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M30 18H41C41.5523 18 42 18.4477 42 19V41C42 41.5523 41.5523 42 41 42H19C18.4477 42 18 41.5523 18 41V30" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M9.96906 6H6V10.0336" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M9.99705 30H6V26.012" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M26 30H29.9971V26.012" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M26.0023 6H30V9.99785" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M16.0283 6H20.0083" stroke="currentColor" stroke-width="4" stroke-linecap="round"></path><path d="M6 16V20.0148" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M30 16V20.0148" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path><path d="M15.9927 30H20.0001" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path></svg>
</button>
</div>
</div>
<div class="flex items-center gap-1 mt-1">
<!-- 🕐 CHANGED: 2026-06-14 10:11 — action row adds update-current-preset and larger icon buttons -->
<!-- 🔍 SEARCH: "pdf shape action row" - lock/save/update/duplicate/delete quick actions -->
<span class="text-[11px] opacity-80 w-10 shrink-0">Action</span>
<button type="button" class="btn btn-xs btn-ghost p-0 w-7 h-7 min-h-7 text-[13px] {controller.singleSelected?.locked ? 'text-warning' : ''}" title={lockActionTooltip} aria-label={lockActionTooltip} onclick={() => { for (const id of controller.selectedIds) controller.toggleLock(id); }}>{controller.singleSelected?.locked ? '🔒' : '🔓'}</button>
<button type="button" class="btn btn-xs btn-ghost p-0 w-7 h-7 min-h-7 text-[10px]" title="Save as New Preset" onclick={saveAsNewPreset}>
<svg viewBox="0 0 1024 1024" class="w-5 h-5" version="1.1" xmlns="http://www.w3.org/2000/svg" fill="#000000" aria-hidden="true"><path d="M85.333333 149.333333h853.333334v725.333334H85.333333z" fill="#BBDEFB"></path><path d="M192 256h640v106.666667H192z" fill="#3F51B5"></path><path d="M192 448h277.333333v341.333333H192zM554.666667 448h277.333333v341.333333H554.666667z" fill="#2196F3"></path></svg>
</button>
<button type="button" class="btn btn-xs btn-ghost p-0 w-7 h-7 min-h-7 text-[10px]" title="Update Current Preset" onclick={updateCurrentPreset}>
<svg viewBox="0 0 24 24" class="w-5 h-5 text-base-content" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.343-5.657" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path><path d="M20 4v6h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg>
</button>
<button type="button" class="btn btn-xs btn-ghost p-0 w-7 h-7 min-h-7 text-[10px]" title="Duplicate" onclick={() => { controller.duplicateSelected(); }}>
<svg viewBox="0 0 512 512" class="w-5 h-5" version="1.1" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M109.4,66h218.7c17.6,0,32.4,12,36.7,28.2h24.5C384.6,64.6,358.9,42,328.1,42H109.4c-34.2,0-62,27.8-62,62 v230.5c0,31.2,23.2,57.1,53.2,61.4v-24.4c-16.7-4-29.2-19.1-29.2-37V104C71.4,83.1,88.4,66,109.4,66z" fill="#0BDC49"></path><path d="M408,115.8c-1.8-0.2-224.1-0.2-224.1-0.2c-34.2,0-62,27.8-62,62c0,0,0.1,234,0.2,235.8 c2.7,31.7,29.4,56.7,61.8,56.7h218.7c34.2,0,62-27.8,62-62V177.5C464.6,145.2,439.7,118.5,408,115.8z M440.6,408 c0,20.9-17,38-38,38H183.9c-21,0-38-17.1-38-38V177.5c0-21,17-38,38-38h218.7c21,0,38,17,38,38V408z" fill="#6040EC"></path></svg>
</button>
<button type="button" class="btn btn-xs btn-ghost p-0 w-7 h-7 min-h-7 text-[13px] text-error" title="Delete selected" onclick={() => { controller.deleteSelected(); }}>🗑</button>
</div>
{/if}

<!-- Style: custom dropdown with dash preview -->
<!-- 🔍 SEARCH: "pdf shape style dropdown custom" | "line style dash preview" -->
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
<div class="flex-1 min-w-0 flex justify-start relative">
<button class="line-style-toggle w-full h-6 border border-base-300 rounded-[4px] text-[10px] bg-base-100 px-1.5 outline-none flex items-center relative" onclick={() => { lineStyleMenuOpen = !lineStyleMenuOpen; shapeTypeMenuOpen = false; }}>
<div class="flex items-center gap-1 w-full overflow-hidden">
<span class="flex-1 min-w-0 overflow-hidden whitespace-nowrap font-mono text-left text-[9px]">{activeLineStyleOption.dash ?? ''}</span>
<span class="shrink-0 text-left truncate">{activeLineStyleOption.label}</span>
</div>
</button>
{#if lineStyleMenuOpen}
<div class="line-style-menu absolute top-full left-0 z-[100] w-[160px] mt-1 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 flex flex-col">
{#each LINE_STYLE_OPTIONS as style}
<button class="flex items-center gap-1 w-full px-2 py-1 text-[10px] text-left cursor-pointer fu-list-row-focus {activeLineStyle === style.id ? 'fu-list-row-selected' : 'fu-list-row-hover'}" onclick={() => { setLineStyle(style.id, editMode, draftPreset, enterPresetModeIfNeeded); lineStyleMenuOpen = false; }}>
<span class="w-[55%] overflow-hidden whitespace-nowrap font-mono text-left tracking-widest text-[9px]">{style.dash}</span>
<span class="flex-1 text-left truncate">{style.label}</span>
</button>
{/each}
</div>
{/if}
</div>
</div>

<!-- Corner radius — rounded-rect only -->
<!-- 🔍 SEARCH: "pdf shape corner radius" | "rounded-rect radius row" -->
{#if isRoundedRect}
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Radius</span>
<input type="range" min="0" max="50" class="flex-1 min-w-0 popup-slider" style="--pct:{Math.min(100, (controller.shapeCornerRadius / 50) * 100)}%" value={controller.shapeCornerRadius} oninput={(e) => setCornerRadius(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="0" max="50" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.shapeCornerRadius} onchange={(e) => setCornerRadius(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>
{/if}

<!-- Polygon sides + mode -->
{#if isPolygon}
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Sides</span>
<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={polygonSides} onchange={(e) => { setPolygonSides(Number((e.target as HTMLSelectElement).value)); polygonSides = controller.shapePolygonSides; }}>
{#each POLYGON_SIDE_PRESETS as s}
<option value={s}>{s}</option>
{/each}
</select>
<input type="number" min="3" max="36" class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={polygonSides} onchange={(e) => { setPolygonSides(Number((e.target as HTMLInputElement).value)); polygonSides = controller.shapePolygonSides; }} />
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Mode</span>
<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={polygonMode} onchange={(e) => { polygonMode = (e.target as HTMLSelectElement).value as PolygonMode; }}>
<option value="regular">Regular</option>
<option value="free">Free</option>
</select>
</div>
{/if}
</div>
{/snippet}

{#snippet palettes(editMode, draftPreset, enterPresetModeIfNeeded)}
<ColorMiniPalette title="Border color" storageKey="pdf-shape-stroke-colors"
currentColor={controller.shapeStrokeColor} allowTransparent={false}
open={strokePaletteOpen} anchorRect={strokePaletteAnchor} zIndex={750}
onchange={(c) => { setStrokeColor(c, editMode, draftPreset, enterPresetModeIfNeeded); strokePaletteOpen = false; }}
onclose={() => { strokePaletteOpen = false; }}
/>
<ColorMiniPalette title="Fill color" storageKey="pdf-shape-fill-colors"
currentColor={controller.shapeFillColor} allowTransparent={true}
open={fillPaletteOpen} anchorRect={fillPaletteAnchor} zIndex={750}
onchange={(c) => { setFillColor(c, editMode, draftPreset, enterPresetModeIfNeeded); fillPaletteOpen = false; }}
onclose={() => { fillPaletteOpen = false; }}
/>
{/snippet}
</StylePopupShell>

<style>
/* 🔍 SEARCH: "pdf shape popup slider css" | "popup-slider styles" */
:global(.popup-slider[type='range']) {
height: 14px; appearance: none; -webkit-appearance: none;
--thumb-size: 11px; --track-h: 3px; --clr: #1e90e6; --bg: #dfe6eb;
background: linear-gradient(90deg, var(--clr) 0%, var(--clr) var(--pct), var(--bg) var(--pct), var(--bg) 100%)
no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
border-radius: 9999px;
}
:global(.popup-slider[type='range']::-webkit-slider-runnable-track) { height: var(--track-h); border-radius: 9999px; background: transparent; }
:global(.popup-slider[type='range']::-webkit-slider-thumb) {
appearance: none; -webkit-appearance: none;
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none; margin-top: -4px;
}
:global(.popup-slider[type='range']::-moz-range-track) { height: var(--track-h); border-radius: 9999px; background: var(--bg); }
:global(.popup-slider[type='range']::-moz-range-progress) { height: var(--track-h); border-radius: 9999px; background: var(--clr); }
:global(.popup-slider[type='range']::-moz-range-thumb) {
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none;
}
:global(.ratio-slider[type='range']) { --clr: #1e90e6; --bg: #f59e0b; }
:global(input.no-spin[type='number']::-webkit-outer-spin-button),
:global(input.no-spin[type='number']::-webkit-inner-spin-button) { -webkit-appearance: none; margin: 0; }
:global(input.no-spin[type='number']) { -moz-appearance: textfield; appearance: textfield; }
.fill-swatch-transparent {
background-color: #ffffff;
background-image: linear-gradient(45deg, #d1d5db 25%, transparent 25%), linear-gradient(-45deg, #d1d5db 25%, transparent 25%),
linear-gradient(45deg, transparent 75%, #d1d5db 75%), linear-gradient(-45deg, transparent 75%, #d1d5db 75%);
background-size: 8px 8px; background-position: 0 0, 0 4px, 4px -4px, -4px 0;
}
</style>
