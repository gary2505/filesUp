<!--
  SameFolderCopyDialog.svelte
  
  Simple dialog for copying an item in the same folder (requires rename).
  Shown when user copies to same location where file/folder already exists.
-->

<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import {
		sameFolderCopyDialogStore,
		closeSameFolderCopyDialog,
		type SameFolderCopyPayload
	} from '$lib/P2/parts/sameFolderCopyService';

	let dialogState: SameFolderCopyPayload | null = $state(null);
	let newName = $state('');
	let inputElement: HTMLInputElement | null = $state(null);

	const unsubscribe = sameFolderCopyDialogStore.subscribe(async (value) => {
		dialogState = value;
		if (value) {
			newName = value.suggestedName;

			// Focus and select filename (without extension) after DOM update
			await tick();
			focusAndSelectFilename();
		}
	});

	onDestroy(() => {
		unsubscribe();
	});

	function focusAndSelectFilename() {
		if (!inputElement) return;

		inputElement.focus();

		// Select filename without extension
		const lastDot = newName.lastIndexOf('.');
		if (lastDot > 0) {
			inputElement.setSelectionRange(0, lastDot);
		} else {
			inputElement.select();
		}
	}

	function submit() {
		if (!dialogState) return;
		if (!newName.trim()) return; // Require non-empty name

		dialogState.resolve(newName.trim());
		closeSameFolderCopyDialog();
	}

	function cancel() {
		if (!dialogState) return;
		dialogState.reject(new Error('User cancelled same-folder copy'));
		closeSameFolderCopyDialog();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			submit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancel();
		}
	}
</script>

{#if dialogState}
	<div
		class="fixed inset-0 z-[83] flex items-center justify-center bg-black/50"
		onclick={cancel}
		onkeydown={handleKeydown}
		role="dialog"
		aria-modal="true"
		aria-labelledby="same-folder-copy-title"
		tabindex="-1"
		id="Popup-Name-Conflict-Same-Location"
	>
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="card bg-base-100 shadow-2xl w-[480px] max-w-[90vw]" role="presentation" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
			<!-- Title -->
			<div class="card-body gap-4">
				<h2 id="same-folder-copy-title" class="card-title text-lg">
					Copying item in the same location
				</h2>

				<!-- Message -->
				<p class="text-sm opacity-80">
					An item with this name already exists here.<br />
					Enter a new name to keep both copies.
				</p>

				<!-- Input -->
				<div class="form-control">
					<label class="label" for="new-name-input">
						<span class="label-text">New name</span>
					</label>
					<input
						id="new-name-input"
						type="text"
						bind:value={newName}
						bind:this={inputElement}
						placeholder="New name"
						class="input input-bordered w-full"
						onkeydown={handleKeydown}
					/>
				</div>

				<!-- Buttons -->
				<div class="card-actions justify-end mt-2">
					<button type="button" class="btn btn-ghost" onclick={cancel}> Cancel </button>
					<button
						type="button"
						class="btn btn-primary"
						onclick={submit}
						disabled={!newName.trim()}
					>
						Rename & Paste
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}
