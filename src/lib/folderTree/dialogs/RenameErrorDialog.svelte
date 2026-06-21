<!--
  RenameErrorDialog.svelte (Global)
  
  PURPOSE: Displays validation errors when renaming files/folders with standardized messaging
  USED BY: Tab1Layout.svelte (globally mounted)
  TRIGGER: P2/P3 call openRenameErrorDialog() from store
  
  Error Types:
  - 'duplicate': Name already exists in the target location
  - 'osRestricted': Name contains characters not allowed by the operating system
-->
<script lang="ts">
	import {
		renameErrorDialogStore,
		closeRenameErrorDialog
	} from './rename-error-dialog.store';

	// Draggable state
	let isDragging = $state(false);
	let dragOffsetX = 0;
	let dragOffsetY = 0;
	let positionX = $state(0);
	let positionY = $state(0);

	function handleDragStart(e: MouseEvent) {
		isDragging = true;
		if (positionX === 0 && positionY === 0) {
			const rect = (e.currentTarget as HTMLElement).closest('.modal-box')?.getBoundingClientRect();
			if (rect) {
				positionX = rect.left;
				positionY = rect.top;
			}
		}
		dragOffsetX = e.clientX - positionX;
		dragOffsetY = e.clientY - positionY;
		document.body.style.cursor = 'grabbing';
	}

	function handleDragMove(e: MouseEvent) {
		if (!isDragging) return;
		positionX = e.clientX - dragOffsetX;
		positionY = e.clientY - dragOffsetY;
	}

	function handleDragEnd() {
		isDragging = false;
		document.body.style.cursor = '';
	}

	function handleClose() {
		// Reset position for next open
		positionX = 0;
		positionY = 0;
		closeRenameErrorDialog();
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) {
			handleClose();
		}
	}

	let dialogConfig = $derived(
		$renameErrorDialogStore.errorType === 'duplicate'
			? {
					title: 'Name already exists',
					message: `A folder with the name "${$renameErrorDialogStore.itemName}" already exists in this location. Please choose a different name.`
				}
			: {
					title: 'Name not allowed',
					message: `The name "${$renameErrorDialogStore.itemName}" contains characters that are not allowed by the operating system. Please use a different name.`
				}
	);
</script>

<svelte:window onmousemove={handleDragMove} onmouseup={handleDragEnd} />

{#if $renameErrorDialogStore.visible}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fixed inset-0 z-[78] flex items-center justify-center bg-black/50 backdrop-blur-sm"
		onclick={handleBackdropClick}
		onkeydown={(e) => e.key === 'Escape' && handleClose()}
	>
		<div
			class="modal-box bg-base-100 shadow-2xl max-w-md w-full"
			class:centered={positionX === 0 && positionY === 0}
			style={positionX === 0 && positionY === 0 ? '' : `position: fixed; left: ${positionX}px; top: ${positionY}px;`}
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => {}}
			role="dialog"
			aria-modal="true"
			aria-labelledby="rename-error-title"
			tabindex="-1"
		>
			<!-- Header (draggable) -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<h3 
				id="rename-error-title" 
				class="font-bold text-lg mb-4 cursor-grab select-none"
				class:cursor-grabbing={isDragging}
				onmousedown={handleDragStart}
			>
				{dialogConfig.title}
			</h3>

			<!-- Message (text selectable) -->
			<div class="py-4">
				<p class="text-base-content/90 select-text">
					{dialogConfig.message}
				</p>
			</div>

			<!-- Actions -->
			<div class="modal-action mt-6">
				<button class="btn btn-primary" onclick={handleClose}> Close </button>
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
