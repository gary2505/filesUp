<script lang="ts">
	import type { FileRef, Classified } from '$lib/shared/core-types';
	// TODO: Fix Tauri v2 convertFileSrc import
	// import { convertFileSrc } from '@tauri-apps/api/core';
	let {
		file,
		onclose,
	}: {
		file: FileRef;
		onclose?: () => void;
	} = $props();
	let imageLoaded = $state(false);
	let imageError = $state(false);

	// TODO: Fix Tauri v2 API
	let imageSrc = $derived(`file://${file.path}`); // Temporary fallback

	function handleImageLoad() {
		imageLoaded = true;
		imageError = false;
	}

	function handleImageError() {
		imageError = true;
		imageLoaded = false;
	}
</script>

<div class="flex items-center justify-center h-full p-4">
	{#if imageError}
		<div class="text-center">
			<div class="text-6xl mb-4">🖼️</div>
			<p class="text-lg font-semibold">Unable to load image</p>
			<p class="text-sm text-base-content/70 mt-2">
				File: {file.name}
			</p>
			<button class="btn btn-primary mt-4" onclick={() => onclose?.()}> Close </button>
		</div>
	{:else}
		<div class="relative max-w-full max-h-full">
			{#if !imageLoaded}
				<div class="flex items-center justify-center min-h-96">
					<span class="loading loading-spinner loading-lg"></span>
				</div>
			{/if}

			<img
				src={imageSrc}
				alt={file.name}
				class="max-w-full max-h-full object-contain rounded"
				class:hidden={!imageLoaded}
				onload={handleImageLoad}
				onerror={handleImageError}
			/>
		</div>
	{/if}
</div>
