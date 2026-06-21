<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-thumb-context-menu.svelte
PURPOSE: Right-click context menu for PDF thumbnail rail.
USED BY: pdf-v2-thumbnails.svelte
LAYOUT:
  Row 1 (horizontal icons): Copy | Cut | Paste* | Delete | Favorites
  Row 2+ (vertical list):   Save page as… | Split from here… | Export page… | Print page… | Properties
  * Paste shown only when pdfPageClipboard has content.
-->
<script lang="ts">
import { canPastePdfPages, pdfPageClipboard, clearPdfPageClipboard } from '../stores/pdf-v2-page-clipboard.store';

interface Props {
	visible: boolean;
	x: number;
	y: number;
	/** The page number that was right-clicked */
	page: number;
	/** All currently selected pages (for multi-page actions) */
	selectedPages: number[];
	oncopy?: (pages: number[]) => void;
	oncut?: (pages: number[]) => void;
	onpaste?: (afterPage: number) => void;
	/** Paste before the given page number */
	onpasteBefore?: (beforePage: number) => void;
	ondelete?: (pages: number[]) => void;
	onfavorite?: (pages: number[]) => void;
	onsavePageAs?: (pages: number[]) => void;
	onsplitFromHere?: (page: number) => void;
	onexportPage?: (pages: number[]) => void;
	onprintPage?: (pages: number[]) => void;
	onproperties?: (page: number) => void;
	onclose?: () => void;
}

let {
	visible = $bindable(false),
	x = 0,
	y = 0,
	page,
	selectedPages,
	oncopy,
	oncut,
	onpaste,
	onpasteBefore,
	ondelete,
	onfavorite,
	onsavePageAs,
	onsplitFromHere,
	onexportPage,
	onprintPage,
	onproperties,
	onclose,
}: Props = $props();

// 🔍 SEARCH: "pdf-v2 thumb ctx pages" - if right-clicked page is in selection, act on all; else act on just the one page
let actionPages = $derived(selectedPages.includes(page) && selectedPages.length > 1 ? selectedPages : [page]);

let hasPaste = $derived($canPastePdfPages);
let clipKind = $derived($pdfPageClipboard.kind);
let clipCount = $derived($pdfPageClipboard.pages.length);
let pasteVerb = $derived(clipKind === 'cut' ? 'Move' : 'Paste');

let menuEl: HTMLDivElement | null = $state(null);

function close() {
	visible = false;
	onclose?.();
}

function handleClickOutside(e: MouseEvent) {
	if (!(e.target as HTMLElement)?.closest('.pdf-thumb-ctx')) close();
}

function doAction(fn: () => void) {
	fn();
	close();
}

// Auto-focus the menu div on open so keyboard Escape works immediately
function focusOnOpen(el: HTMLElement) {
	el.focus();
	return {};
}
</script>

<svelte:window onclick={handleClickOutside} onkeydown={(e) => { if (visible && e.key === 'Escape') { e.stopPropagation(); close(); } }} />

