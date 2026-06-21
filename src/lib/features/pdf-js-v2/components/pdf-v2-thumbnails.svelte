<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-thumbnails.svelte
USED BY: pdf-v2-workspace.svelte
PURPOSE: Virtual thumbnail rail — only paints 5 visible thumbs at a time.
CRITICAL:
  1) All page slots exist as sized divs (virtual scroll) — no canvas for non-visible.
  2) IntersectionObserver tracks which thumbs are visible.
  3) Clicking a thumb fires onSelectPage.
  4) Checkboxes track selectedPages (Set<number>) for future batch operations.
  5) Drag-and-drop reorders pageOrder (visual only; PDF file is NOT modified).
-->
<script lang="ts">
import { onMount, onDestroy, untrack } from 'svelte';
import { llog } from '$lib/system/logging/llog';
import PdfV2Canvas from './pdf-v2-canvas.svelte';
import PdfV2ThumbContextMenu from './pdf-v2-thumb-context-menu.svelte';
import PdfV2SplitModal from './pdf-v2-split-modal.svelte';
import PdfV2PropertiesModal from './pdf-v2-properties-modal.svelte';
import { copyPdfPages, cutPdfPages, getPdfPageClipboard, clearPdfPageClipboard } from '../stores/pdf-v2-page-clipboard.store';
import type { PDFDocumentProxy } from '../services/pdf-v2-loader';
import { getThumbRenderPlan } from '../services/pdf-v2-render-plan';

const THUMB_WIDTH = 112;
const THUMB_ESTIMATED_HEIGHT = 158;
// 🔍 SEARCH: "pdf-v2 drag ghost size" - ghost is 75% of thumb; smaller than original, FF-style
const GHOST_WIDTH = Math.round(THUMB_WIDTH * 0.75);
// 🔍 SEARCH: "pdf-v2 ghost height" - 75% scale matches ghost width scale
const GHOST_ESTIMATED_HEIGHT = Math.round(THUMB_ESTIMATED_HEIGHT * 0.75);

interface Props {
pdf: PDFDocumentProxy;
numPages: number;
currentPage: number;
onSelectPage: (page: number) => void;
// 🔍 SEARCH: "pdf-v2 thumb defer" - pages currently full-rendering; skip thumb until full render finishes
// CRITICAL for next agent: prevents thumb + full competing on same page simultaneously
fullRenderPages?: Set<number>;
// 🔍 SEARCH: "pdf-v2 thumb page order change" - fired when user reorders, deletes, or pastes pages
onPageOrderChange?: (order: number[]) => void;
// 🔍 SEARCH: "pdf-v2 thumb open save copy" - called when user picks Save copy from context menu
onOpenSaveCopy?: () => void;
// 🔍 SEARCH: "pdf-v2 thumb file path" - needed for split modal; passed from workspace
filePath?: string;
// 🔍 SEARCH: "pdf-v2 thumb on reload" - called after in-place PDF mutation (e.g. add blank page) so workspace reloads from disk
onReload?: () => Promise<void>;
}

let { pdf, numPages, currentPage, onSelectPage, fullRenderPages = new Set(), onPageOrderChange, onOpenSaveCopy, filePath = '', onReload }: Props = $props();

// 🔍 SEARCH: "pdf-v2 thumb split modal state" - split modal open/closed + which page was right-clicked
let splitModalOpen = $state(false);
let splitPage = $state(1);
// 🔍 SEARCH: "pdf-v2 thumb properties modal state" - properties modal open/closed
let propertiesModalOpen = $state(false);

// 🔍 SEARCH: "pdf-v2 thumb select all" - all pages selected when every page in pageOrder is in selectedPages
let allSelected = $derived(pageOrder.length > 0 && pageOrder.every(p => selectedPages.has(p)));
function handleSelectAll() {
	if (allSelected) {
		selectedPages = new Set();
		llog('V2T', 'SEL_CLEAR', 'all', 'deselected all pages');
	} else {
		selectedPages = new Set(pageOrder);
		llog('V2T', 'SEL_ALL', 'all', `selected all ${pageOrder.length} pages`);
	}
}

// 🔍 SEARCH: "pdf-v2 thumb insert file after page" | "insert pdf image after page"
// CRITICAL for next agent:
// 1) pick_insert_file_path opens OS file picker (PDF + raster images); cancel → null → bail out.
// 2) after_page = last selected page (1-based) or currentPage or numPages (fallback = append).
// 3) pdf_insert_file_after_page overwrites source in-place then onReload reloads workspace.
// 4) Do-not-break rule: isInsertingFile guard prevents double-click double-invoke.
let isInsertingFile = $state(false);
async function handleInsertFile() {
	if (!filePath || isInsertingFile) return;
	isInsertingFile = true;
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		const picked = await invoke<string | null>('pick_insert_file_path', { suggestedPath: filePath });
		if (!picked) return;

		// Determine insertion point: last selected page, else currentPage, else end.
		const selArr = [...selectedPages].sort((a, b) => a - b);
		const afterPage = selArr.length > 0
			? selArr[selArr.length - 1]
			: (currentPage > 0 ? currentPage : numPages);

		llog('V2T', 'INSERT_FILE_START', picked, `after_page=${afterPage}`);
		const result = await invoke<{ output_path: string; page_count: number }>(
			'pdf_insert_file_after_page',
			{ sourcePath: filePath, insertPath: picked, afterPage }
		);
		llog('V2T', 'INSERT_FILE_OK', result.output_path, `pages=${result.page_count}`);
		await onReload?.();
	} catch (e: unknown) {
		llog('V2T', 'INSERT_FILE_ERR', String(e), 'pdf_insert_file_after_page failed');
	} finally {
		isInsertingFile = false;
	}
}

