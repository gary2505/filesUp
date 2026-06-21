<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/features/pdf-workspace/components/pdf-toolbar.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/features/pdf-workspace/pdf-workspace.svelte

PURPOSE:
  Compact top bar for the PDF workspace.
  Keeps visible PDF controls minimal: pages rail toggle, nav, filename, zoom, save-adjacent actions.

TRIGGER:
  - Mounted inside PdfWorkspace for PDF previews

FUNCTIONS:
  - pickPreset
  - onDocClick
  - onDocKeydown

CRITICAL:
  - Toolbar must stay compact and job-first
  - Zoom behavior reuses the existing PdfZoomController memory model
  - Visible controls should not grow into a ribbon-style toolbar
═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { p3Actions } from '$lib/P3/Preview/stores/p3.store';
	import type { PdfZoomController } from '$lib/P3/Preview/use-pdf-zoom.svelte.ts';
	import { PDF_ZOOM_DROPDOWN } from '$lib/P3/Preview/use-pdf-zoom.svelte.ts';
	import PdfColorMiniPalette from './pdf-color-mini-palette.svelte';
	import type { PdfAnnotationTool } from '../types/pdf-annotations';

	const ANNOTATION_STROKE_PRESETS = [
		{ label: 'S', width: 0.003, title: 'Thin annotation stroke' },
		{ label: 'M', width: 0.006, title: 'Medium annotation stroke' },
		{ label: 'L', width: 0.01, title: 'Thick annotation stroke' }
	] as const;

	interface Props {
		path: string;
		pdfZoom: PdfZoomController;
		showThumbnails: boolean;
		isOrganizerActive: boolean;
		annotationTool: PdfAnnotationTool;
		annotationStyleTarget: PdfAnnotationTool;
		annotationColor: string;
		annotationStrokeWidth: number;
		annotationCount: number;
		canUndoAnnotations: boolean;
		canRedoAnnotations: boolean;
		onChangeAnnotationColor: (color: string) => void;
		onChangeAnnotationStrokeWidth: (strokeWidth: number) => void;
		onToggleThumbnails: () => void;
		onToggleOrganizer: () => void;
		onToggleAnnotate: () => void;
		onToggleBoxAnnotate: () => void;
		onToggleInkAnnotate: () => void;
		onToggleStrikeoutAnnotate: () => void;
		onToggleRedactionAnnotate: () => void;
		onToggleNoteAnnotate: () => void;
		onToggleStampAnnotate: () => void;
		onToggleSignatureAnnotate: () => void;
		onToggleUnderlineAnnotate: () => void;
		onUndoAnnotations: () => void;
		onRedoAnnotations: () => void;
		onClearAnnotations: () => void;
		onSaveCopy: () => void;
		onSaveProtectedCopy: () => void;
		onExportAnnotations: () => void;
		onReveal: () => void;
		onOpenExternally: () => void;
		onOpenNewWindow: () => void;
		onReload: () => void;
		onClose: () => void;
	}

	let {
		path,
		pdfZoom,
		showThumbnails,
		isOrganizerActive,
		annotationTool,
		annotationStyleTarget,
		annotationColor,
		annotationStrokeWidth,
		annotationCount,
		canUndoAnnotations,
		canRedoAnnotations,
		onChangeAnnotationColor,
		onChangeAnnotationStrokeWidth,
		onToggleThumbnails,
		onToggleOrganizer,
		onToggleAnnotate,
		onToggleBoxAnnotate,
		onToggleInkAnnotate,
		onToggleStrikeoutAnnotate,
		onToggleRedactionAnnotate,
		onToggleNoteAnnotate,
		onToggleStampAnnotate,
		onToggleSignatureAnnotate,
		onToggleUnderlineAnnotate,
		onUndoAnnotations,
		onRedoAnnotations,
		onClearAnnotations,
		onSaveCopy,
		onSaveProtectedCopy,
		onExportAnnotations,
		onReveal,
		onOpenExternally,
		onOpenNewWindow,
		onReload,
		onClose
	}: Props = $props();

	const filename = $derived(path.split(/[\/\\]/).pop() ?? '');
	let showZoomMenu = $state(false);
	let zoomBtnEl: HTMLButtonElement | null = $state(null);
	let zoomMenuEl: HTMLDivElement | null = $state(null);
	let showAnnotationPalette = $state(false);
	let annotationColorBtnEl: HTMLButtonElement | null = $state(null);
	let annotationPaletteAnchorRect = $state<{ left: number; bottom: number } | null>(null);

	function pickPreset(preset: typeof PDF_ZOOM_DROPDOWN[number]): void {
		pdfZoom.setPreset(preset, path);
		showZoomMenu = false;
	}

	// 🔍 SEARCH: "pdf toolbar appearance controls" - compact palette/stroke controls for whichever annotation tool is currently armed.
	// CRITICAL for next agent:
	// 1) Keep the color/stroke controls tied to the active annotation tool so the toolbar stays compact.
	// 2) The mini palette anchors to the swatch button and stores custom colors through its own storage key.
	// 3) No-op anchor rewrites must be ignored or Svelte can treat palette-open sync as a self-updating effect loop.
	// 4) Do-not-break rule: this must stay lightweight and avoid turning the PDF bar into a ribbon.
	function updateAnnotationPaletteAnchor(): void {
		const rect = annotationColorBtnEl?.getBoundingClientRect();
		if (!rect) {
			if (annotationPaletteAnchorRect !== null) {
				annotationPaletteAnchorRect = null;
			}
			return;
		}

		const nextAnchorRect = { left: rect.left, bottom: rect.bottom };
		if (
			annotationPaletteAnchorRect &&
			annotationPaletteAnchorRect.left === nextAnchorRect.left &&
			annotationPaletteAnchorRect.bottom === nextAnchorRect.bottom
		) {
			return;
		}

		annotationPaletteAnchorRect = nextAnchorRect;
	}

	function toggleAnnotationPalette(): void {
		if (showAnnotationPalette) {
			showAnnotationPalette = false;
			return;
		}
		updateAnnotationPaletteAnchor();
		showAnnotationPalette = true;
	}

	function onDocClick(event: MouseEvent): void {
		if (!showZoomMenu) return;
		if (zoomMenuEl?.contains(event.target as Node)) return;
		if (zoomBtnEl?.contains(event.target as Node)) return;
		showZoomMenu = false;
	}

	function onDocKeydown(event: KeyboardEvent): void {
		if (showZoomMenu && event.key === 'Escape') {
			showZoomMenu = false;
			event.stopPropagation();
		}
	}

	$effect(() => {
		if (!showAnnotationPalette) return;
		updateAnnotationPaletteAnchor();
	});
