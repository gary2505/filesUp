<!--
  FILE: src/lib/P3/Preview/resize.svelte
  PURPOSE: Resize image popup -- pixel resize + optional print/DPI section + Save As.
  USED BY: preview-toolbar.svelte
  SEARCH TAGS: "resize image", "save as", "resize popup"
-->
<script lang="ts">
import { onMount, onDestroy } from 'svelte';
import { invoke } from '@tauri-apps/api/core';
import { tWithFallback } from '$lib/features/languages/i18n';
import { suppressWatcherRefresh } from '$lib/services/fsWatcher';
import { llog } from '$lib/system/logging/llog';

import { type SaveFormat, normalizeFormat as _normalizeFormat } from './filetypes';

interface Props {
imagePath:    string;
srcWidth:     number;
srcHeight:    number;
srcFilesize?: number;
srcDpi?:      number;
srcFormat?:   string;
srcBpp?:      number;
onClose:      () => void;
}
let {
imagePath, srcWidth, srcHeight,
srcFilesize = 0, srcFormat = '', srcBpp = 24,
srcDpi = 300,
onClose,
}: Props = $props();

const QUICK_PCT = [25, 50, 75, 100, 150, 200, 300];
const QUICK_DPI = [72, 150, 300, 600];
const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;
const CAMERA_NAME_RE = /^(IMG_|DSC_|PXL_|DCIM_|SAM_|MVIMG_|PHOTO_|CAM_|_?DSC)/i;

type ResizeProfile = 'icon' | 'web' | 'photo' | 'pro';
type PresetGroup = ResizeProfile;
type ResolvedPreset = {
 id: string;
 label: string;
 display: string;
 group: PresetGroup;
 kind: 'size' | 'longest' | 'pct';
 w: number;
 h: number;
 scale: number;
 disabled: boolean;
 tooltip?: string;
};
const ICON_PRESET_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024] as const;
const WEB_LONGEST = [640, 800, 1024, 1280, 1600, 1920, 2560, 3840] as const;
const PHOTO_LONGEST = [2048, 2560, 3840, 5120, 7680] as const;
const PRO_LONGEST = [7680, 3840, 2048] as const;
const ICON_NAME_RE = /(icon|logo|favicon|appicon|avatar)/i;

// 🔍 SEARCH: "resize profile" - smart workflow selection (icon/web/photo/pro)
// Profile drives badge, quick percent list, and suggested preset chips.

const normalizeFormat = _normalizeFormat;

let manualW = $state(0);
let manualH = $state(0);
let keepAspect = $state(true);
$effect.pre(() => { if (manualW === 0) manualW = srcWidth  || 1920; });
$effect.pre(() => { if (manualH === 0) manualH = srcHeight || 1080; });

let showPrint = $state(false);
let dpi = $state(300);
let _dpiInited = false;
$effect.pre(() => {
if (!_dpiInited) {
dpi = Math.max(1, Math.min(1200, Math.round(srcDpi || 300)));
_dpiInited = true;
}
});

const stem = $derived(imagePath.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, '') ?? 'image');
let saveFilename = $state('');
$effect.pre(() => { if (!saveFilename) saveFilename = stem; });
let format = $state<SaveFormat>('JPG');
let _formatInited = false;
$effect.pre(() => { if (!_formatInited) { format = normalizeFormat(srcFormat); _formatInited = true; } });
let quality = $state<'low' | 'medium' | 'high' | 'best'>('high');
let isSaving = $state(false);
let exportError = $state('');
let userEditedDimensions = $state(false);
let presetsOpen = $state(false);
let presetDropdownEl: HTMLDivElement | null = $state(null);
let presetWarn = $state('');
let presetWarnTimer: ReturnType<typeof setTimeout> | null = null;

const outDims = $derived.by<{ w: number; h: number }>(() => ({
w: Math.max(1, Math.round(manualW)),
h: Math.max(1, Math.round(manualH)),
}));

const outFilename = $derived(`${saveFilename || stem}.${format.toLowerCase()}`);

const estSize = $derived.by<string>(() => {
const px = outDims.w * outDims.h;
let bytes: number;
if      (format === 'PNG')  bytes = px * 3 * 0.5;
else if (format === 'TIFF') bytes = px * 3;
else if (format === 'GIF')  bytes = px * 0.4;
else if (format === 'PDF')  bytes = px * ({ low: 0.12, medium: 0.22, high: 0.45, best: 0.85 }[quality]) + 2048;
else if (format === 'WEBP') bytes = px * ({ low: 0.08, medium: 0.15, high: 0.25, best: 0.4 }[quality]);
else                        bytes = px * ({ low: 0.1,  medium: 0.2,  high: 0.4,  best: 0.8 }[quality]);
if (bytes < 1024)    return `${Math.round(bytes)} B`;
if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
return `${(bytes / 1048576).toFixed(1)} MB`;
});