function handleSplitFromHere(page: number) {
	if (page <= 1 || page > numPages) return; // can't split before page 1 or after last
	splitPage = page;
	splitModalOpen = true;
}

let containerEl: HTMLDivElement | null = $state(null);
let visibleThumbs = $state<number[]>([1]);
let renderThumbSet = $state(new Set<number>([1]));

// 🔍 SEARCH: "pdf-v2 thumb intersection observer" - tracks visible thumbnails
let io: IntersectionObserver | null = null;
let thumbEls = new Map<number, HTMLElement>();

// 🔍 SEARCH: "pdf-v2 thumb IO debounce" - batch IO entries into one update per frame
// CRITICAL: without debounce, 14+ VI events fire in 300ms during fast scroll
let _debounceTimer: ReturnType<typeof setTimeout> | null = null;

// 🔍 SEARCH: "pdf-v2 thumb page order" - visual-only in-memory display order; PDF file is NOT modified
let pageOrder = $state<number[]>(Array.from({ length: untrack(() => numPages) }, (_, i) => i + 1));
let _prevNumPages = untrack(() => numPages);

// 🔍 SEARCH: "pdf-v2 thumb selection" - checkboxes; tracks selected pages for batch operations
let selectedPages = $state<Set<number>>(new Set());

// 🔍 SEARCH: "pdf-v2 panel focus" - drives 3-stage scrollbar: hidden / thin / normal
let panelFocused = $state(false);
// 🔍 SEARCH: "pdf-v2 thumb context menu" - right-click state
let ctxVisible = $state(false);
let ctxX = $state(0);
let ctxY = $state(0);
let ctxPage = $state(1);

function handleThumbContextMenu(e: MouseEvent, page: number) {
e.preventDefault();
e.stopPropagation();
ctxPage = page;
// 🔍 SEARCH: "pdf-v2 ctx menu position" - clamp to viewport so menu doesn't go off-screen
const W = 210; // min-w from css
const H = 280; // estimated menu height
ctxX = Math.min(e.clientX, window.innerWidth - W - 4);
ctxY = Math.min(e.clientY, window.innerHeight - H - 4);
ctxVisible = true;
llog('V2T', 'CTX_MENU_OPEN', JSON.stringify({ page, x: ctxX, y: ctxY }), 'thumbnail context menu opened');
}

function handleCtxCopy(pages: number[]) {
copyPdfPages(pages);
llog('V2T', 'CTX_COPY', JSON.stringify({ pages }), 'pdf pages copied to clipboard');
}

function handleCtxCut(pages: number[]) {
cutPdfPages(pages);
llog('V2T', 'CTX_CUT', JSON.stringify({ pages }), 'pdf pages cut to clipboard');
}

function handleCtxPaste(afterPage: number) {
const clip = getPdfPageClipboard();
if (!clip.pages.length) return;
// 🔍 SEARCH: "pdf-v2 copy-paste insert" - copy inserts WITHOUT removing originals (duplicate); cut removes originals first
const base = clip.kind === 'cut' ? pageOrder.filter(p => !clip.pages.includes(p)) : [...pageOrder];
const insertIdx = afterPage === -1 ? base.length : base.indexOf(afterPage) + 1;
const adj = Math.max(0, Math.min(insertIdx, base.length));
pageOrder = [...base.slice(0, adj), ...clip.pages, ...base.slice(adj)];
/* LLOG-T:PG8X:start */ const _dupKeys = pageOrder.filter((p, i) => pageOrder.indexOf(p) !== i); llog('V2T', 'PASTE', JSON.stringify({ afterPage, clipPages: clip.pages, newOrder: pageOrder, newLen: pageOrder.length, dupKeys: _dupKeys }), 'T:PG8X after paste'); /* LLOG-T:PG8X:end */
// 🔍 SEARCH: "pdf-v2 cut-paste auto-clear" - clear clipboard after cut+paste; keep after copy so multi-paste works
if (clip.kind === 'cut') clearPdfPageClipboard();
onPageOrderChange?.(pageOrder);
}

// 🔍 SEARCH: "pdf-v2 ctx paste before" - inserts clipboard pages BEFORE the target page
function handleCtxPasteBefore(beforePage: number) {
const clip = getPdfPageClipboard();
if (!clip.pages.length) return;
// 🔍 SEARCH: "pdf-v2 copy-paste-before insert" - copy inserts WITHOUT removing originals; cut removes them first
const base = clip.kind === 'cut' ? pageOrder.filter(p => !clip.pages.includes(p)) : [...pageOrder];
const adj = Math.max(0, base.indexOf(beforePage));
pageOrder = [...base.slice(0, adj), ...clip.pages, ...base.slice(adj)];
/* LLOG-T:PG8X:start */ const _dupKeysBefore = pageOrder.filter((p, i) => pageOrder.indexOf(p) !== i); llog('V2T', 'PASTEB', JSON.stringify({ beforePage, clipPages: clip.pages, newOrder: pageOrder, newLen: pageOrder.length, dupKeys: _dupKeysBefore }), 'T:PG8X after paste-before'); /* LLOG-T:PG8X:end */
// 🔍 SEARCH: "pdf-v2 cut-paste-before auto-clear" - clear clipboard after cut+paste; keep after copy
if (clip.kind === 'cut') clearPdfPageClipboard();
onPageOrderChange?.(pageOrder);
}

