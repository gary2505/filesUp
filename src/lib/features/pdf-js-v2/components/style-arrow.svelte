<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/style-arrow.svelte
PURPOSE: Arrow style popup — uses StylePopupShell for shared boilerplate.
CRITICAL:
  1) Shell owns drag, header, PdfPresetRow, edit-mode state, Cancel/Save footer.
  2) This file owns: palette state, arrow-style controls.
  3) Edit mode: controls dual-write to controller AND draftPreset.appearance fields.
====================================================================
-->
<script lang="ts">
import StylePopupShell from './style-popup-shell.svelte';
import ColorMiniPalette from '../color-mini-palette.svelte';
import { isTransparentColor } from './pdf-style-utils';
import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
import type { PdfPreset } from '../presets/pdf-preset-types';

type EditContext = { editMode: boolean; draftPreset: PdfPreset | null };

interface Props {
controller: PdfAnnotationController;
anchorRect?: DOMRect | null;
onclose: () => void;
}

let { controller, anchorRect = null, onclose }: Props = $props();

const LINE_STYLE_OPTIONS = [
{ id: 'solid',    label: 'Solid' },
{ id: 'dashed',   label: 'Dashed' },
{ id: 'dash-dot', label: 'Dash·Dot' },
{ id: 'dotted',   label: 'Dotted' },
] as const;

const SHADOW_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

const ARROW_PRESETS = [
{ id: 'red-arrow',        label: '▶ Red' },
{ id: 'blue-double-arrow', label: '⟺ Blue' },
{ id: 'green-dot-tail',   label: '● Green' },
] as const;

// ── Palette state ────────────────────────────────────────────────────────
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
function setShadowCell(cell: number, enabled: boolean): void {
controller.setLineShadowCell(enabled ? cell : 4);
controller.setLineShadowEnabled(enabled && cell !== 4);
}

// ── Edit mode dual-write helpers ─────────────────────────────────────────
// 🕐 CHANGED: 2026-06-12 00:00 — dual-write: controller + draftPreset.appearance
// 🔍 SEARCH: "pdf arrow style 2-mode" - controls write both controller and draftPreset when editMode
// CRITICAL for next agent: call onPresetChange() first in every setter so auto-enter Preset Mode fires before dual-write.
// 🔍 SEARCH: "pdf arrow first-change dual-write" - resolve fresh edit context after auto-enter
// CRITICAL for next agent: snippet params are stale in the same event; always resolve from callback return.
function resolveEditTarget(editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): EditContext {
const ensured = onPresetChange?.();
return {
editMode: editMode || !!ensured?.editMode,
draftPreset: draft ?? ensured?.draftPreset ?? null,
};
}

function setStrokeColor(v: string, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setLineStrokeColor(v);
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeColor = v;
}
function setFillColor(v: string, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setLineFillColor(v);
controller.setLineFillEnabled(!isTransparentColor(v));
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.fillColor = v;
}
function setStrokeWidth(v: number, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setLineStrokeWidth(v);
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeWidth = v;
}
function setOpacity(v: number, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setLineOpacity(v);
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.opacity = v / 100;
}
function setLineStyle(v: 'solid' | 'dashed' | 'dash-dot' | 'dotted', editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setLineStyle(v);
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeStyle = v;
}

// 🔍 SEARCH: "pdf arrow controller appearance" - live tile thumbnail from controller state
// 🕐 CHANGED: 2026-06-13 00:00 — passed to shell so active tile updates on every control change
function getControllerAppearance() {
return {
  strokeColor: controller.lineStrokeColor,
  fillColor: controller.lineFillEnabled ? controller.lineFillColor : '#00000000',
  strokeWidth: controller.lineStrokeWidth,
  strokeStyle: controller.lineLineStyle as 'solid' | 'dashed' | 'dash-dot' | 'dotted',
  opacity: controller.lineOpacity / 100,
};
}
</script>

