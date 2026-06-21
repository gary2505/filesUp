<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/style-popup-shell.svelte
PURPOSE: Shared popup shell for all PDF tool style popups.
         Handles: drag/position, header, PdfPresetRow, edit-mode state, Cancel/Save footer.
CRITICAL:
  1) Owns drag, position, header, edit mode state, preset row, Cancel/Save.
  2) Does NOT own palette state — each caller handles ColorMiniPalette via `palettes` snippet.
  3) children snippet receives (editMode, draftPreset) for dual-write in controls.
  4) palettes snippet rendered AFTER popup div to escape backdrop-blur stacking context.
  5) Escape: if editMode → cancelEdit. else → onclose. extraEscGuard consumed first.
  6) hasSelection=false → auto-enter Preset Mode on first control change (via enterPresetModeIfNeeded).
  7) Save/Cancel buttons disabled until hasChanges=true (snapshot diff vs _originalPreset).
====================================================================
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import PdfPresetRow from './pdf-preset-row.svelte';
	import { pdfPresetStore } from '../presets/pdf-preset-store.svelte';
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';
	import type { PdfPreset, PdfCarouselItem, PdfPresetAppearance } from '../presets/pdf-preset-types';

	type EditContext = { editMode: boolean; draftPreset: PdfPreset | null };

	interface Props {
		title: string;
		editTitle: string;
		activeTool: string;
		controller: PdfAnnotationController;
		anchorRect?: DOMRect | null;
		defaultWidth?: number;
		/** return true if Escape was consumed internally (e.g. shape inline menus) */
		extraEscGuard?: () => boolean;
		/** returns current controller style values so the active tile thumbnail updates live in view mode */
		getControllerAppearance?: () => Partial<PdfPresetAppearance>;
		/** true when a canvas object is selected — disables Preset Mode auto-enter and hides Cancel/Save */
		hasSelection?: boolean;
		onclose: () => void;
		children: Snippet<[boolean, PdfPreset | null, () => EditContext]>;
		palettes?: Snippet<[boolean, PdfPreset | null, () => EditContext]>;
	}

	let {
		title,
		editTitle,
		activeTool,
		controller,
		anchorRect = null,
		defaultWidth = 212,
		extraEscGuard,
		getControllerAppearance,
		hasSelection = false,
		onclose,
		children,
		palettes,
	}: Props = $props();

	// 🔍 SEARCH: "pdf style shell preset store load" - ensure store hydrated before carousel renders
	$effect.root(() => {
		if (pdfPresetStore.isLoading && pdfPresetStore.presets.length === 0) {
			void pdfPresetStore.load();
		}
	});

	// ── Position / drag ──────────────────────────────────────────────────────
	let popupEl = $state<HTMLDivElement | null>(null);
	let popX = $state(160);
	let popY = $state(92);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let didPosition = $state(false);
	let anchorKey = $state('');

	function buildAnchorKey(rect: DOMRect | null): string {
		if (!rect) return 'none';
		return `${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.right)}:${Math.round(rect.bottom)}`;
	}

	function positionPopup(): void {
		if (!anchorRect) return;
		const w = popupEl?.getBoundingClientRect().width ?? defaultWidth;
		popX = Math.min(anchorRect.right + 10, window.innerWidth - w - 4);
		popY = Math.max(4, Math.min(anchorRect.top, window.innerHeight - 560));
	}

	$effect(() => {
		const nextKey = buildAnchorKey(anchorRect);
		if (nextKey === anchorKey) return;
		anchorKey = nextKey;
		didPosition = false;
	});

	$effect(() => {
		if (!popupEl || didPosition) return;
		positionPopup();
		didPosition = true;
		popupEl.focus();
	});

	function onGripDown(e: PointerEvent): void {
		if (!popupEl) return;
		dragging = true;
		const rect = popupEl.getBoundingClientRect();
		dragOffX = e.clientX - rect.left;
		dragOffY = e.clientY - rect.top;
		popupEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function onWinPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		popX = e.clientX - dragOffX;
		popY = e.clientY - dragOffY;
		e.preventDefault();
	}

	function onWinPointerUp(): void { dragging = false; }

	// ── Edit mode state ──────────────────────────────────────────────────────
	// 🕐 CHANGED: 2026-06-12 00:00 — shared edit mode state moved into shell
	// 🔍 SEARCH: "pdf style shell edit mode" - single source of edit-mode state for all tool style popups
	// CRITICAL for next agent:
	// 1) draftPreset is a live structuredClone — sections mutate it directly for live preview.
	// 2) cancelEdit restores controller to original preset via applyPreset.
	// 3) saveEdit commits draftPreset then re-applies it if it was active.
	// 4) hasSelection=false → enterPresetModeIfNeeded() auto-enters edit on first control change.
	// 5) hasChanges gates Save/Cancel — disabled until user actually mutates something.
	let editMode = $state(false);
	let draftPreset = $state<PdfPreset | null>(null);
	let _originalPreset: PdfPreset | null = null;
	let hasChanges = $state(false);

	// 🔍 SEARCH: "pdf style shell auto preset mode" - auto-enter Preset Mode on first change when no object selected
	// CRITICAL for next agent:
	// 1) call this at the TOP of every setXxx helper in section files when !hasSelection.
	// 2) use returned context for first-change dual-write; incoming snippet args are stale for the current event.
	export function enterPresetModeIfNeeded(): EditContext {
		if (hasSelection || editMode) return { editMode, draftPreset };
		const id = pdfPresetStore.getActivePresetId(activeTool);
		const base = pdfPresetStore.getToolItems(activeTool).find(i => i.id === id);
		if (!base || base.kind !== 'preset') return { editMode, draftPreset };
		enterEditMode(base);
		return { editMode, draftPreset };
	}

	function enterEditMode(item: PdfCarouselItem): void {
		if (item.kind !== 'preset') return;
		const preset = item as PdfPreset;
		_originalPreset = preset;
		let clone: PdfPreset;
		try {
			clone = structuredClone($state.snapshot(preset) as PdfPreset);
		} catch {
			clone = JSON.parse(JSON.stringify(preset)) as PdfPreset;
		}
		draftPreset = clone;
		editMode = true;
	}

	function cancelEdit(): void {
		editMode = false;
		hasChanges = false;
		if (_originalPreset) controller.applyPreset(_originalPreset);
		draftPreset = null;
		_originalPreset = null;
	}

	function saveEdit(): void {
		if (!draftPreset) { editMode = false; return; }
		pdfPresetStore.updatePreset(draftPreset.id, draftPreset);
		if (pdfPresetStore.getActivePresetId(activeTool) === draftPreset.id) {
			controller.applyPreset(draftPreset);
		}
		editMode = false;
		hasChanges = false;
		draftPreset = null;
		_originalPreset = null;
	}

	// 🔍 SEARCH: "pdf style shell has changes" - detect mutations to draftPreset vs original to enable Save/Cancel
	$effect(() => {
		if (!editMode || !draftPreset || !_originalPreset) { hasChanges = false; return; }
		try {
			hasChanges = JSON.stringify($state.snapshot(draftPreset)) !== JSON.stringify(_originalPreset);
		} catch { hasChanges = true; }
	});

	// 🔍 SEARCH: "pdf style shell live preview" - live tile thumbnail from controller state or draftPreset
	// CRITICAL for next agent: in edit mode uses draftPreset; in view mode merges getControllerAppearance() into active preset snap.
	// 🕐 CHANGED: 2026-06-13 00:00 — add live preview so tile updates on every control change
	const livePreviewItem = $derived.by((): PdfCarouselItem | null => {
		if (editMode) return draftPreset;
		if (!getControllerAppearance) return null;
		const id = pdfPresetStore.getActivePresetId(activeTool);
		const base = pdfPresetStore.getToolItems(activeTool).find(i => i.id === id);
		if (!base || base.kind !== 'preset') return null;
		const overrides = getControllerAppearance();
		const snap = $state.snapshot(base) as PdfPreset;
		return { ...snap, appearance: { ...snap.appearance, ...overrides } } as PdfPreset;
	});
