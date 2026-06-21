<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/style-line.svelte
PURPOSE: Line / dash-line style popup — uses StylePopupShell for shared boilerplate.
CRITICAL:
  1) Shell owns drag, header, PdfPresetRow, edit-mode state, Cancel/Save footer.
  2) This file owns: palette state, line-style state.
  3) Edit mode: controls dual-write to controller AND draftPreset.appearance fields.
====================================================================
-->
<script lang="ts">
import StylePopupShell from './style-popup-shell.svelte';
import ColorMiniPalette from '../color-mini-palette.svelte';
import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
import type { PdfPreset } from '../presets/pdf-preset-types';

type EditContext = { editMode: boolean; draftPreset: PdfPreset | null };

interface Props {
controller: PdfAnnotationController;
mode: 'line' | 'dash-line';
anchorRect?: DOMRect | null;
onclose: () => void;
}

let { controller, mode, anchorRect = null, onclose }: Props = $props();

// 🔍 SEARCH: "pdf dash-line default style"
// Boot dash-line with dashed style the first time popup opens.
$effect(() => {
if (mode !== 'dash-line') return;
if (controller.lineLineStyle !== 'solid') return;
controller.setLineStyle('dashed');
});

// 🕐 CHANGED: 2026-06-14 00:00 — match shape popup styles; remove dash-dot from line tool style list
// 🔍 SEARCH: "pdf line style options shared" - line style choices aligned with shape popup behavior
// Intent: keep list parity with shape popup while preserving legacy dash-dot data via normalization.
const LINE_STYLE_OPTIONS: { id: 'solid' | 'dashed' | 'dotted'; label: string; dasharray: string }[] = [
{ id: 'solid',  label: 'Solid',  dasharray: '' },
{ id: 'dashed', label: 'Dashed', dasharray: '6 3' },
{ id: 'dotted', label: 'Dotted', dasharray: '1 3' },
] as const;

const SHADOW_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

// ── Palette state ────────────────────────────────────────────────────────
let strokePaletteOpen = $state(false);
let strokePaletteAnchor = $state<{ left: number; bottom: number } | null>(null);
let strokeBtnEl = $state<HTMLButtonElement | null>(null);
let lineStyleMenuOpen = $state(false);

function openStrokePalette(): void {
if (!strokeBtnEl) return;
if (strokePaletteOpen) { strokePaletteOpen = false; return; }
lineStyleMenuOpen = false;
const r = strokeBtnEl.getBoundingClientRect();
strokePaletteAnchor = { left: r.left, bottom: r.bottom + 4 };
strokePaletteOpen = true;
}

// 🕐 CHANGED: 2026-06-14 00:00 — Esc closes stroke color picker first instead of closing style popup
// 🔍 SEARCH: "pdf line esc closes picker first" - intercept Escape while mini palette is open
// CRITICAL for next agent: capture listener is intentional so shell Escape handler does not close popup before palette closes.
// Intent: close internal popup UI first on Escape, then allow shell Escape to close the style popup.
$effect(() => {
if (typeof window === 'undefined') return;
const onGlobalKeydown = (event: KeyboardEvent) => {
if (event.key !== 'Escape') return;
if (!strokePaletteOpen && !lineStyleMenuOpen) return;
event.preventDefault();
event.stopPropagation();
event.stopImmediatePropagation?.();
if (strokePaletteOpen) {
strokePaletteOpen = false;
return;
}
lineStyleMenuOpen = false;
};
window.addEventListener('keydown', onGlobalKeydown, true);
return () => window.removeEventListener('keydown', onGlobalKeydown, true);
});

function normalizedLineStyle(style: 'solid' | 'dashed' | 'dash-dot' | 'dotted'): 'solid' | 'dashed' | 'dotted' {
return style === 'dash-dot' ? 'dashed' : style;
}

function linePreviewDasharray(styleId: 'solid' | 'dashed' | 'dotted'): string | undefined {
if (styleId === 'solid') return undefined;
return styleId === 'dotted' ? '1.5 3.5' : '8 4';
}

const activeLineStyle = $derived.by(() => normalizedLineStyle(controller.lineLineStyle as 'solid' | 'dashed' | 'dash-dot' | 'dotted'));
const activeLineStyleOption = $derived.by(() => LINE_STYLE_OPTIONS.find((s) => s.id === activeLineStyle) ?? LINE_STYLE_OPTIONS[0]);
function setShadowCell(cell: number, enabled: boolean): void {
controller.setLineShadowCell(enabled ? cell : 4);
controller.setLineShadowEnabled(enabled && cell !== 4);
}

// ── Edit mode dual-write helpers ─────────────────────────────────────────
// 🕐 CHANGED: 2026-06-12 00:00 — dual-write: controller + draftPreset.appearance
// 🔍 SEARCH: "pdf line style 2-mode" - controls write both controller and draftPreset when editMode
// CRITICAL for next agent: call onPresetChange() first in every setter so auto-enter Preset Mode fires before dual-write.
// 🔍 SEARCH: "pdf line first-change dual-write" - resolve fresh edit context after auto-enter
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
function setLineStyle(v: 'solid' | 'dashed' | 'dotted', editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setLineStyle(v);
if (target.editMode && target.draftPreset?.appearance) target.draftPreset.appearance.strokeStyle = v;
}

