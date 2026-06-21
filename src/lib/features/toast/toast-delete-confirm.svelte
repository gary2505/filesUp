<script lang="ts">
	import { onMount } from 'svelte';
	import type { DeleteCheckboxState, DeleteConfirmPayload } from './toast-center-store';

	// Draggable action
	function draggable(node: HTMLElement) {
		let isDragging = false;
		let startX = 0;
		let startY = 0;
		let initialX = 0;
		let initialY = 0;
		let initialWidth = 0;

		function handleMouseDown(e: MouseEvent) {
			// Only allow dragging from the alert box itself (not from buttons/inputs)
			const target = e.target as HTMLElement;
			if (target.closest('button') || target.closest('input') || target.closest('label')) {
				return;
			}

			isDragging = true;
			startX = e.clientX;
			startY = e.clientY;

			const rect = node.getBoundingClientRect();
			initialX = rect.left;
			initialY = rect.top;
			initialWidth = rect.width; // Capture current width before going fixed

			node.style.position = 'fixed';
			node.style.width = `${initialWidth}px`; // Lock width to prevent expansion
			node.style.left = `${initialX}px`;
			node.style.top = `${initialY}px`;
			node.style.margin = '0';

			e.preventDefault();
		}

		function handleMouseMove(e: MouseEvent) {
			if (!isDragging) return;

			const deltaX = e.clientX - startX;
			const deltaY = e.clientY - startY;

			node.style.left = `${initialX + deltaX}px`;
			node.style.top = `${initialY + deltaY}px`;
		}

		function handleMouseUp() {
			isDragging = false;
		}

		node.addEventListener('mousedown', handleMouseDown);
		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('mouseup', handleMouseUp);

		return {
			destroy() {
				node.removeEventListener('mousedown', handleMouseDown);
				window.removeEventListener('mousemove', handleMouseMove);
				window.removeEventListener('mouseup', handleMouseUp);
			}
		};
	}

	let { open = $bindable(false), payload, checkboxState = { dontShowAgain: false, deleteForever: false }, showDeleteForeverToggle = true, showDontShowAgain = true, oncancel, onconfirm, onupdate }: {
		open?: boolean;
		payload: DeleteConfirmPayload;
		checkboxState?: DeleteCheckboxState;
		showDeleteForeverToggle?: boolean;
		showDontShowAgain?: boolean;
		oncancel?: (detail: { state: DeleteCheckboxState }) => void;
		onconfirm?: (detail: { state: DeleteCheckboxState }) => void;
		onupdate?: (detail: { state: DeleteCheckboxState }) => void;
	} = $props();

	let cancelBtn = $state<HTMLButtonElement | null>(null);
	let rootEl = $state<HTMLDivElement | null>(null);

	let maxName = $derived(payload.maxNameChars ?? 42);

	function ellipsize(value: string | null, max = maxName): string {
		if (!value) return '';
		return value.length > max ? value.slice(0, max - 1) + '…' : value;
	}

	$effect(() => {
		if (!showDeleteForeverToggle && checkboxState.deleteForever) {
			checkboxState = { ...checkboxState, deleteForever: false };
			onupdate?.({ state: checkboxState });
		}
	});

	function buildMessage(state: DeleteCheckboxState, currentPayload: DeleteConfirmPayload): string {
		const {
			fileCount,
			folderCount,
			firstFileName,
			firstFolderName,
			childFiles,
			childFolders,
			totalItems
		} = currentPayload;
		const totalSelected = Math.max(totalItems, fileCount + folderCount);

		const emit = (label: string, text: string) => {
			// console.log('[ToastDeleteConfirm] buildMessage', {
			//   label,
			//   text,
			//   deleteForever: state.deleteForever,
			//   fileCount,
			//   folderCount,
			//   totalItems,
			//   totalSelected,
			//   firstFileName,
			//   firstFolderName,
			// });
			return text;
		};

		if (state.deleteForever) {
			// Single file
			if (fileCount === 1 && folderCount === 0) {
				const name = ellipsize(firstFileName) || 'this item';
				return emit(
					'deleteForever_singleFile',
					`File "${name}"\nwill be deleted and cannot be restored.`
				);
			}
			// Single folder
			if (folderCount === 1 && fileCount === 0) {
				const folderName = ellipsize(firstFolderName) || 'this folder';
				return emit(
					'deleteForever_singleFolder',
					`Folder "${folderName}"\nwill be deleted and cannot be restored.`
				);
			}
			// Multiple files only
			if (folderCount === 0 && fileCount > 1) {
				return emit(
					'deleteForever_multiFiles',
					`${fileCount} files\nwill be deleted and cannot be restored.`
				);
			}
			// Multiple folders only
			if (folderCount > 0 && fileCount === 0) {
				return emit(
					'deleteForever_multiFolders',
					`${folderCount} folders\nwill be deleted and cannot be restored.`
				);
			}
			// Mixed (folders + files)
			if (folderCount >= 1 && fileCount >= 1) {
				return emit(
					'deleteForever_mixed',
					`${folderCount} folders / ${fileCount} files\nwill be deleted and cannot be restored.`
				);
			}
			return emit(
				'deleteForever_fallback',
				`${totalSelected} items\nwill be deleted and cannot be restored.`
			);
		}

		if (fileCount === 1 && folderCount === 0) {
			const name = ellipsize(firstFileName) || 'this item';
			return emit('trash_singleFile', `Move ${name} to Trash?`);
		}
		if (fileCount > 1 && folderCount === 0) {
			return emit('trash_multiFiles', `Move ${fileCount} files to Trash?`);
		}
		if (folderCount === 1 && fileCount === 0) {
			const folderName = ellipsize(firstFolderName) || 'this folder';
			if (childFolders != null && childFiles != null) {
				return emit(
					'trash_singleFolderWithChildren',
					`Move ${folderName} (${childFolders} folders, ${childFiles} files) to Trash?`
				);
			}
			return emit('trash_singleFolder', `Move ${folderName} to Trash?`);
		}
		if (folderCount > 1 && fileCount === 0) {
			return emit('trash_multiFolders', `Move ${folderCount} folders to Trash?`);
		}
		if (folderCount >= 1 && fileCount >= 1) {
			const text =
				totalSelected === 1 ? 'Move this item to Trash?' : `Move ${totalSelected} items to Trash?`;
			return emit('trash_mixed', text);
		}
		const fallback =
			totalSelected <= 1 ? 'Move this item to Trash?' : `Move ${totalSelected} items to Trash?`;
		return emit('trash_fallback', fallback);
	}
	let message = $derived(buildMessage(checkboxState, payload));

	function updateState(partial: Partial<DeleteCheckboxState>) {
		checkboxState = { ...checkboxState, ...partial };
		// console.log('[ToastDeleteConfirm] state updated', checkboxState);
		onupdate?.({ state: checkboxState });
	}

	function onCancel() {
		// console.log('[ToastDeleteConfirm] cancel clicked', checkboxState);
		oncancel?.({ state: checkboxState });
	}

	function onConfirm() {
		// console.log('[ToastDeleteConfirm] confirm clicked', checkboxState);
		onconfirm?.({ state: checkboxState });
	}

	function handleKey(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onCancel();
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			onConfirm();
			return;
		}
		if (event.key === 'Tab' && rootEl) {
			const focusables = Array.from(
				rootEl.querySelectorAll<HTMLElement>(
					'button, input[type="checkbox"], [tabindex]:not([tabindex="-1"])'
				)
			).filter((el) => !el.hasAttribute('disabled'));
			if (focusables.length === 0) return;
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const active = document.activeElement as HTMLElement;
			if (event.shiftKey && active === first) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && active === last) {
				event.preventDefault();
				first.focus();
			}
		}
	}

	onMount(() => {
		// console.log('[ToastDeleteConfirm] mounted', {
		//   payload,
		//   checkboxState,
		//   showDeleteForeverToggle
		// });
		const keyHandler = (event: KeyboardEvent) => handleKey(event);
		document.addEventListener('keydown', keyHandler, true);
		queueMicrotask(() => cancelBtn?.focus());
		return () => document.removeEventListener('keydown', keyHandler, true);
	});
