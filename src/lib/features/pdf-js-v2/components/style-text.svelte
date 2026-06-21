<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/style-text.svelte
PURPOSE: Text style popup — uses StylePopupShell for drag/position/header/edit-state/footer.
CRITICAL:
  1) Controller stays source of truth for all text style state.
  2) Shell owns drag, header, PdfPresetRow, edit-mode state, Cancel/Save footer.
  3) This file owns: palette state, font-dropdown state.
  4) Edit mode: controls dual-write to controller AND draftPreset.text fields.
====================================================================
-->
<script lang="ts">
import StylePopupShell from './style-popup-shell.svelte';
import ColorMiniPalette from '../color-mini-palette.svelte';
import { isTransparentColor } from './pdf-style-utils';
import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
import type { PdfPreset } from '../presets/pdf-preset-types';
import { loadFontFavorites, saveFontFavorites, allFontsForOs, defaultFavoritesForOs, currentOsKey } from '../services/font-favorites';

type EditContext = { editMode: boolean; draftPreset: PdfPreset | null };

interface Props {
controller: PdfAnnotationController;
anchorRect?: DOMRect | null;
isTextToolActive?: boolean;
onclose: () => void;
}

let {
controller,
anchorRect = null,
isTextToolActive = false,
onclose,
}: Props = $props();

// ── Font favorites ───────────────────────────────────────────────────────
const INITIAL_POPULAR_FONTS = defaultFavoritesForOs(currentOsKey());
let allFontsLoaded = $state(false);
let ALL_TEXT_FONTS: string[] = $state([]);
let popularTextFonts = $state<string[]>([...INITIAL_POPULAR_FONTS].sort((a, b) => a.localeCompare(b)));

// 🔍 SEARCH: "pdf font popular persist"
function savePopularFonts(list: string[]): void { saveFontFavorites(list); }
void loadFontFavorites().then((list) => {
popularTextFonts = [...list].sort((a, b) => a.localeCompare(b));
}).catch(() => { /* keep defaults */ });

// ── Font dropdown state ──────────────────────────────────────────────────
let fontDropdownContainerEl = $state<HTMLDivElement | null>(null);
let textFontTab = $state<'popular' | 'all'>('popular');
let textFontDropdownOpen = $state(false);
let textFontActiveIndex = $state(-1);

const visibleTextFonts = $derived.by(() => textFontTab === 'popular' ? popularTextFonts : ALL_TEXT_FONTS);

function selectedTextFontIndex(): number { return visibleTextFonts.indexOf(controller.textFontFamily); }
function clampTextFontIndex(index: number): number {
if (visibleTextFonts.length <= 0) return -1;
return Math.max(0, Math.min(visibleTextFonts.length - 1, index));
}

// 🔍 SEARCH: "pdf text font active row focus"
function focusTextFontRow(index: number): void {
if (!textFontDropdownOpen || index < 0) return;
const row = fontDropdownContainerEl?.querySelector<HTMLButtonElement>(`[data-font-row="${index}"]`);
if (!row) return;
row.focus({ preventScroll: true });
row.scrollIntoView({ block: 'nearest' });
}

function closeTextFontDropdown(): void { textFontDropdownOpen = false; textFontActiveIndex = -1; }
function primeTextFontDropdownFocus(): void {
const selectedIdx = selectedTextFontIndex();
textFontActiveIndex = clampTextFontIndex(selectedIdx >= 0 ? selectedIdx : 0);
requestAnimationFrame(() => focusTextFontRow(textFontActiveIndex));
}
function openTextFontDropdown(): void { textFontDropdownOpen = true; primeTextFontDropdownFocus(); }
function setTextFontTab(tab: 'popular' | 'all'): void {
textFontTab = tab;
requestAnimationFrame(() => {
if (!textFontDropdownOpen) return;
const selectedIdx = selectedTextFontIndex();
textFontActiveIndex = clampTextFontIndex(selectedIdx >= 0 ? selectedIdx : textFontActiveIndex >= 0 ? textFontActiveIndex : 0);
focusTextFontRow(textFontActiveIndex);
});
}
function toggleTextFontDropdown(): void { if (textFontDropdownOpen) closeTextFontDropdown(); else openTextFontDropdown(); }

