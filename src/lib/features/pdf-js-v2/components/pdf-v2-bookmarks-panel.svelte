<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-bookmarks-panel.svelte
USED BY: pdf-v2-workspace.svelte (toggle via bookmark icon in toolbar)
PURPOSE: Shows all bookmarked annotations across all pages.
         Click → navigate to page + select annotation.
CRITICAL:
  1) Uses controller.bookmarkedAnnotations derived state.
  2) Navigation is handled by emitting a gotoPage event — host must respond.
  3) Never write any state from this panel other than selection.
-->
<script lang="ts">
	import type { PdfAnnotationController } from '../services/pdf-annotation-controller.svelte';

	interface Props {
		controller: PdfAnnotationController;
		/** Called when user clicks a bookmark row — host should scroll/jump to that page. */
		onGotoPage?: (pageNumber: number) => void;
	}

	let { controller, onGotoPage }: Props = $props();

	function handleRowClick(annId: string, pageNumber: number) {
		controller.selectAnnotation(annId, 'replace');
		onGotoPage?.(pageNumber);
	}
</script>

<!-- 🔍 SEARCH: "pdf bookmarks panel root" | "bookmarked annotations list" -->
<div class="flex flex-col h-full bg-base-100 border-r border-base-300 w-52 shrink-0 overflow-hidden">
	<div class="px-2 py-1.5 text-[11px] font-semibold text-base-content/70 uppercase tracking-wide border-b border-base-300 select-none flex items-center gap-1">
		<span class="text-warning">★</span>
		<span>Bookmarks</span>
		<span class="ml-auto text-[10px] opacity-60">{controller.bookmarkedAnnotations.length}</span>
	</div>

	<div class="flex-1 overflow-y-auto overflow-x-hidden">
		{#if controller.bookmarkedAnnotations.length === 0}
			<div class="px-3 py-4 text-[11px] text-base-content/40 text-center select-none">No bookmarks</div>
		{:else}
			{#each controller.bookmarkedAnnotations as ann (ann.id)}
				{@const isSelected = controller.selectedIds.includes(ann.id)}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="group flex items-center gap-1.5 px-2 py-1.5 cursor-pointer border-b border-base-300/40 transition-colors
						{isSelected ? 'bg-primary/10 text-primary' : 'hover:bg-base-200'}"
					onclick={() => handleRowClick(ann.id, ann.pageNumber)}
					role="option"
					aria-selected={isSelected}
					tabindex="-1"
				>
					<span class="text-[10px] text-warning shrink-0">★</span>
					<div class="flex-1 min-w-0 flex flex-col gap-0">
						<span class="text-[11px] truncate">{ann.label || ann.type}</span>
						<span class="text-[10px] opacity-50">Page {ann.pageNumber}</span>
					</div>
					<!-- Remove bookmark -->
					<button
						type="button"
						class="btn btn-ghost p-0 w-5 h-5 min-h-0 text-[10px] opacity-0 group-hover:opacity-100 text-error"
						title="Remove bookmark"
						onclick={(e) => { e.stopPropagation(); controller.toggleBookmark(ann.id); }}
					>×</button>
				</div>
			{/each}
		{/if}
	</div>
</div>
