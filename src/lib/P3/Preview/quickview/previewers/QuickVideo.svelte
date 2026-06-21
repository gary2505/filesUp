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
	export const meta: Classified = undefined as any; // External reference only

	let videoLoaded = $state(false);
	let videoError = $state(false);

	// TODO: Fix Tauri v2 API
	let videoSrc = $derived(`file://${file.path}`); // Temporary fallback

	function handleVideoLoad() {
		videoLoaded = true;
		videoError = false;
	}

	function handleVideoError() {
		videoError = true;
		videoLoaded = false;
	}
</script>

<div class="flex items-center justify-center h-full p-4">
	{#if videoError}
		<div class="text-center">
			<div class="text-6xl mb-4">🎬</div>
			<p class="text-lg font-semibold">Unable to load video</p>
			<p class="text-sm text-base-content/70 mt-2">
				File: {file.name}
			</p>
			<button class="btn btn-primary mt-4" onclick={() => onclose?.()} > Close </button>
		</div>
	{:else}
		<div class="relative max-w-full max-h-full">
			{#if !videoLoaded}
				<div class="flex items-center justify-center min-h-96">
					<span class="loading loading-spinner loading-lg"></span>
				</div>
			{/if}

				<!-- svelte-ignore a11y_media_has_caption -->
			<video
				src={videoSrc}
				class="max-w-full max-h-full rounded"
				class:hidden={!videoLoaded}
				controls
				preload="metadata"
				onloadeddata={handleVideoLoad}
				onerror={handleVideoError}
			>
				<track kind="captions" />
				Your browser does not support the video tag.
			</video>
		</div>
	{/if}
</div>