$effect(() => {
if (textFontTab === 'all' && !allFontsLoaded) {
allFontsLoaded = true;
ALL_TEXT_FONTS = allFontsForOs(currentOsKey());
}
});

$effect(() => {
if (!textFontDropdownOpen) return;
if (visibleTextFonts.length <= 0) { textFontActiveIndex = -1; return; }
const selectedIdx = selectedTextFontIndex();
const nextBase = selectedIdx >= 0 ? selectedIdx : (textFontActiveIndex >= 0 ? textFontActiveIndex : 0);
textFontActiveIndex = clampTextFontIndex(nextBase);
});

// 🔍 SEARCH: "pdf text font dropdown close guard"
$effect(() => {
if (!textFontDropdownOpen) return;
function onPointerDown(e: PointerEvent): void {
if ((e.target as HTMLElement).closest('.pdf-text-font-dropdown')) return;
closeTextFontDropdown();
}
function onKeyDown(e: KeyboardEvent): void {
if (e.key === 'Escape') {
e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
closeTextFontDropdown(); return;
}
if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && visibleTextFonts.length > 0) {
e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
const dir = e.key === 'ArrowDown' ? 1 : -1;
const base = textFontActiveIndex >= 0 ? textFontActiveIndex : (selectedTextFontIndex() >= 0 ? selectedTextFontIndex() : 0);
const nextIdx = clampTextFontIndex(base + dir);
const nextFont = visibleTextFonts[nextIdx];
if (!nextFont) return;
chooseTextFont(nextFont, { close: false, focusRow: true, rowIndex: nextIdx }); return;
}
if ((e.key === 'Home' || e.key === 'End') && visibleTextFonts.length > 0) {
e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
const nextIdx = e.key === 'Home' ? 0 : visibleTextFonts.length - 1;
const nextFont = visibleTextFonts[nextIdx];
if (!nextFont) return;
chooseTextFont(nextFont, { close: false, focusRow: true, rowIndex: nextIdx });
}
}
window.addEventListener('pointerdown', onPointerDown, true);
window.addEventListener('keydown', onKeyDown, true);
return () => {
window.removeEventListener('pointerdown', onPointerDown, true);
window.removeEventListener('keydown', onKeyDown, true);
};
});

function chooseTextFont(font: string, options?: { close?: boolean; focusRow?: boolean; rowIndex?: number }): void {
controller.setTextFontFamily(font);
const idx = options?.rowIndex ?? visibleTextFonts.indexOf(font);
textFontActiveIndex = clampTextFontIndex(idx);
if (options?.close) { closeTextFontDropdown(); return; }
textFontDropdownOpen = true;
if (options?.focusRow !== false) requestAnimationFrame(() => focusTextFontRow(textFontActiveIndex));
}

// 🔍 SEARCH: "pdf font toggle popular"
function toggleFontPopular(font: string, e: MouseEvent): void {
e.stopPropagation();
const updated = popularTextFonts.includes(font)
? popularTextFonts.filter(f => f !== font)
: [...popularTextFonts, font];
const sorted = [...updated].sort((a, b) => a.localeCompare(b));
popularTextFonts = sorted;
savePopularFonts(sorted);
}

// ── Palette state ────────────────────────────────────────────────────────
let textFillPaletteOpen = $state(false);
let textFillPaletteAnchor = $state<{ left: number; bottom: number } | null>(null);
let textFillBtnEl = $state<HTMLButtonElement | null>(null);
let textStrokePaletteOpen = $state(false);
let textStrokePaletteAnchor = $state<{ left: number; bottom: number } | null>(null);
let textStrokeBtnEl = $state<HTMLButtonElement | null>(null);
let textBgPaletteOpen = $state(false);
let textBgPaletteAnchor = $state<{ left: number; bottom: number } | null>(null);
let textBgBtnEl = $state<HTMLButtonElement | null>(null);