// 🔍 SEARCH: "pdf line controller appearance" - live tile thumbnail from controller state
// 🕐 CHANGED: 2026-06-13 00:00 — passed to shell so active tile updates on every control change
function getControllerAppearance() {
return {
  strokeColor: controller.lineStrokeColor,
  fillColor: controller.lineFillEnabled ? controller.lineFillColor : '#00000000',
  strokeWidth: controller.lineStrokeWidth,
  strokeStyle: normalizedLineStyle(controller.lineLineStyle as 'solid' | 'dashed' | 'dash-dot' | 'dotted'),
  opacity: controller.lineOpacity / 100,
};
}
</script>

<!-- 🕐 CHANGED: 2026-06-14 00:00 — line popup width aligned with shape popup -->
<!-- 🔍 SEARCH: "pdf line popup width parity" - keep line style popup same width as rectangle popup -->
<!-- Intent: UI parity between line and shape style popups to keep tool-switch layout stable. -->
<!-- 🔍 SEARCH: "pdf line style popup" - line style popup using shared shell -->
<StylePopupShell
title={mode === 'dash-line' ? 'Dash Line Style' : 'Line Style'}
editTitle={mode === 'dash-line' ? 'Edit Dash-Line Preset' : 'Edit Line Preset'}
activeTool="line"
{controller}
{anchorRect}
defaultWidth={248}
{getControllerAppearance}
hasSelection={controller.selectedIds.length > 0}
{onclose}
>
{#snippet children(editMode, draftPreset, enterPresetModeIfNeeded)}
<div class="text-sm font-semibold text-base-content/85 mb-1.5 -mx-3 px-3 py-1 bg-base-200">Look</div>
<!-- 🕐 CHANGED: 2026-06-14 00:00 — line Look tiles resized to 1.6:1 (width:height) while preserving height -->
<!-- 🔍 SEARCH: "pdf line look tile ratio" - color/type/shadow tiles keep h-10 and use 64px width -->
<!-- Intent: match requested wider tile proportion without changing icon/tile vertical size. -->
<div class="grid grid-cols-3 gap-2 mb-2">
<div class="text-center relative">
<div class="text-[11px] opacity-75 mb-1">Color</div>
<button bind:this={strokeBtnEl} class="w-[64px] max-w-full mx-auto h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openStrokePalette} aria-label="Color">
<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
<line x1="4" y1="18" x2="20" y2="6" stroke={controller.lineStrokeColor} stroke-width="3" stroke-linecap={controller.lineCap === 'round' ? 'round' : 'butt'} />
</svg>
</button>
</div>
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Cap</div>
<div class="h-10 w-[64px] max-w-full mx-auto flex flex-col justify-center gap-1">
<button type="button" class="w-full h-[18px] text-[10px] rounded-[3px] px-1 leading-none {controller.lineCap === 'round' ? 'bg-primary text-primary-content' : 'bg-base-200 text-base-content/70 hover:bg-base-300'}" onclick={() => controller.setLineCap('round')}>Round</button>
<button type="button" class="w-full h-[18px] text-[10px] rounded-[3px] px-1 leading-none {controller.lineCap === 'flat' ? 'bg-primary text-primary-content' : 'bg-base-200 text-base-content/70 hover:bg-base-300'}" onclick={() => controller.setLineCap('flat')}>Flat</button>
</div>
</div>
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Shadow</div>
<div class="h-10 w-[64px] max-w-full mx-auto rounded border border-base-content/20 bg-base-200 grid grid-cols-3 grid-rows-3 p-1 gap-[2px]">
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
<input type="range" min="1" max="40" step="0.5" class="line-popup-slider flex-1 min-w-0" style="--pct:{Math.max(0, Math.min(100, ((controller.lineStrokeWidth - 1) / 39) * 100))}%" value={controller.lineStrokeWidth} oninput={(e) => setStrokeWidth(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="1" max="40" step="0.5" class="input input-xs w-10 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.lineStrokeWidth} oninput={(e) => setStrokeWidth(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
<input type="range" min="0" max="100" class="line-popup-slider flex-1 min-w-0" style="--pct:{controller.lineOpacity}%" value={controller.lineOpacity} oninput={(e) => setOpacity(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
<input type="number" min="0" max="100" class="input input-xs w-10 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.lineOpacity} oninput={(e) => setOpacity(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)} />
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
<!-- 🕐 CHANGED: 2026-06-14 00:00 — line popup style control now matches shape popup custom dropdown -->
<!-- 🔍 SEARCH: "pdf line style dropdown custom" - use dash preview menu parity with shape popup -->
<!-- Intent: visual/interaction parity with shape popup style selector and compact style previews. -->
<div class="flex-1 min-w-0 flex justify-start relative">
<button class="line-style-toggle w-full h-6 border border-base-300 rounded-[4px] text-[10px] bg-base-100 px-1.5 outline-none flex items-center relative" onclick={() => { lineStyleMenuOpen = !lineStyleMenuOpen; strokePaletteOpen = false; }}>
<div class="flex items-center gap-1 w-full overflow-hidden">
<svg class="h-3.5 w-[70%] shrink-0 text-base-content/90" viewBox="0 0 100 10" fill="none" aria-hidden="true">
<line x1="1" y1="5" x2="99" y2="5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray={linePreviewDasharray(activeLineStyle)} />
</svg>
<span class="flex-1 text-left truncate">{activeLineStyleOption.label}</span>
</div>
</button>
{#if lineStyleMenuOpen}
<div class="line-style-menu absolute top-full left-0 z-[100] w-[170px] mt-1 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 flex flex-col">
{#each LINE_STYLE_OPTIONS as style}
<button class="flex items-center gap-2 w-full px-2 py-1 text-[10px] text-left cursor-pointer fu-list-row-focus {activeLineStyle === style.id ? 'fu-list-row-selected' : 'fu-list-row-hover'}" onclick={() => { setLineStyle(style.id, editMode, draftPreset, enterPresetModeIfNeeded); lineStyleMenuOpen = false; }}>
<svg class="h-3.5 w-[70%] shrink-0 text-base-content/90" viewBox="0 0 100 10" fill="none" aria-hidden="true">
<line x1="1" y1="5" x2="99" y2="5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray={linePreviewDasharray(style.id)} />
</svg>
<span class="flex-1 text-left truncate">{style.label}</span>
</button>
{/each}
</div>
{/if}
</div>
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Length</span>
<input type="number" min="0" max="99999" class="input input-xs flex-1 text-center no-spin border-none rounded-[4px] bg-base-100 px-1 text-[11px]" value={controller.lineLengthPx} oninput={(e) => controller.setLineLengthPx(Number((e.target as HTMLInputElement).value))} />
<span class="w-7 shrink-0 text-[10px] text-center opacity-60">px</span>
</div>
<div class="flex items-center gap-1 mt-1.5">
<span class="text-[11px] opacity-80 w-10 shrink-0">Radius</span>
<input type="range" min="0" max="200" class="line-popup-slider flex-1 min-w-0" style="--pct:{Math.max(0, Math.min(100, (controller.lineRadiusPx / 200) * 100))}%" value={controller.lineRadiusPx} oninput={(e) => controller.setLineRadiusPx(Number((e.target as HTMLInputElement).value))} />
<input type="number" min="0" max="200" class="input input-xs w-10 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.lineRadiusPx} oninput={(e) => controller.setLineRadiusPx(Number((e.target as HTMLInputElement).value))} />
</div>

<!-- � SEARCH: "pdf line snap section" - snap on/off toggle row -->
<div class="flex items-center gap-1 mt-1.5">
  <span class="text-[11px] opacity-80 flex-1">Snapping</span>
  <input type="checkbox" class="toggle toggle-primary toggle-sm" checked={controller.lineSnapEnabled} onchange={(e) => controller.setLineSnapEnabled((e.target as HTMLInputElement).checked)} />
</div>
{/snippet}

{#snippet palettes(editMode, draftPreset, enterPresetModeIfNeeded)}
<ColorMiniPalette title="Line color" storageKey="pdf-line-stroke-colors"
currentColor={controller.lineStrokeColor} allowTransparent={false}
open={strokePaletteOpen} anchorRect={strokePaletteAnchor} zIndex={750}
onchange={(c) => { setStrokeColor(c, editMode, draftPreset, enterPresetModeIfNeeded); strokePaletteOpen = false; }}
onclose={() => { strokePaletteOpen = false; }}
/>
{/snippet}
</StylePopupShell>

<style>
:global(.line-popup-slider[type='range']) {
height: 14px; appearance: none; -webkit-appearance: none;
--thumb-size: 11px; --track-h: 3px; --clr: #1e90e6; --bg: #dfe6eb;
background: linear-gradient(90deg, var(--clr) 0%, var(--clr) var(--pct), var(--bg) var(--pct), var(--bg) 100%)
no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
border-radius: 9999px;
}
:global(.line-popup-slider[type='range']::-webkit-slider-runnable-track) { height: var(--track-h); border-radius: 9999px; background: transparent; }
:global(.line-popup-slider[type='range']::-webkit-slider-thumb) {
appearance: none; -webkit-appearance: none;
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none; margin-top: -4px;
}
:global(.line-popup-slider[type='range']::-moz-range-track) { height: var(--track-h); border-radius: 9999px; background: var(--bg); }
:global(.line-popup-slider[type='range']::-moz-range-progress) { height: var(--track-h); border-radius: 9999px; background: var(--clr); }
:global(.line-popup-slider[type='range']::-moz-range-thumb) {
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none;
}
:global(input.no-spin[type='number']::-webkit-outer-spin-button),
:global(input.no-spin[type='number']::-webkit-inner-spin-button) { -webkit-appearance: none; margin: 0; }
:global(input.no-spin[type='number']) { -moz-appearance: textfield; appearance: textfield; }
</style>
