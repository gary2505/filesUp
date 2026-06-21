<!--
  RenameConflictDialog.svelte (Global)
  
  PURPOSE: Displays conflict dialog when renaming to an existing name
  USED BY: Tab1Layout.svelte (globally mounted)
  TRIGGER: P2/P3 call openRenameConflictDialog() from store
-->
<script lang="ts">
	import {
		renameConflictDialogStore,
		handleRenameConflictDialogCancel,
		handleRenameConflictDialogReplace
	} from './rename-conflict-dialog.store';

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) {
			handleRenameConflictDialogCancel();
		}
	}
</script>

{#if $renameConflictDialogStore.visible}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fixed inset-0 z-[78] flex items-center justify-center bg-black/50 backdrop-blur-sm"
		onclick={handleBackdropClick}
	>
		<div
			class="modal-box bg-base-100 shadow-2xl max-w-md w-full"
			onclick={(e) => e.stopPropagation()}
			role="dialog"
			aria-modal="true"
			aria-labelledby="conflict-title"
			tabindex="-1"
		>
			<!-- Header -->
			<h3 id="conflict-title" class="font-bold text-lg mb-4">
				{$renameConflictDialogStore.isDirectory ? 'Folder' : 'File'} Already Exists
			</h3>

			<!-- Message -->
			<div class="py-4">
				<p class="text-base-content/90">
					An item named <span class="font-semibold">"{$renameConflictDialogStore.itemName}"</span> already exists in this location.
				</p>
				<p class="text-base-content/70 mt-2 text-sm">Do you want to replace it?</p>
				<p class="text-base-content/60 mt-3 text-xs">
					Note: Clicking Replace will auto-rename to avoid overwriting.
				</p>
			</div>

			<!-- Actions -->
			<div class="modal-action mt-6">
				<button class="btn btn-ghost" onclick={handleRenameConflictDialogCancel}> Cancel </button>
				<button class="btn btn-primary" onclick={handleRenameConflictDialogReplace}> Replace </button>
			</div>
		</div>
	</div>
{/if}

<style>
	.modal-box {
		max-height: 90vh;
		overflow-y: auto;
	}
</style>