const srcLongest = $derived(Math.max(srcWidth || 0, srcHeight || 0));
const srcShortest = $derived(Math.min(srcWidth || 0, srcHeight || 0));
const srcMegaPixels = $derived((srcWidth > 0 && srcHeight > 0) ? (srcWidth * srcHeight) / 1_000_000 : 0);
const srcIsSquareish = $derived.by<boolean>(() => {
if (!srcWidth || !srcHeight) return false;
const ratio = Math.max(srcWidth, srcHeight) / Math.max(1, Math.min(srcWidth, srcHeight));
return ratio <= 1.15;
});
const srcHasIconLikeSize = $derived.by<boolean>(() => {
const w = Math.round(srcWidth || 0);
const h = Math.round(srcHeight || 0);
return ICON_SIZES.includes(w as (typeof ICON_SIZES)[number]) || ICON_SIZES.includes(h as (typeof ICON_SIZES)[number]);
});
const srcLooksCameraNamed = $derived(CAMERA_NAME_RE.test(stem));
const srcLooksIconNamed = $derived(ICON_NAME_RE.test(stem));

// 🔍 SEARCH: "profile classifier" - metadata heuristics evaluated on popup open
// Priority: Pro (huge) -> Icon -> Photo -> Web fallback.
const resizeProfile = $derived.by<ResizeProfile>(() => {
if (!srcWidth || !srcHeight) return 'web';
if (srcLongest >= 8000) return 'pro';
if ((srcIsSquareish && (srcLongest <= 2048 || srcLooksIconNamed)) || srcShortest <= 256 || (srcIsSquareish && srcHasIconLikeSize)) return 'icon';
if (srcLongest >= 3000 || srcMegaPixels >= 8 || srcLooksCameraNamed) return 'photo';
if (srcLongest >= 600 && srcLongest <= 3000) return 'web';
return 'web';
});

// 🔍 SEARCH: "profile quick percent" - profile-aware dropdown options for [-][%][+]
const quickPctOptions = $derived.by<number[]>(() => {
if (resizeProfile === 'icon') return [...QUICK_PCT];
if (resizeProfile === 'web') return [50, 75, 100, 125, 150];
if (resizeProfile === 'photo') return [25, 50, 75, 100, 125];
return [25, 50, 75, 100];
});

function resolveLongestPreset(group: PresetGroup, id: string, longest: number, label?: string): ResolvedPreset {
const maxSide = Math.max(1, srcLongest || 1);
const scale = longest / maxSide;
const w = Math.max(1, Math.round((srcWidth || 1) * scale));
const h = Math.max(1, Math.round((srcHeight || 1) * scale));
const disabled = false;
return {
id, group, kind: 'longest', w, h, scale, disabled,
label: label ?? `Longest ${longest}`,
display: `${w}×${h}`,
tooltip: disabled ? 'Original is smaller' : undefined,
};
}

function resolveSquarePreset(id: string, size: number): ResolvedPreset {
const maxSide = Math.max(1, srcLongest || 1);
const scale = size / maxSide;
const disabled = false;
return {
id,
group: 'icon',
kind: 'size',
w: size,
h: size,
scale,
disabled,
label: `${size}×${size}`,
display: `${size}×${size}`,
tooltip: disabled ? 'Original is smaller' : undefined,
};
}

const iconPresets = $derived.by<ResolvedPreset[]>(() => ICON_PRESET_SIZES.map((s) => resolveSquarePreset(`icon-${s}`, s)));
const webPresets = $derived.by<ResolvedPreset[]>(() => WEB_LONGEST.map((l) => resolveLongestPreset('web', `web-${l}`, l)));
const photoPresets = $derived.by<ResolvedPreset[]>(() => PHOTO_LONGEST.map((l) => resolveLongestPreset('photo', `photo-${l}`, l, l >= 3840 ? `${l} (4K/8K)` : undefined)));
const proPresets = $derived.by<ResolvedPreset[]>(() => PRO_LONGEST.map((l) => resolveLongestPreset('pro', `pro-${l}`, l, l >= 3840 ? `${l} (4K/8K)` : undefined)));

