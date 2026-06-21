<!-- src/lib/components/viewers/FilePreview.svelte -->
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

				// For text files, we'd typically use Tauri to read the file
				// For now, showing placeholder
				content = `File: ${path}\n\nThis is a placeholder for file content.\nIn a real implementation, you would:\n1. Use Tauri's fs API to read the file\n2. Handle different encodings\n3. Add syntax highlighting for code files`;
			} else {
				isImage = false;
				isText = false;
				content = `Unsupported file type: ${path}`;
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

<div class="w-full h-full flex flex-col">
	{#if loading}
		<div class="flex items-center justify-center h-32">
			<span class="loading loading-spinner loading-md"></span>
			<span class="ml-2">Loading file...</span>
		</div>
	{:else if error}
		<div class="alert alert-error">
			<span>Error loading file: {error}</span>
		</div>
	{:else if isImage}
		<div class="flex items-center justify-center h-full">
			<img
				src={`file://${path}`}
				alt={path}
				class="max-w-full max-h-full object-contain"
				onerror={() => (error = 'Failed to load image')}
			/>
		</div>
	{:else if isText}
		<div class="w-full h-full">
			<pre
				class="text-sm bg-base-200 p-4 rounded h-full overflow-auto whitespace-pre-wrap font-mono">{content}</pre>
		</div>
	{:else}
		<div class="flex items-center justify-center h-32 text-base-content/60">
			<div class="text-center">
				<div class="text-2xl mb-2">📄</div>
				<div>Preview not available for this file type</div>
				<div class="text-sm mt-2">{path}</div>
			</div>
		</div>
	{/if}
</div>
