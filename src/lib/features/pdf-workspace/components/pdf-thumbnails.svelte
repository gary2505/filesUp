<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/features/pdf-workspace/components/pdf-thumbnails.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/features/pdf-workspace/pdf-workspace.svelte

PURPOSE:
  Auto-hidden rail placeholder for PDF page thumbnails.
  Establishes the workspace layout before real thumbnail rendering lands.

TRIGGER:
  - Mounted when thumbnails rail is toggled on in PdfWorkspace

CRITICAL:
  - Keep width stable so the canvas does not jump when thumbnails appear
  - Real page thumbnails should replace the placeholder tiles later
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
		pageCount?: number;
		selectedPage?: number;
		onSelectPage?: (pageNumber: number) => void;
		searchMatches?: Record<number, number>;
	}

	let {
		srcUrl,
		pageCount = 0,
		selectedPage = 1,
		onSelectPage,
		searchMatches = {}
	}: Props = $props();

	type ThumbnailView = {
		pageNumber: number;
		width: number;
		height: number;
	};

	const thumbnailPages = $derived(
		pageCount > 0 ? Array.from({ length: pageCount }, (_, index) => index + 1) : []
	);

	let thumbnailViews = $state<ThumbnailView[]>([]);
	let loadedDocument: LoadedPdfDocument | null = $state(null);
	let isLoading = $state(false);
	let loadSeq = 0;
	let renderSeq = 0;
	const canvasByPage = new Map<number, HTMLCanvasElement>();
	const buttonByPage = new Map<number, HTMLButtonElement>();
	// 🔍 SEARCH: "pdf thumbnails lazy render" - only renders thumbnails visible in the rail + buffer
	const pageByBtn = new WeakMap<HTMLButtonElement, number>();
	let visibleThumbNums: Set<number> = new Set();
	let thumbVisVersion = $state(0);
	let thumbObserver: IntersectionObserver | null = null;
	let containerEl: HTMLDivElement | null = $state(null);
	const THUMB_BUFFER = 5;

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
		pageByBtn.set(node, pageNumber);
		thumbObserver?.observe(node);
		return {
			destroy() {
				buttonByPage.delete(pageNumber);
				thumbObserver?.unobserve(node);
				visibleThumbNums.delete(pageNumber);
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

	$effect(() => {
		const host = containerEl;
		if (!host || typeof IntersectionObserver === 'undefined') return;
		thumbObserver?.disconnect();
		thumbObserver = new IntersectionObserver(
			(entries) => {
				let changed = false;
				for (const entry of entries) {
					const pageNum = pageByBtn.get(entry.target as HTMLButtonElement);
					if (pageNum === undefined) continue;
					if (entry.isIntersecting) {
						if (!visibleThumbNums.has(pageNum)) { visibleThumbNums.add(pageNum); changed = true; }
					} else {
						if (visibleThumbNums.has(pageNum)) { visibleThumbNums.delete(pageNum); changed = true; }
					}
				}
				if (changed) thumbVisVersion += 1;
			},
			{ root: host, rootMargin: '300px 0px' }
		);
		for (const btn of buttonByPage.values()) {
			thumbObserver.observe(btn);
		}
		return () => {
			thumbObserver?.disconnect();
			thumbObserver = null;
			visibleThumbNums = new Set();
		};
	});

	// 🔍 SEARCH: "pdf thumbnail render loop" - renders compact page previews for the left thumbnail rail using the same pdf.js backend
	// CRITICAL for next agent:
	// 1) Keep thumbnail rendering independent from the main canvas so the rail survives canvas rerenders.
	// 2) Use small fixed bounds to avoid ballooning memory on long PDFs.
	// 3) Do-not-break rule: thumbnails must preserve page order and selection state.
	$effect(() => {
		const documentHandle = loadedDocument;
		const viewSignature = thumbnailViews.map((view) => view.pageNumber).join('|');
		const currentThumbVisVersion = thumbVisVersion; // re-render on scroll
		void currentThumbVisVersion;
		if (!documentHandle || !viewSignature) return;

		let cancelled = false;
		const currentRenderSeq = ++renderSeq;

		void (async () => {
			const visible = visibleThumbNums;
			const allViews = thumbnailViews;
			let viewsToRender: typeof allViews;
			if (visible.size === 0) {
				viewsToRender = allViews.slice(0, 3); // first load before IO fires
			} else {
				const sorted = [...visible].sort((a, b) => a - b);
				const lo = Math.max(1, (sorted[0] ?? 1) - THUMB_BUFFER);
				const hi = Math.min(allViews.length, (sorted[sorted.length - 1] ?? 1) + THUMB_BUFFER);
				viewsToRender = allViews.filter(v => v.pageNumber >= lo && v.pageNumber <= hi);
			}

			for (const view of viewsToRender) {
				if (cancelled || currentRenderSeq !== renderSeq) return;

				const canvas = canvasByPage.get(view.pageNumber);
				if (!canvas) continue;

				const page = await documentHandle.document.getPage(view.pageNumber);
				if (cancelled || currentRenderSeq !== renderSeq) {
					page.cleanup();
					return;
				}

				const scale = resolvePdfThumbnailScale(page, 72, 96);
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

	onDestroy(() => {
		thumbObserver?.disconnect();
		thumbObserver = null;
		buttonByPage.clear();
		canvasByPage.clear();
		void replaceLoadedDocument(null);
	});
</script>

<div bind:this={containerEl} class="w-full shrink-0 overflow-y-auto border-r border-base-300 bg-base-200/70 px-2 py-2">
	<div class="flex flex-col gap-2">
		{#each thumbnailPages as pageNumber}
			<button
				use:registerButton={pageNumber}
				class="rounded border bg-base-100 p-1 text-left shadow-sm transition-colors hover:border-primary/40 {pageNumber === selectedPage ? 'border-primary ring-1 ring-primary/30' : searchMatches[pageNumber] ? 'border-warning ring-1 ring-warning/30' : 'border-base-300'}"
				onclick={() => onSelectPage?.(pageNumber)}
			>
				<div class="flex min-h-[94px] items-center justify-center rounded border border-dashed border-base-300 bg-base-200/40 overflow-hidden">
					{#if pageCount > 0}
						<canvas use:registerCanvas={pageNumber} class="block max-h-[94px] max-w-full rounded-sm"></canvas>
					{:else if isLoading}
						<div class="text-[9px] opacity-50">…</div>
					{/if}
				</div>
				<div class="pt-1 text-center text-[10px] font-mono opacity-70">{pageNumber}</div>
				{#if searchMatches[pageNumber]}
					<div class="pt-0.5 text-center text-[9px] font-semibold text-warning">{searchMatches[pageNumber]}</div>
				{/if}
			</button>
		{/each}
	</div>
</div>