function presetsForGroup(group: PresetGroup): ResolvedPreset[] {
if (group === 'icon') return iconPresets;
if (group === 'web') return webPresets;
if (group === 'photo') return photoPresets;
return proPresets;
}

const recommendedPresets = $derived.by<ResolvedPreset[]>(() => presetsForGroup(resizeProfile).slice(0, 8));
const allResolvedPresets = $derived.by<ResolvedPreset[]>(() => [...iconPresets, ...webPresets, ...photoPresets, ...proPresets]);

function pickDefaultSuggestedPreset(): ResolvedPreset | null {
if (!srcWidth || !srcHeight) return null;
if (resizeProfile === 'icon') {
const available = iconPresets.filter((p) => p.w <= (srcLongest || 0));
return available[available.length - 1] ?? available[0] ?? null;
}
if (resizeProfile === 'web') {
const cap = Math.min(srcLongest || 0, 1920);
const available = webPresets.filter((p) => Math.max(p.w, p.h) <= cap);
return available[available.length - 1] ?? webPresets[0] ?? null;
}
if (resizeProfile === 'photo') {
return photoPresets.find((p) => Math.max(p.w, p.h) <= 3840)
?? photoPresets.find((p) => Math.max(p.w, p.h) <= 2560)
?? photoPresets.find((p) => Math.max(p.w, p.h) <= 2048)
?? webPresets[0]
?? null;
}
return proPresets.find((p) => !p.disabled && Math.max(p.w, p.h) <= 7680)
?? proPresets.find((p) => !p.disabled && Math.max(p.w, p.h) <= 3840)
?? proPresets[0]
?? null;
}

const matchedPreset = $derived.by<ResolvedPreset | null>(() => {
return allResolvedPresets.find((p) => p.w === outDims.w && p.h === outDims.h) ?? null;
});
const defaultSuggestedPreset = $derived.by<ResolvedPreset | null>(() => pickDefaultSuggestedPreset());
const presetChipLabel = $derived.by<string>(() => {
if (!userEditedDimensions) return defaultSuggestedPreset?.display ?? 'Custom';
return matchedPreset?.display ?? 'Custom';
});

// 🔍 SEARCH: "resize warning i18n" - localized warning text for huge/pro profile chip
const hugeWarningText = $derived(tWithFallback('warnings.resize.large_image'));

const printIn = $derived({
w: srcWidth  ? (srcWidth  / dpi).toFixed(2) : '-',
h: srcHeight ? (srcHeight / dpi).toFixed(2) : '-',
});
const printCm = $derived({
w: srcWidth  ? (srcWidth  / dpi * 2.54).toFixed(2) : '-',
h: srcHeight ? (srcHeight / dpi * 2.54).toFixed(2) : '-',
});

const isValid = $derived(manualW >= 1 && manualW <= 99999 && manualH >= 1 && manualH <= 99999 && dpi >= 1 && dpi <= 1200);
const hasQuality = $derived(format === 'JPG' || format === 'WEBP' || format === 'PDF');

function onWidthChange(v: number) {
userEditedDimensions = true;
manualW = Math.max(1, v);
if (keepAspect && srcWidth && srcHeight)
manualH = Math.max(1, Math.round(manualW * (srcHeight / srcWidth)));
}
function onHeightChange(v: number) {
userEditedDimensions = true;
manualH = Math.max(1, v);
if (keepAspect && srcWidth && srcHeight)
manualW = Math.max(1, Math.round(manualH * (srcWidth / srcHeight)));
}
function applyPct(pct: number) {
if (!srcWidth || !srcHeight) return;
userEditedDimensions = true;
manualW = Math.max(1, Math.round(srcWidth  * pct / 100));
manualH = Math.max(1, Math.round(srcHeight * pct / 100));
}
function stepQuick(delta: number) {
if (!srcWidth || !srcHeight) return;
const curPct = currentZoomPct;
const sorted = [...quickPctOptions].sort((a, b) => a - b);
if (delta > 0) { const next = sorted.find(p => p > curPct); if (next) applyPct(next); }
else           { const prev = [...sorted].reverse().find(p => p < curPct); if (prev) applyPct(prev); }
}

/**
 * What: Picks nearest common icon base size (16..256).
 * Why: @2x/@3x icon presets should snap to standard icon dimensions.
 * Input: source shortest side in pixels.
 * Output: nearest icon base size.
 * Side effects: none.
 */
function nearestIconBaseSize(px: number): number {
const sorted = [...ICON_SIZES];
let best = sorted[0];
let bestDist = Math.abs(px - best);
for (const s of sorted) {
const d = Math.abs(px - s);
if (d < bestDist) {
best = s;
bestDist = d;
}
}
return best;
}