function handleCtxDelete(pages: number[]) {
pageOrder = pageOrder.filter(p => !pages.includes(p));
llog('V2T', 'CTX_DELETE', JSON.stringify({ pages }), 'pdf pages removed from order (visual only)');
onPageOrderChange?.(pageOrder);
}

// 🔍 SEARCH: "pdf-v2 thumb print pages" | "pdf-v2 temp print extract" - context-menu print must send only the requested page subset to the OS print flow.
// CRITICAL for next agent:
// 1) Never print the original file from the thumbnail menu or the whole PDF prints.
// 2) Extract the requested page(s) to a temp PDF first, then hand THAT temp file to pdf_print_file.
// 3) Keep temp output outside the source folder so page print does not create visible sibling files.
async function printThumbnailPages(pages: number[]): Promise<void> {
	if (!filePath || pages.length === 0) return;
	const sortedPages = [...pages].filter((page) => page > 0).sort((a, b) => a - b);
	if (sortedPages.length === 0) return;
	try {
		const [{ invoke }, { tempDir }] = await Promise.all([
			import('@tauri-apps/api/core'),
			import('@tauri-apps/api/path')
		]);
		const tempRoot = await tempDir();
		const sep = /[\\/]$/.test(tempRoot) ? '' : (tempRoot.includes('\\') ? '\\' : '/');
		const sourceName = filePath.split(/[\\/]/).pop()?.replace(/\.pdf$/i, '') ?? 'document';
		const pageLabel = sortedPages.join('-');
		const tempPath = `${tempRoot}${sep}${sourceName}-print-p${pageLabel}-${crypto.randomUUID()}.pdf`;
		llog('V2T', 'CTX_PRINT_PREP', JSON.stringify({ pages: sortedPages, tempPath }), 'extracting temp PDF for page-only print');
		await invoke('pdf_extract_pages', { path: filePath, pageNumbers: sortedPages, destPath: tempPath });
		await invoke('pdf_print_file', { path: tempPath });
		llog('V2T', 'CTX_PRINT', JSON.stringify({ pages: sortedPages, tempPath }), 'printed extracted page-only PDF via OS');
	} catch (e: unknown) {
		llog('V2T', 'CTX_PRINT_ERR', String(e), 'page-only pdf print failed');
	}
}
// 🔍 SEARCH: "pdf-v2 scrollbar hover" - true only when pointer is within 12px of panel right edge (scrollbar zone)
let scrollbarHovered = $state(false);

function handlePanelPointerMove(e: PointerEvent) {
if (!containerEl) return;
const rect = containerEl.getBoundingClientRect();
// scrollbar zone = rightmost 12px of panel
scrollbarHovered = e.clientX >= rect.right - 12;
}

function handlePanelPointerLeave() {
scrollbarHovered = false;
}

// 🔍 SEARCH: "pdf-v2 thumb drag" - drag-and-drop reorder state
let dragging = $state(false);
let dragPages = $state<number[]>([]);
let dropIndex = $state(-1); // index in pageOrder where cyan line is drawn; -1 = none
let ghostX = $state(0);
let ghostY = $state(0);
let ghostImages = $state<string[]>([]);
// 🔍 SEARCH: "pdf-v2 drag pending" - tracks pointerdown before movement threshold; keeps dragging=false for simple clicks
let _dragPending = false;
let _dragStartX = 0;
let _dragStartY = 0;

// 🔍 SEARCH: "pdf-v2 thumb numPages reset" - resets pageOrder+selection when a new PDF is loaded
// CRITICAL: untrack() prevents writes to pageOrder/selectedPages from being seen as reactive
// dependencies of this effect, avoiding effect_update_depth_exceeded in Svelte 5
$effect(() => {
const n = numPages; // explicitly track only numPages
untrack(() => {
if (n !== _prevNumPages) {
_prevNumPages = n;
pageOrder = Array.from({ length: n }, (_, i) => i + 1);
selectedPages = new Set();
onPageOrderChange?.(pageOrder);
}
});
});

// 🔍 SEARCH: "pdf-v2 thumb order notify" - REMOVED: was $effect that fired on every pageOrder change
// CRITICAL for next agent: onPageOrderChange is now called explicitly after each user-driven mutation
// (handleCtxPaste, handleCtxDelete, handleWindowPointerUp commit) — NOT via $effect to avoid
// effect_update_depth_exceeded from the parent writing pages which cascaded back here.

function updateRenderSet(visible: number[]) {
visibleThumbs = visible;
// 🔍 SEARCH: "pdf-v2 thumb defer render" - exclude pages whose full canvas is still rendering
const thumbPlan = getThumbRenderPlan(visible, numPages);
renderThumbSet = new Set(thumbPlan);
/* LLOG-T:V2TH:start */ llog('V2T', 'VI', visible.join(',') || '-', `render=[${[...renderThumbSet].join(',')}] T:V2TH`); /* LLOG-T:V2TH:end */
}