</script>

<svelte:window onpointermove={onWinPointerMove} onpointerup={onWinPointerUp} />

<!-- 🔍 SEARCH: "pdf style popup shell root" - shared popup shell for all PDF tool style popups -->
<div
	bind:this={popupEl}
	class="fixed z-[700] card bg-base-100/95 shadow-xl border {editMode ? 'border-primary/50' : 'border-base-300'} backdrop-blur-sm"
	style="left:{popX}px; top:{popY}px; width:{defaultWidth}px;"
	tabindex="-1"
	role="dialog"
	aria-label={editMode ? editTitle : title}
	onkeydown={(e) => {
		if (e.key !== 'Escape') return;
		if (extraEscGuard?.()) return;
		e.stopPropagation();
		e.preventDefault();
		if (editMode) { cancelEdit(); return; }
		onclose();
	}}
>
	<!-- Header: title + drag grip + close/cancel -->
	<div
		class="px-3 py-2 border-b border-base-300/70 flex items-center justify-between cursor-grab active:cursor-grabbing select-none"
		onpointerdown={onGripDown}
	>
		<div class="text-sm font-semibold text-base-content/90" onpointerdown={(e) => e.stopPropagation()}>
			{editMode ? editTitle : title}
		</div>
		<button
			class="btn btn-ghost btn-xs p-0 min-h-6 h-6 w-6 rounded-[4px]"
			onclick={editMode ? cancelEdit : onclose}
			onpointerdown={(e) => e.stopPropagation()}
			aria-label={editMode ? 'Cancel edit' : 'Close'}
		>
			<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
			</svg>
		</button>
	</div>

	<!-- Preset row: shared for all tools -->
	<!-- 🔍 SEARCH: "pdf style shell preset row" -->
	<PdfPresetRow
		{activeTool}
		store={pdfPresetStore}
		{controller}
		oneditrequest={enterEditMode}
		editModeActive={editMode}
		previewItem={livePreviewItem}
	/>

	<!-- Tool-specific content (from caller via snippet) -->
	<div class="px-3 pt-3 pb-1">
		{@render children(editMode, draftPreset, enterPresetModeIfNeeded)}
	</div>

	<!-- Cancel/Save footer — only in edit mode -->
	<!-- 🔍 SEARCH: "pdf style shell footer" - edit mode Cancel/Save -->
	{#if editMode}
		<div class="px-3 pb-3 flex justify-end gap-2 border-t border-base-300/70 pt-2">
			<button type="button" class="btn btn-xs btn-ghost" disabled={!hasChanges} onclick={cancelEdit}>Cancel</button>
			<button type="button" class="btn btn-xs btn-primary" disabled={!hasChanges} onclick={saveEdit}>Save</button>
		</div>
	{/if}
</div>

<!-- Palettes slot — rendered OUTSIDE popup div to escape backdrop-blur stacking context -->
<!-- 🔍 SEARCH: "pdf style shell palettes render" - passes editMode+draftPreset so onchange handlers dual-write -->
{@render palettes?.(editMode, draftPreset, enterPresetModeIfNeeded)}