function openPaletteFromButton(btn: HTMLButtonElement | null): { left: number; bottom: number } | null {
if (!btn) return null;
const r = btn.getBoundingClientRect();
return { left: r.left, bottom: r.bottom + 4 };
}
function openTextFillPalette(): void {
textStrokePaletteOpen = false; textBgPaletteOpen = false;
textFillPaletteAnchor = openPaletteFromButton(textFillBtnEl);
textFillPaletteOpen = !textFillPaletteOpen;
}
function openTextStrokePalette(): void {
textFillPaletteOpen = false; textBgPaletteOpen = false;
textStrokePaletteAnchor = openPaletteFromButton(textStrokeBtnEl);
textStrokePaletteOpen = !textStrokePaletteOpen;
}
function openTextBgPalette(): void {
textFillPaletteOpen = false; textStrokePaletteOpen = false;
textBgPaletteAnchor = openPaletteFromButton(textBgBtnEl);
textBgPaletteOpen = !textBgPaletteOpen;
}

// ── Edit mode dual-write helpers ─────────────────────────────────────────
// 🕐 CHANGED: 2026-06-12 00:00 — dual-write helpers for edit mode
// 🔍 SEARCH: "pdf text style 2-mode" - each setter writes controller AND draftPreset when editMode
// CRITICAL for next agent: call onPresetChange() first in every setter so auto-enter Preset Mode fires before dual-write.
// 🔍 SEARCH: "pdf text first-change dual-write" - resolve fresh edit context after auto-enter
// CRITICAL for next agent: snippet params are stale in the same event; always resolve from callback return.
function resolveEditTarget(editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): EditContext {
const ensured = onPresetChange?.();
return {
editMode: editMode || !!ensured?.editMode,
draftPreset: draft ?? ensured?.draftPreset ?? null,
};
}

function setFontSize(v: number, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setTextFontSize(v);
if (target.editMode && target.draftPreset?.text) target.draftPreset.text.fontSize = v;
}
function setTextColor(v: string, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setTextColor(v);
if (target.editMode && target.draftPreset?.text) target.draftPreset.text.fontColor = v;
}
function setTextAlign(v: 'left' | 'center' | 'right' | 'justify', editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setTextAlign(v);
if (target.editMode && target.draftPreset?.text) target.draftPreset.text.align = v === 'justify' ? 'left' : v;
}
function setTextBold(v: boolean, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setTextBold(v);
if (target.editMode && target.draftPreset?.text) target.draftPreset.text.fontWeight = v ? 700 : 400;
}
function setTextItalic(v: boolean, editMode: boolean, draft: PdfPreset | null, onPresetChange?: () => EditContext): void {
const target = resolveEditTarget(editMode, draft, onPresetChange);
controller.setTextItalic(v);
if (target.editMode && target.draftPreset?.text) target.draftPreset.text.fontStyle = v ? 'italic' : 'normal';
}

const TEXT_FONT_MAX = 99;
</script>

