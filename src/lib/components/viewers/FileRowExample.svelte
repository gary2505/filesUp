<!-- src/lib/components/viewers/FileRowExample.svelte -->
<!-- Example implementation for P2 file row with MDI integration -->
<script lang="ts">
	import {
		openPreview,
		openWindowed,
		openInNewNativeWindow,
		showQuickLook
	} from '$lib/stores/openDocs';

	let { file }: { file: { path: string; name: string; isDirectory?: boolean } } = $props();

	let clickTimer: any;
	const clickDelay = 180; // ms

	function onSingle() {
		if (!file.isDirectory) {
			openPreview(file.path);
		}
	}

	function onDouble() {
		if (!file.isDirectory) {
			openWindowed(file.path);
		}
	}

	function handleClick() {
		if (file.isDirectory) return; // Skip for directories

		clearTimeout(clickTimer);
		clickTimer = setTimeout(onSingle, clickDelay);
	}

	function handleDblClick() {
		if (file.isDirectory) return; // Skip for directories

		clearTimeout(clickTimer);
		onDouble();
	}

	function onKeyDown(e: KeyboardEvent) {
		if (file.isDirectory) return; // Skip for directories

		if (e.key === 'Enter') {
			handleDblClick();
		}
		if (e.key === ' ') {
			e.preventDefault();
			showQuickLook(file.path);
		}
		if ((e.key === 'Enter' && (e.ctrlKey || e.metaKey)) || (e.shiftKey && e.key === 'Enter')) {
			// open in new native window
			openInNewNativeWindow(file.path);
		}
	}
</script>

<div
	class="row flex items-center px-2 py-1 hover:bg-base-200 cursor-pointer select-none transition-colors"
	class:opacity-60={file.isDirectory}
	tabindex="0"
	onclick={handleClick}
	//ondblclick={(e) => { e.stopPropagation(); handleDblClick(e); }}
	ondblclick={(e) => { e.stopPropagation(); handleDblClick(); }}
	onkeydown={onKeyDown}
	role="button"
	aria-label={file.isDirectory ? `Folder: ${file.name}` : `File: ${file.name}`}
>
	<span class="flex items-center gap-2">
		<span class="text-lg">
			{file.isDirectory ? '📁' : '📄'}
		</span>
		<span class="truncate">{file.name}</span>
	</span>

	{#if !file.isDirectory}
		<div class="ml-auto opacity-50 text-xs">
			<kbd class="kbd kbd-xs">Space</kbd> Quick Look
		</div>
	{/if}
</div>