{#if visible}
<div
	bind:this={menuEl}
	class="pdf-thumb-ctx fixed z-[600] bg-base-100 border border-base-300 rounded-lg shadow-xl py-1 min-w-[200px]"
	style="left:{x}px; top:{y}px;"
	role="menu"
	tabindex="-1"
	use:focusOnOpen
	onkeydown={(e) => e.key === 'Escape' && close()}
>
	<!-- ── Row 1: horizontal icon strip ── -->
	<div class="flex items-center justify-around px-2 py-1.5 gap-1 border-b border-base-300">

		{#if hasPaste}
			<!-- PDF clipboard has content: Paste Before / After + broom; hide normal icons -->
			{#if page === -1}
				<!-- Empty area: only Paste at end -->
				<button
					class="ctx-icon-btn tooltip tooltip-bottom text-cyan-400 flex-1 flex-col gap-0.5 h-auto py-1"
					data-tip="{pasteVerb} {clipCount} page{clipCount !== 1 ? 's' : ''} at end"
					onclick={() => doAction(() => onpaste?.(-1))}
					aria-label="Paste at end"
				>
					<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
					<span class="text-[9px] leading-none">{pasteVerb} at end</span>
				</button>
			{:else}
				<!-- On a page: Paste Before + Paste After -->
				<button
					class="ctx-icon-btn tooltip tooltip-bottom text-cyan-400 flex-col gap-0.5 h-auto py-1"
					data-tip="{pasteVerb} before page {page}"
					onclick={() => doAction(() => onpasteBefore?.(page))}
					aria-label="Paste before"
				>
					<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 10l7-7m0 0l7 7m-7-7v18"/></svg>
					<span class="text-[9px] leading-none">Before</span>
				</button>
				<button
					class="ctx-icon-btn tooltip tooltip-bottom text-cyan-400 flex-col gap-0.5 h-auto py-1"
					data-tip="{pasteVerb} after page {page}"
					onclick={() => doAction(() => onpaste?.(page))}
					aria-label="Paste after"
				>
					<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 14l-7 7m0 0l-7-7m7 7V3"/></svg>
					<span class="text-[9px] leading-none">After</span>
				</button>
			{/if}
			<div class="w-px h-5 bg-base-300 mx-1 shrink-0"></div>
			<button
				class="ctx-icon-btn tooltip tooltip-bottom text-warning"
				data-tip="Clear PDF clipboard"
				onclick={() => { clearPdfPageClipboard(); close(); }}
				aria-label="Clear PDF clipboard"
			>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<path d="M7 14l-3 8h4l1-4"/><path d="M10 14l0 8"/><path d="M13 14l0 8"/><path d="M16 14l2 8"/>
					<rect x="5" y="12" width="13" height="3" rx="1"/>
					<line x1="11.5" y1="2" x2="11.5" y2="12"/>
				</svg>
			</button>
		{:else}
			<!-- No clipboard content: show normal Copy / Cut / Delete / Favorites -->

			<!-- Copy -->
			<button
				class="ctx-icon-btn tooltip tooltip-bottom"
				data-tip="Copy page(s)"
				onclick={() => doAction(() => oncopy?.(actionPages))}
				aria-label="Copy"
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
						d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
				</svg>
			</button>

			<!-- Cut -->
			<button
				class="ctx-icon-btn tooltip tooltip-bottom"
				data-tip="Cut page(s)"
				onclick={() => doAction(() => oncut?.(actionPages))}
				aria-label="Cut"
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
						d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.243-4.243 3 3 0 004.243 4.243z"/>
				</svg>
			</button>

			<!-- Delete -->
			<button
				class="ctx-icon-btn tooltip tooltip-bottom text-error"
				data-tip="Delete page(s)"
				onclick={() => doAction(() => ondelete?.(actionPages))}
				aria-label="Delete"
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
						d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
				</svg>
			</button>

			<!-- Favorites / Star -->
			<button
				class="ctx-icon-btn tooltip tooltip-bottom text-warning"
				data-tip="Add to favorites"
				onclick={() => doAction(() => onfavorite?.(actionPages))}
				aria-label="Favorites"
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
						d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/>
				</svg>
			</button>
		{/if}
	</div>

	<!-- ── Row 2+: vertical action list ── -->
	<div class="py-1">

		<!-- Hide page-specific actions when right-clicked on empty area -->
		{#if page !== -1}
		<button
			class="ctx-menu-item"
			title="Save a copy of this PDF."
			onclick={() => doAction(() => onsavePageAs?.(actionPages))}
		>
			<svg class="w-4 h-4 shrink-0 text-base-content/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
					d="M17 16v2a2 2 0 01-2 2H5a2 2 0 01-2-2v-7a2 2 0 012-2h2m3-4H9a2 2 0 00-2 2v7a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-1m-1 4l-3 3m0 0l-3-3m3 3V3"/>
			</svg>
			<span>Save copy…</span>
		</button>

		<!-- Split before this page… -->
		<button
			class="ctx-menu-item"
			title="Split the PDF into two files — before and from this page."
			onclick={() => doAction(() => onsplitFromHere?.(page))}
		>
			<svg class="w-4 h-4 shrink-0 text-base-content/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
					d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2"/>
			</svg>
			<span>Split before this page…</span>
		</button>

		<!-- Export page… -->
		<button
			class="ctx-menu-item"
			title="Convert this page to an image or other format."
			onclick={() => doAction(() => onexportPage?.(actionPages))}
		>
			<svg class="w-4 h-4 shrink-0 text-base-content/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
					d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/>
			</svg>
			<span>Export page…</span>
		</button>

		<!-- Print page… -->
		<button
			class="ctx-menu-item"
			title="Print this page."
			onclick={() => doAction(() => onprintPage?.(actionPages))}
		>
			<svg class="w-4 h-4 shrink-0 text-base-content/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
					d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/>
			</svg>
			<span>Print page…</span>
		</button>

		<div class="border-t border-base-300 my-1"></div>

		<!-- Properties -->
		<button
			class="ctx-menu-item"
			title="Page properties and metadata."
			onclick={() => doAction(() => onproperties?.(page))}
		>
			<svg class="w-4 h-4 shrink-0 text-base-content/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
					d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
			</svg>
			<span>Properties</span>
		</button>
		{/if}
	</div>
</div>
{/if}

<style>
	.ctx-icon-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		border-radius: 0.375rem;
		transition: background-color 0.12s;
		color: hsl(var(--bc) / 0.75);
	}
	.ctx-icon-btn:hover {
		background-color: hsl(var(--b2));
		color: hsl(var(--bc));
	}
	.ctx-menu-item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		padding: 0.375rem 0.75rem;
		text-align: left;
		font-size: 0.875rem;
		color: hsl(var(--bc));
		transition: background-color 0.12s;
	}
	.ctx-menu-item:hover {
		background-color: hsl(var(--b2));
	}
</style>