</script>

<svelte:window onclick={onDocClick} onkeydown={onDocKeydown} />

<div class="flex items-center justify-between gap-2 border-b bg-base-200 px-3 py-2 shrink-0 min-w-0">
	<div class="flex min-w-0 items-center gap-1">
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={showThumbnails}
			onclick={onToggleThumbnails}
			title="Toggle page thumbnails"
			aria-label="Toggle page thumbnails"
		>
			☰
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={isOrganizerActive}
			onclick={onToggleOrganizer}
			title="Toggle organizer mode"
			aria-label="Toggle organizer mode"
		>
			⇄
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'highlight'}
			onclick={onToggleAnnotate}
			title="Toggle highlight mode"
			aria-label="Toggle highlight mode"
		>
			🖍
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'box'}
			onclick={onToggleBoxAnnotate}
			title="Toggle box mode"
			aria-label="Toggle box mode"
		>
			▭
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'ink'}
			onclick={onToggleInkAnnotate}
			title="Toggle ink mode"
			aria-label="Toggle ink mode"
		>
			〰
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'underline'}
			onclick={onToggleUnderlineAnnotate}
			title="Toggle underline mode"
			aria-label="Toggle underline mode"
		>
			U
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'strikeout'}
			onclick={onToggleStrikeoutAnnotate}
			title="Toggle strikeout mode"
			aria-label="Toggle strikeout mode"
		>
			S
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'redaction'}
			onclick={onToggleRedactionAnnotate}
			title="Toggle redaction mode"
			aria-label="Toggle redaction mode"
		>
			█
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'note'}
			onclick={onToggleNoteAnnotate}
			title="Toggle note mode"
			aria-label="Toggle note mode"
		>
			📝
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'stamp'}
			onclick={onToggleStampAnnotate}
			title="Toggle stamp mode"
			aria-label="Toggle stamp mode"
		>
			🏷
		</button>
		<button
			class="btn btn-xs btn-ghost"
			class:btn-active={annotationTool === 'signature'}
			onclick={onToggleSignatureAnnotate}
			title="Toggle signature mode"
			aria-label="Toggle signature mode"
		>
			✍
		</button>
		{#if annotationStyleTarget !== 'none'}
			<button
				bind:this={annotationColorBtnEl}
				class="btn btn-xs btn-ghost gap-1 px-2"
				onclick={toggleAnnotationPalette}
				title="Annotation color"
				aria-label="Annotation color"
			>
				<span
					class="h-3 w-3 rounded-full border border-base-300 shadow-sm"
					style={`background:${annotationColor};`}
				></span>
				<span class="text-[10px] uppercase opacity-70">Color</span>
			</button>
		{/if}
		{#if annotationStyleTarget !== 'none' && annotationStyleTarget !== 'note'}
			<div class="ml-0.5 flex items-center gap-0.5">
				{#each ANNOTATION_STROKE_PRESETS as preset (preset.width)}
					<button
						class="btn btn-xs h-6 min-h-6 px-1.5 font-mono"
						class:btn-primary={Math.abs(annotationStrokeWidth - preset.width) < 0.0001}
						class:btn-ghost={Math.abs(annotationStrokeWidth - preset.width) >= 0.0001}
						onclick={() => onChangeAnnotationStrokeWidth(preset.width)}
						title={preset.title}
						aria-label={preset.title}
					>
						{preset.label}
					</button>
				{/each}
			</div>
		{/if}
		<button
			class="btn btn-xs btn-ghost"
			onclick={onUndoAnnotations}
			disabled={!canUndoAnnotations}
			title="Undo annotation change"
			aria-label="Undo annotation change"
		>
			↶
		</button>
		<button
			class="btn btn-xs btn-ghost"
			onclick={onRedoAnnotations}
			disabled={!canRedoAnnotations}
			title="Redo annotation change"
			aria-label="Redo annotation change"
		>
			↷
		</button>
		<button
			class="btn btn-xs btn-ghost"
			onclick={onClearAnnotations}
			disabled={annotationCount <= 0}
			title="Clear annotations"
			aria-label="Clear annotations"
		>
			🧹
		</button>
		<button
			class="btn btn-xs"
			onclick={onSaveCopy}
			title="Save a copy of this PDF"
			aria-label="Save a copy of this PDF"
		>
			Save copy
		</button>
		<button
			class="btn btn-xs btn-ghost"
			onclick={onSaveProtectedCopy}
			title="Save a protected PDF copy"
			aria-label="Save a protected PDF copy"
		>
			🔒
		</button>
		<button
			class="btn btn-xs btn-ghost"
			onclick={onExportAnnotations}
			disabled={annotationCount <= 0}
			title="Save annotations to PDF"
			aria-label="Save annotations to PDF"
		>
			💾
		</button>

		<div class="relative min-w-0 flex-1 group">
			<span class="block w-[20ch] truncate text-sm cursor-default">{filename}</span>
			<div class="absolute left-0 top-full z-50 mt-1 hidden max-w-xs min-w-max break-all rounded border border-base-300 bg-base-100 px-2.5 py-1.5 text-xs shadow-md pointer-events-none group-hover:block">
				{path}
			</div>
		</div>
	</div>

	<div class="flex shrink-0 items-center gap-1">
		<div class="flex items-stretch rounded border border-transparent text-xs transition-colors hover:border-base-300">
			<button
				class="btn btn-xs btn-ghost rounded-sm border-r border-base-300 px-2 disabled:opacity-40"
				onclick={() => pdfZoom.stepZoom(-1, path)}
				disabled={pdfZoom.preset.pct !== undefined && pdfZoom.preset.pct <= 50}
				title="Zoom out"
			>
				−
			</button>

			<div class="relative flex items-center" bind:this={zoomMenuEl}>
				<button
					bind:this={zoomBtnEl}
					class="btn btn-xs btn-ghost min-w-[96px] justify-between gap-1 rounded-none border-r border-base-300 px-2"
					onclick={(event) => {
						event.stopPropagation();
						showZoomMenu = !showZoomMenu;
					}}
					title="Zoom presets"
					aria-label="Zoom presets"
				>
					<span class="tabular-nums">{pdfZoom.label}</span>
					<svg class="h-3 w-3 shrink-0 opacity-60" viewBox="0 0 12 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
						<polyline points="1,1 6,6 11,1" />
					</svg>
				</button>

				{#if showZoomMenu}
					<div class="absolute left-0 top-full z-[200] mt-1 min-w-[130px] rounded-md border border-base-300 bg-base-100 py-1 shadow-lg">
						{#each PDF_ZOOM_DROPDOWN as preset (preset.hash + preset.label)}
							<button
								class="w-full whitespace-nowrap px-3 py-1 text-left text-xs hover:bg-base-200 {preset.hash === pdfZoom.hash && preset.label === pdfZoom.label ? 'font-semibold text-primary' : ''}"
								onclick={() => pickPreset(preset)}
							>
								{preset.label}
							</button>
							{#if preset.label === 'Actual size'}
								<div class="mx-2 my-0.5 h-px bg-base-300"></div>
							{/if}
						{/each}
					</div>
				{/if}
			</div>

			<button
				class="btn btn-xs btn-ghost rounded-sm px-2 disabled:opacity-40"
				onclick={() => pdfZoom.stepZoom(1, path)}
				disabled={pdfZoom.preset.pct !== undefined && pdfZoom.preset.pct >= 400}
				title="Zoom in"
			>
				+
			</button>
		</div>

		<button class="btn btn-xs" onclick={onOpenNewWindow} title="Open in new MDI window">📱</button>
		<button class="btn btn-xs" onclick={onOpenExternally} title="Open with default app">🔗</button>
		<button class="btn btn-xs" onclick={onReveal} title="Show in file manager">📁</button>
		<button class="btn btn-xs" onclick={onReload} title="Reload">🔄</button>
		<button class="btn btn-xs btn-circle btn-ghost" onclick={onClose} title="Close preview" aria-label="Close preview">✕</button>
	</div>
</div>

<PdfColorMiniPalette
	title="Annotation color"
	storageKey="filesup:pdf-annotation-colors"
	currentColor={annotationColor}
	onchange={(color) => onChangeAnnotationColor(color)}
	open={showAnnotationPalette}
	anchorRect={annotationPaletteAnchorRect}
	onclose={() => {
		showAnnotationPalette = false;
	}}
	zIndex={240}
/>