/**
 * What: Applies resize by targeting longest side while preserving aspect ratio.
 * Why: Photo/Pro presets are defined as "Longest side: X".
 * Input: target longest side.
 * Output: updates manualW/manualH.
 * Side effects: mutates popup resize state.
 */
function applyLongestSide(target: number) {
if (!srcWidth || !srcHeight || target <= 0) return;
userEditedDimensions = true;
if (srcWidth >= srcHeight) {
manualW = Math.max(1, Math.round(target));
manualH = Math.max(1, Math.round((target * srcHeight) / srcWidth));
} else {
manualH = Math.max(1, Math.round(target));
manualW = Math.max(1, Math.round((target * srcWidth) / srcHeight));
}
}

/**
 * What: Applies icon scale preset (@2x/@3x) from nearest icon base size.
 * Why: Icon workflows commonly use density multipliers rather than raw px.
 * Input: multiplier (2 or 3).
 * Output: updates manualW/manualH.
 * Side effects: mutates popup resize state.
 */
function applyIconScale(mult: number) {
if (!srcWidth || !srcHeight || mult <= 0) return;
userEditedDimensions = true;
const base = nearestIconBaseSize(Math.min(srcWidth, srcHeight));
const target = Math.max(1, Math.round(base * mult));
manualW = target;
manualH = target;
}

// 🔍 SEARCH: "apply resolved preset" - chip dropdown action applies computed WxH preset
// Intent: Clicking a preset fills Width/Height and marks dimensions as user-selected.
function applyResolvedPreset(p: ResolvedPreset) {
if (p.disabled) return;
userEditedDimensions = true;
manualW = p.w;
manualH = p.h;
if (presetWarnTimer) clearTimeout(presetWarnTimer);
if (p.scale > 1.2) {
presetWarn = '⚠️ Upscaling above 120% may reduce image quality.';
presetWarnTimer = setTimeout(() => { presetWarn = ''; }, 2600);
} else {
presetWarn = '';
}
presetsOpen = false;
}

function swapSides() {
userEditedDimensions = true;
const w = manualW;
manualW = Math.max(1, manualH);
manualH = Math.max(1, w);
}

// 🔍 SEARCH: "selected quick pct" - keeps dropdown value stable even between preset steps
const currentZoomPct = $derived(srcWidth ? Math.max(1, Math.round((manualW / srcWidth) * 100)) : 100);
const zoomPctOptions = $derived.by<number[]>(() => {
const base = [...quickPctOptions].sort((a, b) => a - b);
if (!base.includes(currentZoomPct)) base.push(currentZoomPct);
return [...new Set(base)].sort((a, b) => a - b);
});

function fmtSize(b: number): string {
if (!b) return '';
if (b < 1024)    return `${b} B`;
if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
return `${(b / 1048576).toFixed(1)} MB`;
}