function observeThumb(el: HTMLElement, page: number) {
thumbEls.set(page, el);
if (io) {
io.observe(el);
/* LLOG-T:PG8X:start */ llog('V2T', 'OBS', String(page), `T:PG8X io.observe called thumbEls.size=${thumbEls.size}`); /* LLOG-T:PG8X:end */
} else {
/* LLOG-T:PG8X:start */ llog('V2T', 'OBS_FAIL', String(page), 'T:PG8X io is null'); /* LLOG-T:PG8X:end */
}
}

function setupIO() {
// 🔍 SEARCH: "pdf-v2 IO setup" | "pdf-v2 intersection observer init"
// CRITICAL for next agent:
// 1) Must call io.disconnect() before reassigning to prevent duplicate observers
// 2) rootMargin '200px 0px' pre-renders thumbs before they scroll into view — do not reduce
// 3) Re-run after containerEl is available (called in onMount only)
// 4) visibleEls is keyed by Element (not page number) so duplicate page numbers (copy+paste) don't collide
	io?.disconnect();
const visibleEls = new Set<Element>();

io = new IntersectionObserver(
(entries) => {
/* LLOG-T:PG8X:start */ llog('V2T', 'IO', entries.map(e => `p${(e.target as HTMLElement).dataset.page}=${e.isIntersecting?'IN':'OUT'}`).join(','), `T:PG8X raw IO entries count=${entries.length}`); /* LLOG-T:PG8X:end */
for (const e of entries) {
if (e.isIntersecting) {
visibleEls.add(e.target);
} else {
visibleEls.delete(e.target);
}
}
if (_debounceTimer) clearTimeout(_debounceTimer);
_debounceTimer = setTimeout(() => {
const pages = [...visibleEls]
.map(el => Number((el as HTMLElement).dataset.page))
.filter(p => p > 0);
/* LLOG-T:PG8X:start */ llog('V2T', 'IO_DB', JSON.stringify({ visEls: visibleEls.size, pages }), 'T:PG8X debounce resolved'); /* LLOG-T:PG8X:end */
updateRenderSet([...new Set(pages)].sort((a, b) => a - b));
}, 16);
},
{ root: containerEl, rootMargin: '200px 0px', threshold: 0.01 }
);

for (const [page, el] of thumbEls) {
io.observe(el);
}
}

onMount(() => {
// 🔍 SEARCH: "pdf-v2 thumb mount" | "pdf-v2 window event listeners"
// CRITICAL for next agent:
// 1) pointermove + pointerup MUST be on window (not container) to catch events outside panel during drag
// 2) Must mirror removeEventListener in onDestroy with identical references
// 3) setupIO() must run after bind:this={containerEl} resolves (onMount guarantees this)
	setupIO();
	{
		const rowEl = thumbEls.get(1) ?? null;
		const borderEl = rowEl?.querySelector<HTMLElement>('[data-thumbcard]') ?? null;
		const borderRect = borderEl?.getBoundingClientRect() ?? null;
		const cardRect = borderEl?.getBoundingClientRect() ?? null;
		llog('V2T', 'SIZES', JSON.stringify({
			thumbW: THUMB_WIDTH, thumbH: THUMB_ESTIMATED_HEIGHT,
			vpW: window.innerWidth, vpH: window.innerHeight,
			panelW: containerEl?.offsetWidth ?? 0, panelH: containerEl?.offsetHeight ?? 0,
			borderW: borderEl?.offsetWidth ?? 0, borderH: borderEl?.offsetHeight ?? 0,
			borderTL: borderRect ? { x: Math.round(borderRect.left), y: Math.round(borderRect.top) } : null,
			borderBR: borderRect ? { x: Math.round(borderRect.right), y: Math.round(borderRect.bottom) } : null,
			pageTL: cardRect ? { x: Math.round(cardRect.left), y: Math.round(cardRect.top) } : null,
			pageBR: cardRect ? { x: Math.round(cardRect.right), y: Math.round(cardRect.bottom) } : null,
		}), 'thumb+border+page coords');
	}
	window.addEventListener('pointermove', handleWindowPointerMove);
	window.addEventListener('pointerup', handleWindowPointerUp);
});

onDestroy(() => {
io?.disconnect();
if (_debounceTimer) clearTimeout(_debounceTimer);
window.removeEventListener('pointermove', handleWindowPointerMove);
window.removeEventListener('pointerup', handleWindowPointerUp);
});

function bindThumb(el: HTMLElement, page: number) {
observeThumb(el, page);
return {
destroy() {
io?.unobserve(el);
// CRITICAL for next agent: only delete from thumbEls if this element is still the registered one
// (duplicate page numbers from copy+paste mean two elements share the same page key)
if (thumbEls.get(page) === el) thumbEls.delete(page);
}
};
}

// ---- Checkbox ----
// 🔍 SEARCH: "pdf-v2 thumb checkbox toggle" | "pdf-v2 selection state"
// CRITICAL for next agent:
// 1) e.stopPropagation() is required — without it the row onclick fires and navigates to the page
// 2) selectedPages is replaced (not mutated) so Svelte reactivity triggers correctly
// 3) dragPages inherits from selectedPages when size > 1 — do not break this link
function toggleSelect(e: MouseEvent, page: number) {
e.stopPropagation();
const next = new Set(selectedPages);
if (next.has(page)) {
next.delete(page);
} else {
next.add(page);
}
selectedPages = next;
llog('V2T', 'SEL', String(page), `selected=[${[...next].join(',')}]`);
}

