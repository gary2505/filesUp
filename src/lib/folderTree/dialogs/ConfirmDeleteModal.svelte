<!-- 
  ConfirmDeleteModal.svelte
  Confirmation dialog for delete operations
  
  Based on NEW package, using DaisyUI modal components
  No runes, Svelte 5 compatible
-->
<script lang="ts">
	let {
		open = $bindable(false),
		title = 'Confirm Delete',
		message = 'Are you sure you want to delete the selected items? This action cannot be undone.',
		itemCount = null,
		onConfirm = () => {},
		onCancel = () => {}
	}: {
		open?: boolean;
		title?: string;
		message?: string;
		itemCount?: number | null;
		onConfirm?: () => void;
		onCancel?: () => void;
	} = $props();

	function handleConfirm() {
		console.log('[ConfirmDeleteModal] Delete confirmed');
		onConfirm();
		open = false;
	}

	function handleCancel() {
		console.log('[ConfirmDeleteModal] Delete cancelled');
		onCancel();
		open = false;
	}

	// Close on Escape key
	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) {
			handleCancel();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<!-- DaisyUI Modal -->
	<div class="modal modal-open">
		<div class="modal-box">
			<!-- Header -->
			<h3 class="font-bold text-lg text-error">
				⚠️ {title}
			</h3>

			<!-- Message -->
			<p class="py-4">{message}</p>

			<!-- Item count badge (if provided) -->
			{#if itemCount !== null}
				<div class="alert alert-warning mb-4">
					<span>
						<strong>{itemCount}</strong>
						{itemCount === 1 ? 'item' : 'items'} will be permanently deleted
					</span>
				</div>
			{/if}

			<!-- Actions -->
			<div class="modal-action">
				<button class="btn btn-ghost" onclick={handleCancel}> Cancel </button>
				<button class="btn btn-error" onclick={handleConfirm}> Delete Permanently </button>
			</div>
		</div>

		<!-- Backdrop (clicking outside closes modal) - Keyboard accessible -->
		<div
			class="modal-backdrop bg-black bg-opacity-50"
			role="button"
			tabindex="-1"
			onclick={handleCancel}
			onkeydown={(e) => e.key === 'Escape' && handleCancel()}
			aria-label="Close modal"
		></div>
	</div>
{/if}
