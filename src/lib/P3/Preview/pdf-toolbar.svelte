<!--
  FILE: src/lib/P3/Preview/pdf-toolbar.svelte
  PURPOSE: Action toolbar shown instead of the main PreviewToolbar when a PDF is open.
           Provides zoom dropdown (Page fit / Page width / Actual size / 50-400%),
           −/+ step buttons, nav arrows, open/reveal/close actions.
  USED BY: P3-preview.svelte
-->
<script lang="ts">
	import type { PdfZoomController } from './use-pdf-zoom.svelte.ts';
	import { PDF_ZOOM_DROPDOWN }      from './use-pdf-zoom.svelte.ts';
	import { p3Actions }              from '$lib/P3/Preview/stores/p3.store';

	interface Props {
		path:             string;
		pdfZoom:          PdfZoomController;
		onReveal:         () => void;
		onOpenExternally: () => void;
		onOpenNewWindow:  () => void;
		onReload:         () => void;
		onClose:          () => void;
	}

	let {
		path, pdfZoom,
		onReveal, onOpenExternally, onOpenNewWindow, onReload, onClose,
	}: Props = $props();

	const filename = $derived(path.split(/[\/\\]/).pop() ?? '');

	// ── Zoom dropdown ────────────────────────────────────────────────────
	let showZoomMenu = $state(false);
	let zoomBtnEl:  HTMLButtonElement | null = $state(null);
	let zoomMenuEl: HTMLDivElement    | null = $state(null);

	function pickPreset(p: typeof PDF_ZOOM_DROPDOWN[number]) {
		pdfZoom.setPreset(p, path);
		showZoomMenu = false;
	}

	function onDocClick(e: MouseEvent) {
		if (!showZoomMenu) return;
		if (zoomMenuEl && zoomMenuEl.contains(e.target as Node)) return;
		if (zoomBtnEl   && zoomBtnEl.contains(e.target as Node)) return;
		showZoomMenu = false;
	}

	function onDocKeydown(e: KeyboardEvent) {
		if (showZoomMenu && e.key === 'Escape') { showZoomMenu = false; e.stopPropagation(); }
	}
</script>

<svelte:window onclick={onDocClick} onkeydown={onDocKeydown} />

<div class="flex items-center justify-between px-3 py-2 border-b bg-base-200 shrink-0 min-w-0">

	<!-- ── Left: filename + nav arrows ───────────────────────────────── -->
	<div class="flex items-center gap-1 min-w-0">
		<div class="relative group min-w-0">
			<span class="text-sm truncate block w-[20ch] overflow-hidden cursor-default">
				{filename}
			</span>
			<div class="absolute top-full left-0 mt-1 z-50 hidden group-hover:block bg-base-100 border border-base-300 rounded shadow-md px-2.5 py-1.5 text-xs min-w-max max-w-xs break-all pointer-events-none">
				{path}
			</div>
		</div>

		<div class="flex items-center gap-0 ml-2 shrink-0">
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5"
				onclick={() => p3Actions.previewSibling(-1)}
				title="Previous file (←)"
				aria-label="Previous file"
			>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<polyline points="15 18 9 12 15 6"/>
				</svg>
			</button>
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5"
				onclick={() => p3Actions.previewSibling(1)}
				title="Next file (→)"
				aria-label="Next file"
			>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<polyline points="9 18 15 12 9 6"/>
				</svg>
			</button>
		</div>
	</div>

	<!-- ── Right: zoom + actions ──────────────────────────────────────── -->
	<div class="flex items-center gap-1 shrink-0">

		<!-- ─── PDF Zoom block ─────────────────────────────────────── -->
		<div class="flex items-stretch border border-transparent hover:border-base-300 rounded transition-colors text-xs">
			<!-- Zoom out -->
			<button
				class="btn btn-xs btn-ghost rounded-sm px-2 border-r border-base-300 disabled:opacity-40"
				onclick={() => pdfZoom.stepZoom(-1, path)}
				disabled={pdfZoom.preset.pct !== undefined && pdfZoom.preset.pct <= 50}
				title="Zoom out"
			>−</button>

			<!-- Zoom label + dropdown -->
			<div class="relative flex items-center" bind:this={zoomMenuEl}>
				<button
					bind:this={zoomBtnEl}
					class="btn btn-xs btn-ghost rounded-none px-2 min-w-[96px] justify-between gap-1 border-r border-base-300"
					onclick={(e) => { e.stopPropagation(); showZoomMenu = !showZoomMenu; }}
					title="Zoom presets"
					aria-label="Zoom presets"
				>
					<span class="tabular-nums">{pdfZoom.label}</span>
					<svg class="w-3 h-3 opacity-60 shrink-0" viewBox="0 0 12 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
						<polyline points="1,1 6,6 11,1"/>
					</svg>
				</button>

				{#if showZoomMenu}
					<div class="absolute top-full left-0 mt-1 z-[200] bg-base-100 border border-base-300 rounded-md shadow-lg min-w-[130px] py-1">
						{#each PDF_ZOOM_DROPDOWN as preset (preset.hash + preset.label)}
							<button
								class="w-full text-left px-3 py-1 hover:bg-base-200 text-xs whitespace-nowrap
									{preset.hash === pdfZoom.hash && preset.label === pdfZoom.label ? 'font-semibold text-primary' : ''}"
								onclick={() => pickPreset(preset)}
							>{preset.label}</button>
							<!-- Divider after named presets (before 50%) -->
							{#if preset.label === 'Actual size'}
								<div class="h-px bg-base-300 my-0.5 mx-2"></div>
							{/if}
						{/each}
					</div>
				{/if}
			</div>

			<!-- Zoom in -->
			<button
				class="btn btn-xs btn-ghost rounded-sm px-2 disabled:opacity-40"
				onclick={() => pdfZoom.stepZoom(1, path)}
				disabled={pdfZoom.preset.pct !== undefined && pdfZoom.preset.pct >= 400}
				title="Zoom in"
			>+</button>
		</div>

		<!-- ─── Spacer ─────────────────────────────────────────────── -->
		<div class="flex-1 min-w-2"></div>

		<!-- ─── Action buttons ─────────────────────────────────────── -->
		<button class="btn btn-xs" onclick={onOpenNewWindow}  title="Open in new MDI window">📱</button>
		<button class="btn btn-xs" onclick={onOpenExternally} title="Open with default app">🔗</button>
		<button class="btn btn-xs" onclick={onReveal}         title="Show in file manager">📁</button>
		<button class="btn btn-xs" onclick={onReload}         title="Reload">🔄</button>
		<button class="btn btn-xs btn-circle btn-ghost" onclick={onClose} title="Close preview" aria-label="Close preview">✕</button>
	</div>
</div>