// 🔍 SEARCH: "pdf-v2 thumb keyboard nav" - Up/Down/Home/End arrow support in thumbnail panel
function scrollAndFocus(page: number) {
const el = thumbEls.get(page);
// 🔍 SEARCH: "pdf-v2 thumb focus" - must explicitly focus the row div so arrow keys work after click/programmatic nav
if (el) {
el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
el.focus();
llog('V2T', 'FOCUS_ROW', JSON.stringify({ page, activeEl: document.activeElement?.tagName, role: (document.activeElement as HTMLElement)?.dataset?.page }), 'scrollAndFocus called focus()');
} else {
llog('V2T', 'FOCUS_ROW_MISS', JSON.stringify({ page }), 'scrollAndFocus: no element in thumbEls for page');
}
}

function handleItemKeydown(e: KeyboardEvent, page: number, idx: number) {
// 🔍 SEARCH: "pdf-v2 thumb keydown" - logs confirm whether handler fires; if not firing, focus is NOT on the row div
llog('V2T', 'KEYDOWN', JSON.stringify({ key: e.key, page, idx, activeEl: document.activeElement?.tagName, activeDataPage: (document.activeElement as HTMLElement)?.dataset?.page, activeId: document.activeElement?.id }), 'keydown on thumb row');
switch (e.key) {
case 'Enter':
onSelectPage(page);
break;
case 'ArrowDown': {
e.preventDefault();
e.stopPropagation();
const next = pageOrder[idx + 1];
if (next !== undefined) { onSelectPage(next); scrollAndFocus(next); }
break;
}
case 'ArrowUp': {
e.preventDefault();
e.stopPropagation();
const prev = pageOrder[idx - 1];
if (prev !== undefined) { onSelectPage(prev); scrollAndFocus(prev); }
break;
}
case 'Home': {
e.preventDefault();
e.stopPropagation();
const first = pageOrder[0];
if (first !== undefined) { onSelectPage(first); scrollAndFocus(first); }
break;
}
case 'End': {
e.preventDefault();
e.stopPropagation();
const last = pageOrder[pageOrder.length - 1];
if (last !== undefined) { onSelectPage(last); scrollAndFocus(last); }
break;
}
}
}

// ---- Drag-and-drop reorder ----
// 🔍 SEARCH: "pdf-v2 drag reorder" | "pdf-v2 drop commit"
// CRITICAL for next agent:
// 1) dragging is intentionally NOT set in handlePointerDown — set in pointermove after 4px threshold
// 2) pageOrder is visual-only; PDF bytes are NOT modified
// 3) adj calculation compensates for drag pages removed before dropIndex — do not simplify
function getCanvasSnapshot(page: number): string | null {
const el = thumbEls.get(page);
if (!el) return null;
const canvas = el.querySelector('canvas');
if (!canvas) return null;
try { return canvas.toDataURL(); } catch { return null; }
}

function calcDropIndex(clientY: number): number {
// 🔍 SEARCH: "pdf-v2 drop index" - include placeholder rects so cursor above/below dragged page maps correctly
for (let i = 0; i < pageOrder.length; i++) {
const el = thumbEls.get(pageOrder[i]);
if (!el) continue;
const rect = el.getBoundingClientRect();
if (clientY < rect.top + rect.height / 2) return i;
}
return pageOrder.length;
}

function handlePointerDown(e: PointerEvent, page: number) {
// Do not start drag when clicking the checkbox wrapper
if ((e.target as HTMLElement).closest('[data-cb]')) return;
// 🔍 SEARCH: "pdf-v2 drag pointer" - dragging stays false until movement threshold; simple clicks never trigger drag state
const pages = selectedPages.has(page) && selectedPages.size > 1
? [...selectedPages]
: [page];
dragPages = pages;
_dragStartX = e.clientX;
_dragStartY = e.clientY;
ghostX = e.clientX;
ghostY = e.clientY;
dropIndex = calcDropIndex(e.clientY);
_dragPending = true;
// dragging intentionally NOT set here — set in pointermove after threshold
}

function handleWindowPointerMove(e: PointerEvent) {
if (_dragPending && !dragging) {
const dx = Math.abs(e.clientX - _dragStartX);
const dy = Math.abs(e.clientY - _dragStartY);
if (dx > 4 || dy > 4) {
ghostImages = [getCanvasSnapshot(dragPages[0]) ?? ''];
dragging = true;
llog('V2T', 'DRAG_START', JSON.stringify({ pages: dragPages }), 'drag threshold reached');
}
}
if (!dragging) return;
// 🔍 SEARCH: "pdf-v2 ghost x fixed" - only Y follows cursor; X stays fixed so ghost stays in thumbnail panel, not drifting into main viewer
ghostY = e.clientY;
dropIndex = calcDropIndex(e.clientY);
}

