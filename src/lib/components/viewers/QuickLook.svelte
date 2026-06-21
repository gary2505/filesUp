<script lang="ts">
	import { quickLookPath, hideQuickLook } from '$lib/stores/openDocs';
	import { onMount } from 'svelte';
	import SimplePreview from './SimplePreview.svelte';

	// Use SimplePreview for Quick Look
	const QuickPreview = SimplePreview;

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') hideQuickLook();
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			// let parent handle next/prev selection; here we just stay open
		}
	}

	onMount(() => {
		let bin: any = null;
		const off = (e: Event) => onKey(e as KeyboardEvent);

		import('$lib/shared/eventRegistry').then(({ on, DisposableBin }) => {
			bin = new DisposableBin();
			bin.add(on(window, 'keydown', 'quickLook:keydown', off));
		});

		return () => {
			if (bin) bin.dispose();
		};
	});
</script>

{#if $quickLookPath}
	<div
		class="fixed inset-0 z-50 bg-base-300/50 backdrop-blur-sm flex items-center justify-center"
		onclick={() => hideQuickLook()}
		onkeydown={(e) => {
			if (e.key === 'Escape') {
				hideQuickLook();
			}
		}}
		role="dialog"
		aria-modal="true"
		aria-label="Quick Look Preview"
		tabindex="-1"
	>
		<div
			class="max-w-[90vw] max-h-[85vh] bg-base-100 border border-base-300 shadow-xl rounded-lg overflow-hidden"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
			role="button"
			tabindex="0"
		>
			<div
				class="flex items-center justify-between px-3 py-1.5 border-b border-base-300 bg-base-200"
			>
				<div class="text-sm truncate font-medium" title={$quickLookPath}>
					{$quickLookPath.split(/[/\\]/).pop()}
				</div>
				<button
					class="btn btn-xs btn-ghost"
					onclick={() => hideQuickLook()}
					aria-label="Close Quick Look"
				>
					✕
				</button>
			</div>
			<div class="p-3 overflow-auto max-h-[75vh]">
				<QuickPreview path={$quickLookPath} />
			</div>
		</div>
	</div>
{/if}
