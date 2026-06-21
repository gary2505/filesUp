<!-- src/lib/components/viewers/QuickPreview.svelte -->
<script lang="ts">
	import { onMount } from 'svelte';

	let { path }: { path: string } = $props();

	let content: string | null = $state(null);
	let isImage = $state(false);
	let isText = $state(false);
	let error: string | null = $state(null);
	let loading = $state(true);

	// Determine file type from extension
	function getFileType(filePath: string) {
		const ext = filePath.toLowerCase().split('.').pop() || '';

		const imageExts = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'webp'];
		const textExts = ['txt', 'md', 'json', 'js', 'ts', 'html', 'css', 'xml', 'yaml', 'yml', 'log'];

		if (imageExts.includes(ext)) return 'image';
		if (textExts.includes(ext)) return 'text';
		return 'unknown';
	}

	async function loadFile() {
		try {
			loading = true;
			error = null;

			const fileType = getFileType(path);

			if (fileType === 'image') {
				isImage = true;
				isText = false;
			} else if (fileType === 'text') {
				isImage = false;
				isText = true;

				// For Quick Look, show limited content
				content = `Quick preview of: ${path}\n\nFile type: ${getFileType(path)}\n\nPress Enter to open in full editor\nPress Escape to close`;
			} else {
				isImage = false;
				isText = false;
				content = `File: ${path}\nType: ${getFileType(path)}\n\nPreview not available for this file type`;
			}
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to load file';
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		loadFile();
	});

	$effect(() => {
		if (path) {
			loadFile();
		}
	});
</script>

<div class="w-full min-h-[200px] max-h-[60vh] flex flex-col">
	{#if loading}
		<div class="flex items-center justify-center h-32">
			<span class="loading loading-spinner loading-sm"></span>
			<span class="ml-2 text-sm">Loading preview...</span>
		</div>
	{:else if error}
		<div class="alert alert-warning alert-sm">
			<span class="text-sm">Cannot preview: {error}</span>
		</div>
	{:else if isImage}
		<div class="flex items-center justify-center min-h-[200px]">
			<img
				src={`file://${path}`}
				alt={path}
				class="max-w-full max-h-[50vh] object-contain rounded"
				onerror={() => (error = 'Failed to load image')}
			/>
		</div>
	{:else if isText}
		<div class="w-full">
			<pre
				class="text-xs bg-base-200 p-3 rounded max-h-[40vh] overflow-auto whitespace-pre-wrap font-mono border">{content}</pre>
		</div>
	{:else}
		<div class="flex items-center justify-center h-32 text-base-content/60">
			<div class="text-center">
				<div class="text-4xl mb-3">📄</div>
				<div class="font-medium">{path.split(/[/\\]/).pop()}</div>
				<div class="text-sm mt-1 opacity-70">Quick preview not available</div>
				<div class="text-xs mt-2 opacity-50">Press Enter to open in editor</div>
			</div>
		</div>
	{/if}

	<!-- Quick action hints -->
	<div class="mt-3 pt-2 border-t border-base-300 text-xs opacity-60 text-center">
		<kbd class="kbd kbd-xs">Enter</kbd> Open • <kbd class="kbd kbd-xs">Esc</kbd> Close •
		<kbd class="kbd kbd-xs">Space</kbd> Quick Look
	</div>
</div>