function handleWindowPointerUp(_e: PointerEvent) {
// 🔍 SEARCH: "pdf-v2 drag up" | "pdf-v2 drop guard"
// CRITICAL for next agent:
// 1) _dragPending guard prevents spurious up events when no drag was started
// 2) !dragging branch handles simple click — do not add navigation here; onclick on row handles it
// 3) ghostImages must be cleared here; if not cleared ghost stays visible after drop
	if (!_dragPending) return;
_dragPending = false;
if (!dragging) {
// Simple click (no movement threshold reached) — reset pending state; onclick handles navigation
dragPages = [];
dropIndex = -1;
return;
}
// Real drag — commit reorder
if (dropIndex >= 0 && dropIndex <= pageOrder.length) {
const without = pageOrder.filter(p => !dragPages.includes(p));
// Adjust insertion index for removed drag pages that were before dropIndex
let adj = dropIndex;
for (let i = 0; i < dropIndex && i < pageOrder.length; i++) {
if (dragPages.includes(pageOrder[i])) adj--;
}
adj = Math.max(0, Math.min(adj, without.length));
pageOrder = [...without.slice(0, adj), ...dragPages, ...without.slice(adj)];
llog('V2T', 'DRAG_END', JSON.stringify({ newOrder: pageOrder.slice(0, 10), adj }), 'reorder committed');
onPageOrderChange?.(pageOrder);
}
dragging = false;
dragPages = [];
dropIndex = -1;
ghostImages = [];
}
</script>

<!-- 🔍 SEARCH: "pdf-v2 thumb panel wrapper" - outer shell carries width/bg/focus tracking; inner scroll div owns scroll -->
<div
	class="flex flex-col h-full w-[200px] shrink-0 bg-base-200 select-none"
	onfocusin={(e) => { panelFocused = true; llog('V2T', 'PANEL_FOCUS_IN', JSON.stringify({ from: (e.relatedTarget as HTMLElement)?.tagName, fromId: (e.relatedTarget as HTMLElement)?.id, to: (e.target as HTMLElement)?.tagName, toDataPage: (e.target as HTMLElement)?.dataset?.page }), 'focus entered thumb panel stage=' + (scrollbarHovered ? '3_normal' : '2_thin')); }}
	onfocusout={(e) => { const outerEl = e.currentTarget as HTMLElement; const leaving = !outerEl.contains(e.relatedTarget as Node); if (leaving) { panelFocused = false; scrollbarHovered = false; } llog('V2T', 'PANEL_FOCUS_OUT', JSON.stringify({ leaving }), 'focus left thumb panel'); }}
>
<!-- 🔍 SEARCH: "pdf-v2 thumb header controls" - select all toggle + add blank page button -->
<div class="flex items-center gap-1 px-2 py-1 border-b border-base-300 shrink-0">
	<button
		class="btn btn-ghost btn-xs flex-1 justify-start gap-1.5 text-xs font-normal"
		onclick={handleSelectAll}
		title={allSelected ? 'Deselect all pages' : 'Select all pages'}
	>
		<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
			{#if allSelected}
				<rect x="2" y="2" width="12" height="12" rx="2"/>
				<path stroke-linecap="round" stroke-linejoin="round" d="M5 8l2.5 2.5L11 5.5"/>
			{:else if selectedPages.size > 0}
				<rect x="2" y="2" width="12" height="12" rx="2"/>
				<line x1="4.5" y1="8" x2="11.5" y2="8"/>
			{:else}
				<rect x="2" y="2" width="12" height="12" rx="2"/>
			{/if}
		</svg>
		{selectedPages.size > 0 ? `${selectedPages.size} / ${pageOrder.length}` : 'Select all'}
	</button>
	<button
		class="btn btn-ghost btn-xs px-1.5"
		onclick={handleInsertFile}
		disabled={isInsertingFile || !filePath}
		title="Insert document after selected page"
		aria-label="Insert document after selected page"
	>
		{#if isInsertingFile}
			<span class="loading loading-spinner loading-xs"></span>
		{:else}
			<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
				<line x1="8" y1="3" x2="8" y2="13" stroke-linecap="round"/>
				<line x1="3" y1="8" x2="13" y2="8" stroke-linecap="round"/>
			</svg>
		{/if}
	</button>
</div>

<div
bind:this={containerEl}
role="region"
aria-label="Page thumbnails"
class="thumb-scroll flex flex-col items-stretch gap-2 overflow-y-auto overflow-x-hidden py-2 pl-3 pr-1 flex-1 min-h-0 {panelFocused ? (scrollbarHovered ? 'thumb-scrollbar-normal' : 'thumb-focused') : ''}"
onpointermove={handlePanelPointerMove}
onpointerleave={handlePanelPointerLeave}
oncontextmenu={(e) => {
	// Fires only for right-clicks on the empty rail (thumb items call stopPropagation)
	const clip = getPdfPageClipboard();
	if (!clip.pages.length) return;
	e.preventDefault();
	e.stopPropagation();
	ctxPage = -1; // sentinel: empty area → "Paste at end"
	ctxX = Math.min(e.clientX, window.innerWidth - 215);
	ctxY = Math.min(e.clientY, window.innerHeight - 120);
	ctxVisible = true;
}}
>
{#each pageOrder as page, idx (idx)}
{#if dragging && dropIndex === idx}
<div class="h-0.5 rounded-full bg-cyan-400 shrink-0 mx-1" style="box-shadow:0 0 6px 2px rgba(34,211,238,0.7);"></div>
{/if}
<!-- 🔍 SEARCH: "pdf-v2 selected row shell" | "pdf-v2 bottom dark gap" - row must hug rendered content; placeholder height lives inside PdfV2Canvas now -->
<!-- CRITICAL for next agent:
1) Do NOT re-add min-height on the row wrapper; it recreates the dark bottom gutter inside the selected outline.
2) Pre-render placeholder height is owned by PdfV2Canvas, not this row shell.
3) self-start is required so the row shell does not stretch to the full panel width.
4) Keyboard focus stays on the row, but the visible focus ring must be drawn on data-thumbcard so gray focus and cyan selection share the same box.
-->
<div
use:bindThumb={page}
data-page={page}
	class="group shrink-0 self-start flex flex-row items-start gap-2 cursor-grab rounded-sm focus:outline-none"
