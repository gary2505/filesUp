<script lang="ts">
	import type { FileRef, Classified } from '$lib/shared/core-types';
	// TODO: Fix Tauri v2 convertFileSrc import
	// import { convertFileSrc } from '@tauri-apps/api/core';
	let { file, onclose }: { file: FileRef; onclose?: () => void; } = $props();

	let audioLoaded = $state(false);
	let audioError = $state(false);

	// TODO: Fix Tauri v2 API
	let audioSrc = $derived(`file://${file.path}`); // Temporary fallback

	function handleAudioLoad() {
		audioLoaded = true;
		audioError = false;
	}

	function handleAudioError() {
		audioError = true;
		audioLoaded = false;
	}
</script>

<div class="flex items-center justify-center h-full p-4">
	{#if audioError}
		<div class="text-center">
			<div class="text-6xl mb-4">🎵</div>
			<p class="text-lg font-semibold">Unable to load audio</p>
			<p class="text-sm text-base-content/70 mt-2">
				File: {file.name}
			</p>
			<button class="btn btn-primary mt-4" onclick={() => onclose?.()}> Close </button>
		</div>
	{:else}
		<div class="flex flex-col items-center justify-center space-y-6">
			<!-- Audio visualization placeholder -->
			<div class="text-center">
				<div class="text-8xl mb-4">🎵</div>
				<h3 class="text-xl font-semibold mb-2">{file.name}</h3>
				<p class="text-sm text-base-content/70">Audio file</p>
			</div>

			<!-- Audio player -->
			<div class="w-full max-w-md">
				{#if !audioLoaded}
					<div class="flex items-center justify-center py-4">
						<span class="loading loading-spinner loading-md"></span>
					</div>
				{/if}

				<audio
					src={audioSrc}
					class="w-full"
					class:hidden={!audioLoaded}
					controls
					preload="metadata"
					onloadeddata={handleAudioLoad}
					onerror={handleAudioError}
				>
					Your browser does not support the audio tag.
				</audio>
			</div>
		</div>
	{/if}
</div>
