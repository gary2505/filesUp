<!--
  OpsToasts.svelte - Windows 11-style progress toasts
  Shows miscellaneous file operations in bottom-right corner
  
  Note: Delete operations are filtered out (handled by DeleteSnackbar)
  Note: Copy/paste/move operations are filtered out (handled by PasteSnackbar)
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { listen, type Event } from '@tauri-apps/api/event';
	import { cancelOperation, type ProgressEvent } from '$lib/features/clipboard/clipboard';

	type InFlight = {
		opId: string;
		phase: string;
		current: number;
		total: number;
		message?: string | null;
	};

	let inflights: Record<string, InFlight> = $state({});

	function progressPercent(p: InFlight): number {
		return p.total > 0 ? Math.round((p.current / p.total) * 100) : 0;
	}

	let unlisten: (() => void) | undefined;

	onMount(async () => {
		unlisten = await listen<ProgressEvent>('fu:ops:progress', (e: Event<ProgressEvent>) => {
			const p = e.payload;
			const id = p.op_id || 'op';

			// ✅ Filter out delete operations (handled by DeleteSnackbar)
			if (
				p.phase === 'preparing' ||
				p.phase === 'delete' ||
				p.phase === 'cancelled' ||
				id.startsWith('delete-')
			) {
				return;
			}

			// ✅ Filter out paste/copy/move operations (handled by PasteSnackbar)
			if (p.phase === 'scan' || p.phase === 'copy' || p.phase === 'move') {
				return;
			}

			// Remove completed operations (but keep errors visible)
			if (p.phase === 'done') {
				delete inflights[id];
				inflights = { ...inflights };
				return;
			}

			// Update in-flight operation
			inflights[id] = {
				opId: id,
				phase: p.phase,
				current: p.current || 0,
				total: p.total || 0,
				message: p.message
			};
			inflights = { ...inflights };
		});
	});

	onDestroy(() => {
		if (unlisten) unlisten();
	});

	async function cancel(opId: string) {
		await cancelOperation(opId);
		delete inflights[opId];
		inflights = { ...inflights };
	}
</script>

<div class="toast toast-end toast-bottom z-[91]">
	{#each Object.values(inflights) as p (p.opId)}
		<div class="alert shadow-lg bg-base-100 border border-base-200 w-96">
			<div class="flex flex-col gap-2 w-full">
				<div class="flex items-center justify-between">
					<span class="font-medium capitalize">{p.phase}</span>
					<button class="btn btn-ghost btn-xs" onclick={() => cancel(p.opId)}> Cancel </button>
				</div>

				<progress class="progress progress-primary w-full" value={progressPercent(p)} max="100"
				></progress>

				<div class="text-xs opacity-70 flex justify-between">
					<span>{p.current}/{p.total}</span>
					<span>{progressPercent(p)}%</span>
				</div>

				{#if p.message}
					<div class="text-xs opacity-60 whitespace-pre-wrap" title={p.message}>{p.message}</div>
				{/if}
			</div>
		</div>
	{/each}
</div>

<style>
	.toast {
		position: fixed;
		right: 1rem;
		bottom: 1rem;
		pointer-events: auto;
	}
</style>
