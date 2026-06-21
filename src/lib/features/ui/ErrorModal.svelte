<!--
  ErrorModal.svelte - Draggable warning modal for recoverable errors
  
  Usage:
    import { showErrorModal } from '$lib/ui/ErrorModal.svelte';
    showErrorModal({ title: 'Not enough disk space', message: 'Free up space...' });
-->
<script module lang="ts">
	import { writable } from 'svelte/store';

	export interface ErrorModalState {
		visible: boolean;
		title: string;
		message: string;
		details?: string;
	}

	const initialState: ErrorModalState = {
		visible: false,
		title: '',
		message: '',
		details: undefined
	};

	export const errorModalStore = writable<ErrorModalState>(initialState);

	/**
	 * Show an error modal with warning styling
	 */
	export function showErrorModal(options: {
		title: string;
		message: string;
		details?: string;
	}): void {
		errorModalStore.set({
			visible: true,
			title: options.title,
			message: options.message,
			details: options.details
		});
	}

	/**
	 * Close the error modal
	 */
	export function closeErrorModal(): void {
		errorModalStore.set(initialState);
	}
</script>

<script lang="ts">
	import { onMount, onDestroy } from 'svelte';

	let dialogRef: HTMLDivElement | null = $state(null);
	let isDragging = false;
	let dragOffset = { x: 0, y: 0 };
	let position = $state({ x: 0, y: 0 });
	let initialized = false;
	let copyFeedback = $state<'idle' | 'copied'>('idle');
	let copyFeedbackTimeout: ReturnType<typeof setTimeout> | null = null;

	// Subscribe to store
	let modalState = $derived($errorModalStore);
	$effect(() => {
		if (modalState.visible && !initialized) {
			// Center on first show
			centerModal();
			initialized = true;
		}
	});
	$effect(() => {
		if (!modalState.visible) {
			initialized = false;
		}
	});

	function centerModal() {
		if (typeof window !== 'undefined') {
			position = {
				x: Math.max(0, (window.innerWidth - 400) / 2),
				y: Math.max(0, (window.innerHeight - 300) / 3)
			};
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && modalState.visible) {
			closeErrorModal();
		}
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) {
			closeErrorModal();
		}
	}

	async function copyDetailsToClipboard(event?: MouseEvent) {
		event?.preventDefault();
		event?.stopPropagation();
		if (!modalState.details) return;

		try {
			await navigator.clipboard.writeText(modalState.details);
			copyFeedback = 'copied';
			if (copyFeedbackTimeout) clearTimeout(copyFeedbackTimeout);
			copyFeedbackTimeout = setTimeout(() => {
				copyFeedback = 'idle';
				copyFeedbackTimeout = null;
			}, 1200);
		} catch (error) {
			console.error('[ErrorModal] Failed to copy technical details', error);
		}
	}

	function handleMouseDown(event: MouseEvent) {
		if ((event.target as HTMLElement).closest('.modal-header')) {
			isDragging = true;
			dragOffset = {
				x: event.clientX - position.x,
				y: event.clientY - position.y
			};
			event.preventDefault();
		}
	}

	function handleMouseMove(event: MouseEvent) {
		if (isDragging) {
			position = {
				x: Math.max(0, Math.min(window.innerWidth - 400, event.clientX - dragOffset.x)),
				y: Math.max(0, Math.min(window.innerHeight - 200, event.clientY - dragOffset.y))
			};
		}
	}

	function handleMouseUp() {
		isDragging = false;
	}

	import { listen } from '@tauri-apps/api/event';

	let unlistenTauri: (() => void) | undefined;

	onMount(async () => {
		window.addEventListener('keydown', handleKeydown);
		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('mouseup', handleMouseUp);

		// Listen for Tauri events to show error modal from Rust
		unlistenTauri = await listen<{ title: string; message: string; details?: string }>(
			'fu:show-error-modal',
			(event) => {
				showErrorModal(event.payload);
			}
		);
	});

	onDestroy(() => {
		if (copyFeedbackTimeout) {
			clearTimeout(copyFeedbackTimeout);
		}
		window.removeEventListener('keydown', handleKeydown);
		window.removeEventListener('mousemove', handleMouseMove);
		window.removeEventListener('mouseup', handleMouseUp);
		if (unlistenTauri) unlistenTauri();
	});
</script>

{#if modalState.visible}
	<!-- Backdrop -->
	<div
		class="fixed inset-0 bg-black/30 z-[92]"
		onclick={handleBackdropClick}
		onkeydown={handleKeydown}
		role="presentation"
	></div>

	<!-- Modal -->
	<div
		bind:this={dialogRef}
		class="fixed z-[92] w-[400px] max-w-[90vw] bg-warning text-warning-content rounded-lg shadow-2xl"
		style="left: {position.x}px; top: {position.y}px;"
		role="alertdialog"
		aria-modal="true"
		aria-labelledby="error-modal-title"
		tabindex="-1"
		onmousedown={handleMouseDown}
	>
		<!-- Header (draggable) -->
		<div
			class="modal-header flex items-center justify-between px-4 py-3 cursor-move border-b border-warning-content/20"
		>
			<div class="flex items-center gap-2">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="h-6 w-6"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
					/>
				</svg>
				<h3 id="error-modal-title" class="font-semibold text-lg">{modalState.title}</h3>
			</div>
			<button
				class="btn btn-ghost btn-sm btn-circle hover:bg-warning-content/20"
				onclick={closeErrorModal}
				aria-label="Close"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="h-5 w-5"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M6 18L18 6M6 6l12 12"
					/>
				</svg>
			</button>
		</div>

		<!-- Body -->
		<div class="px-4 py-4">
			<p class="whitespace-pre-line">{modalState.message}</p>

			{#if modalState.details}
				<details class="mt-3">
					<summary class="cursor-pointer text-sm opacity-80 hover:opacity-100">Technical Details</summary>
					<div class="mt-2">
						<div class="flex justify-end mb-1">
							<button
								class="btn btn-ghost btn-xs btn-circle shrink-0"
								type="button"
								title={copyFeedback === 'copied' ? 'Copied' : 'Copy details to clipboard'}
								onclick={copyDetailsToClipboard}
								aria-label="Copy technical details"
							>
								{#if copyFeedback === 'copied'}
									<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
										<path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
									</svg>
								{:else}
									<!-- 🔍 SEARCH: "error modal copy technical details button" -->
									<!-- CRITICAL for next agent: keep the copy action inside the details section chrome so timeout diagnostics can be copied reliably without relying on raw emoji text nodes. -->
									<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
										<path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
									</svg>
								{/if}
							</button>
						</div>
						<pre
							class="text-xs bg-warning-content/10 p-2 rounded overflow-x-auto max-h-32">{modalState.details}</pre>
					</div>
				</details>
			{/if}
		</div>

		<!-- Footer -->
		<div class="flex justify-end px-4 py-3 border-t border-warning-content/20">
			<button
				class="btn btn-sm bg-warning-content/20 hover:bg-warning-content/30 border-none text-warning-content"
				onclick={closeErrorModal}
			>
				OK
			</button>
		</div>
	</div>
{/if}

<style>
	.modal-header {
		user-select: none;
	}
</style>
