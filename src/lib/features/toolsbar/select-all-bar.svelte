<!-- 
  SelectAllBar.svelte
  Floating action bar for bulk operations on selected items
  
  Based on NEW package, using DaisyUI styling
  No runes, Svelte 5 compatible
-->
<script lang="ts">
	let {
		total = 0,
		onCopy = () => {},
		onCut = () => {},
		onDelete = () => {},
		onDeselectAll = () => {},
		showCopy = true,
		showCut = true,
		showDelete = true,
		isDeleting = false,
		deleteProgress = 0
	}: {
		/** Number of selected items */
		total?: number;
		/** Callback for copy operation */
		onCopy?: () => void;
		/** Callback for cut operation */
		onCut?: () => void;
		/** Callback for delete operation */
		onDelete?: () => void;
		/** Callback for deselect all */
		onDeselectAll?: () => void;
		/** Optional: Show/hide specific actions */
		showCopy?: boolean;
		showCut?: boolean;
		showDelete?: boolean;
		/** Day 8: Delete progress tracking */
		isDeleting?: boolean;
		deleteProgress?: number;
	} = $props();

	function handleCopy() {
		console.log(`[SelectAllBar] Copy ${total} items`);
		onCopy();
	}

	function handleCut() {
		console.log(`[SelectAllBar] Cut ${total} items`);
		onCut();
	}

	function handleDelete() {
		console.log(`[SelectAllBar] Delete ${total} items`);
		onDelete();
	}

	function handleDeselect() {
		console.log('[SelectAllBar] Deselect all');
		onDeselectAll();
	}

	// Keyboard shortcuts
	function handleKeydown(e: KeyboardEvent) {
		if (total === 0) return;

		// Ctrl+C: Copy
		if (e.ctrlKey && e.key === 'c' && !e.shiftKey && showCopy) {
			e.preventDefault();
			handleCopy();
		}
		// Ctrl+X: Cut
		else if (e.ctrlKey && e.key === 'x' && !e.shiftKey && showCut) {
			e.preventDefault();
			handleCut();
		}
		// Delete key: Delete
		else if (e.key === 'Delete' && showDelete) {
			e.preventDefault();
			handleDelete();
		}
		// Escape: Deselect all
		else if (e.key === 'Escape') {
			e.preventDefault();
			handleDeselect();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if total > 0}
	<!-- Floating action bar -->
	<div
		class="fixed bottom-4 left-1/2 -translate-x-1/2 rounded-2xl shadow-xl bg-base-200 border border-base-300 px-4 py-2 flex gap-2 items-center z-50 animate-fade-in"
		role="toolbar"
		aria-label="Bulk actions"
	>
		<!-- Selection count -->
		<span class="opacity-70 font-semibold text-sm">
			{total}
			{total === 1 ? 'item' : 'items'} selected
		</span>

		<!-- Divider -->
		<div class="divider divider-horizontal mx-0"></div>

		<!-- Action buttons -->
		{#if showCopy}
			<button class="btn btn-sm btn-ghost gap-1" onclick={handleCopy} title="Copy (Ctrl+C)">
				📋 Copy
			</button>
		{/if}

		{#if showCut}
			<button class="btn btn-sm btn-ghost gap-1" onclick={handleCut} title="Cut (Ctrl+X)">
				✂️ Cut
			</button>
		{/if}

		{#if showDelete}
			<button
				class="btn btn-sm btn-error gap-1"
				onclick={handleDelete}
				title="Delete (Delete key)"
				disabled={isDeleting}
			>
				{#if isDeleting}
					<span class="loading loading-spinner loading-xs"></span>
					Deleting... {deleteProgress}%
				{:else}
					🗑️ Delete
				{/if}
			</button>
		{/if}

		<!-- Deselect button -->
		<div class="divider divider-horizontal mx-0"></div>
		<button class="btn btn-sm btn-ghost" onclick={handleDeselect} title="Deselect all (Esc)">
			✖️ Clear
		</button>
	</div>
{/if}

<style>
	@keyframes fade-in {
		from {
			opacity: 0;
			transform: translate(-50%, 10px);
		}
		to {
			opacity: 1;
			transform: translate(-50%, 0);
		}
	}

	.animate-fade-in {
		animation: fade-in 0.2s ease-out;
	}
</style>
