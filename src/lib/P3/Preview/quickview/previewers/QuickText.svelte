<script lang="ts">
	import type { FileRef, Classified } from '$lib/shared/core-types';
	import { isTauriContext } from '$lib/shared/platform';
	import { invoke } from '$lib/tauri/ipc';
	import { onMount } from 'svelte';

	let { file, onclose }: { file: FileRef; onclose?: () => void; } = $props();

	let content = $state('');
	let loading = $state(true);
	let error = $state('');
	let isBinary = $state(false);
	let tooLarge = $state(false);

	const MAX_SIZE = 1024 * 1024; // 1MB limit

	onMount(async () => {
		try {
			if (!isTauriContext()) {
				throw new Error('Text preview not available in web context');
			}

			// Use existing read_text_file command (without max_bytes parameter)
			const result = await invoke('read_text_file', { path: file.path });

			if (typeof result === 'string') {
				content = result;
				// Simple binary detection and size check
				if (content.includes('\0')) {
					isBinary = true;
					error = 'File appears to be binary';
				} else if (content.length > MAX_SIZE) {
					tooLarge = true;
					error = 'File too large for preview (truncated)';
					content = content.substring(0, MAX_SIZE) + '\n\n... [Content truncated]';
				}
			} else {
				throw new Error('Invalid response from read_text_file');
			}
		} catch (err) {
			console.error('Failed to read text file:', err);
			if (err instanceof Error) {
				if (err.message.includes('too large') || err.message.includes('size')) {
					tooLarge = true;
					error = 'File too large for preview';
				} else if (err.message.includes('binary')) {
					isBinary = true;
					error = 'File appears to be binary';
				} else {
					error = err.message;
				}
			} else {
				error = 'Failed to read file';
			}
		} finally {
			loading = false;
		}
	});
</script>

<div class="h-full p-4 flex flex-col">
	{#if loading}
		<div class="flex-1 flex items-center justify-center">
			<div class="flex items-center space-x-2">
				<span class="loading loading-spinner loading-md"></span>
				<span>Loading file...</span>
			</div>
		</div>
	{:else if error}
		<div class="flex-1 flex items-center justify-center">
			<div class="text-center">
				<div class="text-6xl mb-4">
					{#if isBinary}
						🔧
					{:else if tooLarge}
						📄
					{:else}
						❌
					{/if}
				</div>
				<p class="text-lg font-semibold mb-2">Cannot preview file</p>
				<p class="text-sm text-base-content/70 mb-4">{error}</p>

				{#if tooLarge || isBinary}
				<button class="btn btn-primary" onclick={() => onclose?.()}>
					Open with external program
				</button>
			{:else}
				<button class="btn btn-primary" onclick={() => onclose?.()}> Close </button>
				{/if}
			</div>
		</div>
	{:else}
		<!-- File info header -->
		<div class="mb-4 p-2 bg-base-200 rounded text-sm">
			<span class="font-semibold">{file.name}</span>
			<span class="ml-2 text-base-content/70">
				({content.length.toLocaleString()} characters)
			</span>
		</div>

		<!-- Text content -->
		<div class="flex-1 overflow-auto">
			<pre
				class="text-sm whitespace-pre-wrap font-mono bg-base-100 p-4 rounded border min-h-full">{content}</pre>
		</div>
	{/if}
</div>
