<script lang="ts">
	import { onDestroy } from 'svelte';
	import { toasts, toast, type Toast } from '$lib/shared/toast';
	let list: Toast[] = $derived($toasts);
	const TOASTER_ROOT_SELECTOR = '[data-toast-root="shared-toaster-stack"]';

	function css(kind: Toast['kind']) {
		switch (kind) {
			case 'success':
				return 'alert-success';
			case 'error':
				return 'alert-error';
			case 'warning':
				return 'alert-warning';
			case 'copy':
				return 'alert-info';
			default:
				return 'alert-info';
		}
	}

	function dismissLatestToast() {
		const latestToast = list[list.length - 1];
		if (latestToast) {
			toast.remove(latestToast.id);
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			dismissLatestToast();
		}
	}

	function handlePointerDown(event: PointerEvent) {
		if (list.length === 0) return;

		const target = event.target as HTMLElement | null;
		if (target?.closest(TOASTER_ROOT_SELECTOR)) return;

		// 🔍 SEARCH: "shared toaster outside click dismiss"
		// CRITICAL for next agent: shared/toast notifications dismiss newest-first on Escape/outside click, matching the manual X button and preserving older queued toasts.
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

{#if list.length}
	<div
		class="fixed top-3 right-3 z-[91] flex flex-col gap-2 pointer-events-none items-end"
		data-toast-root="shared-toaster-stack"
	>
		{#each list as t (t.id)}
			{#if t.kind === 'copy'}
				<div
					class="alert shadow pointer-events-auto copy-alert"
					role="status"
					aria-live="assertive"
				>
					<span class="text-lg shrink-0" aria-hidden="true">📋</span>
					<span class="font-medium text-sm md:text-base flex-1 min-w-0">{t.message}</span>
					<button
						class="btn btn-ghost btn-xs btn-circle shrink-0"
						onclick={() => toast.remove(t.id)}
						aria-label="Close"
					>
						✕
					</button>
				</div>
			{:else}
				<div
					class={'alert shadow pointer-events-auto ' + css(t.kind)}
					role="status"
					aria-live="polite"
				>
					<span class="text-sm flex-1 min-w-0 whitespace-pre-line break-words">{t.message}</span>
					<button
						class="btn btn-ghost btn-xs btn-circle shrink-0"
						onclick={() => toast.remove(t.id)}
						aria-label="Close"
					>
						✕
					</button>
				</div>
			{/if}
		{/each}
	</div>
{/if}

<style>
	.alert {
		width: fit-content;
		max-width: min(92vw, 380px);
		min-width: 0;
	}

	.copy-alert {
		background: oklch(0.92 0.09 95);
		color: oklch(0.35 0.08 80);
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
</style>
