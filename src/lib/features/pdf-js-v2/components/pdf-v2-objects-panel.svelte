<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-objects-panel.svelte
USED BY: pdf-v2-workspace.svelte (toggle via layers icon in toolbar)
PURPOSE: Layers / objects panel listing all annotations on the current page.
         Mirrors drawing-objects-panel pattern: list sorted by zIndex desc (top = front).
         Row actions: select, visibility toggle, lock, bookmark, delete.
         Row drag reorders zIndex.
CRITICAL:
  1) Never mutate annotations[] directly — always use controller methods.
  2) Click row → controller.selectAnnotation(id).
  3) zIndex sort is display-only; annotations[] array order stays insertion order.
  4) Shift+click = additive multi-select.
-->
<script lang="ts">
	import type { PdfAnnotationController, PdfAnnotationRect } from '../services/pdf-annotation-controller.svelte';

	interface Props {
		controller: PdfAnnotationController;
		pageNumber: number;
	}

	let { controller, pageNumber }: Props = $props();

	// 🔍 SEARCH: "pdf objects panel page annotations" | "sorted zIndex desc"
	// Sorted descending so top of list = visually on top (highest zIndex first).
	const pageAnns = $derived(
		controller.annotations
			.filter(a => a.pageNumber === pageNumber)
			.sort((a, b) => b.zIndex - a.zIndex)
	);

	function shapeIcon(type: PdfAnnotationRect['type']): string {
		switch (type) {
			case 'ellipse':      return 'M12 5 a7 5 0 1 0 0.001 0z';
			case 'polygon':      return 'M12 3 L20 8 L20 16 L12 21 L4 16 L4 8Z';
			case 'rounded-rect': return 'M5 5 h14 a2 2 0 0 1 2 2 v10 a2 2 0 0 1-2 2 H5 a2 2 0 0 1-2-2 V7 a2 2 0 0 1 2-2z';
			case 'text':         return 'M12 4 L6 20 M12 4 L18 20 M8 14 H16';
			default:             return 'M3 5 h18 v14 H3z';
		}
	}

	// Drag-to-reorder state
	let dragFromId: string | null = null;

	function onDragStart(id: string) { dragFromId = id; }
	function onDragOver(e: DragEvent, id: string) {
		e.preventDefault();
		if (!dragFromId || dragFromId === id) return;
	}
	function onDrop(e: DragEvent, targetId: string) {
		e.preventDefault();
		if (!dragFromId || dragFromId === targetId) return;
		// Swap zIndex values
		const srcAnn = controller.annotations.find(a => a.id === dragFromId);
		const tgtAnn = controller.annotations.find(a => a.id === targetId);
		if (!srcAnn || !tgtAnn) return;
		const srcZ = srcAnn.zIndex;
		const tgtZ = tgtAnn.zIndex;
		controller.patchSelected({ zIndex: tgtZ });
		// patch target too (need direct method — use internal approach)
		const prevSel = controller.selectedIds;
		controller.selectAnnotation(targetId, 'replace');
		controller.patchSelected({ zIndex: srcZ });
		controller.selectMultiple(prevSel);
		dragFromId = null;
	}
	function onDragEnd() { dragFromId = null; }
</script>

<!-- 🔍 SEARCH: "pdf objects panel root" | "layers panel list" -->
<div class="flex flex-col h-full bg-base-100 border-r border-base-300 w-48 shrink-0 overflow-hidden">
	<div class="px-2 py-1.5 text-[11px] font-semibold text-base-content/70 uppercase tracking-wide border-b border-base-300 select-none">
		Layers (page {pageNumber})
	</div>

	<div class="flex-1 overflow-y-auto overflow-x-hidden">
		{#if pageAnns.length === 0}
			<div class="px-3 py-4 text-[11px] text-base-content/40 text-center select-none">No annotations</div>
		{:else}
			{#each pageAnns as ann (ann.id)}
				{@const isSelected = controller.selectedIds.includes(ann.id)}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="group flex items-center gap-1.5 px-1.5 py-1 cursor-pointer border-b border-base-300/40 transition-colors
						{isSelected ? 'bg-primary/10 text-primary' : 'hover:bg-base-200'}"
					draggable="true"
					ondragstart={() => onDragStart(ann.id)}
					ondragover={(e) => onDragOver(e, ann.id)}
					ondrop={(e) => onDrop(e, ann.id)}
					ondragend={onDragEnd}
					onclick={(e) => {
						controller.selectAnnotation(ann.id, e.shiftKey ? 'add' : 'replace');
					}}
					role="option"
					aria-selected={isSelected}
					tabindex="-1"
				>
					<!-- Shape icon mini preview -->
					<svg class="w-4 h-4 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
						<path d={shapeIcon(ann.type)} />
					</svg>

					<!-- Label (double-click to edit) -->
					<span
						class="flex-1 min-w-0 text-[11px] truncate"
						ondblclick={(e) => {
							e.stopPropagation();
							const input = (e.target as HTMLElement).closest('[data-label-cell]')?.querySelector('input') as HTMLInputElement | null;
							if (input) { input.style.display = 'block'; input.focus(); }
						}}
						data-label-cell
					>
						{ann.label || ann.type}
					</span>

					<!-- Action icons (show on hover/selected) -->
					<div class="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 {isSelected ? 'opacity-100' : ''}">
						<!-- Visibility -->
						<button
							type="button"
							class="btn btn-ghost p-0 w-4 h-4 min-h-0 text-[9px] {ann.visible ? '' : 'opacity-40'}"
							title={ann.visible ? 'Hide' : 'Show'}
							onclick={(e) => { e.stopPropagation(); controller.patchSelected({ visible: !ann.visible }); if (!controller.selectedIds.includes(ann.id)) { const prev = controller.selectedIds; controller.selectAnnotation(ann.id, 'replace'); controller.patchSelected({ visible: !ann.visible }); controller.selectMultiple(prev); } }}
						>👁</button>
						<!-- Lock -->
						<button
							type="button"
							class="btn btn-ghost p-0 w-4 h-4 min-h-0 text-[9px]"
							title={ann.locked ? 'Unlock' : 'Lock'}
							onclick={(e) => { e.stopPropagation(); controller.toggleLock(ann.id); }}
						>{ann.locked ? '🔒' : '🔓'}</button>
						<!-- Bookmark -->
						<button
							type="button"
							class="btn btn-ghost p-0 w-4 h-4 min-h-0 text-[9px] {ann.bookmarked ? 'text-warning' : ''}"
							title="Bookmark"
							onclick={(e) => { e.stopPropagation(); controller.toggleBookmark(ann.id); }}
						>★</button>
						<!-- Delete -->
						<button
							type="button"
							class="btn btn-ghost p-0 w-4 h-4 min-h-0 text-[9px] text-error"
							title="Delete"
							onclick={(e) => { e.stopPropagation(); controller.deleteAnnotation(ann.id); }}
						>×</button>
					</div>
				</div>
			{/each}
		{/if}
	</div>
</div>
