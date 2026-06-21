<!--
Used by: Not actively used (available quick preview system)
Purpose: Modal file previewer that dynamically loads appropriate preview component based on file type (images, video, audio, text, code)
Trigger: User requests quick view of file (when integrated)
Event Flow: File selected → detect meta.group → load previewer component (QuickImage/Video/Audio/Text/Default) → render in modal → ESC/close button → dispatch('close')
Functions: handleClose(), handleKeydown() - ESC key, getPreviewerComponent(group) - selects previewer by file group
-->

<script lang="ts">
	import type { FileRef, Classified } from '$lib/shared/core-types';
	import { onMount, onDestroy } from 'svelte';
	import { onWindow, DisposableBin } from '$lib/shared/eventRegistry';

	// Lazy-loaded previewers
	import QuickImage from './previewers/QuickImage.svelte';
	import QuickVideo from './previewers/QuickVideo.svelte';
	import QuickAudio from './previewers/QuickAudio.svelte';
	import QuickText from './previewers/QuickText.svelte';
	import QuickDefault from './previewers/QuickDefault.svelte';

	let { file, meta, onclose }: { file: FileRef; meta: Classified; onclose?: () => void; } = $props();
	let bin: DisposableBin | null = null;

	function handleClose() {
		onclose?.();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			handleClose();
		}
	}

	onMount(() => {
		bin = new DisposableBin();
		bin.add(onWindow('keydown', handleKeydown, { ns: 'QuickViewHost' }));
	});

	onDestroy(() => {
		if (bin) {
			bin.dispose();
		}
	});

	let PreviewerComp = $derived(getPreviewerComponent(meta.group));

	function getPreviewerComponent(group: string) {
		switch (group) {
			case 'pictures':
				return QuickImage;
			case 'video':
				return QuickVideo;
			case 'songs':
				return QuickAudio;
			case 'text':
			case 'code':
			case 'web':
				return QuickText;
			default:
				return QuickDefault;
		}
	}
</script>

<!-- Keydown event now managed by singleton system in onMount -->

<!-- Modal overlay -->
<div class="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
	<!-- Modal content -->
	<div class="bg-base-100 rounded-lg shadow-xl max-w-4xl max-h-full w-full flex flex-col">
		<!-- Header -->
		<div class="flex items-center justify-between p-4 border-b border-base-content/20">
			<div class="flex items-center space-x-2">
				<h3 class="text-lg font-semibold truncate">{file.name}</h3>
				<span class="badge badge-primary">{meta.group}</span>
			</div>
			<button class="btn btn-ghost btn-sm btn-circle" onclick={handleClose} title="Close (Esc)">
				✕
			</button>
		</div>

		<!-- Preview content -->
		<div class="flex-1 overflow-hidden">
			<PreviewerComp {file} {meta} onclose={handleClose} />
		</div>

		<!-- Footer -->
		<div
			class="flex items-center justify-between p-4 border-t border-base-content/20 text-sm text-base-content/70"
		>
			<span>{file.path}</span>
			<span>Press ESC to close</span>
		</div>
	</div>
</div>