<!-- 🔍 SEARCH: "pdf arrow style popup" - arrow style popup using shared shell -->
<StylePopupShell
title="Arrow Style"
editTitle="Edit Arrow Preset"
activeTool="arrow"
{controller}
{anchorRect}
defaultWidth={249}
{getControllerAppearance}
hasSelection={controller.selectedIds.length > 0}
{onclose}
>
{#snippet children(editMode, draftPreset, enterPresetModeIfNeeded)}
<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Look</div>
<div class="grid grid-cols-4 gap-2 mb-2">
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Color</div>
<button bind:this={strokeBtnEl} class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Color">
<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
<line x1="4" y1="18" x2="20" y2="6" stroke={controller.lineStrokeColor} stroke-width="3" stroke-linecap="round" />
<polyline points="14,6 20,6 20,12" fill={controller.lineStrokeColor} stroke={controller.lineStrokeColor} stroke-width="2" stroke-linejoin="round" />
</svg>
</button>
</div>
<div class="text-center relative">
<label class="absolute -top-1 -left-1 z-10 cursor-pointer" title="Enable fill">
<input type="checkbox" class="checkbox checkbox-xs border-success" style="--chkbg: white; --chkfg: green;"
checked={controller.lineFillEnabled}
onchange={(e) => controller.setLineFillEnabled((e.target as HTMLInputElement).checked)}
onpointerdown={(e) => e.stopPropagation()} aria-label="Fill enabled" />
</label>
<div class="text-[11px] opacity-75 mb-1">Fill</div>
<button bind:this={fillBtnEl} class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center transition-opacity {controller.lineFillEnabled ? '' : 'opacity-40'}" onclick={openFillPalette} aria-label="Fill color">
<div class="w-5 h-5 rounded-sm border border-neutral/40 {isTransparentColor(controller.lineFillColor) ? 'fill-swatch-transparent' : ''}" style="{isTransparentColor(controller.lineFillColor) ? '' : `background:${controller.lineFillColor};`}"></div>
</button>
</div>
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Head</div>
<select class="w-full h-10 text-[11px] border border-base-300 rounded-[4px] bg-base-100 px-1 outline-none" value={controller.arrowPreset} onchange={(e) => controller.setArrowPreset((e.target as HTMLSelectElement).value as 'red-arrow' | 'blue-double-arrow' | 'green-dot-tail')}>
{#each ARROW_PRESETS as p}
<option value={p.id}>{p.label}</option>
{/each}
</select>
</div>
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Shadow</div>
<div class="h-10 rounded border border-base-content/20 bg-base-200 grid grid-cols-3 grid-rows-3 p-1 gap-[2px]">
{#each SHADOW_CELLS as cell}
<label class="w-full h-full rounded-[2px] border border-base-content/10 bg-base-100 hover:bg-base-300 cursor-pointer flex items-center justify-center">
<input type="checkbox" class="sr-only"
checked={controller.lineShadowCell === cell}
onchange={(e) => setShadowCell(cell, (e.target as HTMLInputElement).checked)}
aria-label={`Shadow cell ${cell + 1}`} />
<div class="w-2 h-2 rounded-[1px] transition-colors {controller.lineShadowCell === cell && controller.lineShadowEnabled && cell !== 4 ? 'bg-primary shadow shadow-primary/40' : 'bg-base-content/20'}"></div>
</label>
{/each}
</div>
</div>
</div>

<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Properties</div>

<div class="flex items-center gap-1">
<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
<input type="range" min="1" max="40" step="0.5" class="arrow-popup-slider flex-1 min-w-0" style="--pct:{Math.max(0, Math.min(100, ((controller.lineStrokeWidth - 1) / 39) * 100))}%" value={controller.lineStrokeWidth} oninput={(e) => setStrokeWidth(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="1" max="40" step="0.5" class="input input-xs w-10 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.lineStrokeWidth} oninput={(e) => setStrokeWidth(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
<input type="range" min="0" max="100" class="arrow-popup-slider flex-1 min-w-0" style="--pct:{controller.lineOpacity}%" value={controller.lineOpacity} oninput={(e) => setOpacity(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="0" max="100" class="input input-xs w-10 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.lineOpacity} oninput={(e) => setOpacity(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
<select class="h-6 flex-1 text-[11px] border-none rounded-[4px] bg-base-100 px-1 outline-none" value={controller.lineLineStyle} onchange={(e) => setLineStyle((e.target as HTMLSelectElement).value as 'solid' | 'dashed' | 'dash-dot' | 'dotted', editMode, draftPreset, enterPresetModeIfNeeded)}>
{#each LINE_STYLE_OPTIONS as option}
<option value={option.id}>{option.label}</option>
{/each}
</select>
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Length</span>
<input type="number" min="1" max="99999" class="input input-xs flex-1 text-center no-spin border-none rounded-[4px] bg-base-100 px-1 text-[11px]" value={controller.lineLengthPx} oninput={(e) => controller.setLineLengthPx(Number((e.target as HTMLInputElement).value))} />
<span class="w-7 shrink-0 text-[10px] text-center opacity-60">px</span>
</div>
{/snippet}

{#snippet palettes(editMode, draftPreset, enterPresetModeIfNeeded)}
<ColorMiniPalette title="Arrow color" storageKey="pdf-arrow-stroke-colors"
currentColor={controller.lineStrokeColor} allowTransparent={false}
open={strokePaletteOpen} anchorRect={strokePaletteAnchor} zIndex={750}
onchange={(c) => { setStrokeColor(c, editMode, draftPreset, enterPresetModeIfNeeded); strokePaletteOpen = false; }}
onclose={() => { strokePaletteOpen = false; }}
/>
<ColorMiniPalette title="Arrow fill color" storageKey="pdf-arrow-fill-colors"
currentColor={controller.lineFillColor} allowTransparent={true}
open={fillPaletteOpen} anchorRect={fillPaletteAnchor} zIndex={750}
onchange={(c) => { setFillColor(c, editMode, draftPreset, enterPresetModeIfNeeded); fillPaletteOpen = false; }}
onclose={() => { fillPaletteOpen = false; }}
/>
{/snippet}
</StylePopupShell>

<style>
:global(.arrow-popup-slider[type='range']) {
height: 14px; appearance: none; -webkit-appearance: none;
--thumb-size: 11px; --track-h: 3px; --clr: #1e90e6; --bg: #dfe6eb;
background: linear-gradient(90deg, var(--clr) 0%, var(--clr) var(--pct), var(--bg) var(--pct), var(--bg) 100%)
no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
border-radius: 9999px;
}
:global(.arrow-popup-slider[type='range']::-webkit-slider-runnable-track) { height: var(--track-h); border-radius: 9999px; background: transparent; }
:global(.arrow-popup-slider[type='range']::-webkit-slider-thumb) {
appearance: none; -webkit-appearance: none;
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none; margin-top: -4px;
}
:global(.arrow-popup-slider[type='range']::-moz-range-track) { height: var(--track-h); border-radius: 9999px; background: var(--bg); }
:global(.arrow-popup-slider[type='range']::-moz-range-progress) { height: var(--track-h); border-radius: 9999px; background: var(--clr); }
:global(.arrow-popup-slider[type='range']::-moz-range-thumb) {
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none;
}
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
