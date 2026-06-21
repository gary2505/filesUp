<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/features/pdf-workspace/components/pdf-organizer.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/features/pdf-workspace/pdf-workspace.svelte

PURPOSE:
  Minimal organizer-mode panel for PDF page management.
  Gives the workspace a dedicated page operations surface before Rust commands land.

TRIGGER:
  - Mounted when PdfWorkspace enters organizer mode

CRITICAL:
  - Keep this panel lightweight and page-task-focused
  - Current actions are UI-first command hooks; backend mutations come later
  - Selection model should remain simple and predictable
═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import {
		loadPdfDocument,
		renderPdfPage,
		resolvePdfThumbnailScale,
		type LoadedPdfDocument
	} from '../services/pdf-renderer';

	interface Props {
		srcUrl: string;
		pageCount: number;
		selectedPage: number;
		selectedPages?: number[];
		busy?: boolean;
		onClose: () => void;
		onSelectPage?: (pageNumber: number) => void;
		onTogglePageSelection?: (pageNumber: number) => void;
		onSelectAllPages?: () => void;
		onClearSelection?: () => void;
		onCommand?: (command: string) => void;
	}

	let {
		srcUrl,
		pageCount,
		selectedPage,
		selectedPages = [],
		busy = false,
		onClose,
		onSelectPage,
		onTogglePageSelection,
		onSelectAllPages,
		onClearSelection,
		onCommand
	}: Props = $props();
	const pages = $derived(Array.from({ length: Math.max(1, pageCount || 1) }, (_, index) => index + 1));
	const selectedCount = $derived(selectedPages.length);

	type ThumbnailView = {
		pageNumber: number;
		width: number;
		height: number;
	};

	let thumbnailViews = $state<ThumbnailView[]>([]);
	let loadedDocument: LoadedPdfDocument | null = $state(null);
	let isLoading = $state(false);
	let draggedPageNumber = $state<number | null>(null);
	let dropTargetPageNumber = $state<number | null>(null);
	let loadSeq = 0;
	let renderSeq = 0;
	const canvasByPage = new Map<number, HTMLCanvasElement>();
	const buttonByPage = new Map<number, HTMLButtonElement>();

	function isPageSelected(pageNumber: number): boolean {
		return selectedPages.includes(pageNumber);
	}

	function selectPage(pageNumber: number): void {
		onSelectPage?.(pageNumber);
	}

	function handleDragStart(event: DragEvent, pageNumber: number): void {
		if (busy) {
			event.preventDefault();
			return;
		}
		draggedPageNumber = pageNumber;
		dropTargetPageNumber = pageNumber;
		onSelectPage?.(pageNumber);
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', String(pageNumber));
		}
	}

	function handleDragOver(event: DragEvent, pageNumber: number): void {
		if (busy || draggedPageNumber === null || draggedPageNumber === pageNumber) return;
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'move';
		}
		dropTargetPageNumber = pageNumber;
	}

	function clearDragState(): void {
		draggedPageNumber = null;
		dropTargetPageNumber = null;
	}

	// 🔍 SEARCH: "pdf organizer drag drop" - HTML drag-and-drop page reorder trigger for the organizer card grid.
	// CRITICAL for next agent:
	// 1) Dragging is single-page only for now; multi-select still uses explicit batch actions.
	// 2) The organizer stays string-command based by emitting `organize:move-to:from:to` back to PdfWorkspace.
	// 3) Do-not-break rule: always clear drag state after drop/end so hover styling cannot get stuck.
	function handleDrop(event: DragEvent, pageNumber: number): void {
		if (busy || draggedPageNumber === null || draggedPageNumber === pageNumber) {
			clearDragState();
			return;
		}
		event.preventDefault();
		onCommand?.(`organize:move-to:${draggedPageNumber}:${pageNumber}`);
		clearDragState();
	}

	async function replaceLoadedDocument(nextDocument: LoadedPdfDocument | null): Promise<void> {
		const previousDocument = loadedDocument;
		loadedDocument = nextDocument;
		if (!previousDocument || previousDocument === nextDocument) return;
		await previousDocument.destroy();
	}

	function registerCanvas(node: HTMLCanvasElement, pageNumber: number) {
		canvasByPage.set(pageNumber, node);
		return {
			destroy() {
				canvasByPage.delete(pageNumber);
			}
		};
	}

	function registerButton(node: HTMLButtonElement, pageNumber: number) {
		buttonByPage.set(pageNumber, node);
		return {
			destroy() {
				buttonByPage.delete(pageNumber);
			}
		};
	}

	$effect(() => {
		const currentSelectedPage = selectedPage;
		const button = buttonByPage.get(currentSelectedPage);
		if (!button) return;
		button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	$effect(() => {
		const nextSrcUrl = srcUrl;
		const nextPageCount = pageCount;
		let cancelled = false;
		const currentLoadSeq = ++loadSeq;

		isLoading = true;
		thumbnailViews = [];

		void (async () => {
			await replaceLoadedDocument(null);
			canvasByPage.clear();

			if (!nextSrcUrl || nextPageCount <= 0) {
				isLoading = false;
				return;
			}

			try {
				const nextDocument = await loadPdfDocument(nextSrcUrl);
				if (cancelled || currentLoadSeq !== loadSeq) {
					await nextDocument.destroy();
					return;
				}

				await replaceLoadedDocument(nextDocument);
				thumbnailViews = Array.from({ length: nextPageCount }, (_, index) => ({
					pageNumber: index + 1,
					width: 0,
					height: 0
				}));
				await tick();
				if (cancelled || currentLoadSeq !== loadSeq) return;
				isLoading = false;
			} catch {
				if (cancelled || currentLoadSeq !== loadSeq) return;
				thumbnailViews = [];
				isLoading = false;
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	// 🔍 SEARCH: "pdf organizer thumbnail render loop" - renders real page previews inside organizer cards using the same pdf.js thumbnail pipeline.
	// CRITICAL for next agent:
	// 1) Keep organizer thumbnail rendering independent from the main canvas and left rail so each surface can evolve separately.
	// 2) Use compact bounds to keep memory stable even when organizer shows many pages.
	// 3) Do-not-break rule: preserve page order and selection focus while thumbnails stream in.
	$effect(() => {
		const documentHandle = loadedDocument;
		const viewSignature = thumbnailViews.map((view) => view.pageNumber).join('|');
		if (!documentHandle || !viewSignature) return;

		let cancelled = false;
		const currentRenderSeq = ++renderSeq;

		void (async () => {
			for (const view of thumbnailViews) {
				if (cancelled || currentRenderSeq !== renderSeq) return;

				const canvas = canvasByPage.get(view.pageNumber);
				if (!canvas) continue;

				const page = await documentHandle.document.getPage(view.pageNumber);
				if (cancelled || currentRenderSeq !== renderSeq) {
					page.cleanup();
					return;
				}

				const scale = resolvePdfThumbnailScale(page, 96, 128);
				const rendered = await renderPdfPage(page, canvas, scale);
				view.width = rendered.width;
				view.height = rendered.height;
				page.cleanup();
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	// 🔍 SEARCH: "pdf organizer file combine actions" - keeps merge/insert/save-copy actions available in organizer mode alongside page operations
	// CRITICAL for next agent:
	// 1) `merge` reuses the global workspace flow because it targets the whole document, not a page selection.
	// 2) `insert` stays focused-page based so the inserted PDF lands after the visible target page.
	// 3) Do-not-break rule: keep organizer commands string-based so PdfWorkspace remains the single action router.
	function runAction(action: 'move-up' | 'move-down' | 'rotate' | 'extract' | 'extract-text' | 'ocr' | 'save-ocr-copy' | 'convert' | 'split' | 'insert' | 'merge' | 'save-copy' | 'delete'): void {
		if (busy) return;
		if (action === 'merge') {
			onCommand?.('merge');
			return;
		}
		if (action === 'save-copy') {
			onCommand?.('save copy');
			return;
		}
		if (action === 'save-ocr-copy') {
			const targetPages = selectedPages.length > 0 ? selectedPages : [selectedPage];
			onCommand?.(`organize:save-ocr-copy:${targetPages.join(',')}`);
			return;
		}
		if (action === 'insert') {
			onCommand?.(`organize:insert:${selectedPage}`);
			return;
		}
		const targetPages = action === 'move-up' || action === 'move-down'
			? [selectedPage]
			: (selectedPages.length > 0 ? selectedPages : [selectedPage]);
		onCommand?.(`organize:${action}:${targetPages.join(',')}`);
	}

	onDestroy(() => {
		clearDragState();
		buttonByPage.clear();
		canvasByPage.clear();
		void replaceLoadedDocument(null);
	});
</script>

<!-- 🔍 SEARCH: "pdf organizer panel" - right-side page operations surface for batch/selection oriented PDF workflows -->
<!-- CRITICAL for next agent: keep organizer commands string-based for now so backend command wiring can land without reshaping the UI contract. -->
<aside class="w-72 shrink-0 border-l border-base-300 bg-base-200/60">
	<div class="flex items-center justify-between border-b border-base-300 px-3 py-2">
		<div>
			<div class="text-sm font-semibold">Organizer</div>
			<div class="text-[11px] opacity-65">{pageCount || 0} pages</div>
		</div>
		<button class="btn btn-xs btn-ghost" onclick={onClose} aria-label="Close organizer" disabled={busy}>✕</button>
	</div>

	<div class="border-b border-base-300 px-3 py-2">
		<div class="mb-2 flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide opacity-60">
			<span>Selection</span>
			<div class="flex items-center gap-1">
				<button class="btn btn-ghost btn-xs h-6 min-h-6 px-2" onclick={() => onSelectAllPages?.()} disabled={busy || pageCount <= 0}>All</button>
				<button class="btn btn-ghost btn-xs h-6 min-h-6 px-2" onclick={() => onClearSelection?.()} disabled={busy || selectedCount === 0}>Clear</button>
			</div>
		</div>
		<div class="rounded-lg border border-base-300 bg-base-100 p-3 shadow-sm">
			<div class="mb-2 flex aspect-[3/4] flex-col items-center justify-center rounded border border-dashed border-base-300 bg-base-200/40 text-xs opacity-60">
				<div>Focused page {selectedPage}</div>
				<div class="mt-1 text-[10px] font-mono uppercase tracking-wide opacity-70">
					{selectedCount > 0 ? `${selectedCount} selected` : 'Using focused page'}
				</div>
			</div>
			<div class="grid grid-cols-2 gap-1">
				<button class="btn btn-xs btn-outline" onclick={() => runAction('move-up')} disabled={busy || selectedCount > 1}>Move up</button>
				<button class="btn btn-xs btn-outline" onclick={() => runAction('move-down')} disabled={busy || selectedCount > 1}>Move down</button>
				<button class="btn btn-xs btn-outline" onclick={() => runAction('insert')} disabled={busy || pageCount <= 0}>Insert PDF</button>
				<button class="btn btn-xs btn-outline" onclick={() => runAction('merge')} disabled={busy || pageCount <= 0}>Merge PDF</button>
				<button class="btn btn-xs btn-outline" onclick={() => runAction('rotate')} disabled={busy || pageCount <= 0}>Rotate 90°</button>
				<button class="btn btn-xs btn-outline" onclick={() => runAction('extract')} disabled={busy || pageCount <= 0}>Extract</button>
				<button class="btn btn-xs btn-outline col-span-2" onclick={() => runAction('extract-text')} disabled={busy || pageCount <= 0}>Extract text</button>
				<button class="btn btn-xs btn-outline col-span-2" onclick={() => runAction('ocr')} disabled={busy || pageCount <= 0}>OCR</button>
				<button class="btn btn-xs btn-outline col-span-2" onclick={() => runAction('save-ocr-copy')} disabled={busy || pageCount <= 0}>Save OCR copy</button>
				<button class="btn btn-xs btn-outline col-span-2" onclick={() => runAction('convert')} disabled={busy || pageCount <= 0}>Convert PNG</button>
				<button class="btn btn-xs btn-outline col-span-2" onclick={() => runAction('save-copy')} disabled={busy || pageCount <= 0}>Save copy</button>
				<button class="btn btn-xs btn-outline col-span-2" onclick={() => runAction('split')} disabled={busy || pageCount <= 0}>
					Split {selectedCount > 1 ? 'selected' : 'page(s)'}
				</button>
				<button class="btn btn-xs btn-error btn-outline col-span-2" onclick={() => runAction('delete')} disabled={busy || (selectedCount > 0 ? selectedCount >= pageCount : pageCount <= 1)}>
					Delete {selectedCount > 1 ? 'pages' : 'page'}
				</button>
			</div>
		</div>
	</div>

	<div class="overflow-y-auto px-2 py-2">
		<div class="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide opacity-60">Pages</div>
		<div class="grid grid-cols-2 gap-2">
			{#each pages as pageNumber}
				<div
					class="rounded-lg border p-2 shadow-sm transition-colors {pageNumber === selectedPage ? 'border-primary bg-base-100 ring-1 ring-primary/30' : isPageSelected(pageNumber) ? 'border-warning/60 bg-base-100' : 'border-base-300 bg-base-100/80'} {dropTargetPageNumber === pageNumber && draggedPageNumber !== null && draggedPageNumber !== pageNumber ? 'ring-2 ring-accent/40 border-accent/60' : ''} {draggedPageNumber === pageNumber ? 'opacity-70' : ''}"
					ondragover={(event) => handleDragOver(event, pageNumber)}
					ondrop={(event) => handleDrop(event, pageNumber)}
				>
					<div class="mb-2 flex items-center justify-between gap-2">
						<label class="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wide opacity-70">
							<input
								type="checkbox"
								class="checkbox checkbox-xs"
								checked={isPageSelected(pageNumber)}
								onchange={() => onTogglePageSelection?.(pageNumber)}
								disabled={busy}
							/>
							<span>Pick</span>
						</label>
						<span class="text-[10px] font-mono uppercase tracking-wide opacity-50">P{pageNumber}</span>
					</div>
					<button
						use:registerButton={pageNumber}
						class="w-full text-left"
						draggable={!busy}
						onclick={() => selectPage(pageNumber)}
						ondragstart={(event) => handleDragStart(event, pageNumber)}
						ondragend={() => clearDragState()}
						disabled={busy}
					>
						<div class="mb-2 flex aspect-[3/4] items-center justify-center overflow-hidden rounded border border-dashed border-base-300 bg-base-200/40 text-[11px] opacity-60">
							{#if pageCount > 0}
								<canvas use:registerCanvas={pageNumber} class="block max-h-full max-w-full rounded-sm"></canvas>
							{:else if isLoading}
								<div class="text-[9px] opacity-50">…</div>
							{:else}
								{pageNumber}
							{/if}
						</div>
						<div class="text-[10px] font-mono uppercase tracking-wide opacity-70">Page {pageNumber}</div>
					</button>
				</div>
			{/each}
		</div>
	</div>
</aside>
