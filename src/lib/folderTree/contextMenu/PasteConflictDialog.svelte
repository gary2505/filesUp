<!--
  PasteConflictDialog.svelte - Tier 1 paste conflict resolution
  Shows when pasting item with name conflict (simple, fast)
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';

	let { visible = $bindable(false), itemName = '', suggestedName = '', isDirectory = false, oncancel, oncontinue }: {
		visible: boolean; itemName: string; suggestedName: string; isDirectory: boolean;
		oncancel?: () => void;
		oncontinue?: (detail: { newName: string }) => void;
	} = $props();

	let newName = $state(untrack(() => suggestedName));
	let inputElement = $state<HTMLInputElement>(undefined as any);

	$effect(() => {
		if (visible && suggestedName) {
			newName = suggestedName;
		}
	});

	onMount(() => {
		if (visible && inputElement) {
			inputElement.focus();
			inputElement.select();
		}
	});

	function handleContinue() {
		const trimmed = newName.trim();
		if (!trimmed) return;

		visible = false;
		oncontinue?.({ newName: trimmed });
	}

	function handleCancel() {
		visible = false;
		oncancel?.();
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) {
			handleCancel();
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			handleContinue();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			handleCancel();
		}
	}
</script>

{#if visible}
	<div
		class="fixed inset-0 z-[84] flex items-center justify-center bg-black/50 backdrop-blur-sm"
		onclick={handleBackdropClick}
		onkeydown={handleKeydown}
		role="presentation"
	>
		<div
			class="modal-box bg-base-100 shadow-2xl max-w-md w-full"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
			role="dialog"
			aria-modal="true"
			aria-labelledby="paste-conflict-title"
			tabindex="-1"
		>
			<!-- Title with conflict message -->
			<h3 id="paste-conflict-title" class="font-bold text-base mb-4">
				{isDirectory ? 'Folder' : 'File'} "<span class="text-primary">{itemName}</span>" already
				exists
			</h3>

			<!-- New name input -->
			<div class="form-control">
				<label class="label" for="new-name-input">
					<span class="label-text font-medium">New name:</span>
				</label>
				<input
					id="new-name-input"
					type="text"
					class="input input-bordered w-full"
					bind:value={newName}
					bind:this={inputElement}
					onkeydown={handleKeydown}
					placeholder="Enter new name"
				/>
			</div>

			<!-- Actions -->
			<div class="modal-action mt-6 flex justify-end gap-2">
				<button class="btn btn-ghost" onclick={handleCancel}> Cancel </button>
				<button class="btn btn-primary" onclick={handleContinue} disabled={!newName.trim()}>
					Continue
				</button>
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