<!-- 🔍 SEARCH: "pdf text style popup" - text style popup using shared shell -->
<StylePopupShell
title="Text Style"
editTitle="Edit Text Preset"
activeTool="text"
{controller}
{anchorRect}
defaultWidth={234}
hasSelection={controller.selectedIds.length > 0}
{onclose}
>
{#snippet children(editMode, draftPreset, enterPresetModeIfNeeded)}
<div class="space-y-3">
<!-- Look -->
<div>
<div class="text-sm font-semibold text-base-content/85 mb-1.5">Look</div>
<div class="grid grid-cols-3 gap-2">
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Color</div>
<button bind:this={textFillBtnEl} type="button" class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openTextFillPalette}>
{#if isTransparentColor(controller.textColor)}
<div class="w-5 h-5 rounded-sm border border-base-300 fill-swatch-transparent"></div>
{:else}
<div class="w-5 h-5 rounded-sm border border-base-300" style="background:{controller.textColor};"></div>
{/if}
</button>
</div>
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Outline</div>
<button bind:this={textStrokeBtnEl} type="button" class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openTextStrokePalette}>
{#if isTransparentColor(controller.textStrokeColor)}
<div class="w-5 h-5 rounded-sm border border-neutral/40 fill-swatch-transparent"></div>
{:else}
<div class="w-5 h-5 rounded-sm border-[5px]" style="border-color:{controller.textStrokeColor};"></div>
{/if}
</button>
</div>
<div class="text-center">
<div class="text-[11px] opacity-75 mb-1">Bg</div>
<button bind:this={textBgBtnEl} type="button" class="w-full h-10 rounded border border-base-300 bg-base-100 flex items-center justify-center" onclick={openTextBgPalette} aria-label="Text background color" title="Text background color">
<div class="w-5 h-5 rounded-sm border border-base-300 {isTransparentColor(controller.textFillColor) ? 'fill-swatch-transparent' : ''}" style="{isTransparentColor(controller.textFillColor) ? '' : `background:${controller.textFillColor};`}"></div>
</button>
</div>
</div>
</div>

<!-- Size -->
<div class="flex items-center gap-1">
<span class="text-[11px] opacity-75 w-9 shrink-0">Size</span>
<input
type="range" min="4" max={TEXT_FONT_MAX} step="1"
class="text-popup-slider flex-1 min-w-0"
style="--pct:{Math.max(0, Math.min(100, (controller.textFontSize / TEXT_FONT_MAX) * 100))}%"
value={controller.textFontSize}
oninput={(e) => setFontSize(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)}
/>
<input
type="number" min="4" max={TEXT_FONT_MAX}
class="input input-xs w-11 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
value={controller.textFontSize}
oninput={(e) => setFontSize(Number((e.target as HTMLInputElement).value), editMode, draftPreset, enterPresetModeIfNeeded)}
/>
</div>

<!-- B / I / U / S -->
<div class="flex items-center gap-1">
{#each [
{ label: 'B', active: controller.textBold,          toggle: () => setTextBold(!controller.textBold, editMode, draftPreset, enterPresetModeIfNeeded),       klass: 'font-bold' },
{ label: 'I', active: controller.textItalic,        toggle: () => setTextItalic(!controller.textItalic, editMode, draftPreset, enterPresetModeIfNeeded),   klass: 'italic' },
{ label: 'U', active: controller.textUnderline,     toggle: () => controller.setTextUnderline(!controller.textUnderline),         klass: 'underline' },
{ label: 'S', active: controller.textStrikethrough, toggle: () => controller.setTextStrikethrough(!controller.textStrikethrough), klass: 'line-through' },
] as t}
<button type="button" class="btn btn-xs flex-1 min-h-7 h-7 {t.active ? 'btn-primary' : 'btn-ghost'}" onclick={t.toggle}>
<span class={t.klass}>{t.label}</span>
</button>
{/each}
</div>

<!-- Align -->
<div class="flex items-center gap-1">
{#each [
{ id: 'left', icon: '≡' }, { id: 'center', icon: '≣' },
{ id: 'right', icon: '≡' }, { id: 'justify', icon: '☰' },
] as align}
<button
type="button"
class="btn btn-xs flex-1 min-h-7 h-7 {controller.textAlign === align.id ? 'btn-primary' : 'btn-ghost'}"
onclick={() => setTextAlign(align.id as 'left' | 'center' | 'right' | 'justify', editMode, draftPreset, enterPresetModeIfNeeded)}
title={`Align ${align.id}`}
>
<span class="text-sm w-full">{align.icon}</span>
</button>
{/each}
</div>