role="button"
tabindex="0"
aria-label="Page {page}"
onpointerdown={(e) => handlePointerDown(e, page)}
onkeydown={(e) => handleItemKeydown(e, page, idx)}
ondragstart={(e) => e.preventDefault()}
oncontextmenu={(e) => handleThumbContextMenu(e, page)}
>
<!-- 🔍 SEARCH: "pdf-v2 thumb checkbox" - page selection for batch operations -->
<div
	data-cb
	class="shrink-0 mt-1 p-1 rounded cursor-default hover:bg-cyan-500/30"
	role="presentation"
	onclick={(e) => toggleSelect(e, page)}
	onkeydown={(e) => e.stopPropagation()}
>
	<input
		type="checkbox"
		class="checkbox checkbox-xs rounded-none cursor-default pointer-events-none block"
		checked={selectedPages.has(page)}
		tabindex="-1"
		aria-label="Select page {page}"
	/>
</div>
						<!-- 🔍 SEARCH: "pdf-v2 thumb card" | "pdf-v2 selected page border" | "pdf-v2 hover focus border" - page border logic must stay on page-only card, never on checkbox row -->
						<!-- CRITICAL for next agent:
						1) Selected cyan outline belongs on data-thumbcard so width matches the visible page instead of row+checkbox lane.
						2) Keep row shell unstyled for selection or the 32px left gutter returns.
						3) Badge stays inside this relative card; moving selection elsewhere can desync badge and border.
						4) Keyboard focus styling must also live here (via group-focus) so gray focus ring matches cyan selected ring geometry.
						5) Hover gray outline must also live here; never put hover border on the row shell or checkbox lane.
						6) Hover/focus must never override the selected cyan page; selected page keeps cyan border as-is.
						-->
			<div
				data-thumbcard
				role="button"
				tabindex="-1"
							class="relative rounded-sm {currentPage === page && !(dragging && dragPages.includes(page)) ? 'outline outline-4 outline-cyan-400' : 'outline-none hover:outline hover:outline-4 hover:outline-base-content/35 group-focus:outline group-focus:outline-4 group-focus:outline-base-content/35'}"
				style="width:{THUMB_WIDTH}px;"
				onclick={() => { onSelectPage(page); scrollAndFocus(page); }}
				onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { onSelectPage(page); scrollAndFocus(page); } }}
			>
				{#if dragging && dragPages.includes(page)}
					<div
						class="rounded-sm bg-base-300 border-2 border-dashed border-base-content/20 opacity-30"
						style="height:{THUMB_ESTIMATED_HEIGHT}px;"
					></div>
				{:else if renderThumbSet.has(page)}
					<PdfV2Canvas
						{pdf}
						pageNumber={page}
						cssWidth={THUMB_WIDTH}
						thumbnail={true}
						active={false}
					/>
				{:else}
					<div
						class="rounded-sm bg-base-100 shadow-sm"
						style="height:{THUMB_ESTIMATED_HEIGHT}px;"
					></div>
				{/if}
				<!-- 🔍 SEARCH: "pdf-v2 thumb page badge" - shows position (idx+1), not original page number -->
				<div
					class="absolute left-1/2 bottom-2 -translate-x-1/2 z-10 px-2 py-0.5 rounded-full text-xs font-medium leading-none pointer-events-none {currentPage === page && !(dragging && dragPages.includes(page)) ? 'bg-cyan-400 text-white' : 'bg-base-300 text-base-content/70'}"
				>
					{idx + 1}
				</div>
			</div>
		</div>
{/each}
{#if dragging && dropIndex === pageOrder.length}
<div class="h-0.5 rounded-full bg-cyan-400 shrink-0 mx-1" style="box-shadow:0 0 6px 2px rgba(34,211,238,0.7);"></div>
{/if}
</div>
</div>

<!-- 🔍 SEARCH: "pdf-v2 thumb drag ghost" - fixed overlay following cursor during drag -->
{#if dragging && dragPages.length > 0}
<div
class="fixed pointer-events-none z-[500] opacity-75 border-2 border-cyan-400 rounded shadow-2xl"
style="left:{ghostX - GHOST_WIDTH / 2}px; top:{ghostY - GHOST_ESTIMATED_HEIGHT / 2}px; width:{GHOST_WIDTH}px;"
>
{#if ghostImages[0]}
<img src={ghostImages[0]} class="rounded w-full" alt="page {dragPages[0]}" />
{:else}
<div
class="bg-base-100 flex items-center justify-center text-xs rounded"
style="height:{THUMB_ESTIMATED_HEIGHT}px;"
>
{dragPages[0]}
</div>
{/if}
{#if dragPages.length > 1}
<div class="absolute -top-2 -right-2 bg-cyan-400 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center font-bold leading-none z-10">
{dragPages.length}
</div>
{/if}
</div>
{/if}

<!-- 🔍 SEARCH: "pdf-v2 thumb context menu mount" -->
<PdfV2ThumbContextMenu
	bind:visible={ctxVisible}
	x={ctxX}
	y={ctxY}
	page={ctxPage}
	selectedPages={[...selectedPages]}
	oncopy={handleCtxCopy}
	oncut={handleCtxCut}
	onpaste={handleCtxPaste}
	onpasteBefore={handleCtxPasteBefore}
	ondelete={handleCtxDelete}
	onfavorite={(pages) => llog('V2T', 'CTX_FAVORITE', JSON.stringify({ pages }), 'favorite - not yet implemented')}
	onsavePageAs={(pages) => { llog('V2T', 'CTX_SAVE_PAGE_AS', JSON.stringify({ pages }), 'save copy'); onOpenSaveCopy?.(); }}
	onsplitFromHere={handleSplitFromHere}
	onexportPage={(pages) => llog('V2T', 'CTX_EXPORT', JSON.stringify({ pages }), 'exportPage - not yet implemented')}
	onprintPage={printThumbnailPages}
	onproperties={(page) => { llog('V2T', 'CTX_PROPERTIES', JSON.stringify({ page }), 'opening properties modal'); propertiesModalOpen = true; }}
/>

<!-- 🔍 SEARCH: "pdf-v2 thumb split modal mount" - mounted here so it has access to filePath + splitPage state -->
{#if splitModalOpen && filePath}
	<PdfV2SplitModal
		{filePath}
		{splitPage}
		{numPages}
		onclose={() => { splitModalOpen = false; }}
	/>
{/if}

<!-- 🔍 SEARCH: "pdf-v2 thumb properties modal mount" - mounted here; has access to pdf + filePath + numPages -->
{#if propertiesModalOpen && filePath}
	<PdfV2PropertiesModal
		{filePath}
		{numPages}
		{pdf}
		onclose={() => { propertiesModalOpen = false; }}
	/>
{/if}

<style>
	/* 🔍 SEARCH: "pdf-v2 thumb scrollbar" - 3-stage scrollbar: hidden / thin / normal */
	/* Stage 1: no focus - fully hidden via scrollbar-width + webkit display:none */
	.thumb-scroll {
		scrollbar-width: none; /* standard CSS - hides in Chromium 121+ / WebView2 */
	}
	.thumb-scroll::-webkit-scrollbar {
		display: none;
		width: 0;
	}
	.thumb-scroll::-webkit-scrollbar-track {
		background: transparent;
	}
	.thumb-scroll::-webkit-scrollbar-thumb {
		background: transparent;
		border-radius: 4px;
	}
	/* Stage 2: panel focused, cursor not on scrollbar - very thin scrollbar */
	.thumb-scroll.thumb-focused {
		scrollbar-width: thin;
	}
	.thumb-scroll.thumb-focused::-webkit-scrollbar {
		display: block;
		width: 2px;
	}
	.thumb-scroll.thumb-focused::-webkit-scrollbar-thumb {
		background: rgba(120, 120, 120, 0.30);
		border-radius: 4px;
	}
	/* Stage 3: panel focused AND cursor on scrollbar zone - normal scrollbar */
	.thumb-scroll.thumb-scrollbar-normal {
		scrollbar-width: auto;
	}
	.thumb-scroll.thumb-scrollbar-normal::-webkit-scrollbar {
		display: block;
		width: 4px;
	}
	.thumb-scroll.thumb-scrollbar-normal::-webkit-scrollbar-thumb {
		background: rgba(120, 120, 120, 0.55);
		border-radius: 4px;
	}
	/* 🔍 SEARCH: "pdf-v2 thumb checkbox cyan" | "pdf-v2 checkbox checkmark color" - checked fill + mark styling for thumbnail selection checkbox */
	/* CRITICAL for next agent:
	1) DaisyUI checkbox checkmark is drawn with background-image gradients (fill=--chkbg, mark=--chkfg).
	2) Do NOT use CSS var() references inside the background-image here — DaisyUI base rule can override them.
	3) Hardcode both fill (#22d3ee = cyan-400) and mark (#1c1c1c) directly so the checkmark is always visible.
	4) Limit selectors to .thumb-scroll so other checkboxes in the app do not change.
	5) Do NOT use inset box-shadow/::before to fake the fill; that covers the gradient-based checkmark completely.
	*/
	.thumb-scroll input[type='checkbox']:checked {
		background-color: #22d3ee !important;
		background-repeat: no-repeat !important;
		background-image:
			linear-gradient(-45deg, transparent 65%, #22d3ee 65.99%),
			linear-gradient(45deg, transparent 75%, #22d3ee 75.99%),
			linear-gradient(-45deg, #22d3ee 40%, transparent 40.99%),
			linear-gradient(45deg, #22d3ee 30%, #1c1c1c 30.99%, #1c1c1c 40%, transparent 40.99%),
			linear-gradient(-45deg, #1c1c1c 50%, #22d3ee 50.99%) !important;
		border-color: #22d3ee !important;
	}
</style>