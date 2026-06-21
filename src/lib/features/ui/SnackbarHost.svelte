<!-- src/lib/ui/snackbar/SnackbarHost.svelte -->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { derived } from 'svelte/store';
	import { snackbarStore } from './snackbar.store';

	const snackbar = derived(snackbarStore.current, ($s) => $s);
	const SNACKBAR_ROOT_SELECTOR = '[data-toast-root="global-snackbar"]';

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			snackbarStore.dismiss();
		}
	}

	function onPointerDown(event: PointerEvent) {
		if (!$snackbar) return;

		const target = event.target as HTMLElement | null;
		if (target?.closest(SNACKBAR_ROOT_SELECTOR)) return;

		// 🔍 SEARCH: "snackbar outside click dismiss"
		// CRITICAL for next agent: snackbar outside-click dismissal targets only the current snackbar so queued snackbar messages still surface in order.
		snackbarStore.dismiss($snackbar.id);
	}

	function kindClass(kind: string | undefined) {
		switch (kind) {
			case 'warning':
				return 'alert-warning';
			case 'error':
				return 'alert-error';
			default:
				return 'bg-neutral text-neutral-content';
		}
	}

	onDestroy(() => {
		if (typeof window !== 'undefined') {
			window.removeEventListener('pointerdown', onPointerDown);
		}
	});

	if (typeof window !== 'undefined') {
		window.addEventListener('pointerdown', onPointerDown);
	}
</script>

<svelte:window onkeydown={onKeyDown} />

{#if $snackbar}
	<!-- Center-screen host; pointer-events-none wrapper to avoid blocking app -->
	<div
		class="pointer-events-none fixed inset-0 z-[91] flex items-center justify-center"
		aria-live="polite"
		aria-atomic="true"
	>
		<div class="pointer-events-auto" data-toast-root="global-snackbar">
			<div
				role="alert"
				class="alert {kindClass($snackbar.kind)} shadow-xl min-w-[220px] max-w-[480px] flex items-center gap-0 px-3 py-2"
			>
				<span class="whitespace-pre-line break-words flex-1 pr-2">{$snackbar.message}</span>

				{#if $snackbar.actionLabel}
					<button
						type="button"
						class="btn btn-ghost btn-xs normal-case px-1 shrink-0"
						onclick={snackbarStore.performAction}
					>
						{$snackbar.actionLabel}
					</button>
				{/if}

				<button
					type="button"
					class="btn btn-ghost btn-xs btn-circle shrink-0 w-[5%] min-w-[28px]"
					onclick={() => snackbarStore.dismiss($snackbar.id)}
					aria-label="Close"
				>
					✕
				</button>
			</div>
		</div>
	</div>
{/if}