<!-- Font family dropdown -->
<!-- 🔍 SEARCH: "pdf text font dropdown" -->
<div class="space-y-1.5">
<div class="relative pdf-text-font-dropdown" bind:this={fontDropdownContainerEl}>
<button
type="button"
class="w-full h-9 px-3 rounded-[6px] border border-base-300 bg-base-100 flex items-center justify-between text-xs"
onclick={toggleTextFontDropdown}
>
<span class="truncate" style="font-family:{controller.textFontFamily};">{controller.textFontFamily}</span>
<span class="opacity-60">▾</span>
</button>
{#if textFontDropdownOpen}
<div class="absolute left-0 right-0 top-[calc(100%+6px)] z-[720] rounded-[6px] border border-base-300 bg-base-100 shadow-xl overflow-hidden">
<div class="grid grid-cols-2 bg-base-200/80 text-xs font-semibold">
<div class="h-9 flex items-center {textFontTab === 'popular' ? 'bg-base-100 text-primary border-b-2 border-primary' : 'text-base-content/60'}">
<button type="button" class="h-full flex-1 text-left px-2" onclick={() => setTextFontTab('popular')}>Popular</button>
<button type="button" class="h-full w-6 text-[10px] opacity-70 hover:opacity-100" onclick={(e) => { e.stopPropagation(); closeTextFontDropdown(); }} aria-label="Close">x</button>
</div>
<div class="h-9 flex items-center border-l border-base-300/60 {textFontTab === 'all' ? 'bg-base-100 text-primary border-b-2 border-primary' : 'text-base-content/60'}">
<button type="button" class="h-full flex-1 text-left px-2" onclick={() => setTextFontTab('all')}>All</button>
<button type="button" class="h-full w-6 text-[10px] opacity-70 hover:opacity-100" onclick={(e) => { e.stopPropagation(); closeTextFontDropdown(); }} aria-label="Close">x</button>
</div>
</div>
<div class="max-h-48 overflow-auto py-1">
{#each visibleTextFonts as font, idx}
<div class="w-full flex items-center hover:bg-base-200 {controller.textFontFamily === font ? 'bg-primary/10 text-primary' : textFontActiveIndex === idx ? 'bg-base-200/80 text-base-content' : ''}">
{#if textFontTab === 'all'}
<button
type="button"
class="flex-shrink-0 flex items-center justify-center w-8 self-stretch"
onclick={(e) => toggleFontPopular(font, e)}
aria-label={popularTextFonts.includes(font) ? 'Remove from Popular' : 'Add to Popular'}
>
<span class="w-4 h-4 rounded-full border-2 flex items-center justify-center {popularTextFonts.includes(font) ? 'border-primary bg-primary text-primary-content' : 'border-base-content/30'}">
{#if popularTextFonts.includes(font)}
<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
{/if}
</span>
</button>
{/if}
<button
type="button"
class="flex-1 px-3 py-1.5 text-left text-xs flex items-center justify-between min-w-0"
data-font-row={idx}
style="font-family:{font};"
onclick={() => { const target = enterPresetModeIfNeeded(); chooseTextFont(font, { close: false, focusRow: true, rowIndex: idx }); const nextDraft = draftPreset ?? target.draftPreset; if ((editMode || target.editMode) && nextDraft?.text) nextDraft.text.fontFamily = font; }}
onfocus={() => { textFontActiveIndex = idx; }}
>
<span class="truncate">{font}</span>
{#if controller.textFontFamily === font}<span class="shrink-0">✓</span>{/if}
</button>
</div>
{/each}
</div>
</div>
{/if}
</div>
</div>

<!-- Line height + Letter spacing -->
<!-- 🔍 SEARCH: "pdf text popup line letter always" -->
<div class="space-y-2 rounded-[6px] border border-base-300 bg-base-100 px-2 py-2">
<div class="flex items-center gap-1">
<span class="text-[11px] opacity-75 w-9 shrink-0">Line</span>
<select class="select select-xs flex-1 min-h-7 h-7" value={controller.textLineHeight} onchange={(e) => controller.setTextLineHeight(Number((e.target as HTMLSelectElement).value))}>
<option value="1">1x</option>
<option value="1.25">1.25x</option>
<option value="1.5">1.5x</option>
<option value="2">2x</option>
</select>
</div>
<div class="flex items-center gap-1">
<span class="text-[11px] opacity-75 w-9 shrink-0">Letter</span>
<input type="range" min="-2" max="20" step="0.5" class="text-popup-slider flex-1 min-w-0" style="--pct:{Math.max(0, Math.min(100, ((controller.textLetterSpacing + 2) / 22) * 100))}%" value={controller.textLetterSpacing} oninput={(e) => controller.setTextLetterSpacing(Number((e.target as HTMLInputElement).value))} />
<input type="number" min="-2" max="20" step="0.5" class="input input-xs w-11 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0" value={controller.textLetterSpacing} oninput={(e) => controller.setTextLetterSpacing(Number((e.target as HTMLInputElement).value))} />
</div>
</div>
</div>
{/snippet}

{#snippet palettes(editMode, draftPreset, enterPresetModeIfNeeded)}
<ColorMiniPalette
title="Text color" storageKey="pdf-text-fill-colors"
currentColor={controller.textColor} allowTransparent={true}
open={textFillPaletteOpen} anchorRect={textFillPaletteAnchor} zIndex={750}
onchange={(c) => { setTextColor(c, editMode, draftPreset, enterPresetModeIfNeeded); textFillPaletteOpen = false; }}
onclose={() => { textFillPaletteOpen = false; }}
/>
<ColorMiniPalette
title="Text outline color" storageKey="pdf-text-stroke-colors"
currentColor={controller.textStrokeColor} allowTransparent={true}
open={textStrokePaletteOpen} anchorRect={textStrokePaletteAnchor} zIndex={750}
onchange={(c) => { controller.setTextStrokeColor(c); textStrokePaletteOpen = false; }}
onclose={() => { textStrokePaletteOpen = false; }}
/>
<ColorMiniPalette
title="Text background color" storageKey="pdf-text-bg-colors"
currentColor={controller.textFillColor} allowTransparent={true}
open={textBgPaletteOpen} anchorRect={textBgPaletteAnchor} zIndex={750}
onchange={(c) => {
const target = enterPresetModeIfNeeded();
controller.setTextFillColor(c);
controller.setTextFillEnabled(!isTransparentColor(c));
// 🔍 SEARCH: "pdf text bg dual-write" - text background maps to preset appearance.fillColor
const nextDraft = draftPreset ?? target.draftPreset;
if ((editMode || target.editMode) && nextDraft?.appearance) nextDraft.appearance.fillColor = c;
textBgPaletteOpen = false;
}}
onclose={() => { textBgPaletteOpen = false; }}
/>
{/snippet}
</StylePopupShell>

<style>
:global(.text-popup-slider[type='range']) {
height: 14px; appearance: none; -webkit-appearance: none;
--thumb-size: 11px; --track-h: 3px; --clr: #1e90e6; --bg: #dfe6eb;
background: linear-gradient(90deg, var(--clr) 0%, var(--clr) var(--pct), var(--bg) var(--pct), var(--bg) 100%)
no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
border-radius: 9999px;
}
:global(.text-popup-slider[type='range']::-webkit-slider-runnable-track) { height: var(--track-h); border-radius: 9999px; background: transparent; }
:global(.text-popup-slider[type='range']::-webkit-slider-thumb) {
appearance: none; -webkit-appearance: none;
width: var(--thumb-size); height: var(--thumb-size); border-radius: 9999px;
background: var(--clr); border: none; box-shadow: none; margin-top: -4px;
}
:global(.text-popup-slider[type='range']::-moz-range-track) { height: var(--track-h); border-radius: 9999px; background: var(--bg); }
:global(.text-popup-slider[type='range']::-moz-range-progress) { height: var(--track-h); border-radius: 9999px; background: var(--clr); }
:global(.text-popup-slider[type='range']::-moz-range-thumb) {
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
background-size: 8px 8px;
background-position: 0 0, 0 4px, 4px -4px, -4px 0;
}
</style>