</script>

{#if open}
	<div
		bind:this={rootEl}
		class="fixed inset-0 z-[91] grid place-items-center p-4 pointer-events-none"
		aria-live="polite"
	>
		<div
			id={checkboxState.deleteForever ? 'Popup-Confirm-Delete-Permanently' : 'Popup-Confirm-Delete'}
			role="dialog"
			aria-modal="true"
			class="pointer-events-auto w-full max-w-sm"
		>
			<div
				class="alert shadow-xl bg-base-100 border border-base-content/10 rounded-3xl p-5 sm:p-6 flex flex-col gap-5 min-h-[14rem]"
				style="cursor: move;"
				use:draggable
			>
				<div class="flex-1 flex flex-col gap-4">
					<div class="flex items-start gap-3">
						<div class="text-5xl md:text-6xl leading-none select-none" aria-hidden="true">🗑️</div>
						<div class="flex-1">
							<!-- Title -->
							{#if checkboxState.deleteForever}
								<h3 class="font-semibold text-lg text-error mb-2">Delete permanently?</h3>
							{/if}

							<!-- Message -->
							<div
								class={`font-medium text-base-content ${checkboxState.deleteForever ? 'text-base' : 'text-lg md:text-xl'} text-left whitespace-pre-line`}
							>
								{message}
							</div>

							<div class="mt-4 flex flex-col gap-3 text-sm text-left w-full">
								{#if showDontShowAgain}
									<label class="label cursor-pointer gap-2 p-0 items-start text-left w-full">
										<input
											type="checkbox"
											class="checkbox checkbox-sm"
											bind:checked={checkboxState.dontShowAgain}
											onchange={() => updateState({ dontShowAgain: checkboxState.dontShowAgain })}
											aria-label="Don't show this again"
										/>
										<span class="label-text text-left leading-snug flex-1 break-words"
											>Don't show this again</span
										>
									</label>
								{/if}

								{#if showDeleteForeverToggle}
									<label class="label cursor-pointer gap-2 p-0 items-start text-left w-full">
										<input
											type="checkbox"
											class="checkbox checkbox-sm checkbox-error"
											bind:checked={checkboxState.deleteForever}
											onchange={() => updateState({ deleteForever: checkboxState.deleteForever })}
											aria-label="Delete forever"
										/>
										<span class="label-text text-left leading-snug flex-1 break-words"
											>Delete forever?</span
										>
									</label>
								{/if}
							</div>
						</div>
					</div>
				</div>

				<div class="mt-auto flex items-center justify-end gap-3 pt-2">
					<button class="btn btn-sm" onclick={onCancel} bind:this={cancelBtn}> Cancel </button>

					<button
						class={`btn btn-sm ${checkboxState.deleteForever ? 'btn-error' : 'btn-primary'}`}
						onclick={onConfirm}
					>
						{checkboxState.deleteForever ? 'Delete Forever' : 'Delete'}
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}
