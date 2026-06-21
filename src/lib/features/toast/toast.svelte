<!--
  lib/components/Toast.svelte - Toast Notification Display Component
  
  Used by: App.svelte (global application-level component)
  Purpose: Displays temporary notification messages with visual feedback and user interaction
  Trigger: addToast() function calls from throughout the application (clipboard operations, errors, success messages)
  Event Flow:
    1. Application code calls addToast(type, message, duration) from toast store
    2. Toast message added to toastStore with unique ID and auto-removal timer
    3. Toast.svelte reactively renders new toast with fly-in animation
    4. User sees visual notification with appropriate icon and styling (success/error/warning/info)
    5. Auto-removal after duration OR user clicks close button (✕)
    6. Toast fades out and removed from store and DOM
  
  Architecture: Reactive UI component connected to centralized toast store
  Features: Multiple toast types, auto-dismissal, manual close, smooth animations,
  DaisyUI styling integration, accessibility support
  
  Integration: Part of global notification system used by clipboard controller,
  pinned folders, folder operations, and error handling throughout the app
-->

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { toastStore, removeToast, type ToastMessage } from '$lib/features/toast/toast-store';
	import { fly, fade } from 'svelte/transition';

	let toasts = $derived($toastStore);
	const TOAST_ROOT_SELECTOR = '[data-toast-root="legacy-toast-stack"]';

	function getIcon(type: ToastMessage['type']) {
		switch (type) {
			case 'success':
				return '✓';
			case 'error':
				return '✗';
			case 'warning':
				return '⚠';
			case 'info':
				return 'ℹ';
			default:
				return '';
		}
	}

	function getAlertClass(type: ToastMessage['type']) {
		switch (type) {
			case 'success':
				return 'alert-success';
			case 'error':
				return 'alert-error';
			case 'warning':
				return 'alert-warning';
			case 'info':
				return 'alert-info';
			default:
				return 'alert-info';
		}
	}

	function dismissLatestToast() {
		const latestToast = toasts[toasts.length - 1];
		if (latestToast) {
			removeToast(latestToast.id);
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			dismissLatestToast();
		}
	}

	function handlePointerDown(event: PointerEvent) {
		if (toasts.length === 0) return;

		const target = event.target as HTMLElement | null;
		if (target?.closest(TOAST_ROOT_SELECTOR)) return;

		// 🔍 SEARCH: "toast outside click dismiss"
		// CRITICAL for next agent: legacy top-center toast stack dismisses only the newest toast on Escape/outside click so stacked notifications can be peeled away without nuking the full queue.
		dismissLatestToast();
	}

	onDestroy(() => {
		if (typeof window !== 'undefined') {
			window.removeEventListener('keydown', handleKeydown);
			window.removeEventListener('pointerdown', handlePointerDown);
		}
	});

	if (typeof window !== 'undefined') {
		window.addEventListener('keydown', handleKeydown);
		window.addEventListener('pointerdown', handlePointerDown);
	}
</script>

<div class="toast toast-top toast-center toast-offset" data-toast-root="legacy-toast-stack">
	{#each toasts as toast (toast.id)}
		<div
			class="alert {getAlertClass(toast.type)}"
			in:fly={{ y: -50, duration: 300 }}
			out:fade={{ duration: 200 }}
		>
			<span class="toast-icon">{getIcon(toast.type)}</span>
			<span class="toast-message">{@html toast.message.replace(/\n/g, '<br>')}</span>
			<button
				class="btn btn-xs btn-ghost"
				onclick={() => removeToast(toast.id)}
				aria-label="Close"
			>
				✕
			</button>
		</div>
	{/each}
</div>

<style>
	/* Move toast down 1 line (add top margin) */
	.toast-offset {
		margin-top: 2.5rem;
	}

	.toast-icon {
		font-weight: bold;
		font-size: 0.9em;
		flex-shrink: 0;
	}

	.toast-message {
		flex: 1;
		font-size: 0.85em;
		white-space: pre-wrap;
		word-wrap: break-word;
	}

	.alert {
		min-width: 150px;
		max-width: min(90vw, 500px); /* Dynamic width - up to 500px or 90% viewport */
		width: auto;
		padding: 8px 12px;
		gap: 8px;
	}

	/* Light yellow background for all toast types */
	.alert {
		background: oklch(0.95 0.05 95) !important; /* Light yellow */
		border: 1px solid oklch(0.85 0.08 90);
		color: oklch(0.3 0.05 85); /* Dark text for contrast */
	}

	/* Icon colors */
	.alert-success .toast-icon {
		color: oklch(0.4 0.15 145); /* Green */
	}

	.alert-error .toast-icon {
		color: oklch(0.5 0.2 25); /* Red */
	}

	.alert-warning .toast-icon {
		color: oklch(0.5 0.15 70); /* Orange */
	}

	.alert-info .toast-icon {
		color: oklch(0.5 0.15 240); /* Blue */
	}
</style>