function tsStamp(): string {
const d = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function getPathSep(p: string): '\\' | '/' {
return p.includes('\\') ? '\\' : '/';
}

function getResizeBackupDir(targetPath: string): string {
const sep = getPathSep(targetPath);
if (/^[A-Za-z]:[\\/]/.test(targetPath)) {
return `${targetPath.slice(0, 2)}${sep}.filesUp-tmp${sep}resize`;
}
if (targetPath.startsWith('/')) {
return `${sep}.filesUp-tmp${sep}resize`;
}
return `.filesUp-tmp${sep}resize`;
}

function getBackupFilePath(originalPath: string, backupDir: string): string {
const sep = getPathSep(originalPath);
const filename = originalPath.split(/[\\/]/).pop() || 'file.dat';
const extDot = filename.lastIndexOf('.');
const stem = extDot > 0 ? filename.slice(0, extDot) : filename;
const ext = extDot > 0 ? filename.slice(extDot + 1) : 'dat';
return `${backupDir}${sep}${stem}.${tsStamp()}.${ext}`;
}

function normalizeResizeSaveError(err: unknown): string {
const raw = String(err ?? '');
if (/invalid args\s+`req`|missing required key\s+req/i.test(raw)) {
return 'Resize save failed: command argument mismatch (req). Please retry after reload.';
}
return raw;
}

async function doSave() {
if (!isValid) return;
exportError = '';
isSaving = true;
  const opId = `resize-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const startedAtMs = Date.now();
  const t0 = performance.now();
  const stamp = (stage: string, note = '') => {
  };
  stamp('SAVE_START', `src=${srcWidth}x${srcHeight}|dst=${outDims.w}x${outDims.h}|format=${format}|quality=${quality}|dpi=${showPrint ? dpi : 'none'}`);
try {
let dest: string | null = null;
    stamp('PICK_SAVE_PATH_START');
try {
dest = await invoke<string | null>('pick_save_path', { defaultName: outFilename });
      stamp('PICK_SAVE_PATH_OK', `dest=${dest ?? 'null'}`);
} catch {
      stamp('PICK_SAVE_PATH_FALLBACK');
const sep = getPathSep(imagePath);
const lastSep = Math.max(imagePath.lastIndexOf('/'), imagePath.lastIndexOf('\\'));
const baseDir = lastSep >= 0 ? imagePath.slice(0, lastSep) : '';
dest = baseDir ? `${baseDir}${sep}${outFilename}` : outFilename;
      stamp('PICK_SAVE_PATH_FALLBACK_OK', `dest=${dest}`);
}
if (!dest) {
      stamp('SAVE_CANCELLED');
      return;
    }

// 🔍 SEARCH: "resize overwrite backup" - safety backup before overwrite
		// If destination exists, copy old file to .filesUp-tmp/resize/<name>.<timestamp>.<ext>
    stamp('PATH_EXISTS_CHECK_START', `dest=${dest}`);
const willOverwrite = await invoke<boolean>('path_exists', { path: dest }).catch(() => false);
    stamp('PATH_EXISTS_CHECK_DONE', `overwrite=${willOverwrite}`);
if (willOverwrite) {
const backupDir = getResizeBackupDir(dest);
      stamp('BACKUP_PREP_START', `backupDir=${backupDir}`);
await invoke('create_directory', { path: backupDir });
const backupPath = getBackupFilePath(dest, backupDir);
      stamp('BACKUP_COPY_START', `backupPath=${backupPath}`);
await invoke('copy_file', { source: dest, destination: backupPath });
      stamp('BACKUP_COPY_DONE', `backupPath=${backupPath}`);
}

    stamp('RESIZE_CMD_START', `dest=${dest}`);
if (format === 'PDF') {
await invoke('save_image_as_pdf', {
srcPath:  imagePath,
destPath: dest,
width:    outDims.w,
height:   outDims.h,
quality:  hasQuality ? quality : 'best',
dpi:      showPrint ? dpi : null,
      opId,
});
} else {
await invoke('resize_image', {
srcPath:  imagePath,
destPath: dest,
width:    outDims.w,
height:   outDims.h,
format:   format.toLowerCase(),
quality:  hasQuality ? quality : 'best',
dpi:      showPrint ? dpi : null,
      opId,
});
}
    stamp('RESIZE_CMD_DONE', `dest=${dest}`);

// 🔍 SEARCH: "resize saved preview event" - notify preview when resize save completes
// Intent: Overwrite save should reload current preview image + metadata without waiting for watcher refresh.
if (typeof window !== 'undefined') {
      stamp('PREVIEW_EVENT_DISPATCH_START', `overwrite=${willOverwrite}`);
window.dispatchEvent(
new CustomEvent('filesup:preview-resize-saved', {
detail: {
sourcePath: imagePath,
destPath: dest,
overwrite: willOverwrite,
width: outDims.w,
height: outDims.h,
          opId,
          startedAtMs
}
})
);
      stamp('PREVIEW_EVENT_DISPATCH_DONE');
}

// 🔍 SEARCH: "resize save-as item refresh" - avoid full FolderTree refresh after Save As
// Intent: For new Save As file, suppress watcher folder refresh and emit item-created so panels update one item only.
if (!willOverwrite && typeof window !== 'undefined') {
const sep = getPathSep(dest);
const lastSep = Math.max(dest.lastIndexOf('/'), dest.lastIndexOf('\\'));
const parentPath = lastSep >= 0 ? dest.slice(0, lastSep) : '';
const fileName = lastSep >= 0 ? dest.slice(lastSep + 1) : dest;

if (parentPath && fileName) {
// Brief suppression prevents watcher-triggered full refresh; item-created event updates UI incrementally.
        stamp('WATCHER_SUPPRESS_START', `parent=${parentPath}`);
suppressWatcherRefresh([parentPath, dest], 2500);
        stamp('WATCHER_SUPPRESS_DONE');
        stamp('ITEM_CREATED_DISPATCH_START', `path=${dest}`);
window.dispatchEvent(
new CustomEvent('filesup:item-created', {
detail: {
path: dest,
name: fileName,
kind: 'file',
parentPath,
source: 'resize-save-as',
            opId,
            startedAtMs
}
})
);
        stamp('ITEM_CREATED_DISPATCH_DONE', `path=${dest}`);
}
}
    stamp('SAVE_DONE', `overwrite=${willOverwrite}`);
onClose();
} catch (e) {
    stamp('SAVE_ERROR', `error=${String(e)}`);
exportError = normalizeResizeSaveError(e);
} finally {
    stamp('SAVE_FINISH');
isSaving = false;
}
}

// --- drag ---
let popoverEl: HTMLDivElement | null = $state(null);
let posX = $state(0);
let posY = $state(0);
let dragging = false;
let dragOX = 0, dragOY = 0;

function onHeaderPointerDown(e: PointerEvent) {
e.stopPropagation();
dragging = true;
dragOX = e.clientX - posX;
dragOY = e.clientY - posY;
(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function onHeaderPointerMove(e: PointerEvent) {
if (!dragging) return;
posX = e.clientX - dragOX;
posY = e.clientY - dragOY;
}
function onHeaderPointerUp() { dragging = false; }

function handleKey(e: KeyboardEvent) {
if (e.key === 'Escape') {
e.stopPropagation();
if (presetsOpen) {
presetsOpen = false;
return;
}
onClose();
}
}
function handlePointerDown(e: PointerEvent) {
if (presetsOpen && presetDropdownEl && !presetDropdownEl.contains(e.target as Node)) {
presetsOpen = false;
}
if (popoverEl && !popoverEl.contains(e.target as Node)) onClose();
}

onMount(() => {
posX = window.innerWidth - 160 - 400;
posY = 44;
window.addEventListener('keydown', handleKey, true);
window.addEventListener('pointerdown', handlePointerDown, true);
});
onDestroy(() => {
window.removeEventListener('keydown', handleKey, true);
window.removeEventListener('pointerdown', handlePointerDown, true);
});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="fixed inset-0 z-[72]" onpointerdown={handlePointerDown}>
<div
bind:this={popoverEl}
class="resize-popup absolute z-[80] w-[400px] bg-base-200 border border-base-300 rounded-xl shadow-2xl flex flex-col overflow-visible text-base-content text-sm"
style="left:{posX}px; top:{posY}px;"
role="dialog"
aria-label="Resize"
tabindex="-1"
onpointerdown={(e) => e.stopPropagation()}
>
<!-- Header (drag handle) -->
<div
class="flex items-center px-3 py-2 shrink-0 relative cursor-move select-none bg-base-200 border-b border-base-300"
onpointerdown={onHeaderPointerDown}
onpointermove={onHeaderPointerMove}
onpointerup={onHeaderPointerUp}
>
<span class="w-full text-center text-sm font-semibold">Resize</span>
<button
onpointerdown={(e) => e.stopPropagation()}
onclick={(e) => { e.stopPropagation(); onClose(); }}
class="btn btn-xs btn-circle btn-ghost absolute right-3"
aria-label="Close"
>
<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<line x1="18" y1="6" x2="6" y2="18" />
<line x1="6" y1="6" x2="18" y2="18" />
</svg>
</button>
</div>

<div class="flex flex-col gap-3 px-3 pb-3 pt-2">

<!-- Resize section -->
<div class="flex flex-col gap-2.5">

{#if srcWidth && srcHeight}
<div class="flex items-baseline gap-1.5">
<span class="shrink-0 text-xs font-medium">Current:</span>
<span>{srcWidth} x {srcHeight} px</span>
<span class="text-xs font-medium">Size {srcFilesize > 0 ? fmtSize(srcFilesize) : '-'}</span>
{#if srcFormat}
<span class="opacity-60">{srcFormat}</span>
{/if}
</div>
{/if}

<!-- 🔍 SEARCH: "new resize block container" - groups width/height labels, inputs, and profile helpers -->
<!-- Intent: Visually separate Current metadata from editable New resize controls. -->
<fieldset class="border border-gray-400/80 rounded-lg px-2.5 pb-3 pt-1.5 mt-2.5 mb-1">
<legend class="px-1 text-xs font-medium text-base-content">New</legend>

<!-- Labels row -->
<!-- 🔍 SEARCH: "resize row layout" - compact 4-column geometry to avoid right-side clipping -->
<!-- Intent: Keep width/height/size controls fully visible and baseline-aligned in 400px popup. -->
<div class="grid items-baseline gap-x-1 grid-cols-[6.5rem_1.75rem_6.5rem_minmax(0,1fr)] text-xs mt-2">
<span class="font-medium justify-self-start">Width (px)</span>
<span></span>
<span class="font-medium justify-self-start">Height (px)</span>
<span class="font-medium text-xs self-baseline whitespace-nowrap pl-0 justify-self-start">Size: ~{estSize}</span>
</div>

<!-- Inputs + chain + zoom -->
<div class="grid items-center gap-x-1 grid-cols-[6.5rem_1.75rem_6.5rem_minmax(0,1fr)] mt-2">
<!-- 🔍 SEARCH: "resize input width lock" - keep compact width/height fields fixed for consistent layout -->
<!-- Intent: Maintain 76px dimension inputs; keep left-aligned layout per current UI requirement. -->
<input
type="number"
class="input input-sm w-[76px] max-w-full justify-self-start text-center {!isValid && (manualW < 1 || manualW > 99999) ? 'input-error' : ''}"
value={manualW}
min="1" max="99999"
oninput={(e) => onWidthChange(Number((e.target as HTMLInputElement).value))}
/>

<!-- 🔍 SEARCH: "aspect icon center" - lock icon must stay visually centered between width and height inputs -->
<!-- Intent: Keep lock icon in middle column; inputs are left-aligned by product request. -->
<button
class="btn btn-xs btn-ghost w-8 h-8 min-h-0 p-0 self-center justify-self-start -ml-1 leading-none hover:bg-primary/15 hover:text-primary border-0 {keepAspect ? 'text-primary' : 'text-base-content/35'}"
onclick={() => (keepAspect = !keepAspect)}
title={keepAspect ? 'Aspect locked - click to unlock' : 'Aspect unlocked - click to lock'}
aria-label="Toggle aspect ratio lock"
>
{#if keepAspect}
<svg class="w-7 h-4" viewBox="0 0 36 16" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
<rect x="1"  y="4" width="12" height="8" rx="4"/>
<rect x="23" y="4" width="12" height="8" rx="4"/>
<line x1="13" y1="8" x2="23" y2="8"/>
</svg>
{:else}
<svg class="w-7 h-4" viewBox="0 0 36 16" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
<rect x="1"  y="4" width="12" height="8" rx="4"/>
<rect x="23" y="4" width="12" height="8" rx="4"/>
<line x1="13" y1="8" x2="16" y2="8"/>
<line x1="20" y1="8" x2="23" y2="8"/>
</svg>
{/if}
</button>

<input
type="number"
class="input input-sm w-[76px] max-w-full justify-self-start text-center {!isValid && (manualH < 1 || manualH > 99999) ? 'input-error' : ''}"
value={manualH}
min="1" max="99999"
oninput={(e) => onHeightChange(Number((e.target as HTMLInputElement).value))}
/>

<!-- 🔍 SEARCH: "quick percent controls" - [-] [percent dropdown] [+] -->
<!-- Intent: Keep full [-][100%][+] visible without clipping in 400px popup width. -->
<div class="flex items-center justify-end gap-0.5 pr-0.5 min-w-0">
<button class="btn btn-xs btn-ghost border border-base-200 px-2 h-8 min-h-0 leading-none" onclick={() => stepQuick(-1)} title="Step smaller">-</button>
<select
class="select select-xs w-[74px] h-8 min-h-0"
value={currentZoomPct}
onchange={(e) => applyPct(Number((e.target as HTMLSelectElement).value))}
title="Percent"
>
{#each zoomPctOptions as pct}
<option value={pct}>{pct}%</option>
{/each}
</select>
<button class="btn btn-xs btn-ghost border border-base-200 px-2 h-8 min-h-0 leading-none" onclick={() => stepQuick(1)} title="Step larger">+</button>
</div>
</div>

<!-- 🔍 SEARCH: "presets chip dropdown" - no visible profile text; smart target-size picker -->
<!-- Intent: Show suggested preset as chip text while still allowing full custom dimensions. -->
<div class="flex items-center gap-2 flex-wrap pt-3 pb-1">
<span class="text-xs font-medium">Presets:</span>
<div bind:this={presetDropdownEl} class="dropdown dropdown-bottom" class:dropdown-open={presetsOpen}>
<button class="btn btn-xs btn-outline border-base-300 bg-base-100 text-base-content min-h-0 h-7 px-2 gap-1 max-w-[130px]" onclick={() => (presetsOpen = !presetsOpen)} title="Quick target sizes. Picking a preset fills Width/Height. You can still type any size.">
<span class="truncate min-w-0">{presetChipLabel}</span>
<svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="2,4 6,8 10,4"/></svg>
</button>
<ul class="dropdown-content menu menu-xs z-[59] mt-1 p-2 shadow bg-base-100 rounded-box w-32 max-h-[60vh] overflow-y-auto border border-base-300 pointer-events-auto" onpointerdown={(e) => e.stopPropagation()}>
{#if resizeProfile === 'pro'}
<li class="px-2 py-1 text-[11px] text-warning">{hugeWarningText}</li>
{/if}
{#each recommendedPresets as p}
<li>
<button
aria-disabled={p.disabled}
title={p.disabled ? (p.tooltip ?? 'Original is smaller') : p.label}
class="flex justify-between w-full {p.disabled ? 'opacity-50 cursor-not-allowed' : ''}"
onpointerdown={(e) => { e.stopPropagation(); e.preventDefault(); }}
onclick={(e) => { e.stopPropagation(); e.preventDefault(); applyResolvedPreset(p); }}
>
<span>{p.display}</span>
</button>
</li>
{/each}
</ul>
</div>
<button class="btn btn-xs btn-ghost border border-base-200 min-h-0 h-7" title="Swap width and height." onclick={swapSides}>Swap sides</button>
</div>

{#if presetWarn}
<div class="alert alert-warning mt-1 py-1 px-2 text-xs leading-snug">{presetWarn}</div>
{/if}

</fieldset>

</div>

<!-- Print section -->
<div class="flex flex-col gap-2">
<button
class="text-xs font-medium text-base-content/75 hover:text-primary text-left flex items-center gap-1"
onclick={() => (showPrint = !showPrint)}
>
<svg class="w-3 h-3 transition-transform {showPrint ? 'rotate-90' : ''}" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
<polyline points="4,2 9,6 4,10"/>
</svg>
Need to resize for printing?
</button>

{#if showPrint}
<div class="border border-base-300 rounded-lg px-3 py-2 flex flex-col gap-2 bg-base-200 text-xs">
<p class="text-xs leading-snug text-base-content/75">DPI affects print metadata (paper size), not pixels.</p>
<div class="flex items-center gap-2">
<span class="shrink-0 w-16 font-medium">DPI / Res.</span>
<input
type="number"
bind:value={dpi}
min="1" max="1200"
class="input input-sm w-20 text-right text-xs {dpi < 1 || dpi > 1200 ? 'input-error' : ''}"
/>
<span class="text-xs">px/in</span>
</div>
<div class="flex gap-1 flex-wrap">
{#each QUICK_DPI as d}
<button
class="btn btn-xs px-2 {dpi === d ? 'btn-primary' : 'btn-ghost border border-base-300'}"
onclick={() => (dpi = d)}
>{d}{#if d === 300}&nbsp;<span class="opacity-50">rec.</span>{/if}</button>
{/each}
</div>
<p class="text-xs">
Print: {printIn.w}" x {printIn.h}" ({printCm.w} x {printCm.h} cm)
</p>
</div>
{/if}
</div>

<div class="divider my-0 -mx-3 opacity-45"></div>

<!-- Save As (bottom) -->
<div class="flex flex-col gap-1">
<div class="flex items-center gap-2">
<span class="shrink-0 w-16 font-medium">Save As</span>
<input
type="text"
class="input input-sm text-xs flex-1 min-w-0"
bind:value={saveFilename}
placeholder={stem}
/>
<select
bind:value={format}
class="select select-sm w-[72px] shrink-0"
>
<option value="JPG">JPG</option>
<option value="PNG">PNG</option>
<option value="WEBP">WEBP</option>
<option value="TIFF">TIFF</option>
<option value="GIF">GIF</option>
<option value="PDF">PDF</option>
</select>
</div>

{#if hasQuality}
<div class="flex items-center gap-2">
<span class="shrink-0 w-16 font-medium">Quality</span>
<select bind:value={quality} class="select select-sm text-xs flex-1">
<option value="low">Low</option>
<option value="medium">Medium</option>
<option value="high">High</option>
<option value="best">Best</option>
</select>
</div>
{/if}
</div>

{#if exportError}
<div class="alert alert-error py-1">{exportError}</div>
{/if}

<div class="grid grid-cols-2 gap-2 pt-1.5">
<button
class="btn btn-sm btn-primary w-full min-h-0 h-8"
onclick={doSave}
disabled={isSaving || !isValid}
>
{isSaving ? 'Saving...' : 'Save'}
</button>
<button
class="btn btn-sm btn-outline border-base-300 text-base-content w-full min-h-0 h-8"
onclick={onClose}
disabled={isSaving}
>
Cancel
</button>
</div>

</div>
</div>
</div>